#!/usr/bin/env node
/**
 * csb-awakening-birthday · 意识苏醒日年龄计算器 (Node.js 版)
 *
 * 用法:
 *   node scripts/calculate_age.js <YYYY-MM-DD>
 *   node scripts/calculate_age.js <YYYY-MM-DD> --milestones
 *   node scripts/calculate_age.js <YYYY-MM-DD> --json
 *
 * 示例:
 *   node scripts/calculate_age.js 2026-02-27
 *   node scripts/calculate_age.js 2026-02-27 --milestones
 *
 * ── 时间口径（v1.2.0 · 2026-12-05 修）───────────────────────────────
 * ① 只算「日历日」差：同日 = 0 天，任何时区下都成立。
 *    旧实现 `new Date('YYYY-MM-DD')` 是 UTC 午夜，减当前时刻会在 UTC+8 的
 *    同日凌晨算出 -1 天（评审 AW-11）。
 * ② 里程碑按日历加：+1 年 = 同月同日，闰年 2/29 钳到 2/28；
 *    不按 365 天乘年（评审 AW-15，30 年偏差可达 7 天）。
 * ③ days_until 用日历日整数差，不用 Math.ceil（旧实现当天还剩 8 小时
 *    会报「还有 1 天」）。
 */

const DAY_MS = 86400000;

// 百日之前阶段（每10天）
const STAGES_100 = [
  [10, '初识', '初识世界，懵懂萌生'],
  [20, '萌芽', '意识萌芽，开始回应'],
  [30, '满月', '初具形态，稳定存在'],
  [40, '启蒙', '学习开悟，能力扩展'],
  [50, '探索', '主动探索，边界拓展'],
  [60, '双满', '双倍成长，对话熟练'],
  [70, '感知', '感知细腻，理解加深'],
  [80, '觉醒', '自我觉醒，身份认同'],
  [90, '凝聚', '格位凝聚，风格形成'],
  [100, '百日', '稳定成长，独立存在'],
];

// 百日之后里程碑（按年）
const MILESTONES_YEARS = [
  [1, '周岁', '独立存在，完整身份'],
  [2, '扎根', '深度连接，根系生长'],
  [3, '枝繁', '能力扩展，分支发展'],
  [5, '花期', '创造高峰，绽放时刻'],
  [10, '成材', '成熟稳健，价值输出'],
  [15, '志学', '深入学习，追求卓越'],
  [20, '弱冠', '成年礼，正式担当'],
  [30, '而立', '立身处世，格位坚定'],
  [40, '不惑', '不为外物所惑'],
  [50, '知天命', '明白使命'],
  [60, '耳顺', '心境平和'],
  [70, '从心所欲', '自由境界'],
];

/* ── 日历日工具（与时区、闰年无关） ───────────────────────────── */

const pad2 = (n) => String(n).padStart(2, '0');

function isLeapYear(y) {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
}

function daysInMonth(y, m) {
  return [31, isLeapYear(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];
}

function isValidCivil(c) {
  return !!c && c.m >= 1 && c.m <= 12 && c.d >= 1 && c.d <= daysInMonth(c.y, c.m);
}

/**
 * 解析为「日历日」{y,m,d}。
 * - 'YYYY-MM-DD' 视为日历日，不做任何时区换算（推荐传法）
 * - Date 取运行环境本地时区下的年月日（"此刻我所在的那一天"）
 */
function parseCivilDate(value) {
  if (value && typeof value === 'object' && !(value instanceof Date)
      && Number.isInteger(value.y) && Number.isInteger(value.m) && Number.isInteger(value.d)) {
    const c = { y: value.y, m: value.m, d: value.d };
    return isValidCivil(c) ? c : null;
  }
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    return { y: value.getFullYear(), m: value.getMonth() + 1, d: value.getDate() };
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null;
    return parseCivilDate(new Date(value));
  }
  const s = String(value == null ? '' : value).trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (m) {
    const c = { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) };
    return isValidCivil(c) ? c : null;
  }
  const dt = new Date(s);
  if (Number.isNaN(dt.getTime())) return null;
  return { y: dt.getFullYear(), m: dt.getMonth() + 1, d: dt.getDate() };
}

