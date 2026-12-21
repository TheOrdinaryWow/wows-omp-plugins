import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import type { ExtensionAPI, ExtensionContext } from "@oh-my-pi/pi-coding-agent";
import { AgentRegistry } from "@oh-my-pi/pi-coding-agent/registry/agent-registry";
import { isLocalAgentSession } from "@oh-my-pi/pi-coding-agent/session/agent-session-handle";

import { showDag } from "./dag-console.ts";
import { type DagDestination, dagSummary, parseDagUrl } from "./dag-navigation.ts";
import { projectRuns } from "./dag-projection.ts";
import { shouldDisplay } from "./display-timing.ts";
import { createHerdr, type HerdrExec, type HerdrExecResult } from "./herdr.ts";
import type { Snapshot, ThemeColors } from "./model.ts";
import { PaneManager } from "./pane.ts";
import type { Op, SessionPaths } from "./protocol.ts";
import { pruneRetention } from "./retention.ts";
import { buildViewerCommand, resolveViewerRuntime } from "./runtime.ts";
import { DEFAULT_SETTINGS, type PluginSettings, readSettings } from "./settings.ts";
import { AtlasSource } from "./sources/atlas.ts";
import { PLAN_EXECUTION_ENTRY, PlanExecutionTracker } from "./sources/plan-execution.ts";
import { TaskSource } from "./sources/tasks.ts";
import { TODO_EDGES_ENTRY, type TodoEdgesEntry, TodoSource } from "./sources/todo.ts";
import { registerTodoWrapper } from "./sources/todo-wrapper.ts";
import { herdrSocketPath, SnapshotServer, type SnapshotTimer, SnapshotWriter } from "./transport.ts";

interface Dependencies {
  exec?: HerdrExec;
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  timer?: SnapshotTimer;
}

const PANE_ACTIONS = [
  { value: "open", description: "Open the DAG pane and clear a saved dismissal" },
  { value: "close", description: "Close the DAG pane and keep it dismissed for this run" },
  { value: "toggle", description: "Close the pane if open, otherwise open it (default)" },
] as const;
const THEME_KEYS = ["text", "muted", "dim", "accent", "success", "error", "warning", "border", "borderAccent", "borderMuted"] as const;
const FALLBACK_THEME: ThemeColors = {
  text: "#e5e5e7",
  muted: "#909090",
  dim: "#666666",
  accent: "#4f8cff",
  success: "#3fb950",
  error: "#f85149",
  warning: "#d29922",
  border: "#555555",
  borderAccent: "#4f8cff",
  borderMuted: "#333333",
};

class DagExtension {
  readonly #pi: ExtensionAPI;
  readonly #deps: Dependencies;
  readonly #controllers = new Set<AbortController>();
  readonly #seenRuns = new Set<string>();
  readonly #plan: PlanExecutionTracker;
  #ctx?: ExtensionContext;
  #settings: PluginSettings = { ...DEFAULT_SETTINGS };
  #todo?: TodoSource;
  #tasks?: TaskSource;
  #atlas?: AtlasSource;
  #pane?: PaneManager;
  #server?: SnapshotServer;
  #writer?: SnapshotWriter;
  #snapshot?: Snapshot;
  #viewListener?: (snapshot: Snapshot) => void;
  #viewOpen = false;
  #collectionTimer?: NodeJS.Timeout;
  #sessionId = "";
  #paths: SessionPaths = { snapshot: "", state: "" };
  #generation = 0;
  #theme: ThemeColors = { ...FALLBACK_THEME };
  #queue: Promise<void> = Promise.resolve();
  #commandsRegistered = false;
  #stopping = false;
  #noticeShown = false;
  #runtimeNoticeSession?: string;
  #restoring = false;

  constructor(pi: ExtensionAPI, deps: Dependencies) {
    this.#pi = pi;
    this.#deps = deps;
    this.#plan = new PlanExecutionTracker({ persist: (data) => pi.appendEntry(PLAN_EXECUTION_ENTRY, data) });
  }

