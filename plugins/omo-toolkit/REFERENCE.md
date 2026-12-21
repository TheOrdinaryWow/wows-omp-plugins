# Runtime reference

Details behind the agents, skills and optional runtime helpers in [README.md](README.md). User-facing behavior is documented there.

## Agents

Category agents start from the same worker prompt as OMP's bundled `task` agent, with OmO's category guidance added. Model roles are tried in order.

`librarian` declares only `read`, `glob`, `grep`, `find` and `web_search`, so OMP's native classifier treats it as read-only and judge-dispatch offers it only read-only destinations. It reads HTTPS documentation, raw GitHub files, and GitHub blob, tree and commit pages with `read`. Issues, pull requests and diffs come through `issue://<N>`, `pr://<N>` and `pr://<N>/diff`; cross-repository forms add `<owner>/<repo>/`. Documentation MCP servers that the host grants stay available. Native readers may use the host's configured authentication. The read-only tool list does not sandbox MCP servers or extension capabilities the host grants; those stay under host policy.

### Selection protocol

Before each turn, the plugin adds a selection protocol adapted from OmO's category selection protocol to the main agent's system prompt. It appears only when the `task` tool is active and its agent list includes an omo-toolkit agent, and it names only the omo-toolkit agents in that list. It tells the main agent which lane each listed agent covers, to pick `deep-low` when unsure, and to run independent goals as parallel `task` items. When a child's result starts with `ESCALATE: deep-high`, the main agent applies a decision the user already recorded; otherwise it re-dispatches the goal to `deep-high` under the same `name`, or asks the user if `deep-high` is not listed. When `deep-high` returns `ESCALATE: parent`, the main agent asks the user. Model-role and protocol registration do not depend on the runtime settings. A `modelTags` entry the user sets for `designer` or `writer` overrides the plugin's label.

## Skill helpers

Skills are read through `skill://<name>`. Some run helper scripts with `node`, `bun`, `python3` or `uv`, as each skill documents.

- `frontend` covers grounding for new screens, flows, redesigns and design-system work, pre-edit baselines, required-content checks, a dependency-free Bun draft guard, a rendered-page detector, component-catalog license and access gates, and an exception for small changes to existing surfaces. The draft guard reads source files and runs as `bun <frontend-skill-directory>/scripts/perfection/check-draft-guard.ts <files-or-dirs> [--json]`. Exit codes: 0 clean, 1 findings, 2 usage error or an unreadable explicit target. Run it before visual QA. It does not replace rendered inspection, which the detector below covers. The verify step requires a WCAG 2.2 AA PASS/FAIL/N/A table with browser evidence; the table is not a conformance claim.
- `visual-qa` captures each enumerated case at 390 and 1440 CSS pixels (plus 1920 for page layouts) in light and dark. For fixes to existing UI it freezes the case list and captures `before` first. Each item gets PASS, FAIL or N/A. Low-risk work gets two review rounds and product surfaces three; defects still open at the limit end as NEEDS HUMAN REVIEW. Before the reviewers, the detector runs on the rendered pages: blocking findings fail their items (E2, A9, C4, I3) or become a `[product][defect]` item of their own, non-blocking findings are evidence the reviewer classifies as defect or taste, and reported limits are evidence gaps, so zero findings is never a PASS. On attached browsers, DPR is the PNG width divided by the CSS width. Stress runs only in owned tabs; borrowed tabs are captured with `snapshotExpression()`. A3's measure is 65 to 75 characters for Latin script (at least 45 on a phone). A13, B8, E7, F8 and F9 are contextual craft defaults: a recorded deviation passes, and an unrecorded miss is classified by its effect. G1 allows a decorative ambience loop that starts in view, stops off-screen and on hidden tabs, and shows one static frame under reduced motion.
- Lighthouse (optional) needs Node, a local Chrome and a `lighthouse` package the target project can resolve. Without them the audit stops with an explicit message.
- `coding-agent-sessions` uses only Python's standard library. Run it with `python3 -B` from the skill directory OMP returns; the copied plugin tree is not modified. OMP recall starts with the native archive, and selected raw transcripts remain the evidence.
- `onboarding` covers installed features, configuration mapping, bounded history review, estimated prompt-cache discounts, user-selected native-memory writes and an eligible `init-deep` offer. It has no first-run hook and no automatic import. Accepting the tour does not authorize history inspection, settings migration, memory writes or guidance generation; each consequential step asks separately, and declining skips it without repeated offers. History review defaults to the current project, the last seven days, 20 candidate sessions and five full transcripts. The cache-discount helper reports an estimated discount, not an invoiced cost or a saving this plugin caused. Memory writes need an enabled, compatible native memory tool; without one nothing is saved.
- `give-me-tips` reads installed docs, live schemas, configuration and source. It adds no rotating startup tips.
- `data-scientist` picks resident, streaming or spill execution and includes an explicitly invoked quick-query helper. Its memory probe reads `MemAvailable` on Linux and `vm_stat` on macOS, and stops on other platforms rather than guessing. Its cache helpers write under `OMP_DATA_SCIENTIST_CACHE`, or under `~/.cache/omp-data-scientist` when that variable is unset. `programming` has optional policy checkers, a test-junk scanner and a mutation-proof helper, with no mandatory size gates and no automatic refactors. Its project and script generators are Bun launchers, run as `bun <skill-dir>/scripts/<language>/new-project.ts` and `bun <skill-dir>/scripts/python/new-script.ts`. They need the toolchain already installed (uv for Python projects, Cargo for Rust, Go for Go), install no dependencies, run no checks, write only to a new target and refuse existing destinations. A failed initialization can leave a partial target for inspection. The mutation helper takes repeatable JSON `--test` objects, `{label, argv, failure: {exitCode, pattern}}`, and requires clean baselines. Helpers run only when the model calls them. The extension does not import them, and nothing runs at install.
- `ultimate-browsing` routes blocked hosts, platform-native reading and dated archive provenance through `read` and the OMP browser. It ships no extraction engine, cookie export, decryption or injection tools.
- `visualize` writes one standalone offline HTML file with inline assets and local theme tokens, in light and dark palettes. Before delivery it runs the frontend draft guard and checks the page in a native browser at narrow and intended report widths, with four theme and width captures. Chart-role CSS is scoped to the chart, and a bounded route serves lightweight answers without the full product-design flow.

