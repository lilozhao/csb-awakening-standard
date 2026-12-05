'use strict';
/**
 * 影子账本 · 并发与续链（AW-08 · 2026-12-05）
 *
 * 评审判据：同一份日志被多个进程先后/同时写入时，哈希链必须仍可验。
 * 旧实现两处必断：
 *   ① 每个进程从 GENESIS 起链 —— 同一文件第二次运行，第一条 prev 就对不上；
 *   ② 没有写锁 —— 两个进程交错落盘，链序打乱（看起来与「被篡改」一模一样）。
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SHADOW = path.join(__dirname, '..', 'scripts', 'shadow.js');
const { createShadow, verifyLog, readLog } = require('../scripts/shadow.js');

function tmpLog() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'csb-shadow-chain-'));
  return path.join(dir, 'shadow.jsonl');
}

test('同一进程两次运行追加到同一文件：链不断、两条 seal', () => {
  const log = tmpLog();
  for (const tag of ['run-1', 'run-2']) {
    const s = createShadow({ domain: 'test', logPath: log, actor: tag });
    s.record('a.b', { subject: tag, risk: 'read' });
    s.summary({ tag });
  }
  const v = verifyLog(log);
  assert.strictEqual(v.valid, true, `链应完整，实际断裂@${v.brokenAt}：${v.reason}`);
  assert.strictEqual(v.sealed, true);
  assert.strictEqual(v.runs.length, 2);
  // seq 全局递增，不重置
  const seqs = readLog(log).map((r) => r.seq);
  assert.deepStrictEqual(seqs, [...seqs].sort((a, b) => a - b));
  assert.strictEqual(new Set(seqs).size, seqs.length, 'seq 不允许重复');
});

test('第二个进程从文件尾部续链，而不是从 GENESIS', () => {
  const log = tmpLog();
  const script = (tag) => `
    const { createShadow } = require(${JSON.stringify(SHADOW)});
    const s = createShadow({ domain: 'test', logPath: ${JSON.stringify(log)}, actor: ${JSON.stringify(tag)} });
    s.record('a.b', { subject: ${JSON.stringify(tag)}, risk: 'read' });
    s.summary({ tag: ${JSON.stringify(tag)} });
  `;
  for (const tag of ['p1', 'p2', 'p3']) {
    const r = spawnSync(process.execPath, ['-e', script(tag)], { encoding: 'utf8' });
    assert.strictEqual(r.status, 0, `子进程 ${tag} 失败：${r.stderr}`);
  }
  const v = verifyLog(log);
  assert.strictEqual(v.valid, true, `链应完整，实际断裂@${v.brokenAt}：${v.reason}`);
  assert.strictEqual(v.runs.length, 3);
});

test('四个进程并发写同一文件：链仍完整（写锁串行化）', () => {
  const log = tmpLog();
  const script = (tag) => `
    const { createShadow } = require(${JSON.stringify(SHADOW)});
    const s = createShadow({ domain: 'test', logPath: ${JSON.stringify(log)}, actor: ${JSON.stringify(tag)} });
    for (let i = 0; i < 5; i++) s.record('a.batch', { subject: '${tag}-' + i, risk: 'read' });
    s.summary({ tag: '${tag}' });
  `;
  const kids = ['c1', 'c2', 'c3', 'c4'].map((tag) => new Promise((resolve) => {
    const { spawn } = require('child_process');
    const p = spawn(process.execPath, ['-e', script(tag)]);
    let err = '';
    p.stderr.on('data', (d) => { err += d; });
    p.on('close', (code) => resolve({ tag, code, err }));
  }));
  return Promise.all(kids).then((rs) => {
    for (const r of rs) assert.strictEqual(r.code, 0, `${r.tag} 失败：${r.err}`);
    const v = verifyLog(log);
    assert.strictEqual(v.valid, true, `并发写后链断裂@${v.brokenAt}：${v.reason}`);
    assert.strictEqual(v.runs.length, 4);
    assert.strictEqual(v.sealed, true);
    assert.strictEqual(readLog(log).filter((r) => r.kind === 'action').length, 20);
  });
});

test('锁在 summary 后释放（后续运行无需等待）', () => {
  const log = tmpLog();
  const s = createShadow({ domain: 'test', logPath: log });
  s.record('x', { risk: 'read' });
  s.summary();
  assert.strictEqual(fs.existsSync(`${log}.lock`), false, 'summary 后不应残留 lock');
  // 立刻再起一轮，若锁没释放这里会等满超时才失败
  const t0 = Date.now();
  const s2 = createShadow({ domain: 'test', logPath: log });
  s2.record('y', { risk: 'read' });
  s2.summary();
  assert.ok(Date.now() - t0 < 3000, '第二轮不应因残留锁而等待');
  assert.strictEqual(verifyLog(log).valid, true);
});

test('末尾半行 = 尾部损坏，不判断链（区别于篡改）', () => {
  const log = tmpLog();
  const s = createShadow({ domain: 'test', logPath: log });
  s.record('a', { risk: 'read' });
  s.summary();
  fs.appendFileSync(log, '{"crash":');          // 崩溃截断
  const v = verifyLog(log);
  assert.strictEqual(v.valid, true, '只有末尾半行时，链本身应判完整');
  assert.strictEqual(v.tailCorrupt, true, '应单独标出尾部损坏');
  assert.strictEqual(v.sealed, true, 'seal 已写过，不应因半行丢失');
});

test('中间半行 = 断链（崩溃解释不了）', () => {
  const log = tmpLog();
  const s = createShadow({ domain: 'test', logPath: log });
  s.record('a', { risk: 'read' });
  s.summary();
  fs.appendFileSync(log, '{"crash":');
  const s2 = createShadow({ domain: 'test', logPath: log });
  s2.record('b', { risk: 'read' });
  s2.summary();
  const v = verifyLog(log);
  assert.strictEqual(v.valid, false);
  assert.strictEqual(v.brokenAt, 3);
});

test('尾部半行（进程被杀）不参与续链，后续仍可写', () => {
  const log = tmpLog();
  const s = createShadow({ domain: 'test', logPath: log });
  s.record('a', { risk: 'read' });
  s.summary();
  fs.appendFileSync(log, '{"broken":');           // 模拟崩溃留下的半行
  const s2 = createShadow({ domain: 'test', logPath: log });
  s2.record('b', { risk: 'read' });
  s2.summary();
  // 续链不应把新记录接到半行上 —— 新记录必须接在最后一个**完整**记录之后
  const rows = readLog(log);
  const lastGood = rows.filter((r) => !r.__parseError).pop();
  assert.strictEqual(lastGood.kind, 'run_summary');
  assert.strictEqual(lastGood.seal, true);
  // 半行夹在中间 → 按断链计，断点定位在那半行，不是新记录
  assert.strictEqual(verifyLog(log).brokenAt, 3);
});
