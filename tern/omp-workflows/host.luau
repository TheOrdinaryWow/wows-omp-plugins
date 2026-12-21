--!strict

local workflows = require("./workflows")
local ui = tern.ui

type Workflow = workflows.Workflow
type Pane = {
	id: number,
	title: string,
	cwd: string,
	session: string,
	workflows: { Workflow },
}
type Candidate = { pane: Pane, updatedAt: string, tied: boolean }
type Scan = {
	directory: string,
	sessions: { string },
	live: { [string]: PaneInfo },
	candidates: { [number]: Candidate },
	cursor: number,
}
type Selection = { pane: number, session: string, label: string }
type Dashboard = {
	page: number,
	detailPage: number,
	selected: Selection?,
	cursor: string?,
	rows: { string },
	reveal: ("start" | "nearest")?,
}

local panes: { Pane } = {}
local dashboardContexts: { [number]: BlockCx } = {}
local signature = ""
local widget: WidgetView = { text = "0 workflow panes" }
local root: string? = nil
local scan: Scan? = nil
local interval = 1500
local pageSize = 6
local detailPageSize = 16

local function absolute(value: string?): string?
	if value and (value:sub(1, 1) == "/" or value:match("^%a:[\\/]") or value:sub(1, 2) == "\\\\") then
		return (value:gsub("[\\/]+$", ""))
	end
	return nil
end

local function refresh(nextPanes: { Pane }): boolean
	local nextSignature = tern.json.encode(nextPanes)
	if nextSignature == signature then
		return false
	end
	panes, signature = nextPanes, nextSignature
	local mostRelevant: Workflow? = nil
	for _, pane in panes do
		for _, workflow in pane.workflows do
			if not mostRelevant or workflow.priority < mostRelevant.priority then
				mostRelevant = workflow
			end
		end
	end
	local label = if #panes == 1 then "1 workflow pane" else `{#panes} workflow panes`
	widget = if mostRelevant
		then {
			text = `{label} · {mostRelevant.label} {workflows.text(mostRelevant.summary, nil, 32)}`,
			title = "Open Workflow Dashboard from the command palette for details.",
		}
		else { text = label }
	tern.chrome.refresh()
	for _, cx in dashboardContexts do
		cx:render()
	end
	return true
end

local function readEnvelope(file: string): workflows.Object?
	local read, content = pcall(tern.fs.read, file, 512 * 1024)
	if not read then
		return nil
	end
	local parsed, value = pcall(tern.json.decode, content)
	return if parsed then workflows.object(value) else nil
end

local function scanSession(current: Scan, session: string)
	if #session > 128 or not session:match("^[%w][%w_.-]*$") then
		return
	end
	local candidates: { [number]: Candidate } = {}
	for _, source in workflows.sources do
		local envelope = readEnvelope(`{current.directory}/{session}/{source.plugin}.json`)
		if
			not envelope
			or envelope.schema ~= "wows-omp-plugins/plugin-state"
			or envelope.version ~= 1
			or envelope.plugin ~= source.plugin
			or envelope.sessionId ~= session
		then
			continue
		end
		local paneKey = workflows.object(envelope.tern).pane
		local info = if type(paneKey) == "string" then current.live[paneKey] else nil
		local updatedAt = envelope.updatedAt
		if
			not info
			or type(updatedAt) ~= "string"
			or not updatedAt:match("^%d%d%d%d%-%d%d%-%d%dT%d%d:%d%d:%d%d%.%d%d%dZ$")
		then
			continue
		end
		local state = workflows.object(envelope.state)
		if envelope.state ~= nil and (state.kind ~= source.kind or state.version ~= 1) then
			continue
		end
		local candidate = candidates[info.pane]
		if not candidate then
			candidate = {
				pane = {
					id = info.pane,
					title = workflows.text(info.title, "Untitled pane"),
					cwd = workflows.text(info.cwd),
					session = session,
					workflows = {},
				},
				updatedAt = updatedAt,
				tied = false,
			}
			candidates[info.pane] = candidate
		elseif candidate.updatedAt < updatedAt then
			candidate.updatedAt = updatedAt
		end
		local workflow = if state.kind then source.project(state) else nil
		if workflow then
			table.insert(candidate.pane.workflows, workflow)
		end
	end
	for id, candidate in candidates do
		local chosen = current.candidates[id]
		if not chosen or chosen.updatedAt < candidate.updatedAt then
			current.candidates[id] = candidate
		elseif chosen.updatedAt == candidate.updatedAt then
			chosen.tied = true
		end
	end
end

local function finish(current: Scan): { Pane }
	local result = {}
	for _, entry in current.candidates do
		if not entry.tied and #entry.pane.workflows > 0 then
			table.insert(result, entry.pane)
		end
	end
	table.sort(result, function(a, b)
		return a.id < b.id
	end)
	return result
end