## Frontend rendered-page detector

The detector lives in `skills/frontend/scripts/detect/`. It has no dependencies and installs no browser engine.

- Rendering runs from an OMP JS `eval` cell. `createNativeBrowserRenderer(browser, { open, maxElements })` is passed to `detectPage` or `detectFiles`. Each pass opens one owned tab with a unique name, the pass viewport, `SCRIPT_ERROR_PROBE` as an init script and `wait_until: "load"`. It then waits for `SETTLE_EXPRESSION` (web fonts plus three animation frames, capped at one second), runs the optional content stress, and captures with `snapshotExpression()`. The tab always closes, and failures are wrapped in `RenderError`. Construction refuses `app.target` and any open key the renderer sets itself. Inline HTML goes to a scratch file that `close()` removes.
- The CLI never renders. `bun <frontend-skill-directory>/scripts/detect/cli.ts [--json] [--config <file>] <snapshot.json | source file or dir>...` lints saved snapshot JSON (one object or an array, validated by `isPageSnapshot`) and source text. Exit 0 means no blocking finding. Exit 1 means at least one blocking finding. Exit 2 means a usage error, an unreadable or invalid snapshot, an explicit URL or HTML target, nothing inspected, or a crash. HTML pages found inside a directory are listed as not rendered.
- Blocking policy (`policy.ts`): only page-engine findings from eight objective rules block, at error or warning severity: `broken-image`, `content-hidden-at-rest`, `low-contrast`, `script-error`, `skipped-heading`, `text-occlusion`, `text-overflow` and `viewport-reflow`. Taste, craft-default, `design-system-*` and source-text findings never block. Every finding carries `blocking`, and `hasBlockingFindings` replaces `hasFailures`. A project override that sets a rule to `advisory` or `off` unblocks it. A waiver (`data-detect-ignore`) and such an override need their reason in `DESIGN.md`.
- Coverage: each capture records its element count and cap, truncation, open shadow roots, iframe and frame count, stylesheets and unreadable stylesheets, and whether content stress ran. `detectPage` and `detectFiles` return `DetectReport { findings, surfaces, sourceFiles, notRendered }`. The text and JSON reports list every capture with its limits and the note "zero findings is not a complete visual or accessibility verification".
- Content stress (`CONTENT_STRESS_SCRIPT`, which sets `globalThis.__detectContentStress`) runs only in owned tabs. Borrowed tabs are captured with `snapshotExpression()` and get no stress pass.

## Review and evaluation skills

