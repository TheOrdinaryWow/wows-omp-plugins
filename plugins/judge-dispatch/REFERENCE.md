# judge-dispatch reference

English | [简体中文](REFERENCE.zh.md)

## Agent discovery

Candidates come from the agent list in the live `task` tool description. If that list is missing, unreadable or empty, the plugin skips judgment. The `task` tool revalidates any agent name the plugin writes.

Before asking the judge, the plugin checks that each replacement covers every tool in the requested agent's `AgentDefinition.tools`. A candidate with no `tools` list covers only built-ins that OMP can give to a subagent by default. This excludes `checkpoint`, `rewind`, `manage_skill` and `learn`, which require an explicit list even when enabled. It also excludes extension tools because the tool metadata available to the plugin does not tell it which extensions' tools are active by default in the child. If the requested agent has no list, this check leaves all otherwise eligible replacements available. An empty list declares zero tools.

For both the requested agent and its replacements, the plugin expands `exec` to `bash` plus `eval` when either eval backend is enabled.

When the child reaches `task.maxRecursionDepth`, OMP removes `task` and the `spawns` grant. The plugin leaves both out of the comparison for every candidate. A limit of `-1` allows unlimited depth.

When the child's depth allows delegation, a request that lists `task` also needs a usable `spawns` grant. A wildcard qualifies, as does a named grant that includes a discovered, enabled agent other than the one blocked by `PI_BLOCKED_AGENT`. OMP discovery supplies the implicit wildcard when an agent lists `task` and omits `spawns`.

The plugin uses OMP's read-only classification after removing tools blocked by the depth cap. If the cap empties an explicit tool list, the plugin also treats that agent as read-only. A read-only request can only switch to an agent with read-only tools and no `spawns` grant. When the child's depth allows delegation, even a grant without a reachable target rules out a replacement. The requested agent remains an option, so one eligible replacement is enough for the judge to make a choice.

The plugin uses the `agent` value OMP delivers to `tool_call` after validation, including when OMP fills in the default. A rewrite can carry that value forward. If the validated item still has no `agent`, the plugin looks for the default in the live tool description and leaves the call as received if it cannot identify one. The resolved default follows the same authority rule and supplies the starting configuration for tiers and thinking steps.

Model agents you tag in a session, such as `m1`, are reserved for explicit use. The plugin skips judgments, tiers, thinking steps and retry records for these agents and excludes them from automatic routing. If an installed agent has the same name, OMP resolves that agent first and the ordinary routing rules apply.

The judge rates difficulty, even when only one agent type is eligible, as long as the rating can change something: `judgeEffort` is on and the item sets no `effort`, or `modelTiers` has an entry for the final agent. When only some candidates have tiers, the plugin first chooses the agent and asks for difficulty only if that agent has a tier.

## Model tiers

`modelTiers` is a comma-separated list of `[<agent>.]<routine|demanding>=<selector>` entries. A malformed or repeated entry, or a `standard` entry, invalidates the whole setting, and the plugin then keeps every call as requested. For the agent a task finally runs as, the plugin looks up `<agent>.<difficulty>` first and `<difficulty>` second.

A tier expands like this:

- `@<role>`: the expanded `modelRoles[role]` selectors, followed by `retry.fallbackChains[role]`, or by the `default` chain if the role has no entry.
- `provider/model[:level]`: that selector, followed by the `default` chain.

At `tool_call` the plugin checks the tier against scoped OMP settings and enabled models: the role must exist, the chain must be a list of selectors without provider wildcards, and some enabled model must resolve. A tier that fails a check keeps the agent's model and names the reason in the status line. A tier changes nothing only when its first resolving model is the one the agent's own selectors resolve to and it runs at the same thinking level (a selector's explicit `:level`, else the agent's `thinkingLevel`); then a thinking step may still apply. A tier that names the agent's own model at another level applies that level, and no step follows. A tier that resolves to a single selector with no chain of its own is not refused; OMP retries it on the agent's own role chain, which falls back towards the agent's model.

## Thinking steps

OMP picks a child's thinking level in this order: the task's `effort`, then an explicit `:level` suffix on the selector the model resolved from, then the agent definition's `thinkingLevel`. `effort` (`lo`, `med`, `hi`) maps onto the lowest, middle or highest level the model supports, so writing it would flatten a curated level such as an agent's `xhigh`. The plugin never writes `effort`.

With `judgeEffort` on and no `effort` on the item, the plugin computes the step as follows:

1. The baseline is the level OMP would use without `effort`: the `:level` of the first selector that resolves to an enabled model, or else the agent's `thinkingLevel`. No baseline, `auto`, `inherit` and `off` mean no step.
2. The baseline is clamped to the model's supported levels, as OMP does when it applies a level.
3. A routine rating moves one supported level down, a demanding rating one supported level up. There is no step below the lowest supported level or above the highest, so a step never reaches `off`.
4. The result is clamped to `task.maxEffort`. The longest case-insensitive `task.maxEffortByModel` pattern that occurs in the resolved model's `provider/id` can lower that ceiling. A step up that the ceiling would cancel is dropped. Steps only use reasoning depths, so an explicit `persistent` stays as configured and no step can select it.

The ordering and the supported levels come from OMP's own thinking helpers and the model registry. At spawn, the plugin adds or replaces the resolving selector's `:level` suffix and leaves the selector itself and the other patterns as they were. OMP treats that suffix as explicit, so it wins over the agent's `thinkingLevel`. When a tier swaps the model, no step applies.

