# AGENTS.md

High-signal notes for working in this repo.

Official omp mechanics — commands, catalog schema, loader behavior — live in the
bundled docs (`omp://marketplace.md`, `omp://skills/authoring-marketplaces.md`,
`omp://extension-loading.md`) and move with each release. Look them up there.
This file records only what those docs cannot: decisions specific to this repo,
and behavior verified by hand in it.

## What this repo actually is

An **omp marketplace**, not an application. It is a Git repository whose catalog
at [.omp-plugin/marketplace.json](file:///./.omp-plugin/marketplace.json) lists
plugins that users install with `omp plugin install <name>@wows-omp-plugins`.

It is deliberately **not** a monorepo: no workspaces, no shared runtime package.
Plugins are plain directories under [plugins/](file:///./plugins/). The catalog
and the directory layout are the only coupling between them.

```
.omp-plugin/marketplace.json   the catalog — source of truth for what ships
plugins/<name>/                one plugin, copied verbatim to the user's machine
tern/                          the Tern companion, OMP Workflows (Luau), installed on the Tern host
src/                           repo tooling and tests; never shipped to users
REFERENCE*.md                  plugin-state snapshot envelope shared by plugins
```

`tern/` holds the Tern companion, OMP Workflows: Luau packages that Tern installs on the host with `tern plugin install`, not through the OMP marketplace. `bun run check:luau` and the CI Luau job check them.

## Commands

| Want to                       | Run                    |
| ----------------------------- | ---------------------- |
| Install dev dependencies      | `bun install`          |
| Lint + format check           | `bun run check`        |
| Lint + format, writing fixes  | `bun run check:fix`    |
| Type check                    | `bun run check-types`  |
| Verify catalog matches `plugins/` | `bun run check-catalog` |
| Run tests                     | `bun run test`         |
| Capture a plugin in Tern      | `bun run tern:shot <plugin>` |
| Check the Tern Luau companion | `bun run check:luau` |

## CI and releases

- `.github/workflows/ci.yml` runs lint, the catalog check, type check, and tests
  on every push and PR. Types and tests run twice: against the omp version in
  `bun.lock` and against 19.8.1, the oldest host the plugins support. Each
  matrix job runs the full suite in one `bun run test` invocation. Raise that
  matrix entry only together with the documented floor. Types and tests
  are skipped for the release PR, for its `chore: release main` merge, and for
  changes that touch only `README*.md`, `REFERENCE*.md`, `CHANGELOG.md`,
  `CONTRIBUTING.md`, `AGENTS.md`, or the banners in `.github/banners/`, since
  no test reads those files. Lint still runs on them, because Biome checks the
  banner HTML and CSS. If a test starts reading one, narrow the filter in the
  `scope` job.
- The `Luau format and types` job in `ci.yml` runs `bun run check:luau` on `tern/`. It runs whenever a change touches `tern/`, `ci.yml` or the root `package.json`, regardless of the test rule above.
- The `Types and tests` job in `ci.yml` runs on boat (`runs-on: boat`, 4 vCPU,
  8 GB) when the workflow actor, triggering actor, and PR author (if any) are
  the repository owner. The boat CI GitHub App is installed on the owner's
  account (`boat ci connect`), and because the repository is public, boat runs
  its jobs only for the users listed by `boat ci public TheOrdinaryWow on
  --users TheOrdinaryWow`; `boat ci` shows refused jobs and why. Contributor
  runs, `Decide test scope`, `Lint and catalog`, and CI called by `release.yml`
  stay on GitHub-hosted runners.
- `.github/workflows/release.yml` runs release-please on `main`. Versions come
  from Conventional Commits scoped by path: a `feat`/`fix` touching
  `plugins/<name>/` bumps that plugin only. The release PR updates the plugin's
  `package.json`, `.omp-plugin/plugin.json`, its catalog entry, and its
  `CHANGELOG.md` together, so never bump versions by hand. Merging the PR tags
  `<name>@<version>` and publishes a GitHub Release.
- The release PR is pushed with `GITHUB_TOKEN`, which triggers no workflows, so `release.yml` calls `ci.yml` on the PR branch itself. That run does lint and the catalog check, plus the Luau job when the release branch changed `tern/`, `ci.yml` or the root `package.json` since the commit that triggered release-please. Before merging, check that run and the `main` CI run for the commit the release PR was cut from; the PR shows no status checks.
- Plugin JSON manifests and `.release-please-manifest.json` are formatted with
  expanded arrays (`biome.json` override) because release-please rewrites them
  that way.

## Host version floor

The plugins track the latest omp release and keep working on every release
from the floor (the oldest omp every plugin supports, currently 19.8.1) up to
it. That range is held by code that is correct on all of them, never by
workarounds. Decided by the maintainer:

- Keep the dev dependency in `bun.lock` on the latest release. When a new
  release lands, check it for breaking changes and adapt promptly; CI runs the
  locked version and the floor, so both ends stay covered.
- Prefer an adaptation that is correct on both the latest release and the
  floor without branching on the host: no version probes, feature detection
  of host APIs, fallback paths or shims.
- When the latest release offers a feature or interface a plugin can use that
  the floor lacks, or an adaptation cannot be correct on both without such
  compatibility code, raise the floor instead. That needs no prior approval;
  keeping old hosts working is never a reason to add a workaround.
- One floor covers every plugin. Raising it moves together: the CI matrix entry
  in `.github/workflows/ci.yml`, the requirement line in the root and every
  plugin README (English and Chinese), the version in this file, and the
  deletion of code, tests and docs that existed only for hosts below the new
  floor. Commit it as a `fix` touching each affected plugin so release-please
  records it in their changelogs, as 217da70 did.

## The constraint that governs everything

Marketplace installation **copies the plugin directory and symlinks it** into
`~/.omp/plugins/node_modules/` (or the project plugin root). It never runs
`bun install` for the plugin. Consequences, all load-bearing:

- A plugin **must not declare runtime `dependencies`**. Bare imports of
  third-party packages will fail on the user's machine. Only `@oh-my-pi/*` host
  packages resolve, and only because the loader rewrites them.
- A plugin **must not rely on the repo-level `@/*` tsconfig alias**. `tsconfig.json`
  stays here; the copied plugin never sees it.
- Cross-plugin shared code is a trap for the same reason. Duplicate it, or accept
  that a workspace symlink only exists on this machine.

Inside a plugin, alias imports go through its own `package.json` `imports` map,
which travels with the copy:

```json
"imports": { "#src/*": "./src/*" }
```

Node rejects keys that are exactly `#` or start with `#/`, so the alias needs a
name segment — `#src/*`, not `#/*`.

## Path aliases

- `@/*` → `./src/*` — repo tooling only (`src/check-catalog.ts` etc.)
- `#src/*` → `./src/*` — inside each plugin, declared per plugin

## Adding a plugin

1. Create `plugins/<name>/` (lowercase, digits, hyphens, dots; must start and
   end alphanumeric; max 64 chars).
2. Add `.omp-plugin/plugin.json` and `package.json`. Keep the versions in both
   equal to the catalog entry — `bun run check-catalog` fails on drift. Start at
   `0.1.0`.
3. Add content in the conventional directories: `skills/<name>/SKILL.md`,
   `commands/*.md`, `agents/*.md`, `hooks/pre|post/`, `tools/`, `.mcp.json`.
4. Declare a TypeScript extension entry in `package.json` under `omp.extensions`,
   named after the plugin: `./src/<name>.ts`, never `index.ts`. OMP names an
   extension module after its entry file (the parent directory for `index.*`)
   and disables modules by that name, so every `src/index.ts` showed as `src`
   in `/status` and disabling one disabled them all. `bun run check-catalog`
   enforces it. Content-only plugins omit `omp.extensions`.
5. Write `plugins/<name>/README.md` and `README.zh.md` as described in
   "Writing READMEs" below. Both ship with the plugin.
6. Add the entry to [.omp-plugin/marketplace.json](file:///./.omp-plugin/marketplace.json)
   with `"source": "./<name>"` — `metadata.pluginRoot` already prepends `./plugins`.
7. Add a row to the root README plugin table pointing at the new plugin README,
   and give the plugin a README banner as described in
   [.github/banners/README.md](file:///./.github/banners/README.md).
8. Register the plugin with release-please: a `packages` entry in
   `release-please-config.json` (copy an existing one; its extra-files keep
   `plugin.json` and the catalog entry in step) and its version in
   `.release-please-manifest.json`.
9. Run `bun run check-catalog && bun run check-types && bun run check`.

[plugins/judge-dispatch/](file:///./plugins/judge-dispatch/) illustrates a
dependency-free extension with manifest-backed settings;
[plugins/omo-prometheus/](file:///./plugins/omo-prometheus/) illustrates
runtime assets and agents.

## Writing READMEs

Every `README.md` and `README.zh.md` (root and plugins) is written for someone
who uses OMP and wants to know whether to install the plugin and how to use it.
That reader is not a plugin developer, does not know OMP's internals, and does
not read the source. Decided by the maintainer after earlier READMEs still read
like design notes:

- Say what the plugin does for the user in plain words first: the problem it
  solves and what changes in their session. Describe behavior through what they
  type and see: commands, dialogs, status lines, settings and results.
- Leave out mechanism: hook and event names (`tool_call`,
  `before_subagent_spawn`), host source files and functions, internal formats,
  ledger or schema versions, and why the host forces a design. Put what a
  maintainer or client author needs in `REFERENCE.md` (and `.zh.md`), linked
  from the README. Move such facts there unless REFERENCE already has them; do
  not delete them. Agent tools, plan grammars and internal agent names that
  users see in a session get a plain sentence or two, with the detail in
  REFERENCE.
- Keep what users type or read verbatim: commands, setting keys and values,
  status text. Explain an OMP concept the first time it appears, in a clause or
  with a link.
- Every plugin README uses one outline: banner, name, language switch, a
  one-line blockquote saying what the plugin is for, a short description (the
  problem it solves and what changes in the session), then `Install`,
  `Quick start`, `Usage` (subsections named after what the user wants to do),
  `Settings`, `Working with other plugins`, `Known limitations`,
  `More details` (the REFERENCE link) and `License`. Behavior in RPC, ACP, SDK
  and headless hosts lives in REFERENCE, not the README.
- `Settings` shows how to change a value (the `omp plugin config` command and
  the project override) and lists every setting with its default and what each
  value changes for the user. `Known limitations` lists only what the user
  cannot do or will notice.
- English is the source; the Chinese file has the same sections and facts but
  is written as natural Chinese, not translated word for word.

After changing any README, run the project skills before committing:
`humanizer` (`.agents/skills/humanizer`) over every changed English README and
`humanizer-zh` (`.agents/skills/humanizer-zh`) over every changed Chinese
README, in file mode. They edit prose only and must not add, drop or soften
facts; check the result against the source of truth before committing.

## Extension authoring gotcha

`registerTool` infers `Static<TParams>` as `unknown` for schemas built with the
injected `pi.zod` builder. Declare the schema separately and annotate `execute`:

```ts
const parameters = z.object({ text: z.string().describe("Text to count") });

pi.registerTool({
  // ...
  parameters,
  async execute(_id, params: typeof parameters.infer) { /* ... */ },
});
```

`pi.typebox.Type.Object(...)` infers without the annotation if you prefer it.

Any `tool_call`, `tool_result` or `tool_approval_*` handler turns off the host's
speculative batch `task` launch for the whole session (omp 18.4.3+). Register
them only when the plugin must block or rewrite a call;
a plugin that only observes results listens to `tool_execution_end` instead, as
omp-herdr-dag does. Guidance for the model after a tool runs goes through the
`tool_result` `additionalContext` return, not an extra `sendMessage`.

Since omp 19.1.0, discoverable tools, which include every extension tool that
declares no `loadMode` (`roadmap_*`, `adr_*`, `ulw_loop`, `toolkit_init_deep`),
become tool commands while `bash` is active and `tools.commands` is on: the
model runs them as bash command lines (`<tool> --help`, `<tool> <argv>`). They
are top-level tools when `bash` is inactive, and the host always keeps `todo`,
`ask`, `grep`, `web_search`, `yield` and pinned tools top-level. A mounted
command still reaches extensions as its own `tool_call`/`tool_result`, with
toolCallId `<bash id>:cmd:<n>`. The special commands `resolve`, `reject`,
`propose` and `report_issue` run raw inside bash and fire no inner events; read
their outcome from the bash result's `details.toolCommands` through the host
helpers in `tools/resolve` and `tools/tool-commands` (`proposeDispatchDetails`,
`resolveDispatchDetails`, `toolCommandDispatches`). The whole Prometheus
workflow, planning and Atlas execution, deactivates `bash`, so `propose` and the
roadmap and ADR tools are direct calls there, and restores it when the workflow
ends.

Since omp 18.4.12 the host tells subagents not to run builds or tests unless
their assignment explicitly says so. Prompts that dispatch children whose work
is accepted on their own evidence (Atlas rows, audit fixers, ultrawork lanes)
must name the checks in every assignment.

`judge-dispatch` changes a child's agent type only by rewriting `task` tool calls,
and its thinking level and model only at spawn. OMP's `before_subagent_spawn` hook
can replace a child's model patterns but not its agent type or role identity. Since
19.3.0 it identifies a `task` item by `parentToolCallId` and `itemIndex` (a flat
call is index `0`), which judge-dispatch uses to correlate routed items. Its
`spawnKey` is not a reliable child id: a synchronous unnamed spawn gets the
synthetic `<parentToolCallId>:<itemIndex>` before the host allocates the real id.
Retry records use the caller's task name, or for an unnamed task the child id
that progress, a result row or the background job reports; none is kept
otherwise.
`eval.agent()` and `workpool()` remain unrouted.
judge-dispatch has no per-task model pin. The per-task model route is OMP's native
`task.perCallModel` item field `model`, available since 18.14.2 and so present on every
supported OMP. The plugin leaves such an item's agent, model and thinking level exactly
as written. It never changes the user's global model roles or fallback settings.
Decided by the maintainer on 2026-11-12: the `agent@…` pin was removed because it
duplicated that field, let any enabled model through regardless of the operator's
approval (`task.perCallModelAllow`, which project settings cannot grant), and could not
restore its model on cold revival. Do not reintroduce a plugin-side pin.
An earlier "enhanced" mode used a hypothetical routing API that no OMP release
shipped and was removed. Build only on host surfaces exposed by released OMP.

The judge only classifies: agent lane and difficulty. Measured on a real setup,
its "which model" answers were diffuse and swapped curated primaries, so the
maintainer decided that people configure the mapping (`modelTiers`, and
`judgeEffort` stepping from the agent's own level); do not bring back judge model
selection. The plugin never writes task `effort`: the host ranks it above an
explicit `:level` and the agent's `thinkingLevel` (`task/executor.ts`) and maps
`lo`/`med`/`hi` onto the ends and middle of the model's range, which flattens
curated levels. A step instead becomes an explicit `:level` on the spawn's
resolving selector, clamped by the plugin to the host's task effort ceiling for
the resolved model (`task.maxEffort` lowered by `task.maxEffortByModel`,
`taskEffortCeiling`), because the host applies that ceiling only to `effort` and
per-call models. Steps move only between reasoning depths (`STANDARD_EFFORTS`):
never to or from the opt-in `persistent` mode. The retry and escalation memo reads child
outcomes from `tool_execution_end` and the parent's async job rows, never from a
`tool_result` hook.

It derives its legal agent set from the live `task` tool description and reads
its settings on every call from `ctx.cwd` (never `process.cwd()`), because plugin
settings are project-scoped and several sessions can share one process.

Its runtime floor, like every plugin's, is omp 19.8.1; CI also tests the locked
dev dependency, which may track a newer release, so it covers both ends. The SDK harness uses
`CreateAgentSessionOptions.cacheWarming`, introduced in 18.3.5, to prevent
background provider requests during isolated tests. Before relying on a new host
API, type-check a throwaway copy against the floor
(`bun add -d @oh-my-pi/pi-coding-agent@19.8.1`). If the floor lacks an API,
raise the floor (see "Host version floor") instead of adding a shim.

Judging goes through OMP's `judge` role (`resolveJudge`); the plugin keeps no
credentials or provider settings of its own. It judges only when the chain's
first usable candidate is native (a judgment API, calibrated confidence), never
calls a chat-model fallback. Automatic routing fails open: a missing native judge
keeps the requested agent and warns once per session.

## Task tiers in omo-prometheus

Planners marked about three quarters of all tasks HEAVY under the old rule
("touches authentication, security, migrations, …"), and every HEAVY task costs
an independent verifier plus its repair rounds. Decided by the maintainer:

- A tier follows the consequence of a defect the task's own acceptance misses,
  never the area the task touches. The written criteria live once in the
  planning skill; reviewers and Atlas restate them briefly.
- During planning the plugin asks OMP's native judge two questions per task
  (tier, kind of deliverable) and takes the smaller probability as the chance of
  HEAVY (`src/tier-judge.ts`). A confident answer is binding. A task the judge
  is undecided on defaults to LIGHT, and only the user raises it: the planner
  collects the rows it would raise into one `ask` and records the confirmed
  ones as `Tier basis: owner — …`. The first version left undecided rows to
  the planner; on a plan whose six production tasks were all undecided, the
  planner and a reviewer made all six HEAVY, while labelled undecided tasks are
  about three LIGHT to one HEAVY. Reviewers may note that a row deserves HEAVY
  but never block on a tier the planner did not decide. No judge runs during
  execution.
- The question texts and the formula were tuned against labelled tasks from
  real plans, with plans held out for the final check. A weighted
  per-consequence formula and a severity score both did worse. A second round
  tried ten more wordings, worked examples and a plan summary in the input:
  none made the judge decide more tasks, and two added confident wrong LIGHT
  answers. Do not reword a question or change the formula without measuring
  again on labelled tasks; the figures are in the plugin's REFERENCE.
- The judge questions and the written criteria stay product-neutral: no
  product names and no examples lifted from one plan. "Protection silently
  stops" counts only in a system whose own purpose is to enforce security.
- The judge's answer to one question shifts by up to 0.1 when other questions
  ride in the same call. Measure a candidate in the exact call the plugin
  sends, tier and kind together.
- Like judge-dispatch, it never calls a chat-model judge. Without a native
  judge the planner decides every tier and writes its reason.

## UI runs in three environments

Every user-facing surface a plugin adds (commands, dialogs, widgets, status
lines, notices) must work in all three places omp runs, and a change to one is
verified in each it can reach, naming any that were not:

- **Terminal TUI** (`ctx.mode === "tui"`): pi-tui node trees painted by the
  host's terminal painters, and host dialogs.
- **Non-TUI hosts.** In RPC/ACP `ctx.mode` is `"rpc"` and `hasUI` is true, but
  `ui.custom` returns undefined and widget factories are dropped; `select`,
  `confirm`, `input` and `editor` still work. With `hasUI` false there is no
  dialog at all: offer a command form (`/atlas exit`) and report through a
  display message (`commandNotice`), and refuse instead of assuming consent.
- **Tern**: the same node trees, drawn natively (next section).

Prefer host dialogs (`select`, `confirm`, `input`, `editor`, `askDialog`): the
host renders each of them natively in all three, so they need no per-mode code.
A `ctx.ui.custom` view draws in the TUI and in Tern, and it always needs a
host-dialog fallback when `ctx.mode !== "tui"`.

What goes into a host dialog matters. `confirm(title, message)` is
`select(`${title}\n${message}`, ["Yes", "No"])`: the TUI paints every message
line in the accent colour with no markdown, and Tern shows it as a plain
subtitle, so a long message becomes an unreadable wall. Keep the title to the
question plus a line or two of summary, put long text (plans, acceptance
criteria, failure history) behind a "review details" option that opens a
read-only `editor`, and use `select` options whose labels name the
consequence; option descriptions render muted with inline markdown.

## Building views with pi-tui

Since omp 19.2.0, `@oh-my-pi/pi-tui` is a reactive tree of Tern Surface Protocol nodes: one tree is painted as rows by the terminal and drawn natively by Tern. The old component library (`Component`, `render()`, `describe()`, `nativeOverlay`, `handleNativeEvent`, `chrome`, `native/*`) is gone, though the legacy result and message shims still accept older row objects. The host's guide is `omp://extensions.md` ("Rendering extension points", "Migrating from pi-tui"); the kinds and their props are `TspProps` in `@oh-my-pi/pi-wire` `src/tsp.ts`.

Tern's documentation is at <https://docs.stencil.so/tern/index.html>. Its source is at <https://github.com/stencil-hq/tern>: `docs/src` holds the element reference and `app/tern-surface` holds the renderer. Re-verified against Tern 1.0.1 and omp 19.8.6 by reading source; visual behavior still needs a `tern:shot` capture.

- JSX is a repo convention, not a loader requirement. Plugins build nodes with `h()`, `span()` and `kv()` from their own `src/tsp.ts`, byte-identical in every plugin (copy `plugins/roadmap/src/tsp.ts`). omp 19.6.0 rewrites bundled JSX pragmas before transpiling (checked in source, not load-tested here), so the helpers stay for consistency.
- Every runtime import of a host module must be in the host's bundled module map: the keys matching `"(@oh-my-pi/[^"]+)":[A-Za-z_$][\w$]*[,}]` in `node_modules/@oh-my-pi/pi-coding-agent/dist/cli.js` (compiled omp ships the same keys). Outside it, npm omp loads a second copy from disk and compiled omp fails. `import type` is exempt. General bundled helpers are fine, such as `renderBlock` in tests or `maskNonProse` from `modes/view-model/prompt/markdown-prose`, which snippets shares with the composer. What plugins avoid is coupling to host-owned UI: host views, widgets and private painters (`pi-coding-agent/ui/*`, the view components under `modes/view-model/*`) and host roles such as `omp.form.field`, which host style modules restyle. Plugins name their own roles, such as `omp.overlay.<plugin>.<view>`.
- A console is `ctx.ui.custom(factory, { overlay: true, fullscreen? })` returning one root node. Keys reach its `onKey` as `key.id` (`up`, `pageDown`, `shift+a`) through the focused host path. Clicks and taps reach `onSelect`, `onActivate` and `onAction`, and what a pointer does differs by kind and device, so each pointer handler must call the path it means: selection, or a committing or destructive action. When `nativeRendering()` is true at factory time the root is an `overlay` (`size: "lg"`, `modal`, `head`, role `omp.overlay.<plugin>.<view>`), which Tern draws as a glass sheet; otherwise it is the screen itself, which the host mounts without a frame. Without `overlay` the view replaces the composer, as the snippets console does.
- Owner decision: in native Tern, pointer activation of a picker row (a click on desktop, a tap on a phone) only selects the row and shows its detail. Committing needs the labeled primary button; Enter still commits from the keyboard.
- A `picker` root is the exception: Tern draws a picker as its own sheet and expects it directly under `layer`. Nested inside an `overlay` it is an unsupported shape (verified in source), so the bare `picker` is mounted without `overlay` in Tern, as the host's model picker is. The snippets console, `/atlas` and the `/switch-until` model picker do this. A `size: "screen"` picker takes a separate host path.
- Terminal painters do not scroll: a `list` `max` cuts the tail and `reveal` is ignored, so terminal views window their lists around the selection and page long bodies themselves. Tern scrolls a `list` with `max`, honors `reveal`, and follows a changed `selected` on its own. For key-driven scrolling, target a rendered descendant of the list or its native scroller slot; the list's outer node can resolve to a different ancestor. Use a nonce for repeated requests, and leave native wheel and touch scrolling on.
- A `size: "lg"` sheet is as tall as its content, so a desktop two-pane console whose views differ in length changes size and pushes its actions off-screen. The shared helper below caps the pane row at `54vh` and lets each pane scroll inside its own `list` or body, which keeps the actions in place. Phone sheets use detents and fill the sheet with flex, so do not copy the desktop cap there.
- `src/tern-layout.ts` is the narrow-console helper. Its copies in `adr`, `find-console`, `omo-prometheus` and `roadmap` are byte-identical and must stay so, because plugins cannot share code (see "The constraint that governs everything"). It gives every console one layout: a wide split, a narrow list then detail with a Back control, docked actions, and an `@container` query installed with `installNativeStylesheet`. Call `createTernLayout(prefix)` with the plugin's prefix. Program stylesheets are process-wide, so every class and container name carries that prefix.
- A list `item` is one line: label, then a dim inline `detail` that truncates in a 32ch sidebar. Put status in tone and icon, extra facts in the `title` tooltip, and file names before their directories. The detail is the first thing to disappear in a narrow pane, so text needed to act never goes only in a tooltip.
- Tool render hooks return nodes. The terminal draws no head for an extension tool's card, while Tern draws the base head (the generic label and arguments, or a registered presenter). The hooks draw their own head only while `nativeRendering()` is false, and in Tern keep just the facts that head lacks. The host calls the hooks inside a reactive computation, so a card redraws when Tern attaches. An extension tool that overrides a built-in by name and has hooks keeps the built-in's view in Tern when its hooks return `undefined` there, as omp-herdr-dag's `todo` does.
- `registerLinkScheme` links (such as `adr:` and `audit:`) work only in the plain terminal TUI. Native clicks need a button or a row action instead; the gap sits upstream in Tern.
- Tern's `actions.hold` fires only in the `main` region: the generic hold listener is installed there and stops walking once it reaches it. Panel pickers implement their own long press, so do not rely on hold in `dock` or `layer` content.
- Tests paint with `renderBlock` (`@oh-my-pi/pi-tui/term/render`), read the native tree with `describeTree` (`testing/corpus`) and drive keys with `createTestTerminal` (`testing/terminal`). They check terminal rows and the input tree, not what Tern draws.
- With `tern` and `omp` on PATH, `bun run tern:shot <plugin>` captures the working tree in an isolated desktop and a 390×844 touch session (both devices by default; `--device` selects one). Scenarios are scripts in `tern-scenarios/<plugin>/`; PNGs and layout JSON go to `.tern-shots/`. Without `--omp`, the first omp on PATH outside `node_modules/.bin` is used, because the package-local npm build cannot load plugins that import `@oh-my-pi/pi-natives` (adr, roadmap, find-console). Custom views mount asynchronously, so a `shot` taken right after input can show the old state: follow the input with `settle SELECTOR` on the expected new state, then `shot NAME`. A `# expect-layout PATH` comment after a `shot` requires a visible element whose layout path contains PATH. Use `# expect-layout 44x44 PATH` to also check its minimum visible width and height in CSS pixels. To submit a bare slash command whose autocomplete is open, use `type "/roadmap"`, `settle .sf-item.sel`, `key Escape`, and `key Enter`. Scenarios that need a model reply are out of scope. `--keep` retains the scratch files; `bun run tern:shot --help` lists fixtures.
- The plugin-state snapshot has an optional `tern.pane` field, set when `TERN_PANE` is non-empty, that ties a session to its Tern pane. Readers must accept snapshots without it (see `REFERENCE.md`).

On macOS `TMPDIR` is under the `/var` symlink, so Atlas refuses the temporary
session directories in `src/omo-prometheus-execution.test.ts`; run the suite
with `TMPDIR=$(realpath "$TMPDIR") bun run test`.

## Host prompt text is not a byte channel

The host renders batch `context` and the native plan-approval handoff through
`prompt.render` (`@oh-my-pi/pi-utils` `src/prompt.ts`). Since omp 19.4.0,
`prompt.render` applies Jinja layout and preserves interpolated text.
Standalone interpolated values lose whitespace-only edge lines.

The host trims batch `context` before interpolation into the
child's system prompt (`task/executor.ts`). It trims the edges of `task`
assignments and `steps` and converts CRLF to LF. It inserts the text after
template layout when a template wraps it (`task/structured-subagent.ts` and
`task/steps.ts`). Tool-call arguments that plugin hooks receive (`tool_call`
input) are raw.

So no prompt or code may require content to arrive byte-identical through
those channels, and no prompt may ask a model to compare inline text with a
file exactly; a model cannot do that reliably anyway. Pass the absolute path
and let the file be the authority, as F1 and the Momus/Oracle plan reviews do.
`inlinesApprovedPlan` in omo-prometheus compares the inlined `<plan>` block
for the approved path through its outer closing tag with the exact block the
installed host renders from the durable file using standalone interpolation.
Its tests render the installed host's template with tables, trailing spaces,
blank runs, fenced code, and a literal `</plan>` in the body, and reject a
change to the literal output in an indented code block.

## Persisted plugin state must survive upgrades

Users upgrade plugins while work is in flight, so any state a plugin writes to
disk (omo-prometheus's Atlas bundle: `ledger.json`, `checkpoint.json`,
`approval.json`, `evidence/`) must stay loadable by the next release without
fresh approval or manual repair:

- A format change bumps that file's `version` and ships an upgrade on load from
  every earlier version still in use, keeping verified progress. Refusing an old
  version is a breaking change and needs the user's explicit sign-off.
- The same change adds a test that writes the previous format to disk and
  resumes the plan through `AtlasStore` (see "a bundle written by the previous
  ledger version" in `src/omo-prometheus-atlas-store.test.ts`).
- Relaxing a validation rule must not make formerly valid data fail, and
  outputs written by older releases (for example, gate JSON with extra fields)
  must still verify.

## Testing a plugin locally

Two marketplaces, one per purpose:

|Name|Source|Scope|Use|
|---|---|---|---|
|`wows-omp-plugins`|`TheOrdinaryWow/wows-omp-plugins` (GitHub)|user|released versions, same as any installing user|
|`wows-omp-plugins-dev`|`.omp/dev-marketplace/` (local copy)|project|this working tree|

Never register the release marketplace from a local path: `omp plugin upgrade`
then reads the local catalog, which lags GitHub until you pull, and ships
unreleased edits as if they were released.

`bun run dev:plugins [name…]` copies `plugins/` and the catalog into
`.omp/dev-marketplace/`, registers or refreshes `wows-omp-plugins-dev`, and
force-reinstalls the plugins at project scope. Rerun it after every edit and
restart the session. `bun run dev:plugins --remove` uninstalls them and drops the
dev marketplace. Facts behind this design, verified on omp 18.3.5 (the host
code behind them is unchanged through 18.5.1):

- omp rejects plugin sources that resolve outside the marketplace root, so the
  dev marketplace must be a real copy; a symlink to `plugins/` fails to install.
- Two installs sharing a runtime package name cannot live in the same scope.
  Project scope avoids the clash, and an enabled project install shadows the
  user install, so sessions in this repo run the dev copy while every other
  directory keeps the released one.
- Installation caches another copy under `~/.omp/plugins/cache/plugins/`.
  Verify against that cached path, never the source tree. Failures that only
  appear once the plugin has left this repo — an invalid `imports` key, a stray
  runtime dependency — are invisible from here. That is how the `#/*` breakage
  above was found.
- That cached copy can disappear while the project link and lock entry
  remain; a forced reinstall then fails with "Runtime package name ...
  conflicts with installed package". `dev:plugins` removes such a dead link
  and its `.omp/plugins/omp-plugins.lock.json` entry before installing.
- `omp plugin link` is not a substitute: it registers an npm-style plugin at
  user scope, overriding the release install everywhere.

## Linter / formatter (Biome only)

[biome.json](file:///./biome.json): line width **140**, 2-space indent, LF,
double quotes, semicolons always, trailing commas everywhere except JSON.
Import organization is on, grouped bun/node → packages → alias → relative.

## Catalog details worth knowing

- omp reads `.omp-plugin/marketplace.json` first and falls back to
  `.claude-plugin/marketplace.json`. This repo publishes only the former —
  it does not target Claude Code.
- `metadata.pluginRoot` is `./plugins`, so catalog `source` values are relative
  to that (`"./judge-dispatch"`, not `"./plugins/judge-dispatch"`).
- `bun run check-catalog` catches the common drift cases (unlisted directory,
  version mismatch between catalog and manifests, bad `source`) before a user
  hits them.