- `review-work` reports two separate results: QA (PASS, FAIL or INCONCLUSIVE) and the gate (pending, APPROVE, REJECT or INCONCLUSIVE). INCONCLUSIVE is never a pass. The gate uses one fresh native `task` child (`deep-high` when listed, otherwise `effort: "hi"`) as a read-only verifier that writes its report to a unique `local://reviews/<goal-slug>-gate-<attempt>.md`.
- A terminal reviewer that returns only an acknowledgement, reports a blocking prerequisite, or ends without a usable verdict makes its lane INCONCLUSIVE. One smaller replacement for the same inputs may then be started, and only after the original is terminal. A still-running reviewer is active, not silent, and a wait timeout does not cancel it. After a REJECT and repair, a new reviewer covers the delta, earlier blockers and current evidence.
- Freshness: each check records what it exercised. A change to relevant source (including its importers), dependencies, configuration, generated inputs or environment invalidates the matching claim. A new HEAD alone does not.
- Worktrees: pull requests and branches are reviewed in a locked review worktree (`git worktree lock <path> --reason "review:<pr-or-branch>"`). Teardown happens only after every user of the tree is terminal. A crashed, unknown or live review keeps its recovery tree.
- PR evidence: images are attached to a GitHub pull request only through the native authenticated browser's visible upload workflow, and only with separate write and upload authorization. A missing authorization, login or access is reported as a blocker. Local paths are labelled local-only and are never presented as PR-accessible evidence.
- `eval-integrity` audits whether evaluation evidence is independent and valid: ground truth, leakage, priming, observer effects and measurement independence. Its first line is exactly one verdict, `**Verdict: PASS**`, `**Verdict: FAIL**` or `**Verdict: INCONCLUSIVE**`. Missing provenance or ground truth yields INCONCLUSIVE. It does not implement review, process data, recompute results, certify a system or approve deployment.

## Without the terminal UI

Agents, skills and MCP servers work the same in every OMP mode. Comment feedback works without a UI: warnings go to the plugin log, and with a UI they also show as a notification. The init-deep advisor needs a terminal or RPC UI to offer anything; without one it stays silent, but `/init-deep-advisor` still replies with visible messages. The fallback hint does not depend on the UI.

## Settings and hooks

The four runtime settings come from OMP's merged global and project plugin settings for `wows-omp-plugin-omo-toolkit`, read with the session's `ctx.cwd`. Defaults: `commentChecker=false`, `commentCheckerPath=""`, `initDeepAdvisor=true`, `fallbackArchitect=false`.

An invalid boolean disables only that feature. An invalid `commentCheckerPath` value disables comment checking. If settings fail to load at startup, the defaults apply with `initDeepAdvisor` disabled. Model-role registration is never affected.

The comment-checker `tool_result` handler is registered at session start or switch only when enabled. The host has no unregister API, so turning the setting off needs a reload or restart to restore streamed task launch. `turn_start` clears the reported-file set. That set deduplicates feedback; it does not deduplicate analyzer runs, so a clean file can be checked again later in the same turn. State is keyed by the real session id, and mutations are analyzed in result order within that session. Only `content` and the fixed `additionalContext` are patched. Original details and error status stay unchanged.

`edit` consumes `details.path` or `move`, `op`, `oldText`, `newText`, `snapshotsPruned`, and `perFileResults`. Failed per-file entries are skipped. Successful entries without snapshots use the file-wide check. A real `write` requires `details.resolvedPath` and reads the final on-disk text. Mounted mutation tools are checked on their own `tool_result` events. Applied proposals use `resolve`'s `sourceToolName` and `sourceResultDetails` from a direct result or each successful `resolve` dispatch in `bash`'s `details.toolCommands`. Previews, discarded proposals, and ordinary protocol writes are skipped. Changed files are identified from structured tool results only.
When `bash` moves to a background job, the checker reads newly completed `resolve` dispatches when the job settles and sends any findings to the originating session as an aside. Its renderer uses the resolved target metadata to provide file links for paths that still resolve to regular files. Historical messages without that metadata use their original text.

## External analyzer protocol

The package ships no native executable, platform resolver, npm package, or third-party runtime dependency. Any executable compatible with `code-yeongyu/go-claude-code-comment-checker` 0.8.x works.

