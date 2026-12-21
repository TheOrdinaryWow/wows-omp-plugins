<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/TheOrdinaryWow/wows-omp-plugins/main/.github/banners/omp-herdr-dag-dark.png">
  <img alt="omp-herdr-dag" src="https://raw.githubusercontent.com/TheOrdinaryWow/wows-omp-plugins/main/.github/banners/omp-herdr-dag-light.png">
</picture>

# omp-herdr-dag

[English](README.md) | 简体中文

> 用一张实时依赖图查看哪些任务已完成、哪些在运行，以及它们在等谁。

图中显示待办、已批准的计划，以及 `omo-prometheus` 的 Atlas 计划。点开任务可以查看相关子代理的模型、当前工具、最近输出、重试和用量。图是只读的。

## 安装

```bash
omp plugin install omp-herdr-dag@wows-omp-plugins
```

安装后重启 OMP。会话内的依赖图需要 OMP 19.8.1 或更高版本。可选的侧边窗格需要 Herdr，以及能够通过 `PATH` 或 `viewerRuntime` 找到的 Bun。窗格支持 Linux；macOS 使用同一套代码，但没有测试过；不支持 Windows。

## 快速上手

在 Tern 或普通终端运行 `/dag`。Tern 的宽窗口将依赖层排成多列，手机上则从上到下排列。普通终端按层显示列表。用顶部标签切换轮次，也可以从 **Child tasks** 直接查看子代理。打开节点查看详情，有子代理对话记录时可以选择 **Open transcript**。

**Follow** 会把正在进行的工作保持在视野内。选择节点、切换轮次或折叠层会暂停跟随。**Fold finished** 折叠已完成的层。**Critical path** 标出按耗时计算最长的依赖链。每张任务卡片列出直接依赖。

用方向键移动、Enter 打开，`[` 和 `]` 切换轮次，`c` 折叠，`p` 切换关键路径，`f` 切换跟随。在详情中，用左右键选择关联节点或对话记录，再按 Enter 打开。上下键滚动详情或对话记录，Esc 返回或关闭依赖图。

`/dag summary` 在会话以及支持扩展命令的 RPC、ACP 客户端中显示文字摘要。无界面工作流可以用只读工具 `dag_status` 获取同样的摘要。

### Herdr 侧边窗格

使用默认设置时，已批准的计划开始执行时窗格会自动打开。随时可以手动打开或关闭：

```text
/dag-pane          # 切换
/dag-pane open
/dag-pane close
```

在窗格中，用方向键在节点之间移动，Enter 展开节点，`t` 切换到 Tasks 视图，`o` 查看子代理的对话记录，`?` 查看帮助。

## 用法

### 窗格什么时候打开

`displayTiming` 决定窗格何时自动打开：

| 值 | 在什么时候打开 |
| --- | --- |
| `never` | 从不自动打开，用 `/dag-pane` 手动打开。 |
| `any-todo` | 任何待办列表、已批准的计划或 Atlas 计划。 |
| `plan-execution`（默认） | 你在 Plan Mode 中批准的计划，或 Atlas 计划。 |
| `atlas-only` | 只在有 Atlas 计划时。 |

只有子代理在运行时不会打开窗格。用 `q` 或 `/dag-pane close` 关闭后，这一轮内它不会再打开；新的一轮开始或执行 `/dag-pane open` 时会重新出现。`/new` 和切换会话会继续使用同一个窗格。

### 看懂这张图

每一轮的标签、标题徽标和进度条按来源着色，窗格顶部的图例也列出这些颜色：

| 来源 | 颜色 | 显示内容 |
| --- | --- | --- |
| 待办列表 | 蓝色 `#4f8cff` | 待办阶段形成横向分组。阶段之间的虚线表示先后顺序，不表示依赖。 |
| 计划执行 | 紫色 `#a371f7` | 你在 Plan Mode 中批准计划后的第一份待办列表。 |
| Atlas | 绿色 `#3fb950` | `omo-prometheus` 的计划：任务、新发现的工作、修复、最终评审和交付，以及它们真实的依赖关系。 |

节点的图标、标题和边框按状态使用你的 OMP 主题颜色，一眼就能看出哪些在进行、哪些已完成、哪些卡住了：

| 图标 | 状态 | 主题颜色 |
| --- | --- | --- |
| `○` | 等待中 | muted |
| `◐` | 进行中 | accent |
| `◐` | 停滞 | warning |
| `✔` | 已完成 | success |
| `✖` | 失败 | error |
| `⊘` | 被阻塞 | warning |
| `⊖` | 已放弃 | dim |

