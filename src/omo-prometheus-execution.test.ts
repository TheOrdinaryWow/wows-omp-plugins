import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rename, rm, symlink, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import type { AgentSession, ExtensionAPI, ExtensionContext } from "@oh-my-pi/pi-coding-agent";
import type { SingleResult } from "@oh-my-pi/pi-coding-agent/task/task-details";
import type { ToolSession } from "@oh-my-pi/pi-coding-agent/tools";
import type { TodoPhase } from "@oh-my-pi/pi-coding-agent/tools/details/todo";
import type { UiNode } from "@oh-my-pi/pi-tui";
import { prompt as hostPrompt } from "@oh-my-pi/pi-utils";

import { type ExecutionLedger, type LedgerItem, ledgerRows } from "../plugins/omo-prometheus/src/ledger.ts";
import { hostShimPreloads } from "./test-host-shims.ts";

const CHILD_ENV = "PROMETHEUS_EXECUTION_SCENARIO";
const THIS_FILE = fileURLToPath(import.meta.url);
const plan = `
# Execution integrity  

| Area     | Owner |
|----------|-------|
| runtime  | T1    |



\`\`\`text
| example  | value  |



</plan>
\`\`\`

The expected output is:

    |---|

## Tasks
- [ ] T1. Implement the prerequisite
  - Agent: task
  - Depends on: none
  - Tier basis: module-local failures appear in the acceptance run
  - Acceptance: prerequisite behavior is observed
- [ ] T2. Exercise the dependent behavior
  - Agent: task
  - Depends on: T1
  - Tier basis: evidence-only work changes no production behavior
  - Acceptance: dependent behavior is observed
- [ ] T3. Update independent behavior
  - Agent: task
  - Depends on: none
  - Tier basis: module-local failures appear in the acceptance run
  - Acceptance: independent behavior is observed

## Final gates
- [ ] F1. Plan compliance review
- [ ] F2. Code quality review
- [ ] F3. Real-surface QA
- [ ] F4. Success-criteria fidelity

`;
// The host bundles this template without exporting it; render it exactly as the approval handoff does.
const planModeApprovedPrompt = await readFile(
  join(dirname(fileURLToPath(import.meta.resolve("@oh-my-pi/pi-coding-agent/config/settings"))), "../prompts/system/plan-mode-approved.md"),
  "utf8",
);
const approvedHandoff = (planFilePath: string | undefined, planContent: string) =>
  hostPrompt.render(planModeApprovedPrompt, { planFilePath, planContent, contextPreserved: false });

interface Result {
  isError?: boolean;
  content: { type: string; text?: string }[];
  details?: { outputSchema?: Record<string, unknown>; ledger?: ExecutionLedger };
}
type Hook = (event: Record<string, unknown>, ctx: ExtensionContext) => unknown | Promise<unknown>;
interface RegisteredTool {
  name: string;
  execute(id: string, params: Record<string, unknown>, signal: undefined, update: undefined, ctx: ExtensionContext): Promise<Result>;
}

interface PreparedAssignment {
  item: LedgerItem;
  current: ExecutionLedger;
  toolCallId: string;
  input: Record<string, unknown>;
  /** Text of the start result, including plugin-collected F1 Git evidence. */
  startText?: string;
}

