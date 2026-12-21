# Changelog

## Unreleased

### Features

- Plans name a `Tier: LIGHT | HEAVY` per task and an optional plan-level `Delivery: direct | pr | ship` line. LIGHT rows finish on their own child's evidence; a HEAVY row finishes only after a distinct fresh verifier child returns a structured `PASS` through the new `atlas_ledger verify` action, and a `FAIL` reopens it with the verifier's summary for the next attempt.
- `atlas_ledger discover` records in-scope defects found mid-execution as `D` rows that every gate waits for (refused once a gate has started), and out-of-scope findings as deferred entries for the final report.
- `Delivery: pr` and `ship` add a `P1` row after every gate and fix row; a child pushes and opens the pull request (and for `ship` waits for CI and merges). `atlas:completed` follows P1 and carries an optional `delivery` summary.
- Atlas may spawn read-only research children without a ledger row; read-only capability comes from each agent's live definition, and their output never counts as evidence.
- Under host `task.isolation.enabled`, every T, D, X and P1 dispatch must pass `isolated: true`. A host `task.isolation.merge: patch` would leave each child's work uncommitted and drop its commits, so Atlas switches it to `branch` as a runtime override while it executes and restores it on exit; the saved setting is never written.
- Since omp 18.10.2 the `task` tool drops `outputSchema` and `schemaMode` unless `task.structured` is on (default off), which left every gate and HEAVY verifier undispatchable. Atlas now turns `task.structured` on as a runtime override while it executes and restores it on exit; the saved setting is never written.
- Atlas gains `atlas_git`, its only git surface: `status`, `diff`, `log` and `show`, plus `commit` of explicitly named files with a message Atlas writes. Atlas uses it to commit files a roadmap step changed and finished work a child left uncommitted. Commits refuse directories, pathspec magic and any call while a bound child is still running; the tool is active only during Atlas execution and refuses every caller but the executing Atlas main session.
- Workspaces that are not Git repositories are supported end to end: planning, review and execution are told the workspace has no Git, plans use `Commit: none` and `Delivery: direct`, children are told never to commit or run `git init`, `atlas_git` refuses with an explanation, and host isolation is no longer demanded there, since the host cannot isolate outside Git and every implementation dispatch used to be refused.
- The Atlas prompt follows upstream ulw-execute: structured done-claims judged against a checklist (existing tests first, reproduction before a fix, no tests-only or `--dry-run` evidence, tier-scaled adversarial classes, cleanup receipts), a blast-radius rule for discovered work, a stop after three materially different failed attempts, and read-only gates with an F2 severity scale, artifact-backed F3 passes, and an F4 that approves unless a success criterion or ideal-state row is cited as failed. Gate reruns get the prior rejection and the diff since; two failed reruns of one gate ask the user.
- Ledger version 5 and checkpoint version 2 upgrade earlier bundles on load: rows become LIGHT, discoveries and deferred findings start empty, and delivery is derived from the approved plan, so in-flight plans resume without fresh approval. Herdr DAG rows gain `discovered` and `delivery` kinds with `tier` and `verification`, the todo mirror adds `Atlas discovered` and `Atlas delivery` phases, and the state sidecar adds tier, verification, discoveries, the deferred count, and the delivery mode.
- Atlas progress guard: every changed-row `atlas_ledger` result opens with the `todo` call that redraws the host HUD and shows a compact ledger (`status` keeps the full table). While `todo` is active, `task`, `wait` and `atlas_release` are refused until that call is made, and a row whose child already has a final result must be recorded (`done`, `block`, `reopen`) or given a replacement child before Atlas dispatches other work or waits.

### Fixed

- Bind execution to the exact approved plan, retain acceptance criteria, reject dependency cycles, and pause on unavailable or invalid ledgers instead of falling back to unguarded execution.
- Authenticate completion with native owned-child results and persistent receipts; require distinct fresh structured gate verifiers, with F1–F4 running together and a rejecting gate rerunning alone after its fix rows.
- Reopen and block affect only the named row, serialize ledger updates with atomic file replacement, and reopen historical completions lacking proof on resume.
- Require final native task success after isolation postprocessing; reject early completion events and invalidate older receipts without final-result proof.
- Accept a gate or verifier `outputSchema` sent as JSON text, the only form models on strict tool-schema providers such as OpenAI Responses can send; every such dispatch used to be refused.

## [0.34.0](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-prometheus@0.33.6...omo-prometheus@0.34.0) (2026-12-21)


### Features

* **omo-prometheus:** adapt Atlas views and add inspection links ([d859281](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/d859281bbcae2cb145a3b800bc74550b922ab9b0))
* **omo-prometheus:** exercise Atlas navigation and live dock fixtures ([e49047c](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/e49047cd082ba59c0bdcf3848584fa93a135fd63))
* publish the Tern pane in plugin state snapshots ([0ef7d71](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/0ef7d71a7f327f39a60ec43b5540e161125bb18f))
* show structured JSON and prioritize key model table columns ([9167115](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/9167115f8660a7d21719f09a63e8fade9bbf4afa))


