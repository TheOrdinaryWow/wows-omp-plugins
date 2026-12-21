# audit-goal 参考

[English](REFERENCE.md) | 简体中文

## 循环如何运行

- 启动 `/audit` 前，请先用 `/precise` 退出 precise 模式。该模式开启时，`/audit` 会拒绝启动，也不会创建目标或审计记录。
- 审计开始时，插件会以隐藏消息的形式注入审计协议。审计运行期间，每次压缩或清空上下文（`/clear` 或 RPC `clear_context`）后，插件都会重新注入协议和当前的轮次记录。
- 插件在循环期间启用 `goal` 和 `audit_round` 工具；目标完成或被放弃后，再关闭由它启用的那些工具。每轮开始前它都会重新检查，所以即使宿主恢复了较早的工具列表（RPC 的目标处理会在目标结束时这样做），审计结束后这些工具也不会重新出现。
- 在 `audit_round` 记录下有效结论之前，模型无法通过 `goal({op:"complete"})` 完成目标，经由嵌套设备调用也不行。
- `audit-auditor` 和 `audit-fixer` 以阻塞调用派发，主代理会等每一批完成。在 `/audit` 运行之外、来自子代理、或通过 `eval` 的 `agent()` 派发它们时，插件会拒绝。
- 插件会拒绝任何超出实际通道上限的 `task` 调用。重启后，OMP 恢复的审计任务仍会占用通道，直到任务结束。
- 如果最新的审计记录条目损坏，模型既不能完成目标，也不能派发保留代理。插件不会回退到更早的快照。
- 结果中的 `artifactAccepted` 始终为 `false`。
- headless 会话到达有限轮数上限时，会直接记录非交互式停止，不会询问。
- 目标暂停期间，审计保留审计记录，但视为未运行：插件移除它添加的循环工具，并以 “goal is paused” 为由拒绝 `audit_round` 和保留代理，直到目标恢复。
- 设置在 `/audit` 启动时读取并随审计保存，所以正在运行的审计会沿用启动时的强度和上限。

轮次卡片概括判定与各严重程度的数量。在 Tern 中可在卡片内展开每条发现及其证据。只读轮次视图从当前会话分支的持久审计记录读取发现、后续修复和可折叠的轮次 JSON。在终端启用扩展链接后，`audit:round/<goal-id>/<round>` 与 `audit:round/<goal-id>/<round>/finding/<number>` 打开同一条记录。轮次与发现的编号都从 1 开始。

## 不使用终端界面时

`/audit <target>` 在 RPC、ACP 编辑器、SDK 和 headless 模式下启动的是同一个审计，区别在于由谁发起下一轮：

- TUI 默认会无人值守地继续循环。
- RPC 只有在 OMP 的 `goal.continuationModes` 设置包含 `"rpc"` 时才会自动继续，例如 `["interactive", "rpc"]`。默认值是 `["interactive"]`，此时由客户端发起每一轮。
- 在 ACP、SDK 和 print 模式下，每一轮都由客户端发起。

其他差异：

- RPC 会显示轮次状态行，ACP 会忽略它。
- 到达轮数上限时，RPC 和 ACP 客户端会以选择对话框的形式询问增加、取消上限还是停止。没有 UI 时，审计会记录一次非交互式停止。
- `/audit-findings [round] [finding number]` 在支持编辑器对话框的客户端显示文本报告，无界面时把报告作为可见会话消息发送。
- 没有 UI 时，用法错误和拒绝信息会以可见的会话消息显示。

## 状态快照

每次保存审计记录时，插件都会用共享的快照外层结构发布 `audit-goal.json`（见[仓库参考文档](../../REFERENCE.zh.md)）。从未运行过 `/audit` 的会话不会生成该文件。切换分支后如果会话里已没有审计记录，文件会被改写为 `state: null`。

| 字段 | 含义 |
| --- | --- |
| `kind`、`version` | `"audit-goal/audit"`、`1` |
| `status` | `running`；`awaiting-limit-decision`（已到有限轮数上限，等待用户选择）；`converged`；`saturated`；`stopped`；或 `invalid`（最新审计记录条目损坏或无法保存，此时没有其他字段） |
| `ended` | 审计目标完成、被放弃或被替换后为 `true` |
| `target`、`intensity`、`maxRounds`、`laneLimit`、`baseline` | 审计配置。不限时 `maxRounds` 和 `laneLimit` 为 `null`；不在 git 中时 `baseline` 为 `null` |
| `rounds[]` | `index`、`counts`（`critical`、`major`、`minor`、`picky`）、`rejected`、`loopInduced` 和 `verdict`（`continue`、`threshold-ready`、`cap-reached`，按当前轮数上限计算） |
| `totals` | 各轮计数之和，以及 `rejected` 和 `loopInduced` |
| `openFindings` | 未关闭发现按严重度的 `counts`，以及 `items[]`（`id`、`severity`、`summary`、`origin`） |
| `conclusion` | `null`，或包含 `kind`（`threshold-convergence`、`capability-saturation`、`stop`）、`reason` 和引用的 `evidence[]` |
| `stopReason` | 审计停止时为结论中的原因，否则为 `null` |
| `artifactAccepted` | 始终为 `false` |
