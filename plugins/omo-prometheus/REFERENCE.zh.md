# omo-prometheus 参考

[English](REFERENCE.md) | 简体中文

## 规划交接

`/prometheus` 会在启动前检查主会话。如果 precise 模式、vibe 模式或正在运行或暂停的 goal 阻止进入原生计划模式，插件会提示用哪条命令退出冲突模式，且不会写入规划状态。

precise 模式下也无法通过 `/atlas <plan>`、`/atlas start`、`/atlas resume` 或 Atlas Dispatch 启动或恢复 Atlas。拒绝时，Atlas 不会切换会话或写入执行状态。Atlas 执行期间开启 precise 模式，会在开启时看到一次警告。precise 模式的自动续跑先于 Atlas 对轮次结束的处理，并且禁止提交。用 `/precise` 可以关闭它。

在普通 `/plan` 会话里，规划者判断需求复杂时会调用 `prometheus_activate`。这个工具不带参数，由它自己弹出二选一对话框（标准规划、Prometheus）；只有用户在这里选了 Prometheus，会话才会切换。保留标准规划或关掉对话框后，这一轮 plan 模式不会再问。没有对话框可用时工具拒绝执行。

Prometheus 规划和 Atlas 执行期间都停用 `bash`。提交 `local://<slug>-plan.md` 进行原生审批时，直接调用 `propose` 工具，将 `title` 设为计划的 slug。离开工作流时，插件会恢复原先的 `bash` 启用状态。

Prometheus 计划的两个批准选项都会交给 Atlas。“Approve and execute”会开启一个新会话；为了让交接在切换后仍然有效，插件会在提出计划时把一个标记写入 `local://prometheus/<slug>.proposal.json`，OMP 会把它和计划一起复制到新会话。普通 Plan Mode 批准的计划没有这个标记，插件不会处理它们。

遇到开放的边界或拆分问题时，Prometheus 会咨询 `architect`；遇到困难且独立的算法或契约问题时，会咨询 `ultrabrain`。只有当前代理列表中有完全同名的代理时才会咨询；简单计划和普通的 Standard 计划两者都不咨询，不可用的顾问会被跳过。顾问是只读的，不能代替 Metis、Oracle 或用户的决定。理想状态的每一行都写明利益相关者和需求来源（请求、已确认的决定或有证据的现有契约）；每个任务都有 `Mechanisms:` 行，计划有 `## Must not build` 一节，评审可以因构建过多而驳回计划。

评审轮数由插件自己计算。每派出一次 Momus，或 Momus 与 Oracle 一起，算一轮，包括评审者读不到计划的那一轮。达到 `reviewRoundLimit` 时，用户可以选择为这个计划增加轮数，或者停止；停止时 Prometheus 会按现状提出计划，并列出尚未解决的阻塞问题。没有可交互的用户时，评审在达到上限后停止。

规划策略还要求在评审停滞时停止：一轮未批准计划的评审，如果既没有提出真正新增、符合阻塞条件的问题，也没有确认已记录的问题解决，就必须停下并询问业主。换一种说法重复旧问题、非阻塞建议都不算进展。没有答复就不能再派下一轮。这是提示词层面的语义判断，与运行时强制执行的 `reviewRoundLimit` 相互独立；其中一个允许继续，不会免除另一个的停止条件。

### 批准前评审诊断

每名评审者接收一份明确绑定：在自己的任务正文中，用独立行写出 `absolute_plan_path:`、`review_round:` 和 `review_kind:`，每项恰好一次。规划或执行期间，如果 `task` 调用的共享 `context` 里出现其中任何一行，或出现 `compliance_bundle_path:`，调用会被拒绝：Momus 和 Oracle 只从自己的任务正文读取绑定，找不到就直接返回 `[INCONCLUSIVE]`，不做评审。目标必须是规划者自己的 `artifacts/local/` 目录内、使用规范绝对路径的普通文件。原生派发时，插件保存该路径及其 SHA-256，不从叙述中猜测计划路径，也不在结果返回后对后来修改的计划重新计算摘要。Momus 和 Oracle 都会被记录，携带同一契约的回退评审者也一样；观察通过 `tool_execution_end` 和所属原生任务的最终结果完成，不新增 `tool_result` 钩子。仅有生命周期完成事件不会归档结果。

尽力保存的归档位于 `<absolute_plan_path>.reviews/NNN-<kind>-<verdict>.md`，其中 kind 为 `routine` 或 `high_accuracy`，verdict 为 `okay`、`reject` 或 `inconclusive`。元数据记录派发绑定、计划摘要、原生评审会话的记录文件路径、请求及实际代理、工具调用和记录时间，后面附评审输出。文件独占分配、不覆盖旧文件，按评审会话去重；规范路径包含检查和不跟随链接的普通文件检查会拒绝符号链接目标或存储。只归档成功的最终原生结果中以独立规划判定行开头的输出；原生执行失败或被取消不算规划判定。存储失败只写日志，不改变工具结果、提出计划的资格或执行权限。

批准时，源计划已有的评审历史会复制到 Atlas 计划包的 `reviews/`，包括先前修订的判定。因此已批准的计划包中可能保留早期驳回记录；每份诊断都保留自己派发时的摘要。这些文件仅用于诊断：缺失、损坏、过时或标为 `[OKAY]` 的诊断都不能授予或撤销原生批准、完成某一行，或替代批准计划、回执和检查点的校验。派发观察仅存在于当前进程；已写出的诊断在重启后保留，但不会重建重启时丢失的在途评审观察。

版本 5 的提案标记内嵌这份诊断历史，因此原生 “Approve and execute” 即使只复制计划和标记、不复制旁边的评审目录，也能把诊断带入新会话。版本 3 和版本 4 的标记仍可在没有这份可选历史时恢复；标记中的批准来源校验不依赖诊断。

## 计划语法

- `## Tasks`：从 `T1` 开始编号的 `- [ ] T<n>. <title>` 行，每行带缩进的 `Agent:`、`Depends on:`、`Acceptance:`，以及可选的 `Tier: LIGHT | HEAVY`（不区分大小写）、最多一行的可选 `Tier basis: <text>`，以及可选的 `Time limit: <N>h`。缺少 tier 即为 LIGHT。`Tier basis: owner — <reason>`（文字以单词 `owner` 开头）表示这个层级由用户决定；其他文字是规划者选择该层级的理由，且只在没有判定方、由规划者自己决定层级时才会出现。时限必须是 1 至 72 的整数小时，默认 `4h`；字段名不区分大小写，取值无效或重复声明都会导致解析失败。其他参与解析的字段取值无效或重复时也会报错。规划技能要求的其他正文行（`Closes:`、`References:`、`Mechanisms:`、`QA happy:`、`QA failure:`、`Commit:`）只供子代理和评审者阅读，解析器会忽略它们。
- `## Final gates`：恰好 F1–F4，标题固定。每个关口都可以带一行缩进的 `Time limit: <N>h`，语法与 T 行相同；其他关口正文字段仍被忽略。计划批准后，T/F 行的时限适用于该行的每个重试窗口；HEAVY 行的独立验证也使用同一时限。D/X 行初始使用默认的 `4h`。
- `Delivery: direct | pr | ship`：在第 0 列的一行普通文本，位于代码块、列表、`## Tasks` 和 `## Final gates` 之外。重复、未知取值，或者出现在上述章节里的 `Delivery:` 行都是解析错误。没有这一行即为 `direct`。

计划只写 T 行和 F 行，D、X 和 P1 行由 Atlas 追加。`delivery` 设置（`ask | direct | pr | ship`，默认 `ask`）以 `<delivery-policy mode=...>` 的形式注入规划者；执行以计划中的 `Delivery:` 行为准。

## 任务层级判定

**两个问题。** 每个任务的一次 `judge` 调用包含两个选择题。`tier` 题问：任务中一个未被发现的缺陷，是需要另一个独立检查（HEAVY），还是不需要（LIGHT），依据是书面标准。满足以下任一情况即为 HEAVY：生产代码或持久化数据的缺陷可能导致未授权访问、绕过权限或策略检查、在以执行安全为目的的系统里保护功能悄悄停止、密钥泄露、持久化数据丢失或损坏、破坏性或不可逆的迁移或格式切换、错误扣款或发放额度、破坏已发布或跨组件契约的现有调用方，或生产路径上的并发缺陷；此外，共享行为需要多个模块一起改、或本身是非常大的新生产子系统，也是 HEAVY。其余为 LIGHT。`kind` 题问任务的主要交付物：`production`、`tests`、`docs`、`ui` 或 `tooling`。下面的判定公式取两个概率中较小的一个，所以只有 HEAVY 答案不足以成立，测试、文档和工具类任务即使碰到敏感区域，也保持 LIGHT。规划者自己判定层级时使用同一套书面标准。评审者同样使用：对带有规划者依据的行作为阻塞项，对其他行只作为提示。为安全系统配置、转换或报告设置本身，不构成该系统的保护失效。

**输入。** 判定方看到 `Task: <标题>`、一个换行，然后是任务正文按计划顺序的每个非空行（保留缩进），但去掉 `Tier:` 行和 `Tier basis:` 行。正文中的完整单词 `HEAVY` 和 `LIGHT` 会被删去，文本截断到 7000 个字符。

**判定公式。** `p = min(P(HEAVY), P(production))`，`confidence = |2p − 1|`。若 confidence 不低于 `tierJudgeConfidence`（默认 0.6），判定方说了算：`p ≥ 0.5` 为 HEAVY，否则为 LIGHT。低于此值时，该任务判定方没有结论。

**只用原生判定方。** 只有 OMP `judge` 角色的第一个可用候选是原生判定方（有判断 API 和校准过的置信度）时才会调用。聊天模型作为回退从不被调用。