### Bug Fixes

* dock compact Tern actions and align shared layouts ([92f2e6a](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/92f2e6a260fcaacab75a99a17971e61f93481b30))
* **omo-prometheus:** show the selected Atlas plan and its ID ([00c473c](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/00c473ccf69b35512e5c28e16619141ed0dd664c))
* raise supported OMP floor to 19.8.1 ([eb1ab79](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/eb1ab79b579c0305422fe551dbf302cfe925c785))
* size and align Tern console touch controls ([c84f9b7](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/c84f9b7baee16b662db85c8fcc81e2341c455200))

## [0.33.6](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-prometheus@0.33.5...omo-prometheus@0.33.6) (2026-12-13)


### Bug Fixes

* **omo-prometheus:** refuse Prometheus and Atlas when a conflicting session mode is on ([ebbed46](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/ebbed4611bb0a4e9b30c2e6685715a0e97b0252c))
* raise supported OMP floor to 19.6.0 ([a881be5](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/a881be56fa7b53fc59c0dbbb732aa07b61a12c77))

## [0.33.5](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-prometheus@0.33.4...omo-prometheus@0.33.5) (2026-12-11)


### Bug Fixes

* raise supported OMP floor to 19.5.0 ([2c34db3](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/2c34db3f98e7c7c8ab54bfa69f0d63939b860d9e))

## [0.33.4](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-prometheus@0.33.3...omo-prometheus@0.33.4) (2026-11-30)


### Bug Fixes

* **omo-prometheus:** accept approved-plan handoffs that inline the plan unformatted ([ef4ca06](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/ef4ca060e5e5d5becc34084c0434d2d57a676113))
* **omo-prometheus:** compare the approved-plan handoff with the plan block the host renders ([bbb20a0](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/bbb20a04d005dec8b6cee03a380299da49796c1c))
* **omo-prometheus:** let Atlas workers delegate only when task is in their tools ([61a611f](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/61a611f2455a9d81d7798045698c873e7587c5da))

## [0.33.3](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-prometheus@0.33.2...omo-prometheus@0.33.3) (2026-11-29)


### Bug Fixes

* **omo-prometheus:** apply isolated changes during execution and charge launch failures to the retry budget ([4e8ed7c](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/4e8ed7c8ec414ebb321d77b20fab3888ade53fac))
* **omo-prometheus:** fail rows whose isolated changes were not merged, skip retries for preflight rejections and survive todo vetoes ([b7c8e25](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/b7c8e2522b37861de6c0cdfccc73b18fc8bc478f))
* **omo-prometheus:** keep isolation pinned across dispatches and treat model policy rejections as dispatch errors ([8607bfa](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/8607bfa4c3ce111ddb7734b835947673835911bd))
* raise supported OMP floor to 19.3.0 ([0e64e0e](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/0e64e0e4cd2bcb1ba1ba253840468a62d222210b))

## [0.33.2](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-prometheus@0.33.1...omo-prometheus@0.33.2) (2026-11-25)


### Bug Fixes

* name each plugin's extension entry after the plugin ([08fe83e](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/08fe83e776a6049b081edbaf7b1818d560f64044))

## [0.33.1](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-prometheus@0.33.0...omo-prometheus@0.33.1) (2026-11-25)


### Bug Fixes

* **omo-prometheus:** keep Atlas waiting on blank ask submissions ([df718ed](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/df718ed656d3c9a4e0eca5c7ddfcca88c3375971))
* port every plugin to OMP 19.2.0 and raise the supported floor ([f0eabb0](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/f0eabb04badfdb0560903dea45b534ca2e97e75d))

## [0.33.0](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-prometheus@0.32.5...omo-prometheus@0.33.0) (2026-11-24)


### Features

* **omo-prometheus:** end Atlas repair loops that keep surfacing new defects ([dd21ca7](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/dd21ca7609c8ee6ba4c5af77418a00106ee5e789))

## [0.32.5](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-prometheus@0.32.4...omo-prometheus@0.32.5) (2026-11-23)


### Bug Fixes

* raise supported OMP floor to 19.1.1 ([00f6880](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/00f68806460f1b3a9b29d63a11fe0d113e331f62))

## [0.32.4](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-prometheus@0.32.3...omo-prometheus@0.32.4) (2026-11-22)


### Bug Fixes

* **omo-prometheus:** keep a proposal receipt through reopened reviews and refuse aliased plan paths ([d15d58e](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/d15d58e7df6e40b2983dbdfd70723bb305a9ac04))
* **omo-prometheus:** plan without bash and submit through the direct propose tool ([f067511](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/f06751153facdea529b016484f5906336c5351af))
* **omo-prometheus:** submit plans through native propose and run Atlas without bash ([2cdd66b](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/2cdd66b826f1c0673bc369c970b330fbea4ef9f9))
* raise supported OMP floor to 19.1.0 ([e4d84e1](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/e4d84e1afc0061507d429c582e94084daeabbb47))

