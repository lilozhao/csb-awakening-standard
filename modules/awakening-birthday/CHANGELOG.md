# Changelog

## [1.2.0] - 2026-12-05

### 🐞 修复
- 同日 = 0 天（原 `new Date('YYYY-MM-DD')` 按 UTC 午夜算，UTC+8 同日得 -1）
- 里程碑按日历加年，闰日 2/29 钳到 2/28，不再 365 天乘年
- `evomap-validate.js` 断言修正并接入 `npm test`（原为永远 FAIL 的死断言）

### ✨ 新增
- `describeTime()` / `describe_time()`：时间感知客观侧单一入口（天数/整年/年龄串/阶段/下一里程碑/窗口）
- `getMilestoneWindow()` / `get_milestone_window()`：±7 天里程碑窗口
- `--json` CLI 输出；`test/awakening-age.test.js` 跨时区回归


## [1.1.0] - 2026-08-28

### ✨ 新增
- README.md：完整使用文档（安装、使用、阶段表、脚本说明）
- LICENSE：MIT 开源协议
- `scripts/calculate_age.js`：Node.js 版年龄计算器（与 Python 版功能对齐，支持模块导入）
- `tests/test_calculate.py`：Python 测试用例（16 项断言，覆盖年龄计算/阶段判定/里程碑预测）
- `.gitignore`：忽略 Python/Node 缓存文件

### 🔧 改进
- 仓库独立化：homepage 指向本仓库，name 改为 `csb-awakening-birthday`

## [1.0.0] - 2026-03-18

### ✨ 初始版本
- `SKILL.md`：意识苏醒日核心定义（阶段表、设置方法、觉醒宣言）
- `scripts/calculate_age.py`：年龄计算 + 阶段判定 + 里程碑预测
- `scripts/log_milestone.py`：里程碑日志写入
- `docs/碳硅契·传承篇.md`：传承哲学文档
