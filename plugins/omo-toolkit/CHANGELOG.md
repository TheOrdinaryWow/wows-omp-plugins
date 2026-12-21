# Changelog

## Unreleased

### Improvements

- Make category workers escalate unapproved material choices to their parent and keep refactor delegation proportional to independent work.
- Align debugging and Git guidance with observed evidence, user-owned decisions, and previously authorized commit cadence.
- Inject an agent selection protocol into the main agent's system prompt when the `task` roster lists omo-toolkit agents: domain-to-agent lanes, `deep-low` as the default, and handling of `ESCALATE: deep-high` and `ESCALATE: parent` results by re-dispatching with the same task `name`.

## [0.9.0](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-toolkit@0.8.10...omo-toolkit@0.9.0) (2026-12-21)


### Features

* **omo-toolkit:** show init-deep and comment findings as native cards ([2597d6f](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/2597d6f131ba614c8834b7dff2706fdc1094a0f2))
* show structured JSON and prioritize key model table columns ([9167115](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/9167115f8660a7d21719f09a63e8fade9bbf4afa))


### Bug Fixes

* raise supported OMP floor to 19.8.1 ([eb1ab79](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/eb1ab79b579c0305422fe551dbf302cfe925c785))

## [0.8.10](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-toolkit@0.8.9...omo-toolkit@0.8.10) (2026-12-13)


### Bug Fixes

* **omo-toolkit:** match fallback targets written with :auto, :max or :persistent ([94b3941](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/94b39416f1d6a15e2f4c25a346ce071a86f0ee8a))
* raise supported OMP floor to 19.6.0 ([a881be5](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/a881be56fa7b53fc59c0dbbb732aa07b61a12c77))

## [0.8.9](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-toolkit@0.8.8...omo-toolkit@0.8.9) (2026-12-11)


### Bug Fixes

* raise supported OMP floor to 19.5.0 ([2c34db3](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/2c34db3f98e7c7c8ab54bfa69f0d63939b860d9e))

## [0.8.8](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-toolkit@0.8.7...omo-toolkit@0.8.8) (2026-11-30)


### Bug Fixes

* **omo-toolkit:** let worker agents delegate only when task is in their tools ([e7d91e1](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/e7d91e187e997256f4da2c7c87e9d38675a363f8))

## [0.8.7](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-toolkit@0.8.6...omo-toolkit@0.8.7) (2026-11-29)


### Bug Fixes

* **omo-toolkit:** stop claiming the comment checker disables speculative reads ([f99b5c6](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/f99b5c6ca6996e6e724674e8d52fa330c1c04137))
* raise supported OMP floor to 19.3.0 ([0e64e0e](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/0e64e0e4cd2bcb1ba1ba253840468a62d222210b))

## [0.8.6](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-toolkit@0.8.5...omo-toolkit@0.8.6) (2026-11-25)


### Bug Fixes

* name each plugin's extension entry after the plugin ([08fe83e](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/08fe83e776a6049b081edbaf7b1818d560f64044))

## [0.8.5](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-toolkit@0.8.4...omo-toolkit@0.8.5) (2026-11-25)


### Bug Fixes

* **omo-toolkit:** check resolve edits after background bash settles ([dcda6da](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/dcda6dada4600813e923fea55e25b05905b02357))
* port every plugin to OMP 19.2.0 and raise the supported floor ([f0eabb0](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/f0eabb04badfdb0560903dea45b534ca2e97e75d))

## [0.8.4](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-toolkit@0.8.3...omo-toolkit@0.8.4) (2026-11-23)


### Bug Fixes

* raise supported OMP floor to 19.1.1 ([00f6880](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/00f68806460f1b3a9b29d63a11fe0d113e331f62))

## [0.8.3](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-toolkit@0.8.2...omo-toolkit@0.8.3) (2026-11-22)


### Bug Fixes

* **omo-toolkit:** check edits applied by resolve commands and point skills at help topics ([783be5e](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/783be5e2e0c429fd5c169116562c4f55e7179365))
* **omo-toolkit:** keep archive and LSP caveats in the updated skills ([c2c9cfa](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/c2c9cfa8988d765c1380f97f1a5c3aaf96e9735a))
* raise supported OMP floor to 19.1.0 ([e4d84e1](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/e4d84e1afc0061507d429c582e94084daeabbb47))

## [0.8.2](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-toolkit@0.8.1...omo-toolkit@0.8.2) (2026-11-19)


### Bug Fixes

* raise supported OMP floor to 19.0.0 ([46e3b7d](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/46e3b7d05d32ba715cf5c15e400a053da983b84b))

## [0.8.1](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-toolkit@0.8.0...omo-toolkit@0.8.1) (2026-11-12)


### Bug Fixes

* support OMP 18.19.0 and make it the minimum version ([4a28fae](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/4a28faeaf11f675a9f1a3bf7b53cb0b8f30a1939))

## [0.8.0](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-toolkit@0.7.0...omo-toolkit@0.8.0) (2026-11-08)


### Features

* **omo-toolkit:** add eval-integrity and resync review, git, data and chart skills ([4d931cf](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/4d931cfccc45b41fc1f276f9fcd0bd0d7915aaac))
* **omo-toolkit:** resync frontend and visual-qa and add a native-browser rendered-page detector ([e801d56](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/e801d568ca6aa083d62035e2d08d3839fa428747))
* **omo-toolkit:** resync programming, debugging, refactor and remove-ai-slops with Bun scaffolders and test-retention helpers ([e079e74](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/e079e745f9f8a87dea750f4ce3684f9c3f7caf48))

