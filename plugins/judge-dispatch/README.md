<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/TheOrdinaryWow/wows-omp-plugins/main/.github/banners/judge-dispatch-dark.png">
  <img alt="judge-dispatch" src="https://raw.githubusercontent.com/TheOrdinaryWow/wows-omp-plugins/main/.github/banners/judge-dispatch-light.png">
</picture>

# judge-dispatch

English | [简体中文](README.zh.md)

> A second opinion on every subagent: a judge model checks which kind of agent should do the task and how hard it is, and your settings decide what that changes.

When the agent hands a task to a subagent, it picks which agent type does the work (`task`, `explore`, `deep-low` and so on), and that choice is not always right. With this plugin, OMP's judge model looks at each task first. It can switch the agent type to a better fit, and it can rate the task `routine`, `standard` or `demanding`. You decide what the rating does: run easy tasks with less thinking and hard ones with more, or send them to models you pick. The judge never picks a model itself. When it is unsure, the task runs exactly as the agent asked.

## Install

```bash
omp plugin install judge-dispatch@wows-omp-plugins
```

You need OMP 19.6.0 or newer. Restart the session after installing. Automatic routing needs a judgment model behind OMP's `judge` role (see below).

## Quick start

The plugin uses whatever model OMP's `judge` role points to. That has to be a judgment model, such as TypeSafe's Jev or an OpenRouter decision model, because the plugin relies on the confidence score those models return. An ordinary chat model will not do.

The quickest setup is a TypeSafe login, which points the `judge` role at Jev by default:

```bash
omp            # then run: /login typesafe
# or, before OMP starts:
export TYPESAFE_API_KEY="your-typesafe-api-key"
```

To use another judgment model, assign it to the `judge` role in your OMP configuration. If the role points to a chat model, a local model or a model without credentials, the plugin keeps every task as requested and warns once per session.

Once it works, every routed task shows a dim status line:

```text
judge-dispatch  #1 explore → task (0.87) ; #2 task kept (0.93) · thinking medium → high (0.92) ; #3 ultrabrain kept (0.95) · model openai/gpt-6.1 → @slow (0.88)
```

Here task 1 was moved from `explore` to `task`, task 2 kept its agent but thinks harder, and task 3 runs on the `@slow` model role. The numbers are the judge's confidence.

