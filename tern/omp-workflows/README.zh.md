# OMP Workflows

[English](README.md) | 简体中文

> 在一个 Tern 标签页里查看各个 OMP 会话的进度。

工作流面板按窗格列出 OMP 会话中的计划、目标、审计、路线图阶段和决策。桌面和手机连接到该宿主后都可以打开面板。

## 安装

在运行 Tern 宿主的机器上执行以下命令。需要 Tern 1.0.1 或更新版本。

```sh
tern plugin install github.com/TheOrdinaryWow/wows-omp-plugins/tern/omp-workflows
```

更新时，在同一条命令后加上 `--force`。也请更新 OMP 的工作流插件，然后新开一个 OMP 会话，让它开始发布对应窗格的状态。

## 快速开始

1. 在 Tern 窗格中启动 OMP，并启用至少一个工作流插件。
2. 打开 Tern 命令面板，选择 **New Workflow Dashboard block**。
3. 点选一项工作流查看详情。用 **Back to workflows** 返回窗格列表。

按 ↑/↓ 选择工作流或滚动详情。按 Enter 打开详情，按 Esc 返回。按 ←/→ 或 Page Up/Page Down 翻页。

## 用法

### 查看各个窗格的进度

Atlas 显示计划进度、任务明细和暂停原因。`ulw-loop` 显示目标进度和当前目标的完成标准。Audit 显示审计轮次和待处理的问题。Roadmap 显示当前轮次以及哪些阶段可以开始。Decisions 按状态列出架构决策，把待审议的决策放在前面。

### 在桌面小组件栏查看数量

打开 **Edit widgets**，添加 **Workflow panes**。它会显示当前宿主上有工作流状态的窗格数，以及其中一项工作流的进度。手机上可以从命令面板打开仪表板。

## 设置

如果 Tern 宿主与 OMP 使用了不同的运行时目录，请在宿主环境中把 `OMP_WORKFLOWS_SNAPSHOT_ROOT` 设为包含 `plugin-state` 的绝对路径，然后重启宿主。默认读取 `$XDG_RUNTIME_DIR/wows-omp-plugins`，或系统临时目录中当前用户对应的目录。

## 与其他插件配合

可以按需安装 `omo-prometheus`、`omo-ultrawork`、`audit-goal`、`roadmap` 和 `adr`，面板会读取已安装插件的状态。审批、修改工作流和查看完整计划仍在原来的 OMP 窗格中进行。

## 已知限制

- OMP 会话和 Tern 宿主需要共用快照目录。面板一次显示一台宿主的工作流。多个 Tern 守护进程的窗格 ID 如果有重叠，需要各自使用独立的快照目录。
- OMP 退出到仍然打开的 shell，或者切换到没有发布状态的会话时，窗格可能继续显示上一次的状态。
- 面板空闲时最多每 12 秒刷新一次。快照大小和详情条数有限制。

## 更多细节

见[快照参考文档](../../REFERENCE.zh.md)。

## 许可证

[MIT](LICENSE)
