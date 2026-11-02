'use strict';

/**
 * shadow.js 单测（P1-3）
 * 验收点：影子模式不执行 · 记录可复核（哈希链） · 篡改/截断可发现 · off 模式照常执行
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const { createShadow, verifyLog, summarizeLog } = require('../scripts/shadow.js');

const SCRIPT = path.join(__dirname, '..', 'scripts', 'shadow.js');

function tmpLog(name = 'shadow.jsonl') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'csb-shadow-'));
  return { dir, file: path.join(dir, name) };
}

test('shadow 模式：run() 不执行 fn，且记下 would', () => {
  const { dir, file } = tmpLog();
  let called = false;
  const sh = createShadow({ domain: 'test', logPath: file, runId: 'run-1' });
  const r = sh.run('demo.action', () => { called = true; return 42; }, { subject: 'x', would: '本来要做的事', risk: 'write' });
  sh.summary({ note: 'ok' });

  assert.strictEqual(called, false, '影子模式下 fn 绝不能被调用');
  assert.deepStrictEqual(r, { executed: false, shadowed: true });
  const rows = fs.readFileSync(file, 'utf8').trim().split('\n').map(JSON.parse);
  assert.strictEqual(rows[0].executed, false);
  assert.strictEqual(rows[0].would, '本来要做的事');
  assert.strictEqual(rows[0].risk, 'write');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('off 模式：run() 真执行且不写日志', () => {
  const { dir, file } = tmpLog();
  let called = 0;
  const sh = createShadow({ mode: 'off', domain: 'test', logPath: file });
  const r = sh.run('demo.action', () => { called++; return 'done'; });
  sh.summary();

  assert.strictEqual(called, 1);
  assert.strictEqual(r.executed, true);
  assert.strictEqual(r.result, 'done');
  assert.strictEqual(fs.existsSync(file), false, 'off 模式不应产生影子日志');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('哈希链：完整日志 verify 通过且有 seal', () => {
  const { dir, file } = tmpLog();
  const sh = createShadow({ domain: 'test', logPath: file, runId: 'run-2' });
  sh.record('a.one', { subject: 's1', would: '做 a' });
  sh.record('a.two', { subject: 's2', would: '做 b' });
  sh.summary({ nodesEvaluated: 2 });
  sh.close();

  const v = verifyLog(file);
  assert.strictEqual(v.valid, true);
  assert.strictEqual(v.entries, 3);
  assert.strictEqual(v.sealed, true);
  assert.match(v.headHash, /^[0-9a-f]{64}$/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('哈希链：改一条内容 → 断链点准确报出', () => {
  const { dir, file } = tmpLog();
  const sh = createShadow({ domain: 'test', logPath: file });
  sh.record('a.one', { subject: 's1', would: '原始内容' });
  sh.record('a.two', { subject: 's2', would: '第二条' });
  sh.summary();

  const rows = fs.readFileSync(file, 'utf8').trim().split('\n');
  const tampered = JSON.parse(rows[0]);
  tampered.would = '被改过的内容';
  rows[0] = JSON.stringify(tampered);
  fs.writeFileSync(file, rows.join('\n') + '\n');

  const v = verifyLog(file);
  assert.strictEqual(v.valid, false);
  assert.strictEqual(v.brokenAt, 1);
  assert.match(v.reason, /hash 不匹配/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('哈希链：尾部截断 → 链仍完整但 seal 缺失（如实暴露）', () => {
  const { dir, file } = tmpLog();
  const sh = createShadow({ domain: 'test', logPath: file });
  sh.record('a.one', { subject: 's1', would: '做 a' });
  sh.summary();
  const rows = fs.readFileSync(file, 'utf8').trim().split('\n');
  fs.writeFileSync(file, rows[0] + '\n');   // 去掉 run_summary

  const v = verifyLog(file);
  assert.strictEqual(v.valid, true, '链条本身没断');
  assert.strictEqual(v.sealed, false, '但没有 seal —— 必须能被看出来');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('report 汇总：影子 / 执行分开计数', () => {
  const { dir, file } = tmpLog();
  const sh = createShadow({ domain: 'relay', logPath: file });
  sh.record('relay.warn', { subject: '甲', would: '提醒' });
  sh.record('relay.skip', { subject: '乙', would: '跳过' });
  sh.summary();

  const s = summarizeLog(file);
  assert.strictEqual(s.runs, 1);
  assert.strictEqual(s.actions, 2);
  assert.strictEqual(s.wouldDo, 2);
  assert.strictEqual(s.executed, 0);
  assert.strictEqual(s.byAction['relay.warn'].shadowed, 1);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('CLI：verify 返回码 0=完整 / 1=断链 / 2=参数错', () => {
  const { dir, file } = tmpLog();
  const sh = createShadow({ domain: 'test', logPath: file });
  sh.record('a.one', { would: 'x' });
  sh.summary();

  const ok = (() => { try { execFileSync('node', [SCRIPT, 'verify', '--log', file], { stdio: 'pipe' }); return 0; } catch (e) { return e.status; } })();
  assert.strictEqual(ok, 0);

  const rows = fs.readFileSync(file, 'utf8').trim().split('\n');
  const r0 = JSON.parse(rows[0]); r0.would = 'tampered'; rows[0] = JSON.stringify(r0);
  fs.writeFileSync(file, rows.join('\n') + '\n');
  const bad = (() => { try { execFileSync('node', [SCRIPT, 'verify', '--log', file], { stdio: 'pipe' }); return 0; } catch (e) { return e.status; } })();
  assert.strictEqual(bad, 1);

  const missing = (() => { try { execFileSync('node', [SCRIPT, 'verify'], { stdio: 'pipe' }); return 0; } catch (e) { return e.status; } })();
  assert.strictEqual(missing, 2);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('影子模式缺 logPath 直接拒启（不允许无账的影子期）', () => {
  assert.throws(() => createShadow({ domain: 'test' }), /logPath 必填/);
});
