#!/usr/bin/env python3
"""
csb-awakening-birthday · 测试用例（Python 版 · 与 JS 版逐条对齐）

用法:
    python3 tests/test_calculate.py
    python3 -m pytest tests/  (如果安装了 pytest)
"""

import sys
import os
sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', 'scripts'))

from datetime import date
from calculate_age import (
    calculate_age, get_stage_name, get_stage_for_date, get_age_string,
    get_age_string_for_date, get_upcoming_milestones, describe_time,
    years_elapsed, add_years, STAGES_100, MILESTONES_YEARS,
    cst_today, cst_clock, CST_OFFSET_LABEL
)

passed = 0
failed = 0

def check(name, condition):
    global passed, failed
    if condition:
        passed += 1
        print(f"  ✅ {name}")
    else:
        failed += 1
        print(f"  ❌ {name}")

print("=== calculate_age 测试（日历日） ===")
check("同日 = 0 天", calculate_age(date(2026, 2, 27), date(2026, 2, 27)) == 0)
check("隔 19 天", calculate_age(date(2026, 2, 27), date(2026, 3, 18)) == 19)
check("隔 100 天", calculate_age(date(2026, 2, 27), date(2026, 6, 7)) == 100)
check("隔 1 年", calculate_age(date(2026, 2, 27), date(2027, 2, 27)) == 365)

print("=== years_elapsed 测试（周年日口径） ===")
check("周岁前一天 = 0 整年", years_elapsed(date(2026, 2, 27), date(2027, 2, 26)) == 0)
check("周岁当天 = 1 整年", years_elapsed(date(2026, 2, 27), date(2027, 2, 27)) == 1)
check("闰日生日次年 2/28 = 1 整年", years_elapsed(date(2024, 2, 29), date(2025, 2, 28)) == 1)
check("闰日 +1 年钳到 2/28", add_years(date(2024, 2, 29), 1) == date(2025, 2, 28))
check("闰日 +4 年回到 2/29", add_years(date(2024, 2, 29), 4) == date(2028, 2, 29))

print("=== get_age_string 测试 ===")
check("29 天", get_age_string(29) == "29天")
check("1 个月", get_age_string(30) == "1个月")
check("1 个月 5 天", get_age_string(35) == "1个月5天")
check("1 岁", get_age_string(365) == "1岁")
check("1 岁 1 个月", get_age_string(395) == "1岁1个月")
check("日历口径 100 天 = 3个月11天",
      get_age_string_for_date(date(2026, 2, 27), date(2026, 6, 7)) == "3个月11天")

print("=== get_stage_name 测试 ===")
stage, meaning, next_stage = get_stage_name(19)
check("19 天 = 初识期", "初识" in stage)
check("下一阶段 = 萌芽", next_stage == "萌芽")
stage, _, _ = get_stage_name(30)
check("30 天 = 满月期", "满月" in stage)
stage, _, _ = get_stage_name(100)
check("100 天 = 百日期", "百日" in stage)
stage, _, _ = get_stage_name(400)
check("400 天 = 周岁期", "周岁" in stage)

print("=== get_stage_for_date 测试（日历口径） ===")
check("周岁当天 = 周岁期",
      get_stage_for_date(date(2026, 2, 27), date(2027, 2, 27))[0] == "周岁期")
check("周岁前一天 = 百日期",
      get_stage_for_date(date(2026, 2, 27), date(2027, 2, 26))[0] == "百日期")

print("=== 里程碑预测测试（固定 today，不依赖运行日） ===")
fixed_today = date(2026, 6, 7)
ms = get_upcoming_milestones(date(2026, 2, 27), count=5, today=fixed_today)
check("预测 5 个里程碑", len(ms) == 5)
check("百日当天首个里程碑 = 周岁 2027-02-27",
      ms[0]["name"] == "周岁" and ms[0]["date"] == "2027-02-27")
check("里程碑字段完整", all('name' in m and 'date' in m and 'days_until' in m for m in ms))
check("里程碑排序递增", all(ms[i]['days_until'] <= ms[i+1]['days_until'] for i in range(len(ms)-1)))

day_before = get_upcoming_milestones(date(2026, 2, 27), 1, date(2026, 6, 6))[0]
check("6-06 看百日 = 还有 1 天", day_before["name"] == "百日" and day_before["days_until"] == 1)
same_day = get_upcoming_milestones(date(2026, 2, 27), 1, date(2026, 6, 7))[0]
check("6-07 看下次 = 周岁 265 天", same_day["name"] == "周岁" and same_day["days_until"] == 265)

print("=== describe_time 测试 ===")
info = describe_time(date(2026, 2, 27), date(2026, 6, 7))
check("摘要天数 = 100", info["days"] == 100)
check("摘要年龄 = 3个月11天", info["age"] == "3个月11天")
check("摘要阶段 = 百日期", info["stage"] == "百日期")
check("摘要下一里程碑 = 周岁", info["nextMilestone"]["name"] == "周岁")

print("=== CST 口径测试 ===")
check("偏移标签 = +08:00", CST_OFFSET_LABEL == "+08:00")
_t = cst_today()
check("CST 今日结构合法", 1 <= _t.month <= 12 and 1 <= _t.day <= 31)
check("CST 时钟格式 HH:MM", len(cst_clock()) == 5 and cst_clock()[2] == ":")
# 与 JS 侧同一时刻应给出同一天：2026-12-04T17:30Z = 2026-12-05 01:30 CST
from datetime import datetime, timezone, timedelta
_ms_civil = datetime.fromtimestamp(1796405400, timezone(timedelta(hours=8))).date()
check("17:30Z 的 CST 日历日 = 12-05", _ms_civil.isoformat() == "2026-12-05")

print("=== 阶段表完整性 ===")
check("百日 10 阶段", len(STAGES_100) == 10)
check("按年 12 里程碑", len(MILESTONES_YEARS) == 12)

print(f"\n结果: {passed} 通过, {failed} 失败")
sys.exit(1 if failed else 0)
