import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { AuthStorage, createAssistantMessageEventStream } from "@oh-my-pi/pi-ai";
import { getBundledModel } from "@oh-my-pi/pi-catalog/models";
import type { AgentSession, ExtensionAPI, ExtensionContext, ExtensionCustomFactory } from "@oh-my-pi/pi-coding-agent";
import { AsyncJobManager } from "@oh-my-pi/pi-coding-agent/async/job-manager";
import { AgentRegistry } from "@oh-my-pi/pi-coding-agent/registry/agent-registry";
import { isUiNode, setNativeRenderingForTest, type UiNode } from "@oh-my-pi/pi-tui";
import { createTestTerminal } from "@oh-my-pi/pi-tui/testing/terminal";
import { z } from "zod";

import { type AuditState, createConclusion, type RoundRecord } from "../plugins/audit-goal/src/ledger.ts";
import { showAuditRound } from "../plugins/audit-goal/src/round-view.ts";
import { prepareHostShims } from "./test-host-shims.ts";

await prepareHostShims();
const { default: auditGoal } = await import("../plugins/audit-goal/src/audit-goal.ts");
const { Settings } = await import("@oh-my-pi/pi-coding-agent/config/settings");

const ENTRY = "wows-omp-audit-goal.state";
const registrations: string[] = [];
const runtimeDir = mkdtempSync(join(tmpdir(), "audit-goal-runtime-"));
const previousRuntimeDir = process.env.XDG_RUNTIME_DIR;
process.env.XDG_RUNTIME_DIR = runtimeDir;
let serial = 0;

afterEach(() => {
  const registry = AgentRegistry.global();
  for (const id of registrations.splice(0)) registry.unregister(id);
});

afterAll(() => {
  if (previousRuntimeDir === undefined) delete process.env.XDG_RUNTIME_DIR;
  else process.env.XDG_RUNTIME_DIR = previousRuntimeDir;
  rmSync(runtimeDir, { recursive: true, force: true });
});

function finding(round: number, severity: "critical" | "major") {
  return {
    id: `r${round}-${severity}`,
    severity,
    summary: "Checkout loses the order after restart",
    evidence: `checkout.ts:${round} restart scenario fails`,
    origin: "pre-existing" as const,
    status: "open" as const,
  };
}

function round(number: number, major = 0, coverage = `round ${number} checkout chain`): RoundRecord {
  return {
    round: number,
    critical: 0,
    major,
    minor: 0,
    picky: 0,
    rejected: 0,
    loopInduced: 0,
    auditorModels: ["auditor-A"],
    coverage,
    checks: `round ${number}: CI and restart smoke passed except documented finding`,
    findings: major ? [finding(number, "major")] : [],
    resolutions: [],
    rejectedEvidence: [],
  };
}

function initial(overrides: Partial<AuditState> = {}): AuditState {
  return {
    version: 2,
    status: "active",
    goalId: "g1",
    target: "checkout restart path",
    intensity: "standard",
    maxRounds: null,
    laneLimit: 2,
    baseline: "abc123",
    rounds: [],
    capPending: false,
    conclusion: null,
    addedTools: [],
    ...overrides,
  };
}

type ToolResult = { content: { text: string }[]; isError?: boolean };
type Hook = (event: unknown, ctx: ExtensionContext) => Promise<unknown> | unknown;
type Tool = {
  parameters: { parse: (raw: unknown) => Record<string, unknown> };
  execute: (
    id: string,
    params: Record<string, unknown>,
    signal: undefined,
    update: undefined,
    ctx: ExtensionContext,
  ) => Promise<ToolResult>;
};

