# Changelog

## Unreleased

### Breaking Changes

* The judge no longer picks models. `selectModel`, `modelBudget`, `modelPick` and `providerWeights` are removed; map difficulties to models with `modelTiers` instead. Stored values of removed settings are ignored with a warning once per session.
* `judgeEffort` no longer writes the task's `effort`, which overrode every configured level. It moves the spawn's thinking level one supported step down for routine work or up for demanding work, from the level the agent would use, never to `off` and never past `task.maxEffort`.

### Features

* `modelTiers` runs routine or demanding work, for every agent or one agent, on a model role or model you choose; standard work and any tier that cannot apply keep the agent's own model.
* A task dispatched again under the same name after its child answered `ESCALATE: deep-high`, or failed on a route the plugin lowered, keeps the requested agent and is raised to demanding, or one difficulty higher.
* The judge reads each item's `solutionSpace` and is asked for a difficulty only when the answer can change the spawn.

### Bug Fixes

* Recognize both live task-agent roster formats without treating unknown policy as an empty list.
* Preserve workflow-owned reviewer roles, approved Prometheus execution routes, and read-only agent capabilities when judging task calls.

## [0.10.0](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/judge-dispatch@0.9.10...judge-dispatch@0.10.0) (2026-12-21)


### Features

* **judge-dispatch:** show historical routes as native cards ([8d31afe](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/8d31afe2c5b70bfb77c0a2863b8d87fd83513fac))


### Bug Fixes

* raise supported OMP floor to 19.8.1 ([eb1ab79](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/eb1ab79b579c0305422fe551dbf302cfe925c785))

## [0.9.10](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/judge-dispatch@0.9.9...judge-dispatch@0.9.10) (2026-12-13)


### Bug Fixes

* **judge-dispatch:** never step into or out of persistent thinking and honor per-model effort ceilings ([c45bcf3](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/c45bcf3cf35a0c4331fc706d34ccd57c7d8ab8ec))
* raise supported OMP floor to 19.6.0 ([a881be5](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/a881be56fa7b53fc59c0dbbb732aa07b61a12c77))

## [0.9.9](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/judge-dispatch@0.9.8...judge-dispatch@0.9.9) (2026-12-11)


### Bug Fixes

* raise supported OMP floor to 19.5.0 ([2c34db3](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/2c34db3f98e7c7c8ab54bfa69f0d63939b860d9e))

## [0.9.8](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/judge-dispatch@0.9.7...judge-dispatch@0.9.8) (2026-11-30)


### Bug Fixes

* **judge-dispatch:** compare the delegation tools a child keeps at the recursion limit ([bc2f6d5](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/bc2f6d5676693a2065a5f6d827a43cd48d34da99))
* **judge-dispatch:** keep depth-capped routing within the child's real tools ([b328c43](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/b328c43d30ff97e3851ee0176ebbc98f1c2ea293))
* **judge-dispatch:** reload parent settings before routing a batch with a pinned model ([4515629](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/4515629aa16a2513ffd4ad8b2c70aa0e54344f7c))

## [0.9.7](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/judge-dispatch@0.9.6...judge-dispatch@0.9.7) (2026-11-29)


### Bug Fixes

* **judge-dispatch:** correlate spawns by call id and item index and keep tool-restricted requests on capable agents ([ecc2740](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/ecc2740ad80dc10fe1dc56bae1703eb1ebb9ba0b))
* **judge-dispatch:** expand the exec tool alias and ignore blocked spawn targets when comparing replacements ([a9f440a](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/a9f440a3c59065177917dd64eb6179ff5b2a9f70))
* **judge-dispatch:** key unnamed retries by reported child ids and keep explicit-only tools on routed agents ([65647a1](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/65647a178fc76ce256719de865ca50cd8be6c9f4))
* **judge-dispatch:** require default-available tools and a reachable spawn grant from routed replacements ([c40e851](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/c40e8519ec4626198b2f7ffe2e0f4e43c1e40ced))
* raise supported OMP floor to 19.3.0 ([0e64e0e](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/0e64e0e4cd2bcb1ba1ba253840468a62d222210b))