- With `commentCheckerPath` empty, the checker is the MIT-licensed npm package `@code-yeongyu/comment-checker@0.8.2`, run through Bun's package runner as `bun x @code-yeongyu/comment-checker@0.8.2 check`. `bun` is looked up on `PATH`. Bun fetches the package (about 52 MB with its platform binary) into its own cache, and the exact version pin means later runs do not contact the registry.
- When checking is enabled, session start or switch runs `bun x @code-yeongyu/comment-checker@0.8.2 --help` once per process in the background, so the first download is never part of a check and its installer output never mixes with findings. A check that finds the download still running waits for it only as long as the result budget leaves room for a full check; otherwise that file is skipped, a single notice says files edited during the download are not checked, and checking stays enabled. A failed or five-minute-overdue download (no network, no Bun, registry error) takes the one-warning, session-inert path below.
- A non-empty `commentCheckerPath` replaces that default. A bare command is resolved through the normal process `PATH`. A value containing a path separator is resolved against the session cwd.
- Invocation is a direct argv spawn: `<command> check`. No shell is involved.
- Stdin is one JSON object with `session_id`, `transcript_path`, `cwd`, `hook_event_name: "PostToolUse"`, `tool_name`, and `tool_input`.
- Exact edit snapshots use `tool_name: "edit"` with `file_path`, `old_string`, and `new_string`.
- File writes, and explicitly labelled snapshot-unavailable fallback, use `tool_name: "write"` with `file_path` and the final `content`. A file-wide fallback does not show that a reported comment came from the last edit.

Exit codes:

| Result | Meaning |
| --- | --- |
| Exit 0 | Clean |
| Exit 2 with delivered input and non-empty stderr | Findings. Stderr is kept up to 16,384 UTF-16 code units, with a truncation label |
| Any other exit, spawn error, incomplete stdin delivery (including EPIPE), or timeout | Not checked. Never reported as clean |

Stdout is ignored. Each checker process has a 20-second deadline. On timeout it gets SIGTERM, then SIGKILL after a one-second grace period if needed. Each `tool_result` has a 29-second total budget measured before entering the session queue, leaving a return margin below the host's 30-second extension-handler cap. Queue wait and file preparation count against that same budget. A checker starts only when at least its full 20-second deadline plus one-second kill grace remains; otherwise that file is explicitly reported as not checked through the existing one-warning failure path, and checking becomes inert for the session. Multi-file results share this budget rather than granting each file a fresh one. The result handler also stops waiting at its total deadline, so a queued or preparing check cannot consume the host's whole window. The stdin error listener stays attached for the stream's lifetime, so late pipe errors cannot reach the host as uncaught exceptions. Neither process failure nor budget exhaustion changes the underlying edit or write result.

Only fixed, plugin-authored review instructions enter `additionalContext`. Checker stderr, comments, and file paths remain ordinary untrusted tool output.

## Advisor eligibility and metrics

Automatic evaluation runs after a managed startup timer, and only for enabled `ctx.agent.kind === "main"` sessions with `hasUI` set and `mode` equal to `tui` or `rpc`. It does not propose anything on session switch. Switching or shutdown cancels pending dialogs and invalidates late answers.

Non-Git workspaces and repositories without a committed HEAD cannot get Git advice or durable snapshots. Every Git subprocess uses direct argv, a 5-second deadline, hidden Windows consoles, and bounded output. Filesystem scans are asynchronous.

Coverage (no durable snapshot yet):

- Candidate directories are at depths 1 to 3. A candidate needs at least 8 direct source files or 500 direct lines of code. The root itself is not a candidate.
- A candidate is covered by its own `AGENTS.md` or by any ancestor guide up to the worktree root, so a root guide covers every candidate.
- Symlinked files and directories are skipped, as are these directory names: `node_modules`, `.git`, `dist`, `build`, `vendor`, `.next`, `__pycache__`, `.venv`, `target`, `coverage`, `third_party`.
- No candidates means no offer. Otherwise the missing-coverage ratio must be at least 0.5.
- Source extensions: `.ts`, `.tsx`, `.js`, `.jsx`, `.py`, `.go`, `.rs`, `.java`, `.kt`, `.swift`, `.rb`, `.php`, `.c`, `.cpp`, `.cs`, `.scala`, `.lua`, `.ex`, `.exs`, `.zig`, `.dart`.
- Tracked-file inventory and source reads are reused within one evaluation. Snapshot `fileCount` counts current tracked paths. `loc` counts newlines in current regular tracked source files. Coverage's direct line count splits lines, so a final empty line counts.

Drift (valid baseline). Refresh triggers in this precedence order:

1. `commits >= 30 AND touchedRatio >= 0.15`
2. `churnLocRatio >= 0.25`
3. `ageDays >= 90`

An invalid or unresolvable snapshot commit is stale. Commit distance is `rev-list snapshot..HEAD`. Touched files and added-plus-deleted lines come from the net `snapshot` to `HEAD` diff with rename detection, not from summing per-commit churn. Binary numstat entries add no lines. Rename metadata is not counted. `AGENTS.md` at any depth and the historical `.omo/init-deep.json` are excluded from the diff numerators. Denominators are `max(current tracked file count, 1)` and `max(current tracked source LOC, 1)`, not the recorded snapshot counts.

