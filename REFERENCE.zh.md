# 插件状态快照

[English](REFERENCE.md) | 简体中文

带工作流状态的插件会把状态写成 JSON 快照，路径为：

```text
<runtime dir>/plugin-state/<session id>/<plugin>.json
```

runtime dir 是 `$XDG_RUNTIME_DIR/wows-omp-plugins`；未设置 `XDG_RUNTIME_DIR` 时为 `<os tmpdir>/wows-omp-plugins-<uid>`。只有当前用户能读取。它位于项目和宿主会话存储之外，所以重启后快照不会保留。每次状态变化时，插件都会原子地替换文件。

所有快照使用同一个外层结构：

```json
{ "schema": "wows-omp-plugins/plugin-state", "version": 1, "plugin": "audit-goal", "sessionId": "…", "seq": 12, "updatedAt": "…", "state": { "kind": "audit-goal/audit", "version": 1 } }
```

会话 id 从 RPC `get_state` 的 `sessionId` 获取。内存会话（`--no-session`）同样会发布。`state: null` 表示插件在该会话中没有活动的工作流。

当 `TERN_PANE` 的值非空时，版本 1 的外层结构还会包含 `"tern": { "pane": "<TERN_PANE>" }`。窗格 ID 的作用域是所在的 Tern 宿主。读取方也必须接受没有此字段的快照。

这些文件只供输出，插件自己不会读回。

| 插件 | 文件 | `state` 内容 |
| --- | --- | --- |
| `adr` | `adr.json` | [adr 参考文档](plugins/adr/REFERENCE.zh.md#状态快照) |
| `audit-goal` | `audit-goal.json` | [audit-goal 参考文档](plugins/audit-goal/REFERENCE.zh.md#状态快照) |
| `omo-prometheus` | `omo-prometheus.json` | [omo-prometheus 参考文档](plugins/omo-prometheus/REFERENCE.zh.md#状态快照) |
| `omo-ultrawork` | `omo-ultrawork.json` | [omo-ultrawork 参考文档](plugins/omo-ultrawork/REFERENCE.zh.md#状态快照) |
| `roadmap` | `roadmap.json` | [roadmap 参考文档](plugins/roadmap/REFERENCE.zh.md#状态快照) |

`judge-dispatch`、`omo-toolkit` 和 `omp-herdr-dag` 不发布快照。

## Tern 配套插件

[OMP Workflows](tern/omp-workflows/README.zh.md) 按窗格 ID 字符串，将版本 1 的快照与宿主当前 `tern.pane.list()` 中的窗格对应起来。多个会话指向同一窗格时，采用时间戳最新的会话。如果最新时间戳相同，面板会略过该窗格。`state: null` 的有效快照参与会话匹配，但不显示对应工作流。缺少窗格 ID 或负载版本不受支持的文件会被忽略。

宿主只读取不超过 512 KiB 的快照。面板有工作流时每 1.5 秒轮询一次，空闲时逐步放宽到 12 秒。`OMP_WORKFLOWS_SNAPSHOT_ROOT` 接受绝对路径，指向 `plugin-state/` 的上一层。OMP 和 Tern 的环境不同时，需要让两者指向同一个运行时目录。OMP 退出后 shell 窗格可能仍然打开，所以窗格存在并不代表会话仍在发布快照。

将 StyLua 和 luau-lsp 加入 `PATH` 后运行 `bun run check:luau`。仓库中的类型由 Tern 1.0.1 的 `tern plugin types tern/types` 命令生成，CI 无需安装 Tern 就能按所支持的宿主 API 检查类型。`bash tern-scenarios/omp-workflows/shot.sh` 会加载实际插件和预置快照，将桌面和手机截图写入 `.tern-shots/omp-workflows/`。