/** Real extension entry and native registry/event bus; model execution is a controlled terminal-result boundary. */
async function scenario(name: string, root: string): Promise<void> {
  // Host modules intentionally load only in the child process, after HOME and host state are isolated.
  const { AgentRegistry } = await import("@oh-my-pi/pi-coding-agent/registry/agent-registry");
  const { EventBus } = await import("@oh-my-pi/pi-coding-agent/utils/event-bus");
  const { TASK_SUBAGENT_LIFECYCLE_CHANNEL } = await import("@oh-my-pi/pi-coding-agent/task/types");
  const { z } = await import("zod");
  const { Settings } = await import("@oh-my-pi/pi-coding-agent/config/settings");
  const { cfgCycleOrder } = await import("@oh-my-pi/pi-coding-agent/config/model-settings");
  const { getKnownRoleIds } = await import("@oh-my-pi/pi-coding-agent/config/model-roles");
  const settings = Settings.isolated();
  const appliedRoles: Array<{ role: string; model: string }> = [];
  const { InternalUrlRouter } = await import("@oh-my-pi/pi-coding-agent/internal-urls");
  const { loadOverallPlanReference } = await import("@oh-my-pi/pi-coding-agent/plan-mode/plan-handoff");
  const { initTheme } = await import("@oh-my-pi/pi-coding-agent");
  initTheme();
  const { currentTheme } = await import("@oh-my-pi/pi-tui/theme/runtime");
  const { createTestTerminal } = await import("@oh-my-pi/pi-tui/testing/terminal");
  const hostTheme = currentTheme();
  const { default: register } = await import("../plugins/omo-prometheus/src/omo-prometheus.ts");
  let artifacts = join(root, "artifacts");
  await mkdir(join(artifacts, "local", "prometheus"), { recursive: true });
  await mkdir(join(root, "sessions"));
  const sourcePlanFile = join(artifacts, "local", "integrity-plan.md");
  let planFile = sourcePlanFile;
  let ledgerFile = "";
  const entries: unknown[] = [{ type: "mode_change", id: "plan-mode", mode: "plan" }];
  let hooks = new Map<string, Hook>();
  let tools = new Map<string, RegisteredTool>();
  let bus = new EventBus();
  let mode = true;
  let precise = false;
  let goalStatus: "active" | "paused" | undefined;
  let vibe = false;
  let reference: string | undefined;
  let nativePlanPath = "local://PLAN.md";
  let sequence = 0;
  let confirmations = 0;
  let confirmAnswer = true as boolean;
  const confirmTitles: string[] = [];
  const decisions: Array<{ title: string; options: Array<{ label: string; description: string }>; approval?: boolean }> = [];
  let sessionId = "integrity-session";
  const notices: string[] = [];
  const warnings: string[] = [];
  const menuRenders: string[] = [];
  /** Each console view the factory built; once the console settles its nodes must be disposed. */
  const menuNodes: UiNode[] = [];
  /** The key the next console receives, as the terminal reports it. */
  let menuKey: { id: string; text?: string } = { id: "escape" };
  const selections: Array<{ title: string; options: string[]; approval?: boolean }> = [];
  let pickOption = (options: string[]): string | undefined => options[0];
  const inputAnswers: Array<string | undefined> = [];
  let interactive = true;
  let agentKind: "main" | "sub" = "main";
  const sent: Array<{ message: { customType?: string; content?: unknown }; options: unknown }> = [];
  const sessionFiles = new Map<string, { id: string; entries: unknown[] }>();
  const completions = new Map<string, (prefix: string) => Array<{ value: string; description?: string }> | null>();
  const commands = new Map<string, (args: string, context: ExtensionContext) => Promise<void>>();
  type NativeJob = {
    id: string;
    agentId: string;
    type: "task";
    status: string;
    startTime: number;
    label: string;
    ownerId: string;
    promise: Promise<void>;
    errorText?: string;
    resultText?: string;
    agentOutputPublished?: boolean;
  };
  const nativeJobs: NativeJob[] = [];
  let settleNativeJob: (() => void) | undefined;
  /** Like the host job manager, a run that completes or fails settles the job promise; a cancel request alone does not. */
  const nativeJob = (agentId: string, initial: string): NativeJob => {
    const run = Promise.withResolvers<void>();
    let status = initial;
    if (initial === "completed" || initial === "failed") run.resolve();
    settleNativeJob = run.resolve;
    return {
      id: `job-${agentId}`,
      agentId,
      type: "task",
      startTime: Date.now(),
      label: agentId,
      ownerId: "Main",
      promise: run.promise,
      get status() {
        return status;
      },
      set status(next: string) {
        status = next;
        if (next === "completed" || next === "failed") run.resolve();
      },
    };
  };
  const sessionManager = {
    getSessionId: () => sessionId,
    getCwd: () => root,
    getSessionDir: () => join(root, "sessions"),
    getArtifactsDir: () => artifacts,
    getBranch: () => entries,
    appendCustomEntry: (customType: string, data: unknown) => {
      entries.push({ type: "custom", customType, data });
    },
  };
  const localProtocolOptions = { getSessionId: () => sessionId, getArtifactsDir: () => artifacts };
  const cycledOrders: string[][] = [];
  // Ctrl+P reaches AgentSession.cycleRoleModels, a prototype method the plugin may shadow.
  const sessionPrototype = {
    cycleRoleModels: async (roleOrder: readonly string[]) => {
      cycledOrders.push([...roleOrder]);
      return undefined;
    },
  };
  let todoPhases: TodoPhase[] = [];
  const live = Object.assign(Object.create(sessionPrototype), {
    settings,
    resolveRoleModelWithThinking: (role: string) => {
      const selector = settings.getModelRole(role);
      const [provider, id] = selector?.split("/") ?? [];
      return { model: provider && id ? { provider, id } : undefined, explicitThinkingLevel: false, warning: undefined };
    },
    applyRoleModel: async (entry: { role: string; model: { provider: string; id: string } }) => {
      appliedRoles.push({ role: entry.role, model: `${entry.model.provider}/${entry.model.id}` });
    },
    sessionManager,
    getTodoPhases: () => todoPhases,
    setTodoPhases: (next: typeof todoPhases) => {
      todoPhases = next;
    },
    getPlanModeState: () => ({ enabled: mode, planFilePath: nativePlanPath }),
    getPreciseModeState: () => (precise ? { enabled: true } : undefined),
    getGoalModeState: () => (goalStatus ? { enabled: goalStatus === "active", goal: { status: goalStatus } } : undefined),
    getVibeModeState: () => (vibe ? { enabled: true } : undefined),
    getPlanReferencePath: () => reference,
    setPlanReferencePath: (path: string) => {
      reference = path;
    },
    asyncJobManager: {
      getAllJobs: ({ ownerId }: { ownerId: string }) => nativeJobs.filter((job) => job.ownerId === ownerId).map((job) => ({ ...job })),
      getJob: (id: string) => nativeJobs.find((job) => job.id === id),
    },
    effectiveExtensionRoots: undefined,
    getSessionAgents: () => [],
  }) as AgentSession;
  const switchTo = async (id: string, next: unknown[], reason: "new" | "resume") => {
    sessionId = id;
    entries.splice(0, entries.length, ...next);
    await hook("session_switch", { reason });
    return { cancelled: false };
  };
  const ctx = {
    cwd: root,
    get hasUI() {
      return interactive;
    },
    mode: "tui",
    agent: {
      get kind() {
        return agentKind;
      },
      id: "Main",
    },
    sessionManager,
    newSession: async () => await switchTo(`fresh-${sequence++}`, [], "new"),
    switchSession: async (file: string) => {
      const target = sessionFiles.get(file);
      assert(target, `Unknown session file ${file}`);
      return await switchTo(target.id, structuredClone(target.entries), "resume");
    },
    getSystemPrompt: () => [],
    ui: {
      setWidget: () => {},
      notify(message: string, type: string) {
        notices.push(message);
        if (type === "warning") warnings.push(message);
      },
      select: async (title: string, options: Array<string | { label: string }>, dialog?: { approval?: boolean }) => {
        const labels = options.map((option) => (typeof option === "string" ? option : option.label));
        // Decision dialogs: accept first, decline second; confirmAnswer picks between them.
        if (options.some((option) => typeof option !== "string")) {
          confirmations += 1;
          confirmTitles.push(title.split("\n")[0] ?? "");
          decisions.push({ title, options: options as Array<{ label: string; description: string }>, approval: dialog?.approval });
          return confirmAnswer ? labels[0] : labels[1];
        }
        selections.push({ title, options: labels, approval: dialog?.approval });
        return pickOption(labels);
      },
      input: async () => inputAnswers.shift(),
      custom: async (
        factory: (
          ui: { requestRender(): void; size(): { columns: number; rows: number } },
          theme: unknown,
          keys: unknown,
          done: (result: unknown) => void,
        ) => UiNode,
      ) => {
        const { promise, resolve } = Promise.withResolvers<unknown>();
        const size = { columns: 120, rows: 40 };
        const node = factory({ requestRender() {}, size: () => size }, hostTheme, {}, resolve);
        const term = createTestTerminal(() => ({ dock: node }), { ...size, theme: hostTheme });
        term.focus(node);
        menuNodes.push(node);
        menuRenders.push(term.screen().join("\n"));
        term.press(menuKey.id, menuKey.text === undefined ? undefined : { text: menuKey.text });
        term.dispose();
        return await promise;
      },
    },
  } as unknown as ExtensionContext;
  let activeTools = ["task", "read", "write", "atlas_ledger", "atlas_release"];
  if (
    [
      "planning-bash-off",
      "planning-bash-abort",
      "planning-bash-switch",
      "atlas-bash-tui",
      "atlas-bash-tui-review-reopened",
      "atlas-bash-tui-review-resumed",
      "atlas-bash-tui-review-abandoned",
      "atlas-bash-exit",
      "atlas-bash-resume",
      "atlas-bash-release",
      "fresh-handoff",
    ].includes(name)
  )
    activeTools.push("bash");
  const install = (registerExtension: typeof register = register) => {
    hooks = new Map();
    tools = new Map();
    bus = new EventBus();
    const api = {
      zod: z,
      events: bus,
      logger: { warn() {} },
      registerCommand: (
        name: string,
        spec: {
          handler: (args: string, context: ExtensionContext) => Promise<void>;
          getArgumentCompletions?: (prefix: string) => Array<{ value: string; description?: string }> | null;
        },
      ) => {
        commands.set(name, spec.handler);
        if (spec.getArgumentCompletions) completions.set(name, spec.getArgumentCompletions);
      },
      registerMessageRenderer() {},
      registerLinkScheme() {},
      registerTool: (tool: RegisteredTool) => {
        tools.set(tool.name, tool);
      },
      on: (event: string, handler: Hook) => {
        hooks.set(event, handler);
      },
      appendEntry: (customType: string, data: unknown) => {
        entries.push({ type: "custom", customType, data });
      },
      getActiveTools: () => activeTools,
      setActiveTools: async (next: string[]) => {
        activeTools = next;
      },
      getAllTools: () => [
        {
          name: "task",
          description:
            "# Available Agents\n- `task`: worker\n- `reviewer`: review\n- `scout` (READ-ONLY; investigation only, no edits): research",
          sourceInfo: { source: "builtin" },
        },
        { name: "write", sourceInfo: { source: "builtin" } },
        { name: "bash", sourceInfo: { source: "builtin" } },
        { name: "propose", sourceInfo: { source: "builtin" } },
        { name: "wait", sourceInfo: { source: "builtin" } },
        { name: "todo", sourceInfo: { source: "builtin" } },
        { name: "ask", sourceInfo: { source: "builtin" } },
        ...[...tools.values()].map((tool) => ({
          name: tool.name,
          sourceInfo: {
            source: "extension",
            path: fileURLToPath(new URL("../plugins/omo-prometheus/src/omo-prometheus.ts", import.meta.url)),
          },
        })),
      ],
      sendMessage(message: { customType?: string; content?: unknown }, options: unknown) {
        sent.push({ message, options });
      },
      sendUserMessage() {},
    } as unknown as ExtensionAPI;
    registerExtension(api);
  };
  const main = () => AgentRegistry.global().register({ id: "Main", kind: "main", displayName: "Main", session: live });
  AgentRegistry.resetGlobalForTests();
  main();
  install();
  const hook = async (event: string, data: Record<string, unknown> = {}) => {
    const handler = hooks.get(event);
    assert(handler, `Missing ${event} hook`);
    return handler({ type: event, ...data }, ctx);
  };
  const resumeLegacySession = async () => {
    await hook("session_shutdown");
    for (const entry of entries) {
      if (
        entry &&
        typeof entry === "object" &&
        "customType" in entry &&
        entry.customType === "wows-omp-omo-prometheus.state" &&
        "data" in entry &&
        entry.data &&
        typeof entry.data === "object" &&
        "bashWasActive" in entry.data
      ) {
        delete entry.data.bashWasActive;
      }
    }
    activeTools.push("bash");
    install();
    await hook("session_start");
  };
  const call = async (params: Record<string, unknown>, toolName = "atlas_ledger") => {
    const tool = tools.get(toolName);
    assert(tool, `Missing ${toolName}`);
    return tool.execute(`ledger-${sequence++}`, params, undefined, undefined, ctx);
  };
  const ok = (result: Result) => {
    assert.notEqual(result.isError, true, JSON.stringify(result));
  };
  const refused = (result: Result) => {
    assert.equal(result.isError, true, JSON.stringify(result));
  };
  const ledger = async (): Promise<ExecutionLedger> => JSON.parse(await readFile(ledgerFile, "utf8"));
  const row = async (id: string): Promise<LedgerItem> => {
    const current = await ledger();
    const item = ledgerRows(current).find((item) => item.id === id);
    assert(item);
    return item;
  };
  const dispatchTask = async (input: Record<string, unknown>) =>
    (await hook("tool_call", { toolName: "task", toolCallId: `task-${sequence++}`, input })) as
      | { block?: boolean; reason?: string }
      | undefined;
  if (name === "steps-governance") {
    assert.equal(await dispatchTask({ agent: "scout", steps: ["Read the module", "Summarize it"] }), undefined);
    assert.match(
      (await dispatchTask({ agent: "momus", steps: ["Review the plan", "Report"] }))?.reason ?? "",
      /spawnable only during Prometheus planning/,
    );
  }
  if (name === "plan-mode-disabled") {
    // With plan.enabled off the host refuses /plan, so Prometheus must refuse instead of claiming it started.
    const { cfgPlanEnabled } = await import("@oh-my-pi/pi-coding-agent/plan-mode/settings");
    cfgPlanEnabled.override(settings, false);
    mode = false;
    const stateEntries = () =>
      entries.filter(
        (entry) =>
          typeof entry === "object" && entry !== null && "customType" in entry && entry.customType === "wows-omp-omo-prometheus.state",
      );
    assert.deepEqual(await hook("input", { text: "/prometheus draft the rollout", source: "user" }), { handled: true });
    assert.match(notices.at(-1) ?? "", /plan mode.*turned off/);
    await commands.get("prometheus")?.("draft the rollout", ctx);
    assert.match(notices.at(-1) ?? "", /plan mode.*turned off/);
    assert.deepEqual(stateEntries(), []);
    cfgPlanEnabled.override(settings, true);
    assert.deepEqual(await hook("input", { text: "/prometheus draft the rollout", source: "user" }), { text: "/plan draft the rollout" });
    return;
  }
  if (name === "planning-mode-conflicts") {
    mode = false;
    const prometheus = commands.get("prometheus");
    assert(prometheus);
    const before = entries.slice();
    for (const conflict of ["precise", "goal-active", "goal-paused", "vibe"] as const) {
      precise = conflict === "precise";
      goalStatus = conflict === "goal-active" ? "active" : conflict === "goal-paused" ? "paused" : undefined;
      vibe = conflict === "vibe";
      const expected = goalStatus
        ? "Exit goal mode (/goal drop) before starting Prometheus."
        : `Exit ${conflict} mode (/${conflict}) before starting Prometheus.`;
      let beforeNotices = notices.length;
      assert.deepEqual(await hook("input", { text: "/prometheus draft the rollout", source: "interactive" }), { handled: true });
      assert.deepEqual(entries, before);
      assert.deepEqual(notices.slice(beforeNotices), [expected]);
      beforeNotices = notices.length;
      await prometheus("draft the rollout", ctx);
      assert.deepEqual(entries, before);
      assert.deepEqual(notices.slice(beforeNotices), [expected]);
    }
    vibe = false;
    assert.deepEqual(await hook("input", { text: "/prometheus draft the rollout", source: "interactive" }), {
      text: "/plan draft the rollout",
    });
    return;
  }
  if (name === "plan-opt-in") {
    const offer = (await hook("before_agent_start", { prompt: "rework the storage layer", systemPrompt: [] })) as {
      systemPrompt: string[];
    };
    assert.match(offer.systemPrompt.join("\n"), /call `prometheus_activate` once/);
    pickOption = (options) => options[0];
    const kept = await call({}, "prometheus_activate");
    ok(kept);
    assert.deepEqual(kept.details, { activated: false });
    assert.equal(selections.at(-1)?.options.length, 2);
    const asked = selections.length;
    refused(await call({}, "prometheus_activate"));
    assert.equal(selections.length, asked, "a declined offer is not repeated in the same plan-mode episode");
    entries.push({ type: "mode_change", id: "plan-exit", mode: "none" }, { type: "mode_change", id: "plan-mode-again", mode: "plan" });
    pickOption = () => undefined;
    assert.deepEqual((await call({}, "prometheus_activate")).details, { activated: false });
    entries.push({ type: "mode_change", id: "plan-exit-2", mode: "none" }, { type: "mode_change", id: "plan-mode-third", mode: "plan" });
    interactive = false;
    refused(await call({}, "prometheus_activate"));
    interactive = true;
    pickOption = (options) => options[1];
    assert.deepEqual((await call({}, "prometheus_activate")).details, { activated: true });
    const planning = (await hook("before_agent_start", { prompt: "Continue", systemPrompt: [] })) as { systemPrompt: string[] };
    assert.match(planning.systemPrompt.join("\n"), /<review-policy/);
    refused(await call({}, "prometheus_activate"));
    return;
  }
  if (name === "plain-plan-approval") {
    // Ordinary Plan Mode proposals never expose the atlas tier.
    reference = "local://integrity-plan.md";
    await hook("tool_result", {
      toolName: "propose",
      toolCallId: "plain-proposal",
      isError: false,
      details: { planFilePath: reference, planExists: true },
      content: [{ type: "text", text: "Plan proposal submitted" }],
    });
    assert.deepEqual(cfgCycleOrder.get(settings), ["smol", "default", "slow"]);
    assert.equal(settings.getProvenance(cfgCycleOrder), "default");
    assert.equal(InternalUrlRouter.instance().getHandler("atlas"), undefined);
    return;
  }
  const heavyPlan = plan.replace(
    "  - Acceptance: prerequisite behavior is observed",
    "  - Tier: HEAVY\n  - Acceptance: prerequisite behavior is observed",
  );
  await writeFile(
    sourcePlanFile,
    name === "cycle"
      ? plan.replace("Depends on: none", "Depends on: T2")
      : name === "time-limit-long-run"
        ? heavyPlan
            .replace("  - Tier: HEAVY", "  - Time limit: 14h\n  - Tier: HEAVY")
            .replace("- [ ] F3. Real-surface QA", "- [ ] F3. Real-surface QA\n  - Time limit: 14h")
        : name.startsWith("heavy-")
          ? heavyPlan
          : name.startsWith("delivery-")
            ? plan.replace("## Tasks", `Delivery: ${name === "delivery-pr" ? "pr" : "ship"}\n\n## Tasks`)
            : plan,
  );
  await commands.get("prometheus")?.("", ctx);
  if (name.startsWith("planning-bash-")) {
    assert(!activeTools.includes("bash"));
    if (name === "planning-bash-off") {
      activeTools.push("bash");
      await hook("tool_call", { toolName: "read", toolCallId: "plan-read", input: { path: sourcePlanFile } });
      assert(!activeTools.includes("bash"));
      activeTools.push("bash");
      const blocked = (await hook("tool_call", { toolName: "bash", toolCallId: "plan-shell", input: { command: "true" } })) as
        | { block?: boolean }
        | undefined;
      assert.equal(blocked?.block, true);
      assert(!activeTools.includes("bash"));
      assert.deepEqual(await hook("input", { text: "/prometheus", source: "interactive" }), { text: "/plan" });
      assert(!activeTools.includes("bash"));
      mode = false;
      await hook("mode_changed", { previous: { plan: { status: "active" } }, state: { plan: { status: "inactive" } } });
    } else if (name === "planning-bash-abort") {
      await hook("session_shutdown");
      assert(!activeTools.includes("bash"));
      install();
      await hook("session_start");
      mode = false;
      await hook("mode_changed", { previous: { plan: { status: "active" } }, state: { plan: { status: "inactive" } } });
    } else {
      mode = false;
      await switchTo("ordinary-session", [], "new");
    }
    assert(activeTools.includes("bash"));
    return;
  }
  // Magic Context fences the provider request against the rows it prepared, so the context hook keeps their count and order.
  const assertContextRowShape = async (heading: RegExp, fullPolicy: RegExp) => {
    const continuation = { role: "developer", attribution: "agent", synthetic: true, content: "<system-notice>\nContinue.", timestamp: 5 };
    const input = [
      { role: "user", content: "draft the plan", timestamp: 1 },
      { role: "custom", customType: "plan-mode-context", content: "native plan rules", display: false, timestamp: 2 },
      { role: "assistant", content: [{ type: "text", text: "working" }], timestamp: 3 },
      { role: "custom", customType: "plan-mode-context", content: "native plan rules again", display: false, timestamp: 4 },
      continuation,
    ];
    const result = (await hook("context", { messages: input })) as { messages: { role: string; content: unknown }[] };
    assert.deepEqual(
      result.messages.map((message) => message.role),
      input.map((message) => message.role),
    );
    assert.match(JSON.stringify(result.messages[1]?.content), fullPolicy);
    assert.match(JSON.stringify(result.messages[3]?.content), heading);
    assert.doesNotMatch(JSON.stringify(result.messages), /native plan rules/);
    assert.equal(result.messages[4], continuation);
    assert.equal(await hook("context", { messages: [input[0], input[2], continuation] }), undefined);
    const prepared = (await hook("before_agent_start", { prompt: "Continue.", systemPrompt: ["base"] })) as { systemPrompt: string[] };
    assert.match(prepared.systemPrompt.join("\n"), heading);
  };
  if (name === "context-row-shape") await assertContextRowShape(/Prometheus planning workflow \(active\)/, /<available-agents/);
  if (name === "steps-governance") {
    const binding = () => `absolute_plan_path: ${sourcePlanFile}\nreview_round: r${sequence++}\nreview_kind: routine`;
    assert.match((await dispatchTask({ agent: "momus", steps: ["Read the plan", binding()] }))?.reason ?? "", /first entry of `steps`/);
    const review = () => dispatchTask({ agent: "momus", steps: [`${binding()}\nReview the bound file.`, "Report the verdict"] });
    for (let index = 0; index < 5; index++) assert.equal(await review(), undefined);
    pickOption = (options) => options[1];
    assert.match((await review())?.reason ?? "", /stopped plan review at its limit of 5 rounds/);
    pickOption = (options) => options[0];
  }
  if (name === "review-round-limit") {
    await mkdir(join(root, ".omp"), { recursive: true });
    await writeFile(
      join(root, ".omp", "plugin-overrides.json"),
      JSON.stringify({ settings: { "wows-omp-plugin-omo-prometheus": { reviewRoundLimit: 2 } } }),
    );
    await hook("session_start");
    const review = async (agent = "momus", kind = "review_kind: routine") =>
      (await hook("tool_call", {
        toolName: "task",
        toolCallId: `review-${sequence++}`,
        input: { agent, task: `${kind}\nabsolute_plan_path: ${sourcePlanFile}\nreview_round: r${sequence}` },
      })) as { block?: boolean; reason?: string } | undefined;
    assert.equal(await review(), undefined);
    // An Oracle consultation is not a plan-review round.
    assert.equal(await review("oracle", "Which migration order is safer?"), undefined);
    assert.equal(await review("oracle", "review_kind: high_accuracy"), undefined);
    assert.equal(selections.length, 0);
    // At the limit the user adds rounds for this plan; an invalid count is rejected and asked again.
    inputAnswers.push("zero", "1");
    assert.equal(await review(), undefined);
    assert.deepEqual(
      selections.map((selection) => selection.title),
      [2, 2].map((limit) => `Plan review has used all ${limit} rounds allowed for this plan. Raise the limit, or stop here?`),
    );
    assert.match(notices.at(-1) ?? "", /"zero" is not a positive whole number/);
    // The count and the added round survive a restart; stopping refuses the dispatch and asks for a proposal.
    await hook("session_shutdown");
    install();
    await hook("session_start");
    pickOption = (options) => options[1];
    const stopped = await review();
    assert.equal(stopped?.block, true);
    assert.match(stopped?.reason ?? "", /user stopped plan review at its limit of 3 rounds.*Propose it now as it stands/);
    pickOption = () => undefined;
    assert.match((await review())?.reason ?? "", /dismissed the review-round limit prompt/);
    interactive = false;
    assert.match((await review())?.reason ?? "", /limit of 3 rounds and no user is available/);
    interactive = true;
    // A new planning episode starts a fresh count.
    await commands.get("prometheus")?.("", ctx);
    await commands.get("prometheus")?.("", ctx);
    pickOption = (options) => options[0];
    const before = selections.length;
    assert.equal(await review(), undefined);
    assert.equal(selections.length, before);
    return;
  }
  if (name === "propose-grammar" || name === "propose-non-local") {
    const propose = async (title: string) =>
      (await hook("tool_call", { toolName: "propose", toolCallId: `propose-${sequence++}`, input: { title } })) as
        | { block?: boolean; reason?: string }
        | undefined;
    if (name === "propose-non-local") {
      await writeFile(join(root, "checkout-plan.md"), plan);
      await writeFile(join(artifacts, "local", "current.md"), plan);
      for (const planPath of ["checkout-plan.md", "/project/local://current.md"]) {
        nativePlanPath = planPath;
        const refusal = await propose("checkout");
        assert.equal(refusal?.block, true);
        assert(refusal.reason?.includes(nativePlanPath));
        assert(refusal.reason?.includes("local://<slug>-plan.md"));
      }
      assert.equal(await propose("integrity"), undefined);
      return;
    }
    const invalid = join(artifacts, "local", "slices-plan.md");
    const current = join(artifacts, "local", "current.md");
    nativePlanPath = "local://current.md";
    await writeFile(current, plan);
    await writeFile(invalid, "# Plan\n\n## Approach\n\n### Slice A\n");
    assert.equal((await propose("slices!"))?.block, true);
    assert.equal(await propose("integrity"), undefined);
    nativePlanPath = "local:/current.md";
    assert.equal(await propose("absent"), undefined);
    await rename(invalid, current);
    assert.equal((await propose("absent"))?.block, true);
    await rename(current, invalid);
    await utimes(sourcePlanFile, new Date(1_000), new Date(1_000));
    await utimes(invalid, new Date(2_000), new Date(2_000));
    nativePlanPath = "local:/integrity-plan.md";
    assert.equal((await propose("absent"))?.block, true);
    return;
  }
  if (name === "branch-settings") {
    await mkdir(join(root, ".omp"), { recursive: true });
    await writeFile(
      join(root, ".omp", "plugin-overrides.json"),
      JSON.stringify({ settings: { "wows-omp-plugin-omo-prometheus": { reviewRoundLimit: 1 } } }),
    );
    await hook("session_start");
    // A rewind or /branch continues the same entries under a new session id, then emits session_branch.
    sessionId = "branched-session";
    await hook("session_branch");
    const review = () =>
      dispatchTask({
        agent: "momus",
        task: `absolute_plan_path: ${sourcePlanFile}\nreview_round: r${sequence++}\nreview_kind: routine`,
      });
    interactive = false;
    assert.equal(await review(), undefined);
    assert.match((await review())?.reason ?? "", /limit of 1 rounds and no user is available/);
    return;
  }
  if (name === "tier-judge-fallback") {
    await mkdir(join(root, ".omp"), { recursive: true });
    await writeFile(
      join(root, ".omp", "plugin-overrides.json"),
      JSON.stringify({ settings: { "wows-omp-plugin-omo-prometheus": { reviewRoundLimit: 1 } } }),
    );
    await hook("session_start");
    const unbased = plan.replace(/^ {2}- Tier basis:.*\n/gm, "");
    await writeFile(sourcePlanFile, unbased);
    const propose = () =>
      hook("tool_call", {
        toolName: "propose",
        toolCallId: `tier-proposal-${sequence++}`,
        input: { title: "integrity" },
      });
    const refusal = (await propose()) as { block?: boolean; reason?: string } | undefined;
    assert.equal(refusal?.block, true);
    for (const id of ["T1", "T2", "T3"]) assert(refusal?.reason?.includes(`${id}:`), refusal?.reason ?? "missing refusal");
    assert.match(refusal?.reason ?? "", /add Tier basis:/);
    const review = () =>
      dispatchTask({
        agent: "momus",
        task: `absolute_plan_path: ${sourcePlanFile}\nreview_round: r${sequence++}\nreview_kind: routine`,
      });
    for (let i = 0; i < 2; i++) assert.match((await review())?.reason ?? "", /refused these task tiers/);
    assert.equal(selections.length, 0);
    await writeFile(sourcePlanFile, plan);
    assert.equal(await propose(), undefined);
    assert.equal(await review(), undefined);
    interactive = false;
    assert.match((await review())?.reason ?? "", /limit of 1 rounds and no user is available/);
    assert.equal(notices.filter((notice) => notice.includes("needs a native judge")).length, 1);
    return;
  }
  if (name === "plan-mode-restored" || name === "plan-mode-reentered") {
    await hook("before_agent_start", { prompt: "draft the plan", systemPrompt: [] });
    // A resumed session restores plan mode by appending another `plan` entry; only an exit between them starts a new episode.
    if (name === "plan-mode-reentered") entries.push({ type: "mode_change", id: "plan-exit", mode: "none" });
    entries.push({ type: "mode_change", id: "plan-mode-again", mode: "plan" });
    await hook("session_shutdown");
    install();
    await hook("session_start");
    await hook("before_agent_start", { prompt: "Continue", systemPrompt: [] });
    await hook("tool_result", {
      toolName: "propose",
      toolCallId: "proposal",
      isError: false,
      details: { planFilePath: "local://integrity-plan.md", planExists: true },
      content: [{ type: "text", text: "Plan proposal submitted" }],
    });
    // The atlas approval tier appears only for a Prometheus proposal.
    assert.equal(cfgCycleOrder.get(settings)[0] === "atlas", name === "plan-mode-restored");
    return;
  }
  if (name.startsWith("review-artifacts")) {
    const binding = `absolute_plan_path: ${sourcePlanFile}\nreview_round: exact-pair\nreview_kind: high_accuracy`;
    const contextBound = {
      context: binding,
      tasks: [
        { agent: "momus", task: "Audit the complete plan" },
        { agent: "oracle", task: "Audit the complete plan independently" },
      ],
    };
    const refused = (await hook("tool_call", { toolName: "task", toolCallId: "review-pair-context", input: contextBound })) as
      | { block?: boolean; reason?: string }
      | undefined;
    assert.match(refused?.reason ?? "", /go in each reviewer's own `task` text, never in the shared `context`/);
    const input = {
      context: "Independent pre-approval review",
      tasks: [
        { agent: "momus", task: `${binding}\nAudit the complete plan` },
        { agent: "oracle", task: `${binding}\nAudit the complete plan independently` },
      ],
    };
    assert.equal(await hook("tool_call", { toolName: "task", toolCallId: "review-pair", input }), undefined);
    await hook("tool_execution_end", {
      toolName: "task",
      toolCallId: "review-pair",
      isError: false,
      result: {
        details: {
          results: [
            { index: 0, id: "PlanningMomus", agent: "momus", exitCode: 0, output: "[OKAY]\nMomus diagnostic" },
            { index: 1, id: "PlanningOracle", agent: "oracle", exitCode: 0, output: "[REJECT]\nOracle diagnostic" },
          ],
        },
      },
    });
    assert.equal(reference, undefined);
    assert.equal(mode, true);
    assert.equal(await Bun.file(join(`${sourcePlanFile}.reviews`, "001-high_accuracy-okay.md")).exists(), true);
  }
  if (name.startsWith("atlas-bash-tui")) {
    assert(!activeTools.includes("bash"));
    assert.equal(await hook("tool_call", { toolName: "propose", toolCallId: "proposal", input: { title: "integrity" } }), undefined);
    const approvedPath = "local://integrity-plan.md";
    await hook("tool_result", {
      toolName: "propose",
      toolCallId: "proposal",
      isError: false,
      details: { planFilePath: approvedPath, planExists: true },
      content: [],
    });
    const markerPath = join(artifacts, "local", "prometheus", "integrity.proposal.json");
    if (name === "atlas-bash-tui-review-resumed") {
      await resumeLegacySession();
      assert(!activeTools.includes("bash"));
    } else if (name.startsWith("atlas-bash-tui-review-")) {
      assert.equal(await hook("input", { text: "/plan-review", source: "interactive" }), undefined);
    }
    mode = false;
    activeTools.push("bash");
    await hook("mode_changed", { previous: { plan: { status: "active" } }, state: { plan: { status: "inactive" } } });
    assert(!activeTools.includes("bash"));
    assert(await Bun.file(markerPath).exists());
    if (name === "atlas-bash-tui-review-abandoned") {
      await hook("before_agent_start", { prompt: "Continue", systemPrompt: [] });
      assert(activeTools.includes("bash"));
      assert(!activeTools.includes("atlas_ledger"));
      await assert.rejects(readFile(markerPath), { code: "ENOENT" });
    } else {
      reference = approvedPath;
      await hook("before_agent_start", { prompt: approvedHandoff(reference, plan), systemPrompt: [] });
      assert(reference.startsWith("atlas://"));
      assert(!activeTools.includes("bash"));
      await commands.get("atlas")?.("exit", ctx);
      assert.equal(activeTools.includes("bash"), name !== "atlas-bash-tui-inactive");
    }
    return;
  }
  if (name === "atlas-bash-exit") {
    assert(!activeTools.includes("bash"));
    assert.equal(await hook("tool_call", { toolName: "propose", toolCallId: "proposal", input: { title: "integrity" } }), undefined);
  }
  mode = false;
  reference = "local://integrity-plan.md";
  await hook("tool_result", {
    toolName: "propose",
    toolCallId: "proposal",
    isError: false,
    details: { planFilePath: reference, planExists: true },
    content: [
      {
        type: "text",
        text:
          name.startsWith("fresh-handoff") || name === "review-artifacts-fresh" || name.startsWith("compact-")
            ? "Plan proposal submitted"
            : "Plan approved at local://integrity-plan.md",
      },
    ],
  });
  if (name !== "cycle" && !name.startsWith("fresh-handoff") && name !== "review-artifacts-fresh" && !name.startsWith("compact-"))
    assert(reference?.startsWith("atlas://"), notices.join("\n"));
  if (reference?.startsWith("atlas://")) {
    planFile = join(sessionManager.getSessionDir(), "atlas", reference.slice("atlas://".length, -"/plan.md".length), "plan.md");
    ledgerFile = join(dirname(planFile), "ledger.json");
  }
  const approvalFile = () => join(dirname(planFile), "approval.json");
  const reload = async () => {
    await hook("session_shutdown");
    install();
    await hook("session_start");
  };
  if (name === "precise-during-atlas") {
    const inactive = {
      plan: { status: "inactive" },
      precise: { status: "inactive" },
      goal: { status: "inactive" },
      vibe: { status: "inactive" },
      loop: { status: "inactive" },
    } as const;
    const active = { ...inactive, precise: { status: "active" } } as const;
    const before = warnings.length;
    precise = true;
    await hook("mode_changed", { previous: inactive, state: active });
    const looping = { ...active, loop: { status: "active" } };
    await hook("mode_changed", { previous: active, state: looping });
    assert.equal(live.getPreciseModeState()?.enabled, true);
    precise = false;
    await hook("mode_changed", { previous: looping, state: inactive });
    const added = warnings.slice(before);
    assert.equal(added.length, 1);
    assert.match(added[0] ?? "", /Precise mode conflicts with Atlas.*stop handling.*forbid commits.*\/precise/);
    ok(await call({ action: "status" }));
    return;
  }
  if (name === "atlas-bash-legacy-execution") {
    await resumeLegacySession();
    assert(!activeTools.includes("bash"));
    ok(await call({ action: "status" }));
    await commands.get("atlas")?.("exit", ctx);
    assert(activeTools.includes("bash"));
    return;
  }
  if (name === "atlas-bash-exit" || name === "atlas-bash-resume" || name === "atlas-no-bash") {
    assert(!activeTools.includes("bash"));
    assert(activeTools.includes("atlas_ledger"));
    activeTools.push("bash");
    const blocked = (await hook("tool_call", { toolName: "bash", input: { command: "true" } })) as { block?: boolean } | undefined;
    assert.equal(blocked?.block, true);
    assert(!activeTools.includes("bash"));
    if (name === "atlas-bash-resume" || name === "atlas-no-bash") {
      await hook("session_shutdown");
      assert(!activeTools.includes("bash"));
      install();
      await hook("session_start");
      assert(!activeTools.includes("bash"));
    }
    await commands.get("atlas")?.("exit", ctx);
    assert.equal(activeTools.includes("bash"), name !== "atlas-no-bash");
    assert(!activeTools.includes("atlas_ledger"));
    return;
  }
  if (name === "review-artifacts") {
    const reviews = join(dirname(planFile), "reviews");
    assert.match(await readFile(join(reviews, "001-high_accuracy-okay.md"), "utf8"), /Momus diagnostic/);
    assert.match(await readFile(join(reviews, "002-high_accuracy-reject.md"), "utf8"), /Oracle diagnostic/);
    assert((await ledger()).items.every((item) => item.status === "open" && item.receipt === undefined));
    return;
  }
  if (name === "review-artifacts-fresh") {
    const oldArtifacts = artifacts;
    artifacts = join(root, "new-session-artifacts");
    await mkdir(join(artifacts, "local", "prometheus"), { recursive: true });
    for (const file of ["integrity-plan.md", "prometheus/integrity.proposal.json"]) {
      await writeFile(join(artifacts, "local", file), await readFile(join(oldArtifacts, "local", file)));
    }
    sessionId = "fresh-approved-session";
    entries.length = 0;
    install();
    await hook("before_agent_start", { prompt: approvedHandoff(reference, plan), systemPrompt: [] });
    assert(reference?.startsWith("atlas://"), notices.join("\n"));
    const bundle = join(sessionManager.getSessionDir(), "atlas", reference.slice("atlas://".length, -"/plan.md".length));
    assert.match(await readFile(join(bundle, "reviews", "001-high_accuracy-okay.md"), "utf8"), /Momus diagnostic/);
    assert.match(await readFile(join(bundle, "reviews", "002-high_accuracy-reject.md"), "utf8"), /Oracle diagnostic/);
    assert.equal(await Bun.file(join(artifacts, "local", "integrity-plan.md.reviews", "001-high_accuracy-okay.md")).exists(), false);
    return;
  }
  if (name === "context-row-shape") {
    await assertContextRowShape(/Atlas execution \(active\)/, /<execution-ledger/);
    return;
  }
  if (name === "url-boundaries") {
    const approvedUrl = reference as string;
    assert.equal(InternalUrlRouter.instance().getHandler("atlas")?.spec.write, undefined);
    assert.deepEqual(InternalUrlRouter.instance().writeTier(approvedUrl, "replacement", undefined), {
      tier: "write",
      policy: "deny",
      reason: "atlas:// URLs are read-only",
    });
    await assert.rejects(
      InternalUrlRouter.instance().requireLocal(approvedUrl, "load plan from", {
        localProtocolOptions,
        sessionId: "foreign-session",
      }),
      /unavailable/,
    );
    assert.deepEqual(await loadOverallPlanReference(approvedUrl, localProtocolOptions), { path: approvedUrl, content: plan });
    const { AtlasStore } = await import("../plugins/omo-prometheus/src/atlas-store.ts");
    const approved = await new AtlasStore(sessionManager.getSessionDir()).find("integrity");
    const { AtlasPlanReferences } = await import("../plugins/omo-prometheus/src/atlas-plan-url.ts");
    const handler = InternalUrlRouter.instance().getHandler("atlas") as InstanceType<typeof AtlasPlanReferences>;
    const pending = handler.bind("pending-session", approved);
    handler.unbind(sessionId, approved.id);
    assert.equal(InternalUrlRouter.instance().getHandler("atlas"), handler);
    await pending;
    assert.deepEqual(await loadOverallPlanReference(approvedUrl, { getSessionId: () => "pending-session" }), {
      path: approvedUrl,
      content: plan,
    });
    await handler.bind(sessionId, approved);
    handler.unbind("pending-session", approved.id);
    assert.equal(
      await InternalUrlRouter.instance().requireLocal(approvedUrl, "load plan from", {
        sessionId: "native-child-session",
        localProtocolOptions,
        session: { localProtocolOptions } as ToolSession,
      }),
      planFile,
    );
    await assert.rejects(
      InternalUrlRouter.instance().requireLocal(approvedUrl, "load plan from", {
        sessionId: "native-child-session",
        localProtocolOptions,
      }),
      /unavailable/,
    );
    await assert.rejects(loadOverallPlanReference(approvedUrl, { getSessionId: () => "foreign-session" }), /unavailable/);
    await assert.rejects(InternalUrlRouter.instance().requireLocal(approvedUrl, "load plan from"), /unavailable/);
    for (const invalid of [approvedUrl.replace("/plan.md", "/ledger.json"), `${approvedUrl}?x=1`, `${approvedUrl}/../plan.md`]) {
      await assert.rejects(loadOverallPlanReference(invalid, localProtocolOptions));
    }
    const bundleDir = dirname(planFile);
    const movedBundle = `${bundleDir}-moved`;
    await rename(bundleDir, movedBundle);
    await symlink(movedBundle, bundleDir, "dir");
    try {
      await assert.rejects(loadOverallPlanReference(approvedUrl, localProtocolOptions), /backing changed/);
    } finally {
      await rm(bundleDir);
      await rename(movedBundle, bundleDir);
    }
    await writeFile(planFile, `${plan}\nChanged`);
    await assert.rejects(loadOverallPlanReference(approvedUrl, localProtocolOptions), /content changed/);
    await writeFile(planFile, plan);
    await commands.get("atlas")?.("exit", ctx);
    assert.equal(reference, "local://integrity-plan.md");
    assert.equal(InternalUrlRouter.instance().getHandler("atlas"), undefined);
    await assert.rejects(loadOverallPlanReference(approvedUrl, localProtocolOptions));
    await commands.get("atlas")?.("integrity", ctx);
    assert.deepEqual(await loadOverallPlanReference(approvedUrl, localProtocolOptions), { path: approvedUrl, content: plan });
    reference = "local://explicit-user-plan.md";
    await commands.get("atlas")?.("exit", ctx);
    assert.equal(reference, "local://explicit-user-plan.md");
    const foreignHandler = {
      scheme: "atlas",
      spec: { backing: "virtual" as const, selectors: "none" as const, immutable: true },
      resolve: async () => ({ url: approvedUrl, content: "", contentType: "text/plain" as const }),
    };
    InternalUrlRouter.instance().register(foreignHandler);
    await commands.get("atlas")?.("integrity", ctx);
    assert.equal(InternalUrlRouter.instance().getHandler("atlas"), foreignHandler);
    assert.equal(reference, "local://explicit-user-plan.md");
    refused(await call({ action: "status" }));
    await commands.get("atlas")?.("exit", ctx);
    assert.equal(InternalUrlRouter.instance().getHandler("atlas"), foreignHandler);
    InternalUrlRouter.instance().unregister("atlas");
    return;
  }
  if (name === "exit-during-url-binding") {
    await commands.get("atlas")?.("exit", ctx);
    const { AtlasPlanReferences } = await import("../plugins/omo-prometheus/src/atlas-plan-url.ts");
    const original = AtlasPlanReferences.prototype.bind;
    let entered!: () => void;
    let continueBind!: () => void;
    const atBind = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const resumeBind = new Promise<void>((resolve) => {
      continueBind = resolve;
    });
    AtlasPlanReferences.prototype.bind = async function (session, approved) {
      entered();
      await resumeBind;
      return original.call(this, session, approved);
    };
    try {
      const entering = commands.get("atlas")?.("integrity", ctx);
      await atBind;
      await commands.get("atlas")?.("exit", ctx);
      continueBind();
      await entering;
      assert.equal(reference, "local://integrity-plan.md");
      assert.equal(InternalUrlRouter.instance().getHandler("atlas"), undefined);
      refused(await call({ action: "status" }));
    } finally {
      continueBind();
      AtlasPlanReferences.prototype.bind = original;
    }
    return;
  }
  if (name === "parallel-url-bindings") {
    const firstUrl = reference as string;
    const firstSession = sessionId;
    const { AtlasStore } = await import("../plugins/omo-prometheus/src/atlas-store.ts");
    const second = await new AtlasStore(sessionManager.getSessionDir()).create({
      name: "parallel",
      content: plan,
      cwd: root,
      sourcePlanPath: "local://parallel-plan.md",
      sourceSessionId: "approved-origin",
      proposedByToolCallId: "parallel-proposal",
      availableAgents: ["task", "reviewer"],
    });
    sessionId = "parallel-session";
    entries.length = 0;
    reference = "local://PLAN.md";
    const { loadLegacyPiModule } = await import("@oh-my-pi/pi-coding-agent/extensibility/plugins/legacy-pi-compat");
    const loaded = (await loadLegacyPiModule(
      fileURLToPath(new URL("../plugins/omo-prometheus/src/omo-prometheus.ts", import.meta.url)),
    )) as {
      default: typeof register;
    };
    assert.notEqual(loaded.default, register, "the host reload must use a distinct extension module identity");
    install(loaded.default); // Native loads use distinct module identities, but share the host's router.
    await hook("session_start");
    await commands.get("atlas")?.("parallel", ctx);
    const secondUrl = reference as string;
    assert.equal(secondUrl, `atlas://${second.id}/plan.md`);
    assert.deepEqual(await loadOverallPlanReference(secondUrl, localProtocolOptions), { path: secondUrl, content: plan });
    await assert.rejects(loadOverallPlanReference(firstUrl, localProtocolOptions), /unavailable/);
    await commands.get("atlas")?.("exit", ctx);
    assert(InternalUrlRouter.instance().getHandler("atlas"), "the first Atlas session still owns its URL");
    assert.deepEqual(await loadOverallPlanReference(firstUrl, { getSessionId: () => firstSession }), {
      path: firstUrl,
      content: plan,
    });
    await assert.rejects(loadOverallPlanReference(secondUrl, localProtocolOptions), /unavailable/);
    return;
  }
  if (name === "resume-absolute-reference") {
    reference = planFile;
    await reload();
    assert(reference?.startsWith("atlas://"));
    assert.deepEqual(await loadOverallPlanReference(reference, localProtocolOptions), { path: reference, content: plan });
    ok(await call({ action: "status" }));
    return;
  }

  const prepare = async (
    id: string,
    shapeInput?: (input: Record<string, unknown>, current: ExecutionLedger) => Record<string, unknown>,
  ): Promise<PreparedAssignment> => {
    const result = await call({ action: "start", id });
    ok(result);
    const item = await row(id);
    const current = await ledger();
    const toolCallId = `dispatch-${sequence++}`;
    const assignment = {
      agent: item.dispatchAgent,
      task: `review_kind: compliance\natlas_assignment: ${JSON.stringify({ planSha256: current.planSha256, rows: { [id]: item.attempt } })}\nPerform ${item.title}; acceptance: ${item.acceptance}`,
      solutionSpace: "Known scoped assignment",
      ...(result.details?.outputSchema ? { outputSchema: result.details.outputSchema, schemaMode: "strict" } : {}),
    };
    const input = shapeInput ? shapeInput(assignment, current) : assignment;
    assert.equal(await hook("tool_call", { toolName: "task", toolCallId, input }), undefined);
    const startText = result.content.map((part: { text?: string }) => part.text ?? "").join("\n");
    return { item, current, toolCallId, input, startText };
  };
  const publish = async (
    prepared: PreparedAssignment,
    childAgentId: string,
    options: {
      parentId?: string;
      status?: "running" | "idle" | "aborted";
      content?: string;
      observe?: boolean;
      createdAt?: number;
      nativeStatus?: string;
      finalResult?: boolean;
      finalError?: string;
      asyncStatus?: string;
      index?: number;
    } = {},
  ) => {
    const content =
      options.content ??
      (prepared.item.id.startsWith("F")
        ? JSON.stringify({
            gateId: prepared.item.id,
            planSha256: prepared.current.planSha256,
            attempt: prepared.item.attempt,
            scope: prepared.item.reviewScope,
            verdict: "PASS",
            summary: "The named criteria were exercised",
            evidence: ["actual command and observed result"],
          })
        : "Implemented assigned behavior; command observed the expected result.");
    await writeFile(join(artifacts, `${childAgentId}.md`), content);
    const sessionFile = join(artifacts, `${childAgentId}.jsonl`);
    AgentRegistry.global().register({
      id: childAgentId,
      kind: "sub",
      displayName: childAgentId,
      parentId: options.parentId ?? "Main",
      session: null,
      sessionFile,
      status: options.status ?? "idle",
      createdAt: options.createdAt ?? prepared.item.startedAt ?? 0,
      history: { outputPath: join(artifacts, `${childAgentId}.md`) },
    });
    if (options.observe !== false)
      bus.emit(TASK_SUBAGENT_LIFECYCLE_CHANNEL, {
        id: childAgentId,
        agent: prepared.item.dispatchAgent,
        index: options.index ?? 0,
        status: options.nativeStatus ?? "completed",
        sessionFile,
        parentToolCallId: prepared.toolCallId,
      });
    if (options.asyncStatus !== undefined) {
      nativeJobs.push(nativeJob(childAgentId, options.asyncStatus));
      await hook("tool_result", {
        toolName: "task",
        toolCallId: prepared.toolCallId,
        input: prepared.input,
        isError: false,
        details: {
          results: [],
          async: { state: "running", jobId: `job-${childAgentId}`, type: "task" },
          progress: [{ id: childAgentId, index: 0 }],
        },
        content: [{ type: "text", text: "Native task scheduled" }],
      });
    } else if (options.finalResult !== false) {
      await hook("tool_result", {
        toolName: "task",
        toolCallId: prepared.toolCallId,
        input: prepared.input,
        isError: false,
        details: { results: [{ id: childAgentId, index: 0, exitCode: 0, aborted: false, error: options.finalError }] },
        content: [{ type: "text", text: options.finalError ?? "Native task finished" }],
      });
    }
  };
  const done = (id: string, childAgentId: string) =>
    call({ action: "done", id, childAgentId, evidence: "Inspected behavior and child output" });
  const finish = async (id: string) => {
    const prepared = await prepare(id);
    const child = `Child${sequence++}`;
    await publish(prepared, child);
    ok(await done(id, child));
    return child;
  };
  if (name === "steps-governance") {
    ok(await call({ action: "start", id: "T1" }));
    const item = await row("T1");
    const current = await ledger();
    const binding = `atlas_assignment: ${JSON.stringify({ planSha256: current.planSha256, rows: { T1: item.attempt } })}`;
    const stepped = (steps: string[]) => ({ agent: item.dispatchAgent, steps, solutionSpace: "Known scoped assignment" });
    assert.match((await dispatchTask(stepped([`Perform ${item.title}`, binding])))?.reason ?? "", /first entry of `steps`/);
    const input = stepped([`${binding}\nPerform ${item.title}`, "Report the evidence"]);
    const toolCallId = `stepped-${sequence++}`;
    assert.equal(await hook("tool_call", { toolName: "task", toolCallId, input }), undefined);
    await publish({ item, current, toolCallId, input }, "SteppedWorker");
    ok(await done("T1", "SteppedWorker"));
    assert.equal((await row("T1")).status, "done");
    return;
  }
  const tasksDone = async () => {
    await finish("T1");
    await finish("T2");
    await finish("T3");
  };
  const gatesDone = async () => {
    await finish("F1");
    await finish("F2");
    await finish("F3");
    await finish("F4");
  };
  if (name === "native-inflight-bound" || name === "native-inflight-research") {
    const researching = name === "native-inflight-research";
    const first = researching ? undefined : await prepare("T1");
    const toolCallId = first?.toolCallId ?? `research-${sequence++}`;
    const input = first?.input ?? { agent: "scout", task: "Read the module", solutionSpace: "Read-only diagnosis" };
    if (researching) assert.equal(await hook("tool_call", { toolName: "task", toolCallId, input }), undefined);
    const childAgentId = "InFlightNative";
    const job = nativeJob(childAgentId, "running");
    nativeJobs.push(job);
    const second = await prepare("T3");
    await publish(second, "ParallelWriter");
    ok(await done("T3", "ParallelWriter"));
    bus.emit(TASK_SUBAGENT_LIFECYCLE_CHANNEL, {
      id: childAgentId,
      agent: researching ? "scout" : "task",
      index: 0,
      status: "started",
      sessionFile: join(artifacts, `${childAgentId}.jsonl`),
      parentToolCallId: toolCallId,
    });
    await hook("tool_result", {
      toolName: "task",
      toolCallId,
      input,
      isError: false,
      details: { async: { state: "running", type: "task", jobId: job.id }, results: [], progress: [{ id: childAgentId, index: 0 }] },
      content: [],
    });
    assert.equal(await hook("tool_call", { toolName: "atlas_release", input: { reason: "No unbound hold" } }), undefined);
    ok(await call({ action: "reopen", id: "T3" }));
    const later = await prepare("T3");
    await publish(later, "LaterParallelWriter");
    ok(await done("T3", "LaterParallelWriter"));
    assert.equal(job.status, "running");
    job.status = "completed";
    await job.promise;
    if (first) {
      await publish(first, childAgentId);
      ok(await done("T1", childAgentId));
    }
    return;
  }
  if (name.includes("unbound-native")) {
    if (name === "unbound-native-task") {
      const previous = await prepare("T1");
      await publish(previous, "PreviousProcess", { status: "running", nativeStatus: "started", asyncStatus: "running" });
      const oldJob = nativeJobs.find((job) => job.agentId === "PreviousProcess");
      assert(oldJob);
      oldJob.status = "failed";
      await oldJob.promise;
      await hook("context", { messages: [] });
      await reload();
      nativeJobs.length = 0;
      assert.equal((await row("T1")).status, "open");
    }
    const verifier = name === "heavy-unbound-native-verifier";
    let started: Result;
    if (verifier) {
      const implementation = await prepare("T1");
      await publish(implementation, "VerifiedImplementation");
      ok(await done("T1", "VerifiedImplementation"));
      started = await call({ action: "verify", id: "T1" });
    } else {
      started = await call({ action: "start", id: "T1" });
    }
    ok(started);
    const current = await ledger();
    const item = await row("T1");
    const binding = `atlas_assignment: ${JSON.stringify({ planSha256: current.planSha256, [verifier ? "verify" : "rows"]: { T1: "previous-attempt" } })}`;
    const candidate = {
      agent: verifier ? item.verification?.dispatchAgent : item.dispatchAgent,
      task: `atlas_assignment: ${JSON.stringify({ planSha256: current.planSha256, [verifier ? "verify" : "rows"]: { T1: verifier ? item.verification?.attempt : item.attempt } })}\nPerform the current assignment`,
      ...(started.details?.outputSchema ? { outputSchema: started.details.outputSchema, schemaMode: "strict" } : {}),
      solutionSpace: "Known scoped assignment",
    };
    const childAgentId = "UnboundNative";
    const sessionFile = join(artifacts, `${childAgentId}.jsonl`);
    // Host modules load only inside the scenario child, after HOME and host state are isolated.
    const { renderSubagentUserPrompt } = await import("@oh-my-pi/pi-coding-agent/task/structured-subagent");
    const { renderStepPrompts } = await import("@oh-my-pi/pi-coding-agent/task/steps");
    let task = renderSubagentUserPrompt(`${binding}\nPerform the original assignment`);
    let context = "";
    if (name === "unbound-native-context") {
      task = renderSubagentUserPrompt("Perform the original assignment");
      context = `Shared constraints\n\n\n  ${binding}  \n\nUse this binding.`;
    } else if (name === "unbound-native-steps") {
      const prompts = renderStepPrompts([`${binding}\nImplement the first step`, "Report the checks"], true);
      task = renderSubagentUserPrompt(prompts[0] ?? "");
    } else if (name === "unbound-native-no-binding") {
      task = renderSubagentUserPrompt("Inspect the module without making edits");
    } else if (name === "unbound-native-other-plan") {
      task = renderSubagentUserPrompt(`atlas_assignment: ${JSON.stringify({ planSha256: "f".repeat(64), rows: { T1: "another-plan" } })}`);
    } else if (name === "unbound-native-conflicting") {
      context = `atlas_assignment: ${JSON.stringify({ planSha256: current.planSha256, rows: { T3: "another-attempt" } })}`;
    }
    const systemTemplate = await readFile(
      join(
        dirname(fileURLToPath(import.meta.resolve("@oh-my-pi/pi-coding-agent/config/settings"))),
        "../prompts/system/subagent-system-prompt.md",
      ),
      "utf8",
    );
    const init = {
      type: "session_init",
      id: "child-init",
      parentId: null,
      timestamp: new Date().toISOString(),
      task,
      systemPrompt: [hostPrompt.render(systemTemplate, { agent: "Worker", context, structured: true })],
      tools: ["read", "write", "yield"],
      agent: "task",
    };
    if (name === "unbound-native-unreadable") {
      await mkdir(sessionFile);
    } else if (!["unbound-native-missing", "unbound-native-research", "unbound-native-retry-init"].includes(name)) {
      await writeFile(
        sessionFile,
        `${[
          JSON.stringify({ type: "session", version: 3, id: "unbound-session", timestamp: new Date().toISOString(), cwd: root }),
          JSON.stringify(name === "unbound-native-malformed" ? { ...init, systemPrompt: 42 } : init),
        ].join("\n")}\n`,
      );
    }
    if (name === "unbound-native-torn-tail") await writeFile(sessionFile, `${await readFile(sessionFile, "utf8")}{"type":`);
    await writeFile(join(artifacts, `${childAgentId}.md`), "Claimed completion without an authenticated dispatch");
    AgentRegistry.global().register({
      id: childAgentId,
      kind: "sub",
      displayName: childAgentId,
      parentId: "Main",
      session: null,
      sessionFile,
      status: "running",
      history: { outputPath: join(artifacts, `${childAgentId}.md`) },
    });
    const researchCall = `research-${sequence++}`;
    const researchInput = { agent: "scout", task: "Inspect the module without editing", solutionSpace: "Read-only diagnosis" };
    if (name === "unbound-native-research")
      assert.equal(await hook("tool_call", { toolName: "task", toolCallId: researchCall, input: researchInput }), undefined);
    const job = nativeJob(childAgentId, "running");
    const settleJob = settleNativeJob;
    assert(settleJob);
    const rejected = Promise.withResolvers<void>();
    if (name === "unbound-native-rejected") job.promise = rejected.promise;
    nativeJobs.push(job);
    if (name === "unbound-native-research") {
      await hook("tool_result", {
        toolName: "task",
        toolCallId: researchCall,
        input: researchInput,
        isError: false,
        details: { async: { state: "running", type: "task", jobId: job.id }, results: [], progress: [{ id: childAgentId, index: 0 }] },
        content: [],
      });
    }
    const admitted = () => dispatchTask(candidate);
    const noHold = ["unbound-native-no-binding", "unbound-native-other-plan", "unbound-native-research"].includes(name);
    const first = await admitted();
    if (noHold) {
      assert.equal(first, undefined);
      const release = await hook("tool_call", { toolName: "atlas_release", input: { reason: "Inspect release guard" } });
      assert.equal(release, undefined);
      job.status = "completed";
      AgentRegistry.global().setStatus(childAgentId, "idle");
      refused(await done("T1", childAgentId));
      return;
    }
    assert.equal(first?.block, true);
    assert.match(first?.reason ?? "", /unbound native job guard.*UnboundNative.*job-UnboundNative/);
    const wide = [
      "unbound-native-missing",
      "unbound-native-unreadable",
      "unbound-native-malformed",
      "unbound-native-conflicting",
      "unbound-native-retry-init",
      "unbound-native-torn-tail",
    ].includes(name);
    assert.match(first?.reason ?? "", wide ? /All bound dispatch is paused/ : /Rows T1 are paused/);
    assert.match(first?.reason ?? "", /job settles.*result is not evidence/);
    assert.match(
      (
        await dispatchTask({
          ...candidate,
          task: `atlas_assignment: ${JSON.stringify({ planSha256: current.planSha256, verify: { T1: "pending-verifier" } })}`,
        })
      )?.reason ?? "",
      /unbound native job guard/,
    );
    assert.equal(await hook("tool_call", { toolName: "wait", input: {} }), undefined);
    assert.equal(await dispatchTask(researchInput), undefined);
    const release = (await hook("tool_call", { toolName: "atlas_release", input: { reason: "Inspect release guard" } })) as {
      reason?: string;
    };
    assert.match(release.reason ?? "", /unbound native job guard/);
    assert.match(release.reason ?? "", /Release is paused/);
    const repaired = ["unbound-native-retry-init", "unbound-native-torn-tail"].includes(name);
    if (repaired) {
      await writeFile(
        sessionFile,
        `${JSON.stringify({ type: "session", version: 3, id: "unbound-session", timestamp: new Date().toISOString(), cwd: root })}\n${JSON.stringify(init)}\n`,
      );
      assert.match((await admitted())?.reason ?? "", /Rows T1 are paused/);
    }
    ok(await call({ action: "start", id: "T3" }));
    const other = await row("T3");
    const otherInput = {
      agent: other.dispatchAgent,
      task: `atlas_assignment: ${JSON.stringify({ planSha256: current.planSha256, rows: { T3: other.attempt } })}\nImplement independent behavior`,
      solutionSpace: "Independent work",
    };
    const otherCall = `independent-${sequence++}`;
    const otherAdmission = (await hook("tool_call", { toolName: "task", toolCallId: otherCall, input: otherInput })) as
      | { reason?: string }
      | undefined;
    if (wide && !repaired) assert.match(otherAdmission?.reason ?? "", /All bound dispatch is paused/);
    else {
      assert.equal(otherAdmission, undefined);
      await publish({ item: other, current, toolCallId: otherCall, input: otherInput }, "IndependentWriter");
      ok(await done("T3", "IndependentWriter"));
    }
    assert.equal(job.status, "running");
    if (["unbound-native-exit", "unbound-native-switch", "unbound-native-shutdown"].includes(name)) {
      // AtlasStore imports host state, so it must load after the scenario's isolated HOME is active.
      const { AtlasStore } = await import("../plugins/omo-prometheus/src/atlas-store.ts");
      const rival = new AtlasStore(sessionManager.getSessionDir());
      const shared = await rival.find("integrity");
      if (name === "unbound-native-switch") await switchTo("another-session", [], "new");
      else if (name === "unbound-native-shutdown") await hook("session_shutdown");
      else await commands.get("atlas")?.("exit", ctx);
      await assert.rejects(rival.acquire(shared.id, "rival"), /live execution owner/);
      job.status = "completed";
      await job.promise;
      await hook("tool_result", { toolName: "task", toolCallId: "observe-settlement", isError: false, details: {}, content: [] });
      await rival.acquire(shared.id, "rival");
      return;
    }
    if (name === "unbound-native-cancel") {
      job.status = "cancelled";
      assert.match((await admitted())?.reason ?? "", /unbound native job guard/);
      nativeJobs.length = 0;
      assert.match((await admitted())?.reason ?? "", /unbound native job guard/);
      settleJob();
    } else if (name === "unbound-native-rejected") {
      rejected.reject(new Error("Native run rejected"));
    } else job.status = "completed";
    await job.promise.catch(() => undefined);
    AgentRegistry.global().setStatus(childAgentId, "idle");
    refused(await done("T1", childAgentId));
    const freshCall = `fresh-${sequence++}`;
    assert.equal(await hook("tool_call", { toolName: "task", toolCallId: freshCall, input: candidate }), undefined);
    await publish(
      { item: await row("T1"), current, toolCallId: freshCall, input: candidate },
      "FreshBoundWriter",
      verifier
        ? {
            content: JSON.stringify({
              rowId: "T1",
              planSha256: current.planSha256,
              attempt: item.verification?.attempt,
              scope: item.verification?.scope,
              verdict: "PASS",
              summary: "Fresh verification passed",
              evidence: ["Acceptance exercised"],
            }),
            createdAt: item.verification?.startedAt,
          }
        : {},
    );
    ok(await done("T1", "FreshBoundWriter"));
    assert.equal((await row("T1")).status, "done");
    return;
  }
  if (name === "retry-fail" || name === "retry-grant-changed" || name === "retry-auto-grant") {
    const fail = (childAgentId: string) =>
      call({
        action: "fail",
        id: "T1",
        childAgentId,
        check: "acceptance scenario",
        firstError: "expected 4, got 5",
        evidence: "Inspected terminal child output and reproduction",
        failureClass: "unknown",
      });
    let prepared = await prepare("T1");
    await publish(prepared, "FailedAcceptance", { observe: false, content: "acceptance scenario: expected 4, got 5" });
    refused(await fail("FailedAcceptance"));
    await publish(prepared, "FailedAcceptance", { content: "acceptance scenario: expected 4, got 5" });
    ok(await fail("FailedAcceptance"));
    const first = await row("T1");
    assert.equal(first.retry?.windows[0]?.failures.length, 1);
    const diagnostic = first.retry?.windows[0]?.failures[0];
    assert(diagnostic?.output);
    assert.equal(await readFile(diagnostic.output.path, "utf8"), "acceptance scenario: expected 4, got 5");
    assert.equal(first.receipt, undefined);
    ok(await fail("FailedAcceptance"));
    assert.equal((await row("T1")).retry?.windows[0]?.failures.length, 1);
    prepared = await prepare("T1");
    await publish(prepared, "NativeFailure", { finalError: "Native integration failed after behavior was exercised" });
    refused(await call({ action: "reopen", id: "T1" }));
    const replacement = (await hook("tool_call", {
      toolName: "task",
      toolCallId: "unrecorded-failure-replacement",
      input: prepared.input,
    })) as { block?: boolean };
    assert.equal(replacement.block, true);
    ok(await fail("NativeFailure"));
    assert.equal((await row("T1")).status, "blocked");
    assert.equal((await row("T1")).retry?.windows[0]?.stop?.reason, "signature");
    if (name === "retry-fail") {
      await reload();
      ok(await fail("NativeFailure"));
      assert.equal((await row("T1")).retry?.windows[0]?.failures.length, 2);
    }
    ok(await call({ action: "reopen", id: "T1" }));
    refused(await call({ action: "start", id: "T1" }));
    const refusal = await call({ action: "retry", id: "T1", evidence: "Different repair hypothesis" });
    refused(refusal);
    assert.match(refusal.content.map((part) => part.text ?? "").join("\n"), /Dispatch the rows that are ready/);
    if (name === "retry-fail") {
      // A row that is already running does not hold the retry request back; only the missing dialog refuses it here.
      ok(await call({ action: "start", id: "T3" }));
      interactive = false;
      const running = await call({ action: "retry", id: "T1", evidence: "Different repair hypothesis" });
      refused(running);
      assert.match(running.content.map((part) => part.text ?? "").join("\n"), /no confirmation dialog is available/);
      interactive = true;
    }
    ok(await call({ action: "block", id: "T3", evidence: "Independent task needs owner credentials" }));
    const grant = () =>
      call({ action: "retry", id: "T1", evidence: "Different repair hypothesis; unchanged acceptance", timeLimit: "14h" });
    if (name === "retry-auto-grant") {
      const text = (result: { content: { text?: string }[] }) => result.content.map((part) => part.text ?? "").join("\n");
      await mkdir(join(root, ".omp"), { recursive: true });
      await writeFile(
        join(root, ".omp", "plugin-overrides.json"),
        JSON.stringify({ settings: { "wows-omp-plugin-omo-prometheus": { atlasRetry: "approve", atlasAutoRetryLimit: 1 } } }),
      );
      await hook("session_start");
      // The setting decides without a dialog, so the grant succeeds even with no UI.
      interactive = false;
      const granted = await grant();
      ok(granted);
      assert.match(text(granted), /The atlasRetry setting \(approve\) approved it without asking/);
      assert.equal((await row("T1")).retry?.windows[1]?.grant?.decidedBy, "setting");
      assert.equal((await row("T1")).retry?.windows[1]?.timeLimitHours, 4);
      for (const child of ["SecondWindowA", "SecondWindowB"]) {
        await publish(await prepare("T1"), child, { content: "acceptance scenario: expected 4, got 5" });
        ok(await fail(child));
      }
      assert.equal((await row("T1")).retry?.windows[1]?.stop?.reason, "signature");
      const declined = await grant();
      refused(declined);
      const limited = text(declined);
      assert.match(limited, /The atlasRetry setting \(decline\) declined it without asking/);
      assert.match(limited, /the atlasAutoRetryLimit of 1/);
      assert.equal((await row("T1")).retry?.windows.length, 2);
      // A person may still grant past the limit.
      await writeFile(
        join(root, ".omp", "plugin-overrides.json"),
        JSON.stringify({ settings: { "wows-omp-plugin-omo-prometheus": { atlasRetry: "ask", atlasAutoRetryLimit: 1 } } }),
      );
      await hook("session_start");
      interactive = true;
      confirmAnswer = true;
      ok(await grant());
      assert.equal((await row("T1")).retry?.windows[2]?.grant?.decidedBy, "user");
      assert.equal((await row("T1")).retry?.windows[2]?.timeLimitHours, 14);
      assert(confirmTitles.some((title) => title.includes("Open a new retry window")));
      return;
    }
    interactive = false;
    refused(await grant());
    interactive = true;
    confirmAnswer = false;
    refused(await grant());
    assert.equal((await row("T1")).retry?.windows.length, 1);
    confirmAnswer = true;
    if (name === "retry-grant-changed") {
      const original = ctx.ui.select;
      ctx.ui.select = async (_title, options) => {
        ctx.ui.select = original;
        await commands.get("atlas")?.("exit", ctx);
        const accept = options[0];
        return typeof accept === "string" ? accept : accept?.label;
      };
      refused(await grant());
      assert.equal((await row("T1")).retry?.windows.length, 1);
      return;
    }
    const history = (await row("T1")).retry?.windows[0];
    ok(await grant());
    assert.equal((await row("T1")).status, "open");
    assert.equal((await row("T1")).retry?.windows.length, 2);
    assert.equal((await row("T1")).retry?.windows[1]?.timeLimitHours, 14);
    assert(decisions.some((decision) => decision.title.includes("14h")));
    assert.deepEqual((await row("T1")).retry?.windows[0], history);
    await finish("T1");
    assert.equal((await row("T1")).status, "done");
    return;
  }
  if (
    [
      "retry-single-policy-preflight",
      "retry-batch-policy-preflight",
      "retry-unapproved-model-preflight",
      "retry-disabled-model-validation",
      "retry-invalid-model-validation",
    ].includes(name)
  ) {
    const { TaskTool } = await import("@oh-my-pi/pi-coding-agent/task");
    const { cfgTaskBatch, cfgTaskPerCallModel, cfgTaskPerCallModelAllow } = await import("@oh-my-pi/pi-coding-agent/task/settings");
    const batch = name === "retry-batch-policy-preflight";
    const unapproved = name === "retry-unapproved-model-preflight";
    const disabled = name === "retry-disabled-model-validation";
    const invalidSelector = name === "retry-invalid-model-validation";
    const selector = "openai/fixture-unapproved";
    cfgTaskBatch.override(settings, batch);
    const session = { cwd: root, settings, hasUI: false, getSessionSpawns: () => "*", getSessionFile: () => null };
    if (unapproved) {
      const { buildModel } = await import("@oh-my-pi/pi-catalog/build");
      const models = [
        buildModel({
          api: "openai-completions",
          provider: "openai",
          id: "fixture-unapproved",
          name: "Unapproved model fixture",
          baseUrl: "https://example.invalid/v1",
          input: ["text"],
          contextWindow: 4096,
          maxTokens: 512,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        }),
      ];
      cfgTaskPerCallModelAllow.override(settings, ["openai/fixture-approved"]);
      Object.assign(session, {
        modelRegistry: { getAvailable: () => models, getAll: () => models, isBackgroundRefreshPending: () => false },
      });
    }
    cfgTaskPerCallModel.override(settings, unapproved || invalidSelector ? "on" : "off");
    const task = TaskTool.withAgents(session, []);
    const prepared = await prepare("T1", (input) => {
      if (unapproved || disabled || invalidSelector) return { ...input, model: invalidSelector ? "openai/*" : selector };
      const invalid = { ...input, outputSchema: "{broken" };
      return batch ? { context: "Implement the prerequisite", tasks: [invalid] } : invalid;
    });
    const result = await task.execute(prepared.toolCallId, prepared.input);
    assert.equal(result.isError, true);
    const message = result.content[0];
    assert(message?.type === "text");
    if (unapproved)
      assert.match(message.text, /^Task execution failed: Per-call model openai\/fixture-unapproved is not approved for agent /);
    else if (disabled) assert.match(message.text, /^Per-call model is disabled for task calls /);
    else if (invalidSelector) assert.match(message.text, /^The call has an invalid `model` value /);
    else assert.match(message.text, /Invalid caller output schema/);
    await hook("tool_result", { ...result, toolName: "task", toolCallId: prepared.toolCallId, input: prepared.input });
    ok(
      await call({
        action: "fail",
        id: "T1",
        failureClass: "harness",
        check: "native task preflight",
        firstError: message.text,
        evidence: "Inspected the native validation rejection before dispatch",
      }),
    );
    const current = await row("T1");
    const window = current.retry?.windows[0];
    assert.equal(window?.failures[0]?.origin, "dispatch");
    assert.equal(current.status, "in_progress");
    assert.equal(current.attempt, prepared.item.attempt);
    assert.equal(window?.harnessRepair, undefined);
    assert.equal(window?.openedAt, undefined);
    return;
  }
  if (name === "retry-native-launch-failure") {
    const { TaskTool } = await import("@oh-my-pi/pi-coding-agent/task");
    const { cfgTaskBatch } = await import("@oh-my-pi/pi-coding-agent/task/settings");
    cfgTaskBatch.override(settings, false);
    const blockedParent = join(root, "file-not-directory");
    await writeFile(blockedParent, "");
    const task = TaskTool.withAgents(
      { cwd: root, settings, hasUI: false, getSessionSpawns: () => "*", getSessionFile: () => join(blockedParent, "session.jsonl") },
      [],
    );
    const prepared = await prepare("T1");
    const originalNow = Date.now;
    const at = originalNow();
    const result = await (async () => {
      Date.now = () => at;
      try {
        return await task.execute(prepared.toolCallId, prepared.input);
      } finally {
        Date.now = originalNow;
      }
    })();
    assert.equal(result.isError, true);
    assert.deepEqual(result.details, { projectAgentsDir: null, results: [], totalDurationMs: 0 });
    const message = result.content[0];
    assert(message?.type === "text");
    assert.match(message.text, /^Task execution failed: Error: ENOTDIR/);
    await hook("tool_result", { ...result, toolName: "task", toolCallId: prepared.toolCallId, input: prepared.input });
    ok(
      await call({
        action: "fail",
        id: "T1",
        failureClass: "harness",
        check: "native task launch",
        firstError: message.text,
        evidence: "The native launch could not create its artifact directory",
      }),
    );
    const current = await row("T1");
    assert.equal(current.retry?.windows[0]?.failures[0]?.origin, "execution");
    assert(current.retry?.windows[0]?.harnessRepair);
    assert.equal(current.status, "open");
    return;
  }
  if (name === "retry-pre-spawn" || name === "retry-context-validation") {
    const prepared = await prepare("T1");
    const error =
      name === "retry-context-validation"
        ? "Missing `context`. Provide the shared background for this batch — goal, constraints, and any contract the tasks share."
        : "Missing `task`. Provide complete, self-contained instructions for the agent.";
    const fail = () =>
      call({
        action: "fail",
        id: "T1",
        check: "native dispatch",
        firstError: error,
        failureClass: "harness",
        evidence: "Inspected native task parameter validation before any child ran",
      });
    refused(await fail());
    for (let index = 0; index < 2; index += 1) {
      const toolCallId = index === 0 ? prepared.toolCallId : `malformed-${sequence++}`;
      if (index > 0) assert.equal(await hook("tool_call", { toolName: "task", toolCallId, input: prepared.input }), undefined);
      await hook("tool_result", {
        toolName: "task",
        toolCallId,
        input: prepared.input,
        isError: true,
        details: { results: [] },
        content: [{ type: "text", text: error }],
      });
      const guard = (await hook("tool_call", { toolName: "wait", toolCallId: `guard-${sequence++}`, input: {} })) as {
        block?: boolean;
        reason?: string;
      };
      assert.equal(guard.block, true);
      assert(guard.reason?.includes(toolCallId));
      assert(guard.reason?.includes(`${sessionId}:${toolCallId}:0`));
      ok(await fail());
      const current = await row("T1");
      assert.equal(current.status, "in_progress");
      assert.equal(current.attempt, prepared.item.attempt);
      assert.equal(current.startedAt, prepared.item.startedAt);
      assert.equal(current.retry?.windows[0]?.failures[index]?.origin, "dispatch");
      assert.equal(current.retry?.windows[0]?.failures[index]?.childAgentId, undefined);
      assert.equal(current.retry?.windows[0]?.openedAt, undefined);
      assert.equal(current.retry?.windows[0]?.harnessRepair, undefined);
      assert.equal(current.retry?.windows[0]?.stop, undefined);
      ok(await fail());
      await reload();
      ok(await fail());
      assert.equal((await row("T1")).retry?.windows[0]?.failures.length, index + 1);
      assert.equal((await row("T1")).attempt, prepared.item.attempt);
      assert.equal(await hook("tool_call", { toolName: "wait", toolCallId: `cleared-${sequence++}`, input: {} }), undefined);
    }
    const next = { ...prepared, toolCallId: `corrected-${sequence++}` };
    assert.equal(await hook("tool_call", { toolName: "task", toolCallId: next.toolCallId, input: next.input }), undefined);
    await publish(next, "CorrectedWorker");
    ok(await done("T1", "CorrectedWorker"));
    assert.equal((await row("T1")).status, "done");
    assert.equal((await row("T1")).attempt, prepared.item.attempt);
    assert.equal((await row("T1")).retry?.windows[0]?.harnessRepair, undefined);
    return;
  }
  if (name === "retry-batch-validation" || name === "retry-batch-after-spawn") {
    const items: LedgerItem[] = [];
    for (const id of ["T1", "T3"]) {
      ok(await call({ action: "start", id }));
      items.push(await row(id));
    }
    const current = await ledger();
    const input = {
      context: "Independent implementation assignments",
      tasks: items.map((item) => ({
        agent: item.dispatchAgent,
        task: `atlas_assignment: ${JSON.stringify({ planSha256: current.planSha256, rows: { [item.id]: item.attempt } })}\nImplement ${item.title}`,
      })),
    };
    const toolCallId = `batch-${sequence++}`;
    assert.equal(await hook("tool_call", { toolName: "task", toolCallId, input }), undefined);
    const error = "Task 2 is missing `task`. Every task needs complete, self-contained instructions.";
    const first = { item: items[0] as LedgerItem, current, input, toolCallId };
    if (name === "retry-batch-after-spawn") await publish(first, "BatchSucceeded", { finalResult: false });
    await hook("tool_result", {
      toolName: "task",
      toolCallId,
      input,
      isError: true,
      details: { results: name === "retry-batch-after-spawn" ? [{ id: "BatchSucceeded", index: 0, exitCode: 0 }] : [] },
      content: [{ type: "text", text: error }],
    });
    if (name === "retry-batch-after-spawn") ok(await done("T1", "BatchSucceeded"));
    for (const item of items.filter((item) => name === "retry-batch-validation" || item.id === "T3")) {
      ok(
        await call({
          action: "fail",
          id: item.id,
          check: "native batch",
          firstError: error,
          failureClass: "harness",
          evidence: "Inspected native batch result and lifecycle observations",
        }),
      );
      const updated = await row(item.id);
      assert.equal(updated.retry?.windows[0]?.failures[0]?.origin, name === "retry-batch-validation" ? "dispatch" : "execution");
      assert.equal(updated.status, name === "retry-batch-validation" ? "in_progress" : "open");
      if (name === "retry-batch-validation") {
        assert.equal(updated.attempt, item.attempt);
        assert.equal(updated.retry?.windows[0]?.openedAt, undefined);
        assert.equal(updated.retry?.windows[0]?.harnessRepair, undefined);
      } else assert(updated.retry?.windows[0]?.harnessRepair);
    }
    if (name === "retry-batch-validation") {
      const correctedCall = `corrected-batch-${sequence++}`;
      assert.equal(await hook("tool_call", { toolName: "task", toolCallId: correctedCall, input }), undefined);
      for (const [index, item] of items.entries())
        await publish({ item, current, input, toolCallId: correctedCall }, `CorrectedBatch${index}`, { index, finalResult: false });
      await hook("tool_result", {
        toolName: "task",
        toolCallId: correctedCall,
        input,
        isError: false,
        details: { results: items.map((_, index) => ({ id: `CorrectedBatch${index}`, index, exitCode: 0 })) },
        content: [],
      });
      for (const [index, item] of items.entries()) {
        ok(await done(item.id, `CorrectedBatch${index}`));
        assert.equal((await row(item.id)).status, "done");
      }
    }
    return;
  }
  if (name === "retry-post-spawn" || name === "retry-ambiguous-spawn") {
    for (let index = 0; index < 2; index += 1) {
      const prepared = await prepare("T1");
      const error = "Missing `task`. Provide complete, self-contained instructions for the agent.";
      const childAgentId = `Executed${index}`;
      if (name === "retry-post-spawn") await publish(prepared, childAgentId, { finalError: error });
      else
        await hook("tool_result", {
          toolName: "task",
          toolCallId: prepared.toolCallId,
          input: prepared.input,
          isError: true,
          details: { results: [] },
          content: [{ type: "text", text: "runner could not start" }],
        });
      ok(
        await call({
          action: "fail",
          id: "T1",
          ...(name === "retry-post-spawn" ? { childAgentId } : {}),
          failureClass: "harness",
          check: "native execution",
          firstError: error,
          evidence: "Inspected owned native failure",
        }),
      );
      const current = await row("T1");
      assert.equal(current.retry?.windows[0]?.failures[index]?.origin, "execution");
      assert(current.retry?.windows[0]?.harnessRepair);
      assert.equal(current.status, index === 0 ? "open" : "blocked");
    }
    return;
  }
  if (["retry-expiry-settled", "heavy-retry-expiry-settled", "retry-expiry-settling", "retry-expiry-fresh"].includes(name)) {
    const prepared = await prepare("T1");
    const settling = name === "retry-expiry-settling";
    await publish(prepared, "OriginalWorker", settling ? { status: "running", nativeStatus: "started", finalResult: false } : {});
    ok(await call({ action: "status" }));
    const current = await ledger();
    const window = current.items[0]?.retry?.windows[0];
    assert(window?.openedAt);
    window.openedAt = Date.now() - 4 * 60 * 60 * 1000;
    await writeFile(ledgerFile, JSON.stringify(current));
    ok(await call({ action: "status" }));
    const stopped = await row("T1");
    assert.equal(stopped.status, "blocked");
    assert.equal(stopped.attempt, prepared.item.attempt);
    assert.equal(stopped.startedAt, prepared.item.startedAt);
    assert.equal(stopped.receipt, undefined);
    assert.equal(stopped.retry?.windows[0]?.stop?.reason, "elapsed");
    refused(await done("T1", "OriginalWorker"));
    if (settling) {
      refused(await call({ action: "retry", id: "T1", evidence: "Wait for terminal success" }));
      await publish(prepared, "OriginalWorker");
    }
    ok(await call({ action: "block", id: "T3", evidence: "Waiting for owner credentials" }));
    const history = structuredClone(stopped.retry?.windows);
    ok(await call({ action: "retry", id: "T1", evidence: "Record the original child's inspected successful result" }));
    assert.deepEqual((await row("T1")).retry?.windows.slice(0, -1), history);
    assert.equal((await row("T1")).attempt, prepared.item.attempt);
    if (name === "retry-expiry-fresh") {
      refused(await call({ action: "start", id: "T1" }));
      const reopened = await call({ action: "reopen", id: "T1", evidence: "Owner chose fresh implementation work" });
      ok(reopened);
      assert.doesNotMatch(reopened.content.map((part) => part.text ?? "").join("\n"), /atlas_ledger amend before start/);
      assert.equal((await row("T1")).attempt, undefined);
      const fresh = await prepare("T1");
      assert.notEqual(fresh.item.attempt, prepared.item.attempt);
      refused(await done("T1", "OriginalWorker"));
      await publish(fresh, "FreshWorker");
      ok(await done("T1", "FreshWorker"));
      assert((await row("T1")).retry?.windows[1]?.openedAt);
      assert.equal((await row("T1")).receipt?.childAgentId, "FreshWorker");
      return;
    }
    ok(await done("T1", "OriginalWorker"));
    const recorded = await row("T1");
    assert.equal(recorded.receipt?.childAgentId, "OriginalWorker");
    assert.equal(recorded.receipt?.attempt, prepared.item.attempt);
    assert.equal(recorded.status, name.startsWith("heavy-") ? "in_progress" : "done");
    if (name.startsWith("heavy-")) {
      assert.deepEqual(recorded.verification, {});
      ok(await call({ action: "verify", id: "T1" }));
      assert((await row("T1")).verification?.attempt);
    }
    assert.equal(recorded.retry?.windows[1]?.openedAt, undefined);
    assert.deepEqual(recorded.retry?.windows[1]?.failures, []);
    return;
  }
  if (name === "retry-expiry-live") {
    const prepared = await prepare("T1");
    await publish(prepared, "ExpiredWorker", { status: "running", nativeStatus: "started", finalResult: false });
    const current = await ledger();
    const window = current.items[0]?.retry?.windows[0];
    assert(window);
    window.openedAt = Date.now() - 4 * 60 * 60 * 1000;
    await writeFile(ledgerFile, JSON.stringify(current));
    const status = await call({ action: "status" });
    ok(status);
    assert.match(status.content.map((part) => part.text).join("\n"), /ExpiredWorker/);
    assert.equal((await row("T1")).status, "blocked");
    assert.equal((await row("T1")).retry?.windows[0]?.stop?.reason, "elapsed");
    refused(await call({ action: "retry", id: "T1", evidence: "New window" }));
    await publish(prepared, "ExpiredWorker", { finalError: "Expired worker failed during final integration" });
    refused(await done("T1", "ExpiredWorker"));
    assert.equal((await row("T1")).receipt, undefined);
    ok(await call({ action: "block", id: "T3", evidence: "Waiting for owner credentials" }));
    ok(await call({ action: "retry", id: "T1", evidence: "Owner grants a new hypothesis after expired work settled" }));
    refused(await done("T1", "ExpiredWorker"));
    ok(
      await call({
        action: "fail",
        id: "T1",
        childAgentId: "ExpiredWorker",
        check: "native integration",
        firstError: "Expired worker failed during final integration",
        evidence: "Inspected final native failure after elapsed cancellation",
      }),
    );
    ok(await call({ action: "start", id: "T1" }));
    return;
  }
  if (name === "retry-native-cancellation") {
    let prepared = await prepare("T1");
    await publish(prepared, "KilledWorker", { status: "running", nativeStatus: "started", asyncStatus: "running" });
    const cancelled = nativeJobs.find((job) => job.agentId === "KilledWorker");
    assert(cancelled && settleNativeJob);
    cancelled.status = "cancelled";
    settleNativeJob();
    await publish(prepared, "KilledWorker", { status: "aborted", nativeStatus: "aborted", finalResult: false });
    await hook("context", { messages: [] });
    ok(await call({ action: "block", id: "T1", evidence: "Owner cancelled the native worker before changing direction" }));
    assert.equal((await row("T1")).retry?.windows[0]?.failures.length, 0);
    assert.equal((await row("T1")).retry?.windows[0]?.harnessRepair, undefined);
    ok(await call({ action: "reopen", id: "T1" }));
    prepared = await prepare("T1");
    await publish(prepared, "AbortedRegistryFailure", { status: "aborted", nativeStatus: "aborted", asyncStatus: "running" });
    const failed = nativeJobs.find((job) => job.agentId === "AbortedRegistryFailure");
    assert(failed);
    failed.errorText = "Specific native integration error: missing isolated patch artifact";
    await rm(join(artifacts, "AbortedRegistryFailure.md"));
    failed.status = "failed";
    await hook("context", { messages: [] });
    refused(await done("T1", "AbortedRegistryFailure"));
    ok(
      await call({
        action: "fail",
        id: "T1",
        childAgentId: "AbortedRegistryFailure",
        check: "native isolation integration",
        evidence: "Inspected the owned async job errorText and aborted registry entry",
      }),
    );
    const failure = (await row("T1")).retry?.windows[0]?.failures[0];
    assert.equal(failure?.firstError, failed.errorText);
    assert(failure?.output);
    assert((await readFile(failure.output.path, "utf8")).includes(failed.errorText));
    assert.equal((await row("T1")).retry?.windows[0]?.failures.length, 1);
    await finish("T1");
    assert.equal((await row("T1")).status, "done");
    return;
  }
  if (name === "delivery-repair" || name === "delivery-pr") {
    await tasksDone();
    await gatesDone();
    const gates = (await ledger()).gates.map((gate) => gate.receipt);
    let delivery = await prepare("P1");
    const originalAttempt = delivery.item.attempt;
    if (name === "delivery-repair") {
      await publish(delivery, "DeliveryFailed", {
        content: "PR 42 head abc base main: CI check 17 failed",
        finalError: "Native integration failed after remote inspection",
      });
      refused(await done("P1", "DeliveryFailed"));
      ok(
        await call({
          action: "fail",
          id: "P1",
          childAgentId: "DeliveryFailed",
          check: "CI check 17",
          firstError: "integration scenario failed",
          evidence: "PR 42 head abc base main, check 17 failed",
          failureClass: "unknown",
        }),
      );
      ok(
        await call({
          action: "fix",
          id: "P1",
          title: "Repair review defect",
          acceptance: "fresh affected QA and CI pass",
          tier: "HEAVY",
          evidence: "PR 42 check 17",
          agent: "task",
        }),
      );
      assert.equal((await row("X1")).origin, "P1");
      assert.deepEqual((await row("P1")).dependsOn, ["F1", "F2", "F3", "F4", "X1"]);
      refused(await call({ action: "start", id: "P1" }));
      const repair = await prepare("X1");
      await publish(repair, "Repair", { content: "Committed repair; affected real-surface QA passes with artifacts" });
      ok(await done("X1", "Repair"));
      const started = await call({ action: "verify", id: "X1" });
      ok(started);
      const item = await row("X1");
      const current = await ledger();
      const toolCallId = `dispatch-${sequence++}`;
      const input = {
        agent: item.verification?.dispatchAgent,
        task: `atlas_assignment: ${JSON.stringify({ planSha256: current.planSha256, verify: { X1: item.verification?.attempt } })}\nVerify affected QA without fixes`,
        outputSchema: started.details?.outputSchema,
        schemaMode: "strict",
      };
      assert.equal(await hook("tool_call", { toolName: "task", toolCallId, input }), undefined);
      await publish({ item, current, toolCallId, input }, "RepairVerifier", {
        createdAt: item.verification?.startedAt,
        content: JSON.stringify({
          rowId: "X1",
          planSha256: current.planSha256,
          attempt: item.verification?.attempt,
          scope: item.verification?.scope,
          verdict: "PASS",
          summary: "Affected QA independently verified",
          evidence: ["native output and scenario"],
        }),
      });
      ok(await done("X1", "RepairVerifier"));
      delivery = await prepare("P1");
      assert.notEqual(delivery.item.attempt, originalAttempt);
      assert.deepEqual(
        (await ledger()).gates.map((gate) => gate.receipt),
        gates,
      );
      assert.equal((await row("P1")).retry?.windows[0]?.failures.length, 1);
    }
    await publish(delivery, "Delivered", {
      content:
        name === "delivery-pr"
          ? "PR 42 open head def base main, handed off without merge"
          : "PR 42 head def base main: required checks and review satisfied, no blocking requests, merged commit abc",
    });
    ok(await done("P1", "Delivered"));
    assert.equal((await row("P1")).status, "done");
    assert.equal((await ledger()).delivery, name === "delivery-pr" ? "pr" : "ship");
    return;
  }

  if (name === "atlas-autocomplete") {
    await tasksDone();
    await gatesDone();
    // A fully verified plan exits immediately, without the early-exit prompt.
    await commands.get("atlas")?.("exit", ctx);
    assert.equal(confirmations, 0);
    refused(await call({ action: "status" }));
    // Host-dependent storage stays inside the isolated child process.
    const { AtlasStore } = await import("../plugins/omo-prometheus/src/atlas-store.ts");
    const store = new AtlasStore(sessionManager.getSessionDir());
    const current = await store.create({
      name: "Current work",
      content: plan,
      cwd: root,
      sourcePlanPath: "local://current-plan.md",
      sourceSessionId: "approved-origin",
      proposedByToolCallId: "current-proposal",
      availableAgents: ["task", "reviewer"],
    });
    const foreign = join(root, "other-workspace");
    await mkdir(foreign);
    await store.create({
      name: "Foreign work",
      content: plan,
      cwd: foreign,
      sourcePlanPath: "local://foreign-plan.md",
      sourceSessionId: "approved-origin",
      proposedByToolCallId: "foreign-proposal",
      availableAgents: ["task", "reviewer"],
    });
    await commands.get("atlas")?.("", ctx);
    const complete = completions.get("atlas");
    assert(complete);
    assert.deepEqual(complete("Current"), [{ value: "Current work", label: "Current work", description: current.id }]);
    assert.deepEqual(complete(current.id.slice(0, 14)), [{ value: "Current work", label: "Current work", description: current.id }]);
    assert.equal(complete("integrity"), null);
    assert.equal(complete("Foreign"), null);
    assert.match(menuRenders.at(-1) ?? "", /Current work/);
    assert.doesNotMatch(menuRenders.at(-1) ?? "", /Foreign work/);
    menuKey = { id: "enter" };
    await commands.get("atlas")?.("", ctx);
    assert.equal(reference, `atlas://${current.id}/plan.md`);
    assert(menuNodes.length > 0 && menuNodes.every((node) => node.disposed), "a settled /atlas menu keeps live nodes");
    return;
  }

  if (name === "atlas-dispatch") {
    await commands.get("atlas")?.("exit", ctx);
    refused(await call({ action: "status" }));
    const { AtlasStore } = await import("../plugins/omo-prometheus/src/atlas-store.ts");
    const store = new AtlasStore(sessionManager.getSessionDir());
    const work = await store.create({
      name: "Dispatch work",
      content: plan,
      cwd: root,
      sourcePlanPath: "local://dispatch-plan.md",
      sourceSessionId: "approved-origin",
      proposedByToolCallId: "dispatch-proposal",
      availableAgents: ["task", "reviewer"],
    });
    const kickoffs = () => sent.filter(({ message }) => message.customType === "wows-omp-omo-prometheus.atlas-start");
    // Enter in a session that already has a conversation asks where to run, then starts on its own.
    entries.push({ type: "message", message: { role: "user", content: "earlier question" } });
    menuKey = { id: "enter" };
    const refusal = "Exit precise mode (/precise) before entering Atlas.";
    const expectRefusal = async (run: () => Promise<unknown>) => {
      const before = entries.slice();
      const beforeNotices = notices.length;
      const originalSession = sessionId;
      const originalReference = reference;
      await run();
      assert.deepEqual(entries, before);
      assert.deepEqual(notices.slice(beforeNotices), [refusal]);
      assert.equal(sessionId, originalSession);
      assert.equal(reference, originalReference);
      refused(await call({ action: "status" }));
    };
    const atlas = commands.get("atlas");
    assert(atlas);
    precise = true;
    await expectRefusal(() => atlas(work.id, ctx));
    await expectRefusal(() => hook("input", { text: `/atlas ${work.id}`, source: "interactive" }));
    await expectRefusal(() => atlas("", ctx));
    assert.equal(selections.length, 0);
    assert.equal(kickoffs().length, 0);
    precise = false;
    await commands.get("atlas")?.("", ctx);
    assert.deepEqual(selections.at(-1)?.options, ["Start in a new session", "Start in this session", "Cancel"]);
    assert.match(sessionId, /^fresh-/);
    assert.equal(reference, `atlas://${work.id}/plan.md`);
    ok(await call({ action: "status" }));
    assert.equal(kickoffs().length, 1);
    assert.deepEqual(sent.at(-1)?.options, { triggerTurn: true, deliverAs: "followUp" });
    const executedEntries = structuredClone(entries);
    await commands.get("atlas")?.("exit", ctx);
    refused(await call({ action: "status" }));

    // Resume lists sessions that executed the plan, newest first, and returns there without a kickoff.
    const sessionsDir = sessionManager.getSessionDir();
    const writeSession = async (id: string, modified: number) => {
      const file = join(sessionsDir, `${id}.jsonl`);
      const lines = [{ type: "title", v: 1, title: `${id} title` }, { type: "session", version: 3, id, cwd: root }, ...executedEntries];
      await writeFile(file, `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`);
      await utimes(file, modified, modified);
      sessionFiles.set(file, { id, entries: executedEntries });
    };
    await writeSession("older-worker", 1_000_000);
    await writeSession("newer-worker", 2_000_000);
    menuKey = { id: "shift+r", text: "R" };
    precise = true;
    await expectRefusal(() => atlas(`resume ${work.id}`, ctx));
    await expectRefusal(() => atlas("", ctx));
    precise = false;
    await commands.get("atlas")?.("", ctx);
    const choices = selections.at(-1)?.options ?? [];
    assert.equal(choices.length, 2);
    assert.match(choices[0] ?? "", /newer-worker title/);
    assert.match(choices[1] ?? "", /older-worker title/);
    assert.equal(sessionId, "newer-worker");
    assert.equal(reference, `atlas://${work.id}/plan.md`);
    ok(await call({ action: "status" }));
    assert.equal(kickoffs().length, 1);
    assert.match(notices.at(-1) ?? "", /Atlas resumed Dispatch work/);
    return;
  }

  if (name === "cycle") {
    refused(await call({ action: "status" }));
    assert.notEqual(await hook("tool_call", { toolName: "task", toolCallId: "bad", input: { task: "implement" } }), undefined);
    assert.equal(await hook("session_stop"), undefined);
    return;
  }
  if (name.startsWith("fresh-handoff")) {
    if (name !== "fresh-handoff") {
      const markerFile = join(artifacts, "local", "prometheus", "integrity.proposal.json");
      const marker = JSON.parse(await readFile(markerFile, "utf8"));
      marker.version = Number(name.at(-1));
      delete marker.bashWasActive;
      delete marker.reviewHistory;
      await writeFile(markerFile, JSON.stringify(marker));
    }
    entries.length = 0;
    sessionId = "fresh-approved-session";
    install();
    await hook("before_agent_start", {
      prompt: approvedHandoff(reference, plan),
      systemPrompt: [],
    });
    assert(reference?.startsWith("atlas://"), notices.join("\n"));
    planFile = join(sessionManager.getSessionDir(), "atlas", reference.slice("atlas://".length, -"/plan.md".length), "plan.md");
    ledgerFile = join(dirname(planFile), "ledger.json");
    ok(await call({ action: "status" }));
    await finish("T1");
    assert(!activeTools.includes("bash"));
    await commands.get("atlas")?.("exit", ctx);
    assert.equal(activeTools.includes("bash"), name === "fresh-handoff");
    return;
  }
  if (name === "compact-after-save-and-quit") {
    // Native "Save and quit" exits plan mode without approval and opens a new session; the proposal stays in the old one.
    const savedEntries = structuredClone(entries);
    const savedSessionId = sessionId;
    await switchTo("fresh-after-save", [], "new");
    await switchTo(savedSessionId, savedEntries, "resume");
    // Pre-prompt auto-compaction in the resumed session is not a plan approval.
    await hook("session_before_compact");
    await hook("session_compact");
    assert.equal(reference, "local://integrity-plan.md");
    refused(await call({ action: "status" }));
    const { AtlasStore } = await import("../plugins/omo-prometheus/src/atlas-store.ts");
    assert.equal((await new AtlasStore(sessionManager.getSessionDir()).list()).length, 0);
    return;
  }
  if (name.startsWith("compact-")) {
    const sourceReference = reference;
    await hook("session_before_compact");
    await hook("session_compact");
    const boundUrl = reference;
    assert(reference?.startsWith("atlas://"), notices.join("\n"));
    planFile = join(sessionManager.getSessionDir(), "atlas", reference.slice("atlas://".length, -"/plan.md".length), "plan.md");
    ledgerFile = join(dirname(planFile), "ledger.json");
    const originalLedgerId = (await ledger()).ledgerId;
    // The host restores its source local:// reference after the session_compact callback.
    reference = name.endsWith("reference-mismatch") ? "local://unrelated-plan.md" : sourceReference;
    const indentedCodeMismatch = name === "compact-indented-code-inline-mismatch";
    const inlineMismatch = name.endsWith("inline-mismatch");
    const inline =
      inlineMismatch && !indentedCodeMismatch
        ? plan.replace("prerequisite behavior is observed", "prerequisite behavior is ignored")
        : plan;
    const rendered = approvedHandoff(reference, inline);
    const prompt = indentedCodeMismatch ? rendered.replace("\n    |---|\n", "\n    |------|\n") : rendered;
    const queued = name.startsWith("compact-queued");
    const message = {
      role: name.endsWith("user-role") ? "user" : "developer",
      content: [{ type: "text", text: prompt }],
      attribution: name.endsWith("user-attribution") ? "user" : "agent",
      synthetic: true,
      timestamp: Date.now(),
    };
    if (queued) await hook("context", { messages: [message] });
    else await hook("before_agent_start", { prompt, systemPrompt: [] });
    if (name === "compact-handoff" || name === "compact-queued-handoff") {
      ok(await call({ action: "status" }));
      ok(await call({ action: "start", id: "T1" }));
      assert.equal(reference, boundUrl);
      if (queued) {
        reference = sourceReference;
        await hook("context", { messages: [message] });
        refused(await call({ action: "status" }));
        assert.equal(reference, sourceReference, "consumed native compact handoff must not authorize a later reference overwrite");
      }
    } else {
      refused(await call({ action: "status" }));
      assert.notEqual(reference, boundUrl);
      if (inlineMismatch) assert.match(notices.at(-1) ?? "", /compact approval handoff differs from the exact approved plan/);
    }
    assert.equal((await ledger()).ledgerId, originalLedgerId);
    // Loading host-dependent storage stays inside the isolated child process.
    const { AtlasStore } = await import("../plugins/omo-prometheus/src/atlas-store.ts");
    assert.equal((await new AtlasStore(sessionManager.getSessionDir()).list()).length, 1);
    return;
  }
  if (name === "resume-missing-ledger") {
    await rm(ledgerFile);
    reference = "local://PLAN.md";
    await reload();
    assert.equal(reference, "local://PLAN.md");
    await hook("before_agent_start", { prompt: "Continue", systemPrompt: [] });
    refused(await call({ action: "status" }));
    await assert.rejects(readFile(ledgerFile), { code: "ENOENT" });
    assert.equal(await hook("session_stop"), undefined);
    return;
  }
  if (name === "resume-approved-reference") {
    // Since omp 18.18 a restarted session restores the reference of its last native approval.
    reference = "local://integrity-plan.md";
    await reload();
    assert(reference?.startsWith("atlas://"));
    ok(await call({ action: "status" }));
    return;
  }
  if (name === "resume-reference-mismatch") {
    reference = "local://other-plan.md";
    await reload();
    assert.equal(reference, "local://other-plan.md");
    refused(await call({ action: "status" }));
    return;
  }
  if (name === "resume-invalid-approval") {
    const marker = JSON.parse(await readFile(approvalFile(), "utf8")) as Record<string, unknown>;
    marker.planSha256 = "0".repeat(64);
    await writeFile(approvalFile(), JSON.stringify(marker));
    reference = "local://PLAN.md";
    await reload();
    assert.equal(reference, "local://PLAN.md");
    refused(await call({ action: "status" }));
    return;
  }
  if (name === "resume-missing-provenance") {
    const marker = JSON.parse(await readFile(approvalFile(), "utf8")) as Record<string, unknown>;
    delete marker.proposedByToolCallId;
    await writeFile(approvalFile(), JSON.stringify(marker));
    const checkpoint = entries.findLast(
      (entry) =>
        entry !== null && typeof entry === "object" && "customType" in entry && entry.customType === "wows-omp-omo-prometheus.state",
    );
    assert(checkpoint && typeof checkpoint === "object" && "data" in checkpoint && checkpoint.data && typeof checkpoint.data === "object");
    const data: Record<string, unknown> = { ...checkpoint.data };
    delete data.proposedByToolCallId;
    entries.push({ type: "custom", customType: "wows-omp-omo-prometheus.state", data });
    reference = "local://PLAN.md";
    await reload();
    assert.equal(reference, "local://PLAN.md");
    refused(await call({ action: "status" }));
    return;
  }
  if (name === "concurrent") {
    const [first, independent] = await Promise.all([prepare("T1"), prepare("T3")]);
    await Promise.all([publish(first, "First"), publish(independent, "Independent")]);
    const results = await Promise.all([done("T1", "First"), done("T3", "Independent")]);
    results.forEach(ok);
    assert.equal((await row("T1")).status, "done");
    assert.equal((await row("T3")).status, "done");
    assert.equal((await row("T2")).status, "open");
    return;
  }
  if (name === "multi-row") {
    ok(await call({ action: "start", id: "T1" }));
    ok(await call({ action: "start", id: "T3" }));
    const current = await ledger();
    const first = await row("T1");
    const third = await row("T3");
    const toolCallId = "multi-row-dispatch";
    const input = {
      agent: "task",
      task: `atlas_assignment: ${JSON.stringify({ planSha256: current.planSha256, rows: { T1: first.attempt, T3: third.attempt } })}\nImplement both independent criteria.`,
    };
    assert.equal(await hook("tool_call", { toolName: "task", toolCallId, input }), undefined);
    await publish({ item: first, current, toolCallId, input }, "Combined", {
      createdAt: Math.max(first.startedAt ?? 0, third.startedAt ?? 0),
    });
    ok(await done("T1", "Combined"));
    ok(await done("T3", "Combined"));
    const second = await prepare("T2");
    refused(await done("T2", "Combined"));
    await publish(second, "Second");
    ok(await done("T2", "Second"));
    return;
  }
  if (name === "invalid-ledger") {
    for (const mutation of ["changed-plan", "corrupt", "missing"]) {
      const original = await readFile(ledgerFile, "utf8");
      if (mutation === "changed-plan") await writeFile(planFile, `${plan}\nChanged acceptance`);
      if (mutation === "corrupt") await writeFile(ledgerFile, "{broken");
      if (mutation === "missing") await rm(ledgerFile);
      refused(await call({ action: "status" }));
      refused(await call({ reason: "claim complete" }, "atlas_release"));
      assert.notEqual(await hook("tool_call", { toolName: "task", toolCallId: "blocked", input: { task: "implement" } }), undefined);
      assert.equal(await hook("session_stop"), undefined);
      assert.equal(confirmations, 0);
      await writeFile(planFile, plan);
      await writeFile(ledgerFile, original);
    }
    await hook("input", { text: "/atlas exit", source: "user" });
    assert.equal(
      await hook("tool_call", { toolName: "task", toolCallId: "outside", input: { agent: "task", task: "ordinary work" } }),
      undefined,
    );
    return;
  }
  if (name === "ordering") {
    refused(await call({ action: "start", id: "T2" }));
    refused(await call({ action: "done", id: "T1", childAgentId: "Bogus", evidence: "agent://Bogus PASS" }));
    refused(await call({ action: "start", id: "F1" }));
    await tasksDone();
    const fidelity = await prepare("F4");
    await publish(fidelity, "StaleAttempt", {
      content: JSON.stringify({
        gateId: "F4",
        planSha256: fidelity.current.planSha256,
        attempt: "stale-attempt",
        verdict: "PASS",
        summary: "claims success",
        evidence: ["report"],
      }),
    });
    refused(await done("F4", "StaleAttempt"));
    await publish(fidelity, "Fidelity");
    ok(await done("F4", "Fidelity"));
    await finish("F1");
    return;
  }
  if (name === "progress-guard" || name === "progress-guard-todo-veto") {
    activeTools = [...activeTools, "todo"];
    const refreshTodo = (op: string) =>
      hook("tool_result", {
        toolName: "todo",
        toolCallId: `todo-${sequence++}`,
        isError: false,
        content: [],
        details: { op, phases: todoPhases, storage: "session" },
      });
    const guarded = async (toolName: string, input: Record<string, unknown> = {}, toolCallId = `guarded-${sequence++}`) => {
      const result = (await hook("tool_call", { toolName, toolCallId, input })) as { reason?: string } | undefined;
      return result?.reason;
    };
    const started = await call({ action: "start", id: "T1" });
    ok(await call({ action: "start", id: "T3" }));
    const startText = started.content.map((part: { text?: string }) => part.text ?? "").join("\n");
    assert(startText.startsWith("Refresh the todo HUD now"), startText);
    assert(!startText.includes("| Acceptance |"), "a changed-row result renders the compact ledger");
    const current = await ledger();
    const bind = (item: LedgerItem) => ({
      agent: item.dispatchAgent,
      task: `atlas_assignment: ${JSON.stringify({ planSha256: current.planSha256, rows: { [item.id]: item.attempt } })}\nPerform ${item.title}`,
    });
    const [first, third] = [await row("T1"), await row("T3")];
    assert.match((await guarded("task", bind(first))) ?? "", /todo HUD/);
    assert.match((await guarded("wait")) ?? "", /todo HUD/);
    await refreshTodo("view");
    assert.match((await guarded("wait")) ?? "", /todo HUD/);
    if (name === "progress-guard-todo-veto") {
      const release = { reason: "Inspect eligibility" };
      assert.match((await guarded("atlas_release", release)) ?? "", /todo HUD/);
      const { TodoTool } = await import("@oh-my-pi/pi-coding-agent/tools/todo");
      const todo = new TodoTool({
        cwd: root,
        settings,
        hasUI: false,
        getSessionSpawns: () => "*",
        getSessionFile: () => join(root, "main.jsonl"),
        getTodoPhases: live.getTodoPhases,
        setTodoPhases: live.setTodoPhases,
        applyTodoChange: () => ({ kind: "refused", message: "The todo backend rejected the refresh" }),
      });
      const saved = todoPhases;
      const input = { op: "start" as const, task: `T1. ${first.title}` };
      const toolCallId = `todo-${sequence++}`;
      assert.equal(await guarded("todo", input, toolCallId), undefined);
      const result = await todo.execute(toolCallId, input);
      assert.equal(result.isError, true);
      assert.equal(result.details?.uncommitted, "refused");
      assert.equal(await hook("tool_result", { ...result, toolName: "todo", toolCallId, input }), undefined);
      assert.deepEqual(todoPhases, saved);
      assert.deepEqual(
        [await guarded("wait"), await guarded("atlas_release", release), await guarded("task", bind(first))],
        [undefined, undefined, undefined],
      );
      return;
    }
    await refreshTodo("start");
    const dispatched = [];
    for (const [item, child] of [
      [first, "FinishedFirst"],
      [third, "FinishedThird"],
    ] as const) {
      const toolCallId = `dispatch-${sequence++}`;
      const input = bind(item);
      assert.equal(await guarded("task", input, toolCallId), undefined);
      dispatched.push({ prepared: { item, current, toolCallId, input, startText }, child });
    }
    for (const { prepared, child } of dispatched) await publish(prepared, child);
    assert.match((await guarded("wait")) ?? "", /T1, T3 has a final result/);
    assert.match((await guarded("task", { agent: "scout", task: "Read the module layout" })) ?? "", /T1, T3/);
    ok(await done("T1", "FinishedFirst"));
    await refreshTodo("done");
    assert.match((await guarded("wait")) ?? "", /T3 has a final result/);
    assert.equal(await guarded("task", bind(third)), undefined, "a replacement child for the finished row may dispatch");
    assert.equal(await guarded("wait"), undefined);
    return;
  }
  if (name === "progress-reports") {
    const text = (result: { content: { text?: string }[] }) => result.content.map((part) => part.text ?? "").join("\n");
    assert.doesNotMatch(text(await call({ action: "start", id: "T1" })), /Progress report/, "reports are off by default");
    await mkdir(join(root, ".omp"), { recursive: true });
    await writeFile(
      join(root, ".omp", "plugin-overrides.json"),
      JSON.stringify({ settings: { "wows-omp-plugin-omo-prometheus": { progressReports: true } } }),
    );
    await hook("session_start");
    assert.match(text(await call({ action: "start", id: "T3" })), /write the dispatch block/);
    assert.match(text(await call({ action: "block", id: "T3", evidence: "Needs the vendor SDK" })), /write the outcome block for this row/);
    const prepared = (await hook("before_agent_start", { prompt: "Continue.", systemPrompt: [] })) as { systemPrompt: string[] };
    assert.match(prepared.systemPrompt.join("\n"), /<progress-reports>/);
    return;
  }
  if (name === "ask-guard") {
    const asked = async () => {
      const result = (await hook("tool_call", { toolName: "ask", toolCallId: `ask-${sequence++}`, input: { questions: [] } })) as
        | { reason?: string }
        | undefined;
      return result?.reason;
    };
    const continuation = async () => {
      const result = (await hook("session_stop")) as { additionalContext?: string } | undefined;
      return result?.additionalContext ?? "";
    };
    assert.match((await asked()) ?? "", /Atlas ask guard: .*T1 \(dispatchable\), T3 \(dispatchable\)/);
    ok(await call({ action: "start", id: "T3" }));
    ok(await call({ action: "block", id: "T1", evidence: "Which storage backend should T1 use?" }));
    assert.match((await asked()) ?? "", /T3 \(in progress\)/, "a running row keeps the session free of ask");
    assert.match(await continuation(), /Dispatch the next unblocked items/);
    ok(await call({ action: "block", id: "T3", evidence: "The user must integrate the vendor SDK" }));
    assert.equal(await asked(), undefined, "once only blocked rows and their dependents remain, ask is allowed");
    const stalled = await continuation();
    assert.match(stalled, /Nothing can move without the user/);
    assert.match(stalled, /T1: Which storage backend should T1 use\?; T3: The user must integrate the vendor SDK/);
    assert.match(stalled, /Call ask now/);
    ok(await call({ action: "reopen", id: "T3", evidence: "Integrated by the user in commit abc123" }));
    assert.match((await asked()) ?? "", /T3 \(dispatchable\)/);
    ok(await call({ action: "start", id: "T3" }));
    refused(await call({ action: "await", id: "T3", evidence: "Start Docker so the database tests can run" }));
    const waiting = await row("T3");
    const current = await ledger();
    const dispatch = {
      agent: waiting.dispatchAgent,
      task: `atlas_assignment: ${JSON.stringify({ planSha256: current.planSha256, rows: { T3: waiting.attempt } })}\nPerform ${waiting.title}`,
      solutionSpace: "Known scoped assignment",
    };
    assert.equal(await hook("tool_call", { toolName: "task", toolCallId: `dispatch-${sequence++}`, input: dispatch }), undefined);
    refused(await call({ action: "await", id: "T1", evidence: "Which storage backend should T1 use?" }));
    ok(await call({ action: "await", id: "T3", evidence: "Start Docker so the database tests can run" }));
    assert.equal(await asked(), undefined, "a row whose live child waits on the user no longer holds ask back");
    assert.match(await continuation(), /T3 \(child live, waiting\): Start Docker so the database tests can run/);
    const answer = { name: "docker", question: "Is Docker running now?", answer: "Yes" };
    const askEnded = (details: Record<string, unknown>) =>
      hook("tool_execution_end", { toolName: "ask", toolCallId: `ask-${sequence++}`, result: { content: [], details }, isError: false });
    await askEnded({ answers: [] });
    await askEnded({ answers: [answer], timedOut: true });
    await askEnded({
      answers: [
        { ...answer, answer: "" },
        { name: "note", question: "Anything else?", answer: "  " },
      ],
    });
    assert.equal(await asked(), undefined, "a form nobody answered keeps the mark");
    await askEnded({ answers: [answer] });
    assert.match((await asked()) ?? "", /T3 \(in progress\)/, "the user's answer ends the mark");
    return;
  }
  if (name === "gate-fix") {
    assert.equal(todoPhases.find((phase) => phase.name === "Atlas tasks")?.tasks[0]?.status, "pending");
    assert.equal(todoPhases.find((phase) => phase.name === "Atlas final gates")?.tasks[0]?.status, "pending");
    await tasksDone();
    await finish("F1");
    const review = await prepare("F2");
    assert.match(review.startText ?? "", /^gate_scope: full$/m);
    await publish(review, "Rejecting", {
      content: JSON.stringify({
        gateId: "F2",
        planSha256: review.current.planSha256,
        attempt: review.item.attempt,
        verdict: "FAIL",
        summary: "snapshot retention test is nondeterministic",
        evidence: ["expected 8 keys, got 10"],
      }),
    });
    ok(await done("F2", "Rejecting"));
    refused(await call({ action: "fix", id: "F2", evidence: "nondeterministic test", title: "Stabilize retention test" }));
    refused(await call({ action: "fix", id: "T2", evidence: "x", title: "x", acceptance: "x" }));
    const fixed = await call({
      action: "fix",
      id: "F2",
      evidence: "snapshot retention test is nondeterministic",
      title: "Stabilize retention test",
      acceptance: "the retention test passes on repeated runs",
      tier: "HEAVY",
    });
    ok(fixed);
    assert.match(fixed.content.map((part) => part.text ?? "").join("\n"), /X1 is LIGHT whatever tier was requested/);
    assert.equal((await row("X1")).tier, "light");
    assert.deepEqual(todoPhases.find((phase) => phase.name === "Atlas fixes")?.tasks, [
      { content: "X1. Stabilize retention test", status: "pending" },
    ]);
    // This host import must follow isolated HOME setup, like the other host modules above.
    const { applyOpsToPhases } = await import("@oh-my-pi/pi-coding-agent/tools/todo");
    const finished = todoPhases.find((phase) => phase.name === "Atlas tasks")?.tasks[0]?.content;
    assert(finished);
    const normalized = applyOpsToPhases(todoPhases, [{ op: "done", task: finished }]);
    assert.deepEqual(normalized.errors, []);
    // The host keeps one running item, which rewrites some parallel Atlas row the ledger still holds elsewhere.
    assert.notDeepEqual(normalized.phases, todoPhases);
    live.setTodoPhases(normalized.phases);
    const priorWrites = entries.length;
    const correctedResult = await hook("tool_result", {
      toolName: "todo",
      toolCallId: "todo-refresh",
      isError: false,
      content: [],
      details: { op: "done", phases: normalized.phases, storage: "session" },
    });
    assert(correctedResult && typeof correctedResult === "object" && "details" in correctedResult);
    const correctedDetails = correctedResult.details;
    assert(correctedDetails && typeof correctedDetails === "object" && "phases" in correctedDetails);
    assert.deepEqual(correctedDetails.phases, todoPhases);
    assert.equal(todoPhases.find((phase) => phase.name === "Atlas fixes")?.tasks[0]?.status, "pending");
    assert(entries.length > priorWrites);
    const persisted = entries.at(-1);
    assert(persisted && typeof persisted === "object" && "customType" in persisted && "data" in persisted);
    assert.equal(persisted.customType, "user_todo_edit");
    assert.deepEqual(persisted.data, { phases: todoPhases });
    assert.equal(todoPhases.find((phase) => phase.name === "Atlas final gates")?.tasks[0]?.status, "completed");
    assert.equal(todoPhases.find((phase) => phase.name === "Atlas final gates")?.tasks[1]?.status, "pending");
    refused(await call({ action: "start", id: "F2" }));
    await finish("X1");
    assert.equal(todoPhases.find((phase) => phase.name === "Atlas fixes")?.tasks[0]?.status, "completed");
    const rerun = await prepare("F2");
    assert.match(rerun.startText ?? "", /^gate_scope: confirmation$/m);
    await publish(rerun, "Confirming", {
      content: JSON.stringify({
        gateId: "F2",
        planSha256: rerun.current.planSha256,
        attempt: rerun.item.attempt,
        scope: "confirmation",
        verdict: "FAIL",
        summary: "the retention test is stable; a sibling test sleeps",
        evidence: ["retention test passed five runs", "sibling.test.ts:12 sleeps 50 ms"],
        failure: { failureClass: "product", check: "code quality", firstError: "sibling test uses a fixed sleep", priorResolved: true },
        findings: [{ kind: "new", consequence: "none", summary: "sibling.test.ts:12 uses a fixed 50 ms sleep" }],
      }),
    });
    refused(
      await call({
        action: "fail",
        id: "F2",
        childAgentId: "Confirming",
        check: "code quality",
        firstError: "sibling test uses a fixed sleep",
        evidence: "Inspected the gate output",
      }),
    );
    const confirmed = await done("F2", "Confirming");
    ok(confirmed);
    assert.match(confirmed.content.map((part) => part.text ?? "").join("\n"), /F2 is recorded as PASS[^\n]*deferred as O1/);
    const confirmedGate = await row("F2");
    assert.equal(confirmedGate.status, "done");
    assert.equal(confirmedGate.retry?.windows[0]?.failures.length, 1);
    const [observation] = (await ledger()).deferred;
    assert.equal(observation?.origin, "F2");
    assert.match(observation?.reason ?? "", /fixed 50 ms sleep/);
    refused(await call({ reason: "verified completion" }, "atlas_release"));
    ok(await call({ action: "triage", id: "O1", disposition: "wontfix", evidence: "test-only sleep without product effect" }));
    await finish("F3");
    await finish("F4");
    const current = await ledger();
    assert.deepEqual(
      [...current.items, ...current.fixes, ...current.gates].map((item) => [item.id, item.status]),
      [
        ["T1", "done"],
        ["T2", "done"],
        ["T3", "done"],
        ["X1", "done"],
        ["F1", "done"],
        ["F2", "done"],
        ["F3", "done"],
        ["F4", "done"],
      ],
    );
    // Host-dependent storage stays inside the isolated child process.
    const { gateResults } = await import("../plugins/omo-prometheus/src/atlas-store.ts");
    assert.deepEqual(
      gateResults(current, dirname(planFile)).find((gate) => gate.gateId === "F2"),
      { gateId: "F2", verdict: "PASS", summary: "the retention test is stable; a sibling test sleeps" },
    );
    ok(await call({ reason: "verified completion" }, "atlas_release"));
    return;
  }
  if (name === "gate-diverging") {
    const text = (result: { content: { text?: string }[] }) => result.content.map((part) => part.text ?? "").join("\n");
    await tasksDone();
    for (const gate of ["F1", "F3", "F4"]) await finish(gate);
    const reject = async (child: string, firstError: string, repaired: boolean) => {
      const review = await prepare("F2");
      await publish(review, child, {
        content: JSON.stringify({
          gateId: "F2",
          planSha256: review.current.planSha256,
          attempt: review.item.attempt,
          scope: review.item.reviewScope,
          verdict: "FAIL",
          summary: firstError,
          evidence: [firstError],
          failure: { failureClass: "product", check: "code quality", firstError, ...(repaired ? { priorResolved: true } : {}) },
          findings: [{ kind: repaired ? "regression" : "new", consequence: "none", summary: firstError }],
        }),
      });
      ok(await done("F2", child));
    };
    await reject("RejectA", "panel spec Debug prints the obfs password", false);
    await reject("RejectB", "panel spec Debug prints the TLS private key", true);
    assert.equal((await row("F2")).status, "open");
    await reject("RejectC", "panel spec Debug prints the REALITY short id", true);
    const diverged = await row("F2");
    assert.equal(diverged.status, "blocked");
    assert.equal(diverged.retry?.windows[0]?.stop?.reason, "diverging");
    const limitation = "Code quality review; Debug output of panel specifications is an accepted known limitation";
    const resolve = () =>
      call({ action: "retry", id: "F2", evidence: "Debug output of panel specifications is never logged", acceptance: limitation });
    const missing = await call({ action: "retry", id: "F2", evidence: "Debug output of panel specifications is never logged" });
    refused(missing);
    assert.match(text(missing), /F2 is diverging, so the owner chooses how it ends/);
    await mkdir(join(root, ".omp"), { recursive: true });
    await writeFile(
      join(root, ".omp", "plugin-overrides.json"),
      JSON.stringify({ settings: { "wows-omp-plugin-omo-prometheus": { atlasRetry: "approve" } } }),
    );
    await hook("session_start");
    interactive = false;
    const unattended = await resolve();
    refused(unattended);
    assert.match(text(unattended), /only the user resolves a diverging row/);
    assert.equal((await row("F2")).retry?.windows.length, 1);
    interactive = true;
    confirmAnswer = true;
    const resolved = await resolve();
    ok(resolved);
    assert.match(text(resolved), /R1 records the known limitation as F2's acceptance in force/);
    const dialog = decisions.at(-1);
    assert.match(dialog?.title ?? "", /^F2 keeps surfacing different defects\. How should it end\?/);
    assert.deepEqual(
      dialog?.options.map((option) => option.label),
      ["Accept the remaining finding as a known limitation of F2", "Keep repairing F2", "Keep F2 blocked", "Review full details"],
    );
    const current = await ledger();
    assert.deepEqual(
      current.rulings.map((ruling) => [ruling.id, ruling.rowId, ruling.acceptance, ruling.decidedBy]),
      [["R1", "F2", limitation, "user"]],
    );
    assert.equal((await row("F2")).retry?.windows[1]?.grant?.resolution, "limit");
    const rerun = await prepare("F2");
    assert.match(rerun.startText ?? "", /^gate_scope: confirmation$/m);
    assert.match(rerun.startText ?? "", /F2 acceptance was amended by R1/);
    assert.match(
      rerun.startText ?? "",
      /- R1 F2: Code quality review; Debug output of panel specifications is an accepted known limitation/,
    );
    await publish(rerun, "Accepting");
    ok(await done("F2", "Accepting"));
    await reload();
    ok(await call({ action: "status" }));
    assert.equal((await row("F2")).status, "done");
    return;
  }
  if (name === "heavy-diverging-redo") {
    const text = (result: { content: { text?: string }[] }) => result.content.map((part) => part.text ?? "").join("\n");
    const planSha256 = (await ledger()).planSha256;
    const verify = async (child: string) => {
      const implemented = await prepare("T1");
      await publish(implemented, `${child}Implementer`);
      ok(await done("T1", `${child}Implementer`));
      const started = await call({ action: "verify", id: "T1" });
      ok(started);
      const current = await row("T1");
      const marker = `atlas_assignment: ${JSON.stringify({ planSha256, verify: { T1: current.verification?.attempt } })}`;
      const input = {
        agent: current.verification?.dispatchAgent,
        task: `${marker}\nVerify T1 and report; never fix.`,
        solutionSpace: "Verification only",
        outputSchema: started.details?.outputSchema,
        schemaMode: "strict",
      };
      const verifier: PreparedAssignment = { item: current, current: await ledger(), toolCallId: `dispatch-${sequence++}`, input };
      assert.equal(await hook("tool_call", { toolName: "task", toolCallId: verifier.toolCallId, input }), undefined);
      return { implemented, verifier, scope: current.verification?.scope };
    };
    const reject = async (child: string, firstError: string, repaired: boolean) => {
      const { verifier, scope } = await verify(child);
      await publish(verifier, child, {
        createdAt: verifier.item.verification?.startedAt,
        content: JSON.stringify({
          rowId: "T1",
          planSha256,
          attempt: verifier.item.verification?.attempt,
          scope,
          verdict: "FAIL",
          summary: firstError,
          evidence: [firstError],
          failure: { failureClass: "product", check: "release on close", firstError, ...(repaired ? { priorResolved: true } : {}) },
          findings: [{ kind: repaired ? "regression" : "new", consequence: "none", summary: firstError }],
        }),
      });
      ok(await done("T1", child));
      return scope;
    };
    assert.equal(await reject("VerifierA", "reservation is kept after the client closes", false), "full");
    assert.equal(await reject("VerifierB", "a client FIN is treated as a disconnect", true), "confirmation");
    assert.equal(await reject("VerifierC", "FIN then close keeps the reservation", true), "confirmation");
    assert.equal((await row("T1")).retry?.windows[0]?.stop?.reason, "diverging");
    ok(await call({ action: "block", id: "T3", evidence: "Independent task needs owner credentials" }));
    confirmAnswer = false;
    const resolved = await call({
      action: "retry",
      id: "T1",
      evidence: "241 bytes stay reserved until the accept timeout",
      acceptance: "prerequisite behavior observed; a half-closed peer may keep 241 bytes until the accept timeout",
    });
    ok(resolved);
    assert.match(text(resolved), /Start T1 again as a reimplementation/);
    assert.equal((await ledger()).rulings.length, 0);
    await reload();
    const redone = await verify("Redone");
    assert.match(redone.implemented.startText ?? "", /The owner chose to redo T1 with another design/);
    assert.equal(redone.scope, "full");
    return;
  }
  if (name === "isolated-sync-merge-failure" || name === "isolated-async-merge-failure") {
    const { renderIsolationSummary } = await import("@oh-my-pi/pi-coding-agent/task/isolation-runner");
    const { formatTaskResultSummary } = await import("@oh-my-pi/pi-coding-agent/task/result-summary");
    let sibling: LedgerItem | undefined;
    if (name === "isolated-sync-merge-failure") {
      ok(await call({ action: "start", id: "T3" }));
      sibling = await row("T3");
    }
    const prepared = await prepare("T1", (input, current) => {
      const isolated = { ...input, isolated: true };
      if (!sibling) return isolated;
      const siblingInput = {
        agent: sibling.dispatchAgent,
        isolated: true,
        task: `atlas_assignment: ${JSON.stringify({ planSha256: current.planSha256, rows: { T3: sibling.attempt } })}\nExecute T3`,
      };
      return { context: "Independent work", tasks: [isolated, siblingInput] };
    });
    const failed: SingleResult = {
      id: "ConflictedWorker",
      index: 0,
      agent: "task",
      agentSource: "bundled",
      task: "Implement the prerequisite",
      exitCode: 0,
      output: "The change passed its unit check in isolation.",
      stderr: "",
      truncated: false,
      durationMs: 10,
      tokens: 10,
      requests: 1,
      isolated: true,
      branchName: "omp/task/ConflictedWorker",
    };
    const mergeSummary = renderIsolationSummary({
      kind: "branch-merge-failed",
      branchName: failed.branchName,
      conflict: "The parent and task edited the same line in src/value.ts",
    });
    const failedText = formatTaskResultSummary(failed, { totalDurationMs: failed.durationMs, mergeSummary });
    if (sibling) {
      const { toolCallId, input } = prepared;
      const successful: SingleResult = { ...failed, id: "AppliedWorker", index: 1, task: "Execute T3", branchName: undefined };
      const quoted = formatTaskResultSummary(
        { ...failed, id: "AppliedWorker.Nested" },
        { totalDurationMs: failed.durationMs, mergeSummary },
      );
      successful.output = `No changes were needed. A nested result I inspected:\n${quoted}`;
      await publish(prepared, failed.id, { content: failed.output, finalResult: false });
      await publish({ ...prepared, item: sibling }, successful.id, {
        content: successful.output,
        finalResult: false,
        index: 1,
      });
      await hook("tool_result", {
        toolName: "task",
        toolCallId,
        input,
        isError: false,
        details: { results: [failed, successful] },
        content: [{ type: "text", text: `${failedText}\n\n${formatTaskResultSummary(successful, { totalDurationMs: 10 })}` }],
      });
      ok(await done("T3", successful.id));
    } else {
      await publish(prepared, failed.id, { content: failed.output, asyncStatus: "running" });
      const job = nativeJobs.find((job) => job.agentId === failed.id);
      assert(job);
      job.resultText = failedText;
      job.status = "completed";
      await hook("context", { messages: [] });
    }
    refused(await done("T1", failed.id));
    assert.equal((await row("T1")).receipt, undefined);
    ok(
      await call({
        action: "fail",
        id: "T1",
        childAgentId: failed.id,
        check: "native integration",
        evidence: "Inspected the merge conflict",
      }),
    );
    const item = await row("T1");
    const failure = item.retry?.windows[0]?.failures[0];
    assert.equal(item.status, "open");
    assert.equal(failure?.origin, "execution");
    assert(failure?.output);
    assert.match(await readFile(failure.output.path, "utf8"), /src\/value\.ts/);
    return;
  }
  if (name === "final-native-outcome") {
    let prepared = await prepare("T1");
    assert.doesNotMatch(prepared.startText ?? "", /earlier attempts/);
    await publish(prepared, "EarlyCompletion", { finalResult: false });
    refused(await done("T1", "EarlyCompletion"));
    await publish(prepared, "CaptureFailed", { finalError: "Isolated patch capture failed after subprocess completion" });
    refused(await done("T1", "CaptureFailed"));
    refused(await call({ action: "reopen", id: "T1" }));
    ok(
      await call({
        action: "fail",
        id: "T1",
        childAgentId: "CaptureFailed",
        check: "native patch capture",
        firstError: "isolated patch capture failed",
        evidence: "Native final integration error inspected",
      }),
    );
    prepared = await prepare("T1");
    const preserved = (await row("T1")).retry?.windows[0]?.failures[0]?.output?.path;
    assert(preserved && prepared.startText?.includes("earlier attempts") && prepared.startText.includes(preserved));
    await publish(prepared, "PendingCapture", { asyncStatus: "running" });
    refused(await done("T1", "PendingCapture"));
    const pending = nativeJobs.find((job) => job.agentId === "PendingCapture");
    assert(pending);
    pending.status = "failed";
    refused(await done("T1", "PendingCapture"));
    ok(
      await call({
        action: "fail",
        id: "T1",
        childAgentId: "PendingCapture",
        check: "native async capture",
        firstError: "async final integration failed",
        evidence: "Native final job failure inspected",
      }),
    );
    prepared = await prepare("T1");
    await publish(prepared, "SuccessfulCapture", { asyncStatus: "completed" });
    await hook("context", { messages: [] });
    nativeJobs.length = 0;
    ok(await done("T1", "SuccessfulCapture"));
    assert.equal((await row("T1")).status, "done");
    assert.equal((await row("T2")).status, "open");
    return;
  }
  if (
    name === "wake-ownership" ||
    name === "wake-native-success" ||
    name === "wake-native-failure" ||
    name === "wake-missing-lifecycle" ||
    name === "wake-without-fresh-output" ||
    name === "wake-published-after-empty"
  ) {
    const emptyWake = name === "wake-without-fresh-output" || name === "wake-published-after-empty";
    const prepared = await prepare("T1");
    await publish(prepared, "WokenChild", {
      asyncStatus: "completed",
      nativeStatus: name === "wake-missing-lifecycle" ? "started" : "completed",
    });
    if (name === "wake-ownership") ok(await done("T1", "WokenChild"));
    assert.equal(
      await hook("tool_call", {
        toolName: "write",
        toolCallId: "wake-message",
        input: { path: "agent://WokenChild", content: "Inspect this follow-up" },
      }),
      undefined,
    );
    await publish(prepared, "WokenChild", { status: "running", nativeStatus: "started", finalResult: false });
    // Native wake jobs are registered on yield, later than the original task's returnedAt.
    // Until a wake job exists, the new lifecycle generation itself retains writer ownership.
    if (name === "wake-ownership") await commands.get("atlas")?.("exit", ctx);
    // Loading host-dependent storage stays inside the isolated child process.
    const { AtlasStore } = await import("../plugins/omo-prometheus/src/atlas-store.ts");
    const rival = new AtlasStore(sessionManager.getSessionDir());
    const shared = await rival.find("integrity");
    if (name === "wake-ownership") await assert.rejects(rival.acquire(shared.id, "rival"), /live execution owner/);
    let settleWake!: () => void;
    const wakeJob = {
      id: "job-WokenChild-2",
      agentId: "WokenChild",
      type: "task" as const,
      ownerId: "Main",
      startTime: Date.now(),
      label: "IRC follow-up",
      status: "running",
      agentOutputPublished: true,
      promise: new Promise<void>((resolve) => {
        settleWake = resolve;
      }),
    };
    nativeJobs.push(wakeJob);
    await publish(prepared, "WokenChild", {
      nativeStatus: "completed",
      finalResult: false,
      content: emptyWake ? "Implemented assigned behavior; command observed the expected result." : "New output from the wake turn",
    });
    // An old synchronous final result and an old completed native job cannot authorize overwritten output.
    await hook("tool_result", {
      toolName: "task",
      toolCallId: prepared.toolCallId,
      isError: false,
      details: { results: [{ id: "WokenChild", index: 0, exitCode: 0, aborted: false }] },
      content: [],
    });
    if (name !== "wake-ownership") refused(await done("T1", "WokenChild"));
    else await assert.rejects(rival.acquire(shared.id, "rival"), /live execution owner/);
    wakeJob.status = emptyWake || name === "wake-native-success" || name === "wake-missing-lifecycle" ? "completed" : "failed";
    await hook("context", { messages: [] });
    // Even a terminal-looking wake job row does not settle its retained native promise.
    if (name !== "wake-ownership") refused(await done("T1", "WokenChild"));
    else await assert.rejects(rival.acquire(shared.id, "rival"), /live execution owner/);
    wakeJob.agentOutputPublished = !emptyWake && name !== "wake-native-failure";
    settleWake();
    await hook("tool_result", { toolName: "task", toolCallId: "unrelated", isError: false, details: {}, content: [] });
    if (name === "wake-native-success" || name === "wake-missing-lifecycle") {
      ok(await done("T1", "WokenChild"));
      const receipt = (await row("T1")).receipt;
      assert(receipt);
      assert.equal(await readFile(join(dirname(planFile), "evidence", `${receipt.receiptId}.md`), "utf8"), "New output from the wake turn");
    } else if (name === "wake-native-failure") refused(await done("T1", "WokenChild"));
    if (emptyWake) {
      const completion = await done("T1", "WokenChild");
      refused(completion);
      assert.match(JSON.stringify(completion), /wake settled without fresh output/);
      const diagnostic = await call({
        action: "fail",
        id: "T1",
        childAgentId: "WokenChild",
        check: "wake output",
        firstError: "No fresh output was published",
        evidence: "Inspected the terminal wake job",
      });
      refused(diagnostic);
      assert.match(JSON.stringify(diagnostic), /wake settled without fresh output/);
      const item = await row("T1");
      assert.equal(item.status, "in_progress");
      assert.equal(item.receipt, undefined);
      assert.equal(item.retry?.windows.flatMap((window) => window.failures).length ?? 0, 0);
      if (name === "wake-published-after-empty") {
        await publish(prepared, "WokenChild", { status: "running", nativeStatus: "started", finalResult: false });
        const published = Promise.withResolvers<void>();
        const publishedJob = {
          ...wakeJob,
          id: "job-WokenChild-3",
          startTime: Date.now(),
          status: "running",
          agentOutputPublished: true,
          promise: published.promise,
        };
        nativeJobs.push(publishedJob);
        await publish(prepared, "WokenChild", { nativeStatus: "completed", finalResult: false, content: "Fresh output from a later wake" });
        publishedJob.status = "completed";
        published.resolve();
        await hook("tool_result", { toolName: "task", toolCallId: "unrelated", isError: false, details: {}, content: [] });
        ok(await done("T1", "WokenChild"));
        assert((await row("T1")).receipt);
      }
    }
    if (name !== "wake-ownership") await commands.get("atlas")?.("exit", ctx);
    await rival.acquire(shared.id, "rival");
    await rival.release(shared.id, "rival");
    return;
  }
  if (name === "wake-wrapper-cancel" || name === "wake-wrapper-direct-abort") {
    const prepared = await prepare("T1");
    await publish(prepared, "AbortableWake", { asyncStatus: "completed" });
    await publish(prepared, "AbortableWake", { status: "running", nativeStatus: "started", finalResult: false });
    // These real host modules load only inside the isolated child process.
    const { AsyncJobManager } = await import("@oh-my-pi/pi-coding-agent/async");
    const { untilAborted } = await import("@oh-my-pi/pi-utils");
    const { AtlasStore } = await import("../plugins/omo-prometheus/src/atlas-store.ts");
    const manager = new AsyncJobManager({ onJobComplete() {} });
    Object.defineProperty(live, "asyncJobManager", { value: manager, configurable: true });
    let resolveOutcome!: (text: string) => void;
    let underlyingFinished = false;
    const outcome = new Promise<string>((resolve) => {
      resolveOutcome = resolve;
    }).then((text) => {
      underlyingFinished = true;
      return text;
    });
    const id = manager.register("task", "AbortableWake", ({ signal }) => untilAborted(signal, outcome), {
      id: "AbortableWake-revived",
      agentId: "AbortableWake",
      ownerId: "Main",
    });
    const job = manager.getJob(id);
    assert(job);
    try {
      await hook("context", { messages: [] });
      if (name === "wake-wrapper-cancel") assert(manager.cancel(id, { ownerId: "Main" }));
      else job.abortController.abort();
      await job.promise;
      assert.equal(job.status, name === "wake-wrapper-cancel" ? "cancelled" : "failed");
      assert.equal(underlyingFinished, false, "native abort wrapper must settle while underlying wake is still pending");
      await publish(prepared, "AbortableWake", { nativeStatus: "completed", finalResult: false, content: "Unsettled wake output" });
      refused(await done("T1", "AbortableWake"));
      await commands.get("atlas")?.("exit", ctx);
      const rival = new AtlasStore(sessionManager.getSessionDir());
      const shared = await rival.find("integrity");
      await assert.rejects(rival.acquire(shared.id, "rival"), /live execution owner/);
      resolveOutcome("The unwrapped wake finally completed");
      await outcome;
      assert.equal(underlyingFinished, true);
      await hook("tool_result", { toolName: "task", toolCallId: "unrelated", isError: false, details: {}, content: [] });
      // The plugin has only the cancelled wrapper; lifecycle and caller knowledge of the
      // unwrapped promise are not a native final handle and cannot release its lock.
      await assert.rejects(rival.acquire(shared.id, "rival"), /live execution owner/);
    } finally {
      resolveOutcome("Cleanup");
      await outcome;
      await manager.dispose({ timeoutMs: 100 });
    }
    return;
  }
  if (name === "wake-without-job") {
    const git = (...args: string[]) => assert.equal(Bun.spawnSync(["git", ...args], { cwd: root }).exitCode, 0);
    git("init", "-q");
    git("config", "user.email", "atlas@example.test");
    git("config", "user.name", "Atlas");
    git("config", "commit.gpgsign", "false");
    git("commit", "-q", "--allow-empty", "-m", "chore: baseline");
    await writeFile(join(root, "adr-0001.md"), "# ADR\n");
    const commit = () => call({ action: "commit", paths: ["adr-0001.md"], message: "docs: record the relay" }, "atlas_git");
    const prepared = await prepare("T1");
    await publish(prepared, "PeerWoken", { asyncStatus: "completed" });
    // A peer's message wakes the finished child; the host registers no wake job for a turn answered without yield.
    await publish(prepared, "PeerWoken", { status: "running", nativeStatus: "started", finalResult: false });
    refused(await commit());
    await publish(prepared, "PeerWoken", { nativeStatus: "completed", finalResult: false });
    ok(await commit());
    // The finished turn no longer holds the plan, but without a native outcome it never supplies a receipt.
    refused(await done("T1", "PeerWoken"));
    await commands.get("atlas")?.("exit", ctx);
    // Loading host-dependent storage stays inside the isolated child process.
    const { AtlasStore } = await import("../plugins/omo-prometheus/src/atlas-store.ts");
    const rival = new AtlasStore(sessionManager.getSessionDir());
    const shared = await rival.find("integrity");
    await rival.acquire(shared.id, "rival");
    await rival.release(shared.id, "rival");
    return;
  }
  if (name === "mixed-schedule-failure" || name === "mixed-inline-failure") {
    ok(await call({ action: "start", id: "T1" }));
    ok(await call({ action: "start", id: "T3" }));
    const current = await ledger();
    const first = await row("T1");
    const third = await row("T3");
    const toolCallId = "mixed-dispatch";
    const input = {
      context: "Independent native task members",
      tasks: [first, third].map((item) => ({
        agent: item.dispatchAgent,
        task: `atlas_assignment: ${JSON.stringify({ planSha256: current.planSha256, rows: { [item.id]: item.attempt } })}\nExecute ${item.id}`,
      })),
    };
    assert.equal(await hook("tool_call", { toolName: "task", toolCallId, input }), undefined);
    await publish({ item: first, current, toolCallId, input }, "RunningSibling", { asyncStatus: "running" });
    if (name === "mixed-inline-failure")
      bus.emit(TASK_SUBAGENT_LIFECYCLE_CHANNEL, {
        id: "FailedMember",
        index: 1,
        status: "failed",
        sessionFile: join(artifacts, "FailedMember.jsonl"),
        parentToolCallId: toolCallId,
      });
    const details = {
      results: [],
      async: { state: "running", type: "task", jobId: "job-RunningSibling" },
      progress: [
        { id: "RunningSibling", index: 0, status: "running" },
        { id: "FailedMember", index: 1, status: name === "mixed-inline-failure" ? "aborted" : "failed" },
      ],
    };
    await hook("tool_result", { toolName: "task", toolCallId, input, isError: false, details, content: [] });
    refused(await done("T3", "FailedMember"));
    await commands.get("atlas")?.("exit", ctx);
    // Loading host-dependent storage stays inside the isolated child process.
    const { AtlasStore } = await import("../plugins/omo-prometheus/src/atlas-store.ts");
    const rival = new AtlasStore(sessionManager.getSessionDir());
    const shared = await rival.find("integrity");
    await assert.rejects(rival.acquire(shared.id, "rival"), /live execution owner/);
    const sibling = nativeJobs.find((job) => job.agentId === "RunningSibling");
    assert(sibling);
    sibling.status = "completed";
    await hook("tool_result", { toolName: "task", toolCallId, input, isError: false, details, content: [] });
    await rival.acquire(shared.id, "rival");
    await rival.release(shared.id, "rival");
    await commands.get("atlas")?.("integrity", ctx);
    ok(await call({ action: "status" }));
    assert.equal((await row("T3")).status, "open");
    return;
  }
  if (name === "batch-error-sibling") {
    ok(await call({ action: "start", id: "T1" }));
    ok(await call({ action: "start", id: "T3" }));
    const current = await ledger();
    const first = await row("T1");
    const third = await row("T3");
    const toolCallId = "salvaged-batch";
    const input = {
      context: "Independent native task members",
      tasks: [first, third].map((item) => ({
        agent: item.dispatchAgent,
        task: `atlas_assignment: ${JSON.stringify({ planSha256: current.planSha256, rows: { [item.id]: item.attempt } })}\nExecute ${item.id}`,
      })),
    };
    assert.equal(await hook("tool_call", { toolName: "task", toolCallId, input }), undefined);
    await publish({ item: first, current, toolCallId, input }, "LandedSibling", { finalResult: false });
    await publish({ item: third, current, toolCallId, input }, "SalvagedMember", { finalResult: false, index: 1 });
    // The host ORs every member's payload into one batch isError; only the salvaged member carries its own error.
    await hook("tool_result", {
      toolName: "task",
      toolCallId,
      input,
      isError: true,
      details: {
        results: [
          { id: "LandedSibling", index: 0, exitCode: 0, aborted: false },
          { id: "SalvagedMember", index: 1, exitCode: 0, aborted: false, error: "Isolated branch merge failed" },
        ],
      },
      content: [{ type: "text", text: "Task execution failed: Isolated branch merge failed" }],
    });
    ok(await done("T1", "LandedSibling"));
    assert.equal((await row("T1")).status, "done");
    refused(await done("T3", "SalvagedMember"));
    return;
  }
  if (name === "atlas-model-role") {
    const cycle = () => cfgCycleOrder.get(settings);
    assert(getKnownRoleIds(settings).includes("atlas"), "atlas is listed as a model role");
    // The approved proposal exposed the atlas tier to the native approval slider.
    assert.deepEqual(cycle(), ["atlas", "smol", "default", "slow"]);
    // Ctrl+P keeps cycling only the user's roles while the approval tier is exposed.
    await live.cycleRoleModels(cycle(), "forward");
    assert.deepEqual(cycledOrders, [["smol", "default", "slow"]]);
    await commands.get("atlas")?.("exit", ctx);
    assert.deepEqual(cycle(), ["smol", "default", "slow"]);
    assert(!Object.hasOwn(live, "cycleRoleModels"), "Ctrl+P returns to the host implementation");
    assert.equal(settings.getProvenance(cfgCycleOrder), "default");
    await commands.get("atlas")?.("integrity", ctx);
    assert.deepEqual(appliedRoles, []);
    assert.doesNotMatch(notices.at(-1) ?? "", /atlas model role/);
    await commands.get("atlas")?.("exit", ctx);
    settings.overrideModelRoles({ atlas: "test/atlas-model" });
    await commands.get("atlas")?.("integrity", ctx);
    assert.deepEqual(appliedRoles, [{ role: "atlas", model: "test/atlas-model" }]);
    assert.match(notices.at(-1) ?? "", /Switched to the atlas model role \(test\/atlas-model\)/);
    assert.deepEqual(cycle(), ["smol", "default", "slow"]);
    return;
  }
  if (name === "cross-session") {
    const approvedUrl = reference;
    await finish("T1");
    const origin = (await row("T1")).receipt;
    assert(origin);
    ok(await call({ action: "start", id: "T3" }));
    const originalArtifacts = artifacts;
    await hook("input", { text: "/atlas exit", source: "user" });
    await hook("session_shutdown");
    sessionId = "successor-session";
    artifacts = join(root, "successor-artifacts");
    await mkdir(artifacts, { recursive: true });
    await rm(originalArtifacts, { recursive: true, force: true });
    entries.length = 0;
    reference = "local://PLAN.md";
    AgentRegistry.resetGlobalForTests();
    main();
    install();
    await hook("session_start");
    await commands.get("atlas")?.("missing-plan", ctx);
    assert.match(notices.at(-1) ?? "", /No approved Atlas plan named missing-plan; available: integrity/);
    await commands.get("atlas")?.("exit", ctx);
    // The proposal file name, including its `-plan` suffix, selects the same bundle.
    await commands.get("atlas")?.("integrity-plan", ctx);
    const status = await call({ action: "status" });
    ok(status);
    assert.equal(reference, approvedUrl);
    assert.deepEqual(await loadOverallPlanReference(reference as string, localProtocolOptions), { path: reference, content: plan });
    assert.deepEqual((await row("T1")).receipt, origin);
    assert.equal((await row("T3")).status, "open");
    assert(status.content.some((part) => part.text?.includes(join(dirname(planFile), "evidence", `${origin.receiptId}.md`))));
    await finish("T2");
    await finish("T3");
    const gate = await prepare("F1");
    // Native child ids can repeat across sessions; origin session is part of freshness.
    await publish(gate, origin.childAgentId);
    ok(await done("F1", origin.childAgentId));
    await finish("F2");
    await finish("F3");
    await finish("F4");
    ok(await call({ reason: "shared verification complete" }, "atlas_release"));
    assert.equal(InternalUrlRouter.instance().getHandler("atlas"), undefined);
    return;
  }
  if (name === "switch-reference") {
    await finish("T1");
    const firstEntries = entries.slice();
    const firstReference = reference;
    sessionId = "second-session";
    entries.length = 0;
    await hook("session_switch", { reason: "new" });
    // The host can retain the previous reference on the same AgentSession object.
    assert.equal(reference, "local://PLAN.md");
    await assert.rejects(loadOverallPlanReference(firstReference as string, localProtocolOptions));
    // Loading host-dependent storage stays inside the isolated child process.
    const { AtlasStore } = await import("../plugins/omo-prometheus/src/atlas-store.ts");
    const second = await new AtlasStore(sessionManager.getSessionDir()).create({
      name: "second",
      content: plan,
      cwd: root,
      sourcePlanPath: "local://second-plan.md",
      sourceSessionId: "approved-origin",
      proposedByToolCallId: "second-native",
      availableAgents: ["task", "reviewer"],
    });
    await commands.get("atlas")?.("second", ctx);
    assert.equal(reference, `atlas://${second.id}/plan.md`);
    const secondEntries = entries.slice();
    sessionId = "integrity-session";
    entries.splice(0, entries.length, ...firstEntries);
    await hook("session_switch", { reason: "resume" });
    ok(await call({ action: "status" }));
    assert.equal(reference, firstReference);
    assert.equal((await row("T1")).status, "done");
    sessionId = "second-session";
    entries.splice(0, entries.length, ...secondEntries);
    reference = "local://explicit-unrelated-plan.md";
    await hook("session_switch", { reason: "resume" });
    refused(await call({ action: "status" }));
    assert.equal(reference, "local://explicit-unrelated-plan.md");
    return;
  }
  if (name === "branch-reference") {
    await finish("T1");
    const firstEntries = entries.slice();
    const firstReference = reference;
    sessionId = "second-session";
    entries.length = 0;
    await hook("session_switch", { reason: "new" });
    // Loading host-dependent storage stays inside the isolated child process.
    const { AtlasStore } = await import("../plugins/omo-prometheus/src/atlas-store.ts");
    const second = await new AtlasStore(sessionManager.getSessionDir()).create({
      name: "second",
      content: plan,
      cwd: root,
      sourcePlanPath: "local://second-plan.md",
      sourceSessionId: "approved-origin",
      proposedByToolCallId: "second-native",
      availableAgents: ["task", "reviewer"],
    });
    await commands.get("atlas")?.("second", ctx);
    assert.equal(reference, `atlas://${second.id}/plan.md`);
    // Rewinding to where the first plan ran continues its entries in a new session, then emits session_branch.
    sessionId = "rewound-session";
    entries.splice(0, entries.length, ...firstEntries);
    await hook("session_branch");
    ok(await call({ action: "status" }));
    assert.equal(reference, firstReference);
    assert.equal((await row("T1")).status, "done");
    return;
  }
  if (name === "exact-commands") {
    assert(!tools.has("prometheus_ledger") && !tools.has("prometheus_release"));
    const approvedReference = reference;
    for (const selector of ["integrity", "missing-plan"]) {
      await commands.get("atlas")?.(selector, ctx);
      assert.match(notices.at(-1) ?? "", /Switching plans is not allowed/);
      await hook("input", { text: `/atlas ${selector}`, source: "user" });
      assert.match(notices.at(-1) ?? "", /Switching plans is not allowed/);
      assert.equal(reference, approvedReference);
    }
    await commands.get("prometheus")?.("", ctx);
    assert.match(notices.at(-1) ?? "", /cannot release/);
    await hook("input", { text: "/prometheus", source: "user" });
    assert.match(notices.at(-1) ?? "", /Atlas is active/);
    ok(await call({ action: "status" }));
    assert.notEqual(await hook("tool_call", { toolName: "edit", input: { path: "implementation.ts" } }), undefined);
    // While active, bare /atlas opens only the running plan's read-only view; Esc closes it and Atlas stays.
    confirmAnswer = false;
    const rendersBefore = menuRenders.length;
    menuKey = { id: "escape" };
    await commands.get("atlas")?.("", ctx);
    assert.equal(menuRenders.length, rendersBefore + 1);
    const activeView = menuRenders.at(-1) ?? "";
    assert.match(activeView, /Active in this session/);
    assert.match(activeView, /Exit Atlas/);
    assert(menuNodes.at(-1)?.disposed, "a closed plan view keeps live nodes");
    assert.doesNotMatch(activeView, /\bstart\b|resume|rename|delete/);
    ok(await call({ action: "status" }));
    await commands.get("atlas")?.("exit", ctx);
    assert.deepEqual(confirmTitles, ["Exit Atlas early?"]);
    ok(await call({ action: "status" }));
    confirmAnswer = true;
    // Shift+X in the view exits the same way /atlas exit does.
    menuKey = { id: "shift+x", text: "X" };
    await commands.get("atlas")?.("", ctx);
    assert.deepEqual(confirmTitles, ["Exit Atlas early?", "Exit Atlas early?"]);
    refused(await call({ action: "status" }));
    await commands.get("atlas")?.("exit", ctx);
    assert.match(notices.at(-1) ?? "", /not active/);
    menuKey = { id: "escape" };
    await commands.get("atlas")?.("", ctx);
    assert.match(menuRenders.at(-1) ?? "", /integrity/);
    refused(await call({ action: "status" }));
    await commands.get("atlas")?.("missing-plan", ctx);
    assert.match(notices.at(-1) ?? "", /Atlas execution paused/);
    assert.notEqual(await hook("tool_call", { toolName: "edit", input: { path: "implementation.ts" } }), undefined);
    await commands.get("atlas")?.("exit", ctx);
    assert.equal(await hook("tool_call", { toolName: "edit", input: { path: "implementation.ts" } }), undefined);
    // Loading host-dependent storage stays inside the isolated child process.
    const { AtlasStore } = await import("../plugins/omo-prometheus/src/atlas-store.ts");
    const other = await new AtlasStore(sessionManager.getSessionDir()).create({
      name: "second",
      content: plan,
      cwd: root,
      sourcePlanPath: "local://second-plan.md",
      sourceSessionId: "approved-origin",
      proposedByToolCallId: "native-second",
      availableAgents: ["task", "reviewer"],
    });
    await commands.get("atlas")?.("second", ctx);
    ok(await call({ action: "status" }));
    assert.equal(reference, `atlas://${other.id}/plan.md`);
    await commands.get("atlas")?.("exit", ctx);
    await hook("input", { text: "/atlas integrity", source: "user" });
    assert.equal(reference, approvedReference);
    ok(await call({ action: "status" }));
    await commands.get("atlas")?.("exit", ctx);
    mode = true;
    await commands.get("prometheus")?.("", ctx);
    await commands.get("atlas")?.("integrity", ctx);
    assert.match(notices.at(-1) ?? "", /cannot enter during planning/);
    await hook("input", { text: "/atlas integrity", source: "user" });
    assert.match(notices.at(-1) ?? "", /cannot enter during planning/);
    await commands.get("atlas")?.("", ctx);
    assert.match(menuRenders.at(-1) ?? "", /All|Unfinished/);
    refused(await call({ action: "status" }));
    return;
  }
  if (name === "exit-live-child" || name === "shutdown-live-child" || name === "cancelled-live-child") {
    const prepared = await prepare("T1");
    await publish(prepared, "PendingChild", { asyncStatus: "running" });
    const originalAttempt = prepared.item.attempt;
    await hook("session_tree");
    assert.equal((await row("T1")).attempt, originalAttempt);
    assert.equal((await row("T1")).status, "in_progress");
    // Loading host-dependent storage stays inside the isolated child process.
    const { AtlasStore } = await import("../plugins/omo-prometheus/src/atlas-store.ts");
    const rival = new AtlasStore(sessionManager.getSessionDir());
    const shared = await rival.find("integrity");
    if (name === "shutdown-live-child") await hook("session_shutdown");
    else await commands.get("atlas")?.("exit", ctx);
    assert.deepEqual(await loadOverallPlanReference(`atlas://${shared.id}/plan.md`, localProtocolOptions), {
      path: `atlas://${shared.id}/plan.md`,
      content: plan,
    });
    if (name === "exit-live-child")
      assert.equal(await hook("tool_call", { toolName: "edit", input: { path: "implementation.ts" } }), undefined);
    await assert.rejects(rival.acquire(shared.id, "session-b"), /live execution owner/);
    if (name === "exit-live-child") {
      await commands.get("atlas")?.("integrity", ctx);
      refused(await call({ action: "status" }));
      assert.equal((await row("T1")).attempt, originalAttempt);
      await commands.get("atlas")?.("exit", ctx);
      const other = await rival.create({
        name: "unrelated",
        content: plan,
        cwd: root,
        sourcePlanPath: "local://unrelated-plan.md",
        sourceSessionId: "origin",
        proposedByToolCallId: "other-proposal",
        availableAgents: ["task", "reviewer"],
      });
      await commands.get("atlas")?.("unrelated", ctx);
      assert.equal(reference, `atlas://${other.id}/plan.md`);
      ok(await call({ action: "status" }));
      await commands.get("atlas")?.("exit", ctx);
    }
    const job = nativeJobs.find((job) => job.agentId === "PendingChild");
    assert(job);
    if (name === "cancelled-live-child") {
      job.status = "cancelled";
      await hook("context", { messages: [] });
      await assert.rejects(rival.acquire(shared.id, "session-b"), /live execution owner/);
      nativeJobs.length = 0; // The exact observed promise must survive native history eviction.
      assert(settleNativeJob);
      settleNativeJob();
    } else job.status = "failed";
    await hook("tool_result", {
      toolName: "task",
      toolCallId: prepared.toolCallId,
      isError: false,
      details: { async: { state: "failed", type: "task", jobId: job.id }, results: [] },
      content: [],
    });
    await rival.acquire(shared.id, "session-b");
    assert.equal(InternalUrlRouter.instance().getHandler("atlas"), undefined);
    await rival.release(shared.id, "session-b");
    if (name === "shutdown-live-child") await commands.get("atlas")?.("exit", ctx);
    await commands.get("atlas")?.("integrity", ctx);
    ok(await call({ action: "status" }));
    assert.equal((await row("T1")).status, "open");
    return;
  }
  if (name === "exit-during-capture") {
    const prepared = await prepare("T1");
    await publish(prepared, "FinishingChild");
    // This test intercepts the module instance loaded by the isolated extension above.
    const { ChildEvidence } = await import("../plugins/omo-prometheus/src/evidence.ts");
    const original = ChildEvidence.prototype.capture;
    let entered!: () => void;
    let continueCapture!: () => void;
    const captured = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const resume = new Promise<void>((resolve) => {
      continueCapture = resolve;
    });
    ChildEvidence.prototype.capture = async function (options) {
      const receipt = await original.call(this, options);
      entered();
      await resume;
      return receipt;
    };
    try {
      const pending = done("T1", "FinishingChild");
      await captured;
      await commands.get("atlas")?.("exit", ctx);
      continueCapture();
      refused(await pending);
      assert.equal((await row("T1")).status, "in_progress");
      await commands.get("atlas")?.("integrity", ctx);
      ok(await call({ action: "status" }));
      assert.equal((await row("T1")).status, "open");
    } finally {
      continueCapture();
      ChildEvidence.prototype.capture = original;
    }
    return;
  }
  if (name === "legacy-pauses") {
    const oldLedger = join(artifacts, "local", "prometheus", "integrity-ledger.json");
    const oldMarker = join(artifacts, "local", "prometheus", "integrity.proposal.json");
    const progress = await readFile(ledgerFile, "utf8");
    const proposal = await readFile(oldMarker, "utf8");
    await writeFile(oldLedger, progress);
    await hook("session_shutdown");
    entries.length = 0;
    entries.push({
      type: "custom",
      customType: "wows-omp-omo-prometheus.state",
      data: {
        version: 2,
        phase: "executing",
        planFilePath: "local://integrity-plan.md",
        ledgerPath: "local://prometheus/integrity-ledger.json",
        planSha256: (await ledger()).planSha256,
        proposedByToolCallId: "old-proposal",
      },
    });
    reference = "local://integrity-plan.md";
    install();
    await hook("session_start");
    refused(await call({ action: "status" }));
    assert.match(notices.join("\n"), /fresh native reapproval/);
    await commands.get("atlas")?.("exit", ctx);
    assert.equal(await readFile(oldLedger, "utf8"), progress);
    assert.equal(await readFile(oldMarker, "utf8"), proposal);
    assert.equal(await readFile(sourcePlanFile, "utf8"), plan);
    return;
  }
  if (name === "workspace-mismatch") {
    await commands.get("atlas")?.("exit", ctx);
    const otherCwd = join(root, "different-worktree");
    await mkdir(otherCwd);
    const foreignContext = { ...ctx, cwd: otherCwd } as ExtensionContext;
    await commands.get("atlas")?.("integrity", foreignContext);
    assert.match(notices.at(-1) ?? "", /different workspace/);
    refused(await call({ action: "status" }));
    await commands.get("atlas")?.("", foreignContext);
    return;
  }

  if (name === "heavy-wake-after-failure" || name === "heavy-wake-spends-budget") {
    const diskFull = "ENOSPC: no space left on device";
    if (name === "heavy-wake-spends-budget") {
      const first = await prepare("T1");
      await publish(first, "FirstWorker", { finalError: diskFull });
      ok(
        await call({
          action: "fail",
          id: "T1",
          childAgentId: "FirstWorker",
          check: "native final result",
          firstError: diskFull,
          evidence: "Inspected the native error",
        }),
      );
    }
    // The child fails natively, then Atlas wakes it instead of recording the failure, and the wake succeeds.
    const prepared = await prepare("T1");
    const originalNow = Date.now;
    const wakeAt = originalNow();
    // The synchronous failure and wake job may share a clock tick; force that boundary instead of relying on scheduling.
    Date.now = () => wakeAt;
    try {
      await publish(prepared, "Revived", { finalError: diskFull });
      await publish(prepared, "Revived", { status: "running", nativeStatus: "started", finalResult: false });
      const wake = Promise.withResolvers<void>();
      const wakeJob = {
        id: "job-Revived-2",
        agentId: "Revived",
        type: "task" as const,
        ownerId: "Main",
        startTime: Date.now(),
        label: "IRC follow-up",
        status: "running",
        agentOutputPublished: true,
        promise: wake.promise,
      };
      nativeJobs.push(wakeJob);
      await publish(prepared, "Revived", { nativeStatus: "completed", finalResult: false, content: "Implemented after disk cleanup" });
      wakeJob.status = "completed";
      await hook("context", { messages: [] });
      wake.resolve();
      await hook("tool_result", { toolName: "task", toolCallId: "unrelated", isError: false, details: {}, content: [] });
      ok(await done("T1", "Revived"));
      const current = await row("T1");
      const failures = current.retry?.windows.flatMap((window) => window.failures) ?? [];
      if (name === "heavy-wake-after-failure") {
        assert.equal(current.status, "in_progress");
        assert.equal(current.receipt?.childAgentId, "Revived");
        assert.equal(failures.length, 1);
        assert.equal(failures[0]?.firstError, diskFull);
        // The charged generation no longer holds the row: its verifier can start.
        ok(await call({ action: "verify", id: "T1" }));
      } else {
        assert.equal(current.status, "blocked");
        assert.equal(current.receipt, undefined);
        assert.equal(failures.length, 2);
        assert.equal(current.retry?.windows[0]?.stop?.reason, "signature");
      }
    } finally {
      Date.now = originalNow;
    }
    return;
  }
  if (name === "time-limit-long-run") {
    const originalNow = Date.now;
    let now = originalNow();
    Date.now = () => now;
    try {
      const implementation = await prepare("T1");
      await publish(implementation, "LongImplementer", { status: "running", nativeStatus: "started", finalResult: false });
      now += 12 * 60 * 60 * 1000;
      await publish(implementation, "LongImplementer");
      ok(await done("T1", "LongImplementer"));
      const receipt = (await row("T1")).receipt;
      assert(receipt);
      const started = await call({ action: "verify", id: "T1" });
      ok(started);
      const item = await row("T1");
      const current = await ledger();
      const input = {
        agent: item.verification?.dispatchAgent,
        task: `atlas_assignment: ${JSON.stringify({ planSha256: current.planSha256, verify: { T1: item.verification?.attempt } })}\nIndependently run long acceptance`,
        outputSchema: started.details?.outputSchema,
        schemaMode: "strict",
      };
      const verifier = { item, current, input, toolCallId: `long-verify-${sequence++}` };
      assert.equal(await hook("tool_call", { toolName: "task", toolCallId: verifier.toolCallId, input }), undefined);
      await publish(verifier, "LongVerifier", {
        createdAt: item.verification?.startedAt,
        status: "running",
        nativeStatus: "started",
        finalResult: false,
      });
      now += 12 * 60 * 60 * 1000;
      await publish(verifier, "LongVerifier", {
        createdAt: item.verification?.startedAt,
        content: JSON.stringify({
          rowId: "T1",
          planSha256: current.planSha256,
          attempt: item.verification?.attempt,
          scope: item.verification?.scope,
          verdict: "PASS",
          summary: "Twelve-hour suite passed independently",
          evidence: ["12h command output"],
        }),
      });
      ok(await done("T1", "LongVerifier"));
      assert.equal((await row("T1")).status, "done");
      assert.deepEqual((await row("T1")).receipt, receipt);
      await finish("T2");
      await finish("T3");
      const gate = await prepare("F3");
      await publish(gate, "LongQA", { status: "running", nativeStatus: "started", finalResult: false });
      now += 12 * 60 * 60 * 1000;
      await publish(gate, "LongQA");
      ok(await done("F3", "LongQA"));
      assert.equal((await row("F3")).status, "done");
      await reload();
      assert.equal((await row("T1")).timeLimitHours, 14);
      assert.equal((await row("F3")).retry?.windows[0]?.timeLimitHours, 14);
    } finally {
      Date.now = originalNow;
    }
    return;
  }
  if (name === "heavy-harness-retry" || name === "heavy-cancel-verify" || name === "heavy-pre-spawn") {
    await publish(await prepare("T1"), "Implementer");
    ok(await done("T1", "Implementer"));
    const implementation = await row("T1");
    const verify = async (): Promise<PreparedAssignment> => {
      const started = await call({ action: "verify", id: "T1" });
      ok(started);
      assert.match(started.content.map((part) => part.text ?? "").join("\n"), /^verification_scope: full$/m);
      const item = await row("T1");
      const current = await ledger();
      const input = {
        agent: item.verification?.dispatchAgent,
        task: `atlas_assignment: ${JSON.stringify({ planSha256: current.planSha256, verify: { T1: item.verification?.attempt } })}\nVerify independently without fixes`,
        outputSchema: started.details?.outputSchema,
        schemaMode: "strict",
      };
      const toolCallId = `verify-${sequence++}`;
      assert.equal(await hook("tool_call", { toolName: "task", toolCallId, input }), undefined);
      return { item, current, toolCallId, input, startText: started.content.map((part) => part.text ?? "").join("\n") };
    };
    const unchanged = async () => {
      const current = await row("T1");
      for (const key of ["attempt", "startedAt", "childAgentId", "receipt", "evidence"] as const)
        assert.deepEqual(current[key], implementation[key]);
    };
    const first = await verify();
    if (name === "heavy-pre-spawn") {
      const error = "Missing `task`. Provide complete, self-contained instructions for the agent.";
      await hook("tool_result", {
        toolName: "task",
        toolCallId: first.toolCallId,
        input: first.input,
        isError: true,
        details: { results: [] },
        content: [{ type: "text", text: error }],
      });
      const fail = () =>
        call({
          action: "fail",
          id: "T1",
          check: "native verifier dispatch",
          firstError: error,
          failureClass: "harness",
          evidence: "Native validation rejected the assignment before a child ran",
        });
      ok(await fail());
      await unchanged();
      assert.deepEqual((await row("T1")).verification, {});
      assert.equal((await row("T1")).retry?.windows[0]?.openedAt, undefined);
      await reload();
      ok(await fail());
      await unchanged();
      const next = await verify();
      assert.notEqual(next.item.verification?.attempt, first.item.verification?.attempt);
      await publish(next, "CorrectedVerifier", {
        createdAt: next.item.verification?.startedAt,
        content: JSON.stringify({
          rowId: "T1",
          planSha256: next.current.planSha256,
          attempt: next.item.verification?.attempt,
          scope: next.item.verification?.scope,
          verdict: "PASS",
          summary: "Independent acceptance passed",
          evidence: ["Observed native command results"],
        }),
      });
      ok(await done("T1", "CorrectedVerifier"));
      const current = await row("T1");
      assert.equal(current.status, "done");
      assert.deepEqual(current.receipt, implementation.receipt);
      assert.equal(current.retry?.windows[0]?.failures.length, 1);
      assert.equal(current.retry?.windows[0]?.failures[0]?.origin, "dispatch");
      assert.equal(current.retry?.windows[0]?.harnessRepair, undefined);
      return;
    }
    if (name === "heavy-cancel-verify") {
      await publish(first, "CancelledVerifier", {
        createdAt: first.item.verification?.startedAt,
        status: "running",
        nativeStatus: "started",
        asyncStatus: "running",
      });
      const job = nativeJobs.find((job) => job.agentId === "CancelledVerifier");
      assert(job && settleNativeJob);
      job.status = "cancelled";
      refused(await call({ action: "verify", id: "T1" }));
      settleNativeJob();
      await publish(first, "CancelledVerifier", { status: "aborted", nativeStatus: "aborted", finalResult: false });
      await hook("context", { messages: [] });
      const next = await verify();
      assert.notEqual(next.item.verification?.attempt, first.item.verification?.attempt);
      refused(await done("T1", "CancelledVerifier"));
      await unchanged();
      assert.equal((await row("T1")).retry?.windows[0]?.failures.length, 0);
      return;
    }
    for (const [index, prepared] of [
      [0, first],
      [1, undefined],
    ] as const) {
      const verifier = prepared ?? (await verify());
      await publish(verifier, `HarnessVerifier${index}`, {
        createdAt: verifier.item.verification?.startedAt,
        content: JSON.stringify({
          rowId: "T1",
          planSha256: verifier.current.planSha256,
          attempt: verifier.item.verification?.attempt,
          verdict: index === 0 ? "FAIL" : "INCONCLUSIVE",
          summary: "Acceptance could not start",
          evidence: ["Exact checkout is missing required dependencies"],
          failure: { failureClass: "harness", check: "runner preflight", firstError: "Required dependency is absent" },
        }),
      });
      ok(await done("T1", `HarnessVerifier${index}`));
      await unchanged();
      const current = await row("T1");
      assert.equal(current.status, index === 0 ? "in_progress" : "blocked");
      assert.deepEqual(current.verification, {});
      assert.equal(current.retry?.windows[0]?.failures.length, index + 1);
      await reload();
      await unchanged();
    }
    refused(await call({ action: "verify", id: "T1" }));
    ok(await call({ action: "block", id: "T3", evidence: "Requires owner credentials" }));
    ok(await call({ action: "retry", id: "T1", evidence: "Prepare the verifier checkout before rerunning acceptance" }));
    assert((await row("T1")).evidence?.startsWith(implementation.evidence ?? "missing"));
    implementation.evidence = (await row("T1")).evidence;
    const next = await verify();
    const current = await row("T1");
    for (const failure of current.retry?.windows[0]?.failures ?? []) assert(next.startText?.includes(failure.output?.path ?? "missing"));
    assert.notEqual(next.item.verification?.attempt, first.item.verification?.attempt);
    refused(await done("T1", "HarnessVerifier0"));
    await unchanged();
    return;
  }
  if (name === "heavy-verify" || name === "heavy-verify-fail" || name === "heavy-verify-inconclusive") {
    // A ruling recorded before the row starts reaches both the implementation child and its verifier.
    if (name === "heavy-verify") {
      ok(
        await call({
          action: "amend",
          id: "T1",
          acceptance: "prerequisite p95 latency stays under 250 ms",
          evidence: "The user relaxed the ceiling",
        }),
      );
    }
    const prepared = await prepare("T1");
    assert.match(prepared.startText ?? "", /T1 is HEAVY/);
    if (name === "heavy-verify") assert.match(prepared.startText ?? "", /T1 acceptance was amended by R1/);
    await publish(prepared, "Implementer");
    ok(await done("T1", "Implementer"));
    let current = await row("T1");
    assert.equal(current.status, "in_progress");
    assert.equal(current.receipt?.childAgentId, "Implementer");
    // A recorded implementation alone never completes the row.
    refused(await done("T1", "Implementer"));
    refused(await call({ action: "verify", id: "T3" }));
    const again = (await hook("tool_call", { toolName: "task", toolCallId: `dispatch-${sequence++}`, input: prepared.input })) as
      | { block?: boolean; reason?: string }
      | undefined;
    assert.match(again?.reason ?? "", /already recorded/);
    const started = await call({ action: "verify", id: "T1" });
    ok(started);
    assert.match(started.content.map((part) => part.text ?? "").join("\n"), /^verification_scope: full$/m);
    current = await row("T1");
    const attempt = current.verification?.attempt;
    const verifyStartedAt = current.verification?.startedAt;
    assert(attempt && verifyStartedAt !== undefined);
    const planSha256 = (await ledger()).planSha256;
    const marker = `atlas_assignment: ${JSON.stringify({ planSha256, verify: { T1: attempt } })}`;
    assert(started.content.some((part) => part.text?.includes(marker)));
    if (name === "heavy-verify") {
      assert.match(
        started.content.map((part) => part.text ?? "").join("\n"),
        /Owner rulings — amendments to the approved plan \(1;[^\n]*\n- R1 T1: prerequisite p95 latency stays under 250 ms — The user relaxed the ceiling/,
      );
    }
    const input = {
      agent: current.verification?.dispatchAgent,
      task: `${marker}\nVerify T1 adversarially and report; never fix.`,
      solutionSpace: "Verification only",
      outputSchema: started.details?.outputSchema,
      schemaMode: "strict",
    };
    const loose = (await hook("tool_call", {
      toolName: "task",
      toolCallId: `dispatch-${sequence++}`,
      input: { ...input, schemaMode: "permissive" },
    })) as { block?: boolean } | undefined;
    assert.equal(loose?.block, true);
    const notObject = (await hook("tool_call", {
      toolName: "task",
      toolCallId: `dispatch-${sequence++}`,
      input: { ...input, outputSchema: "[]" },
    })) as { block?: boolean } | undefined;
    assert.equal(notObject?.block, true);
    const unpinned = (await hook("tool_call", {
      toolName: "task",
      toolCallId: `dispatch-${sequence++}`,
      input: { ...input, outputSchema: { type: "object", properties: { verdict: { enum: ["PASS", "FAIL"] } } } },
    })) as { block?: boolean } | undefined;
    assert.equal(unpinned?.block, true);
    const issued = input.outputSchema as { required: string[] };
    for (const optional of ["scope", "findings"]) {
      const weakened = (await hook("tool_call", {
        toolName: "task",
        toolCallId: `dispatch-${sequence++}`,
        input: { ...input, outputSchema: { ...issued, required: issued.required.filter((key) => key !== optional) } },
      })) as { block?: boolean } | undefined;
      assert.equal(weakened?.block, true, `a schema that leaves ${optional} optional is refused`);
    }
    // Strict tool-schema providers (OpenAI Responses) can only send the schema as JSON text, which the host parses.
    const textInput = { ...input, outputSchema: JSON.stringify(input.outputSchema) };
    const verifier: PreparedAssignment = { item: current, current: await ledger(), toolCallId: `dispatch-${sequence++}`, input: textInput };
    assert.equal(await hook("tool_call", { toolName: "task", toolCallId: verifier.toolCallId, input: textInput }), undefined);
    // The implementer's own completion never counts as the independent verification.
    refused(await done("T1", "Implementer"));
    const verdict = name === "heavy-verify" ? "PASS" : name === "heavy-verify-inconclusive" ? "INCONCLUSIVE" : "FAIL";
    await publish(verifier, "Verifier", {
      createdAt: verifyStartedAt,
      content: JSON.stringify({
        rowId: "T1",
        planSha256,
        attempt,
        scope: current.verification?.scope,
        verdict,
        summary: `Verifier ${verdict}`,
        evidence: ["reproduced"],
        ...(verdict === "FAIL" ? { failure: { failureClass: "product", check: "acceptance", firstError: `Verifier ${verdict}` } } : {}),
      }),
    });
    ok(await done("T1", "Verifier"));
    current = await row("T1");
    if (verdict !== "PASS") {
      assert.equal(current.status, "open");
      assert.equal(current.receipt, undefined);
      assert.equal(current.verification?.verdict, "fail");
      assert(current.evidence?.includes(`Verification failed: Verifier ${verdict}`));
      assert.equal(current.retry?.windows[0]?.failures.length, 1);
      assert(current.retry?.windows[0]?.failures[0]?.output?.path);
      const repair = await prepare("T1");
      assert(repair.startText?.includes(`give this to the implementation child: Verifier ${verdict}`));
      await publish(repair, "Repairer");
      ok(await done("T1", "Repairer"));
      const confirmation = await call({ action: "verify", id: "T1" });
      ok(confirmation);
      assert.match(confirmation.content.map((part) => part.text ?? "").join("\n"), /^verification_scope: confirmation$/m);
      if (name !== "heavy-verify-fail") return;
      current = await row("T1");
      const confirmAttempt = current.verification?.attempt;
      const confirmMarker = `atlas_assignment: ${JSON.stringify({ planSha256, verify: { T1: confirmAttempt } })}`;
      const confirmInput = {
        agent: current.verification?.dispatchAgent,
        task: `${confirmMarker}\nConfirm the repair of T1 and report; never fix.`,
        solutionSpace: "Verification only",
        outputSchema: confirmation.details?.outputSchema,
        schemaMode: "strict",
      };
      const confirmer: PreparedAssignment = {
        item: current,
        current: await ledger(),
        toolCallId: `dispatch-${sequence++}`,
        input: confirmInput,
      };
      assert.equal(await hook("tool_call", { toolName: "task", toolCallId: confirmer.toolCallId, input: confirmInput }), undefined);
      await publish(confirmer, "Confirmer", {
        createdAt: current.verification?.startedAt,
        content: JSON.stringify({
          rowId: "T1",
          planSha256,
          attempt: confirmAttempt,
          scope: "confirmation",
          verdict: "FAIL",
          summary: "The listed defect is fixed; another close order keeps a small reservation",
          evidence: ["probe.log"],
          failure: {
            failureClass: "product",
            check: "release on close",
            firstError: "241 bytes held until the accept timeout",
            priorResolved: true,
          },
          findings: [
            { kind: "new", consequence: "none", summary: "FIN then close keeps 241 bytes until the accept timeout (server.rs:475)" },
          ],
        }),
      });
      const adjudicated = await done("T1", "Confirmer");
      ok(adjudicated);
      assert.match(adjudicated.content.map((part) => part.text ?? "").join("\n"), /T1 is recorded as PASS[^\n]*deferred as O1/);
      current = await row("T1");
      assert.equal(current.status, "done");
      assert.equal(current.verification?.verdict, "pass");
      assert.equal(current.retry?.windows[0]?.failures.length, 1);
      assert.equal((await ledger()).deferred[0]?.origin, "T1");
      await reload();
      ok(await call({ action: "status" }));
      assert.equal((await row("T1")).status, "done");
      return;
    }
    assert.equal(current.status, "done");
    assert.equal(current.verification?.verdict, "pass");
    assert.equal(current.verification?.receipt?.childAgentId, "Verifier");
    ok(await call({ action: "start", id: "T2" }));
    await reload();
    ok(await call({ action: "status" }));
    assert.equal((await row("T1")).status, "done");
    return;
  }
  if (name === "duplicate-bindings") {
    ok(await call({ action: "start", id: "T1" }));
    const item = await row("T1");
    const marker = `atlas_assignment: ${JSON.stringify({ planSha256: (await ledger()).planSha256, rows: { T1: item.attempt } })}`;
    for (const [context, task, locations] of [
      [marker, `${marker}\nImplement T1`, /shared context \(1\) and task body \(1\)/],
      ["Shared contract", `${marker}\n${marker}\nImplement T1`, /task body \(2\)/],
      [`${marker}\n${marker}`, "Implement T1", /shared context \(2\)/],
    ] as const) {
      const result = (await hook("tool_call", {
        toolName: "task",
        toolCallId: `duplicate-${sequence++}`,
        input: { context, tasks: [{ agent: item.dispatchAgent, task }] },
      })) as { block?: boolean; reason?: string } | undefined;
      assert.equal(result?.block, true);
      assert.match(result?.reason ?? "", /Task item 1 has 2 atlas_assignment JSON lines/);
      assert.match(result?.reason ?? "", locations);
    }
    assert.equal(
      await hook("tool_call", {
        toolName: "task",
        toolCallId: `corrected-${sequence++}`,
        input: { context: marker, tasks: [{ agent: item.dispatchAgent, task: "Implement T1" }] },
      }),
      undefined,
    );
    return;
  }
  if (name === "research-children") {
    const research = async (agent: string, extra: Record<string, unknown> = {}) =>
      (await hook("tool_call", {
        toolName: "task",
        toolCallId: `research-${sequence++}`,
        input: { agent, task: "Diagnose why T1 fails; report findings only.", solutionSpace: "Read-only diagnosis", ...extra },
      })) as { block?: boolean; reason?: string } | undefined;
    // Read-only capability comes from the live agent definition: scout's tools only read.
    assert.equal(await research("scout"), undefined);
    for (const agent of ["task", "reviewer"]) assert.match((await research(agent))?.reason ?? "", /read-only research, and \S+ can write/);
    assert.match((await research("scout", { tools: ["probe"] }))?.reason ?? "", /cannot carry extra tools/);
    assert.match((await research("momus", { task: "review_kind: compliance\nDiagnose" }))?.reason ?? "", /momus stays plan-gated/);
    // A research child's output is never row evidence, and research never rides in a bound batch.
    const prepared = await prepare("T1");
    const scoutCall = `research-${sequence++}`;
    const scoutInput = { agent: "scout", task: "Inspect the T1 failure.", solutionSpace: "Read-only diagnosis" };
    assert.equal(await hook("tool_call", { toolName: "task", toolCallId: scoutCall, input: scoutInput }), undefined);
    await publish({ ...prepared, toolCallId: scoutCall, input: scoutInput }, "Scout");
    refused(await done("T1", "Scout"));
    const mixed = (await hook("tool_call", {
      toolName: "task",
      toolCallId: `dispatch-${sequence++}`,
      input: { context: "Shared context", tasks: [prepared.input, scoutInput] },
    })) as { block?: boolean; reason?: string } | undefined;
    assert.match(mixed?.reason ?? "", /their own task call/);
    return;
  }
  if (name === "atlas-git") {
    const git = (...args: string[]) => {
      const result = Bun.spawnSync(["git", ...args], { cwd: root });
      assert.equal(result.exitCode, 0, result.stderr.toString());
      return result.stdout.toString();
    };
    git("init", "-q");
    git("config", "user.email", "atlas@example.test");
    git("config", "user.name", "Atlas");
    git("config", "commit.gpgsign", "false");
    git("commit", "-q", "--allow-empty", "-m", "chore: baseline");
    const gitTool = (params: Record<string, unknown>) => call(params, "atlas_git");
    await writeFile(join(root, "adr-0001.md"), "# ADR\n");
    await writeFile(join(root, "stray.md"), "unrelated\n");
    await mkdir(join(root, "docs"), { recursive: true });
    await writeFile(join(root, "docs", "note.md"), "note\n");
    // A commit names its files: directories, pathspec magic and a missing message never widen or guess one.
    refused(await gitTool({ action: "commit", paths: ["docs"], message: "docs: add a note" }));
    refused(await gitTool({ action: "commit", paths: ["*.md"], message: "docs: add everything" }));
    refused(await gitTool({ action: "commit", paths: ["adr-0001.md"] }));
    ok(await gitTool({ action: "commit", paths: ["adr-0001.md"], message: "docs: record the first ADR" }));
    assert.equal(git("log", "-1", "--format=%s").trim(), "docs: record the first ADR");
    assert.equal(git("show", "--name-only", "--format=", "HEAD").trim(), "adr-0001.md");
    assert.match(git("status", "--short", "--", "stray.md"), /\?\? stray\.md/);
    // Revisions cannot smuggle options such as --output, which would write files.
    refused(await gitTool({ action: "show", revision: "--output=leak.txt" }));
    ok(await gitTool({ action: "diff", revision: "HEAD~1..HEAD", stat: true }));
    // While a bound child runs, inspection works and commits wait.
    await prepare("T1");
    ok(await gitTool({ action: "status" }));
    refused(await gitTool({ action: "commit", paths: ["stray.md"], message: "docs: add stray notes" }));
    // Only the Atlas main session may use it.
    agentKind = "sub";
    refused(await gitTool({ action: "status" }));
    return;
  }
  if (name === "structured-results") {
    // Host modules load only inside the isolated child process, after HOME is private.
    const { lookup } = await import("@oh-my-pi/pi-coding-agent/config/registry");
    const structured = lookup("task.structured");
    assert.ok(structured);
    // Gates and verifiers need outputSchema and schemaMode, which the host offers only while task.structured is on.
    assert.equal(structured.get(settings), true);
    await hook("before_agent_start", { prompt: "Continue", systemPrompt: [] });
    assert.equal(notices.filter((notice) => notice.includes("task.structured")).length, 1);
    // Leaving execution puts the user's setting back without leaving a runtime layer behind.
    await hook("session_shutdown");
    assert.equal(structured.get(settings), false);
    assert.equal(settings.getProvenance(structured), "default");
    return;
  }
  if (name === "isolation-required" || name === "non-git-workspace") {
    // Host modules load only inside the isolated child process, after HOME is private.
    const { cfgTaskIsolationApply, cfgTaskIsolationEnabled, cfgTaskIsolationMerge } = await import(
      "@oh-my-pi/pi-coding-agent/task/settings"
    );
    cfgTaskIsolationEnabled.override(settings, true);
    cfgTaskIsolationApply.set(settings, false);
    if (name === "isolation-required") assert.equal(Bun.spawnSync(["git", "init", "-q"], { cwd: root }).exitCode, 0);
    const dispatch = async (id: string, extra: Record<string, unknown> = {}) => {
      ok(await call({ action: "start", id }));
      const item = await row(id);
      const task = `atlas_assignment: ${JSON.stringify({ planSha256: (await ledger()).planSha256, rows: { [id]: item.attempt } })}\nImplement ${id}`;
      return (await hook("tool_call", {
        toolName: "task",
        toolCallId: `dispatch-${sequence++}`,
        input: { agent: item.dispatchAgent, task, solutionSpace: "Scoped", ...extra },
      })) as { block?: boolean; reason?: string } | undefined;
    };
    if (name === "non-git-workspace") {
      // Host isolation needs Git, so outside a work tree nothing demands it and Git settings stay untouched.
      assert.equal(await dispatch("T1"), undefined);
      assert.equal(cfgTaskIsolationMerge.get(settings), "patch");
      assert.equal(cfgTaskIsolationApply.get(settings), false);
      const prompt = (await hook("before_agent_start", { prompt: "Continue", systemPrompt: [] })) as { systemPrompt?: string[] };
      assert.match(prompt.systemPrompt?.join("\n") ?? "", /<workspace git="none">.*never run `git init`/);
      const git = await call({ action: "status" }, "atlas_git");
      assert.equal(git.isError, true);
      assert.match(git.content[0]?.text ?? "", /not a Git repository, and Atlas never uses or creates one/);
      await assert.rejects(readFile(join(root, ".git", "HEAD")), { code: "ENOENT" });
      return;
    }
    assert.match((await dispatch("T1"))?.reason ?? "", /T1 is implementation work and must dispatch with isolated: true/);
    assert.equal(cfgTaskIsolationMerge.get(settings), "patch");
    assert.equal(cfgTaskIsolationApply.get(settings), false);
    ok(await call({ action: "reopen", id: "T1" }));
    assert.equal(await dispatch("T1", { isolated: true }), undefined);
    assert.equal(await dispatch("T3", { isolated: true }), undefined);
    // Patch merges would drop each child's commits, so Atlas runs isolated children with branch merges and says so once.
    assert.equal(cfgTaskIsolationMerge.get(settings), "branch");
    assert.equal(cfgTaskIsolationApply.get(settings), true);
    assert.equal(notices.filter((notice) => notice.includes("task.isolation.merge")).length, 1);
    // Leaving execution puts the user's setting back without leaving a runtime layer behind.
    await hook("session_shutdown");
    assert.equal(cfgTaskIsolationMerge.get(settings), "patch");
    assert.equal(settings.getProvenance(cfgTaskIsolationMerge), "default");
    assert.equal(cfgTaskIsolationApply.get(settings), false);
    assert.equal(settings.getProvenance(cfgTaskIsolationApply), "global");
    return;
  }
  if (name === "isolation-enforced-between-dispatches") {
    const { cfgTaskIsolationApply, cfgTaskIsolationEnabled, cfgTaskIsolationMerge } = await import(
      "@oh-my-pi/pi-coding-agent/task/settings"
    );
    const { resolveEffectiveSubagentPolicy } = await import("@oh-my-pi/pi-coding-agent/task/structured-subagent");
    assert.equal(Bun.spawnSync(["git", "init", "-q"], { cwd: root }).exitCode, 0);
    cfgTaskIsolationEnabled.override(settings, true);
    const isolated = (input: Record<string, unknown>) => ({ ...input, isolated: true });
    const policyFor = (prepared: PreparedAssignment) =>
      resolveEffectiveSubagentPolicy({
        session: { cwd: root, settings, hasUI: false, getSessionSpawns: () => "*", getSessionFile: () => null },
        invocationKind: "task",
        assignment: String(prepared.input.task),
        agent: prepared.item.dispatchAgent,
        isolation: { requested: true },
      });
    const first = await prepare("T1", isolated);
    cfgTaskIsolationApply.set(settings, false);
    assert.equal((await policyFor(first)).applyChanges, true);
    cfgTaskIsolationApply.override(settings, false);
    cfgTaskIsolationMerge.override(settings, "patch");
    const policy = await policyFor(await prepare("T3", isolated));
    assert.deepEqual({ merge: policy.mergeMode, apply: policy.applyChanges }, { merge: "branch", apply: true });
    await commands.get("atlas")?.("exit", ctx);
    assert.equal(cfgTaskIsolationMerge.get(settings), "patch");
    assert.equal(settings.getProvenance(cfgTaskIsolationMerge), "default");
    assert.equal(cfgTaskIsolationApply.get(settings), false);
    assert.equal(settings.getProvenance(cfgTaskIsolationApply), "global");
    return;
  }
  if (name === "isolation-apply-only") {
    // Host modules load only inside the isolated child process, after HOME is private.
    const { cfgTaskIsolationApply, cfgTaskIsolationEnabled, cfgTaskIsolationMerge } = await import(
      "@oh-my-pi/pi-coding-agent/task/settings"
    );
    assert.equal(Bun.spawnSync(["git", "init", "-q"], { cwd: root }).exitCode, 0);
    cfgTaskIsolationEnabled.override(settings, true);
    cfgTaskIsolationMerge.set(settings, "branch");
    cfgTaskIsolationApply.override(settings, false);
    await prepare("T1", (input) => ({ ...input, isolated: true }));
    assert.equal(cfgTaskIsolationMerge.get(settings), "branch");
    assert.equal(cfgTaskIsolationApply.get(settings), true);
    await commands.get("atlas")?.("exit", ctx);
    assert.equal(settings.getProvenance(cfgTaskIsolationMerge), "global");
    assert.equal(cfgTaskIsolationApply.get(settings), false);
    assert.equal(settings.getProvenance(cfgTaskIsolationApply), "runtime");
    return;
  }
  if (name === "discover") {
    const discover = (params: Record<string, unknown>) => call({ action: "discover", ...params });
    const defect = { id: "T1", title: "Repair the shared parser", acceptance: "the parser test passes", evidence: "T1 exposed it" };
    refused(await discover(defect));
    ok(await discover({ ...defect, scope: "in" }));
    const d1 = await row("D1");
    assert.equal(d1.origin, "T1");
    assert.equal(d1.tier, "light");
    assert.deepEqual((await row("F1")).dependsOn, ["T1", "T2", "T3", "D1"]);
    assert.deepEqual(
      todoPhases.map((phase) => phase.name),
      ["Atlas tasks", "Atlas discovered", "Atlas final gates"],
    );
    assert.deepEqual(d1.dependsOn, ["T1"]);
    assert.equal(d1.blocksOrigin, false);
    refused(await call({ action: "start", id: "D1" }));
    ok(await discover({ ...defect, scope: "in", blocksOrigin: true, title: "Acceptance-blocking parser repair" }));
    assert.deepEqual((await row("D2")).dependsOn, []);
    await finish("D2");
    ok(await discover({ scope: "out", title: "Legacy importer leaks handles", evidence: "Outside this change" }));
    assert.equal((await ledger()).deferred.length, 1);
    await tasksDone();
    await finish("D1");
    await prepare("F1");
    refused(await discover({ ...defect, id: "T2", scope: "in" }));
    ok(await discover({ scope: "out", id: "F1", title: "Unrelated flaky test", evidence: "Outside this change" }));
    return;
  }
  if (name === "amend") {
    const text = (result: Result) => result.content.map((part) => part.text ?? "").join("\n");
    const amend = (params: Record<string, unknown>) => call({ action: "amend", ...params });
    const ruling = {
      id: "T1",
      acceptance: "prerequisite p95 latency stays under 250 ms",
      evidence: "The user relaxed the 200 ms ceiling after three attempts measured 230–240 ms",
    };
    // Gates, delivery rows, unknown rows, empty texts and a row whose child is working are refused before any dialog opens.
    refused(await amend({ ...ruling, id: "F1" }));
    refused(await amend({ ...ruling, id: "T9" }));
    refused(await amend({ ...ruling, acceptance: " " }));
    refused(await amend({ ...ruling, evidence: "" }));
    const attempt = await prepare("T1");
    refused(await amend(ruling));
    assert.equal(confirmations, 0);
    ok(await call({ action: "block", id: "T1", evidence: "The 200 ms ceiling is unreachable; asked the user" }));
    // The child of the discarded attempt finishes against the old acceptance; its result is stale and settles the dispatch.
    await publish(attempt, "StaleCeiling");
    refused(await done("T1", "StaleCeiling"));
    // Without a dialog nothing is recorded, and the refusal names the re-plan path.
    interactive = false;
    const noDialog = await amend(ruling);
    refused(noDialog);
    assert.match(text(noDialog), /\/atlas exit.*\/prometheus/);
    interactive = true;
    // A declined dialog records nothing either.
    confirmAnswer = false;
    const declined = await amend(ruling);
    refused(declined);
    assert.match(text(declined), /declined/);
    assert.equal(confirmations, 1);
    assert.deepEqual((await ledger()).rulings, []);
    confirmAnswer = true;
    const recorded = await amend(ruling);
    ok(recorded);
    assert.equal(confirmations, 2);
    assert.match(confirmTitles.at(-1) ?? "", /Amend the acceptance of T1/);
    assert.equal(decisions.at(-1)?.approval, true);
    // The dialog names the consequence of each answer and keeps the full proposal behind a details option.
    assert.deepEqual(
      decisions.at(-1)?.options.map((option) => option.label),
      ["Record owner ruling for T1", "Keep current acceptance", "Review full details"],
    );
    assert.match(decisions.at(-1)?.title ?? "", /Proposed change: prerequisite p95 latency stays under 250 ms/);
    assert.deepEqual(
      (await ledger()).rulings.map((entry) => [entry.id, entry.rowId, entry.acceptance]),
      [["R1", "T1", ruling.acceptance]],
    );
    // The row keeps the approved plan's text and its status; the result shows the acceptance now in force.
    assert.equal((await row("T1")).acceptance, "prerequisite behavior is observed");
    assert.equal((await row("T1")).status, "blocked");
    assert.match(text(recorded), /T1 acceptance: prerequisite p95 latency stays under 250 ms \(amended by R1\)/);
    assert.match(text(await call({ action: "reopen", id: "T1" })), /record it with atlas_ledger amend before start/);
    const restarted = await prepare("T1");
    assert.match(restarted.startText ?? "", /T1 acceptance was amended by R1/);
    assert.match(restarted.startText ?? "", /T1 acceptance: prerequisite p95 latency stays under 250 ms \(amended by R1\)/);
    assert.match(text(await call({ action: "status" })), /Owner rulings — amendments to the approved plan \(1;/);
    await publish(restarted, "Relaxed");
    ok(await done("T1", "Relaxed"));
    // The ruling is part of the shared bundle, so it survives a session restart.
    await reload();
    ok(await call({ action: "status" }));
    assert.equal((await ledger()).version, 13);
    assert.deepEqual(
      (await ledger()).rulings.map((entry) => [entry.id, entry.decidedBy]),
      [["R1", "user"]],
    );
    assert.equal((await row("T1")).status, "done");
    await finish("T2");
    await finish("T3");
    // F1 reads the plan plus every ruling from its compliance bundle; the other gates get them inline.
    const rulings =
      /Owner rulings — amendments to the approved plan \(1;[^\n]*\n- R1 T1: prerequisite p95 latency stays under 250 ms — The user relaxed/;
    const f1 = (await prepare("F1")).startText ?? "";
    assert.doesNotMatch(f1, /Owner rulings/);
    assert.match(await readFile(/compliance_bundle_path: (\S+)/.exec(f1)?.[1] ?? "missing", "utf8"), rulings);
    for (const gate of ["F2", "F3", "F4"]) assert.match((await prepare(gate)).startText ?? "", rulings);
    return;
  }
  await tasksDone();
  if (name === "untrusted-children") {
    const review = await prepare("F1");
    // The workspace is a plain temporary directory: F1 still starts, and its bundle states that no diff exists.
    const bundlePath = /compliance_bundle_path: (\S+)/.exec(review.startText ?? "")?.[1] ?? "missing";
    assert.ok(bundlePath.startsWith(join(dirname(planFile), "evidence")), review.startText ?? "missing start text");
    const bundle = await readFile(bundlePath, "utf8");
    assert.match(bundle, /Git evidence unavailable: the plan workspace is not a Git work tree/);
    assert.doesNotMatch(bundle, /\$ git diff --stat/);
    assert.match(bundle, /## ledger_summary\n\nPlan ledger: /);
    // The binding names the approved bundle file instead of carrying an inline plan copy.
    assert.ok(review.startText?.includes(`absolute_plan_path: ${planFile}`), review.startText ?? "missing start text");
    assert.doesNotMatch(review.startText ?? "", /Git evidence unavailable/);
    await writeFile(join(artifacts, "Bogus.md"), "PASS");
    refused(await done("F1", "Bogus"));
    for (const [child, options] of [
      ["Foreign", { parentId: "Other" }],
      ["Running", { status: "running" as const }],
      ["NoNativeResult", { observe: false }],
      ["Failed", { nativeStatus: "failed" }],
      ["Old", { createdAt: 0 }],
      ["Prose", { content: "The failure mentions PASS but I reject this gate." }],
    ] as const) {
      await publish(review, child, options);
      refused(await done("F1", child));
    }
    await publish(review, "Rejected", {
      content: JSON.stringify({
        gateId: "F1",
        planSha256: review.current.planSha256,
        attempt: review.item.attempt,
        verdict: "FAIL",
        summary: "Not fixed",
        evidence: ["failing scenario"],
        reviewedGates: {},
      }),
    });
    ok(await done("F1", "Rejected"));
    const approved = await prepare("F1");
    await publish(approved, "Approved");
    ok(await done("F1", "Approved"));
    const next = await prepare("F2");
    await publish(next, "Approved");
    refused(await done("F2", "Approved"));
    return;
  }
  if (name === "reopen-running") {
    await finish("F1");
    await finish("F2");
    const running = await prepare("F4");
    ok(await call({ action: "reopen", id: "F4" }));
    await publish(running, "StaleFidelity");
    refused(await done("F4", "StaleFidelity"));
    await finish("F3");
    await finish("F4");
    ok(await call({ action: "reopen", id: "T1" }));
    const current = await ledger();
    assert.equal(current.items[0]?.status, "open");
    assert.equal(current.items[1]?.status, "done");
    assert(current.gates.every((item) => item.status === "done" && item.receipt));
    refused(await call({ reason: "stale success" }, "atlas_release"));
    return;
  }
  if (name === "branch-keeps-progress") {
    const snapshot = entries.slice();
    await finish("F1");
    const receipt = (await row("F1")).receipt;
    entries.splice(0, entries.length, ...snapshot);
    await hook("session_tree");
    ok(await call({ action: "status" }));
    assert.deepEqual((await row("F1")).receipt, receipt);
    assert.equal((await row("F1")).status, "done");
    await writeFile(join(artifacts, `${receipt?.childAgentId}.md`), "Changed old local output");
    ok(await call({ action: "status" }));
    assert.equal((await row("F1")).status, "done");
    return;
  }
  await gatesDone();
  if (name === "atlas-bash-release") {
    assert(!activeTools.includes("bash"));
    ok(await call({ reason: "verified completion" }, "atlas_release"));
    assert(activeTools.includes("bash"));
    return;
  }
  if (name === "rollback") {
    const completed = await readFile(ledgerFile, "utf8");
    ok(await call({ action: "reopen", id: "T1" }));
    await writeFile(ledgerFile, completed);
    await reload();
    const current = await ledger();
    assert.equal(current.items[0]?.status, "open");
    assert.equal(current.items[1]?.status, "done");
    assert(current.gates.every((item) => item.status === "done"));
    return;
  }
  if (name === "changed-output") {
    const original = await row("T1");
    assert(original.receipt);
    await writeFile(join(dirname(planFile), "evidence", `${original.receipt.receiptId}.md`), "Different unverified output");
    ok(await call({ action: "status" }));
    assert.equal((await row("T1")).status, "open");
    assert.equal((await row("T2")).status, "done");
    assert((await ledger()).gates.every((item) => item.status === "done"));
    return;
  }
  if (name === "resume") {
    AgentRegistry.resetGlobalForTests();
    main();
    await reload();
    const status = await call({ action: "status" });
    ok(status);
    assert(status.details?.ledger?.gates.every((item) => item.status === "done"));
    ok(await call({ reason: "verified completion" }, "atlas_release"));
    assert.equal(confirmations, 1);
    assert.equal(decisions.at(-1)?.approval, true);
    return;
  }
  if (name === "resume-default-reference") {
    reference = "local://PLAN.md";
    AgentRegistry.resetGlobalForTests();
    main();
    await reload();
    assert.equal(reference, `atlas://${basename(dirname(planFile))}/plan.md`);
    const status = await call({ action: "status" });
    ok(status);
    assert(status.details?.ledger?.gates.every((item) => item.status === "done"));
    ok(await call({ reason: "verified completion" }, "atlas_release"));
    assert.equal(confirmations, 1);
    return;
  }
  if (name === "missing-proof") {
    const current = await ledger();
    if (current.items[0]) delete current.items[0].receipt;
    await writeFile(ledgerFile, JSON.stringify(current));
    AgentRegistry.resetGlobalForTests();
    main();
    await reload();
    const reopened = await ledger();
    assert.equal(reopened.items[0]?.status, "open");
    assert.equal(reopened.items[1]?.status, "done");
    assert.equal(reopened.items[2]?.status, "done");
    assert(reopened.gates.every((item) => item.status === "done"));
    const next = await prepare("T1");
    await publish(next, "HistoricalFile", { observe: false });
    refused(await done("T1", "HistoricalFile"));
    return;
  }
  throw new Error(`Unknown scenario ${name}`);
}

if (process.env[CHILD_ENV]) {
  await scenario(process.env[CHILD_ENV] as string, process.env.PROMETHEUS_EXECUTION_ROOT as string);
  console.log("PROMETHEUS_EXECUTION_OK");
} else {
  // The scenario is also an executable child script, where importing bun:test would be invalid.
  const { describe, expect, test } = await import("bun:test");
  describe("Prometheus registered execution tools and hooks", () => {
    for (const name of [
      "cycle",
      "fresh-handoff",
      "fresh-handoff-v3",
      "fresh-handoff-v4",
      "fresh-handoff-v5",
      "url-boundaries",
      "parallel-url-bindings",
      "exit-during-url-binding",
      "resume-absolute-reference",
      "resume-approved-reference",
      "resume-missing-ledger",
      "rollback",
      "changed-output",
      "concurrent",
      "multi-row",
      "resume-reference-mismatch",
      "resume-invalid-approval",
      "resume-missing-provenance",
      "invalid-ledger",
      "ordering",
      "gate-fix",
      "gate-diverging",
      "heavy-diverging-redo",
      "progress-guard",
      "progress-guard-todo-veto",
      "progress-reports",
      "ask-guard",
      "untrusted-children",
      "final-native-outcome",
      "isolated-sync-merge-failure",
      "isolated-async-merge-failure",
      "reopen-running",
      "resume",
      "resume-default-reference",
      "missing-proof",
      "cross-session",
      "exact-commands",
      "atlas-autocomplete",
      "atlas-dispatch",
      "atlas-model-role",
      "plain-plan-approval",
      "plan-mode-disabled",
      "planning-mode-conflicts",
      "precise-during-atlas",
      "plan-opt-in",
      "exit-live-child",
      "shutdown-live-child",
      "cancelled-live-child",
      "exit-during-capture",
      "legacy-pauses",
      "workspace-mismatch",
      "branch-keeps-progress",
      "switch-reference",
      "wake-ownership",
      "wake-native-success",
      "wake-native-failure",
      "wake-missing-lifecycle",
      "wake-without-fresh-output",
      "wake-published-after-empty",
      "wake-wrapper-cancel",
      "wake-wrapper-direct-abort",
      "wake-without-job",
      "mixed-schedule-failure",
      "mixed-inline-failure",
      "batch-error-sibling",
      "compact-handoff",
      "compact-inline-mismatch",
      "compact-indented-code-inline-mismatch",
      "compact-reference-mismatch",
      "compact-queued-handoff",
      "compact-queued-inline-mismatch",
      "compact-queued-reference-mismatch",
      "compact-queued-user-role",
      "compact-queued-user-attribution",
      "compact-after-save-and-quit",
      "plan-mode-restored",
      "plan-mode-reentered",
      "propose-grammar",
      "propose-non-local",
      "planning-bash-off",
      "planning-bash-abort",
      "planning-bash-switch",
      "tier-judge-fallback",
      "branch-reference",
      "review-round-limit",
      "branch-settings",
      "review-artifacts",
      "steps-governance",
      "heavy-verify",
      "heavy-wake-after-failure",
      "heavy-wake-spends-budget",
      "heavy-verify-fail",
      "heavy-verify-inconclusive",
      "heavy-harness-retry",
      "heavy-cancel-verify",
      "research-children",
      "unbound-native-task",
      "unbound-native-context",
      "unbound-native-steps",
      "native-inflight-bound",
      "native-inflight-research",
      "unbound-native-retry-init",
      "unbound-native-torn-tail",
      "unbound-native-missing",
      "unbound-native-unreadable",
      "unbound-native-malformed",
      "unbound-native-conflicting",
      "unbound-native-no-binding",
      "unbound-native-other-plan",
      "unbound-native-cancel",
      "unbound-native-rejected",
      "unbound-native-exit",
      "unbound-native-switch",
      "unbound-native-shutdown",
      "unbound-native-research",
      "heavy-unbound-native-verifier",
      "duplicate-bindings",
      "structured-results",
      "atlas-bash-tui",
      "atlas-bash-tui-inactive",
      "atlas-bash-tui-review-reopened",
      "atlas-bash-tui-review-resumed",
      "atlas-bash-tui-review-abandoned",
      "atlas-bash-legacy-execution",
      "atlas-bash-exit",
      "atlas-bash-resume",
      "atlas-bash-release",
      "atlas-no-bash",
      "isolation-required",
      "isolation-apply-only",
      "isolation-enforced-between-dispatches",
      "non-git-workspace",
      "atlas-git",
      "discover",
      "amend",
      "context-row-shape",
      "retry-fail",
      "retry-grant-changed",
      "retry-auto-grant",
      "retry-pre-spawn",
      "retry-context-validation",
      "retry-single-policy-preflight",
      "retry-batch-policy-preflight",
      "retry-unapproved-model-preflight",
      "retry-disabled-model-validation",
      "retry-invalid-model-validation",
      "retry-native-launch-failure",
      "retry-post-spawn",
      "retry-ambiguous-spawn",
      "retry-batch-validation",
      "retry-batch-after-spawn",
      "heavy-pre-spawn",
      "time-limit-long-run",
      "retry-expiry-live",
      "retry-expiry-settled",
      "heavy-retry-expiry-settled",
      "retry-expiry-settling",
      "retry-expiry-fresh",
      "retry-native-cancellation",
      "delivery-repair",
      "delivery-pr",
      "review-artifacts-fresh",
    ]) {
      // Each scenario runs in its own process with a private HOME, so scenarios share no state.
      test.concurrent(name, async () => {
        const root = await mkdtemp(join(tmpdir(), "prometheus-execution-"));
        try {
          const child = Bun.spawn([process.execPath, ...hostShimPreloads, THIS_FILE], {
            env: {
              ...process.env,
              [CHILD_ENV]: name,
              PROMETHEUS_EXECUTION_ROOT: root,
              HOME: root,
              PI_CODING_AGENT_DIR: join(root, "agent"),
            },
            stdout: "pipe",
            stderr: "pipe",
          });
          const [stdout, stderr, exitCode] = await Promise.all([
            new Response(child.stdout).text(),
            new Response(child.stderr).text(),
            child.exited,
          ]);
          expect(exitCode, stderr).toBe(0);
          expect(stdout).toContain("PROMETHEUS_EXECUTION_OK");
        } finally {
          await rm(root, { recursive: true, force: true });
        }
      }, 30_000);
    }
  });
}