## [0.32.3](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-prometheus@0.32.2...omo-prometheus@0.32.3) (2026-11-19)


### Bug Fixes

* honor same-provider judge restrictions by passing the session model ([995553a](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/995553afd3f883aef9cee58c27298796bee15a2e))
* raise supported OMP floor to 19.0.0 ([46e3b7d](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/46e3b7d05d32ba715cf5c15e400a053da983b84b))

## [0.32.2](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-prometheus@0.32.1...omo-prometheus@0.32.2) (2026-11-12)


### Bug Fixes

* **omo-prometheus:** default undecided task tiers to LIGHT and narrow the protection criterion ([2aabcb2](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/2aabcb2fee3bf36b3880bb4897863b4dc8355ec4))
* **omo-prometheus:** keep await marks when an ask form times out or has no answer ([9fa96d2](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/9fa96d2785eaa6292fb25ffd3ad7e8a24b2238f6))
* **omo-prometheus:** keep the tier question usable on hosts without an ask dialog ([3e93e72](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/3e93e72977c586732f4145b2674ab3eb7936bbb5))
* **omo-prometheus:** offer Prometheus in plan mode through its own dialog ([a9c4827](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/a9c4827e650640dddcd6bb7616cc8d12e4867785))
* **omo-prometheus:** pause a row while a subagent revived after a restart is still running ([277dd78](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/277dd78e65fea76abdaf7c2521f63c4de8fa8d31))
* **omo-prometheus:** read row and review bindings from the first step of a stepped task ([14709be](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/14709be9bba0fa82c5a1ef64ddf303835a9c6318))
* **omo-prometheus:** require review bindings in each reviewer's task text ([d565101](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/d565101ee985541839f5631c6f1c04d9023bf962))
* **omo-prometheus:** update prompts and reference for stepped tasks and the form-based ask ([2808dec](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/2808dec340f8a5ce6adcf63211d5cb1b7c253381))
* support OMP 18.19.0 and make it the minimum version ([4a28fae](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/4a28faeaf11f675a9f1a3bf7b53cb0b8f30a1939))

## [0.32.1](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-prometheus@0.32.0...omo-prometheus@0.32.1) (2026-11-11)


### Bug Fixes

* **omo-prometheus:** have a re-attempt reuse what earlier attempts already proved ([fd70fa3](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/fd70fa34b6d2e0d84c416ba7f1ddab51ca56a45b))

## [0.32.0](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-prometheus@0.31.4...omo-prometheus@0.32.0) (2026-11-11)


### Features

* **omo-prometheus:** judge plan task tiers before review and proposal ([c98c5d9](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/c98c5d934feb1fbe76dff5827c249a8492d0ea0e))


### Bug Fixes

* **omo-prometheus:** bound verifier confirmation and clarify dispatch bindings ([89efcdc](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/89efcdc2d12708e17c06ad1600061b40f7846374))
* **omo-prometheus:** dispatch task dependents after implementation is recorded ([fc804cf](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/fc804cf8c9c031273589e0854332a5a65485f899))
* **omo-prometheus:** keep settled tiers binding when a judge call fails ([e22418a](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/e22418aee30f50a8cec8369d022a1609f02bf5db))

## [0.31.4](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-prometheus@0.31.3...omo-prometheus@0.31.4) (2026-11-11)


### Bug Fixes

* **omo-prometheus:** hand F1 its ledger, rulings and Git evidence as a file and stop asking read-only momus to run checks ([98af042](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/98af042b7e8402074b59751dc58ce11b23549094))
* **omo-prometheus:** let exhausted rows ask for a retry while others run and stop counting failures that prove earlier ones fixed ([85e788c](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/85e788c83a175de74cb8e8f9c63688c12eeb2a03))
* **omo-prometheus:** make verifiers and gates report every defect at once and recheck only what a repair can affect ([5eb3a83](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/5eb3a83f362d11ef586bdcd83c78ce0957df8657))
* **omo-prometheus:** size plan tasks and acceptance to what one child can finish and verify within its request budget ([649442a](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/649442a164ef5e7659adb5d758b63a1219f1661c))

## [0.31.3](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-prometheus@0.31.2...omo-prometheus@0.31.3) (2026-11-11)


### Bug Fixes

* **omo-prometheus:** keep Atlas running when a restarted session restores the approved plan reference ([59f4313](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/59f431398a482f37d7c81cfc373685086bcd5ab0))

## [0.31.2](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-prometheus@0.31.1...omo-prometheus@0.31.2) (2026-11-09)


### Bug Fixes

* **omo-prometheus:** keep a wake job started in the same millisecond off the finished assignment ([927a132](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/927a132ced42d459af3ae040b4d632cca4966e59))

## [0.31.1](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-prometheus@0.31.0...omo-prometheus@0.31.1) (2026-11-08)


### Bug Fixes

