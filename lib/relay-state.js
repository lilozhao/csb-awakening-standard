'use strict';
/**
 * lib/relay-state.js —— relay 状态文件的**唯一解析入口**（AW-14，2026-12-05）
 *
 * 背景：巡航（relay-watchdog）按「env > docs/ > 根目录 > example」四级解析，
 * 而同步（sync-relay-state）把路径写死成 `docs/relay-state.json`。
 * 只要巡航实际读的是另一份（RELAY_STATE 指了别处、或 clone 环境没 docs），
 * 同步就会把**另一份旧状态**推到公开 URL——「链活着」的公开读数与真实巡航脱钩，
 * 且两边都不报错。两份解析逻辑各自看着都对，所以只能靠合并成单一入口来消掉。
 *
 * 判据：本文件是唯一实现；两个脚本都必须 require 它，不得自行拼路径。
 */
const fs = require('fs');
const path = require('path');

const WS = path.join(__dirname, '..');

/** 候选顺序固定，第一个存在的胜出；都不存在时返回期望路径（调用方自己决定报错还是 NO_REPLY） */
function candidates() {
  return [
    process.env.RELAY_STATE || null,
    path.join(WS, 'docs', 'relay-state.json'),
    path.join(WS, 'relay-state.json'),
    path.join(WS, 'relay-state.example.json'),
  ].filter(Boolean);
}

/** 解析出实际要读的状态文件绝对路径 */
function resolveStatePath() {
  for (const p of candidates()) {
    if (fs.existsSync(p)) return p;
  }
  return path.join(WS, 'docs', 'relay-state.json');
}

module.exports = { WS, candidates, resolveStatePath };
