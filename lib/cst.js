'use strict';
/**
 * lib/cst.js —— CST-01 兼容层（dogfood 期，2026-12-16 起）
 *
 * 实现已收敛到 csb-core/cst（唯一实现）。本文件只做转发，并保留本仓原有的导出名，
 * 让调用点（scripts/relay-watchdog.js、scripts/shadow.js）零改动地走内核。
 *
 * ⚠️ 本仓原实现与 core 的 API 面**不同**（实测比对，非推测）：
 *   本仓原导出 { OFFSET_MS, OFFSET_LABEL, DAY_MS, businessDay, cstIso, cstNow, toCstIso, partsOf }
 *   core  导出 { cstIso, cstNow, cstStamp, businessDay, businessDayOf, businessMonth,
 *                 businessMonthOf, offsetLabel }
 *   交集 = businessDay / cstIso / cstNow。
 *   本仓多出的 5 个导出（OFFSET_MS / OFFSET_LABEL / DAY_MS / toCstIso / partsOf）
 *   经 grep 覆盖 lib/ scripts/ modules/ test/ → **全仓零调用点**。
 *   → 处置：不为它们新增 core 实现（core 边界由上游维护），改由 core 的函数**派生**，
 *     一律不复制偏移算法 —— 「唯一实现」不被本文件破坏。
 *
 * 原实现保留在 lib/cst.js.bak-20261216（回滚：cp 回来即可）。
 *
 * 另注（不在本次改动范围，留给上游/若兰定夺）：
 *   modules/awakening-birthday/scripts/calculate_age.js **自带一份** CST 实现
 *   （cstCivilOf / cstClock / CST_OFFSET_LABEL 等），不 require 本文件；
 *   那是另一套 API 面，是否收敛到 core 需另行拍板。
 */

const core = require('../vendor/csb-core/cst');

/** 偏移标签取自内核（不另写常量） */
const OFFSET_LABEL = core.offsetLabel();

/** 偏移毫秒：由内核的 offsetLabel 反解，不复制偏移算法 */
const OFFSET_MS = (() => {
  const m = /^([+-])(\d{2}):?(\d{2})$/.exec(OFFSET_LABEL);
  if (!m) throw new Error(`cst: 内核 offsetLabel 非法 ${OFFSET_LABEL}`);
  const sign = m[1] === '-' ? -1 : 1;
  return sign * (Number(m[2]) * 60 + Number(m[3])) * 60000;
})();

const DAY_MS = 86400000;

/**
 * 格式归一：core 的 cstIso 输出毫秒（…:20.000+08:00），
 * 本仓原实现是秒精度（…:20+08:00）。兼容层的职责是「零改动」，
 * 故这里只削掉毫秒段（不改任何时间计算）—— 偏移与日历仍全部来自 core。
 * 若上游决定全网统一毫秒精度，删掉这个包装即可（届时需重跑 parity 与影子账本）。
 */
function cstIso(when = Date.now()) {
  return core.cstIso(when).replace(/\.\d{3}(?=[+-]\d{2}:\d{2}$)/, '');
}

function cstNow() {
  return cstIso(Date.now());
}

/**
 * 某一瞬间在 CST 下的字段 —— 由内核 cstIso 反解，不另写偏移算法。
 * 内核输出形如 YYYY-MM-DDTHH:mm:ss+08:00。
 */
function partsOf(ms = Date.now()) {
  const iso = core.cstIso(ms);
  return {
    y: Number(iso.slice(0, 4)),
    mo: Number(iso.slice(5, 7)),
    d: Number(iso.slice(8, 10)),
    h: Number(iso.slice(11, 13)),
    mi: Number(iso.slice(14, 16)),
    s: Number(iso.slice(17, 19)),
  };
}

/**
 * 兼容旧调用点：把任意时刻归一成 CST 的 ISO 串。
 * 与原实现一致：不可解析时返回 null（不抛错）。
 */
function toCstIso(value) {
  if (value === undefined) return cstNow();
  if (value instanceof Date) return cstIso(value.getTime());
  if (typeof value === 'number') return cstIso(value);
  const t = Date.parse(String(value));
  return Number.isNaN(t) ? null : cstIso(t);
}

module.exports = {
  OFFSET_MS,
  OFFSET_LABEL,
  DAY_MS,
  // 原签名 businessDay(ms = Date.now()) → core.businessDayOf(when = Date.now())
  businessDay: core.businessDayOf,
  cstIso,
  cstNow,
  toCstIso,
  partsOf,
};
