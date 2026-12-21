# audit-goal reference

English | [简体中文](REFERENCE.zh.md)

## How the loop runs

- Exit precise mode with `/precise` before starting `/audit`. If precise mode is active, `/audit` refuses without creating a goal or ledger.
- The plugin injects the audit protocol as a hidden message at start. During an active audit, it injects the protocol and current round ledger again after compaction or a context clear (`/clear` or RPC `clear_context`).
- It enables the `goal` and `audit_round` tools for the loop and disables the ones it enabled once the goal completes or is dropped. It checks again before every turn, so a host that restores an older tool list (RPC goal handling does when a goal ends) cannot bring them back after the audit.
- The model cannot complete the goal through `goal({op:"complete"})`, including through a nested device call, until `audit_round` has recorded a valid conclusion.
- `audit-auditor` and `audit-fixer` are dispatched with blocking calls, so the main agent waits for each batch. The plugin refuses them outside a running `/audit`, from subagents, and through `eval` `agent()`.
- The plugin rejects any `task` call that would exceed the effective lane limit. Audit jobs that OMP restores after a restart still occupy their lanes until they finish.
- If the latest ledger entry is malformed, the model can neither complete the goal nor dispatch the reserved agents. The plugin does not fall back to an older snapshot.
- Results always carry `artifactAccepted: false`.
- A headless session that hits a finite round limit records a noninteractive stop instead of asking.
- While the goal is paused, the audit keeps its ledger but counts as not running: the plugin removes the loop tools it added, and refuses `audit_round` and the reserved agents with a "goal is paused" reason until the goal resumes.
- Settings are read when `/audit` starts and stored with the audit, so a running audit keeps its intensity and limits.

Round cards summarize the verdict and severity counts. In Tern, findings and their evidence unfold within the card. The read-only round view reads the session branch’s persisted ledger and shows the recorded findings, later resolutions, and foldable round JSON. In the terminal, `audit:round/<goal-id>/<round>` and `audit:round/<goal-id>/<round>/finding/<number>` open the same records when extension links are enabled. Round and finding numbers start at 1.

## Without the terminal UI

`/audit <target>` starts the same audit in RPC, ACP editors, the SDK and headless runs. What differs is who starts each next turn:

- The TUI continues the loop unattended by default.
- RPC continues it only when OMP's `goal.continuationModes` setting includes `"rpc"`, for example `["interactive", "rpc"]`. The default is `["interactive"]`, which leaves RPC to the client.
- In ACP, the SDK and print mode, the client drives every turn.

Other differences:

- RPC shows the round status line; ACP ignores it.
- At a round limit, RPC and ACP clients get the add/remove/stop choice as a select dialog. Without a UI, the audit records a noninteractive stop.
- `/audit-findings [round] [finding number]` shows a text report in clients with an editor dialog and sends it as a displayed session message without a UI.
- Without a UI, usage errors and refusals appear as visible session messages.

## State snapshot

The plugin publishes `audit-goal.json` in the shared snapshot envelope (see the [repository reference](../../REFERENCE.md)) whenever it saves the ledger. Sessions that never ran `/audit` get no file. When a branch switch leaves the session without an audit ledger, the file is rewritten with `state: null`.

| Field | Meaning |
| --- | --- |
| `kind`, `version` | `"audit-goal/audit"`, `1` |
| `status` | `running`, `awaiting-limit-decision` (finite limit reached, user choice pending), `converged`, `saturated`, `stopped`, or `invalid` (latest ledger entry is malformed or could not be saved; no other fields) |
| `ended` | `true` once the audit goal completed, was dropped, or was replaced |
| `target`, `intensity`, `maxRounds`, `laneLimit`, `baseline` | Audit setup. `maxRounds` and `laneLimit` are `null` when unlimited; `baseline` is `null` outside git |
| `rounds[]` | `index`, `counts` (`critical`, `major`, `minor`, `picky`), `rejected`, `loopInduced`, and `verdict` (`continue`, `threshold-ready`, `cap-reached`, evaluated against the current round limit) |
| `totals` | Sums of the round counts, plus `rejected` and `loopInduced` |
| `openFindings` | `counts` by severity and `items[]` (`id`, `severity`, `summary`, `origin`) for findings still open |
| `conclusion` | `null`, or `kind` (`threshold-convergence`, `capability-saturation`, `stop`), `reason`, and cited `evidence[]` |
| `stopReason` | The conclusion reason when the audit stopped, otherwise `null` |
| `artifactAccepted` | Always `false` |
