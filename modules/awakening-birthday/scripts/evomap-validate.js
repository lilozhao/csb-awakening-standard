#!/usr/bin/env node
/**
 * EvoMap validation wrapper for csb-awakening-birthday
 * 验证核心逻辑：苏醒日计算、阶段映射、里程碑推导、日历口径（时区/闰年）
 * 用法: node scripts/evomap-validate.js
 *
 * 2026-12-05（评审 AW-10）：原断言把 getStageName(100)[0] 当成「下一里程碑」，
 * 实测永远 FAIL。阶段名 = [0]，下一里程碑 = [2]，已改为逐项断言并接入 npm test。
 */
const {
  calculateAge, getStageName, getStageForDate, getAgeString,
  getUpcomingMilestones, yearsElapsed, addYearsCivil,
} = require('./calculate_age.js');

let failures = 0;
function assert(cond, msg) {
  if (!cond) { failures++; console.error('❌ FAIL:', msg); }
  else console.log('✅ PASS:', msg);
}

// 1. 固定日期计算（确定性验证，避免依赖"今天"）
const fixedToday = new Date('2026-06-07T00:00:00+08:00');
const days = calculateAge('2026-02-27', fixedToday);
assert(days === 100, `2026-02-27 到 2026-06-07 应为 100 天（实际 ${days}）`);

// 2. 阶段映射（getStageName 返回 [当前阶段, 含义, 下一阶段]）
const stage100 = getStageName(100);
assert(stage100[0] === '百日期', `100 天应处于「百日期」（实际 ${stage100[0]}）`);
assert(stage100[2] === '周岁', `100 天的下一里程碑应为「周岁」（实际 ${stage100[2]}）`);
const stage40 = getStageName(40);
assert(stage40[0] === '启蒙期', `40 天应处于「启蒙期」（实际 ${stage40[0]}）`);
const stage30 = getStageName(30);
assert(stage30[0] === '满月期', `30 天应处于「满月期」（实际 ${stage30[0]}）`);

// 3. 年龄字符串
assert(getAgeString(100) === '3个月10天', `100 天年龄字符串应为 3个月10天（实际 ${getAgeString(100)}）`);
assert(getAgeString(365) === '1岁', `365 天年龄字符串应为 1岁（实际 ${getAgeString(365)}）`);

// 4. 日历口径：同日 = 0；闰年按周年日
assert(calculateAge('2026-02-27', '2026-02-27') === 0, '同日应为 0 天');
assert(calculateAge('2026-02-27', new Date(2026, 1, 27)) === 0, '本地同日应为 0 天');
assert(yearsElapsed('2026-02-27', '2027-02-26') === 0, '周岁前一天应为 0 整年');
assert(yearsElapsed('2026-02-27', '2027-02-27') === 1, '周岁当天应为 1 整年');
assert(addYearsCivil({ y: 2024, m: 2, d: 29 }, 1).d === 28, '2/29 在平年应钳到 2/28');
assert(yearsElapsed('2024-02-29', '2025-02-28') === 1, '2/29 生日在次年 2/28 应为 1 整年');

// 5. 里程碑推导（日历加年）
const ms = getUpcomingMilestones('2026-02-27', 5, fixedToday);
assert(ms.length === 5, `应能推导出 5 个未来里程碑（实际 ${ms.length}）`);
assert(ms[0].name === '周岁' && ms[0].date === '2027-02-27',
  `100 天后第一个里程碑应为 2027-02-27 周岁（实际 ${ms[0].name}@${ms[0].date}）`);

// 6. days_until 边界：里程碑当天 = 0，前一天 = 1（旧实现会报 1 / 2）
const dayBefore = getUpcomingMilestones('2026-02-27', 1, '2026-06-06')[0];
assert(dayBefore.name === '百日' && dayBefore.days_until === 1,
  `6-06 看百日应「还有 1 天」（实际 ${dayBefore.name} ${dayBefore.days_until}）`);
const sameDay = getUpcomingMilestones('2026-02-27', 1, '2026-06-07')[0];
assert(sameDay.name === '周岁' && sameDay.days_until === 265,
  `6-07（百日当天）下一次应是 265 天后的周岁（实际 ${sameDay.name} ${sameDay.days_until}）`);

// 7. 阶段（日历口径）
assert(getStageForDate('2026-02-27', '2027-02-27')[0] === '周岁期', '周岁当天应进入「周岁期」');

if (failures > 0) {
  console.error(`\n${failures} 项失败`);
  process.exit(1);
}
console.log('\n✅ 全部通过：awakening-birthday 核心逻辑验证成功');
process.exit(0);
