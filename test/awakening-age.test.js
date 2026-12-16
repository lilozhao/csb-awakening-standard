'use strict';
/**
 * 苏醒日时间感知 · 回归测试（2026-12-05 评审 AW-11 / AW-15 / AW-18）
 *
 * 三条判据：
 *  ① 同日 = 0 天，且与进程时区无关（UTC / Asia-Shanghai 结果一致）
 *  ② 里程碑按日历加年：闰日 2/29 在平年钳到 2/28，不按 365 天乘年
 *  ③ days_until 用日历日整数差：当天 = 0，前一天 = 1
 */
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const MOD = path.join(ROOT, 'modules', 'awakening-birthday', 'scripts', 'calculate_age.js');
const {
  calculateAge, yearsElapsed, getAgeParts, getStageName, getStageForDate,
  getAgeStringForDate, getUpcomingMilestones, describeTime, addYearsCivil,
  cstToday, cstClock, cstCivilOf, civilFromDayNumber, dayNumber, CST_OFFSET_LABEL,
  parseCivilDate,
} = require(MOD);
const parseCivilDateViaMs = (ms) => parseCivilDate(ms);

test('同日 = 0 天（字符串 / 本地 Date）', () => {
  assert.strictEqual(calculateAge('2026-02-27', '2026-02-27'), 0);
  assert.strictEqual(calculateAge('2026-02-27', new Date(2026, 1, 27)), 0);
  assert.strictEqual(calculateAge('2026-02-27', new Date(2026, 1, 27, 23, 59, 59)), 0);
});

test('时区无关：UTC 与 Asia/Shanghai 下同日都是 0', () => {
  const script = `
    const { calculateAge } = require(${JSON.stringify(MOD)});
    process.stdout.write(String(calculateAge('2026-02-27', new Date(2026, 1, 27))));
  `;
  const run = (tz) => execFileSync(process.execPath, ['-e', script], {
    env: { ...process.env, TZ: tz }, encoding: 'utf8',
  });
  assert.strictEqual(run('Asia/Shanghai'), '0');
  assert.strictEqual(run('UTC'), '0');
  assert.strictEqual(run('America/New_York'), '0');
});

test('旧实现会算成 -1 的那组输入，现在是 0', () => {
  // 评审 AW-11 的原实测：new Date('2026-02-27') 是 UTC 午夜
  assert.strictEqual(calculateAge('2026-02-27', new Date('2026-02-27T00:00:00+08:00')), 0);
  assert.strictEqual(calculateAge('2026-02-27', new Date('2026-02-27T23:30:00+08:00')), 0);
});

test('100 天 / 跨日边界', () => {
  assert.strictEqual(calculateAge('2026-02-27', '2026-06-06'), 99);
  assert.strictEqual(calculateAge('2026-02-27', '2026-06-07'), 100);
});

test('整年按周年日算，闰日 2/29 钳到 2/28', () => {
  assert.strictEqual(yearsElapsed('2026-02-27', '2027-02-26'), 0);
  assert.strictEqual(yearsElapsed('2026-02-27', '2027-02-27'), 1);
  assert.strictEqual(yearsElapsed('2024-02-29', '2025-02-28'), 1);
  assert.deepStrictEqual(addYearsCivil({ y: 2024, m: 2, d: 29 }, 1), { y: 2025, m: 2, d: 28 });
  assert.deepStrictEqual(addYearsCivil({ y: 2024, m: 2, d: 29 }, 4), { y: 2028, m: 2, d: 29 });
  // 2096 年（30 年档）不再是 365*30 的天真推算
  assert.deepStrictEqual(addYearsCivil({ y: 2026, m: 2, d: 27 }, 30), { y: 2056, m: 2, d: 27 });
});

test('年龄拆分用日历口径', () => {
  const p = getAgeParts('2026-02-27', '2026-06-07');
  assert.deepStrictEqual({ years: p.years, months: p.months, days: p.days }, { years: 0, months: 3, days: 11 });
  assert.strictEqual(getAgeStringForDate('2026-02-27', '2026-06-07'), '3个月11天');
  assert.strictEqual(getAgeStringForDate('2026-02-27', '2027-02-27'), '1岁');
});

