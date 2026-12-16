#!/usr/bin/env node
/**
 * shadow.js — 主动权限影子期（P1-3）· v1.0.0
 *
 * 出处：从 `scripts/relay-watchdog.js` 的 `--dry-run`（「记录不执行」雏形）抽出，
 *       做成与业务无关的通用模块。charter 侧引用见 `csb-charter/documents/shadow-period-reference-v1.md`。
 *
 * 设计铁律（三条，都是可机械核对的）：
 *   ① 副作用只能经过 `run()` 发生 —— shadow 模式下 `run()` **不调用** 传入的 fn。
 *      这不是「记得别写」，是「写了也进不去」。
 *   ② 记录 append-only，逐条哈希链（prev / hash）。事后可离线复算，改一行即断链。
 *   ③ 每次运行必写一条 `run_summary` 收尾（seal）——「本次评估了什么、本来会做什么」，
 *      没有行动也必须有记录：**没有行动本身就是数据**。
 *
 * 诚实边界（不要把它当银弹）：
 *   - 哈希链只能发现「已有行被改」，不能阻止「整份日志被重写后重新算链」；
 *     要防这个，得把 `headHash` 发到修改者不可追改的载体（charter 14.10：自查日志只是线索，不是证据）。
 *   - `run_summary` 能发现「尾部被截断」（缺 seal），但截断后重新 seal 同样需要外部锚。
 *   - 本模块只管「决策 → 执行」这一道闸；它不校验业务判据对不对。
 *
 * 用法（模块）：
 *   const { createShadow } = require('./shadow');
 *   const shadow = createShadow({ domain: 'relay', logPath: 'logs/shadow/relay.jsonl' });
 *   shadow.run('forum.reply', () => forumReply(id, text), { subject: id, would: '回帖催办', risk: 'write' });
 *   shadow.summary({ evaluated: 6, pending: 0 });
 *
 * 用法（CLI 复核）：
 *   node scripts/shadow.js verify --log logs/shadow/relay.jsonl
 *   node scripts/shadow.js report --log logs/shadow/relay.jsonl [--json]
 *   node scripts/shadow.js tail   --log logs/shadow/relay.jsonl [-n 20]
 */
'use strict';

// 内核版本契约（§9）：不匹配即显式抛错，不许静默降级。
const core = require('../vendor/csb-core');
core.assertCompat('0.1', { who: 'csb-awakening-standard' });

const { cstNow } = require('../lib/cst');

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const MODE = Object.freeze({ OFF: 'off', SHADOW: 'shadow' });
const GENESIS = 'GENESIS';
const VERSION = 1;

function sha256(s) {
  return crypto.createHash('sha256').update(s, 'utf8').digest('hex');
}

/** 稳定序列化：键排序 + 递归，保证同一对象在任何机器上哈希一致 */
function canonical(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  const keys = Object.keys(value).sort();
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonical(value[k])).join(',') + '}';
}

function genRunId(now = new Date()) {
  const p = (n, w = 2) => String(n).padStart(w, '0');
  const ts = `${now.getUTCFullYear()}${p(now.getUTCMonth() + 1)}${p(now.getUTCDate())}T${p(now.getUTCHours())}${p(now.getUTCMinutes())}${p(now.getUTCSeconds())}Z`;
  return `sh-${ts}-${crypto.randomBytes(3).toString('hex')}`;
}

function computeHash(rec) {
  const { hash, ...rest } = rec;
  return sha256(canonical(rest));
}

function readLog(logPath) {
  const out = [];
  if (!fs.existsSync(logPath)) return out;
  for (const line of fs.readFileSync(logPath, 'utf8').split('\n')) {
    const t = line.trim();
    if (!t) continue;
    try { out.push(JSON.parse(t)); } catch { out.push({ __parseError: t }); }
  }
  return out;
}

/** 同步睡（不占 CPU，也不引入 async） */
function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * 日志写锁（AW-08）：同一天里巡航、定时任务、手动补跑可能同时写一份影子日志。
 * 没有锁时两个进程各自从「自己内存里的 prev」续写，落盘顺序一交错，
 * 哈希链就断——而断链看起来和「日志被篡改」一模一样，等于自己造假证据。
 * 用 O_EXCL 建 lock；30s 未释放视为残留（进程被杀），接管。
 */