* **omo-prometheus:** keep Atlas sheets one size in Tern and scroll their panes inside ([8315685](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/8315685065fd86792e11f324867f634725e97675))

## [0.31.0](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-prometheus@0.30.0...omo-prometheus@0.31.0) (2026-11-08)


### Features

* **omo-prometheus:** retain finished child results after time-limit retry grants ([3504d4b](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/3504d4ba4a76379e32e2ea4d60f69e95ccc1374f))


### Bug Fixes

* **omo-prometheus:** stop Atlas from rerunning checks it was not asked to run ([b9ee980](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/b9ee9805eaa422d78df5bea14a7bad540bd7b4b2))

## [0.30.0](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-prometheus@0.29.1...omo-prometheus@0.30.0) (2026-11-08)


### Features

* **omo-prometheus:** archive plan review verdicts, stop stalled reviews, and order discoveries after their origin ([42f2745](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/42f2745f0a993e31eaef3a51735980694bac354b))

## [0.29.1](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-prometheus@0.29.0...omo-prometheus@0.29.1) (2026-11-08)


### Bug Fixes

* **omo-prometheus:** format the folded model text in Atlas Ledger cards ([fd98e46](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/fd98e46173b2eaba4a3237e5217dd76edcb11cad))
* **omo-prometheus:** keep git stat columns aligned in Atlas Git cards ([3dc6ceb](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/3dc6ceb370fd0d803fa69db51a5034723c02dbf5))
* **omo-prometheus:** show a refused Atlas release as its reason and unfinished rows ([7e5bde9](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/7e5bde91ccb4bcd3f70676944cc82f2ada91ef39))
* **omo-prometheus:** show only the changed row's facts in expanded Atlas Ledger cards ([282869b](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/282869bf68cd242405e3e8cebf0dfcd3c10bb893))
* **omo-prometheus:** stop stale failures from woken Atlas children deadlocking their rows ([0ae4c97](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/0ae4c974602db0f71afa9cfa45182590b07bcaf3))

## [0.29.0](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-prometheus@0.28.0...omo-prometheus@0.29.0) (2026-11-07)


### Features

* **omo-prometheus:** add time-limit grammar and cost-aware check rules to Atlas prompts ([2e030e3](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/2e030e3df284d31d313d80d8e486a14bcff35d54))


### Bug Fixes

* **omo-prometheus:** approve execution limits and exempt rejected native dispatches ([9f4471d](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/9f4471d99bc95a4cb7ad24640934fcb6f6ea6d63))
* **omo-prometheus:** keep concurrent gates from waiting on the expensive suite ([84f58b8](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/84f58b8f1d751b5b7208001dda3b244e3ee4f4d2))
* **omo-prometheus:** preserve implementation proof after harness verification failures ([62cc5ad](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/62cc5adf2c4119088d8a6acaaeceb2994cbb6d8e))

## [0.28.0](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-prometheus@0.27.2...omo-prometheus@0.28.0) (2026-11-06)


### Features

* **omo-prometheus:** let Atlas ask while a running subagent waits on the user ([2ceaa07](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/2ceaa07ed17ccfda225d54b1415f6d756b842c30))

## [0.27.2](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-prometheus@0.27.1...omo-prometheus@0.27.2) (2026-11-06)


### Bug Fixes

* **omo-prometheus:** require inline assignments and fresh output from woken children ([c2a7911](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/c2a7911c5a0cf788bc03a71b974af187718810df))
* raise supported OMP floor to 18.17.0 ([e0835f9](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/e0835f9b202187b0e86bb238ae21ece096e77e34))

## [0.27.1](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-prometheus@0.27.0...omo-prometheus@0.27.1) (2026-11-02)


### Bug Fixes

* **omo-prometheus:** start ask-then-* decision dialogs on their fallback choice ([04a9266](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/04a9266d2ba39c8344c3459630b78105a7452c71))

## [0.27.0](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-prometheus@0.26.1...omo-prometheus@0.27.0) (2026-10-29)


### Features

* **omo-prometheus:** add settings that decide Atlas retry, amend and release prompts ([4b00cdb](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/4b00cdbff8bbcd02c8160391c0232eda40068f60))

## [0.26.1](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-prometheus@0.26.0...omo-prometheus@0.26.1) (2026-10-28)


### Bug Fixes

* raise supported OMP floor to 18.12.0 ([3275e64](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/3275e64673fd98f76bf3cdc7a47750b5c2cf48b5))

## [0.26.0](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-prometheus@0.25.0...omo-prometheus@0.26.0) (2026-10-28)


### Features

* **omo-prometheus:** bound Atlas retries, repair ship failures until merge and add design advisors ([4ffee38](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/4ffee38d7b96da3b9fedd868064763b011dd6083))


### Bug Fixes

* **omo-prometheus:** make Atlas decision dialogs short and name their outcomes ([6cbf203](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/6cbf203dc1a9b081d0a2a19425cded835795f037))
* **omo-prometheus:** stop charging cancelled children and timing repair or verifier waits ([8d78de0](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/8d78de04326a958284d54355553968a17af40ffc))