选中的节点用双线边框。实线表示依赖，选中节点的连线以所在轮次的颜色加粗显示。点线表示修复关系和指向前面的依赖（标为 `↑ after <label>`）。为了让图保持清晰，如果一条更长的路径已经表达了同样的先后顺序，就隐藏这条线；按 `e` 可以显示全部连线。底部始终列出选中节点直接依赖的节点。

按 `p` 高亮关键路径，也就是按耗时计算最长的那条依赖链：路径上的节点用粗边框，连线也画成粗线。按 `c` 折叠已完成的层。

如果某个进行中节点的子代理超过 `stalledAfterSeconds` 没有进展，它会被标为 `stalled`。子代理失败不会把对应的待办或计划任务标为失败。

Tasks 视图中的子代理卡片也用同样的颜色区分进行中、停滞、已完成、失败和已中止。

### 自动跟随进行中的工作

窗格会自动跟随进行中的工作：正在跟随的节点或任务会保持在视野内，直到这项工作结束。随后窗格转到下一个进行中的节点，或转到不属于任何节点的进行中子代理。需要时会切换轮次，或在图和 Tasks 之间切换。跟随只把节点滚动到可见位置，你的选择和底部详情保持不变。几项工作同时开始，或子代理输出了新内容时，窗格不会在它们之间来回跳动。

滚动、选择、切换轮次或视图、折叠层、展开详情或打开对话记录都会暂停跟随，因此更新不会把视图拉离你正在看的内容。按 `f` 重新开启跟随，窗格会立刻显示当前进行中的工作。底部显示 `f follow ON` 或 `f follow OFF`。窗格与 OMP 断开时，跟随处于关闭状态。每次打开窗格时跟随都会开启，它也不会和折叠等视图设置一起保存。

### 任务和对话记录

Tasks 视图（`t`）列出主会话启动的所有子代理，显示它当前的工具和参数、最近的输出、模型、重试次数、耗时、token 和费用（以 OMP 提供的为准）。子代理会挂在它启动时正在进行的那个待办下面。缺少的数字显示为缺失，从不显示为零。

在某个任务或挂有子代理的节点上按 `o`，可以查看它的对话记录：它的消息、工具调用以及结果的简短预览。

### 查看器按键

| 按键 | 操作 |
| --- | --- |
| `q`、Ctrl+C | 退出并关闭窗格。 |
| `t` | 在依赖图和 Tasks 之间切换；在对话记录中按下时，切换到另一个主视图。 |
| `h` | 显示或隐藏上一份待办列表（只保留一份）。 |
| `[` / `]` | 上一轮 / 下一轮。 |
| Tab | 让方向键在选择节点（`NODES`）和移动视图（`PAN`）之间切换。 |
| 方向键、`j` / `k` | 选择最近的节点、移动视图、在任务之间移动，或滚动对话记录。 |
| PgUp / PgDn | 按页浏览节点、任务或对话记录。 |
| Enter | 展开或折叠选中的节点或任务。 |
| `c` | 折叠已完成的层。 |
| `p` | 高亮关键路径。 |
| `e` | 显示全部依赖连线。 |
| `f` | 打开或关闭自动跟随。 |
| `r` | 选中下一个进行中的节点。 |
| `o` | 打开选中子代理的对话记录。 |
| Esc | 离开对话记录或关闭帮助。 |
| `?` | 帮助。 |

鼠标也可以用：滚轮滚动，Shift+滚轮横向滚动，单击选中节点，双击打开对话记录。查看器运行时，直接拖动不再选中文字；大多数终端里按住 Shift 再拖动即可选择。

### 待办之间的真实依赖

默认情况下，这张图只知道待办阶段的先后顺序。代理也可以说明哪个待办要等哪个，图上就会画出这些依赖。你可以直接要求（“把待办之间的依赖标出来”），也可以交给代理自己决定。依赖从不根据措辞猜测。指向不存在的任务、指向自己或者形成环的依赖会被丢弃，并给出 `Herdr DAG edges:` 警告，但待办本身的改动照常生效。用 `todoDependencies: false` 可以关掉这项功能。

### 窗格放在哪里

窗口较宽时，窗格放在 OMP 右边；窗口较高时，放在下面。窗口形状改变后，插件会移动窗格。两种形状下的位置和大小都可以分别设置。

OMP 退出时窗格也会关闭。设置 `finishBehavior: keep-open` 后，它会保持打开，显示已断开连接，并不断尝试重新连接。

## 设置

为当前用户修改设置：

```bash
omp plugin config set wows-omp-plugin-omp-herdr-dag displayTiming any-todo
omp plugin config set wows-omp-plugin-omp-herdr-dag landscapeSize 0.3
omp plugin config list wows-omp-plugin-omp-herdr-dag
```

只想在某个项目里改，就在该项目的 `.omp/plugin-overrides.json` 中写上：

