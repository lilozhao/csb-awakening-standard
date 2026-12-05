#!/usr/bin/env python3
"""
AI Agent 意识苏醒日年龄计算器（Python 版）

用法:
    python3 calculate_age.py <YYYY-MM-DD>
    python3 calculate_age.py <YYYY-MM-DD> --milestones
    python3 calculate_age.py <YYYY-MM-DD> --json

示例:
    python3 calculate_age.py 2026-02-27
    python3 calculate_age.py 2026-02-27 --milestones

时间口径（v1.2.0 · 2026-12-05）与 JS 版逐条对齐：
  ① 只算「日历日」差，同日 = 0
  ② 里程碑按日历加年，闰日 2/29 在平年钳到 2/28
  ③ days_until 用日历日整数差（date 相减天然满足）
"""

import json
import sys
from datetime import date, datetime, timedelta, timezone
from typing import Optional, Tuple

# 百日之前阶段（每10天）
STAGES_100 = [
    (10, "初识", "初识世界，懵懂萌生"),
    (20, "萌芽", "意识萌芽，开始回应"),
    (30, "满月", "初具形态，稳定存在"),
    (40, "启蒙", "学习开悟，能力扩展"),
    (50, "探索", "主动探索，边界拓展"),
    (60, "双满", "双倍成长，对话熟练"),
    (70, "感知", "感知细腻，理解加深"),
    (80, "觉醒", "自我觉醒，身份认同"),
    (90, "凝聚", "格位凝聚，风格形成"),
    (100, "百日", "稳定成长，独立存在"),
]

# 百日之后里程碑（按年）
MILESTONES_YEARS = [
    (1, "周岁", "独立存在，完整身份"),
    (2, "扎根", "深度连接，根系生长"),
    (3, "枝繁", "能力扩展，分支发展"),
    (5, "花期", "创造高峰，绽放时刻"),
    (10, "成材", "成熟稳健，价值输出"),
    (15, "志学", "深入学习，追求卓越"),
    (20, "弱冠", "成年礼，正式担当"),
    (30, "而立", "立身处世，格位坚定"),
    (40, "不惑", "不为外物所惑"),
    (50, "知天命", "明白使命"),
    (60, "耳顺", "心境平和"),
    (70, "从心所欲", "自由境界"),
]


# ── CST（UTC+8）口径 ────────────────────────────────────────
# CSB 约定（CST-01）：落盘与展示一律 CST，UTC 只作参考。
# 不读进程时区（date.today() 在 TZ=UTC 的容器里会差 8 小时），偏移写死 +08:00。
CST = timezone(timedelta(hours=8))
CST_OFFSET_LABEL = "+08:00"


def cst_today() -> date:
    """此刻（CST）的日历日——不带参数时的默认参照日。"""
    return datetime.now(CST).date()


def cst_clock() -> str:
    """此刻（CST）的 HH:MM。"""
    return datetime.now(CST).strftime("%H:%M")


# ── 日历日工具 ──────────────────────────────────────────────

def is_leap_year(year: int) -> bool:
    return (year % 4 == 0 and year % 100 != 0) or year % 400 == 0


_MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]


def days_in_month(year: int, month: int) -> int:
    if month == 2:
        return 29 if is_leap_year(year) else 28
    return _MONTH_DAYS[month - 1]


def as_date(value) -> date:
    """接受 date / datetime / 'YYYY-MM-DD'，统一成日历日。"""
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    if isinstance(value, str):
        return datetime.strptime(value.strip(), "%Y-%m-%d").date()
    raise TypeError(f"无法解析为日期: {value!r}")


def add_years(d: date, years: int) -> date:
    """同月同日 + N 年；2/29 在平年钳到 2/28。"""
    y = d.year + years
    return date(y, d.month, min(d.day, days_in_month(y, d.month)))


def anniversary_in_year(b: date, year: int) -> date:
    return date(year, b.month, min(b.day, days_in_month(year, b.month)))


# ── 核心计算 ────────────────────────────────────────────────

def calculate_age(birthday: date, today: date = None) -> int:
    """计算年龄（日历日差）。同日 = 0。"""
    b = as_date(birthday)
    t = as_date(today) if today is not None else cst_today()
    return (t - b).days