## [0.9.6](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/judge-dispatch@0.9.5...judge-dispatch@0.9.6) (2026-11-25)


### Bug Fixes

* name each plugin's extension entry after the plugin ([08fe83e](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/08fe83e776a6049b081edbaf7b1818d560f64044))

## [0.9.5](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/judge-dispatch@0.9.4...judge-dispatch@0.9.5) (2026-11-25)


### Bug Fixes

* port every plugin to OMP 19.2.0 and raise the supported floor ([f0eabb0](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/f0eabb04badfdb0560903dea45b534ca2e97e75d))

## [0.9.4](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/judge-dispatch@0.9.3...judge-dispatch@0.9.4) (2026-11-23)


### Bug Fixes

* raise supported OMP floor to 19.1.1 ([00f6880](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/00f68806460f1b3a9b29d63a11fe0d113e331f62))

## [0.9.3](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/judge-dispatch@0.9.2...judge-dispatch@0.9.3) (2026-11-22)


### Bug Fixes

* raise supported OMP floor to 19.1.0 ([e4d84e1](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/e4d84e1afc0061507d429c582e94084daeabbb47))

## [0.9.2](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/judge-dispatch@0.9.1...judge-dispatch@0.9.2) (2026-11-19)


### Bug Fixes

* honor same-provider judge restrictions by passing the session model ([995553a](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/995553afd3f883aef9cee58c27298796bee15a2e))
* **judge-dispatch:** compare tier models by routed identity including upstream ([160d38d](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/160d38d16a369b1558caf1827a221aef3fcc4761))
* **judge-dispatch:** keep read-only authority, honor tagged and default agents, and stop misapplying spawn changes ([a708f56](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/a708f5624341000c3f5de537abd938ded996cfcb))
* raise supported OMP floor to 19.0.0 ([46e3b7d](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/46e3b7d05d32ba715cf5c15e400a053da983b84b))

## [0.9.1](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/judge-dispatch@0.9.0...judge-dispatch@0.9.1) (2026-11-12)


### Bug Fixes

* **judge-dispatch:** route tasks given as steps and treat a blank model as none ([9f85ac8](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/9f85ac849842e209bfe7b809a78477955a3f360e))
* support OMP 18.19.0 and make it the minimum version ([4a28fae](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/4a28faeaf11f675a9f1a3bf7b53cb0b8f30a1939))

## [0.9.0](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/judge-dispatch@0.8.3...judge-dispatch@0.9.0) (2026-11-11)


### Features

* **judge-dispatch:** drop agent@model pins in favor of OMP's per-call model field ([caa473e](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/caa473eb987650a2bfa96a00995c6553d3c92ed9))

## [0.8.3](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/judge-dispatch@0.8.2...judge-dispatch@0.8.3) (2026-11-06)


### Bug Fixes

* **judge-dispatch:** read background task outcomes from the settled job row ([7101b5a](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/7101b5a16c697ba60d3323abcfa2015d8ad47f5c))
* **judge-dispatch:** respect the session cost cap, file-backed tasks and per-item models ([2751bb2](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/2751bb2dcafc02adec6aa8fe024a7a47a8178430))
* raise supported OMP floor to 18.17.0 ([e0835f9](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/e0835f9b202187b0e86bb238ae21ece096e77e34))

## [0.8.2](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/judge-dispatch@0.8.1...judge-dispatch@0.8.2) (2026-10-28)


### Bug Fixes

* raise supported OMP floor to 18.12.0 ([3275e64](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/3275e64673fd98f76bf3cdc7a47750b5c2cf48b5))

## [0.8.1](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/judge-dispatch@0.8.0...judge-dispatch@0.8.1) (2026-10-21)


### Bug Fixes

* **judge-dispatch:** keep the bundled seance agent out of routing and refuse seance pins ([31f4d91](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/31f4d91931206fcf2a56ffae9c24857d30cfb942))

## [0.8.0](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/judge-dispatch@0.7.1...judge-dispatch@0.8.0) (2026-10-16)


### Features