## [0.7.0](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-toolkit@0.6.3...omo-toolkit@0.7.0) (2026-11-08)


### Features

* **omo-toolkit:** show init-deep snapshots as a native card instead of raw JSON ([0265735](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/026573565eaa2474f8e1a3432b3e7ad79c53b7f8))

## [0.6.3](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-toolkit@0.6.2...omo-toolkit@0.6.3) (2026-11-06)


### Bug Fixes

* raise supported OMP floor to 18.17.0 ([e0835f9](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/e0835f9b202187b0e86bb238ae21ece096e77e34))

## [0.6.2](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-toolkit@0.6.1...omo-toolkit@0.6.2) (2026-11-02)


### Bug Fixes

* **omo-toolkit:** skip init-deep advice in repositories without a commit ([120c777](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/120c7779710847ebd366ac16ee57040549190444))

## [0.6.1](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-toolkit@0.6.0...omo-toolkit@0.6.1) (2026-10-28)


### Bug Fixes

* raise supported OMP floor to 18.12.0 ([3275e64](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/3275e64673fd98f76bf3cdc7a47750b5c2cf48b5))

## [0.6.0](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-toolkit@0.5.0...omo-toolkit@0.6.0) (2026-10-28)


### Features

* **omo-toolkit:** add coding-agent-sessions, onboarding and give-me-tips skills ([b5df91b](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/b5df91b54eec099f9653bea4ca86765e2c34c03b))
* **omo-toolkit:** add data-scientist and repository-first programming skills ([962326d](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/962326d7da12f948a4272ae36f6c519883842be3))
* **omo-toolkit:** add opt-in comment checker, AGENTS.md coverage advisor and fallback architect hint ([ecb5ae2](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/ecb5ae2696e9083e6a786eced42c31c6630b8f35))
* **omo-toolkit:** add ultimate-browsing routing and visualize skills ([4ebd654](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/4ebd654a90cd867f3acebcc9cbe08607a78267c9))
* **omo-toolkit:** run comment-checker through pinned bunx when no path is set ([7b3932d](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/7b3932d6323423e0a6a998b014fb09d3b0d14262))
* **omo-toolkit:** sync frontend and visual-qa with upstream draft guard and bounded review ([9fd0911](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/9fd0911fa53ad7ecd08e70584bfca8430e6213fe))
* **omo-toolkit:** sync init-deep with reviewed-PR delivery and durable snapshots ([9ea55e0](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/9ea55e012d6a7f3d5a26ca89e36a4a038ceaf71a))


### Bug Fixes

* **omo-toolkit:** install golangci-lint from its v2 module path ([67b6362](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/67b6362234f54053725c4c25465629693d70776d))
* **omo-toolkit:** keep librarian read-only so routing never hands it to a writer ([aa64ea7](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/aa64ea7c1099880621e6694a6f35e74620426473))
* **omo-toolkit:** keep queued comment checks inside the host result budget ([8634905](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/8634905498d7aeb18842cc644a3771e0b076c8f4))
* **omo-toolkit:** put scoped Go tools on the generated CI path ([a393cd5](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/a393cd5c22bc65923cea727fdb786712a6343d26))

## [0.5.0](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-toolkit@0.4.2...omo-toolkit@0.5.0) (2026-10-16)


### Features

* **omo-toolkit:** guide the main agent to pick agents by lane and handle escalations ([bb3e7c0](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/bb3e7c0d3186844a55da0f8588602d1de6c0db64))

## [0.4.2](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-toolkit@0.4.1...omo-toolkit@0.4.2) (2026-10-14)


### Bug Fixes

* raise supported OMP floor to 18.10.4 ([9bdda2e](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/9bdda2ea3a1c547f8cd3447439819654ba448182))

## [0.4.1](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-toolkit@0.4.0...omo-toolkit@0.4.1) (2026-10-10)


### Bug Fixes

* raise supported OMP floor to 18.5.1 ([217da70](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/217da70c138e3a5bd0ccaa0f7e1b3fb03b7d1b0f))

## [0.4.0](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-toolkit@0.3.0...omo-toolkit@0.4.0) (2026-10-08)


### Features

* **omo-toolkit:** list designer and writer model roles in /models ([cbc5990](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/cbc5990d8c9a508ac15e23e7f83b71870cb10a57))

## [0.3.0](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-toolkit@0.2.0...omo-toolkit@0.3.0) (2026-09-29)


### Features

* **omo-toolkit:** route librarian through tiny, writing through a writer role, and raise creative lanes to xhigh ([7ef81ff](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/7ef81ff4ba130fa7d1a4024659620a020788d908))

## [0.2.0](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-toolkit@0.1.2...omo-toolkit@0.2.0) (2026-09-29)


### Features

* **omo-toolkit:** let visual-engineering prefer a designer model role before task ([3026f5c](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/3026f5cf02061c0beef1969c25d4ea238f1a43ec))

## [0.1.2](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-toolkit@0.1.1...omo-toolkit@0.1.2) (2026-09-28)


### Bug Fixes

* **omo-toolkit:** respect decision ownership in worker workflows ([74b6718](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/74b6718204f8c47e9d8e5bfdbd045554b7eb9697))

## [0.1.1](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/omo-toolkit@0.1.0...omo-toolkit@0.1.1) (2026-09-28)


### Bug Fixes

* **omo-toolkit:** turn off thinking for librarian ([67c05f4](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/67c05f47430af82fdb831a9172109fe7c04d5244))