## [0.25.0](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-prometheus@0.24.1...omo-prometheus@0.25.0) (2026-10-27)


### Features

* **omo-prometheus:** size plans to their obligations and fail over-built work ([f915940](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/f915940515b6e08a1a7537986c5a96fb0aa5f813))

## [0.24.1](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-prometheus@0.24.0...omo-prometheus@0.24.1) (2026-10-27)


### Bug Fixes

* **omo-prometheus:** drop the text-free todo-refresh rule now that Magic Context models the Continue repair ([efcbcff](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/efcbcff51217ebd5b8e71386918c494feb79b24f))

## [0.24.0](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-prometheus@0.23.2...omo-prometheus@0.24.0) (2026-10-26)


### Features

* **omo-prometheus:** record user-confirmed acceptance rulings during Atlas execution ([013b1ae](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/013b1ae652a1ac52a04a76d4e331afba74f9d676))
* **omo-prometheus:** show owner rulings in Atlas cards and plan view ([5f49b26](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/5f49b26e0320f6bcbae396751189a26e18e1f265))


### Bug Fixes

* **omo-prometheus:** keep the owner rulings list from swallowing the lines after it ([4c1e998](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/4c1e9981cdd1f5fcdf66d3019938aa17d80f53db))

## [0.23.2](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-prometheus@0.23.1...omo-prometheus@0.23.2) (2026-10-26)


### Bug Fixes

* **omo-prometheus:** keep Atlas todo-refresh responses free of text so dropped todo calls leave no orphan ([6550133](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/65501335bb68c77eb3503571910464a403e94bb8))

## [0.23.1](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-prometheus@0.23.0...omo-prometheus@0.23.1) (2026-10-26)


### Bug Fixes

* **omo-prometheus:** rewrite workflow context rows in place instead of appending a policy row ([2c74823](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/2c748230a8f2b30c59acf4ced92970bfa86e7d1d))

## [0.23.0](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-prometheus@0.22.4...omo-prometheus@0.23.0) (2026-10-26)


### Features

* **omo-prometheus:** render Atlas consoles and widget natively in Tern ([51b8bde](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/51b8bde4acb2cc94d1abc49d00581b2ff3915b93))
* **omo-prometheus:** show Atlas tool calls and messages as native Tern cards ([6d7676f](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/6d7676fd914f2bade3e2367883bcf0dbed63a483))

## [0.22.4](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-prometheus@0.22.3...omo-prometheus@0.22.4) (2026-10-21)


### Bug Fixes

* **omo-prometheus:** make Atlas start and commit a planning-bound stage before dispatching rows ([3e93978](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/3e9397880b2e23565411a8d550384d6c8af8ede0))
* **omo-prometheus:** tell Atlas to send dispatch after the todo refresh, not beside it ([aa6f0a4](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/aa6f0a44175c79620e1650f46e63adc77daed732))

## [0.22.3](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-prometheus@0.22.2...omo-prometheus@0.22.3) (2026-10-16)


### Bug Fixes

* **omo-prometheus:** stop idle children woken by a peer from blocking Atlas commits and plan release ([90d60a9](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/90d60a91e76e238bb6ca6fbb850a0407226a4182))

## [0.22.2](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-prometheus@0.22.1...omo-prometheus@0.22.2) (2026-10-14)


### Bug Fixes

* **omo-prometheus:** accept gate and verifier output schemas sent as JSON text ([12de784](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/12de78423745fbabd53c0c6dd8b91bb09d3ff15c))
* raise supported OMP floor to 18.10.4 ([9bdda2e](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/9bdda2ea3a1c547f8cd3447439819654ba448182))

## [0.22.1](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-prometheus@0.22.0...omo-prometheus@0.22.1) (2026-10-13)


### Bug Fixes

* **omo-prometheus:** turn on structured task results while Atlas executes ([9a1ceb0](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/9a1ceb07c36e035427a21dea731ea244d8185e57))

## [0.22.0](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-prometheus@0.21.0...omo-prometheus@0.22.0) (2026-10-11)


### Features

* **omo-prometheus:** add an opt-in progressReports setting for Atlas ([743e4e7](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/743e4e79e37d1c7c63805757242ad2ae7cda4d6e))
* **omo-prometheus:** give Atlas progress reports a fixed field layout ([fbefd7c](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/fbefd7ccada0675aa8bf7625a8c6bc3f51f334f9))
* **omo-prometheus:** hold Atlas questions until only blocked rows remain, then ask ([ae7c04e](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/ae7c04ed8802288f609e43bc9a59802b666f4bc0))


### Bug Fixes

* **omo-prometheus:** keep Atlas from treating blocking questions as optional to avoid asking ([4fde398](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/4fde398b062771626d5b3c381f84bbaf88fc7253))

## [0.21.0](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-prometheus@0.20.1...omo-prometheus@0.21.0) (2026-10-10)


