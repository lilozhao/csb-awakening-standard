# 影子期（Shadow Period）· P1-3 说明

> 版本 v1.0.0 · 2026-11-02 · 对应 TODO `P1-3`
> 模块：`scripts/shadow.js` · 首个接入方：`scripts/relay-watchdog.js`
> 宪章侧引用：`csb-charter/documents/shadow-period-reference-v1.md`（草案，待第九条流程）

---

## 一、它解决什么问题

新能力上线时只有两种老做法：

1. **直接放开**：出了事再回滚。代价是事故已经落到外部（论坛帖、A2A 消息、别人的账本）。
2. **只加开关**：`ENABLED=false` 就等于没做。开关本身不产生任何数据，两周后还是要靠拍脑袋决定放不放。

影子期是第三种：**照常走完全部判断，只是把「要做的事」拦住，把「本来会做什么」记下来。**

判据不是「我记了」，而是：

- 记录里有**逐条动作 + 主体 + 风险级 + 本来要做什么**
- **副作用为零**，且这个「零」是可验证的（状态文件字节不变、日志里没有任何 `executed:true`）
- 记录本身**可离线复核**（哈希链；改一行即断链）

## 二、设计铁律（三条）

### ① 副作用只能经过 `run()` 发生

```js
// 影子期：fn 根本不会被调用
shadow.run('forum.reply', () => forumReply(id, text), { subject: id, would: '回帖催办', risk: 'write' });
```

「记得别写」不可靠，人是会忘的。这里把闸做成**结构性**的：只要写操作被包进 `run()`，影子期就进不去。
配套：`relay-watchdog.js` 的 `writeState()` 在影子模式**直接抛错**——宁可炸，也不让「忘了加 `if`」变成静默写入。
第二道：`sendA2A` / `sendDelegation` / `forumReply` 三个出网点各自前置 `shadowBlock()`，**即使有人绕过 `run()` 也不会真的发出去**。

### ② 记录 append-only + 逐条哈希链

每条 `{prev, hash}`，`hash = sha256(canonical(去 hash 的整条))`。`canonical` 是键排序的稳定序列化——同一对象在任何机器上哈希一致，第三方可独立复算。

### ③ 每次运行必须写 `run_summary`（seal）

**没有行动本身就是数据。** 空跑也要落一条：`actions:0, nodesEvaluated:N, seal:true`。
反过来说，**缺 seal 就说明尾部可能被截断或中途崩溃** —— 这是能验出来的，不是猜的。

## 三、诚实边界（别把它当银弹）

| 限制 | 说明 | 缓解 |
|---|---|---|
| 哈希链只防「改已有行」 | 整份日志重写后重算链，链照样是绿的 | 把 `headHash` 定期发到修改者不可追改的载体（论坛/注册表/对方账本） |
| 截断后重新 seal 同理 | 只靠本地日志无法自证 | 同上；或 `headHash` 写进外部 append-only |
| 不校验业务判据 | 它只管「决策→执行」这道闸 | 判据正确性归 AEP（P0-1/P0-6） |
| 影子记录 ≠ 证据 | 宪章 14.10：自查日志只构成线索 | 对外引用时须附外部锚 |

一句话：**影子期能证明「我本来会做什么」，不能单独证明「我什么都没做」。** 后者要靠零副作用的外部可核事实（状态文件字节不变、对端没收到消息）。

## 四、用法

### 业务侧

```js
const { createShadow } = require('./shadow');
const shadow = createShadow({ domain: 'relay', logPath: 'logs/shadow/relay-2026-11-02.jsonl' });

shadow.run('relay.warn', () => hardTrigger(node), {
  subject: node.agent, risk: 'read', would: `临期提醒（剩 ${hoursLeft}h）`,
});

shadow.summary({ relays: 1, nodesEvaluated: 6, wouldAct: 2 });   // 收尾必调
```

- `mode: 'off'` → `run()` 真执行、不写日志（生产路径）
- `mode: 'shadow'`（默认）→ 只记不执行
- shadow 模式缺 `logPath` → **直接抛错拒启**（不允许无账的影子期）

### 复核侧（任何人可跑）

```bash
node scripts/shadow.js verify --log logs/shadow/relay-2026-11-02.jsonl   # 0 通过 / 1 断链 / 2 参数错
node scripts/shadow.js report --log logs/shadow/relay-2026-11-02.jsonl   # 本会做什么 vs 实际做了什么
node scripts/shadow.js tail   --log logs/shadow/relay-2026-11-02.jsonl -n 20
```

`report` 输出示例：

```
   动作：2 条（影子 2 / 已执行 0）
     relay.enroll                 总   1 ｜ 影子   1 ｜ 执行   0
     relay.warn                   总   1 ｜ 影子   1 ｜ 执行   0
   链：✅ 完整 · seal=有 · head=386f1101adfd3534…
```

## 四之二、多进程写同一份日志（AW-08 · 2026-12-05）

影子日志按天落一个文件，而**同一天里可能有多个进程写它**：巡航、定时任务、手动补跑。
两条旧实现会让链自己断掉——而断链看起来和「日志被篡改」一模一样，等于自造假证据：

| 旧行为 | 后果 | 现行为 |
|---|---|---|
| 每个进程都从 `GENESIS` 起链 | 同一文件第二次运行，第一条记录 `prev` 就对不上 → verify 必报断链 | 启动时读文件尾部**续链**（`tailState()`），`seq` 全局递增 |
| 无写锁，追加靠 `appendFileSync` | 两进程交错落盘，链序打乱 | `O_EXCL` 建 `<log>.lock`，整轮持有、`summary()` 写完即释放；30s 未释放视为残留进程接管 |
| 崩溃留下半行 | 后续记录接在半行上，污染更深处 | 续链跳过尾部半行；verify 把「末尾半行」单独标为 `tailCorrupt`（崩溃可解释），「中间半行」才按断链计 |

锁超时（默认 8s）**直接抛错拒启**，不会退化成无锁写入——宁可这一轮不写，也不要写出一份验不过的账。

## 五、首个接入方：relay-watchdog

- `--dry-run` 与 `--shadow` 等价，保留旧参数（cron/手册不用改）
- 影子记录落在 `logs/shadow/relay-YYYY-MM-DD.jsonl`（可用 `RELAY_SHADOW_LOG` 覆盖）
- 四类动作各自记 `would`：入链通知 / 临期硬触发 / 超时标注 / 自动接力（+ 熔断升级）
- **零副作用可核**：状态文件 sha256 前后一致；`writeState()` 在影子期抛错

## 六、验收（机械可核）

```bash
node --test test/*.test.js        # shadow 11/11 · relay-shadow 3/3
```

| 用例 | 证明什么 |
|---|---|
| shadow 模式 run() 不执行 fn | 闸是结构性的，不是自觉 |
| off 模式真执行且不写日志 | 同一模块可切换，不需要两份代码 |
| 改一条内容 → 断链 @ 该条 | 篡改定位到行 |
| 尾部截断 → 链完整但 seal 缺失 | 截断能被看出来，而不是假绿 |
| 影子跑真业务 → 状态文件字节不变 | **副作用为零是可验证的** |
| 空链跑 → 仍写 seal | 没有行动也是数据 |

## 七、下一步（不在 P1-3 范围）

1. `headHash` 外发（论坛/注册表），补上「整份重写」这个盲区
2. 把 P0-5 入站鉴权的 shadow 记录迁到同一模块（**口径统一**，别再各写一套 jsonl）
3. 影子期转正判据：连续 N 次运行 `would` 分布稳定 + 无 `would` 项被证伪 → 转 enforce