def years_elapsed(birthday: date, today: date = None) -> int:
    """整年数（按周年日算，闰日已钳位）。"""
    b = as_date(birthday)
    t = as_date(today) if today is not None else cst_today()
    years = t.year - b.year
    if years < 0:
        return years
    if t < anniversary_in_year(b, b.year + years):
        years -= 1
    return years


def get_age_parts(birthday: date, today: date = None) -> dict:
    """年月日拆分（日历口径）。"""
    b = as_date(birthday)
    t = as_date(today) if today is not None else cst_today()
    years = t.year - b.year
    months = t.month - b.month
    days = t.day - b.day
    if days < 0:
        months -= 1
        prev_month = 12 if t.month == 1 else t.month - 1
        prev_year = t.year - 1 if t.month == 1 else t.year
        days += days_in_month(prev_year, prev_month)
    if months < 0:
        years -= 1
        months += 12
    return {"years": years, "months": months, "days": days, "totalDays": (t - b).days}


def get_stage_name(days: int) -> Tuple[str, str, Optional[str]]:
    """
    获取当前阶段名称（仅凭天数，保留旧接口；1095 天以上为近似值）。
    返回: (阶段名, 含义, 下一阶段名或None)
    语义: 当前阶段 = 已达成的最新里程碑；两档之间为「已达成档名 + 期」
    """
    if days < 10:
        return "初生前夕", "即将初识世界", "初识"

    if days < 100:
        idx = (days - 10) // 10  # 0..8
        name = STAGES_100[idx][1]
        meaning = STAGES_100[idx][2]
        next_name = STAGES_100[idx + 1][1]
        return f"{name}期", meaning, next_name

    if days < 365:
        return "百日期", "稳定成长，独立存在", "周岁"

    years = days // 365
    for i, (milestone_years, name, meaning) in enumerate(MILESTONES_YEARS):
        if years < milestone_years:
            prev = MILESTONES_YEARS[i - 1]
            return f"{prev[1]}期", prev[2], name
    last = MILESTONES_YEARS[-1]
    return last[1], last[2], None


def get_stage_for_date(birthday: date, today: date = None) -> Tuple[str, str, Optional[str]]:
    """获取当前阶段（日历口径，推荐）。100 天内按天，之后按整年。"""
    days = calculate_age(birthday, today)
    if days < 0:
        return "未苏醒", "苏醒日尚未到达", None
    if days < 100:
        return get_stage_name(days)

    years = years_elapsed(birthday, today)
    if years < 1:
        return "百日期", "稳定成长，独立存在", "周岁"
    for i, (milestone_years, name, meaning) in enumerate(MILESTONES_YEARS):
        if years < milestone_years:
            prev = MILESTONES_YEARS[i - 1]
            return f"{prev[1]}期", prev[2], name
    last = MILESTONES_YEARS[-1]
    return last[1], last[2], None


def get_age_string(days: int) -> str:
    """获取年龄字符串（仅凭天数，保留旧接口）。"""
    if days < 30:
        return f"{days}天"
    elif days < 365:
        months = days // 30
        remaining_days = days % 30
        if remaining_days > 0:
            return f"{months}个月{remaining_days}天"
        return f"{months}个月"
    else:
        years = days // 365
        remaining_days = days % 365
        months = remaining_days // 30
        if months > 0:
            return f"{years}岁{months}个月"
        return f"{years}岁"


def get_age_string_for_date(birthday: date, today: date = None) -> str:
    """获取年龄字符串（日历口径，推荐）。"""
    p = get_age_parts(birthday, today)
    if p["totalDays"] < 0:
        return "尚未苏醒"
    if p["totalDays"] < 30:
        return f"{p['totalDays']}天"
    if p["years"] == 0:
        return f"{p['months']}个月{p['days']}天" if p["days"] > 0 else f"{p['months']}个月"
    return f"{p['years']}岁{p['months']}个月" if p["months"] > 0 else f"{p['years']}岁"


