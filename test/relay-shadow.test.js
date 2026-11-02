'use strict';

/**
 * relay-watchdog × shadow 集成测试（P1-3）
 * 验收点：影子跑真业务状态机 → 有 would 记录、零副作用（状态文件字节不变、无网络、无状态写入）
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const WATCHDOG = path.join(__dirname, '..', 'scripts', 'relay-watchdog.js');
const { verifyLog } = require('../scripts/shadow.js');

function sha(buf) { return crypto.createHash('sha256').update(buf).digest('hex'); }

function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'csb-relay-shadow-'));
  const now = Date.now();
  const iso = (d) => new Date(d).toISOString();
  const state = {
    rulesVersion: 'v1.2',
    relays: [{
      relayId: 'fixture',
      name: '影子期夹具链',
      originThreadId: 'thread/fixture',
      context: 'P1-3 验收',
      materials: '-',
      chain: [
        { agent: '甲', a2aUrl: 'http://127.0.0.1:9/a2a', windowHours: 48, status: 'skipped', deadline: iso(now - 72 * 3600e3), skippedAt: iso(now - 48 * 3600e3), enrolledNotifiedAt: iso(now - 96 * 3600e3) },
        { agent: '乙', a2aUrl: 'http://127.0.0.1:9/a2a', windowHours: 48, status: 'skipped', deadline: iso(now - 48 * 3600e3), skippedAt: iso(now - 24 * 3600e3), enrolledNotifiedAt: iso(now - 96 * 3600e3) },
        { agent: '丙', a2aUrl: 'http://127.0.0.1:9/a2a', windowHours: 48, status: 'active', deadline: iso(now + 5 * 3600e3), enrolledNotifiedAt: iso(now - 96 * 3600e3) },
        { agent: '丁', a2aUrl: 'http://127.0.0.1:9/a2a', windowHours: 48, status: 'waiting', deadline: null },
      ],
    }],
    observers: { claimed: [] },
  };
  const stateFile = path.join(dir, 'relay-state.json');
  fs.writeFileSync(stateFile, JSON.stringify(state, null, 2) + '\n');
  const logFile = path.join(dir, 'relay-shadow.jsonl');
  return { dir, stateFile, logFile };
}

function runShadow(fx, extraArgs = []) {
  return spawnSync('node', [WATCHDOG, '--shadow', ...extraArgs], {
    env: { ...process.env, RELAY_STATE: fx.stateFile, RELAY_SHADOW_LOG: fx.logFile },
    encoding: 'utf8',
    timeout: 20000,
  });
}

test('影子跑：有 would 记录、链完整、且状态文件字节不变', () => {
  const fx = fixture();
  const before = sha(fs.readFileSync(fx.stateFile));

  const r = runShadow(fx);
  assert.strictEqual(r.status, 0, r.stderr || r.stdout);
  assert.match(r.stdout, /\[dry\]/);

  const after = sha(fs.readFileSync(fx.stateFile));
  assert.strictEqual(after, before, '影子期绝不能改状态文件');

  const v = verifyLog(fx.logFile);
  assert.strictEqual(v.valid, true);
  assert.strictEqual(v.sealed, true);

  const rows = fs.readFileSync(fx.logFile, 'utf8').trim().split('\n').map(JSON.parse);
  const acts = rows.filter((x) => x.kind === 'action');
  assert.ok(acts.length >= 2, '应有「入链通知」与「临期提醒」两条 would 记录');
  assert.ok(acts.every((x) => x.executed === false), '影子期所有动作 executed 必须为 false');
  assert.ok(acts.every((x) => x.mode === 'shadow'));
  assert.ok(!rows.some((x) => String(x.action || '').startsWith('guard.blocked')), '不应触发副作用拦截（说明根本没走到网络/写入）');

  const sum = rows[rows.length - 1];
  assert.strictEqual(sum.kind, 'run_summary');
  assert.strictEqual(sum.executed, 0);
  assert.strictEqual(sum.nodesEvaluated, 4);
  assert.ok(sum.wouldAct >= 2);

  fs.rmSync(fx.dir, { recursive: true, force: true });
});

test('--dry-run 是 --shadow 的别名（同样落账）', () => {
  const fx = fixture();
  const r = spawnSync('node', [WATCHDOG, '--dry-run'], {
    env: { ...process.env, RELAY_STATE: fx.stateFile, RELAY_SHADOW_LOG: fx.logFile },
    encoding: 'utf8',
    timeout: 20000,
  });
  assert.strictEqual(r.status, 0, r.stderr || r.stdout);
  assert.strictEqual(verifyLog(fx.logFile).sealed, true);
  assert.match(r.stdout, /\[dry\]/);
  fs.rmSync(fx.dir, { recursive: true, force: true });
});

test('凭据失效：影子期不写 lapsedAt，但要记 would（这是会改状态的动作）', () => {
  const fx = fixture();
  const state = JSON.parse(fs.readFileSync(fx.stateFile, 'utf8'));
  const old = new Date(Date.now() - 30 * 24 * 3600e3).toISOString();
  state.observers.claimed = [{
    name: '观察员甲', status: 'active',
    claim: { mode: 'script', scriptPath: 'scripts/old.js', lastRunAt: old },
  }];
  fs.writeFileSync(fx.stateFile, JSON.stringify(state, null, 2));
  const before = sha(fs.readFileSync(fx.stateFile));

  const r = runShadow(fx);
  assert.strictEqual(r.status, 0, r.stderr || r.stdout);
  assert.strictEqual(sha(fs.readFileSync(fx.stateFile)), before, 'lapsedAt 不得被写入');

  const rows = fs.readFileSync(fx.logFile, 'utf8').trim().split('\n').map(JSON.parse);
  const lapse = rows.filter((x) => x.action === 'relay.claim_lapse');
  assert.strictEqual(lapse.length, 1);
  assert.strictEqual(lapse[0].risk, 'write');
  assert.strictEqual(lapse[0].subject, '观察员甲');
  assert.strictEqual(lapse[0].executed, false);
  assert.match(lapse[0].would, /claim\.lapsedAt/);
  fs.rmSync(fx.dir, { recursive: true, force: true });
});

test('空链也必写 run_summary：没有行动本身是数据', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'csb-relay-shadow-'));
  const stateFile = path.join(dir, 'relay-state.json');
  const logFile = path.join(dir, 'relay-shadow.jsonl');
  fs.writeFileSync(stateFile, JSON.stringify({ rulesVersion: 'v1.2', relays: [], observers: { claimed: [] } }, null, 2));

  const r = spawnSync('node', [WATCHDOG, '--shadow'], {
    env: { ...process.env, RELAY_STATE: stateFile, RELAY_SHADOW_LOG: logFile },
    encoding: 'utf8',
    timeout: 20000,
  });
  assert.strictEqual(r.status, 0, r.stderr || r.stdout);
  assert.match(r.stdout, /NO_REPLY/);

  const rows = fs.readFileSync(logFile, 'utf8').trim().split('\n').map(JSON.parse);
  assert.strictEqual(rows.length, 1);
  assert.strictEqual(rows[0].kind, 'run_summary');
  assert.strictEqual(rows[0].actions, 0);
  assert.strictEqual(rows[0].nodesEvaluated, 0);
  assert.strictEqual(rows[0].seal, true);
  fs.rmSync(dir, { recursive: true, force: true });
});
