'use strict';
/**
 * CST-01 —— 兼容层（dogfood 期，2026-12-17 起）
 *
 * 实现已收敛到 csb-core/cst（唯一实现）。本文件只做转发，保留原文件名与原导出名，
 * 让 scripts/* 的两处调用点零改动地走内核。
 *
 * 原实现保留在 lib/cst.js.bak-20261217（回滚：cp 回来即可；*.bak-* 已在 .gitignore）。
 *
 * ── 为什么是「纯转发」而不是「包一层保留原导出」（2026-12-17 定）──
 * 美硅 12-16 的接法（af9cf27）保留了本仓原 8 个导出，并把 core 的毫秒削回秒精度。
 * 实测代价：`cst-drift-gate` 18 项仍报漂移（缺 businessDayOf/businessMonthOf 等 core 导出，
 * 且 cstIso 输出与 canonical 不同形）——「唯一实现」变成了「唯一实现 + 一份本地格式化」。
 * 本仓那 5 个多出来的导出（toCstIso / partsOf / OFFSET_MS / OFFSET_LABEL / DAY_MS）
 * 经 grep lib/ scripts/ modules/ test/ **全仓零调用点** → 不带进 core（不预留）。
 * 已知行为差异（实测）：
 *   1) cstIso/cstNow 现带毫秒：`…T00:00:00.000+08:00`（原为秒精度）。
 *      影响面：影子账本 ts 字段、relay-watchdog 的 nowIso()。两者都只做「同一份日志内
 *      的字符串比较」，与 canon 同形后跨仓可比；旧日志仍可 verify（哈希按记录原样算）。
 *   2) 不导出 toCstIso / partsOf / OFFSET_MS / OFFSET_LABEL / DAY_MS。
 *
 * 版本契约（§9 · 2026-12-16 起）：两个入口（relay-watchdog.js / shadow.js）各自
 * `assertCompat('0.1', { who: 'csb-awakening-standard' })` —— 不匹配直接抛
 * CSB_CORE_VERSION_MISMATCH，不静默降级。
 *
 * 在那之前 —— **别在这里加逻辑**，加就破坏了「唯一实现」。
 */
module.exports = require('../vendor/csb-core/cst');