  run(operation: () => void | Promise<void>): Promise<void> {
    const result = this.#queue.then(async () => {
      if (!this.#stopping) await operation();
    });
    this.#queue = result.catch((error: unknown) => this.#report(error));
    return this.#queue;
  }

  #report(error: unknown): void {
    this.#pi.logger.warn(`Herdr DAG: ${error instanceof Error ? error.message : String(error)}`);
  }

  notice(ctx: ExtensionContext, content: string, level: "info" | "warning"): void {
    if (ctx.hasUI) ctx.ui.notify(content, level);
    else this.#pi.sendMessage({ customType: "omp-herdr-dag:notice", content, display: true }, { triggerTurn: false });
  }

  #supported(ctx: ExtensionContext): boolean {
    if (ctx.hasUI !== true || ctx.mode !== "tui") return false;
    const platform = this.#deps.platform ?? process.platform;
    if (platform === "win32" && !this.#noticeShown) {
      this.#noticeShown = true;
      ctx.ui.notify("The Herdr DAG pane is not supported on Windows", "info");
    }
    const env = this.#deps.env ?? process.env;
    return (platform === "linux" || platform === "darwin") && env.HERDR_ENV === "1" && !!env.HERDR_PANE_ID && !!env.HERDR_SOCKET_PATH;
  }

  async #readSettings(ctx: ExtensionContext): Promise<void> {
    const previous = this.#settings;
    this.#settings = await readSettings(ctx.cwd, (message) => ctx.ui.notify(message, "warning"));
    if (this.#stopping) return;
    if (this.#pane && JSON.stringify(previous) !== JSON.stringify(this.#settings)) await this.#pane.update({ settings: this.#settings });
    if (this.#stopping) return;
    if (!previous.followTheme && this.#settings.followTheme) this.#sampleTheme();
    if (!this.#settings.atlasIntegration) {
      this.#atlas?.dispose();
      this.#atlas = undefined;
      this.#todo?.setAtlasBound(false);
    } else if (!previous.atlasIntegration && this.#todo) {
      this.#installAtlas();
      if (!this.#restoring) this.#applyAtlasState();
    }
  }

  #installAtlas(): AtlasSource | undefined {
    if (this.#atlas || !this.#settings.atlasIntegration) return this.#atlas;
    this.#atlas = new AtlasSource({ events: this.#pi.events, sessionId: this.#sessionId, generation: this.#generation });
    this.#atlas.onChange(() => {
      if (this.#restoring) return;
      void this.run(async () => {
        this.#applyAtlasState();
        await this.#refresh();
      });
    });
    return this.#atlas;
  }

  #applyAtlasState(): void {
    const state = this.#atlas?.state;
    if (state?.run) this.#plan.claimAtlas(state.run.id);
    else if (state && !state.bound) this.#plan.atlasReleased();
    this.#todo?.setAtlasBound(!!state?.snapshot);
  }

  #sampleTheme(): void {
    const ctx = this.#ctx;
    if (!ctx || !this.#settings.followTheme) return;
    const theme = { ...FALLBACK_THEME };
    for (const key of THEME_KEYS) theme[key] = ctx.ui.theme.hex(key);
    this.#theme = theme;
  }

  #buildSnapshot(): Snapshot {
    const tasks = this.#tasks?.tasks ?? [];
    const runs = projectRuns(this.#todo?.runs ?? [], this.#atlas?.run, tasks);
    return {
      version: 2,
      sessionId: this.#sessionId,
      sessionName: this.#ctx?.sessionManager.getSessionName(),
      generation: this.#generation,
      connected: true,
      at: Date.now(),
      runs,
      tasks: structuredClone(tasks),
      theme: this.#theme,
      sources: { todo: this.#settings.colorTodo, plan: this.#settings.colorPlan, atlas: this.#settings.colorAtlas },
      atlasAvailable: this.#atlas?.state.available === true,
      layoutAlign: this.#settings.layoutAlign,
    };
  }

  #publish(): void {
    if (!this.#todo || this.#restoring || this.#stopping) return;
    const next = this.#buildSnapshot();
    const previous = this.#snapshot;
    this.#snapshot = next;
    this.#viewListener?.(next);
    if (!this.#server) return;
    const ops: Op[] = [];
    if (previous) {
      for (const run of next.runs)
        if (JSON.stringify(previous.runs.find((old) => old.id === run.id)) !== JSON.stringify(run)) ops.push({ op: "run", run });
      for (const run of previous.runs) if (!next.runs.some((current) => current.id === run.id)) ops.push({ op: "removeRun", id: run.id });
      for (const task of next.tasks)
        if (JSON.stringify(previous.tasks.find((old) => old.id === task.id)) !== JSON.stringify(task)) ops.push({ op: "task", task });
      for (const task of previous.tasks)
        if (!next.tasks.some((current) => current.id === task.id)) ops.push({ op: "removeTask", id: task.id });
      if (JSON.stringify(previous.theme) !== JSON.stringify(next.theme)) ops.push({ op: "theme", theme: next.theme });
      if (previous.atlasAvailable !== next.atlasAvailable) ops.push({ op: "atlas", available: next.atlasAvailable });
    }
    // Colors and alignment have no delta op: a settings change resends the whole snapshot.
    const restyled =
      !previous || JSON.stringify(previous.sources) !== JSON.stringify(next.sources) || previous.layoutAlign !== next.layoutAlign;
    if (restyled || ops.length) this.#server.publish(next, restyled ? [] : ops);
    this.#writer?.schedule(next);
  }

  async #refresh(): Promise<void> {
    try {
      if (this.#ctx && this.#server && this.#pane && !this.#stopping) await this.#readSettings(this.#ctx);
    } finally {
      this.#publish();
    }
    await this.#evaluate();
  }

  async #evaluate(): Promise<void> {
    if (!this.#server || !this.#pane || this.#stopping) return;
    const runs = this.#snapshot?.runs ?? [];
    const newRun = runs.some((run) => !this.#seenRuns.has(run.id));
    for (const run of runs) this.#seenRuns.add(run.id);
    // A list hidden as Atlas mirror phases is not a new run when releasing Atlas reveals it.
    const todoRunId = this.#todo?.runId;
    if (todoRunId) this.#seenRuns.add(todoRunId);
    if (newRun) await this.#pane.resetDismissal();
    if (this.#stopping) return;
    if (
      !shouldDisplay(this.#settings.displayTiming, {
        todoActive: !!this.#todo?.current,
        planExecuting: this.#plan.state.state === "executing",
        atlasBound: this.#atlas?.state.bound === true,
      })
    )
      return;
    const wasOpen = !!this.#pane.paneId;
    await this.#pane.ensure();
    if (this.#stopping) return;
    if (!wasOpen && this.#pane.paneId) this.#atlas?.activate();
  }

  async restore(ctx: ExtensionContext, options: { start?: boolean; preserveProposal?: boolean } = {}): Promise<void> {
    const interactive = ctx.mode === "tui" && ctx.hasUI === true;
    this.#ctx = ctx;
    if (interactive && !this.#commandsRegistered) {
      this.#commandsRegistered = true;
      this.#pi.registerCommand("dag-pane", {
        description: "Open, close or toggle the Herdr DAG pane",
        getArgumentCompletions: (prefix) =>
          PANE_ACTIONS.filter(({ value }) => value.startsWith(prefix.toLowerCase())).map(({ value, description }) => ({
            value,
            label: value,
            description,
          })),
        handler: (args, commandCtx) => this.run(() => this.command(args, commandCtx)),
      });
    }
    const previousId = this.#sessionId;
    const sessionId = ctx.sessionManager.getSessionId();
    this.#restoring = true;
    try {
      await this.#readSettings(ctx);
      if (this.#stopping) return;
      this.#sessionId = sessionId;
      this.#generation += 1;
      this.#atlas?.dispose();
      this.#atlas = undefined;
      this.#todo = new TodoSource({ sessionId, plan: this.#plan });
      this.#todo.replay(ctx.sessionManager.getBranch(), ctx.sessionManager.getLeafId(), options.preserveProposal);
      if (!this.#tasks || previousId !== sessionId) {
        this.#tasks?.dispose();
        this.#tasks = new TaskSource({
          events: this.#pi.events,
          registry: AgentRegistry.global(),
          inProgressNode: () => this.#todo?.current?.nodes.find((node) => node.state === "running"),
          stalledAfterSeconds: this.#settings.stalledAfterSeconds,
          scheduleInterval: () => () => {},
        });
        this.#tasks.subscribe(() => {
          if (!this.#restoring) void this.run(() => this.#publish());
        });
      }
      const atlas = this.#installAtlas();
      this.#todo.setAtlasBound(!!atlas?.state.snapshot);
      this.#sampleTheme();
      const snapshot = this.#buildSnapshot();
      this.#snapshot = snapshot;
      this.#viewListener?.(snapshot);
      if (interactive && this.#collectionTimer === undefined) {
        const tick = () => void this.run(() => this.#collect());
        this.#collectionTimer = this.#deps.timer ? this.#deps.timer.setInterval(tick, 2_000) : setInterval(tick, 2_000);
        this.#collectionTimer.unref?.();
      }
      if (this.#supported(ctx)) await this.#restoreHerdr(ctx, snapshot, previousId, options.start);
    } finally {
      this.#restoring = false;
    }
    await this.#evaluate();
  }

  #pollTodo(): void {
    if (!this.#ctx || !this.#todo) return;
    const generation = this.#todo.generation;
    this.#todo.poll(this.#ctx.sessionManager);
    if (this.#todo.generation !== generation) this.#generation += 1;
  }

  async #collect(): Promise<void> {
    this.#pollTodo();
    this.#tasks?.sample({ notify: false });
    this.#sampleTheme();
    await this.#refresh();
    if (!this.#stopping) this.#pane?.onResize();
  }

  async summary(): Promise<string> {
    await this.run(() => {
      this.#pollTodo();
      this.#publish();
    });
    return dagSummary(this.#snapshot);
  }

  async inspect(ctx: ExtensionContext, destination?: DagDestination): Promise<void> {
    if (!ctx.hasUI || ctx.mode !== "tui") {
      if (!destination) this.notice(ctx, await this.summary(), "info");
      return;
    }
    await this.run(async () => {
      await this.#readSettings(ctx);
      this.#pollTodo();
      this.#publish();
    });
    const snapshot = this.#snapshot;
    if (this.#stopping || !snapshot || this.#viewOpen) return;
    if (destination) {
      const run = snapshot.runs.find(({ id }) => id === destination.runId);
      if (!run || (destination.nodeId && !run.nodes.some(({ id }) => id === destination.nodeId))) {
        ctx.ui.notify("This DAG run or node is no longer in the session graph", "info");
        return;
      }
    }
    this.#viewOpen = true;
    try {
      await showDag(ctx, snapshot, destination, (listener) => {
        this.#viewListener = listener;
        if (this.#snapshot && this.#snapshot !== snapshot) listener(this.#snapshot);
        return () => {
          this.#viewListener = undefined;
        };
      });
    } finally {
      this.#viewOpen = false;
    }
  }

  async #restoreHerdr(ctx: ExtensionContext, snapshot: Snapshot, previousId: string, start = false): Promise<void> {
    const sessionId = snapshot.sessionId;
    const runtime = resolveViewerRuntime(this.#settings.viewerRuntime);
    if (!runtime) {
      if (this.#runtimeNoticeSession !== sessionId)
        ctx.ui.notify("Herdr DAG needs a Bun viewer runtime; set viewerRuntime or install Bun", "warning");
      this.#runtimeNoticeSession = sessionId;
      return;
    }
    // In-memory sessions have no session directory; a relative root would land in the project.
    const sessionDir = ctx.sessionManager.getSessionDir();
    const root = sessionDir ? join(sessionDir, "herdr-dag") : join(tmpdir(), "omp-herdr-dag", "sessions");
    const dir = join(root, sessionId);
    if (start) await pruneRetention({ root, currentSessionId: sessionId, retentionDays: this.#settings.retentionDays });
    if (this.#writer) await this.#writer.flush();
    if (this.#stopping) return;
    this.#paths = { snapshot: join(dir, "snapshot.json"), state: join(dir, "view-state.json") };
    this.#writer = new SnapshotWriter({ file: this.#paths.snapshot, timer: this.#deps.timer, onError: (error) => this.#report(error) });
    const env = this.#deps.env ?? process.env;
    const socketPath = herdrSocketPath(env.HERDR_PANE_ID as string, process.pid);
    const viewer = fileURLToPath(new URL("../viewer/main.ts", import.meta.url));
    const viewerCommand = (paneId: string) => {
      // Upgrading or removing the plugin deletes this install's directory under the running process.
      if (!existsSync(viewer))
        throw new Error(
          "the viewer of this omp-herdr-dag install is gone; the plugin was upgraded or removed. Restart OMP to show the DAG",
        );
      return buildViewerCommand({
        runtime: resolveViewerRuntime(this.#settings.viewerRuntime) ?? runtime,
        viewer,
        socket: socketPath,
        snapshot: this.#paths.snapshot,
        state: this.#paths.state,
        pane: paneId,
        finish: this.#settings.finishBehavior,
      });
    };
    if (!this.#pane) {
      const exec: HerdrExec = async (args, options) => {
        const controller = new AbortController();
        this.#controllers.add(controller);
        const abort = () => controller.abort(options.signal.reason);
        options.signal.addEventListener("abort", abort, { once: true });
        try {
          const callOptions = { ...options, signal: controller.signal };
          if (this.#deps.exec) return await this.#deps.exec(args, callOptions);
          return await new Promise<HerdrExecResult>((resolve, reject) => {
            execFile(
              "herdr",
              [...args],
              { encoding: "utf8", timeout: options.timeoutMs, signal: controller.signal },
              (error, stdout, stderr) => {
                if (error && typeof error.code !== "number") reject(error);
                else resolve({ stdout, stderr, exitCode: error && typeof error.code === "number" ? error.code : 0 });
              },
            );
          });
        } finally {
          options.signal.removeEventListener("abort", abort);
          this.#controllers.delete(controller);
        }
      };
      this.#pane = new PaneManager({
        herdr: createHerdr(exec),
        dir,
        sessionId,
        hostPaneId: env.HERDR_PANE_ID as string,
        settings: this.#settings,
        socketPath,
        viewerCommand,
        cwd: ctx.cwd,
        sessionName: ctx.sessionManager.getSessionName(),
        notify: (message) => ctx.ui.notify(message, "warning"),
        log: (message) => this.#pi.logger.warn(message),
      });
    } else {
      await this.#pane.update({
        dir,
        sessionId,
        sessionName: ctx.sessionManager.getSessionName(),
        settings: this.#settings,
        socketPath,
        viewerCommand,
        cwd: ctx.cwd,
      });
    }
    if (this.#stopping) return;
    if (!this.#server) {
      this.#server = new SnapshotServer({
        socketPath,
        sessionId,
        paths: this.#paths,
        snapshot,
        timer: this.#deps.timer,
        onClosed: () =>
          this.run(async () => {
            await this.#pane?.dismiss();
          }),
        onReady: () => this.#pane?.onResize(),
        onError: (error) => this.#report(error),
      });
      await this.#server.start();
      if (this.#stopping) return;
    } else {
      this.#server.updateSession(sessionId, this.#paths, snapshot);
    }
    this.#writer.schedule(snapshot);
    if (previousId !== sessionId) {
      this.#seenRuns.clear();
      for (const run of snapshot.runs) this.#seenRuns.add(run.id);
    }
  }

  async command(args: string, ctx: ExtensionContext): Promise<void> {
    if (ctx.hasUI !== true || ctx.mode !== "tui") return;
    this.#ctx = ctx;
    await this.#readSettings(ctx);
    if (this.#stopping) return;
    if (!this.#supported(ctx) || !this.#server || !this.#pane) {
      if ((this.#deps.platform ?? process.platform) !== "win32")
        ctx.ui.notify("Herdr DAG is available in an interactive Herdr session", "info");
      return;
    }
    const action = args.trim() || "toggle";
    if (!["open", "close", "toggle"].includes(action)) {
      ctx.ui.notify("Usage: /dag-pane [open|close|toggle]", "warning");
      return;
    }
    if (action === "close" || (action === "toggle" && this.#pane.paneId)) {
      await this.#pane.dismiss();
      if (this.#stopping) return;
      await this.#pane.close();
    } else {
      await this.#pane.open();
      if (this.#stopping) return;
      this.#atlas?.activate();
    }
    this.#publish();
  }

  /** `local` is false for events mirrored onto a collab guest, which must not append plan entries to the replica. */
  async toolResult(event: { toolName: string; details?: unknown; isError?: boolean }, local: boolean): Promise<void> {
    if (!this.#todo) return;
    if (local) this.#plan.observeResult(event);
    if (event.toolName === "task") this.#tasks?.settle(event.details, { notify: false });
    const todoGeneration = this.#todo?.generation;
    this.#todo?.observeResult(event);
    if (this.#todo?.generation !== todoGeneration) this.#generation += 1;
    await this.#refresh();
  }

  async beforeAgentStart(prompt: string, ctx: ExtensionContext, handoffAt?: number): Promise<void> {
    if (!this.#todo) return;
    this.#ctx = ctx;
    const live = AgentRegistry.global()
      .list()
      .find(
        (ref) =>
          ref.kind === "main" && ref.session && isLocalAgentSession(ref.session) && ref.session.sessionManager === ctx.sessionManager,
      )?.session;
    this.#plan.beforeAgentStart(prompt, live && isLocalAgentSession(live) ? live.getPlanReferencePath() : undefined, handoffAt);
    await this.#refresh();
  }

  async agentEnd(willContinue?: boolean): Promise<void> {
    if (!this.#todo) return;
    this.#pollTodo();
    this.#plan.agentEnd(this.#todo?.current, willContinue);
    await this.#refresh();
  }

  edges(data: TodoEdgesEntry): void {
    this.#pi.appendEntry(TODO_EDGES_ENTRY, data);
    this.#todo?.setEdges(data);
    this.#publish();
  }

  dependenciesEnabled(): boolean {
    return this.#settings.todoDependencies;
  }

  async shutdown(): Promise<void> {
    this.#stopping = true;
    if (this.#deps.timer) this.#deps.timer.clearInterval(this.#collectionTimer);
    else clearInterval(this.#collectionTimer);
    this.#atlas?.dispose();
    this.#tasks?.dispose();
    this.#server?.sendBye("shutdown");
    for (const controller of this.#controllers) controller.abort();
    const { promise: deadline, resolve } = Promise.withResolvers<void>();
    const timer = setTimeout(() => {
      for (const controller of this.#controllers) controller.abort();
      resolve();
    }, 1_800);
    const finish = (work: Promise<void> | undefined) => work?.catch((error: unknown) => this.#report(error));
    try {
      // Start all teardown immediately; a slow pane, socket initialization or disk write shares one budget.
      await Promise.race([
        Promise.all([finish(this.#pane?.close("shutdown")), finish(this.#server?.stop()), finish(this.#writer?.stop())]),
        deadline,
      ]);
    } finally {
      clearTimeout(timer);
    }
  }
}

export default function herdrDag(pi: ExtensionAPI, deps: Dependencies = {}): void {
  const extension = new DagExtension(pi, deps);
  pi.registerCommand("dag", {
    description: "Open the session dependency graph, or show a text summary",
    handler: async (args, ctx) => {
      const action = args.trim();
      if (!action) await extension.inspect(ctx);
      else if (action === "summary") extension.notice(ctx, await extension.summary(), "info");
      else extension.notice(ctx, "Usage: /dag [summary]", "warning");
    },
  });
  pi.registerTool({
    name: "dag_status",
    label: "DAG status",
    description: "Read the current session's todo, approved plan, Atlas and child task status as text.",
    parameters: pi.typebox.Type.Object({}),
    approval: "read",
    async execute() {
      return { content: [{ type: "text", text: await extension.summary() }], details: undefined };
    },
  });
  pi.registerLinkScheme("dag");
  pi.on("link_activate", async (event, ctx) => {
    if (event.scheme !== "dag") return;
    const destination = parseDagUrl(event.url);
    if (destination) await extension.inspect(ctx, destination);
  });
  registerTodoWrapper(pi, {
    enabled: () => extension.dependenciesEnabled(),
    onEdges: (data) => extension.edges(data),
  });
  pi.on("session_start", (_event, ctx) => extension.run(() => extension.restore(ctx, { start: true })));
  pi.on("session_switch", (event, ctx) => extension.run(() => extension.restore(ctx, { preserveProposal: event.reason === "new" })));
  pi.on("session_branch", (_event, ctx) => extension.run(() => extension.restore(ctx)));
  pi.on("session_tree", (_event, ctx) => extension.run(() => extension.restore(ctx)));
  pi.on("session_compact", (_event, ctx) => extension.run(() => extension.restore(ctx, { preserveProposal: true })));
  pi.on("before_agent_start", (event, ctx) => extension.run(() => extension.beforeAgentStart(event.prompt, ctx)));
  pi.on("context", (event, ctx) =>
    extension.run(async () => {
      for (const message of event.messages) {
        if (message.role !== "developer" || message.attribution !== "agent" || message.synthetic !== true) continue;
        const prompt =
          typeof message.content === "string"
            ? message.content
            : message.content
                .filter((part) => part.type === "text")
                .map((part) => part.text)
                .join("\n");
        await extension.beforeAgentStart(prompt, ctx, message.timestamp);
      }
    }),
  );
  pi.on("agent_end", (event) => extension.run(() => extension.agentEnd(event.willContinue)));
  // Notification-only, unlike `tool_result`: a lifecycle handler would disable host speculative launches.
  pi.on("tool_execution_end", ({ toolName, result, isError }, ctx) => {
    // A collab guest's replica session never streams; its tool_execution_end events are mirrored host calls.
    const local = !ctx.isIdle();
    const details = result && typeof result === "object" && "details" in result ? result.details : undefined;
    return extension.run(() => extension.toolResult({ toolName, isError, details }, local));
  });
  pi.on("session_shutdown", () => extension.shutdown());
}
