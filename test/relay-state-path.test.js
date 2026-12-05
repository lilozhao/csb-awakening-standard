'use strict';
/**
 * relay 状态文件路径解析（AW-14 · 2026-12-05）
 *
 * 评审判据：巡航与公开同步必须读**同一份**状态文件。
 * 旧实现两侧各写一遍解析，同步侧写死 `docs/relay-state.json`：
 * 只要巡航实际读的是 RELAY_STATE 指定的另一份，同步就会把旧状态推到公开 URL，
 * 而且两边都不报错 —— 「链活着」的公开读数与实际脱钩。
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const { resolveStatePath, candidates } = require('../lib/relay-state');
const WATCHDOG = path.join(ROOT, 'scripts', 'relay-watchdog.js');

function withEnv(env, fn) {
  const old = {};
  for (const k of Object.keys(env)) { old[k] = process.env[k]; process.env[k] = env[k]; }
  try { return fn(); } finally {
    for (const k of Object.keys(env)) { if (old[k] === undefined) delete process.env[k]; else process.env[k] = old[k]; }
  }
}

test('RELAY_STATE 指向存在的文件时优先采用', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'csb-relay-state-'));
  const f = path.join(dir, 'custom-state.json');
  fs.writeFileSync(f, '{"relays":[]}');
  withEnv({ RELAY_STATE: f }, () => {
    assert.strictEqual(resolveStatePath(), f);
  });
});

test('RELAY_STATE 指向不存在的文件 → 回落到候选链，不返回幽灵路径', () => {
  const ghost = path.join(os.tmpdir(), 'definitely-not-here-csb.json');
  withEnv({ RELAY_STATE: ghost }, () => {
    const p = resolveStatePath();
    assert.notStrictEqual(p, ghost);
    assert.ok(fs.existsSync(p), `回落路径应存在：${p}`);
  });
});

test('候选顺序固定：env > docs > 根 > example', () => {
  withEnv({ RELAY_STATE: '/x/env.json' }, () => {
    const c = candidates().map((p) => (path.isAbsolute(p) && p.startsWith(ROOT) ? path.relative(ROOT, p) : p));
    assert.deepStrictEqual(c, [
      '/x/env.json',
      path.join('docs', 'relay-state.json'),
      'relay-state.json',
      'relay-state.example.json',
    ]);
  });
});

test('巡航与同步解析到同一个文件（源码层面单一入口）', () => {
  // 判据：两个脚本都不许自己拼 relay-state 路径，只能 require lib/relay-state
  for (const rel of ['scripts/relay-watchdog.js', 'scripts/sync-relay-state.js']) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.ok(/require\(['"]\.\.\/lib\/relay-state['"]\)/.test(src), `${rel} 必须 require lib/relay-state`);
    assert.ok(!/['"]docs['"],\s*['"]relay-state\.json['"]/.test(src), `${rel} 不许自己拼 docs/relay-state.json`);
    assert.ok(/resolveStatePath\(\)/.test(src), `${rel} 必须调用 resolveStatePath()`);
  }
});

test('巡航把同一路径传给同步子进程（不靠子进程再猜一遍）', () => {
  const src = fs.readFileSync(WATCHDOG, 'utf8');
  assert.ok(/RELAY_STATE:\s*STATE_FILE/.test(src), 'execFile 调用同步时应显式带 RELAY_STATE=STATE_FILE');
});