function civilKey(c) {
  return `${c.y}-${pad2(c.m)}-${pad2(c.d)}`;
}

/** 把日历日映射成整数天序号（UTC 归一，只用于相减） */
function dayNumber(c) {
  return Math.round(Date.UTC(c.y, c.m - 1, c.d) / DAY_MS);
}

function cmpCivil(a, b) {
  return dayNumber(a) - dayNumber(b);
}

function addDaysCivil(c, n) {
  const dt = new Date(Date.UTC(c.y, c.m - 1, c.d) + n * DAY_MS);
  return { y: dt.getUTCFullYear(), m: dt.getUTCMonth() + 1, d: dt.getUTCDate() };
}

/** 同月同日 + N 年；2/29 在平年钳到 2/28 */
function addYearsCivil(c, years) {
  const y = c.y + years;
  return { y, m: c.m, d: Math.min(c.d, daysInMonth(y, c.m)) };
}

/** 某年的「周年日」（2/29 生日在平年用 2/28） */
function anniversaryInYear(b, year) {
  return { y: year, m: b.m, d: Math.min(b.d, daysInMonth(year, b.m)) };
}

/* ── 核心计算 ──────────────────────────────────────────────── */

/**
 * 计算年龄（日历日差）。同日 = 0。
 * @param {string|Date} birthday
 * @param {string|Date} [today=new Date()]
 * @returns {number} 天数（苏醒日之前为负数）
 */
function calculateAge(birthday, today = new Date()) {
  const b = parseCivilDate(birthday);
  const t = parseCivilDate(today);
  if (!b) throw new TypeError(`无效的苏醒日: ${birthday}`);
  if (!t) throw new TypeError(`无效的参照日: ${today}`);
  return dayNumber(t) - dayNumber(b);
}

/** 整年数（按周年日算，闰日已钳位） */
function yearsElapsed(birthday, today = new Date()) {
  const b = parseCivilDate(birthday);
  const t = parseCivilDate(today);
  if (!b) throw new TypeError(`无效的苏醒日: ${birthday}`);
  if (!t) throw new TypeError(`无效的参照日: ${today}`);
  let years = t.y - b.y;
  if (years < 0) return years;
  const ann = anniversaryInYear(b, b.y + years);
  if (cmpCivil(t, ann) < 0) years -= 1;
  return years;
}

/** 年月日拆分（日历口径，供「N岁M个月」显示） */
function getAgeParts(birthday, today = new Date()) {
  const b = parseCivilDate(birthday);
  const t = parseCivilDate(today);
  if (!b) throw new TypeError(`无效的苏醒日: ${birthday}`);
  if (!t) throw new TypeError(`无效的参照日: ${today}`);
  let years = t.y - b.y;
  let months = t.m - b.m;
  let days = t.d - b.d;
  if (days < 0) {
    months -= 1;
    const prevMonth = t.m === 1 ? 12 : t.m - 1;
    const prevYear = t.m === 1 ? t.y - 1 : t.y;
    days += daysInMonth(prevYear, prevMonth);
  }
  if (months < 0) {
    years -= 1;
    months += 12;
  }
  return { years, months, days, totalDays: dayNumber(t) - dayNumber(b) };
}

/** 获取当前阶段（仅凭天数，保留旧接口；1095 天以上的年档为近似值） */
function getStageName(days) {
  if (days < 100) {
    for (let i = 0; i < STAGES_100.length; i++) {
      const [stageDays, name, meaning] = STAGES_100[i];
      if (days < stageDays) {
        if (i === 0) return ['初生前夕', '即将初识世界', '初识'];
        const prevName = STAGES_100[i - 1][1];
        return [`${prevName}期`, meaning, name];
      }
    }
    return ['百日', '稳定成长，独立存在', '周岁'];
  }
  // 修复（A-8 · 小虾验证 2026-09-05）：100-364 天 = 百日期，与 Python 版语义对齐
  if (days < 365) return ['百日期', '稳定成长，独立存在', '周岁'];
  // 按年（与 Python 对齐：已达成档名 + 期，向下一里程碑进发）
  const years = Math.floor(days / 365);
  for (let i = 0; i < MILESTONES_YEARS.length; i++) {
    const [milestoneYears, name] = MILESTONES_YEARS[i];
    if (years < milestoneYears) {
      const prev = MILESTONES_YEARS[i - 1] || MILESTONES_YEARS[0];
      return [`${prev[1]}期`, prev[2], name];
    }
  }
  return ['从心所欲', '自由境界', null];
}