### Features

* **omo-prometheus:** make Atlas refresh todos and record finished children before moving on ([a9ebcf9](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/a9ebcf9fd20f25091a49c265cc3a20d21c45564c))

## [0.20.1](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-prometheus@0.20.0...omo-prometheus@0.20.1) (2026-10-10)


### Bug Fixes

* make command completions distinct and name command arguments ([74a4cc2](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/74a4cc2686e61492ba8d3f0210c1b8042b7cf9c7))

## [0.20.0](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-prometheus@0.19.0...omo-prometheus@0.20.0) (2026-10-10)


### Features

* **omo-prometheus:** declare roadmap criteria per plan, answer atlas:plans and notice stage drift ([80bfe90](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/80bfe9058df210d3f818335998d370fef421de18))
* **omo-prometheus:** let Atlas use adr plugin tools through their own provenance handshake ([792b691](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/792b6913bc8ed50477c9cf6dcc19698c52b41b64))
* **omo-prometheus:** number deferred findings and require their triage before atlas_release ([bc38756](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/bc387567ae816f3bf1046a571c8b25c17e743a97))


### Bug Fixes

* **omo-prometheus:** judge batch children by their own results and drop pre-18.5 host fallbacks ([be8f0a5](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/be8f0a5e6fd534c148b43ac5490a17ab176ad36a))
* **omo-prometheus:** keep Git out of planning and execution in workspaces without a repository ([3a0894b](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/3a0894b31c8e18962c5bb4ab0fc732c2ef22c46f))
* **omo-prometheus:** triage deferred findings by whether the roadmap is usable in the repository ([636adc8](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/636adc89a1d4faa374d12aa30f709646fd1d976e))
* raise supported OMP floor to 18.5.1 ([217da70](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/217da70c138e3a5bd0ccaa0f7e1b3fb03b7d1b0f))

## [0.19.0](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-prometheus@0.18.0...omo-prometheus@0.19.0) (2026-10-09)


### Features

* **omo-prometheus:** give Atlas a guarded git tool for inspection and named-file commits ([33a181e](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/33a181e645ed1a5ec98567f0da0c5ae0aac1c136))


### Bug Fixes

* **omo-prometheus:** run isolated Atlas children with branch merges so their commits land ([288b53c](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/288b53c2ab47cba11ef90f4dac966ef496849754))

## [0.18.0](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-prometheus@0.17.1...omo-prometheus@0.18.0) (2026-10-09)


### Features

* **omo-prometheus:** add a delivery setting that picks the plan delivery mode or asks ([f3e60de](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/f3e60ded11cb49029677db090867084f657ddcd9))
* **omo-prometheus:** add ledger v5 with tiers, HEAVY verification, discovered rows, and PR delivery ([798ddf2](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/798ddf2c7478c8f287f851563fb7b5302e5132a0))
* **omo-prometheus:** anchor planning on the affected user's ideal state with tiered tasks, QA contracts and delivery mode ([8cf7c45](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/8cf7c45105e8fa068eeea08075daab6c4c070e8a))
* **omo-prometheus:** enforce a configurable plan-review round limit ([824dc62](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/824dc620c423a38fe66b31718778659a2c00bde2))


### Bug Fixes

* **omo-prometheus:** bind plan reviews to the plan file instead of an inline copy ([532229d](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/532229d362234086dae40d98813986e3ab6a49d1))

## [0.17.1](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-prometheus@0.17.0...omo-prometheus@0.17.1) (2026-10-09)


### Bug Fixes

* **omo-prometheus:** read prompt assets at load so plugin upgrades don't break running sessions ([2a3ad79](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/2a3ad794dbde92d783340b9b6ab844eee5edd606))

## [0.17.0](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-prometheus@0.16.0...omo-prometheus@0.17.0) (2026-10-09)


### Features

* **omo-prometheus:** retitle the session through the host title generator when Atlas enters a plan ([b59debe](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/b59debebedf8185c63ac4deeb895cabeb47b5138))


### Bug Fixes

* **omo-prometheus:** complete /atlas subcommands with descriptions ([d0bb424](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/d0bb42452b9b094b9afaaf0e832d0edfba95a83c))

## [0.16.0](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-prometheus@0.15.1...omo-prometheus@0.16.0) (2026-10-08)


### Features

* **omo-prometheus:** show the atlas model role as ATLAS in green ([6bccd6e](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/6bccd6e1df4c46dc75b40508bd808231c53770e5))

## [0.15.1](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-prometheus@0.15.0...omo-prometheus@0.15.1) (2026-10-08)


### Bug Fixes

* **omo-prometheus:** bind F1 to the approved plan file instead of an inline copy ([173285f](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/173285fd97c3d9924fe7cc41f80d3230c8e84302))

## [0.15.0](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-prometheus@0.14.0...omo-prometheus@0.15.0) (2026-10-08)


### Features