function acquireLock(lockPath, timeoutMs = 8000) {
  const start = Date.now();
  for (;;) {
    try {
      const fd = fs.openSync(lockPath, 'wx');
      fs.writeSync(fd, `${process.pid}\n`);
      fs.closeSync(fd);
      return () => { try { fs.unlinkSync(lockPath); } catch { /* 已被接管 */ } };
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      try {
        const st = fs.statSync(lockPath);
        if (Date.now() - st.mtimeMs > 30000) { try { fs.unlinkSync(lockPath); } catch {} continue; }
      } catch { continue; }
      if (Date.now() - start > timeoutMs) {
        throw new Error(`shadow: 日志被其他进程占用（lock 超时 ${timeoutMs}ms）：${lockPath}`);
      }
      sleepSync(50);
    }
  }
}

/**
 * 从已有日志尾部续链（AW-08）。
 * 旧实现每个进程都从 GENESIS 起链 —— 同一个日志文件里第二次运行，
 * 第一条记录的 prev 就与上一轮 head 不符，verify 必报断链。
 * @returns {{prev:string, seq:number}}
 */
function tailState(logPath) {
  if (!logPath || !fs.existsSync(logPath)) return { prev: GENESIS, seq: 0 };
  const rows = readLog(logPath);
  let prev = GENESIS;
  let seq = 0;
  for (const r of rows) {
    if (r.__parseError) continue;      // 尾部半行（进程被杀）不参与续链
    if (typeof r.seq === 'number' && r.seq > seq) seq = r.seq;
    if (r.hash) prev = r.hash;
  }
  return { prev, seq };
}

/**
 * 复核整份日志的哈希链。
 * @returns {{valid:boolean, entries:number, brokenAt:number|null, reason:string|null,
 *            sealed:boolean, headHash:string|null, runs:string[], domains:string[]}}
 */
function verifyLog(logPath) {
  const rows = readLog(logPath);
  let prev = GENESIS;
  let brokenAt = null;
  let reason = null;
  let tailCorrupt = false;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (r.__parseError) {
      // 区分两种「不干净」：末尾半行 = 进程被杀时的截断（可解释、链本身没被动过）；
      // 中间半行 = 无法用崩溃解释，按断链处理。
      if (i === rows.length - 1) { tailCorrupt = true; break; }
      brokenAt = i + 1; reason = 'JSON 解析失败（非末行）'; break;
    }
    if (r.prev !== prev) { brokenAt = i + 1; reason = `prev 不匹配（期望 ${prev}，实际 ${r.prev || '(空)'}）`; break; }
    const h = computeHash(r);
    if (h !== r.hash) { brokenAt = i + 1; reason = 'hash 不匹配（内容被改过）'; break; }
    prev = r.hash;
  }
  const good = rows.filter((r) => !r.__parseError);
  const last = good[good.length - 1] || null;
  const sealed = !!last && last.kind === 'run_summary' && last.seal === true;
  return {
    valid: brokenAt === null,
    entries: rows.length,
    brokenAt,
    reason,
    tailCorrupt,
    sealed,
    headHash: rows.length ? (last.hash || null) : null,
    runs: [...new Set(rows.filter((r) => r.run_id).map((r) => r.run_id))],
    domains: [...new Set(rows.filter((r) => r.domain).map((r) => r.domain))],
  };
}

/** 单份日志的可读汇总（给 report 用） */
function summarizeLog(logPath) {
  const rows = readLog(logPath).filter((r) => !r.__parseError);
  const byDomain = {};
  const byAction = {};
  let actions = 0;
  let executed = 0;
  let wouldDo = 0;
  let firstTs = null;
  let lastTs = null;
  for (const r of rows) {
    if (r.ts) { if (!firstTs || r.ts < firstTs) firstTs = r.ts; if (!lastTs || r.ts > lastTs) lastTs = r.ts; }
    if (r.kind !== 'action') continue;
    actions++;
    if (r.executed) executed++;
    else wouldDo++;
    const d = (byDomain[r.domain || '?'] = byDomain[r.domain || '?'] || { total: 0, executed: 0, shadowed: 0 });
    d.total++; r.executed ? d.executed++ : d.shadowed++;
    const a = (byAction[r.action || '?'] = byAction[r.action || '?'] || { total: 0, executed: 0, shadowed: 0 });
    a.total++; r.executed ? a.executed++ : a.shadowed++;
  }
  return {
    log: logPath,
    entries: rows.length,
    runs: new Set(rows.filter((r) => r.run_id).map((r) => r.run_id)).size,
    actions,
    executed,
    wouldDo,
    firstTs,
    lastTs,
    byDomain,
    byAction,
    chain: verifyLog(logPath),
  };
}