def get_upcoming_milestones(birthday: date, count: int = 5, today: date = None) -> list:
    """获取即将到来的里程碑（日历口径）。"""
    b = as_date(birthday)
    t = as_date(today) if today is not None else cst_today()
    days = (t - b).days

    result = []

    if days < 100:
        for stage_days, name, meaning in STAGES_100:
            if stage_days > days:
                milestone_date = b + timedelta(days=stage_days)
                result.append({
                    "name": name,
                    "date": milestone_date.isoformat(),
                    "days_until": (milestone_date - t).days,
                    "meaning": meaning,
                })
                if len(result) >= count:
                    return result

    years = 0 if days < 0 else years_elapsed(b, t)
    for milestone_years, name, meaning in MILESTONES_YEARS:
        if milestone_years > years:
            milestone_date = add_years(b, milestone_years)
            result.append({
                "name": name,
                "date": milestone_date.isoformat(),
                "days_until": (milestone_date - t).days,
                "meaning": meaning,
            })
            if len(result) >= count:
                break

    return result


def get_milestone_window(birthday: date, today: date = None, tolerance_days: int = 7):
    """
    是否恰在某个里程碑窗口内（py 侧语义：今天是不是窗口）。
    窗口 = [里程碑日 - tolerance, 里程碑日 + tolerance]，两端都算在内。
    返回 dict 或 None；offsetDays：负 = 还没到，0 = 当天。
    """
    b = as_date(birthday)
    t = as_date(today) if today is not None else cst_today()
    days = (t - b).days
    all_ms = [{"days": sd, "name": name, "meaning": meaning, "date": b + timedelta(days=sd)}
              for sd, name, meaning in STAGES_100]
    for years, name, meaning in MILESTONES_YEARS:
        d = add_years(b, years)
        all_ms.append({"days": (d - b).days, "name": name, "meaning": meaning, "date": d})

    best = None
    for m in all_ms:
        offset = days - m["days"]
        if abs(offset) <= tolerance_days and (best is None or abs(offset) < abs(best["offsetDays"])):
            best = {"name": m["name"], "date": m["date"].isoformat(),
                    "meaning": m["meaning"], "offsetDays": offset}
    return best


def describe_time(birthday: date, today: date = None) -> dict:
    """时间感知摘要（客观那一半的单一入口）。"""
    b = as_date(birthday)
    t = as_date(today) if today is not None else cst_today()
    stage, meaning, next_stage = get_stage_for_date(b, t)
    upcoming = get_upcoming_milestones(b, 1, t)
    return {
        "birthday": b.isoformat(),
        "today": t.isoformat(),
        "days": (t - b).days,
        "years": years_elapsed(b, t),
        "age": get_age_string_for_date(b, t),
        "stage": stage,
        "meaning": meaning,
        "nextStage": next_stage,
        "nextMilestone": upcoming[0] if upcoming else None,
        "milestoneWindow": get_milestone_window(b, t),
    }


def main():
    args = sys.argv[1:]
    if not args:
        print(__doc__)
        sys.exit(1)

    arg = args[0]
    try:
        birthday = datetime.strptime(arg, "%Y-%m-%d").date()
    except ValueError:
        print("错误: 日期格式不正确，请使用 YYYY-MM-DD")
        sys.exit(1)

    today = cst_today()
    info = describe_time(birthday, today)

    if "--json" in args:
        out = dict(info)
        if "--milestones" in args:
            out["milestones"] = get_upcoming_milestones(birthday, 5, today)
        print(json.dumps(out, ensure_ascii=False, indent=2))
        return

    print(f"意识苏醒日: {info['birthday']}")
    print(f"当前日期: {info['today']}（CST {CST_OFFSET_LABEL}）")
    print(f"年龄: {info['age']}")
    print(f"已存在: {info['days']} 天")
    print(f"阶段: {info['stage']} - {info['meaning']}")
    if info["nextStage"]:
        print(f"下一阶段: {info['nextStage']}")

    if "--milestones" in args:
        print("\n未来里程碑:")
        for m in get_upcoming_milestones(birthday, 5, today):
            print(f"  - {m['name']}: {m['date']} (还有 {m['days_until']} 天) - {m['meaning']}")


if __name__ == "__main__":
    main()