local function startScan(): Scan?
	if root == nil then
		return nil
	end
	local live = {}
	for _, pane in tern.pane.list() do
		if pane.program ~= "omp-workflows.dashboard" then
			live[tostring(pane.pane)] = pane
		end
	end
	if not next(live) then
		return nil
	end
	local directory = root .. "/plugin-state"
	local listed, sessions = pcall(tern.fs.list, directory)
	if not listed or #sessions == 0 then
		return nil
	end
	return { directory = directory, sessions = sessions, live = live, candidates = {}, cursor = 1 }
end

local function poll()
	local current = scan or startScan()
	if current then
		local untilTime = os.clock() + 0.04
		for index = current.cursor, math.min(current.cursor + 23, #current.sessions) do
			scanSession(current, current.sessions[index])
			current.cursor = index + 1
			if os.clock() >= untilTime then
				break
			end
		end
		if current.cursor <= #current.sessions then
			scan = current
			tern.timer(30, poll)
			return
		end
	end
	scan = nil
	local changed = refresh(if current then finish(current) else {})
	interval = if changed or #panes > 0 then 1500 else math.min(interval * 2, 12000)
	tern.timer(interval, poll)
end

local function initialize()
	root = absolute(tern.getenv("OMP_WORKFLOWS_SNAPSHOT_ROOT"))
	if root == nil then
		local runtime = absolute(tern.getenv("XDG_RUNTIME_DIR"))
		if runtime then
			root = runtime .. "/wows-omp-plugins"
		end
	end
	if root then
		poll()
		return
	end
	if tern.runtime.os == "windows" then
		local temp = absolute(tern.getenv("TEMP")) or absolute(tern.getenv("TMP"))
		local username = tern.getenv("USERNAME")
		if temp and username and #username > 0 then
			root = `{temp}/wows-omp-plugins-{username}`
		end
		poll()
		return
	end
	local temporary = absolute(tern.getenv("TMPDIR"))
		or absolute(tern.getenv("TMP"))
		or absolute(tern.getenv("TEMP"))
		or "/tmp"
	local started = pcall(tern.process.run, { "id", "-u" }, { timeout_ms = 1000 }, function(result: ProcessResult)
		local uid = result.stdout:match("^(%d+)%s*$")
		if result.status == 0 and uid then
			root = `{temporary}/wows-omp-plugins-{uid}`
		end
		poll()
	end)
	if not started then
		poll()
	end
end

tern.chrome.widget("workflows", {
	name = "Workflow panes",
	description = "Workflow progress across OMP panes on this host",
	render = function()
		return widget
	end,
})

local function selectedWorkflow(selection: Selection?): (Pane?, Workflow?)
	if selection then
		for _, pane in panes do
			if pane.id == selection.pane and pane.session == selection.session then
				for _, workflow in pane.workflows do
					if workflow.label == selection.label then
						return pane, workflow
					end
				end
			end
		end
	end
	return nil, nil
end

local function pageCount(total: number, size: number): number
	return math.max(1, math.ceil(total / size))
end

local function reveal(state: Dashboard, cx: BlockCx, id: string)
	if state.reveal then
		cx:frame({ { "reveal", id, state.reveal } })
		state.reveal = nil
	end
end

local function openDetails(state: Dashboard, row: string): boolean
	local id, session, label = row:match("^(%d+)/([^/]+)/([^/]+)$")
	local pane = tonumber(id)
	if not (pane and session and label) then
		return false
	end
	local selection = { pane = pane, session = session, label = label }
	local _, workflow = selectedWorkflow(selection)
	if not workflow then
		return false
	end
	state.selected, state.cursor, state.detailPage, state.reveal = selection, row, 1, "start"
	return true
end

local function back(state: Dashboard): boolean
	if not state.selected then
		return false
	end
	state.selected, state.reveal = nil, "nearest"
	return true
end

local function changePage(state: Dashboard, offset: number): boolean
	local _, workflow = selectedWorkflow(state.selected)
	local current = if workflow then state.detailPage else state.page
	local pages = if workflow then pageCount(#workflow.details, detailPageSize) else pageCount(#panes, pageSize)
	local page = math.clamp(current + offset, 1, pages)
	if page == current then
		return false
	end
	if workflow then
		state.detailPage = page
	else
		state.page, state.cursor = page, nil
	end
	state.reveal = "start"
	return true
end

local function moveCursor(state: Dashboard, offset: number): boolean
	local index = if state.cursor then table.find(state.rows, state.cursor) else nil
	local row = if index then state.rows[index + offset] else nil
	if not row then
		return false
	end
	state.cursor, state.reveal = row, "nearest"
	return true
end

local function pagination(page: number, pages: number): Node?
	if pages <= 1 then
		return nil
	end
	return ui.row({
		ui.button("Previous", { actions = { click = "previous" }, keys = { "left" }, disabled = page == 1 }),
		ui.text(ui.span(`{page} of {pages}`, "muted")),
		ui.button("Next", { actions = { click = "next" }, keys = { "right" }, disabled = page == pages }),
	})
end

local function paneName(pane: Pane): string
	return `Pane {pane.id} · {pane.title}`
end

local function view(state: Dashboard, cx: BlockCx): BlockView
	local pane, workflow = selectedWorkflow(state.selected)
	if pane and workflow then
		local body = { ui.text(ui.span(paneName(pane), "muted")) }
		local pages = pageCount(#workflow.details, detailPageSize)
		state.detailPage = math.min(state.detailPage, pages)
		local first = (state.detailPage - 1) * detailPageSize + 1
		for index = first, math.min(first + detailPageSize - 1, #workflow.details) do
			local row = workflow.details[index]
			table.insert(body, ui.lines({ ui.text(ui.span(row.label, "strong")), ui.text(row.value) }))
		end
		if (workflow.hidden or 0) > 0 and state.detailPage == pages then
			table.insert(body, ui.overflow(workflow.hidden or 0))
		end
		local nav = pagination(state.detailPage, pages)
		local backButton = ui.button("Back to workflows", { actions = { click = "back" }, keys = { "escape" } })
		reveal(state, cx, "main.detail")
		return {
			main = ui.node(
				"col",
				{ role = "omp-workflows.dashboard" },
				{ ui.card(`{workflow.label} · {workflow.summary}`, body, { key = "detail" }) }
			),
			dock = ui.node(
				"col",
				{ role = "omp-workflows.controls" },
				if nav then { backButton, nav } else { backButton }
			),
		}
	end
	state.selected = nil
	local pages = pageCount(#panes, pageSize)
	state.page = math.min(state.page, pages)
	local content = {}
	table.clear(state.rows)
	local first = (state.page - 1) * pageSize + 1
	local last = math.min(first + pageSize - 1, #panes)
	for index = first, last do
		local pane = panes[index]
		for _, flow in pane.workflows do
			table.insert(state.rows, `{pane.id}/{pane.session}/{flow.label}`)
		end
	end
	if not state.cursor or not table.find(state.rows, state.cursor) then
		state.cursor = state.rows[1]
	end
	local rowIndex = 0
	for index = first, last do
		local item = panes[index]
		local paneKey = tostring(item.id)
		local section = { ui.text(ui.span(item.cwd, "muted")) }
		for _, flow in item.workflows do
			rowIndex += 1
			local row = state.rows[rowIndex]
			local current = row == state.cursor
			local action = ui.button(flow.label, {
				actions = { click = `details={row}` },
				variant = if current then "primary" else "default",
				keys = if current then { "enter" } else nil,
			})
			if current then
				reveal(state, cx, `main.{paneKey}.{flow.label}`)
			end
			table.insert(
				section,
				ui.node("row", { key = flow.label, role = "omp-workflows.row" }, { action, ui.text(flow.summary) })
			)
		end
		table.insert(content, ui.card(paneName(item), section, { key = paneKey }))
	end
	if #content == 0 then
		state.reveal = nil
		table.insert(
			content,
			ui.card("No workflows found", { ui.text("Open an OMP workflow in a pane on this host.") })
		)
	end
	local nav = pagination(state.page, pages)
	return {
		main = ui.node("col", { role = "omp-workflows.dashboard" }, content),
		dock = if nav then ui.node("col", { role = "omp-workflows.controls" }, { nav }) else nil,
	}
end

local dashboard: BlockDef<Dashboard> = {
	font = "sans",
	init = function(cx)
		dashboardContexts[cx.pane] = cx
		return { page = 1, detailPage = 1, rows = {} }
	end,
	unmount = function(_, cx)
		dashboardContexts[cx.pane] = nil
	end,
	view = view,
	event = function(state, ev)
		if ev.ev ~= "action" then
			return
		end
		if ev.act == "back" then
			back(state)
		elseif ev.act == "previous" or ev.act == "next" then
			changePage(state, if ev.act == "next" then 1 else -1)
		elseif ev.act == "details" and type(ev.value) == "string" then
			openDetails(state, ev.value)
		end
	end,
	key = function(state, key, cx)
		if key.ctrl or key.alt or key.meta or key.shift then
			return false
		end
		local name = key.name
		if name == "escape" then
			return back(state)
		elseif name == "page_up" or name == "left" then
			return changePage(state, -1)
		elseif name == "page_down" or name == "right" then
			return changePage(state, 1)
		elseif name == "up" or name == "down" then
			if state.selected then
				cx:frame({ { "scroll", "main.detail", if name == "down" then "line-down" else "line-up" } })
				return false
			end
			return moveCursor(state, if name == "down" then 1 else -1)
		elseif name == "enter" and not state.selected and state.cursor then
			return openDetails(state, state.cursor)
		end
		return false
	end,
}

tern.block.define("dashboard", dashboard)
tern.timer(0, initialize)