* **judge-dispatch:** let the judge classify only and map difficulty to configured model tiers and thinking steps ([42457ed](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/42457ede3b5f5494abb92a2110f5b0739b5dbe67))

## [0.7.1](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/judge-dispatch@0.7.0...judge-dispatch@0.7.1) (2026-10-14)


### Bug Fixes

* raise supported OMP floor to 18.10.4 ([9bdda2e](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/9bdda2ea3a1c547f8cd3447439819654ba448182))

## [0.7.0](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/judge-dispatch@0.6.1...judge-dispatch@0.7.0) (2026-10-11)


### Features

* **judge-dispatch:** pin one task's model role or model by writing its agent as `<agent>@<role>` or `<agent>@<provider>/<model>`; the pin skips judge model selection, keeps agent and effort routing, and refuses the call instead of falling back to the agent's own model ([ee64dc8](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/ee64dc83d05d292c111670cf940aa6c6e2b1025b), [c357bd8](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/c357bd80e12bb996319ab70bd526ba72251d616c))

## [0.6.1](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/judge-dispatch@0.6.0...judge-dispatch@0.6.1) (2026-10-10)


### Bug Fixes

* **judge-dispatch:** keep a model the task call pins instead of rerouting it ([45b8736](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/45b8736a5beb752e8f97dc5450d61e1424608295))
* raise supported OMP floor to 18.5.1 ([217da70](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/217da70c138e3a5bd0ccaa0f7e1b3fb03b7d1b0f))

## [0.6.0](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/judge-dispatch@0.5.1...judge-dispatch@0.6.0) (2026-10-06)


### Features

* **judge-dispatch:** split agent routing from model selection and pick models from the flattened pool ([8797b60](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/8797b604894503b08a07c03ecb1f9897647b5567))

## [0.5.1](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/judge-dispatch@0.5.0...judge-dispatch@0.5.1) (2026-10-04)


### Bug Fixes

* raise supported OMP floor to 18.3.5 ([3872df5](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/3872df5c97904b74f5e42a35d9c79efdb881ff64))

## [0.5.0](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/judge-dispatch@0.4.0...judge-dispatch@0.5.0) (2026-09-30)


### Features

* **judge-dispatch:** show an immediate status line for every routed task call ([17dfcf6](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/17dfcf65ecd9f68a63bffa1de887360e8447852c))

## [0.4.0](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/judge-dispatch@0.3.0...judge-dispatch@0.4.0) (2026-09-30)


### Features

* **judge-dispatch:** show routing progress and record changed routes ([243246d](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/243246df732169d618868fe6dd91c45b67c8f728))

## [0.3.0](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/judge-dispatch@0.2.1...judge-dispatch@0.3.0) (2026-09-30)


### Features

* **judge-dispatch:** pick spawn models by task difficulty, intelligence and price with modelBudget ([822ed07](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/822ed07119ea83baacad76de0bb6d1bce516faa3))

## [0.2.1](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/judge-dispatch@0.2.0...judge-dispatch@0.2.1) (2026-09-28)


### Bug Fixes

* **judge-dispatch:** preserve workflow and read-only routing ([a5de3cc](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/a5de3ccaa4cb4c4321f96568739b992d254eae27))

## [0.2.0](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/judge-dispatch@0.1.1...judge-dispatch@0.2.0) (2026-09-28)


### Features

* **judge-dispatch:** drop the enhanced routing mode and its integrationMode setting ([7a566c6](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/7a566c6da4f4e5628a2320f8bbf1818786e25fa3))
* **judge-dispatch:** let the judge set task thinking effort ([2d110d9](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/2d110d9063ac9d65b64e09b6471b15d15b9b8d17))

## [0.1.1](https://github.com/TheOrdinaryWow/wows-omp-plugins/compare/judge-dispatch@0.1.0...judge-dispatch@0.1.1) (2026-09-28)


### Bug Fixes

* **judge-dispatch:** leave reserved audit agents out of routing ([3573758](https://github.com/TheOrdinaryWow/wows-omp-plugins/commit/35737582475280464ba6f7f20c10d361bfafad5b))