function harness(seed: unknown, uiChoice?: string | null, select?: () => Promise<string | undefined>, asyncJobManager?: AsyncJobManager) {
  const id = `audit-outcomes-${++serial}`;
  const branch: Array<{ type: "custom"; customType: string; data: unknown }> =
    seed === undefined ? [] : [{ type: "custom", customType: ENTRY, data: structuredClone(seed) }];
  let activeTools: string[] = [];
  const sessionManager = { getSessionId: () => id, getBranch: () => branch };
  const goal = { id: "g1", objective: "Audit loop (/audit): checkout restart path", status: "active" };
  const goalMode = { enabled: true, mode: "active", goal };
  let goalHeld = true;
  let goalStartTools: string[] | undefined;
  let precise = false;
  const session = {
    sessionManager,
    settings: {},
    asyncJobManager,
    getAgentId: () => id,
    getGoalModeState: () => (goalHeld ? goalMode : undefined),
    getPlanModeState: () => undefined,
    getVibeModeState: () => undefined,
    getPreciseModeState: () => (precise ? { enabled: true } : undefined),
    goalRuntime: {
      // What the RPC goal controller snapshots, and later restores, when a goal it did not create starts.
      createGoal: async ({ objective }: { objective: string }) => {
        goalStartTools = [...activeTools];
        Object.assign(goal, { objective, status: "active" });
        Object.assign(goalMode, { enabled: true, mode: "active" });
        goalHeld = true;
        return { ...goalMode, goal: { ...goal } };
      },
    },
  } as unknown as AgentSession;
  AgentRegistry.global().register({ id, displayName: id, kind: "main", session });
  registrations.push(id);
  const hooks = new Map<string, Hook>();
  let tool: Tool | undefined;
  let failNextPersist = false;
  let command: ((args: string, ctx: ExtensionContext) => Promise<void>) | undefined;
  const messages: Array<{ customType: string; content: string; display: boolean }> = [];
  const inspections: string[] = [];
  const pi = {
    zod: z,
    on: (event: string, callback: Hook) => hooks.set(event, callback),
    registerTool: (registration: Tool) => {
      tool = registration;
    },
    registerCommand: (name: string, options: { handler: typeof command }) => {
      if (name === "audit") command = options.handler;
    },
    sendMessage: (message: { customType: string; content: string; display: boolean }) => {
      messages.push(message);
    },
    registerMessageRenderer: () => {},
    registerLinkScheme: () => {},
    appendEntry: (customType: string, data: unknown) => {
      if (failNextPersist) {
        failNextPersist = false;
        throw new Error("session entry unavailable");
      }
      branch.push({ type: "custom", customType, data: structuredClone(data) });
    },
    getActiveTools: () => activeTools,
    exec: async () => ({ code: 1, stdout: "", stderr: "" }),
    sendUserMessage: () => {},
    setActiveTools: async (names: string[]) => {
      activeTools = names;
    },
    logger: { warn: () => {} },
  } as unknown as ExtensionAPI;
  const ctx = {
    agent: { kind: "main", id, name: "main", depth: 0 },
    cwd: process.cwd(),
    sessionManager,
    hasUI: uiChoice !== null,
    isIdle: () => true,
    ui: {
      setStatus: () => {},
      notify: () => {},
      select: select ?? (async () => uiChoice),
      editor: async (_title: string, content: string) => {
        inspections.push(content);
      },
    },
  } as unknown as ExtensionContext;
  auditGoal(pi);
  if (!tool) throw new Error("audit_round was not registered");
  const registeredTool: Tool = tool;
  const hook = (name: string, event: unknown, agent?: ExtensionContext["agent"]) =>
    hooks.get(name)?.(event, agent ? { ...ctx, agent } : ctx);
  const call = async (params: Record<string, unknown>) => {
    const validated = registeredTool.parameters.parse(params);
    return await registeredTool.execute(`call-${++serial}`, validated, undefined, undefined, ctx);
  };
  const latest = () => branch.at(-1)?.data as AuditState;
  return {
    branch,
    goal,
    goalMode,
    call,
    hook,
    latest,
    messages,
    inspections,
    command: (args: string) => command?.(args, ctx),
    sidecar: async () =>
      JSON.parse(await readFile(join(runtimeDir, "wows-omp-plugins", "plugin-state", id, "audit-goal.json"), "utf8")) as Record<
        string,
        unknown
      >,
    sessionId: id,
    active: () => activeTools,
    setActive: (names: string[]) => {
      activeTools = names;
    },
    goalStartTools: () => goalStartTools,
    clearGoal: () => {
      goalHeld = false;
    },
    enablePrecise: () => {
      precise = true;
    },
    failNextPersist: () => {
      failNextPersist = true;
    },
  };
}

function registerTaskJob(jobs: AsyncJobManager, ownerId: string, displayName: string, agent: string, result: Promise<string>) {
  const childId = `${ownerId}-${displayName}`;
  AgentRegistry.global().register({
    id: childId,
    displayName,
    kind: "sub",
    parentId: ownerId,
    session: null,
    status: "parked",
    history: { agent },
  });
  registrations.push(childId);
  const jobId = jobs.register("task", childId, () => result, { id: `job-${childId}`, agentId: childId, ownerId });
  return { childId, jobId };
}