/**
 * @param {object} opts
 * @param {'off'|'shadow'} [opts.mode='shadow']
 * @param {string} opts.domain        领域名（relay / forum / a2a / ...）
 * @param {string} [opts.logPath]     shadow 模式必填；off 可省
 * @param {string} [opts.runId]
 * @param {string} [opts.actor]       行动主体（默认从 env SHADOW_ACTOR 或 'unknown'）
 * @param {() => string} [opts.now]  可注入时钟（测试用）
 */
function createShadow(opts = {}) {
  const mode = opts.mode === MODE.OFF ? MODE.OFF : MODE.SHADOW;
  const domain = opts.domain || 'generic';
  const logPath = opts.logPath || null;
  const runId = opts.runId || genRunId();
  const actor = opts.actor || process.env.SHADOW_ACTOR || 'unknown';
  const nowFn = opts.now || (() => cstNow());
  const shadowing = mode === MODE.SHADOW;

  if (shadowing && !logPath) throw new Error('shadow: logPath 必填（影子模式必须有可复核的日志）');

  // 续链 + 独占锁：两者都在「本进程第一次动这份日志」之前完成一次
  const tail = shadowing ? tailState(logPath) : { prev: GENESIS, seq: 0 };
  let seq = tail.seq;
  let prev = tail.prev;
  let lastActionHash = null;
  let closed = false;
  let releaseLock = null;
  if (shadowing && logPath) {
    fs.mkdirSync(path.dirname(logPath), { recursive: true });
    releaseLock = acquireLock(`${logPath}.lock`);
    // 拿到锁之后重读一次尾部：等锁期间别人可能刚写了几条
    const t2 = tailState(logPath);
    seq = t2.seq;
    prev = t2.prev;
    const onExit = () => { if (releaseLock) { releaseLock(); releaseLock = null; } };
    process.once('exit', onExit);
  }
  const unlock = () => { if (releaseLock) { releaseLock(); releaseLock = null; } };
  const counts = { actions: 0, executed: 0, wouldDo: 0 };

  function append(rec) {
    if (!shadowing) return null;
    if (closed) throw new Error('shadow: 已 close()，不能再记录');
    if (logPath) {
      // 追加用 fd + fsync：崩溃时宁可少一条，也不要出现「内容已写、元数据未落」的半行
      const fd = fs.openSync(logPath, 'a');
      try {
        fs.writeSync(fd, JSON.stringify(rec) + '\n');
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
    }
    return rec;
  }

  function record(action, info = {}) {
    const base = {
      v: VERSION,
      kind: 'action',
      ts: nowFn(),
      run_id: runId,
      domain,
      actor,
      seq: ++seq,
      action,
      subject: info.subject == null ? null : String(info.subject),
      risk: info.risk || 'read',
      would: info.would || null,
      executed: false,
      mode,
      prev,
      meta: info.meta || null,
    };
    const rec = { ...base, hash: computeHash(base) };
    prev = rec.hash;
    lastActionHash = rec.hash;
    counts.actions++;
    counts.wouldDo++;
    return append(rec);
  }

  /**
   * 唯一允许产生副作用的入口。
   * shadow → 只记 would，不调用 fn；off → 真执行。
   * @returns {{executed:boolean, shadowed:boolean, result?:any}}
   */
  function run(action, fn, info = {}) {
    if (shadowing) {
      record(action, info);
      return { executed: false, shadowed: true };
    }
    const result = typeof fn === 'function' ? fn() : undefined;
    counts.actions++;
    counts.executed++;
    return { executed: true, shadowed: false, result };
  }

  /** 每次运行收尾：写 run_summary（seal）。没有行动也要写——空跑也是数据。 */
  function summary(extra = {}) {
    if (!shadowing) return null;
    const base = {
      v: VERSION,
      kind: 'run_summary',
      ts: nowFn(),
      run_id: runId,
      domain,
      actor,
      seq: ++seq,
      mode,
      actions: counts.actions,
      wouldDo: counts.wouldDo,
      executed: counts.executed,
      head: lastActionHash || GENESIS,
      seal: true,
      prev,
      ...extra,
    };
    const rec = { ...base, hash: computeHash(base) };
    prev = rec.hash;
    const written = append(rec);
    unlock();                       // seal 写完 = 本次运行的手结束，链交给下一个进程
    return written;
  }

  return {
    mode,
    domain,
    runId,
    logPath,
    get shadowing() { return shadowing; },
    get counts() { return { ...counts }; },
    record,
    run,
    summary,
    close() { closed = true; unlock(); },
  };
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------
function cli(argv = process.argv.slice(2)) {
  const cmd = argv[0];
  const get = (name, def = null) => {
    const i = argv.indexOf(name);
    return i >= 0 && argv[i + 1] ? argv[i + 1] : def;
  };
  const logPath = get('--log', process.env.SHADOW_LOG || null);
  const json = argv.includes('--json');

  if (!cmd || cmd === '--help' || cmd === '-h') {
    console.log(`shadow.js — 影子期记录复核

用法：
  node scripts/shadow.js verify --log <file> [--json]   校验哈希链（exit 0 通过 / 1 断链）
  node scripts/shadow.js report --log <file> [--json]   汇总：本会做什么 / 实际做了什么
  node scripts/shadow.js tail   --log <file> [-n 20]     看最近记录
`);
    return 0;
  }
  if (!logPath) { console.error('❌ 需要 --log <file>（或 SHADOW_LOG）'); return 2; }
  if (!fs.existsSync(logPath)) { console.error(`❌ 日志不存在：${logPath}`); return 2; }

  if (cmd === 'verify') {
    const r = verifyLog(logPath);
    if (json) console.log(JSON.stringify(r, null, 2));
    else {
      console.log(`${r.valid ? '✅' : '❌'} 链${r.valid ? '完整' : `断裂@第 ${r.brokenAt} 条（${r.reason}）`} · ${r.entries} 条 · seal=${r.sealed ? '有' : '缺'}`);
      console.log(`   runs: ${r.runs.join(', ') || '(无)'} · head: ${r.headHash || '(空)'}`);
      if (r.tailCorrupt) console.log('   ⚠️ 末尾有半行记录：进程被杀时的截断，链本身未被动过（已按「尾部损坏」而非「断链」计）');
      if (r.valid && !r.sealed) console.log('   ⚠️ 缺 run_summary：可能是尾部被截断，或写入中途崩溃');
    }
    return r.valid ? 0 : 1;
  }

  if (cmd === 'report') {
    const s = summarizeLog(logPath);
    if (json) { console.log(JSON.stringify(s, null, 2)); return s.chain.valid ? 0 : 1; }
    console.log(`📄 ${s.log}`);
    console.log(`   时间：${s.firstTs || '(空)'} → ${s.lastTs || '(空)'} · 运行 ${s.runs} 次 · 记录 ${s.entries} 条`);
    console.log(`   动作：${s.actions} 条（影子 ${s.wouldDo} / 已执行 ${s.executed}）`);
    for (const [k, v] of Object.entries(s.byAction).sort((a, b) => b[1].total - a[1].total)) {
      console.log(`     ${k.padEnd(28)} 总 ${String(v.total).padStart(3)} ｜ 影子 ${String(v.shadowed).padStart(3)} ｜ 执行 ${String(v.executed).padStart(3)}`);
    }
    const c = s.chain;
    console.log(`   链：${c.valid ? '✅ 完整' : `❌ 断裂@${c.brokenAt} ${c.reason}`} · seal=${c.sealed ? '有' : '缺'} · head=${c.headHash ? c.headHash.slice(0, 16) + '…' : '(空)'}`);
    return c.valid ? 0 : 1;
  }

  if (cmd === 'tail') {
    const n = Number(get('-n', '20')) || 20;
    const rows = readLog(logPath).slice(-n);
    for (const r of rows) console.log(JSON.stringify(r));
    return 0;
  }

  console.error(`❌ 未知命令：${cmd}`);
  return 2;
}

module.exports = { MODE, GENESIS, createShadow, verifyLog, summarizeLog, readLog, canonical, sha256, genRunId };

if (require.main === module) process.exitCode = cli();