**计划行的不变式。** 判定方在场时，一行带有 `Tier basis:`，当且仅当用户决定了它的层级（`owner — <reason>`）。规划者依据只在没有判定方、由规划者自己决定层级时才存在。

**关卡。** 每次派发 Momus 或 Oracle 的计划评审时都会检查，并且在评审轮数计数器更新之前检查，所以被拒绝不消耗一轮；每份提案也会检查，在计划语法检查通过之后。逐任务的结果如下：

| 情况 | 结果 |
|---|---|
| 用户依据 | 按原样接受 |
| 判定方已决定，层级不同 | 拒绝，列出该行、判定方的层级和置信度；规划者改层级，或询问用户并记录 `Tier basis: owner — <reason>` |
| 判定方已决定，层级相同，有规划者依据 | 拒绝：删除依据行 |
| 判定方已决定，层级相同，没有依据行 | 接受 |
| 判定方没有结论，层级为 LIGHT，没有依据行 | 接受（默认值） |
| 判定方没有结论，层级为 LIGHT，有规划者依据 | 拒绝：删除依据行 |
| 判定方没有结论，层级为 HEAVY，没有用户依据 | 拒绝，列出该行及其 HEAVY 概率；规划者改为 LIGHT，或把所有这类行一次性交给用户确认，并把确认的行记录为 `Tier basis: owner — <reason>` |

一次拒绝会同时列出所有违规的行。

**向用户确认。** 规划者使用宿主的 `ask` 工具发出一个问题，每个任务行有一个复选框，默认都不选中。直接提交空白表单表示所有任务行保留判定层级或默认的 LIGHT。终端界面一次显示整个表单，RPC 则在一次 HTML 表单请求中发送所有问题。只支持简单对话框的宿主会逐个询问表单字段。如果 `ask` 不可用，规划者保留这些任务行的层级，并在提案摘要里列出它们。计划模式下的 `ask` 没有超时。

**回退。** `tierJudge` 关闭或没有配置原生判定方时，每个任务都必须有 `Tier basis:` 行，别的不再检查。调用失败或超时时，本会话里判定方此前已有结论的层级继续有效，其余任务在这次检查中必须有 `Tier basis:` 行。没有原生判定方时，每个会话只报告一次；检查失败时每次都报告并附上错误。

**缓存。** 已有结论的判定在会话剩余时间里保留，不再重复询问，所以没改动的任务只判定一次。失败的调用从不缓存。

**实测数据。** 判定模型 `typesafe/jev-1.14.0`，阈值 0.6，来自 47 份已批准计划的 468 个任务，测量时使用插件发送的当前问题文字和同样的两问调用。判定方决定了 85% 的任务（38% HEAVY，47% LIGHT），其余 15% 没有结论；规划者原先把 76% 标为 HEAVY。每个任务另有一个参考层级，是在不看判定结果的情况下对照书面标准逐个读出来的。在 13 份未用于调参的计划上，对参考层级明确的任务，判定方与参考一致的比例为 93%，并且没有把任何参考为 HEAVY 的任务有把握地判成 LIGHT。在参考层级明确的没有结论的任务中，27 个参考为 LIGHT，10 个为 HEAVY，这就是没有结论的任务默认为 LIGHT 的原因。第二轮调参尝试了十种其他措辞、标准中的示例以及输入里的计划摘要，没有一种能让判定方决定更多任务。判定方只读取任务文字。

## Atlas 工具守卫

Prometheus 规划和 Atlas 执行期间，插件会停用 `bash`，可用的 `propose`、`roadmap_status`、`lsp` 等工具可以直接调用。工作流首次接管时保存原先的 `bash` 启用状态，并在批准计划时保留该状态。在会话运行期间，未批准计划就结束规划、关闭 Prometheus、退出或释放 Atlas，或者切出工作流所在的会话，都会恢复原先的状态。如果 ACP 客户端在未批准计划时退出计划模式，插件会在下一轮开始时恢复。重启后，恢复的工作流退出时会使用先前保存的状态。下表列出 Atlas 主会话可调用的工具及其限制。

| 工具 | 在 Atlas 父会话中允许 |
| --- | --- |
| `task`、`wait`、`todo`、`think`、`web_search`、`atlas_ledger`、`atlas_release` | 始终 |
| `ask` | 仅当没有进行中或可派发的行时；子代理正在等你的行不算（见下文的 ask 守卫） |
| `atlas_git` | 始终：`status`、`diff`、`log`、`show`，以及按文件名 `commit`（见下文） |
| `read`、`find`、`glob`、`grep`、`ast_grep` | 始终；`read` 拒绝 `ssh://` |
| `lsp` | 只读操作，以及不带 `apply` 的 `code_actions` |
| `github` | `repo_view`、`file_read`、`search_*`、`run_watch` |
| `debug` | 仅状态检查（`threads`、`stack_trace`、`scopes`、`variables`、`output` 等），不允许 `launch`、`continue` 或断点 |
| `ida` | `list` |
| `recall`、`reflect`、`retain`、`memory_edit`、`learn`、`manage_skill` | 始终：它们写入的是记忆后端和托管技能，不是工作区 |
| `goal`、`context_notes`、`new_context` | 始终 |
| `write` | 通过 `agent://` 给同伴发消息，或通过 `proc://<id>/kill` 取消作业 |

其他工具一律屏蔽，包括 `bash`、`eval`、`edit`、`ast_edit`、文件写入、`security_scan` 以及 `checkpoint`/`rewind`（回退会让会话树分叉，脱离证明已完成行的回执）。其他扩展或 MCP 服务器注册的工具即使与原生工具同名也会被屏蔽，下表列出的除外。

`atlas_git` 是 Atlas 会话唯一的 git 入口，背后没有 shell。Atlas 只在两种情况下用它提交：路线图或 ADR 步骤改动的文件，以及子代理完成后遗漏提交的工作。`commit` 需要给出具体文件和由 Atlas 撰写的提交信息，所以你在 `RULES.md` 里的提交约定同样适用。它只暂存并提交这些文件，拒绝目录和 pathspec 魔法写法，并且在任何绑定的子代理任务仍在运行时拒绝提交。查看类操作不会运行外部 diff 驱动、textconv 过滤器或分页器；提交钩子照常运行，钩子失败时这些文件保持暂存状态。该工具只在 Atlas 执行期间激活，并拒绝执行中的 Atlas 主会话以外的任何调用方。