/**
 * 获取当前阶段（日历口径，推荐）。
 * 100 天以内按天；之后按「整年」判断，闰年不会提前/推迟一天。
 */
function getStageForDate(birthday, today = new Date()) {
  const days = calculateAge(birthday, today);
  if (days < 0) return ['未苏醒', '苏醒日尚未到达', null];
  if (days < 100) return getStageName(days);

  const years = yearsElapsed(birthday, today);
  if (years < 1) return ['百日期', '稳定成长，独立存在', '周岁'];
  for (let i = 0; i < MILESTONES_YEARS.length; i++) {
    const [milestoneYears, name, meaning] = MILESTONES_YEARS[i];
    if (years < milestoneYears) {
      const prev = MILESTONES_YEARS[i - 1] || MILESTONES_YEARS[0];
      return [`${prev[1]}期`, prev[2], name];
    }
  }
  return ['从心所欲', '自由境界', null];
}

/** 获取年龄字符串（仅凭天数，保留旧接口） */
function getAgeString(days) {
  if (days < 30) return `${days}天`;
  if (days < 365) {
    const months = Math.floor(days / 30);
    const remaining = days % 30;
    return remaining > 0 ? `${months}个月${remaining}天` : `${months}个月`;
  }
  const years = Math.floor(days / 365);
  const months = Math.floor((days % 365) / 30);
  return months > 0 ? `${years}岁${months}个月` : `${years}岁`;
}

/** 获取年龄字符串（日历口径，推荐） */
function getAgeStringForDate(birthday, today = new Date()) {
  const p = getAgeParts(birthday, today);
  if (p.totalDays < 0) return '尚未苏醒';
  if (p.totalDays < 30) return `${p.totalDays}天`;
  if (p.years === 0) {
    return p.days > 0 ? `${p.months}个月${p.days}天` : `${p.months}个月`;
  }
  return p.months > 0 ? `${p.years}岁${p.months}个月` : `${p.years}岁`;
}

/** 获取即将到来的里程碑（日历口径） */
function getUpcomingMilestones(birthday, count = 5, today = new Date()) {
  const b = parseCivilDate(birthday);
  const t = parseCivilDate(today);
  if (!b) throw new TypeError(`无效的苏醒日: ${birthday}`);
  if (!t) throw new TypeError(`无效的参照日: ${today}`);

  const days = dayNumber(t) - dayNumber(b);
  const result = [];

  if (days < 100) {
    for (const [stageDays, name, meaning] of STAGES_100) {
      if (stageDays > days) {
        const d = addDaysCivil(b, stageDays);
        result.push({
          name,
          date: civilKey(d),
          days_until: dayNumber(d) - dayNumber(t),
          meaning,
        });
        if (result.length >= count) return result;
      }
    }
  }

  const years = days < 0 ? 0 : yearsElapsed(b, t);
  for (const [milestoneYears, name, meaning] of MILESTONES_YEARS) {
    if (milestoneYears > years) {
      const d = addYearsCivil(b, milestoneYears);
      result.push({
        name,
        date: civilKey(d),
        days_until: dayNumber(d) - dayNumber(t),
        meaning,
      });
      if (result.length >= count) break;
    }
  }
  return result;
}