* **omo-prometheus:** let Atlas pick a listed agent when a plan's agent is gone ([e2a06b3](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/e2a06b3a5879eeebd541b9d693c0dd852a2bbf66))

## [0.14.0](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-prometheus@0.13.1...omo-prometheus@0.14.0) (2026-10-07)


### Features

* **omo-prometheus:** collect read-only git evidence for the F1 compliance gate ([a708bcd](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/a708bcdaab0391dbee0ec3ab7aa349178ec987fe))


### Bug Fixes

* **omo-prometheus:** let Atlas use authenticated roadmap devices and bind late-started stages ([6829cb1](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/6829cb14fe30f4c31c2249f61c8184d80fb301ac))

## [0.13.1](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-prometheus@0.13.0...omo-prometheus@0.13.1) (2026-10-07)


### Bug Fixes

* write plugin state sidecars to a private runtime directory instead of the session directory ([ad085bc](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/ad085bce8fe43c78de16625d9a3e821d6f69e16d))

## [0.13.0](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-prometheus@0.12.0...omo-prometheus@0.13.0) (2026-10-07)


### Features

* **omo-prometheus:** run /atlas without the terminal UI and publish workflow state for clients ([479ad22](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/479ad2213c7ac909cad4a1bd16cd0e4549b19c56))

## [0.12.0](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-prometheus@0.11.1...omo-prometheus@0.12.0) (2026-10-06)


### Features

* **roadmap:** prometheus binding and completion contract ([f68c4eb](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/f68c4ebe7c6ce9d18f2486394dc7c3ff05220d0c))


### Bug Fixes

* **omo-prometheus:** permit authenticated roadmap stage closure ([ac8e81f](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/ac8e81f4edcea32a16ed1b5eaa8e06f7566c4238))

## [0.11.1](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-prometheus@0.11.0...omo-prometheus@0.11.1) (2026-10-06)


### Bug Fixes

* **omo-prometheus:** let Atlas use extension-wrapped todo ([6966256](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/6966256caf877a15c71eb4b8b6b482cac6c624dd))

## [0.11.0](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-prometheus@0.10.0...omo-prometheus@0.11.0) (2026-10-04)


### Features

* **omo-prometheus:** publish session-scoped Atlas DAG events ([fb642ae](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/fb642aee6612253bf12b3b50ad62cdc1cc719e2e))


### Bug Fixes

* raise supported OMP floor to 18.3.5 ([3872df5](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/3872df5c97904b74f5e42a35d9c79efdb881ff64))

## [0.10.0](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-prometheus@0.9.3...omo-prometheus@0.10.0) (2026-10-01)


### Features

* **omo-prometheus:** let Atlas use read-only and memory native tools ([ccf05d6](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/ccf05d65fe0c783a330bba3666c69c490ae2de81))


### Bug Fixes

* **omo-prometheus:** let Atlas use Magic Context memory tools ([1c28643](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/1c2864398737130d6ec97b07ac5a06f6d2e62b46))

## [0.9.3](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-prometheus@0.9.2...omo-prometheus@0.9.3) (2026-09-30)


### Bug Fixes

* **omo-prometheus:** scroll the Atlas view with the mouse wheel ([3f2b9a5](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/3f2b9a54b66557549e2201d50683c5f6e4e3eee4))

## [0.9.2](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-prometheus@0.9.1...omo-prometheus@0.9.2) (2026-09-30)


### Bug Fixes

* **omo-prometheus:** refuse proposals whose plan Atlas cannot execute ([35fd468](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/35fd468bf560cd1e21d743ebac9949c0899a49aa))

## [0.9.1](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-prometheus@0.9.0...omo-prometheus@0.9.1) (2026-09-30)


### Bug Fixes

* **omo-prometheus:** don't treat compaction after Save and quit as plan approval ([1a1d3f1](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/1a1d3f1468f69ccebadfb1d08792eb63f110a417))
* **omo-prometheus:** keep Prometheus planning when the host restores plan mode ([1fb9e0f](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/1fb9e0fcb2d52f2aed3257a7a3f0d487718b6aca))

## [0.9.0](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-prometheus@0.8.0...omo-prometheus@0.9.0) (2026-09-30)


### Features

* **omo-prometheus:** persist Atlas observation timeline ([76fed51](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/76fed5161ee9b3699541f45b7bcf1280d6031ddd))
* **omo-prometheus:** render live Atlas plan activity ([9658f05](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/9658f05d2f7ba268ccda1b1be18ab1208bc31b2f))
* **omo-prometheus:** show configurable Atlas status widget ([d17bcbf](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/d17bcbfcfe285eedf8139360a99b18c9f32c1ffe))


### Bug Fixes