| 集成 | 放行的工具 |
| --- | --- |
| [Magic Context](https://github.com/cortexkit/magic-context) | `ctx_reduce`、`ctx_expand`、`ctx_search`、`ctx_memory`、`ctx_note`，仅限由扩展注册的；同名 MCP 工具仍被屏蔽 |
| 包装 `todo` 的扩展，例如 [omp-herdr-dag](../omp-herdr-dag/README.zh.md) 支持依赖边的 `todo` | 由扩展重新注册的 `todo`；MCP 提供的 `todo` 仍被屏蔽 |
| [roadmap](../roadmap/README.zh.md) | 直接调用 `roadmap_*`，工具须来自路线图绑定握手验证过的扩展路径，见[路线图契约](#路线图契约) |
| [adr](../adr/README.zh.md) | 直接调用 `adr_*`，工具须来自独立的 ADR 绑定握手验证过的扩展路径，见 [ADR 契约](#adr-契约) |

## 任务派发

Atlas 父会话的每次 `task` 调用，要么是绑定调用，要么是调研调用：

- **绑定调用**的每个任务项恰好带一行 `atlas_assignment`：`{"rows": {...}}` 绑定已开始的 T、D、X、F 或 P1 尝试；`{"verify": {"T3": "…"}}` 绑定一个 HEAVY 行的验证尝试。这一行写在该任务项自己的正文里（任务项用 `steps` 时写在第一步，写在后面的步骤里会被拒绝），或者当一个绑定覆盖本次调用的全部任务项时写在共享的 `context` 里；两处都写即为错误。重复的行会被拒绝，拒绝信息会列出每处出现的位置和数量，例如 `shared context (1) and task body (1)`。每个关口和每个验证者都需要单独的子代理，并使用 `atlas_ledger` 给出的 `outputSchema` 和 `schemaMode: "strict"`。实现已记录的行会拒绝再次派发实现。
- 关口或验证者的派发会被拒绝，除非它的 `outputSchema` 是对象，`properties.scope.const` 固定为绑定的范围，`required` 同时列出 `scope` 和 `findings`，并且 `schemaMode` 为 `"strict"`。
- **调研调用**不带 `atlas_assignment` 行。每个任务指定的代理必须在当前列表中，且其定义把工具限制在 `read`、`find`、`grep`、`glob`、`ast_grep` 和 `web_search`（外加宿主自动添加的 `yield`）；没有 `tools` 列表的代理会被拒绝。额外的 `tools` 会被拒绝，`metis` 和 `momus` 仍只在规划阶段可用，调研同样需要有效的执行记录。调研子代理在执行记录中没有对应的行，也不能完成任何一行。在同一次调用里混用绑定任务和调研任务会被拒绝。

在 Git 工作树中启用 `task.isolation.enabled` 时，每次派发 T、D、X 和 P1 都必须传入 `isolated: true`。关口、验证者和调研子代理可以隔离，也可以不隔离。宿主的 `patch` 合并会把隔离子代理的改动以未提交状态放进工作区，并丢掉它的提交。只捕获改动的模式会把改动留在分支或补丁中。Atlas 会在运行时固定 `task.isolation.merge: branch` 和 `task.isolation.apply: true`，每次派发绑定任务前都检查这两项，并在首次改变实际生效的设置时提示。退出 Atlas、切换到不在执行中的会话或关闭会话时，Atlas 会恢复各项原有的运行时覆盖，或让其配置值重新生效。

关口和验证者通过宿主的结构化任务结果返回结论。`task` 工具只在 `task.structured` 开启时才提供 `outputSchema` 和 `schemaMode`，而它默认关闭，所以 Atlas 执行期间会以运行时覆盖的方式开启 `task.structured`，并提示一次。上述同样的时机会恢复原值。schema 可以是对象，也可以是它的 JSON 文本，由宿主解析；使用严格工具 schema 的提供方（例如 OpenAI Responses）上的模型只能发送文本形式。

## 代理回退

Prometheus 根据会话 `task` 工具列出的代理制定计划，Momus 也按同一份列表评审。用户自定义代理只有出现在列表中才有效。

派发时先尝试请求的代理，再依次尝试其回退，只选当前列表中的代理：

| 请求的代理 | 回退链 |
| --- | --- |
| `deep-low`、`deep-high`、`ultrabrain`、`architect`、`visual-engineering`、`artistry`、`writing` | `task` |
| `librarian` | `scout` → `task` |
| `metis`、`momus`、`oracle` | `reviewer` → `task` |
| `sonic`、`scout`、`reviewer`、`security-reviewer` | `task` |
| `task` | 无 |

回退只改变代理；各代理的模型角色链见 [omo-toolkit README](../omo-toolkit/README.zh.md#代理)。如果整条链都无法派生，执行记录会显示 `unavailable`，Atlas 在开始该行时从当前列表中挑选最合适的代理（`atlas_ledger start` 带上 `agent`）；只有该列表为空时才会报告阻塞。验证者默认使用 `deep-high`（回退为 `task`）；`atlas_ledger verify` 带上 `agent` 可以改选列表中除 `metis` 和 `momus` 以外的代理。

## 计划匹配

计划参数可以匹配显示名称、原始名称，或去掉 `-plan` 后缀的任一名称；重名时请用完整 ID。名称以子命令单词开头的计划，仍可以通过 ID 或 `/atlas start` 选中。

## 计划包

原生批准会在 `ctx.sessionManager.getSessionDir()/atlas/<plan-name>--<id>/` 创建计划包，通常位于 `~/.omp/agent/sessions/<working-dir>/atlas/`。移动会话不会一并移动它的 `atlas/` 目录。

```text
plan.md          exact approved plan
approval.json    source approval, workspace, plan identity and roadmap stage (version 3)
ledger.json      row progress, discovery ordering, deferred findings, owner rulings and retry windows (version 13), plus Git HEAD at approval
timeline.jsonl   append-only observation events (not execution proof)
label.json       optional display name, independent of the immutable approval
checkpoint.json  independent attempt and receipt bindings, including verification attempts (version 2)
evidence/        copied native outputs and origin receipts
reviews/         optional copied pre-approval review diagnostics, never approval or completion proof
ownership/       exclusive execution ownership records
```

Atlas 持有计划期间，会话的计划引用是 `atlas://<plan-id>/plan.md`，它是批准时 `plan.md` 的只读视图，供子代理加载。其他会话无法读取；如果计划内容发生变化，这个引用就无法再解析。

## 执行记录

执行记录保存每一行的验收标准、依赖、状态、请求的代理与实际使用的代理、tier、尝试和证据回执，以及计划的 SHA-256、交付方式、范围外发现（按记录顺序编号为 `O1`、`O2`……，分诊后附带处置）和业主裁定（按记录顺序编号为 `R1`、`R2`……，每条指明一个 T、D 或 X 行，或者在业主接受已知限制时指明一个关口；还包括该行现在生效的完整验收文本、决定来源 `decidedBy`（`user` 或 `setting`）、有用户决定时记录该决定的说明，以及确认时间）。行自身的 `acceptance` 始终是已批准计划的原文；指向该行的最新裁定才是判定它的验收，每条裁定都是经业主批准（你或 `atlasAmend` 设置）的、对已批准计划的偏离。各行按以下顺序排列：

| 行 | 来源 | 等待 |
| --- | --- | --- |
| `T1…` | 已批准的计划 | 各自 `Depends on:` 中的行；HEAVY 前置行只需记录实现，不必等其验证者通过 |
| `D1…` | 任何关口开始之前的 `discover` scope `in`；每行注明是哪个 T 或 D 行的工作发现了它 | 来源行；只有 `blocksOrigin: true` 声明它阻塞来源行验收时例外；历史 D 行保留原顺序 |
| `X1…` | F1–F4 或 P1 否决工作后的 `fix`；`origin` 指定该行 | 无 |
| `F1`–`F4` | 已批准的计划 | 所有 T 行和 D 行，以及各自的 X 行 |
| `P1` | `Delivery: pr` 或 `ship` | 所有关口和所有 X 行 |

T 行可以在它的每个前置行都已完成后开始；前置行是 HEAVY 行时，只要实现已记录（状态为 `in_progress` 且带回执），即使其验证者仍在等待或运行，T 行也可以开始。`start` 会拒绝该行，并列出仍未记录实现的 HEAVY 前置行。D 行、关口和 P1 仍要等所有前置行完成。验证者判定的是交给它的实现提交，而不是后续行仍在改动的检出，所以当依赖行可能在验证期间落地时，验证者会在该提交对应的独立分离工作树中验证。前置行的验证者随后失败时，照常修复；父会话会告知所有仍在运行的依赖子代理修复改动了哪些接口或行为，已完成的依赖行不会仅因这次失败而重新打开。

连续两次计数签名相同或第三次计数执行失败即停止；product 和 unknown 计数。有证据表明 harness 失败发生在产品行为被执行之前（运行器、夹具或环境出错），或者只有本行自己的测试同步出错而产品明确表现正确，这次失败可获得一次不计数修复，下次实际开始执行时消耗预留；第二次 harness 执行失败即停止。这些限制与经过的时间相互独立。T/D/X 工作和正在运行的关口，从原生派发被接受起按当前批准的时限计时，包括会话离线时间：默认 `4h`，也可使用计划中的 `Time limit:` 或用户确认的重试时限。每次关口重跑从新的有效派发重新计时，等待其 X 修复行不计时。HEAVY 行记录实现后，等待验证者不计时；验证者开始执行时使用相同的有效时限重新计时。验证过期会阻塞该行，但保留已认证的实现回执；获得授权后继续独立验证，不必重新实现。P1 被动等待 CI/评审例外。过期会在持有所有权的恢复过程中先落盘，再允许本次变更被拒绝；恢复、宿主返回、继续执行和工作操作都会检查，而不是实时调度器。会列出活动子代理 id，供取消并观察原生最终状态。重新打开、裁定、替换子代理或新 X 不重置失败历史；已知原生失败必须在替换前记录。验收失败和 harness 分类仍须依据检查过的证据。远程等待、故意复现失败、取消和需要业主的阻塞本身不算产品失败周期。

| 操作 | 效果 |
| --- | --- |
| `status` | 所有行及其生效的验收（裁定替换了计划原文时标注 `amended by Rn`）、业主裁定、带编号和分诊结果的范围外发现、交付方式和可派发的行。 |
| `start` | 预留一个前置条件已满足的开放行并返回尝试绑定；对 T 行而言，HEAVY 前置行的实现记录后即视为满足。关口会得到 `outputSchema`、一行 `gate_scope: full` 或 `gate_scope: confirmation`（见[评审发现与范围](#评审发现与范围)），以及业主裁定；F1 改从合规材料读取裁定。关口的 `start` 可以带 `scope: "full"`，绑定完整检查。关口的 `start` 还会按窗口从旧到新列出该关口之前的全部输出，并标注窗口编号，供子代理判断哪些发现会被确认检查确认、哪些结果可以采纳。HEAVY 行会得到上一次验证失败。对有失败尝试的 T、D 或 X 行，结果还会列出该行早先失败尝试保留的输出文件，新尝试可以引用它们来采纳先前结果。在 `redesign` 之后，结果会说明业主选择了用另一种设计重做，且列表只包含该窗口开始之后的尝试。 |
| `done` | 记录经认证的原生最终成功。LIGHT 行和 P1 完成；HEAVY 记录实现后还需验证者 PASS。关口或验证者 FAIL/INCONCLUSIVE 会归档诊断，并按重试规则处理。验证者因 harness 未通过时保留实现，仅把验证恢复为待验证；窗口停止时该行转为阻塞。product/unknown 失败仍会重新打开实现。 |
| `verify` | 已记录实现的 HEAVY 行：绑定不同的全新验证者，并返回严格 schema（`rowId`、`planSha256`、`attempt`、`verdict`、`summary`、`evidence`、`findings`，绑定时还有 `scope`，另有可选的 `failure: {failureClass, check, firstError, priorResolved}`）。结果还会给出 `verification_scope: full` 或 `verification_scope: confirmation`，验证者的任务正文要照抄它，并附上“收敛验证”一节中对应的规则。当前重试窗口已有一次产品或 unknown 类的验证者失败，或者之前以 `continue` 或 `limit` 结束的窗口里有这样的失败时为 `confirmation`；`redesign` 或普通重试授权会从 `full` 重新开始，harness 失败或派发阶段失败（子代理未执行）时仍为 `full`。`verify` 可以带 `scope: "full"`，强制完整检查。结果会列出该行所有重试窗口中已归档的验证者诊断路径，供新验证者独立判断哪些检查结果仍适用。没有失败详情的旧输出仍有效。非 PASS 默认按 unknown 计数。替换前必须等在途原生工作结束。取消结束后直接调用 `verify`；`reopen` 会主动丢弃实现。 |
| `fail` | 指定 `id`、检查过的 `evidence`、`check`、`firstError`、可选 `failureClass`（product/harness/unknown）及所属原生 `childAgentId`，认证一个最终原生代次并只记录一次。关联的原生失败没有已注册子代理时可以省略 id，但仅凭这一点不能判断失败来自派发。原生观察证明子代理尚未执行就被拒绝派发时，会归档诊断，但不增加计数失败、不消耗环境修复预留，也不改变产品工作计时；实现预留保持不变，验证派发则仅恢复为待验证。不生成成功回执。结构化 `PASS` 在这里会被拒绝；可裁决的 PASS（见[评审发现与范围](#评审发现与范围)）应改用 `done` 记录。 |
| `retry` | 已耗尽的行加上 `evidence` 中改变的假设：锁外由业主确认（或由 `atlasRetry` 决定），再检查所有权、历史和未变的验收，追加新窗口；已有 HEAVY 实现会保留。还有其他行可以派发时会被拒绝，正在进行的行不会挡住申请。可选 `timeLimit: "14h"` 使用计划的时限语法，只有用户在对话框中确认了展示的时限，才会从本窗口起修改时限。由设置授予的窗口忽略这次时限变更请求，沿用此前批准的时限。拒绝、附加状态变化或子代理仍在运行都不会授权；没有对话框时，会批准的设置只能授予窗口，不能修改时限。窗口因 `diverging` 停下的行，`retry` 改为由你决定它如何结束，并且必须提供 `acceptance`（见[反复出现新缺陷的修复](#反复出现新缺陷的修复)）。 |
| `discover` | `scope: "in"` 追加一个 D 行（标题、验收、原因，可选代理和 tier），记录 `dependsOn: [origin]`。可选 `blocksOrigin: true` 表示该缺陷阻塞来源行验收，此时不记录来源依赖；在 `evidence` 中说明原因，并避免写入者重叠。一旦有关口开始或存在修正行即被拒绝。`scope: "out"` 记录下一条不建行的范围外发现 `O<n>`，任何时候都可以。 |
| `triage` | 记录 `id` 指定的范围外发现的去向，引用写在 `evidence` 中；再次分诊会替换之前的结果。`todo`：路线图 TODO 编号（`T` 加至少三位数字），仅当路线图在本仓库中可用时允许。`duplicate`：与什么重复。`wontfix`：原因。`report`：仅当本仓库中没有可用的路线图时允许，引用可省略。是否可用取自一次新的路线图绑定回复中的 `usable` 标志；没有回复表示没有路线图，旧版路线图的回复不带这个标志时，`todo` 和 `report` 都接受。 |
| `fix` | 为否决的 F1–F4 或 P1 追加 X 行，只重新打开来源行。按来源定层级：F2、F3 或 F4 的修正始终为 LIGHT，无论请求的 `tier` 是什么，因为该关口的重跑会检查修正；F1 只做检查，P1 的修正则保留请求的层级，所以 HEAVY 修正会得到独立验证。P1 对每个 X 恰好依赖一次，X 从不依赖 P1。来源额度耗尽后，没有重试授权就不能继续自动修复。 |
| `block`、`reopen` | 丢弃指定行的实现尝试和回执；依赖它的已完成行保留各自的证明。不要仅为替换已结束的取消验证者而使用这两个操作，应直接调用 `verify`。对被阻塞的 T、D 或 X 行执行 `reopen` 后，如果业主回答改变了它的验收方式、却还没有裁定记录这一变化，结果会提醒 Atlas 先用 `amend` 记录，再调用 `start`。 |
| `await` | 标记一个进行中的行，表示该行的子代理正在等一个只有你能做的步骤（如启动服务或登录）。用 `evidence` 写明这个步骤。子代理继续运行，执行记录保持原样。标记只存在于当前进程中。你在超时前提交至少一个非空白的 `ask` 答案、该行本次尝试结束，或该行不再有运行中的原生工作时，标记就会清除。该操作要求任务行正在进行且有存活的子代理。 |
| `amend` | 为 `id` 指定的 T、D 或 X 行记录一条业主裁定：`acceptance` 是完整的替换文本，`evidence` 是说明。关口（关口只有在业主接受已知限制、经由分歧的 `retry` 时才会得到裁定）、P1、未知的行和进行中的行都会被拒绝。落定方式由 `atlasAmend` 决定。默认值 `ask` 下，写入之前插件会在确认对话框中向你展示该行、当前生效的验收、提议的验收和说明；拒绝对话框则什么都不记录；没有 UI 时工具拒绝执行，并指出路径是 `/atlas exit` 加上经 `/prometheus` 修订的计划。`approve` 不显示对话框，直接记录裁定，标记 `decidedBy: "setting"`；`decline` 什么都不记录，也从不显示对话框；`ask-then-approve` 和 `ask-then-decline` 先显示 `atlasAskTimeout` 分钟的对话框，超时后执行对应的值。该行的状态、其他行和已通过的关口都不受影响。`status`、`start` 和 `verify` 显示生效的验收并标注 `amended by Rn`；F2–F4 的 `start` 结果以及每个 `verify` 结果列出全部裁定（F1 从合规材料读取）。`acceptance` 写明的是被接受的数值或设置本身。裁定记录之前，子代理、验证者和各关口仍按旧验收判定。裁定本身不表示要把所有检查重新测量，参见下文「重新尝试复用已有结果」。 |

只有子代理真实最终结果提供的证明才能把一行标记为完成；失败的、不属于本计划的或仍在运行的子代理，以及手写的引用，都不能完成工作。HEAVY 行还需要一份通过的验证者回执，验证者必须是验证开始之后创建的另一个子代理。验证状态（`pending`、`running`、`passed`、`failed`）由行推导，从不存储。`atlas_release` 要求每一行都有有效回执、HEAVY 行都有验证者回执、每条范围外发现都已分诊（拒绝时会列出未分诊的发现），并且需要完成释放的确认。该确认由 `atlasRelease` 决定（默认 `ask`，即对话框）：`ask-then-approve` 和 `ask-then-decline` 在 `atlasAskTimeout` 分钟后决定，`approve` 和 `decline` 从不显示对话框。释放被拒绝后，Atlas 保持激活，直到 `/atlas exit`。计划完成和 `atlas:completed` 从不等待分诊。

成功输出和原始回执复制到 `evidence/` 并校验摘要，因此原会话删除后已验证进度仍保留。最终诊断（含未通过的验证者）复制为 `failure-<outcome-digest>.md`，路径和摘要由版本化执行记录引用；它们只是上下文，不是完成证明或检查点绑定。成功证明缺失或变化只重新打开对应行。恢复时 HEAVY 保留有效实现，仅丢弃未完成的验证者绑定。检查点仍为版本 2，批准文件的字节不变。

执行记录 v11 为新建的附带发现写入 `blocksOrigin: false`，并要求唯一依赖就是发现它的 T/D 来源行；`true` 则要求没有依赖。校验会拒绝互相矛盾的依赖列表，`start` 会拒绝来源尚未完成的行。加载 v10 及更早版本时，历史 D 行保留空依赖、缺省的 `blocksOrigin`，不凭空宣称它阻塞来源验收，也不改变已完成证明。执行记录 v12 允许失败记录带可选的 `progress: true`（见下文重试窗口一节）；v11 及更早版本没有这个字段，计数不变。执行记录 v13 新增 `verification.scope`、关口的 `reviewScope`、授权的 `resolution`，以及停止原因 `diverging`，并允许为关口记录业主裁定（见“反复出现新缺陷的修复”一节）。从 v1 至 v12 升级时不改变任何数据。v12 的窗口如果带有最多三次进展失败且没有停止，仍能加载；此后的进展声明按正常计数处理。未绑定范围的尝试保留其声明的结论，其中的 `findings` 和 `scope` 字段不被读取。所有受支持的旧版执行记录都会在加载时升级；批准文件和检查点格式不变。

验证者因 harness 未通过时，实现尝试、开始时间、子代理 id、回执和实现证据都会保留，但该行不会因此完成。失败历史和第二次 harness 失败即停止的规则仍然生效。报告中只要有产品失败，就必须归为 product/unknown，不能因为最先出现的是环境错误而归为 harness。新验证者可以采用先前独立验证中的检查结果，但必须引用保存的输出，并说明其间的源码、依赖、生成资源、配置和验收变更为何不可能影响该项检查。仅有提交 SHA 不够，实现者自己的证据也不能代替独立验证。

**收敛验证。** HEAVY 实现的第一个验证者做完整检查：运行它仍能运行的每项验收检查，探查 HEAVY 的对抗性类别，并在一次检查中报告发现的全部缺陷，每项附上检查项、观察结果、`file:line` 和产物。第一次产品或 unknown 失败之后，下一个验证者做确认检查，`verification_scope` 为 `confirmation`；harness 失败或派发阶段失败之后则仍为 `full`。确认检查会重跑每个失败过的检查和修复 diff 可能影响的检查，只探查修复改动到的部分，其余按上面的采用规则沿用先前独立验证的结果。确认检查只有以下情况可以让该行失败：列出的缺陷仍然存在；修复 diff 造成的回归；该验收当前生效的内容明确点名、但之前的尝试从未运行出结果的检查；或者新发现的严重缺陷（未授权访问或泄露密钥/凭据、持久化数据丢失或损坏、不可逆的迁移或存储格式升级、破坏已发布契约的现有调用方，或在承载用户流量或用户数据的路径上出现并发缺陷）。轻微的新发现不会让该行失败：确认检查声明 `FAIL`，而它列出的每个发现都是新的、且没有严重后果时，插件记录为 `PASS`，并把这些发现延后（见[评审发现与范围](#评审发现与范围)）。验证者只按该行生效的验收、针对该行自己的改动判定；该行没有改动的代码里的缺陷是行外发现。修复子代理会拿到完整的缺陷清单。重写而非修复时，需要重新做完整检查，即使范围行写的是 `confirmation`，任务正文也会说明这一点。验证者只有在自己亲自重跑了之前每个失败检查之后，才会设置 `failure.priorResolved`。关口同样收集完整的缺陷清单，并只重跑修复可能影响的部分；各关口自己的判定规则继续有效。关口的重跑在其任一窗口中已有更早的产品或 unknown 失败之后，为 `gate_scope: confirmation`。

**重复运行与偶发失败。** Atlas、实现者和验证者都不为检查增加重复或压力运行、浸泡循环，也不设定比验收更严格的通过阈值。只有已批准的计划或业主裁定写明了重复次数，它才算验收。验证者可以把失败的测试重跑几次，但只为区分确定性失败和偶发失败，不用来设定新的通过阈值。偶发失败先弄清归属再计数：本行新增或修改的测试，失败归本行负责，只有在测试自身的同步出错而产品明确表现正确时，才归为 `harness`；修复会修改测试，确认检查则在生效的验收下重跑它。本行没有碰过的测试，单独重跑一次，并在计划的基线提交上检查。在基线上复现的失败，属于已知的不稳定检查，Atlas 会为运行它的每个未完成行记录同一个容忍条件。基线上没有复现、又不能归因于本行的失败，用 `discover` 记录，不作为本行的 `FAIL`。

**重新尝试复用已有结果。** T、D 或 X 行的新尝试（无论 LIGHT 还是 HEAVY，无论是在失败之后还是在业主裁定之后）从该行早先尝试已经确立的结果开始。派发说明会把当前生效的验收分成两份清单。采纳清单包含：早先某次尝试已用记录的结果满足当前生效验收、且此后没有任何改动能改变该结果（它运行的代码和配置、输入、测量方式都未变）的每项检查。子代理引用那次尝试保存的输出并说明理由。之前记录的测量值，按裁定修改过的阈值判定，不会重新测量。重跑清单包含：失败过的、未执行到的、裁定后测量方式改变的，以及可能受新 diff 或检出版本变化影响的每项检查。一条命令覆盖的几个独立部分，如果能单独运行，就只重跑清单上的部分，报告由已引用和新产生的产物拼出每个部分。依赖耗时、内存或负载的检查，不会仅为确认已有的通过结果而重跑；Atlas 也从不请业主放宽已有可复用通过结果的检查。有意的重新实现不复用任何结果。HEAVY 行若实现仍然有效，就保留该实现：新尝试不改代码，确认先前的提交已集成，并按同样两份清单处理；其验证者仍是新的独立验证者。

### 评审发现与范围

关口和验证者的输出都带有 `findings` 列表，每个缺陷或观察一项，无论结论如何（没有时为空列表）。未绑定范围的尝试不读取这个字段（见下文“范围一致”一段）。每一项包括：

- `kind`：`listed`（该行或关口之前的尝试报告过，现在仍然存在）、`regression`（修复的 diff 可能影响、修复前通过、现在失败的检查）、`unreached`（当前生效的验收或计划明确点名、而之前的尝试从未运行出结果的检查，例如点名的命令、场景、用例或列出的条目；对一条通用条款的另一个实例，记为 `new`），或 `new`（其他首次观察到的情况）。
- `consequence`：该缺陷在受支持的条件下可能造成的严重后果，没有时为 `none`。`access` 指未授权访问，或绕过权限、策略检查；`secrets` 指泄露密钥或凭据；`data_loss` 指持久化数据丢失或损坏；`irreversible_change` 指不可撤销的迁移或存储格式升级；`published_contract` 指破坏已发布契约的现有调用方；`concurrency` 指承载用户流量或用户数据的路径上的并发缺陷。
- `summary`：缺陷，附上检查项、观察结果和 `file:line`。

绑定了范围的输出还带有 `scope`，必须与绑定的值一致：关口为 `gate_scope`，验证者为 `verification_scope`。

插件自己推导每个范围并保存。验证者的范围保存为 `verification.scope`：当前重试窗口已有更早的产品或 unknown 验证者失败时为 `confirmation`；之前以 `continue` 或 `limit` 结束的窗口里有这样的失败时也是 `confirmation`。`redesign` 或普通重试授权会从 `full` 重新开始。关口的范围保存为 `reviewScope`：其任一窗口已有更早的产品或 unknown 失败时为 `confirmation`，否则为 `full`。harness 失败和派发阶段失败都不计入。关口的 `start` 和 `verify` 可以带 `scope: "full"`，强制完整检查，即使账本本会绑定确认检查，例如重新实现之后。完整检查不会被收窄。重新打开关口会清除其 `reviewScope`，下一次 `start` 再重新绑定。

范围一致。绑定了范围的尝试只接受声明相同范围的输出。声明的 `PASS` 如果 `scope` 不同或缺失，会被记录为 `INCONCLUSIVE`，失败类别为 `harness`（检查项为 `output scope`），按正常的 harness 计数处理：`done` 把它记为失败，但它不会让下一次关口或验证者变成确认检查。声明的 `FAIL` 如果范围不同，仍是 `FAIL`，且绝不裁决。早于范围机制开始的尝试没有绑定范围：其输出保留声明的结论，`findings` 和 `scope` 字段完全不被读取。

裁决。插件只有在以下条件全部成立时，才会把声明的 `FAIL` 记录为 `PASS`（带 `adjudicated: true`）：尝试绑定的范围为 `confirmation`，且输出声明的也是 `confirmation`；失败类别不是 `harness`；列出了至少一项发现；每项发现都是 `kind: new` 且 `consequence: none`。声明的 `FAIL` 如果没有发现、带有任何其他发现，或失败类别为 `harness`，仍是失败，其中的发现一个都不会延后。`done` 会把可裁决 `PASS` 的每项发现登记为延后发现 `O…`，以该行为来源，发布前需要分诊；这些发现取自归档为回执的同一份已捕获输出。完成事件和 `atlas:plans` 会把可裁决的关口报告为 `PASS`，Roadmap 因此看到的是 PASS。`fail` 会拒绝可裁决的 `PASS`，并指向 `done`。与绑定范围一致的声明 `PASS` 按原样记录，其中列出的发现会交给 Atlas，由它用 `discover` 登记为观察。

### 反复出现新缺陷的修复

任务或最终评审可能一直失败却没有接近完成：每次修复都修好了上一次检查报告的问题，下一次检查却报告另一个缺陷。同一个重试窗口里出现两次进展失败，就表示这种情况，窗口以 `diverging` 停止。

进展失败是 `failure.priorResolved` 为 `true` 的验证者或关口失败：子代理重跑了窗口里之前每一项失败的检查，它们现在都通过，而这次失败是另一个缺陷。窗口里已有更早的执行失败、且这次失败的签名与之前不同时，插件才会把第一次记为进展，不计数。第二次会让窗口停止。Atlas 自己的 `fail` 从不能声明进展。

只有业主能结束 `diverging` 的行。这种行上的 `retry`：

- 必须提供 `acceptance`，即业主接受剩下的发现作为已知限制时，将生效的完整验收文本；还必须在 `evidence` 中写明该发现及其测得的后果；
- 打开选择对话框 `resolveDiverging`，其选项标签与 [README](README.zh.md#atlas-如何执行计划) 中的一致：`Accept the remaining finding as a known limitation of <row>`、`Redo <row> with another design`（仅限任务）、`Keep repairing <row>`、`Keep <row> blocked`（默认；按 Esc 或关闭对话框效果相同）和 `Review full details`（只读编辑器，然后回到选项）。

| 选项 | resolution | 记录内容 |
| --- | --- | --- |
| `Accept the remaining finding as a known limitation of <row>` | `limit` | 一条业主裁定（`decidedBy: "user"`），其验收为 `acceptance` 给出的文本，说明为 `evidence`，并开启新窗口。对于关口，Atlas 随后用 `discover` 以范围 `out` 登记该发现并分诊，关口不带修正行地重新开始。 |
| `Redo <row> with another design` | `redesign` | 行被重新打开后开启新窗口：丢弃当前实现，重新实现时做完整验证。只适用于任务；关口会被拒绝。下一次 `start` 会说明业主选择了重做，并且只列出该窗口之前的输出。 |
| `Keep repairing <row>` | `continue` | 在当前生效的验收下开启新窗口，保留失败历史。 |
| `Keep <row> blocked`、Esc、关闭对话框 | 无 | 什么都不记录。 |
| `Review full details` | 无 | 什么都不记录，回到选项。 |

`atlasRetry` 不能结束 `diverging` 的行。`decline` 不经对话框直接拒绝申请，`ask-then-decline` 在 `atlasAskTimeout` 到期后拒绝。`ask`、`approve` 和 `ask-then-approve` 都显示对话框，且没有超时。`atlasAutoRetryLimit` 不适用。没有对话框时，申请会被拒绝，行保持阻塞；只有 `decline` 仍然直接拒绝。申请里的 `timeLimit` 会被忽略，行保持当前时限。回答之后，插件会重新检查行的历史、验收和存活的子代理；如果对话框打开期间任一项发生了变化，就拒绝授权。

加载检查。窗口带有 `resolution`，当且仅当它之前的停止是 `diverging`，因此第一个窗口永远不带 `resolution`。窗口若紧跟在 `diverging` 停止之后，它必须带有一个由用户决定 `resolution` 的授权。窗口若紧跟在其他任何停止之后，它带的是普通授权，不含 `resolution`。每个 `limit` 授权必须恰好对应一条同一行、`confirmedAt` 和说明都相同、由用户决定的业主裁定；关口不能持有其他裁定。违反任一规则的执行记录不会加载。更早的版本不能保存这些字段和关口裁定。`amend` 仍然拒绝关口。

### 重试窗口与交付修复

每行保存计划批准的 `timeLimitHours`。可选的 `retry.windows` 保存每个窗口固定的 `timeLimitHours`、`openedAt`、最终诊断（原生 `outcomeKey`、实现/验证尝试、工具调用/会话/子代理身份、时间、类别、可确认时由原生观察认证的 `origin`、原始检查/错误、规范化签名、检查过的证据及复制输出的路径和摘要）、一次环境修复预留、必要时保留的未执行 `dispatchReservation`、可选的停止原因/时间，以及业主授权说明/时间。计数由记录推导，不另存计数器。新窗口保留旧窗口。规范化移除易变的 ANSI、时间戳、临时根路径、带标签的 id 和时长，不移除普通断言值、错误码或仓库相对路径。

每个重试窗口的 `grant` 都记录 `decidedBy`：你在对话框中确认时为 `user`，由 `atlasRetry` 授予时为 `setting`。由设置授予的窗口按每行计数，达到 `atlasAutoRetryLimit`（默认 `1`，`0` 表示不限）后，`approve` 等同于 `decline`，`ask-then-approve` 等同于 `ask-then-decline`；你仍可在对话框中授予。Atlas 通过 `<decision-policy>` 标签获知这一策略；设置可以批准时，它会直接请求授权，而不是先通过 `ask` 询问。

连续两次计数签名相同或第三次计数执行失败即停止；product 和 unknown 计数。进展失败不计数：验证者或关口输出的 `failure.priorResolved` 为 `true`，表示它重跑了本窗口之前每一项失败检查且都已通过，这次是另一个缺陷。只有窗口里已有更早的执行失败、之前没有签名相同的失败、且窗口里的进展失败不足两次时，插件才记下 `progress: true`；否则照常计数。同一窗口里的第二次进展失败会让窗口以 `diverging` 停止（见[反复出现新缺陷的修复](#反复出现新缺陷的修复)）。Atlas 自己调用 `fail` 不能声明进展。有证据表明 harness 失败发生在产品行为被执行之前（运行器、夹具或环境出错），或者只有本行自己的测试同步出错而产品明确表现正确，这次失败可获得一次不计数修复，下次实际开始执行时消耗预留；第二次 harness 执行失败即停止。这些限制与经过的时间相互独立。T/D/X 工作和正在运行的关口，从原生派发被接受起按当前批准的时限计时，包括会话离线时间：默认 `4h`，也可使用计划中的 `Time limit:` 或用户确认的重试时限。每次关口重跑从新的有效派发重新计时，等待其 X 修复行不计时。HEAVY 行记录实现后，等待验证者不计时；验证者开始执行时使用相同的有效时限重新计时。验证过期会阻塞该行，但保留已认证的实现回执；获得授权后继续独立验证，不必重新实现。P1 被动等待 CI/评审例外。过期会在持有所有权的恢复过程中先落盘，再允许本次变更被拒绝；恢复、宿主返回、继续执行和工作操作都会检查，而不是实时调度器。会列出活动子代理 id，供取消并观察原生最终状态。重新打开、裁定、替换子代理或新 X 不重置失败历史；已知原生失败必须在替换前记录。验收失败和 harness 分类仍须依据检查过的证据。远程等待、故意复现失败、取消和需要业主的阻塞本身不算产品失败周期。

T/D/X 行因超时停止时，如果尚未记录实现回执，会保留当前尝试及其开始时间绑定，并把该行标为阻塞。仍在运行的子代理要取消，并等待原生最终状态。重试获准后，保留的尝试恢复为 `in_progress`：原来的子代理如果已经成功结束，包括在处理停止期间才结束的情况，就用它的 `childAgentId` 调用 `done`，不要另派子代理重复确认。父子代理身份、原生派发、精确尝试绑定、隔离后处理结束后的原生最终成功、所属产物和输出摘要仍按原有规则检查。LIGHT 行随之完成，HEAVY 行仍需另一个独立验证者。记录结果既不派发新工作，也不启动新窗口的计时。子代理失败则用 `fail` 记录；如果决定重新做，先用 `reopen` 丢弃保留的尝试，再 `start`。现有执行记录和检查点格式已能表达这一状态，无须改版；此前的窗口和失败记录都保留。

缺少 `context`、`outputSchema` 无效、请求的模型被拒绝等原生派发校验错误，只有在原生结果和生命周期观察能够证明子代理尚未执行时，才免于计入重试额度。工具参数、子代理 id 缺失或注册记录缺失都不足以证明这一点。只要观察到执行、派生后部分成员失败，或生命周期不明确，仍按原规则计入。记录后的派发诊断会持久解除对应的进度守卫义务，但不会重置已有的产品工作时钟，也不会消耗环境修复预留。更正后的实现派发复用原尝试；更正后的验证派发先通过 `verify` 获取新绑定。进度守卫仍然生效，并会指出尚未记录的具体工具调用和结果。

Atlas 从绑定子代理的原生最终结果中读取隔离失败提示。分支合并或补丁应用失败时，该行仍未完成，须通过 `fail` 记为执行失败。

持久化失败签名是历史事实：v8 加载只校验形状，不要求与当前规范化器重新计算的结果相同。已记录的失败和停止历史在进程重启后保留。尚未通过 `fail` 记录的原生派发/结果观察仅存在于进程内：重启会忘记这些未记录失败，它们不会消耗持久化重试额度。这不是对未记录原生结果的跨重启可靠计数。

未记录的原生失败只会卡住它所属的尝试和阶段：在回执记录之前卡住该行的实现尝试，或者卡住 HEAVY 行正在进行的验证。行进入下一阶段后，过期的失败不再让 `verify`、`start`、`block` 或 `reopen` 被拒。如果 Atlas 没有记录失败，而是唤醒了失败的子代理，之后再用 `done` 或 `fail` 记录这次尝试的结果，那么之前失败的那些代次会先计入重试窗口：类别为 `unknown`，检查项为 `native final result`，原生错误作为诊断。如果这一计入让窗口停止，`done` 的结果不会被记录，该行像其他停止的行一样暂停：阻塞，等业主确认 `atlas_ledger retry`；正在验证的 HEAVY 行保留已记录的实现。

停止时保留并清点可归属的未验证提交/文件，不回滚，也不标成部分完成。释放和交付仍要求每一行完成。`ship` 失败创建来源为 P1 的 X 行，按正常 tier 取得新的受影响测试/真实消费界面 QA（HEAVY 还需独立验证），再派全新 P1 子代理复用 PR，在合并前检查当前 head 的仓库必需检查/评审，且没有未解决的阻塞性变更请求。不得自批。`pr` 只移交不合并。人工批准/权限缺失或分支不明确属于外部阻塞；远程状态由子代理检查，不由插件专用客户端实现。原生分支集成与隔离保持不变。


继续执行的消息是一条隐藏的 `<atlas-continuation>`，其中包含执行记录摘要；你每发一条消息最多发送八次，连续两次没有进展时，循环停止并通知你。当所有未完成的行都已阻塞或在等待阻塞的行、没有你就无法推进时，继续执行消息会列出每个阻塞行及其记录的原因，并要求 Atlas 用 `ask` 询问你，让会话等待你的回答，而不是只在聊天中留下问题就结束。

版本 1 至 9 的执行记录在加载时惰性升级为版本 10，保留已认证的进度、裁定、分诊、回执、重试窗口、失败签名和分类，以及已批准计划和批准文件的原字节。已有行和窗口均采用默认 `4h`，不补造缺失的历史回执或派发来源。`planTimeLimits: false` 表示旧计划并未批准新字段，即使旧自由文本中恰好写了 `Time limit:`，也不能据此悄悄提高时限。v8 之前不虚构失败历史，也不推测首次派发时间；从下一次实际开始执行时计入。只读不改写旧格式，下一次变更写 v10。v7 前裁定为空；v6 前范围外发现获得稳定 O id 并从未分诊开始；v5 前各行保持 LIGHT，交付取自批准计划。检查点 v1 升级为 v2，检查点 v2 和批准文件的字节保持不变。共享执行记录之前的会话内格式仍需重新批准，不保留工具别名。

v9 之前已有的重试窗口授权和业主裁定都经过用户对话框，因此会补记 `decidedBy: "user"`。历史失败没有 `origin` 时继续使用原有的执行失败计数方式；加载过程不会根据错误文本重新分类。

`timeline.jsonl` 只用于展示：时间线缺失或损坏都不影响批准、所有权、回执或进度。旧版本的计划包显示从执行记录推导出的历史，推导出的事件从不写回。崩溃导致截断的最后一行，以及未知的未来事件类型或版本都会被忽略。

## 最终关口的输入

F1 读取经哈希校验的 `plan.md`，以及插件在 F1 开始时写入的合规材料 `evidence/compliance-F1-<attempt>.md`：完整的执行记录摘要、业主裁定（没有时写明没有），以及从计划基线提交以来以只读方式收集的 Git 证据（`git diff --stat`、`git log --oneline`、`git status --short`），无法获取时写明“unavailable”。`start` 结果只打印绑定行（`review_kind: compliance`、`absolute_plan_path`、`compliance_bundle_path`），这些材料都不经过宿主渲染的提示文本。这份材料只是上下文，不是完成证明。`momus` 以 `review_kind: compliance` 运行 F1，只用只读工具检查，从不要求它运行 Git、构建或测试。只有格式匹配的结构化 `PASS` 才算通过。关口子代理只报告、从不修复。

每个关口返回 `PASS`、`FAIL` 或 `INCONCLUSIVE`；非 PASS 结果会消耗该关口的重试窗口。每项修正都成为一个以该关口为来源的 X 行，之后只有这个关口由新的子代理重跑。重试窗口用尽的关口会阻塞，直到通过对话框或 `atlasRetry` 授予新的窗口；窗口已 `diverging` 的关口除外，它只能由你决定（见[反复出现新缺陷的修复](#反复出现新缺陷的修复)）。关口的 `start` 结果带有 `gate_scope` 行，F2–F4 还带有业主裁定；F1 从合规材料读取裁定。

## 交付策略

计划中的 `Delivery:` 行决定执行方式，推送和合并始终由子代理完成。`ship` 会持续跟踪同一个 PR 的 CI 和评审；范围内的失败成为以 P1 为来源的 X 修复行，受影响的测试和 QA 会重新运行。交付子代理从不直接修改产品代码。合并遵循仓库要求的检查、评审和合并策略，并且不能有未解决的阻塞性修改请求。Atlas 从不批准自己的工作，也不会自行规定评审人数下限。缺少权限、需要人工批准、PR 分支不明确或策略不兼容都会阻塞交付，范围或验收的变更仍需用户决定。PR 的 head 和 base 必须明确。Atlas 核对子代理报告的远程 CI、评审和合并证据，不会轮询 GitHub。

## Git、隔离与发现

- Atlas 遵循宿主的 `task.isolation` 设置，唯一的例外是：Atlas 运行期间把 `merge: patch` 改为 `branch`，并在退出、释放、执行外会话恢复或关闭时还原。
- 不在 Git 仓库中时，不使用 Git：计划写 `Commit: none`，交付方式为 `direct`，不要求隔离，F1 在没有 Git 历史的情况下检查计划。
- 延后发现按 `todo`（Roadmap TODO）、`duplicate`、`wontfix` 或 `report` 分类。存在可用 roadmap 时拒绝 `report`；仓库没有 roadmap 时选用 `report`。
- 已记录的失败在重启和会话交接后仍然保留；Atlas 尚未记录的失败则不会。被阻塞的工作保持未完成：Atlas 会保留并列出能追溯到子代理的未验证提交或文件，从不回滚它们；仍有缺口时不能进入交付。
- 从 Atlas Dispatch 或 `/atlas <plan>` 启动计划时，Atlas 会自己发出第一条执行消息。
- 子代理在创建资源时就明确临时根目录、进程/容器和运行时缓存的归属，显式设置缓存与环境路径；独立子代理使用各自的根目录。清理仅移除自己拥有的资源，不清空共享缓存，也不删除其他工作者的文件或进程。尚未完成的 PR 交付仍需要的资源会保留，并报告归属及后续用途。

## 不使用终端界面时

| 宿主 | `/atlas` 行为 |
| --- | --- |
| RPC（`--mode rpc`、rpc-ui） | Atlas Dispatch 变成一串选择对话框（选计划，然后选 Start、Resume、View details、Rename、Delete 或 Back）。小组件以文本行发送。 |
| ACP 编辑器 | 通过表单询问显示同样的对话框。没有小组件。 |
| SDK、`--no-ui`、print | 没有对话框，请使用子命令。删除需要 `--yes`。`/atlas resume` 只能从唯一执行过该计划的会话中使用；否则会列出可以打开的会话。 |

在 TUI 中，`/plan` 会进入原生计划模式，`propose` 会打开审批面板。Tern 用原生界面呈现同一套审批流程。普通 RPC 支持 Atlas 执行和扩展对话框，但 `/plan` 只在 TUI 中可用，普通 RPC 没有原生计划审批。ACP 客户端通过切换会话模式进入计划模式。客户端支持表单询问时，宿主会请用户选择批准或继续修改。客户端不支持时，ACP 会自动批准提案。

需要用户授权的选择对话框会标记 `approval: true`，即释放 Atlas、修改验收条件、重试、提前退出和删除等决定。在两种做法之间二选一的对话框仍是普通选择框，比如是否启用 Prometheus、评审轮数达到上限时的选择，以及 Atlas 在哪个会话启动。宿主会把标记传给 RPC 客户端，供界面展示。授权仍由用户选中的答案决定。

在 Tern 中，Atlas Dispatch 展示各计划的状态和已完成任务数。指针操作仅选中计划行，通过明确的 Inspect、Start 或 Resume 按钮确认选择。Enter 仍然启动高亮的计划。计划面板在宽屏显示列表与详情，窄屏点击列表行进入详情页，通过 Back 返回。Row 和 Timeline 使用分段控件切换，操作区位于阅读区域下方。实时小组件单独显示活动，随后展示用量。Atlas 工具卡片将状态徽章与长标题分开展示，通过折叠区查看裁定、证据和结构化 Git 补丁。展开执行记录卡片后可查看验收条件、证据、时限、重试状态和接下来可开始的任务，模型收到的回执保留在 Model text 中。释放请求被拒绝时会列出未完成任务以及未分诊的问题。

执行记录和启动回执的显示数据保存稳定的计划 ID。Open plan、Open row 和 Open evidence 会在当前会话解析共享计划包，打开只读计划视图并在适用时预选对应任务。启用宿主的扩展链接功能后，TUI 也支持 `atlas:<plan-id>[/<row-id>]` 只读链接。执行协议使用的已批准工件引用格式仍为 `atlas://<plan-id>/plan.md`。

运行 `bun run tern:shot omo-prometheus` 可以截图验证 Dispatch、计划面板和停靠区小组件。场景通过 `AtlasStore.create` 在隔离的 `.tern-fixture` 会话目录生成已批准计划，停靠区场景还会恢复一条等待重新调度的进行中任务，无需连接模型即可查看活动。

## 所有权

原生子代理工作运行期间，所在会话会一直持有计划，直到该工作报告最终结果；其他会话在此期间无法写入计划。子代理完成任务后被其他代理唤醒、且这一轮没有调用 `yield` 就结束时，宿主不会给出原生结果：宿主报告这一轮结束后，它就不再占用计划，但这一轮的输出永远不能作为证据。如果持有计划的会话可以证明已经结束，计划可以被恢复；所有权不明确或属于另一个宿主时，拒绝恢复。无法确认子代理是否已结束时（例如它的唤醒任务被取消），计划会一直被持有，直到原 OMP 进程退出。调研子代理从不持有所有权。当有活动会话持有计划或仍有原生工作未完成时，拒绝删除该计划。

## 会话集成

- 待办镜像：Atlas 根据校验过的执行记录，按行的顺序维护会话的待办阶段：`Atlas tasks`、存在时的 `Atlas discovered` 和 `Atlas fixes`、`Atlas final gates`，以及计划需要交付时的 `Atlas delivery`。宿主的待办列表没有阻塞状态，所以被阻塞的行在这里显示为待办。其他阶段保持不变；请不要手动编辑 Atlas 阶段。
- 启用 `todo` 时，进度守卫要求在行变化后先用非 `view` 的 `todo` 调用成功刷新，再派发任务、等待或释放。Atlas 已保存执行记录并同步待办镜像后，若后端否决刷新，Atlas 会解除刷新守卫，并保留宿主的错误提示。未记录的最终结果会阻止无关派发和等待；须先检查并记录 `done`、`fail` 或外部 `block`。已知原生失败必须先 `fail`，才能替换、阻塞、重新打开或创建来源修复；原生成功但验收失败也由编排策略要求 `fail`。原生观察仅在进程内，已记录的重试历史则在重启后保留。过期停止的代次不能完成工作，也不会在原生最终结束后卡住新授权窗口。
- 未绑定原生作业守卫：本会话里有 `task` 作业在运行，却不是当前进程派发的（例如重启后被 OMP 复活的子代理），它的结果永远不算证据。Atlas 会从这个子代理保存的启动记录里读出绑定，只暂停绑定里写的那些行：这些行的绑定派发（包括验证者）会被拒绝，其他行照常派发，`atlas_release` 也会被拒绝。启动记录缺失、读不出来或者带有互相冲突的绑定时，改为暂停全部绑定派发；记录之后变得可读，暂停范围会随之收窄。记录里没有本计划绑定的子代理不会造成任何暂停。`wait`、只读调研和 `atlas_ledger` 的 `start`/`verify` 不受这个守卫影响。暂停在该作业真正结束时解除，仅仅被标记为已取消不算。Atlas 不会取消这个子代理，结束后对应的行需要重新派发一个带绑定的子代理。在此之前会话继续持有计划，和有子代理在运行时一样。
- ask 守卫：`ask` 会让整个会话一直等到你回答，期间不会记录已完成的子代理，也不会派发任何行。只要还有进行中或可派发的行，Atlas 的 `ask` 就会被拒绝，并列出仍可推进的行。拒绝只是推迟提问，不会降低问题的级别：只要某种合理的回答会改变交付内容、验收方式、范围或不可逆的步骤，问题就要用 `block` 记录在对应的行上；只有每种回答都不影响计划的问题，才由 Atlas 写进回复并注明据以推进的假设。用 `await` 标记的行不算可推进，所以它的子代理不必为了阻塞这一行而被停掉，可以带着上下文继续运行。等所有未完成的行都已阻塞、在等待阻塞的行，或已用 `await` 标记时，`ask` 才可用；这时继续执行消息会列出阻塞行及其原因，以及被标记的行及其等待的步骤。执行记录不可用时，`ask` 不受限制。
- 会话标题：Atlas 请 OMP 的标题生成器生成一个以“Atlas”开头的标题，没有结果时命名为 `Atlas: <plan name>`。用 `/rename` 设置的名称永远不会被替换，`PI_NO_TITLE` 会关闭这一功能。
- 没有 UI 时，裸 `/atlas` 打印计划列表，或打印正在运行的计划及其各行；进入计划失败时，会话保持暂停，直到运行 `/atlas exit`，Atlas 永远不会退化为仅靠提示词的执行。输出以 `wows-omp-omo-prometheus.command-status` 消息送达。在 RPC 中，Atlas 激活时裸 `/atlas` 显示一个摘要，提供 Keep running、View details（只读 `editor` 对话框，显示计划文本）和 Exit；小组件文本行最多每秒发送两次。

## 状态快照

主会话会用共享的快照外层结构发布 `omo-prometheus.json`（见[仓库参考文档](../../REFERENCE.zh.md)）。既不在规划也不在执行 Atlas 时，`state` 为 `null`。否则为：

```json
{
  "kind": "omo-prometheus/state",
  "version": 1,
  "phase": "planning | awaiting-approval | executing",
  "planFilePath": "local://… (planning only)",
  "atlas": {
    "planId": "…", "name": "…", "paused": "reason, when execution is paused",
    "status": "In progress 1/6", "done": 1, "total": 6, "startedAt": 1760000000000, "runningChildren": 1,
    "rows": [{ "id": "T1", "title": "…", "status": "open | in_progress | done | blocked",
               "kind": "task | discovered | fix | gate | delivery", "agent": "task", "dependsOn": [], "attempt": "…",
               "startedAt": 0, "evidence": "…", "origin": "F1", "tier": "light | heavy",
               "verification": { "status": "pending | running | passed | failed" },
               "child": { "id": "…", "status": "running", "currentTool": "read" } }],
    "gates": [{ "id": "F1", "title": "…", "status": "done", "evidence": "…" }],
    "discoveries": [{ "id": "D1", "title": "…", "status": "open", "origin": "T2" }],
    "deferred": 1,
    "delivery": "direct | pr | ship"
  }
}
```

`awaiting-approval` 指从提出计划到作出批准选择之间的时段。`atlas` 只在执行时出现；暂停的计划可能只带 `planId` 和 `paused`。状态为 `done` 的关口表示已通过。`tier` 只出现在 T、D、X 行，`verification` 只出现在 HEAVY 行。切换会话和关闭时，正在执行的会话的文件保持原样。

## Herdr DAG 契约

启用 `herdrDag` 时，`omp-herdr-dag` 通过 `pi.events` 观察本会话绑定的 Atlas 计划。所有负载都是带 `v: 1` 的普通 JSON，不会改变 Atlas 计划包的格式。

| 事件 | 方向与负载 |
| --- | --- |
| `herdr-dag:hello` | 查看器发给生产者：`{v:1, sessionId, requestId}`。 |
| `atlas:hello` | 同步回复，保留 `requestId`；有绑定计划时附带其标识（`id`、`name`、`planFilePath`、`cwd`）；未绑定的会话启动或切换时也会主动发送。 |
| `atlas:snapshot` | 在每个带绑定计划的 hello 之后以及每次实时更新时发送：计划标识、执行记录状态和总数、带依赖与来源信息的各行、每行的子代理进度、最近 50 条时间线事件。 |
| `atlas:released` | 解除绑定，`reason` 为 `"exit"`、`"session-switch"` 或 `"shutdown"`，随后发送一个不带计划的 hello。 |

快照每行的 `kind` 由 id 推导：`task`（T）、`discovered`（D）、`fix`（X）、`gate`（F）或 `delivery`（P）。X 行的 `origin` 指否决的关口**或 P1**，D 行则指发现它的行。可带 `tier` 和 `verification: {status}`，不发布验证者摘要。HEAVY 行验证时 `attempt` 为验证尝试。P1 来源修复使用普通修复/依赖事件，不会误发 `gate_failed`；v1 快照和时间线格式保持不变。

启动顺序无关紧要。不支持的版本和未知会话会被忽略。某行完成后，最后已知的子代理进度仍然可见，开始新的尝试时清除。释放只表示计划不再显示在视图中。`herdrDag: false` 时不发送任何事件，包括 hello 回复。

## 路线图契约

安装了 `roadmap` 时，Prometheus 使用独立于 `herdrDag` 的 `pi.events` 契约。所有载荷都带 `v: 1`。请求携带 `sessionId` 和新生成的 `requestId`；只有在请求内同步到达、且会话和请求都匹配的回复才算数，格式不对的回复会被丢弃。没有回复说明路线图插件不存在或版本较旧。

1. 绑定。检查提案时和记录提案时，Prometheus 都会发送 `roadmap:binding-request {v, sessionId, requestId}`，接受带有 `repoRoot`、`toolSourcePath`、可选已绑定阶段 `{id, title, round, criteria?, revision?}` 以及可选布尔值 `usable` 的 `roadmap:binding` 回复。已绑定阶段处于活动状态；如果规划会话是在 Plan Mode 中开始它的（这时只会绑定），则仍处于计划状态。`criteria` 是该阶段当前完成标准的编号；`revision` 是路线图计算的规划依据哈希，Prometheus 不解析它。`usable` 表示路线图工具（包括 `roadmap_todo`）此刻能否在本仓库中工作：Git 工作树中有已初始化的路线图，并已连上 adr 插件。延后发现分诊时会重新询问并以它为准。`criteria`、`revision` 和 `usable` 都不发送的旧版本回复照常接受。
2. 覆盖声明。绑定阶段有 `criteria` 时，计划必须有且仅有一行计划级声明，例如 `Roadmap criteria: DC1, DC3`。这一行须顶格书写，并且位于 `## Tasks`、`## Final gates` 和代码块之外。列出的编号不得重复，且都须是当前完成标准。声明缺失、重复、为空、格式或位置有误，或包含其他编号时，Prometheus 会在原生审批前拒绝 `propose`，并列出当前编号。没有绑定阶段或绑定不提供 `criteria` 时，这一行可省略，写了也不会校验或保存。
3. 存储。提案标记（版本 4）和批准文件（版本 3）记录 `roadmapStage: {repoRoot, id, criteria?, revision?}`：只有针对带标准的绑定作出声明时才记录 `criteria`，绑定带有 `revision` 时就记录它。版本 3 的提案标记以及版本 1、2 的批准文件仍可加载和恢复。
4. 工具。只有当 `roadmap_*` 工具（包括 `roadmap_upgrade`）的扩展源路径与 `toolSourcePath` 一致时，Atlas 才会放行；拒绝信息会说明是缺少握手，还是工具来自其他来源。在此范围内，计划需要的所有路线图操作都允许。
5. 计划查询。对于自己的主会话，Prometheus 用 `atlas:plans {v, sessionId, requestId, plans}` 回复 `atlas:plans-request {v, sessionId, requestId, repoRoot, stage?}`，同步读取共享计划存储，不加锁也不写入。每个计划包含 `planId`、`name`、`repoRoot`、`stage`，已记录时还有声明的 `criteria` 和批准时的 `revision`，以及 `status`（`unfinished` 或 `complete`）、`done`、`total`、`gates`（经过验证的关口结论和摘要，完成前为空）、P1 完成后的 `delivery: {mode, summary}`、`deferred`（`id`、`title`，分诊后还有 `disposition` 和 `reference`）和计划包目录 `directory`。只列出批准中记录了该 `repoRoot`（给定 `stage` 时还要求是该阶段）的计划包；无法读取的计划包会被跳过并记录警告，没有会话目录的会话回复空列表。只在完成时才绑定阶段的计划不会列出。
6. 漂移。用 `/atlas <计划>` 进入计划（或切换到执行过它的会话来恢复）时，以及计划完成时，Prometheus 发送 `roadmap:stage-request {v, sessionId, requestId, repoRoot, stage}`，接受可选 `stage` 中带有 `id`、`title`、`round`、`status`、当前 `criteria` 和 `revision` 的 `roadmap:stage` 回复。该 revision 与批准时不同时，用户会看到一条提示，写明阶段及其当前完成标准；完成时的 `atlas_ledger` 结果也会重复这条提示，供最终报告使用。漂移从不暂停执行；没有记录 revision 的批准不会产生提示。
7. 启动。批准中记录了阶段的计划，每次派发绑定计划行的 `task` 之前，Atlas 都会发送同样的 `roadmap:stage-request`。如果 `stage.activation` 为 `{action: "start"}`（阶段仍为计划状态）或 `{action: "commit", files}`（阶段已是活动状态，但开始操作未提交；`files` 为非空的相对仓库根目录路径），派发会被拒绝，拒绝信息会写明需要执行的 `roadmap_stage` 开始操作或 `atlas_git commit`。在此期间不会拦下 `ask`，这样开始操作被拒绝时可以交给用户处理。`activation` 格式错误时整个回复无效；没有回复或回复中不带 `activation`，表示无需处理。
8. 完成。在首次使绑定阶段的计划完成的那次执行记录写入之后，Prometheus 发送 `atlas:completed {v:1, sessionId, planId, roadmapStage: {repoRoot, id}, gates, delivery?, at}`，附带经过验证的关口结论和摘要。只有所有行都完成，计划才算完成：`Delivery: pr` 或 `ship` 时，事件在 P1 行之后发送，并带上 `delivery: {mode, summary}`；`direct` 时事件在关口之后发送。批准时没有绑定阶段的计划，使用执行会话在那一刻绑定的阶段；`atlas:plans` 不会列出这种计划，所以路线图的关闭提醒把它的完成计为一个覆盖未声明的已完成计划。路线图会记录一条待关闭提醒，阶段仍由会话自己评估并关闭。

完成事件只在每个生产者实例内去重，所以重启后重新打开并再次完成计划，可能会再次发送。路线图在每个接收会话内按 `planId` 对待关闭条目去重。

## ADR 契约

安装了 `adr` 时，Atlas 通过 ADR 自己的 `pi.events` 握手放行 ADR 工具，与 `roadmap` 和 `herdrDag` 无关：

1. Atlas 直接调用 `adr_*` 工具时，Prometheus 发送 `adr:binding-request {v:1, sessionId, requestId}`。它只接受同步返回的 `adr:binding` 回复，要求版本为 `v: 1`、会话和请求均匹配，且 `toolSourcePath` 为绝对路径。已确认的回复缓存到会话关闭。没有收到回复时，下次调用会重新请求。
2. Prometheus 只使用 `toolSourcePath`。回复中的 `api` 对象供 `roadmap` 使用，Prometheus 从不读取或调用它。
3. 只有当 `adr_*` 工具的扩展源路径与 ADR 的 `toolSourcePath` 一致时，Atlas 才会放行；拒绝信息会说明是缺少握手（请检查 adr 插件是否已安装并启用），还是工具来自其他来源。每类工具只通过自己的握手验证：路线图绑定不会放行 `adr_*` 工具，ADR 绑定也不会放行 `roadmap_*` 工具。