Suppression order: global Never, project Never, seven-day cooldown, then the same last-proposed HEAD. The proposed HEAD and time are recorded before the 60-second selector opens. `Run now` queues a follow-up that reads `skill://init-deep`, and records a version-1 advisory custom entry with repository identity, trigger, measurements, and a suggested (not chosen) mode. Skip, cancel, or timeout sets the cooldown. Never stays until reset. A UI answer never writes a baseline.

## Advisor state

All paths derive from the real filesystem and Git identity. Callers cannot supply a path.

```text
<real git-common-dir>/wows-omp-plugins/omo-toolkit/init-deep/advisor.json
<real git-common-dir>/wows-omp-plugins/omo-toolkit/init-deep/worktrees/<sha256(real worktree root)>/snapshot.json
<getAgentDir()>/omo-toolkit/init-deep-advisor.json
```

The project file is shared across linked worktrees. Snapshots are per worktree. Writes use a sibling temporary file and atomic rename, with file mode 0600. Owned state directories use mode 0700.

Project advisor state (`advisor.json`):

```json
{"version":1,"declined":false,"cooldownUntil":0,"lastProposedHead":null,"lastProposedAt":0}
```

Worktree snapshot (`snapshot.json`):

```json
{"version":1,"commitSha":"<full Git SHA>","fileCount":0,"loc":0,"timestamp":0,"mode":"local"}
```

Global decline (`init-deep-advisor.json`):

```json
{"version":1,"declined":false,"declinedAt":null}
```

Times are non-negative finite epoch milliseconds. Counts are non-negative finite numbers. `mode` is `local` or `committed`.

A missing file means no decline and no baseline. An invalid or unsupported project or global file is reported and preserved, not reset into new offers. An invalid snapshot is the explicit `snapshot-invalid` eligibility case. A snapshot from a future version is refused and preserved.

These are the first shipped durable formats, so there is no older format to upgrade. An unversioned `local://init-deep/snapshot.json` written by the skill is left unchanged, and it is not silently treated as version 1 or migrated. Any future schema bump must ship a load-time upgrade and a resume test from the previous format.

## `toolkit_init_deep` tool

The tool requires write approval because `record` changes repository metadata.

- Parameters: `action` is `"status"` or `"record"`. `mode` is `"local"` or `"committed"` and is required for `record`. Optional `guidance` contains the created and updated repository-relative `AGENTS.md` paths reported by the skill. It is presentation metadata, separate from the durable baseline.
- Neither action accepts a caller-provided repository, destination, SHA, count, or timestamp.
- `status` returns the current repository's project, global, and snapshot state.
- `record` runs only after `init-deep` has an independent verification PASS and settled delivery, either a settled guidance commit or a reviewed-PR handoff. It captures the current HEAD, tracked inventory, source LOC, and time, then writes the version-1 worktree snapshot.
- On success it returns `{commitSha, fileCount, loc, timestamp, mode}` in JSON content and `details`. The skill copies those five fields into `local://init-deep/snapshot.json`. When supplied, `details.guidance` records the deduplicated authored paths.
- On failure it returns `isError: true` with an explanation and keeps the prior snapshot.
- Recording is not verification evidence. The skill owns that requirement. Reports and digests stay session-local under `local://init-deep/`.
- Record cards show authored-guide count (when reported) and delivery mode first, followed by baseline facts and the grouped created and updated paths. Status cards show advisor suppression, cooldown and snapshot guidance. Errors preserve the full reason. Expanded successful cards add the formatted JSON or model text under `Model text`, folded in Tern and open in the terminal. The status command uses a structured interactive view and labeled text on RPC/ACP and no-UI hosts.

## Fallback continuity

`message_end` arms the hint only for an assistant result with `stopReason: "error"` and `stopDetails.type` of `refusal` or `sensitive`. A new refusal replaces an earlier pending one. A later non-refusal assistant result, new interactive or RPC input, session switch, or shutdown clears it.

The fallback-applied event must match the refusing provider and model, the current primary target model, and an `architect` entry in the live active task roster. Model matching checks the literal selector first, then uses the host helper to recognize thinking suffixes, including `:auto`, `:max`, and `:persistent`. `reason` is optional display context, not a classifier or a trusted instruction source.

The `context` hook consumes the hint once, on the matching target request. It adds one plugin-authored developer message (`attribution: "agent"`) to that request's message copy only. Fallback-success events never re-arm it. There is no permanent fallback mode, no per-input reminder, no automatic `architect` dispatch, no model-role change, and no safety-boundary override.