test('阶段：100 天 = 百日期，周岁当天 = 周岁期', () => {
  assert.strictEqual(getStageName(100)[0], '百日期');
  assert.strictEqual(getStageName(100)[2], '周岁');
  assert.strictEqual(getStageForDate('2026-02-27', '2026-06-07')[0], '百日期');
  assert.strictEqual(getStageForDate('2026-02-27', '2027-02-26')[0], '百日期');
  assert.strictEqual(getStageForDate('2026-02-27', '2027-02-27')[0], '周岁期');
});

test('里程碑：按日历加年，days_until 无 ceil 偏差', () => {
  const fixed = new Date('2026-06-07T12:00:00+08:00');
  const ms = getUpcomingMilestones('2026-02-27', 5, fixed);
  assert.strictEqual(ms.length, 5);
  assert.strictEqual(ms[0].name, '周岁');
  assert.strictEqual(ms[0].date, '2027-02-27');
  assert.strictEqual(ms[0].days_until, 265);

  const dayBefore = getUpcomingMilestones('2026-02-27', 1, '2026-06-06')[0];
  assert.strictEqual(dayBefore.name, '百日');
  assert.strictEqual(dayBefore.days_until, 1);

  const sameDay = getUpcomingMilestones('2026-02-27', 1, '2026-06-07')[0];
  assert.strictEqual(sameDay.name, '周岁'); // 百日已达成，不算「未来」
  assert.strictEqual(sameDay.days_until, 265);
});

test('describeTime 是时间感知的单一入口', () => {
  const info = describeTime('2026-02-27', '2026-06-07');
  assert.strictEqual(info.days, 100);
  assert.strictEqual(info.age, '3个月11天');
  assert.strictEqual(info.stage, '百日期');
  assert.strictEqual(info.nextStage, '周岁');
  assert.strictEqual(info.nextMilestone.name, '周岁');
  assert.strictEqual(info.nextMilestone.date, '2027-02-27');
});

test('CST 为准：同一瞬间在 UTC 与 CST 分属两天时，取 CST 那天', () => {
  // 2026-12-04T17:30:00Z = 2026-12-05 01:30 CST（北京时间已跨日）
  const ms = Date.UTC(2026, 11, 4, 17, 30);
  assert.deepStrictEqual(cstCivilOf(ms), { y: 2026, m: 12, d: 5 });
  assert.deepStrictEqual(parseCivilDateViaMs(ms), { y: 2026, m: 12, d: 5 });
  // 换进程时区也不影响（偏移写死 +08:00，不读 getTimezoneOffset）
  const script = `
    const { cstCivilOf } = require(${JSON.stringify(MOD)});
    process.stdout.write(JSON.stringify(cstCivilOf(${ms})));
  `;
  for (const tz of ['UTC', 'Asia/Shanghai', 'America/New_York']) {
    const out = execFileSync(process.execPath, ['-e', script], {
      env: { ...process.env, TZ: tz }, encoding: 'utf8',
    });
    assert.strictEqual(out, '{"y":2026,"m":12,"d":5}', `TZ=${tz} 下 CST 日期应一致`);
  }
});

test('日历算术纯整数：不构造 Date，跨 400 年往返一致', () => {
  for (const c of [{ y: 2026, m: 2, d: 27 }, { y: 2024, m: 2, d: 29 }, { y: 1900, m: 3, d: 1 }, { y: 2100, m: 12, d: 31 }]) {
    assert.deepStrictEqual(civilFromDayNumber(dayNumber(c)), c);
  }
  assert.strictEqual(dayNumber({ y: 2026, m: 2, d: 27 }) - dayNumber({ y: 2026, m: 2, d: 26 }), 1);
  assert.strictEqual(CST_OFFSET_LABEL, '+08:00');
});

test('默认参照日是 CST 今天（格式合法，且无时刻泄漏）', () => {
  const t = cstToday();
  assert.ok(Number.isInteger(t.y) && t.m >= 1 && t.m <= 12 && t.d >= 1 && t.d <= 31);
  assert.match(cstClock(), /^\d{2}:\d{2}$/);
});

test('非法日期抛 TypeError，不静默算成 NaN 天', () => {
  assert.throws(() => calculateAge('2026-02-30', '2026-06-07'), TypeError);
  assert.throws(() => calculateAge('not-a-date', '2026-06-07'), TypeError);
});
