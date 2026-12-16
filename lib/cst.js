'use strict';
/**
 * lib/cst.js —— CST（UTC+8）时间口径的唯一入口
 *
 * 2026-12-05 建立（CST-01 · 一澜定：CST 为主，UTC 只作参考）。
 *
 * 为什么不能直接用 `new Date().toISOString()`：
 *   它是 UTC，北京 00:00–08:00 落盘会归到前一天；文件名按日切也会错。
 * 为什么不能用 `getTimezoneOffset()` 自己换算：
 *   正确性取决于进程 TZ —— TZ=UTC 时输出比真实时刻早 8 小时，标签却写 +08:00，
 *   同一行代码有两个答案。
 * 所以这里把偏移**写死** +08:00，不读进程时区，不依赖系统 tzdata。
 */

const OFFSET_MS = 8 * 3600 * 1000;
const OFFSET_LABEL = '+08:00';
const DAY_MS = 86400 * 1000;

const pad2 = (n) => String(n).padStart(2, '0');

/** 某一瞬间在 CST 下的字段 */
function partsOf(ms) {
  const d = new Date(ms + OFFSET_MS);
  return {
    y: d.getUTCFullYear(),
    mo: d.getUTCMonth() + 1,
    d: d.getUTCDate(),
    h: d.getUTCHours(),
    mi: d.getUTCMinutes(),
    s: d.getUTCSeconds(),
  };
}

/** CST 日历日 YYYY-MM-DD */
function businessDay(ms = Date.now()) {
  const p = partsOf(ms);
  return `${p.y}-${pad2(p.mo)}-${pad2(p.d)}`;
}

/** CST 完整时刻 YYYY-MM-DDTHH:mm:ss+08:00 */
function cstIso(ms = Date.now()) {
  const p = partsOf(ms);
  return `${p.y}-${pad2(p.mo)}-${pad2(p.d)}T${pad2(p.h)}:${pad2(p.mi)}:${pad2(p.s)}${OFFSET_LABEL}`;
}

/** 此刻（CST）的 ISO 串 */
function cstNow() {
  return cstIso(Date.now());
}

/**
 * 兼容旧调用点：把任意时刻归一成 CST 的 ISO 串。
 * 有意提供与 toISOString() 同形的名字，替换时只改 import。
 */
function toCstIso(value) {
  if (value === undefined) return cstNow();
  if (value instanceof Date) return cstIso(value.getTime());
  if (typeof value === 'number') return cstIso(value);
  const t = Date.parse(String(value));
  return Number.isNaN(t) ? null : cstIso(t);
}

module.exports = { OFFSET_MS, OFFSET_LABEL, DAY_MS, businessDay, cstIso, cstNow, toCstIso, partsOf };
