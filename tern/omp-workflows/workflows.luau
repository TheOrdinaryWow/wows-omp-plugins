--!strict

export type Object = { [string]: unknown }
export type Detail = { label: string, value: string }
export type Workflow = {
	label: string,
	summary: string,
	priority: number,
	details: { Detail },
	hidden: number?,
}

type Projector = (Object) -> Workflow?
type Source = { plugin: string, kind: string, project: Projector }

local function object(value: unknown): Object
	return if type(value) == "table" then value :: Object else {}
end

local function text(value: unknown, fallback: string?, maxBytes: number?): string
	if type(value) ~= "string" or value == "" then
		return fallback or ""
	end
	local limit = maxBytes or 240
	local cutoff = if #value > limit then utf8.offset(value, 0, limit + 1) else nil
	return (string.gsub(if cutoff then string.sub(value, 1, cutoff - 1) .. "…" else value, "%c+", " "))
end

local function words(value: unknown): string
	local label = text(value):gsub("[-_]", " ")
	return (label:gsub("^%l", string.upper))
end

local function count(value: unknown): number
	return if type(value) == "number" and value >= 0 and value < 1e9 then math.floor(value) else 0
end

local function add(details: { Detail }, label: string, value: string)
	if value ~= "" then
		table.insert(details, { label = label, value = value })
	end
end