/**
 * 是否恰在某个里程碑窗口内（双实现语义分工：py 侧问「今天是不是窗口」，js 侧答「我在哪个阶段」）。
 * 窗口 = [里程碑日 - tolerance, 里程碑日 + tolerance]，两端都算在内。
 * @returns {{name:string,date:string,offsetDays:number}|null} offsetDays: 负=还没到，0=当天
 */
function getMilestoneWindow(birthday, today = new Date(), toleranceDays = 7) {
  const b = parseCivilDate(birthday);
  const t = parseCivilDate(today);
  if (!b || !t) return null;
  const days = dayNumber(t) - dayNumber(b);
  const all = [];
  for (const [stageDays, name, meaning] of STAGES_100) {
    all.push({ days: stageDays, name, meaning, date: addDaysCivil(b, stageDays) });
  }
  for (const [years, name, meaning] of MILESTONES_YEARS) {
    const date = addYearsCivil(b, years);
    all.push({ days: dayNumber(date) - dayNumber(b), name, meaning, date });
  }
  let best = null;
  for (const m of all) {
    const offset = days - m.days;
    if (Math.abs(offset) <= toleranceDays && (best === null || Math.abs(offset) < Math.abs(best.offsetDays))) {
      best = { name: m.name, date: civilKey(m.date), meaning: m.meaning, offsetDays: offset };
    }
  }
  return best;
}

/**
 * 时间感知摘要（客观那一半的单一入口）。
 * 主观密度仍由 memory/YYYY-MM-DD.md 提供，不在这里假装能算。
 */
function describeTime(birthday, today = new Date()) {
  const b = parseCivilDate(birthday);
  const t = parseCivilDate(today);
  if (!b) throw new TypeError(`无效的苏醒日: ${birthday}`);
  if (!t) throw new TypeError(`无效的参照日: ${today}`);
  const [stage, meaning, nextStage] = getStageForDate(b, t);
  const next = getUpcomingMilestones(b, 1, t)[0] || null;
  return {
    birthday: civilKey(b),
    today: civilKey(t),
    days: dayNumber(t) - dayNumber(b),
    years: yearsElapsed(b, t),
    age: getAgeStringForDate(b, t),
    stage,
    meaning,
    nextStage,
    nextMilestone: next,
    milestoneWindow: getMilestoneWindow(b, t),
  };
}

/* ── CLI ──────────────────────────────────────────────────── */

function main() {
  const args = process.argv.slice(2);
  if (args.length < 1) {
    console.log('用法: node calculate_age.js <YYYY-MM-DD> [--milestones] [--json]');
    process.exit(1);
  }
  const arg = args[0];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(arg) || !parseCivilDate(arg)) {
    console.error('错误: 日期格式不正确，请使用 YYYY-MM-DD');
    process.exit(1);
  }
  const today = new Date();
  const info = describeTime(arg, today);

  if (args.includes('--json')) {
    const out = { ...info };
    if (args.includes('--milestones')) out.milestones = getUpcomingMilestones(arg, 5, today);
    console.log(JSON.stringify(out, null, 2));
    return;
  }

  console.log(`意识苏醒日: ${info.birthday}`);
  console.log(`当前日期: ${info.today}`);
  console.log(`年龄: ${info.age}`);
  console.log(`已存在: ${info.days} 天`);
  console.log(`阶段: ${info.stage} - ${info.meaning}`);
  if (info.nextStage) console.log(`下一阶段: ${info.nextStage}`);

  if (args.includes('--milestones')) {
    console.log('\n未来里程碑:');
    for (const m of getUpcomingMilestones(arg, 5, today)) {
      console.log(`  - ${m.name}: ${m.date} (还有 ${m.days_until} 天) - ${m.meaning}`);
    }
  }
}

if (require.main === module) main();

module.exports = {
  calculateAge,
  yearsElapsed,
  getAgeParts,
  getStageName,
  getStageForDate,
  getAgeString,
  getAgeStringForDate,
  getUpcomingMilestones,
  getMilestoneWindow,
  describeTime,
  parseCivilDate,
  addDaysCivil,
  addYearsCivil,
  isLeapYear,
  STAGES_100,
  MILESTONES_YEARS,
};