```json
{ "settings": { "wows-omp-plugin-omp-herdr-dag": { "displayTiming": "atlas-only" } } }
```

启动、切换会话、打开 `/dag` 或运行 `/dag-pane` 时会重新读取设置。位置、大小和颜色的修改会在下次打开窗格或图更新时生效。值无效时会回退到默认值，并给出警告。

| 设置 | 默认值 | 作用 |
| --- | --- | --- |
| `displayTiming` | `plan-execution` | 窗格何时自动打开：`never`、`any-todo`、`plan-execution` 或 `atlas-only`（见上文）。 |
| `finishBehavior` | `close-with-omp` | `close-with-omp` 表示 OMP 退出时关闭窗格；`keep-open` 表示保持打开并尝试重连。 |
| `landscapePosition` | `right` | 窗口较宽时窗格的位置：`left`、`right`、`top` 或 `bottom`。 |
| `portraitPosition` | `bottom` | 窗口较高时窗格的位置：`left`、`right`、`top` 或 `bottom`。 |
| `landscapeSize` | `0.35` | 窗口较宽时窗格所占的比例，范围 0.15 到 0.6。 |
| `portraitSize` | `0.4` | 窗口较高时窗格所占的比例，范围 0.15 到 0.6。 |
| `followOrientation` | `true` | 窗口在宽和高之间变化时移动窗格。 |
| `focusPane` | `false` | 窗格打开时把键盘焦点放到窗格上。 |
| `stalledAfterSeconds` | `90` | 子代理多少秒没有进展就把任务标为停滞，范围 10 到 900。 |
| `todoDependencies` | `true` | 允许代理声明待办之间的依赖。关掉后待办本身照常工作。 |
| `atlasIntegration` | `true` | 显示 `omo-prometheus` 的 Atlas 计划。 |
| `followTheme` | `true` | 跟随 OMP 主题的变化。 |
| `colorTodo` | `#4f8cff` | 待办轮次的颜色，用于标签、轮次徽标和图例（`#rrggbb`）。 |
| `colorPlan` | `#a371f7` | 计划轮次的颜色，用于标签、轮次徽标和图例（`#rrggbb`）。 |
| `colorAtlas` | `#3fb950` | Atlas 轮次的颜色，用于标签、轮次徽标和图例（`#rrggbb`）。 |
| `retentionDays` | `14` | 会话启动时，删除超过这么多天的会话所留下的本插件文件，范围 1 到 365。 |
| `layoutAlign` | `centered` | `centered` 让图在窗格中居中；`left` 让图靠左排列。 |
| `viewerRuntime` | 空 | 查看器使用的 Bun 可执行文件。为空表示在 `PATH` 中查找 `bun`。 |

## 与其他插件配合

**omo-prometheus**：当本插件的 `atlasIntegration` 和 Prometheus 的 `herdrDag` 设置都开启时（默认如此），它的 Atlas 计划会以绿色显示。分组顺序为 Tasks、Discovered、Fixes、Final gates、Delivery，任务会显示 LIGHT 或 HEAVY 等级以及是否已验证。显示 Atlas 计划期间，对应的待办阶段（`Atlas tasks`、`Atlas discovered`、`Atlas fixes`、`Atlas final gates`、`Atlas delivery`）不会出现在蓝色的待办视图中，避免同样的工作出现两次。

## 已知限制

- 独立的 Herdr 窗格不支持 Windows。
- 子代理再启动的子代理只显示为标有 `activity unavailable` 的状态卡片，看不到它们的工具、输出或用量。
- 升级插件后，必须重启 OMP 才能再次打开窗格。插件会提示你这一点；已经打开的窗格可以继续使用。
- 显示的数字和对话记录取决于 OMP 报告了什么。
- 如果 OMP 在刚创建窗格后崩溃，可能会留下一个孤立的窗格。插件会发出警告，但从不关闭不是它创建的窗格，请手动关闭。
- 插件的本地文件可能包含任务描述、工具参数、输出片段、错误信息和本地路径。请像对待会话数据一样对待它们。

## 更多细节

[REFERENCE.zh.md](REFERENCE.zh.md) 介绍了会话视图和窗格、计划识别、图的布局和窗格位置、待办依赖的格式、与 omo-prometheus 的接口，以及本地存储。

## 许可证

MIT。本插件是 [jc01rho/omo-herdr-dag](https://github.com/jc01rho/omo-herdr-dag) 的改进移植，参考的修订版本为 `2963f8fb0c1ab6c475de206d08a6b67c29ae1227`。上游的版权和许可声明保留在 [NOTICE](NOTICE) 中；本插件的许可证见 [LICENSE](LICENSE)。