local function rows(
	view: Workflow,
	value: unknown,
	label: (Object) -> string,
	detail: (Object) -> string,
	first: ((Object) -> boolean)?
)
	if type(value) ~= "table" then
		return
	end
	local entries = value :: { unknown }
	local shown = 0
	local limit = 100
	local function append(prioritized: boolean)
		for _, entry in entries do
			if shown == limit then
				break
			end
			local row = object(entry)
			if (first ~= nil and first(row)) == prioritized then
				add(view.details, label(row), detail(row))
				shown += 1
			end
		end
	end
	if first then
		append(true)
	end
	append(false)
	view.hidden = (view.hidden or 0) + math.max(0, #entries - shown)
end

local function heading(row: Object): string
	return text(row.id, "") .. "  " .. text(row.title, "Untitled")
end

local function parts(values: { string }): string
	local shown = {}
	for _, value in values do
		if value ~= "" then
			table.insert(shown, value)
		end
	end
	return table.concat(shown, " · ")
end

local function prometheus(state: Object): Workflow?
	if state.phase == "planning" or state.phase == "awaiting-approval" then
		local details = {}
		add(details, "Proposal", text(state.planFilePath))
		return {
			label = "Prometheus",
			summary = if state.phase == "planning" then "Drafting plan" else "Plan ready for review",
			priority = 3,
			details = details,
		}
	end
	if state.phase ~= "executing" then
		return nil
	end
	local atlas = object(state.atlas)
	local summary = words(atlas.status)
	if type(atlas.total) == "number" then
		summary = `{count(atlas.done)}/{count(atlas.total)} complete`
	end
	local view = {
		label = "Atlas",
		summary = if text(atlas.paused) ~= "" then "Paused" else text(summary, "Preparing execution"),
		priority = 1,
		details = {} :: { Detail },
	}
	add(view.details, "Plan", text(atlas.name, text(atlas.planId)))
	add(view.details, "Pause reason", text(atlas.paused))
	if type(atlas.runningChildren) == "number" then
		add(view.details, "Running agents", tostring(count(atlas.runningChildren)))
	end
	if count(atlas.deferred) > 0 then
		add(view.details, "Deferred findings", tostring(count(atlas.deferred)))
	end
	rows(view, atlas.rows, heading, function(row)
		local child = object(row.child)
		return parts({ words(row.status), words(row.kind), text(child.currentTool) })
	end, function(row)
		return row.status == "in_progress" or row.status == "blocked"
	end)
	return view
end

local function ultrawork(state: Object): Workflow?
	if type(state.loop) == "table" then
		local loop = object(state.loop)
		local goal = object(loop.activeGoal)
		local view = {
			label = "ulw-loop",
			summary = parts({ words(loop.status), `{count(loop.completedGoals)}/{count(loop.totalGoals)} goals` }),
			priority = 1,
			details = {} :: { Detail },
		}
		add(view.details, "Objective", text(loop.objective))
		if type(loop.activeGoal) == "table" then
			add(view.details, "Active goal", parts({ heading(goal), words(goal.status) }))
			rows(view, goal.criteria, heading, function(row)
				return words(row.status)
			end)
		end
		return view
	end
	if state.mode ~= true and state.armed ~= true then
		return nil
	end
	return {
		label = "Ultrawork",
		summary = if state.armed == true then "Directive armed" else "Mode on",
		priority = 6,
		details = {},
	}
end

local function audit(state: Object): Workflow?
	local status = words(state.status)
	if status == "" then
		return nil
	end
	local history = if type(state.rounds) == "table" then state.rounds :: { unknown } else {}
	local last = object(history[#history])
	local round = if type(last.index) == "number" then count(last.index) else #history
	local roundLabel = if type(state.maxRounds) == "number"
		then `Round {round}/{count(state.maxRounds)}`
		else `Round {round}`
	local summary = if state.status == "awaiting-limit-decision" then "Round limit reached" else status
	local view = {
		label = "Audit",
		summary = parts({
			if state.ended == true then "Ended" elseif state.status == "running" then "" else summary,
			if #history > 0 then roundLabel else if state.status == "running" then "Before first round" else "",
		}),
		priority = if state.ended == true then 5 else 2,
		details = {} :: { Detail },
	}
	add(view.details, "Target", text(state.target))
	add(view.details, "Result", status)
	add(view.details, "Conclusion", text(object(state.conclusion).reason, text(state.stopReason)))
	local findings = object(state.openFindings)
	local counts = object(findings.counts)
	if type(findings.counts) == "table" then
		add(
			view.details,
			"Open findings",
			`{count(counts.critical)} critical · {count(counts.major)} major · {count(counts.minor)} minor · {count(
				counts.picky
			)} picky`
		)
	end
	rows(view, findings.items, function(row)
		return parts({ text(row.id), words(row.severity) })
	end, function(row)
		return text(row.summary)
	end, function(row)
		return row.severity == "critical" or row.severity == "major"
	end)
	return view
end

local function roadmap(state: Object): Workflow?
	local active = object(state.activeRound)
	local bound = text(state.boundStage)
	local view = {
		label = "Roadmap",
		summary = if bound ~= "" then bound .. " active" else text(active.title, "No active round"),
		priority = if bound ~= "" then 3 else 5,
		details = {} :: { Detail },
	}
	add(view.details, "Project", text(state.project))
	add(view.details, "Current round", text(active.title))
	add(view.details, "Target", parts({ text(active.target), if active.overdue == true then "Overdue" else "" }))
	if type(state.openTodos) == "table" then
		add(view.details, "Open TODOs", tostring(count(object(state.openTodos).total)))
	end
	rows(view, state.stages, heading, function(row)
		return parts({
			if row.startable == true then "Ready" else words(row.status),
			text(row.target),
			if row.overdue == true then "Overdue" else "",
		})
	end, function(row)
		return row.status == "active" or row.startable == true
	end)
	rows(view, state.plannedRounds, heading, function(row)
		return parts({ "Planned round", text(row.target) })
	end)
	return view
end

local function adr(state: Object): Workflow?
	local counts = object(state.counts)
	local proposed = count(counts.proposed)
	local view = {
		label = "Decisions",
		summary = if proposed > 0 then `{proposed} proposed` else `{count(counts.accepted)} accepted`,
		priority = if proposed > 0 then 4 else 6,
		details = {} :: { Detail },
	}
	add(view.details, "Repository", text(state.repoRoot))
	if count(state.legacyFiles) > 0 then
		add(view.details, "Legacy files", tostring(count(state.legacyFiles)))
	end
	rows(view, state.records, heading, function(row)
		return parts({
			words(row.status),
			text(row.date),
			text(row.stage),
			if type(row.superseded_by) == "string" then "Replaced by " .. text(row.superseded_by) else "",
		})
	end, function(row)
		return row.status == "proposed"
	end)
	return view
end

local sources: { Source } = {
	{ plugin = "omo-prometheus", kind = "omo-prometheus/state", project = prometheus },
	{ plugin = "omo-ultrawork", kind = "omo-ultrawork/mode", project = ultrawork },
	{ plugin = "audit-goal", kind = "audit-goal/audit", project = audit },
	{ plugin = "roadmap", kind = "roadmap/status", project = roadmap },
	{ plugin = "adr", kind = "adr/status", project = adr },
}

return { object = object, text = text, sources = sources }