* **omo-prometheus:** keep Atlas live page scroll per body and list waiting rows in the widget ([1625908](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/162590850b1e7db0c70dd3fa6ab96f3dbd828f52))
* **omo-prometheus:** preserve Atlas todos through HUD refresh ([09a6286](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/09a6286b24c0dccbd75ad5a3b1b0c318f67844fd))
* **omo-prometheus:** render Atlas row evidence and acceptance as Markdown ([80b5ea2](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/80b5ea244eb3c9fbbb1943383e6dcd76ed849c3c))
* **omo-prometheus:** synchronize Atlas ledger with session todos ([e0cf6cb](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/e0cf6cb31bbdaf8965a2c1ae7bd3ab38cd6a21e3))

## [0.8.0](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-prometheus@0.7.0...omo-prometheus@0.8.0) (2026-09-30)


### Features

* **omo-prometheus:** fix gate rejections with new rows instead of reopening finished work ([ab922ec](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/ab922ec1e25b3ee4f12eebe2e12d7ce744db23d2))
* **omo-prometheus:** show the running plan on /atlas and move exit to /atlas exit or Shift+X ([5b68764](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/5b68764a422b1c8e54fce5018923195e07827da7))

## [0.7.0](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-prometheus@0.6.0...omo-prometheus@0.7.0) (2026-09-29)


### Features

* **omo-prometheus:** frame the /atlas menu with native OMP panel chrome and aligned progress ([08391df](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/08391df63180fde929ccfd7c728920b566ceb468))
* **omo-prometheus:** turn /atlas into Atlas Dispatch with auto-start, session resume and a fullscreen plan view ([39e63db](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/39e63db946caf292a8cd31d8a489fb380455c771))


### Bug Fixes

* **omo-prometheus:** refuse /prometheus when OMP plan mode is disabled in settings ([49fd2b7](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/49fd2b77ad85a57ab52b94288d43de95e1ad102f))
* **omo-prometheus:** render /atlas menu glyphs from the active OMP symbol preset ([293b46b](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/293b46b7d20cff57ebf89fd28c994e0e4cfb29e4))

## [0.6.0](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-prometheus@0.5.0...omo-prometheus@0.6.0) (2026-09-29)


### Features

* **omo-prometheus:** add an interactive /atlas plan menu with search, rename and delete ([0d190bc](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/0d190bc4fcb80a98e5f0308ae2e4e13e1e568876))
* **omo-prometheus:** confirm early Atlas exit and refuse plan switching while active ([7aa47e4](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/7aa47e45a47fb04b67c46af5f420f51233ebc8e3))


### Bug Fixes

* **omo-prometheus:** hand off approved Atlas plans through a scoped URL ([8ee69b5](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/8ee69b565cd36b1eff4eaf0037521ff8673c32d5))
* **omo-prometheus:** keep the atlas tier out of Ctrl+P while approval shows it ([a63bad9](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/a63bad94120d5238939f2090f9d58e7cca0fd63e))

## [0.5.0](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-prometheus@0.4.0...omo-prometheus@0.5.0) (2026-09-29)


### Features

* **omo-prometheus:** add an atlas model role for approval and /atlas entry ([aeceec8](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/aeceec8a9eef73757a9acac06983692aad861ca4))


### Bug Fixes

* **omo-prometheus:** accept host-formatted approval handoffs and plan file names in /atlas ([da2d285](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/da2d285a3346e80883faabefae4de1f51b040b07))

## [0.4.0](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-prometheus@0.3.2...omo-prometheus@0.4.0) (2026-09-29)


### Features

* add shared Atlas execution and cross-session resume ([c2d64d2](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/c2d64d27c59519387779687599f2078df2aa6e3f))


### Bug Fixes

* restore approved plan reference when resuming a session ([7956033](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/7956033c8789230748ba9f6e392d39811ce7befe))

## [0.3.2](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-prometheus@0.3.1...omo-prometheus@0.3.2) (2026-09-29)


### Bug Fixes

* **omo-prometheus:** let Atlas message and cancel child agents ([8788bc0](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/8788bc0ebcaf3550e595efe7cd5c2bf5be03250e))

## [0.3.1](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-prometheus@0.3.0...omo-prometheus@0.3.1) (2026-09-28)


### Bug Fixes

* **omo-prometheus:** bind completion to verified child evidence ([b5856b9](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/b5856b9d02f676af05c88d54de432608a47dd92e))
* **omo-prometheus:** require final native execution success ([516c1ea](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/516c1eae01d04eefab8cb45866acb0a72c47d2a2))

## [0.3.0](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-prometheus@0.2.0...omo-prometheus@0.3.0) (2026-09-28)


### Features

* **omo-prometheus:** run final gates on fresh children and gate metis and momus to planning ([5ae80f9](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/5ae80f9dbd5d4a3ba33f1ce4208679beb3fe4662))

## [0.2.0](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-prometheus@0.1.0...omo-prometheus@0.2.0) (2026-09-28)


### Features

* **omo-prometheus:** add configurable plan review level ([63cf177](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/63cf1773d9b3115c46b600be16f64d85998816f9))
* **omo-prometheus:** resolve plan agents against installed agents ([4c204aa](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/4c204aaa6cb3e988932abf04b8bc9c41c0cfa497))