By default the plugin only switches agent types. To let the difficulty rating change thinking levels or models, turn on `judgeEffort` or set `modelTiers` (see [Settings](#settings)).

## Usage

### Picking the right agent

The judge looks at the task and the agents available in your session, and switches agents when another one clearly fits the task better. If the requested agent lists its tools, a replacement must offer all of them. For a read-only request, the replacement must also be read-only and unable to start subagents. These rules also apply when OMP uses the default agent. Set `routeAgent` to `false` to turn off agent switching.

The following tasks run with their requested agent, model and thinking level.

- Tasks for other plugins' workflow agents. This includes audit-goal's `audit-*` and omo-prometheus's `metis`, `momus` and `oracle`. These agents are also excluded from automatic routing.
- Tasks that name a model you tagged in the session, such as `m1`. The plugin also keeps these tags out of automatic routing.
- Tasks whose requested or default agent the plugin cannot identify.
- Tasks that already name their own model in OMP's per-task `model` field.
- Tasks during omo-prometheus plan execution, where the approved plan sets the routes.

Subagents started from `eval` scripts are not routed at all.

### How hard is a task

The judge rates how open the problem is, not how much work it is: `routine` when the fix or the steps are already known, `standard` for ordinary work whose approach is mostly clear, and `demanding` when the cause or the design is still open. It only asks for a rating when the answer would change something, that is, when `judgeEffort` is on or a tier is configured for the agent. A rating the judge is not confident about counts as `standard`, which changes nothing.

### Adjust thinking by difficulty

With `judgeEffort` on, a `routine` task thinks one level less and a `demanding` task one level more than the agent normally would. The starting point is the agent's own configured level.

- An agent with no fixed level (none, `auto`, `inherit` or `off`) is left alone.
- The step stays within the levels the model supports, so it never turns thinking off and does nothing at either end.
- A step up never goes past OMP's task effort ceiling for the model that runs the task: `task.maxEffort`, which `task.maxEffortByModel` can lower for particular models.
- A step never moves a task into or out of `persistent` thinking; a `persistent` setting stays as it is.
- A task that already sets its own `effort` keeps it.

### Run easy or hard tasks on other models

`modelTiers` says which model runs `routine` and which runs `demanding` tasks:

```text
routine=@smol,demanding=@slow,ultrabrain.demanding=openai/gpt-6.1:xhigh
```

Each comma-separated entry is `[<agent>.]<routine|demanding>=<model>`, where the model is a model role such as `@smol` or one model such as `provider/model[:level]`. An entry for one agent (`ultrabrain.demanding=…`) wins over the entry for all agents. `standard` tasks always run on the agent's own model.

A tier uses its model role's fallback models if the first one is unavailable. When a tier applies, the plugin skips the thinking step. The task's `effort` takes priority over the tier's `:level`. If a tier cannot be used, for example because the role does not exist or the model has no credentials, the task keeps the agent's model and the status line says why. A tier never blocks a task.

### Retry or escalate a task

To retry a task, use its original name. If the task was unnamed, use the child ID that OMP shows. The plugin raises the next attempt in two cases, for both foreground and background tasks.

- If a subagent's answer starts with the line `ESCALATE: deep-high`, the next attempt counts as `demanding`.
- If a subagent fails on a route the plugin made easier (a `routine` tier or less thinking), the next attempt counts as `standard` and runs on the agent's own model and level.

The raised attempt keeps the agent that was asked for and is not judged again. The status line shows `escalated to demanding after ESCALATE: deep-high` or `raised to standard after a failed lowered run`. These records last until OMP restarts.

### Run one task on another model

OMP can run one task on a model you pick. Turn on its per-call model setting in your own OMP settings, not the project's: set `task.perCallModel` to `on`. The agent then writes that one task's `model` field as an exact `provider/model-id`, with an optional `:level` for thinking. Only models you have already set up can be used: a chat role in your `modelRoles`, the selected agent's own model, or the model the session is using. If you set `task.perCallModelAllow`, the model must also be on that list. OMP refuses any other model.

judge-dispatch leaves a task that has a `model` exactly as written. It does not judge the agent, ask about difficulty, or change the model or thinking level.

The old `agent@role` form is gone. OMP now rejects a name such as `deep-low@abliterated` as an unknown agent.

### What you see

While the judge works, the status reads `judge-dispatch: routing N tasks…`. Each routed call then shows the agent, any thinking or model change, and the judge's confidence for each decision. When the plugin keeps a task as requested, the status may show a reason such as `no confident choice`, `user-tagged model agent` or `unknown default agent`.

The status line is only for you. It is not sent to the model and not saved, so it does not come back after `/resume`. Set `indicator` to `false` to hide it.

### What the judge sees

A judgment request contains the task's instructions, its description of how open the problem is, the shared context of the call (unless you turn `includeSharedContext` off), the requested agent, and a short description of each available agent. It never contains your models, prices, the conversation or the system prompt.

Judge requests count toward your session's cost limit (`session.maxCost`) and its usage, like any other judgment in OMP.

### When the judge is not available

If the judge is missing, unsure, rejects its credentials or cannot be reached, the task runs with its original agent, thinking level and model. Nothing is blocked. The plugin gives up after eight seconds.

## Settings

Change a setting for your user:

```bash
omp plugin config set wows-omp-plugin-judge-dispatch judgeEffort true
omp plugin config set wows-omp-plugin-judge-dispatch modelTiers "routine=@smol,demanding=@slow"
omp plugin config list wows-omp-plugin-judge-dispatch
```

To change a setting for one project only, add it to `.omp/plugin-overrides.json` in that project:

```json
{ "settings": { "wows-omp-plugin-judge-dispatch": { "judgeEffort": true } } }
```

Settings are read on every task, so changes apply right away. If a value is invalid, such as a malformed `modelTiers` entry, the plugin keeps every task as requested and logs a warning.

| Setting | Default | What it changes |
| --- | --- | --- |
| `routeAgent` | `true` | Lets the judge switch a task to a better-fitting agent type. |
| `judgeEffort` | `false` | Gives routine tasks one level less thinking and demanding tasks one level more. |
| `modelTiers` | empty | Which models run routine and demanding tasks, as `[<agent>.]<routine\|demanding>=<@role or provider/model[:level]>` entries separated by commas. Empty means every task uses its agent's model. |
| `minimumConfidence` | `0.70` | How sure the judge must be (0 to 1) before the plugin switches an agent or acts on a difficulty rating. Higher means fewer changes. |
| `includeSharedContext` | `true` | Whether the judge also sees the shared context of a `task` call, in addition to each task's instructions. |
| `indicator` | `true` | Shows the status message and status line. Routing works the same either way. |

## Working with other plugins

- **audit-goal**: its reviewer and fixer agents are never rerouted.
- **omo-prometheus**: `metis`, `momus` and `oracle` are never rerouted, and nothing is rerouted while an approved plan is being carried out. Routing resumes once the plan is done or you are planning again.
- **omo-toolkit**: its `deep-low` agent answers `ESCALATE: deep-high` when it hits a decision it cannot settle. Sent again under the same name, the task counts as demanding.

## Known limitations

- Subagents started from `eval` scripts (`agent()`, `workpool()`) are not routed.
- When the agent makes several `task` calls in one turn, OMP may show only the last status line.
- Two retries started at the same time under the same name can both use the same retry record.
- If you edit an agent while judge-dispatch is routing a task, that task can start with the updated definition.
- Retry and escalation records are lost when OMP restarts, and only a retry under the same name finds them.
- The thinking step needs OMP to know which thinking levels a model supports. A model without that information keeps its level.

## More details

[REFERENCE.md](REFERENCE.md) covers how tiers expand into model lists, the exact thinking-step rules, retry and escalation records, how decisions reach the subagent, timeouts, and SDK-specific limitations.

## License

MIT.