## Retry and escalation records

The parent retries a task by passing its original name as `name`. For an unnamed task, it passes the host-allocated child ID. The plugin uses the whole name or ID as the retry key, so `Lane-1` and `Lane-2` stay separate. Two outcomes can raise the next dispatch.

- Escalation: the first non-empty line of a child's final output is exactly `ESCALATE: deep-high`. The next dispatch counts as `demanding`.
- A child ends aborted, with a nonzero exit, or with an error after it ran with a routine tier or a step down. The next dispatch counts as `standard`.

The `task` call's `tool_execution_end` details identify synchronous results by item position. If the call ends in error, a synchronous item with no result row counts as failed if its spawn received a routine tier or a thinking step down. Sibling result rows describe their own items. For a background child, the plugin binds the parent session's job by child ID and dispatch time on the first `tool_execution_update` that identifies it, or at the end of the call if the first identifying frame is the result. At settlement it reads the job's terminal status and the `<output>` or `<preview>` block in its `<task-result>` text. Retry records cover tasks eligible for routing.

For unnamed tasks, the plugin gets the allocated ID from progress, a result row, or the background job. A synchronous spawn can emit `before_subagent_spawn` before OMP allocates its child ID. Its `spawnKey` can be a caller label or a synthetic `<parentToolCallId>:<itemIndex>` value. Background spawns can already have an allocated ID at that point. The plugin uses the ID from progress, results or jobs in either case. If a synchronous call fails before any event reports an allocated ID, there is no ID-keyed retry record.

The next eligible dispatch under that name keeps the requested agent, skips the judge and uses the recorded difficulty for tiers and thinking steps. Returning that raised route consumes the record. Calls that bypass routing, time out or fail open leave the record available for a later dispatch. Up to 256 retry records are kept, oldest first out.

## From decision to spawn

OMP's `before_subagent_spawn` event identifies a `task` item by `parentToolCallId` and `itemIndex`. A flat call uses index `0`. Equal task names, host-generated labels and allocation suffixes do not affect the lookup.

The expected agent and starting model must still match at spawn, and a recalculated thinking step must still land on the same level. OMP shows the routing note next to the child's resolved model when the change applies.

A rewrite changes only `agent` when `routeAgent` is on. Task names are passed through as supplied.

### Known limitations

- A direct SDK call stopped by another extension or rejected before execution may never emit `tool_execution_end`. Direct calls that omit the end event can also miss a synchronous retry raise.
- The plugin keeps at most 256 dispatch records per session and drops the oldest on overflow. Dropping a record can skip that call's spawn adjustment or lose the outcome needed to raise its retry.
- An SDK session with a private agent registry and its own extension roots can resolve an agent name to a different definition than judge-dispatch sees. The plugin's tool and authority checks can therefore disagree with the permissions of the agent OMP actually spawns.
- If an agent definition changes while a judgment is in flight, OMP uses the updated definition when it spawns the agent.
- An SDK caller that reuses a tool call ID while its previous call is still live can overwrite the dispatch record and confuse the correlation of later events.
- Two overlapping retries under the same name can both use one escalation if they read the record before either consumes it.
- Background failures in SDK sessions with a private agent registry are not remembered for retry. The plugin looks up the parent session in the global registry to find its background jobs.

When a spawn adjustment is skipped, the task uses OMP's model and thinking settings for the selected agent. The same agent-authority rules govern that selection.

## Native per-item models and staged tasks

With OMP's `task.perCallModel` setting on, a task item can carry its own `model`. The plugin leaves such an item's agent, selector and effort exactly as written: no agent judgment, no difficulty question, tier, thinking step or retry raise, and a same-named pending spawn decision from another dispatch cannot apply to it.

A `model` that is blank or an empty list counts as no model, as it does for OMP, so that item is routed normally.

With `task.steps` on, an item may give its assignment as `steps`, an ordered list of stages, instead of `task`. Each item must have exactly one of the two. The judge reads the stages together as one numbered list, and the `steps` array is passed through untouched.

Routing judgments resolve the current local session and pass its cost gate to `resolveJudge`, so they count toward `session.maxCost` and are refused once the cap is reached; usage is still journaled. Without a local session the plugin judges as before.

## Timeouts and failure

Routing gives up after eight seconds and always finishes at least one second before the session's tool-call handler timeout. If no time is left, it skips routing. Requests, credentials and usage journaling go through OMP's `judge` role; the plugin stores no keys and does not touch the process environment.

## Without the terminal UI

Routing, thinking steps and tiers work the same in RPC, ACP editors, the SDK and headless runs. RPC clients receive the working message and status line as notification frames; ACP editors may only log them. Without a UI the indicators are skipped. The plugin has no dialogs or commands.

Children started through `eval.agent()` or `workpool()` are not routed, because OMP's `before_subagent_spawn` hook can change a child's model but not its agent type.

## State

The plugin saves no routing state in the session and publishes no plugin-state snapshot. Pending tiers and thinking steps, and retry and escalation records, live only in the current process; they are lost on restart. Stored settings the manifest no longer declares are ignored, with a warning once per session that points to `modelTiers`. Older transcript records render as structured route cards and are filtered from model context. Records from 0.4.0 and earlier did not store provider/model or child identities, so their cards cannot link to a child.