describe("registered audit_round and goal hooks", () => {
  test("records threshold conclusion with open Major and blocks premature model completion", async () => {
    const runtime = harness(initial());
    await runtime.hook("session_start", {});
    expect(await runtime.hook("tool_call", { toolName: "goal", toolCallId: "early", input: { op: "complete" } })).toMatchObject({
      block: true,
    });
    const rounds = [round(1, 1), round(2), round(3)];
    for (const record of rounds) expect((await runtime.call({ op: "record", ...record })).isError).toBeUndefined();
    expect(await runtime.hook("tool_call", { toolName: "goal", toolCallId: "before-conclusion", input: { op: "complete" } })).toMatchObject(
      { block: true },
    );
    const result = await runtime.call({
      op: "conclude",
      conclusion: "threshold-convergence",
      reason: "Two consecutive checkout checks found no new blocking issues",
      evidence: [{ round: 3, observation: "Checkout and restart audits discovered no new blocking issues" }],
    });
    expect(result.isError).toBeUndefined();
    expect(runtime.latest().conclusion).toMatchObject({
      kind: "threshold-convergence",
      artifactAccepted: false,
      remaining: { counts: { major: 1 } },
    });
    expect((await runtime.call({ op: "status" })).content[0]?.text).toContain("OPEN r1-major [major]");
    expect(
      await runtime.hook("tool_call", { toolName: "goal", toolCallId: "after-conclusion", input: { op: "complete" } }),
    ).toBeUndefined();
    runtime.goal.status = "complete";
    await runtime.hook("goal_updated", { goal: runtime.goal });
    expect(runtime.latest()).toMatchObject({ status: "ended", conclusion: { kind: "threshold-convergence", artifactAccepted: false } });
    await runtime.hook("session_start", {});
    expect(runtime.latest().conclusion?.remaining.counts.major).toBe(1);
  });

  test("keeps saturation distinct from acceptance and closes only with multi-round evidence", async () => {
    const runtime = harness(initial());
    await runtime.hook("session_start", {});
    const rounds = [round(1, 1, "entry and DB"), round(2, 1, "restart and replay"), round(3, 1, "shutdown and recovery")];
    for (const record of rounds) await runtime.call({ op: "record", ...record });
    const early = await runtime.call({
      op: "conclude",
      conclusion: "capability-saturation",
      reason: "Discovery plateau",
      evidence: [{ round: 3, observation: "Repeated finding" }],
    });
    expect(early.isError).toBe(true);
    const outcome = await runtime.call({
      op: "conclude",
      conclusion: "capability-saturation",
      reason: "Comparable same-model audits across alternate paths exhausted credible new discovery axes, but three open repairs remain",
      evidence: rounds.map(({ round: number, coverage }) => ({
        round: number,
        observation: `Inspected ${coverage}; another same-model pass has lower value than repairs`,
      })),
    });
    expect(outcome.isError).toBeUndefined();
    expect(runtime.latest().conclusion).toMatchObject({
      kind: "capability-saturation",
      remaining: { counts: { major: 3 } },
      artifactAccepted: false,
    });
    expect(outcome.content[0]?.text).toContain("OPEN r3-major [major]");
    expect(
      await runtime.hook("tool_call", { toolName: "task", toolCallId: "late", input: { agent: "audit-fixer", task: "fix" } }),
    ).toMatchObject({ block: true });
    expect(await runtime.hook("tool_call", { toolName: "goal", toolCallId: "final", input: { op: "complete" } })).toBeUndefined();
  });

  test("finite cap, explicit user stop, and user drop are recorded as stops", async () => {
    const atCap = initial({ maxRounds: 1, rounds: [round(1, 1)], capPending: true });
    const runtime = harness(atCap, "Stop the audit");
    await runtime.hook("session_start", {});
    expect(await runtime.hook("tool_call", { toolName: "goal", toolCallId: "cap", input: { op: "complete" } })).toMatchObject({
      block: true,
    });
    const stopped = await runtime.call({ op: "extend" });
    expect(stopped.isError).toBeUndefined();
    expect(runtime.latest().conclusion).toMatchObject({
      kind: "stop",
      reason: "User explicitly stopped at the finite round limit.",
      remaining: { counts: { major: 1 } },
    });
    const other = harness(initial());
    await other.hook("session_start", {});
    other.goal.status = "dropped";
    await other.hook("goal_updated", { goal: other.goal });
    expect(other.latest().conclusion).toMatchObject({ kind: "stop", reason: "dropped by the user" });
    const headless = harness(atCap, null);
    await headless.hook("session_start", {});
    await headless.call({ op: "extend" });
    expect(headless.latest().conclusion?.reason).toContain("Noninteractive finite round limit");
    const canceled = harness(atCap);
    await canceled.hook("session_start", {});
    expect((await canceled.call({ op: "extend" })).isError).toBe(true);
    expect(canceled.latest().capPending).toBe(true);
    expect(canceled.latest().conclusion).toBeNull();
  });

  test("a delayed cap choice cannot resurrect an audit after user drop", async () => {
    const atCap = initial({ maxRounds: 1, rounds: [round(1, 1)], capPending: true });
    let choose: ((value: string) => void) | undefined;
    const decision = new Promise<string>((resolve) => {
      choose = resolve;
    });
    const runtime = harness(atCap, "Stop the audit", async () => decision);
    await runtime.hook("session_start", {});
    const pending = runtime.call({ op: "extend" });
    runtime.goal.status = "dropped";
    await runtime.hook("goal_updated", { goal: runtime.goal });
    if (!choose) throw new Error("The round-limit choice was not offered");
    choose("Stop the audit");
    expect((await pending).isError).toBe(true);
    expect(runtime.latest()).toMatchObject({ status: "ended", conclusion: { kind: "stop", reason: "dropped by the user" } });
  });

  test("resume reconciles a completed goal without losing the recorded threshold outcome", async () => {
    const rounds = [round(1, 1), round(2), round(3)];
    const open = initial({ rounds });
    const conclusion = createConclusion(open, "threshold-convergence", "Two clean discovery rounds after the initial Major", [
      { round: 3, observation: "Checkout and restart inspections found no new blocking issues" },
    ]);
    const runtime = harness({ ...open, conclusion });
    runtime.goal.status = "complete";
    await runtime.hook("session_start", {});
    expect(runtime.latest()).toMatchObject({
      status: "ended",
      conclusion: { kind: "threshold-convergence", artifactAccepted: false, remaining: { counts: { major: 1 } } },
    });
    expect(runtime.active()).toEqual([]);
  });

  test("a failed ledger append never authorizes completion from volatile round state", async () => {
    const runtime = harness(initial());
    await runtime.hook("session_start", {});
    runtime.failNextPersist();
    await expect(runtime.call({ op: "record", ...round(1, 1) })).rejects.toThrow("session entry unavailable");
    expect(runtime.latest().rounds).toEqual([]);
    expect((await runtime.call({ op: "status" })).isError).toBe(true);
    expect(await runtime.hook("tool_call", { toolName: "goal", toolCallId: "unsaved", input: { op: "complete" } })).toMatchObject({
      block: true,
    });
  });

  test.each(["main", "advisor"] as const)("a revived audit child holds its lane after restart for dispatch by the %s", async (caller) => {
    const jobs = new AsyncJobManager({});
    const runtime = harness(initial({ laneLimit: 1 }), null, undefined, jobs);
    const revived = Promise.withResolvers<string>();
    const unrelated = Promise.withResolvers<string>();
    const ownerId = runtime.sessionId;
    const otherOwnerId = `${ownerId}-other`;
    jobs.registerDeliverySink(ownerId, () => {});
    jobs.registerDeliverySink(otherOwnerId, () => {});
    const advisor: ExtensionContext["agent"] = { kind: "sub", id: "advisor", name: "advisor", depth: 0, parentId: ownerId };
    const dispatch = (toolCallId: string, agent?: ExtensionContext["agent"]) =>
      runtime.hook("tool_call", { toolName: "task", toolCallId, input: { agent: "audit-fixer" } }, agent);
    const dispatchAgent = caller === "advisor" ? advisor : undefined;

    try {
      await runtime.hook("session_start", {});
      expect(await dispatch("interrupted")).toBeUndefined();
      await runtime.hook("session_shutdown", {});
      await runtime.hook("session_start", {});
      const { jobId } = registerTaskJob(jobs, ownerId, "Checkout", "audit-auditor", revived.promise);
      registerTaskJob(jobs, ownerId, "audit-fixer", "scout", unrelated.promise);
      registerTaskJob(jobs, otherOwnerId, "OtherAudit", "audit-fixer", unrelated.promise);
      expect(await dispatch("during-revival", dispatchAgent)).toMatchObject({ block: true });

      revived.resolve("Audit complete");
      await jobs.getJob(jobId)?.promise;
      expect(await dispatch("after-revival", dispatchAgent)).toBeUndefined();
    } finally {
      revived.resolve("Audit complete");
      unrelated.resolve("Inspection complete");
      await jobs.waitForAll();
      await jobs.dispose();
      await runtime.hook("session_shutdown", {});
    }
  });

  test("a reserved audit child with a job uses one lane before and after the task returns", async () => {
    const jobs = new AsyncJobManager({});
    const runtime = harness(initial({ laneLimit: 2 }), null, undefined, jobs);
    const running = Promise.withResolvers<string>();
    jobs.registerDeliverySink(runtime.sessionId, () => {});
    const dispatch = (toolCallId: string) => runtime.hook("tool_call", { toolName: "task", toolCallId, input: { agent: "audit-auditor" } });

    try {
      await runtime.hook("session_start", {});
      expect(await dispatch("original")).toBeUndefined();
      const { childId } = registerTaskJob(jobs, runtime.sessionId, "Checkout", "audit-auditor", running.promise);
      await runtime.hook("tool_execution_update", {
        toolName: "task",
        toolCallId: "original",
        partialResult: { details: { results: [], progress: [{ index: 0, id: childId, agent: "audit-auditor" }] } },
      });
      expect(await dispatch("available-lane")).toBeUndefined();

      await runtime.hook("tool_result", { toolName: "task", toolCallId: "original" });
      expect(await dispatch("over-limit")).toMatchObject({ block: true });
    } finally {
      running.resolve("Audit complete");
      await jobs.waitForAll();
      await jobs.dispose();
      await runtime.hook("session_shutdown", {});
    }
  });

  test("resume rejects malformed latest entry and reserved agent constraints remain intact", async () => {
    const runtime = harness(initial({ laneLimit: 1 }));
    await runtime.hook("session_start", {});
    expect(
      await runtime.hook("tool_call", {
        toolName: "task",
        toolCallId: "two",
        input: { tasks: [{ agent: "audit-auditor" }, { agent: "audit-fixer" }] },
      }),
    ).toMatchObject({ block: true });
    expect(await runtime.hook("before_subagent_spawn", { agent: "audit-auditor", invocationKind: "eval" })).toMatchObject({ block: true });
    runtime.branch.push({ type: "custom", customType: ENTRY, data: { ...initial(), rounds: [{ ...round(1, 1), major: 9 }] } });
    await runtime.hook("session_start", {});
    expect((await runtime.call({ op: "status" })).isError).toBe(true);
    expect(await runtime.hook("tool_call", { toolName: "goal", toolCallId: "corrupt", input: { op: "complete" } })).toMatchObject({
      block: true,
    });
    expect(await runtime.hook("tool_call", { toolName: "goal", toolCallId: "corrupt-drop", input: { op: "drop" } })).toMatchObject({
      block: true,
    });
    expect(await runtime.hook("tool_call", { toolName: "task", toolCallId: "reserved", input: { agent: "audit-fixer" } })).toMatchObject({
      block: true,
    });
  });

  test("every ledger save publishes the derived audit payload to the session sidecar", async () => {
    const runtime = harness(initial({ maxRounds: 1 }), null);
    await runtime.hook("session_start", {});
    await runtime.call({ op: "record", ...round(1, 1) });
    await runtime.hook("session_shutdown", {});
    const recorded = await runtime.sidecar();
    expect(recorded).toMatchObject({
      schema: "wows-omp-plugins/plugin-state",
      version: 1,
      plugin: "audit-goal",
      sessionId: runtime.sessionId,
      state: {
        kind: "audit-goal/audit",
        version: 1,
        status: "awaiting-limit-decision",
        ended: false,
        target: "checkout restart path",
        maxRounds: 1,
        rounds: [{ index: 1, counts: { critical: 0, major: 1, minor: 0, picky: 0 }, verdict: "cap-reached" }],
        openFindings: { counts: { major: 1 }, items: [{ id: "r1-major", severity: "major" }] },
        conclusion: null,
        stopReason: null,
        artifactAccepted: false,
      },
    });
    await runtime.hook("session_start", {});
    await runtime.call({ op: "extend" });
    await runtime.hook("session_shutdown", {});
    const stopped = await runtime.sidecar();
    expect(stopped.seq).toBeGreaterThan(recorded.seq as number);
    expect(stopped.state).toMatchObject({
      status: "stopped",
      stopReason: "Noninteractive finite round limit reached; the audit stopped without convergence.",
      openFindings: { counts: { major: 1 } },
    });
  });

  test("finding links read later resolution evidence from the ledger and refuse unknown URL shapes", async () => {
    const runtime = harness(initial(), null);
    await runtime.hook("session_start", {});
    await runtime.call({ op: "record", ...round(1, 1) });
    await runtime.call({
      op: "record",
      ...round(2),
      resolutions: [{ findingId: "r1-major", evidence: "The checkout survived a second restart." }],
    });
    const before = structuredClone(runtime.branch);
    const link = "audit:round/g1/1/finding/1";
    const previous = runtime.messages.length;
    await runtime.hook("link_activate", { scheme: "audit", url: `${link}?resume=true` });
    expect(runtime.messages).toHaveLength(previous);
    await runtime.hook("link_activate", { scheme: "audit", url: link });
    expect(runtime.messages).toHaveLength(previous + 1);
    expect(runtime.messages.at(-1)?.content).toContain("The checkout survived a second restart.");
    expect(runtime.branch).toEqual(before);
  });

  test("native findings show the keyboard selection, open its evidence and restore selection on Back", async () => {
    const report = { ...round(1, 1), critical: 1, findings: [finding(1, "major"), finding(2, "critical")] };
    const size = { columns: 100, rows: 35 };
    const context = {
      mode: "tui",
      ui: {
        async custom(factory: ExtensionCustomFactory<void>) {
          let closed = false;
          const root = await factory(
            { size: () => size } as Parameters<typeof factory>[0],
            {} as Parameters<typeof factory>[1],
            {} as Parameters<typeof factory>[2],
            () => {
              closed = true;
            },
          );
          if (!isUiNode(root)) throw new Error("Missing native findings sheet");
          const terminal = createTestTerminal(() => ({ layer: root }), size);
          const nodes = (node: UiNode): UiNode[] => [node, ...node.children().flatMap(nodes)];
          const control = (role: string) => nodes(root).find((node) => node.props().role === `audit-goal.${role}`);
          const second = () => control("finding.1");
          try {
            terminal.focus(root);
            expect(control("finding.0")?.props()).toMatchObject({ variant: "primary" });
            terminal.press("down");
            expect(second()?.props()).toMatchObject({ variant: "primary", keys: ["enter"] });
            expect(second()?.reveal()).toMatchObject({ at: "nearest" });
            terminal.press("enter");
            terminal.press("enter", { kind: "release" });
            expect(second()).toBeUndefined();
            expect(JSON.stringify(nodes(root).map((node) => node.props()))).toContain("checkout.ts:2 restart scenario fails");
            expect(control("back")?.props()).toMatchObject({ text: "Back to findings" });
            terminal.press("enter");
            expect(second()?.props()).toMatchObject({ variant: "primary" });
            terminal.press("enter");
            terminal.press("escape");
            expect(second()?.props()).toMatchObject({ variant: "primary" });
            expect(closed).toBe(false);
            terminal.press("escape");
            expect(closed).toBe(true);
          } finally {
            terminal.dispose();
          }
        },
      },
    } as unknown as ExtensionContext;
    setNativeRenderingForTest(true);
    try {
      await showAuditRound(context, initial({ rounds: [report] }), report, "continue");
    } finally {
      setNativeRenderingForTest(false);
    }
  });

  test("a cap-reaching round keeps its recorded verdict after the user removes the limit", async () => {
    const runtime = harness(initial({ maxRounds: 1 }), "Remove the round limit");
    await runtime.hook("session_start", {});
    expect((await runtime.call({ op: "record", ...round(1, 1) })).isError).toBeUndefined();
    expect((await runtime.call({ op: "extend" })).isError).toBeUndefined();
    expect(runtime.latest().maxRounds).toBeNull();
    expect((await runtime.call({ op: "record", ...round(2, 1) })).isError).toBeUndefined();
    await runtime.hook("link_activate", { scheme: "audit", url: "audit:round/g1/1" });
    await runtime.hook("link_activate", { scheme: "audit", url: "audit:round/g1/2" });
    expect(runtime.inspections[0]).toContain("Verdict: cap-reached");
    expect(runtime.inspections[1]).toContain("Verdict: continue");
  });

  test("headless /audit usage errors are sent as visible messages", async () => {
    const runtime = harness(initial(), null);
    await runtime.command("   ");
    expect(runtime.messages).toEqual([expect.objectContaining({ content: "Usage: /audit <audit-target>", display: true })]);
  });

  test("/audit refuses to start or save a ledger while precise mode is active", async () => {
    const runtime = harness(undefined, null);
    runtime.clearGoal();
    runtime.enablePrecise();

    await runtime.command("checkout restart path");

    expect(runtime.messages).toEqual([expect.objectContaining({ content: "Exit precise mode before starting /audit.", display: true })]);
    expect(runtime.goalStartTools()).toBeUndefined();
    expect(runtime.branch).toEqual([]);
  });

  test("/audit starts its goal before enabling the loop tools, so the host's goal-start snapshot excludes them", async () => {
    const runtime = harness(undefined);
    runtime.clearGoal();
    await runtime.command("checkout restart path");
    expect(runtime.goalStartTools()).toEqual([]);
    expect(runtime.active()).toEqual(["goal", "audit_round"]);
    expect(runtime.latest()).toMatchObject({ status: "active", goalId: "g1", addedTools: ["goal", "audit_round"] });
  });

  test("the first model turn after clearing context receives the live audit protocol and ledger", async () => {
    const { createAgentSession, initTheme, SessionManager } = await import("@oh-my-pi/pi-coding-agent");
    const { initializeExtensions } = await import("@oh-my-pi/pi-coding-agent/modes/runtime-init");
    const cwd = mkdtempSync(join(runtimeDir, "context-clear-"));
    const authStorage = await AuthStorage.create(":memory:");
    authStorage.keys.setRuntime("anthropic", "offline-test-key");
    let session: AgentSession | undefined;
    try {
      initTheme();
      ({ session } = await createAgentSession({
        cwd,
        agentDir: join(cwd, "agent"),
        sessionManager: SessionManager.create(cwd, join(cwd, "sessions")),
        authStorage,
        model: getBundledModel("anthropic", "claude-sonnet-4-6"),
        settings: Settings.isolated({ "tools.approvalMode": "yolo", "autolearn.enabled": false }),
        toolNames: ["goal"],
        extensions: [auditGoal],
        disableExtensionDiscovery: true,
        enableMCP: false,
        enableLsp: false,
        enableIrc: false,
        skipPythonPreflight: true,
        cacheWarming: "off",
        skills: [],
        rules: [],
        contextFiles: [],
        promptTemplates: [],
        slashCommands: [],
      }));
      const contexts: string[] = [];
      session.agent.streamFn = (model, context) => {
        contexts.push(
          context.messages
            .flatMap((message) =>
              typeof message.content === "string"
                ? [message.content]
                : message.content.flatMap((part) => (part.type === "text" ? [part.text] : [])),
            )
            .join("\n"),
        );
        const stream = createAssistantMessageEventStream();
        const message = {
          role: "assistant" as const,
          content: [{ type: "text" as const, text: "Ready." }],
          api: model.api,
          provider: model.provider,
          model: model.id,
          usage: {
            input: 0,
            output: 0,
            cacheRead: 0,
            cacheWrite: 0,
            totalTokens: 0,
            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
          },
          stopReason: "stop" as const,
          timestamp: Date.now(),
        };
        stream.push({ type: "done", reason: "stop", message });
        return stream;
      };
      const sends: Promise<unknown>[] = [];
      await initializeExtensions(session, {
        reportSendError: (_action, error) => {
          throw error;
        },
        reportRuntimeError: (error) => {
          throw new Error(error.error);
        },
        trackExtensionSend: (send) => sends.push(send),
      });

      const target = "checkout restart path";
      await session.prompt(`/audit ${target}`);
      await Promise.all(sends);
      expect(contexts.at(-1)).toContain("<audit-protocol>");
      const roundTool = session.getToolByName("audit_round");
      if (!roundTool) throw new Error("Audit goal did not activate audit_round");
      const coverage = "Checkout fixture recovered its on-disk order after restart";
      expect((await roundTool.execute("record-first-round", { op: "record", ...round(1, 1, coverage) })).isError).toBeUndefined();

      expect(await session.resetSessionContext()).toBeDefined();
      await session.prompt("Continue the audit after clearing context.");
      const replay = contexts.at(-1) ?? "";
      expect(replay.match(/<audit-protocol>([\s\S]*?)<\/audit-protocol>/)?.[1]).toContain(target);
      expect(replay.match(/<audit-ledger>([\s\S]*?)<\/audit-ledger>/)?.[1]).toContain(coverage);

      await session.goalRuntime.dropGoal();
      expect(await session.resetSessionContext()).toBeDefined();
      await session.prompt("Work on something else.");
      expect(contexts.at(-1)).not.toMatch(/<audit-(?:protocol|ledger)>/);
    } finally {
      await session?.dispose();
      authStorage.close();
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  test("pausing keeps loop tools off across prompts and restores them only after resume", async () => {
    const runtime = harness(initial({ rounds: [round(1, 1)] }));
    await runtime.hook("session_start", {});
    expect(runtime.active()).toEqual(["goal", "audit_round"]);
    const ledger = structuredClone(runtime.latest());
    runtime.goalMode.enabled = false;
    runtime.goal.status = "paused";
    await runtime.hook("goal_updated", { goal: runtime.goal });
    expect(runtime.active()).toEqual([]);
    runtime.setActive([]);
    await runtime.hook("before_agent_start", {});
    await runtime.hook("before_agent_start", {});
    expect(runtime.active()).toEqual([]);
    const refusedRound = await runtime.call({ op: "record", ...round(2) });
    expect(refusedRound.isError).toBe(true);
    expect(refusedRound.content[0]?.text).toContain("goal is paused");
    for (const agent of ["audit-auditor", "audit-fixer"]) {
      expect(
        await runtime.hook("tool_call", { toolName: "task", toolCallId: `paused-${agent}`, input: { tasks: [{ agent }] } }),
      ).toMatchObject({ block: true, reason: expect.stringContaining("goal is paused") });
      expect(await runtime.hook("before_subagent_spawn", { agent, invocationKind: "task" })).toMatchObject({
        block: true,
        reason: expect.stringContaining("goal is paused"),
      });
    }
    for (const op of ["complete", "drop"]) {
      expect(await runtime.hook("tool_call", { toolName: "goal", toolCallId: `paused-${op}`, input: { op } })).toMatchObject({
        block: true,
      });
    }
    expect(runtime.latest()).toEqual(ledger);
    runtime.goalMode.enabled = true;
    runtime.goal.status = "active";
    await runtime.hook("goal_updated", { goal: runtime.goal });
    expect(runtime.active()).toEqual(["goal", "audit_round"]);
    runtime.setActive(["goal"]);
    await runtime.hook("before_agent_start", {});
    expect(runtime.active()).toEqual(["goal", "audit_round"]);
    expect((await runtime.call({ op: "record", ...round(2) })).isError).toBeUndefined();
    expect(
      await runtime.hook("tool_call", { toolName: "task", toolCallId: "resumed", input: { tasks: [{ agent: "audit-auditor" }] } }),
    ).toBeUndefined();
    expect(await runtime.hook("before_subagent_spawn", { agent: "audit-fixer", invocationKind: "task" })).toBeUndefined();
  });

  test("reattaching a paused audit preserves its ledger and removes restored owned tools", async () => {
    const state = initial({ rounds: [round(1, 1)], addedTools: ["goal", "audit_round"] });
    const runtime = harness(state);
    runtime.goalMode.enabled = false;
    runtime.goal.status = "paused";
    runtime.setActive(["read", "goal", "audit_round"]);
    await runtime.hook("session_start", {});
    expect(runtime.active()).toEqual(["read"]);
    expect(runtime.latest()).toEqual(state);
    runtime.setActive(["read", "goal"]);
    await runtime.hook("before_agent_start", {});
    expect(runtime.active()).toEqual(["read"]);
    expect((await runtime.call({ op: "status" })).content[0]?.text).toContain("goal is paused");
  });

  test("pausing does not remove a goal tool the audit did not add", async () => {
    const runtime = harness(initial());
    runtime.setActive(["read", "goal"]);
    await runtime.hook("session_start", {});
    expect(runtime.latest().addedTools).toEqual(["audit_round"]);
    runtime.goalMode.enabled = false;
    runtime.goal.status = "paused";
    await runtime.hook("goal_updated", { goal: runtime.goal });
    await runtime.hook("before_agent_start", {});
    expect(runtime.active()).toEqual(["read", "goal"]);
    expect(runtime.latest()).toMatchObject({ status: "active", goalId: "g1", addedTools: ["audit_round"] });
  });

  test.each([
    { enabled: false, mode: "active", status: "active" },
    { enabled: true, mode: "exiting", status: "active" },
    { enabled: true, mode: "active", status: "budget-limited" },
  ])("audit work requires an enabled active goal: %j", async ({ enabled, mode, status }) => {
    const runtime = harness(initial());
    await runtime.hook("session_start", {});
    Object.assign(runtime.goalMode, { enabled, mode });
    runtime.goal.status = status;
    await runtime.hook("goal_updated", { goal: runtime.goal });
    await runtime.hook("before_agent_start", {});
    expect(runtime.active()).toEqual([]);
    expect((await runtime.call({ op: "status" })).isError).toBe(true);
    expect(await runtime.hook("before_subagent_spawn", { agent: "audit-auditor", invocationKind: "task" })).toMatchObject({
      block: true,
    });
    expect(runtime.latest()).toMatchObject({ status: "active", goalId: "g1", conclusion: null });
  });

  test("before each turn the loop tools are restored while the audit runs and removed again after a host restores them", async () => {
    const runtime = harness(initial());
    await runtime.hook("session_start", {});
    // RPC goal handling snapshots the tools while the audit runs (on reattach) and restores that snapshot once the goal ends.
    const snapshot = [...runtime.active()];
    expect(snapshot).toEqual(["goal", "audit_round"]);
    // RPC resume re-enables its pre-goal tools plus `goal`, which drops `audit_round`.
    runtime.setActive(["goal"]);
    await runtime.hook("before_agent_start", {});
    expect(runtime.active()).toEqual(["goal", "audit_round"]);
    runtime.goal.status = "complete";
    await runtime.hook("goal_updated", { goal: runtime.goal });
    expect(runtime.active()).toEqual([]);
    runtime.clearGoal();
    runtime.setActive(snapshot);
    await runtime.hook("before_agent_start", {});
    expect(runtime.active()).toEqual([]);
    expect(runtime.latest()).toMatchObject({ status: "ended", addedTools: [] });
    // A `goal` tool the host enables on its own, as the TUI goal interview does, stays.
    runtime.setActive(["goal"]);
    await runtime.hook("before_agent_start", {});
    expect(runtime.active()).toEqual(["goal"]);
  });
});
