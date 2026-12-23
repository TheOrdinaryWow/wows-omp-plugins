import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import type { AgentSession, ExtensionAPI, ExtensionCommandContext, ExtensionContext } from "@oh-my-pi/pi-coding-agent";

import { acquireGoal, appendGoal, createLoop } from "../plugins/omo-ultrawork/src/ulw-loop-state.ts";
import { LoopStore } from "../plugins/omo-ultrawork/src/ulw-loop-store.ts";

type SessionModes = NonNullable<ExtensionContext["sessionModes"]>;

const CHILD_ENV = "ULTRAWORK_EXTENSION_SCENARIO";
const THIS_FILE = fileURLToPath(import.meta.url);
type Hook = (event: Record<string, unknown>, ctx: ExtensionContext) => unknown | Promise<unknown>;
interface Message {
  customType: string;
  content: string;
  display: boolean;
  attribution: string;
  deliverAs?: string;
}

async function scenario(name: string, root: string): Promise<void> {
  // Host modules must load after the executable child receives its isolated HOME and agent directory.
  const { SessionManager } = await import("@oh-my-pi/pi-coding-agent");
  const { AgentRegistry } = await import("@oh-my-pi/pi-coding-agent/registry/agent-registry");
  const { Settings } = await import("@oh-my-pi/pi-coding-agent/config/settings");
  const { z } = await import("zod");
  const { default: register } = await import("../plugins/omo-ultrawork/src/omo-ultrawork.ts");
  const cwd = join(root, "workspace");
  await mkdir(cwd, { recursive: true });
  if (name.startsWith("precise-")) {
    await Bun.write(
      join(cwd, ".omp", "plugin-overrides.json"),
      JSON.stringify({
        settings: { "wows-omp-plugin-omo-ultrawork": { precise: true } },
      }),
    );
  }
  let manager = SessionManager.create(cwd, join(root, "sessions"));
  const settings = await Settings.loadIsolated({ cwd, agentDir: join(root, "agent") });
  const hooks = new Map<string, Hook[]>();
  const commands = new Map<string, (args: string, ctx: ExtensionCommandContext) => Promise<void>>();
  const messages: Message[] = [];
  const notices: string[] = [];
  const requests: string[] = [];
  const warnings: string[] = [];
  let idle = true;
  let queuedMessages = 0;
  let preciseStatus: "inactive" | "active" = "inactive";
  let refusal: string | undefined;
  const modeRequests: Parameters<SessionModes["set"]>[0][] = [];
  const sessionModes: SessionModes = {
    getState: () => ({
      precise: { status: preciseStatus },
      plan: { status: "inactive" },
      vibe: { status: "inactive" },
      goal: { status: "inactive" },
      loop: { status: "inactive" },
    }),
    set: async (request) => {
      modeRequests.push(request);
      if (refusal) return { ok: false, code: "conflict", message: refusal, state: sessionModes.getState() };
      preciseStatus = request.action === "enter" ? "active" : "inactive";
      return { ok: true, changed: true, state: sessionModes.getState() };
    },
  };
  const ctx = {
    cwd,
    hasUI: name === "tui" || name === "rpc" || name === "precise-refused",
    mode: name === "rpc" ? "rpc" : "tui",
    get sessionManager() {
      return manager;
    },
    isIdle: () => idle,
    hasPendingMessages: () => queuedMessages > 0,
    sessionModes: name === "precise-unavailable" ? undefined : sessionModes,
    ui: { notify: (text: string) => notices.push(text), setStatus() {} },
  } as unknown as ExtensionCommandContext;
  AgentRegistry.resetGlobalForTests();
  const live = {
    get sessionManager() {
      return manager;
    },
    settings,
    getEnabledToolNames: () => ["task"],
    getGoalModeState: () => undefined,
    getPlanModeState: () => undefined,
    getVibeModeState: () => undefined,
  } as unknown as AgentSession;
  AgentRegistry.global().register({ id: "Main", kind: "main", displayName: "Main", session: live });
  const api = {
    logger: { warn: (text: string) => warnings.push(text) },
    zod: z,
    on: (event: string, hook: Hook) => hooks.set(event, [...(hooks.get(event) ?? []), hook]),
    registerTool: () => {},
    events: { emit: () => {} },
    registerCommand: (command: string, spec: { handler: (args: string, ctx: ExtensionCommandContext) => Promise<void> }) =>
      commands.set(command, spec.handler),
    appendEntry: (customType: string, data: unknown) => manager.appendCustomEntry(customType, data),
    sendMessage: (message: Message, options?: { deliverAs?: string }) => messages.push({ ...message, deliverAs: options?.deliverAs }),
    sendUserMessage: (text: string) => requests.push(text),
    registerMessageRenderer: () => {},
    registerLinkScheme: () => {},
  } as unknown as ExtensionAPI;
  register(api);
  const hook = async (event: string, payload: Record<string, unknown> = {}) => {
    const handlers = hooks.get(event);
    assert(handlers);
    let result: unknown;
    for (const handler of handlers) {
      const value = await handler({ type: event, ...payload }, ctx);
      if (value !== undefined) result = value;
    }
    return result;
  };
  const command = async (name: string, args = "") => {
    const handler = commands.get(name);
    assert(handler);
    await handler(args, ctx);
  };
  const delivered = async (prompt: string) =>
    ((await hook("before_agent_start", { reason: "prompt", prompt })) as { message: Message } | undefined)?.message;
  const send = async (text: string) => {
    const result = (await hook("input", { source: "user", text })) as { text: string } | undefined;
    return { result, message: await delivered(result?.text ?? text) };
  };
  const stateFile = () => join(root, "run", "wows-omp-plugins", "plugin-state", manager.getSessionId(), "omo-ultrawork.json");
  const snapshot = async () => {
    // Switching to the same branch flushes pending writes and restores the authoritative session entry.
    await hook("session_switch");
    return JSON.parse(await readFile(stateFile(), "utf8"));
  };
  const payload = (mode: boolean, armed: boolean) => ({ kind: "omo-ultrawork/mode", version: 1, mode, armed });
  if (name === "loop-projection") {
    const store = new LoopStore(manager.getSessionDir(), manager.getSessionId(), cwd);
    const state = createLoop(store.sessionId, cwd, "Inspect checkout recovery");
    state.status = "active";
    appendGoal(state, {
      title: "Recover checkout",
      objective: "Verify the restarted process",
      shape: "delivery",
      tier: "LIGHT",
      criteria: Array.from({ length: 15 }, (_, index) => ({
        scenario: `Verify recovery path ${index + 1}`,
        expectedEvidence: "Saved bytes",
      })),
    });
    const { goal } = acquireGoal(state, false);
    assert(goal);
    state.status = "paused";
    goal.criteria[0]?.evidenceHistory.push({
      id: "receipt-1",
      goalAttempt: goal.attempt,
      criterionRevision: 1,
      status: "fail",
      capturedAt: state.updatedAt,
      evidence: "Recovery lost an order",
      artifacts: [],
      binding: { kind: "artifacts" },
    });
    await store.update(() => ({ state, result: undefined }));
    const saved = await snapshot();
    assert.deepEqual(saved.state, {
      ...payload(false, false),
      loop: {
        objective: state.objective,
        status: "paused",
        completedGoals: 0,
        totalGoals: 1,
        activeGoal: {
          id: "G001",
          title: "Recover checkout",
          status: "in_progress",
          criteria: goal.criteria
            .slice(0, 12)
            .map((criterion, index) => ({ id: criterion.id, title: criterion.scenario, status: index ? "pending" : "fail" })),
        },
      },
    });
    await command("ulw-loop", "status G001 C001");
    assert(messages.at(-1)?.content.includes("Recovery lost an order"));
    assert.equal((await store.load())?.revision, state.revision);
    const messageCount = messages.length;
    await hook("link_activate", { scheme: "ulw", url: `ulw:loop/${state.runId}/goal/G001/criterion/C001?resume=true` });
    assert.equal(messages.length, messageCount);
    await command("ulw-loop", "reset");
    assert.equal((await snapshot()).state, null);
    return;
  }
  if (name === "publish-failure") {
    await mkdir(join(root, "run", "wows-omp-plugins"), { recursive: true, mode: 0o700 });
    await Bun.write(join(root, "run", "wows-omp-plugins", "plugin-state"), "not a directory");
    try {
      await hook("session_start");
      await command("ulw");
      await hook("session_switch");
      await command("ulw");
      await hook("session_shutdown");
      assert.deepEqual(
        messages.filter((message) => message.display).map((message) => message.content),
        ["Ultrawork mode on", "Ultrawork mode off"],
      );
      assert.equal(warnings.filter((text) => text === "ultrawork could not publish plugin state").length, 1);
    } finally {
      await hook("session_shutdown");
      AgentRegistry.resetGlobalForTests();
    }
    return;
  }
  try {
    await hook("session_start");
    if (name === "precise-enters") {
      const enter = { mode: "precise", action: "enter" };
      await command("ulw", "repair the parser");
      assert.deepEqual(modeRequests, [enter]);
      assert.deepEqual(requests, ["repair the parser"]);
      assert.deepEqual((await snapshot()).state, payload(true, true));

      await command("ulw");
      assert.equal(sessionModes.getState().precise.status, "active", "/ulw off leaves precise mode on");
      await command("ulw", "add the regression");
      assert.deepEqual(modeRequests, [enter], "existing precise mode needs no transition");

      await command("ulw");
      preciseStatus = "inactive";
      assert((await send("ulw finish the parser")).message?.content.includes("<ultrawork-mode>"));
      assert.deepEqual(modeRequests, [enter, enter], "a keyword can enable precise mode too");
      preciseStatus = "inactive";
      assert((await send("ulw verify the parser")).message?.content.includes("<omo-ultrawork-reminder>"));
      assert.deepEqual(modeRequests, [enter, enter], "a keyword in an armed session leaves a manual /precise exit alone");

      AgentRegistry.resetGlobalForTests();
      manager = SessionManager.create(cwd, join(root, "sessions"));
      AgentRegistry.global().register({ id: "Child", kind: "sub", displayName: "Child", session: live });
      preciseStatus = "inactive";
      await command("ulw", "child work");
      await hook("input", { source: "user", text: "ulw child work" });
      assert.deepEqual(modeRequests, [enter, enter], "subagents cannot enable precise mode");
      return;
    }
    if (name === "precise-refused") {
      refusal = "Exit plan mode first.";
      await command("ulw", "repair the parser");
      assert.deepEqual(requests, ["repair the parser"]);
      assert.deepEqual((await snapshot()).state, payload(true, true));
      await command("ulw");

      for (const task of ["fix the parser", "check the fix"]) {
        assert.match((await send(`ulw ${task}`)).message?.content ?? "", /<ultrawork-mode>|<omo-ultrawork-reminder>/);
      }
      assert.equal(notices.filter((text) => text.includes("Exit plan mode first.")).length, 1);
      assert.deepEqual((await snapshot()).state, payload(false, true));
      return;
    }
    if (name === "precise-unavailable") {
      await command("ulw", "repair the parser");
      assert.deepEqual(requests, ["repair the parser"]);
      assert.deepEqual((await snapshot()).state, payload(true, true));
      await command("ulw");
      await hook("input", { source: "user", text: "ulw check the fix" });
      const feedback = messages.filter((message) => message.display).map((message) => message.content);
      assert.equal(feedback.filter((text) => /mode control.*unavailable/i.test(text)).length, 1);
      return;
    }
    if (name === "pointers") {
      const plan = await send("ulw plan the upload change");
      assert.equal(plan.result, undefined, "instructions must stay out of the user's message");
      assert(plan.message?.content.includes("<omo-prometheus-pointer>"));
      assert((await send("what is ulw loop?")).message?.content.includes("<omo-ulw-loop-pointer>"));
      assert.equal(await Bun.file(join(manager.getSessionDir(), "ulw-loop", manager.getSessionId(), "state.json")).exists(), false);
      const discussion = await send("what is ulw research?");
      assert(discussion.message?.content.includes("<omo-ulw-research-pointer>"));
      assert(!discussion.message?.content.includes("<omo-ulw-research-mode>"));
      const input = "use ulw research to compare storage modes";
      idle = false;
      const images = [{ type: "image", data: "fixture", mimeType: "image/png" }];
      assert.equal(await hook("input", { source: "rpc", text: input, images }), undefined, "the request and its images stay as sent");
      const binding = await delivered(input);
      assert.equal(binding?.display, false);
      assert(binding.content.includes("<omo-ulw-research-mode>"));
      assert(/<omo-ulw-research-companions>[^<]*help:\/\/eval\/browser/.test(binding.content));
      assert.equal(await delivered("an unrelated prompt"), undefined);
      await command("ulw-research", input);
      assert.equal(requests.at(-1), input);
      const commanded = await delivered(input);
      assert(commanded);
      assert(commanded.content.includes("<omo-ulw-research-mode>"));
      assert(binding.content.endsWith(commanded.content), "command and binding input must use the same procedure/assets payload builder");
      assert.equal(messages.length, 0, "binding a queued research input must not steer running work");
      assert.equal(await hook("input", { source: "extension", text: input }), undefined);
      assert.equal(await hook("input", { source: "user", text: "/ulw-plan" }), undefined);
      return;
    }
    if (name === "busy-input") {
      idle = false;
      const queue = async (text: string) => {
        queuedMessages++;
        assert.equal(await hook("input", { source: "user", text }), undefined, "queued input must keep the user's own text");
      };
      const dequeue = async (prompt: string, count = 1) => {
        queuedMessages -= count;
        return await delivered(prompt);
      };
      await queue("ulw fix the parser");
      await queue("unrelated correction");
      assert.equal(await dequeue("unrelated correction"), undefined, "another queued message must not take the instructions");
      const first = await dequeue("ulw fix the parser");
      assert(first);
      assert.equal(first.display, false);
      assert(first.content.startsWith("<ultrawork-mode>"));
      assert.deepEqual(await delivered("ulw fix the parser"), first, "a repeated preparation must return the same instructions");
      assert.equal(await delivered("an extension prompt"), undefined);

      await queue("ulw add the regression");
      await queue("ulw run the suite");
      const batch = await dequeue("ulw add the regression\n\nulw run the suite", 2);
      assert.equal(batch?.content.match(/<omo-ultrawork-reminder>/g)?.length, 1, "a batch needs one reminder");

      await queue("ulw check #expanded");
      assert((await dequeue("ulw check the expanded snippet"))?.content.startsWith("<omo-ultrawork-reminder>"));

      await hook("session_compact");
      await queue("ulw continue");
      assert((await dequeue("ulw continue"))?.content.startsWith("<ultrawork-mode>"));
      idle = true;
      const last = await send("ulw finish");
      assert.equal(last.result, undefined);
      assert(last.message?.content.startsWith("<omo-ultrawork-reminder>"));
      assert.equal(messages.length, 0, "queued input must not send an aside into currently running work");
      assert.deepEqual((await snapshot()).state, payload(false, true));
      return;
    }
    if (name === "todo-reminder") {
      const todo = (op: string, isError = false, toolName = "todo") => hook("tool_result", { toolName, input: { op }, isError });
      assert.equal(await todo("init"), undefined);
      manager.appendCustomMessageEntry("wows-omp-omo-ultrawork.fanout-reminder", "Legacy fan-out reminder", false);
      await hook("session_tree");
      assert.equal((await snapshot()).state, null);
      await hook("input", { source: "user", text: "ulw fix the parser" });
      const messageCount = messages.length;
      assert.equal(await todo("init", true), undefined);
      assert.equal(await todo("start"), undefined);
      assert.equal(await todo("init", false, "task"), undefined);
      const result = (await todo("append")) as { additionalContext?: string } | undefined;
      assert(result);
      assert(result.additionalContext?.includes("COMPUTE the fan-out decision"));
      assert.deepEqual(Object.keys(result), ["additionalContext"]);
      assert.equal(messages.length, messageCount, "the reminder must not enqueue an aside message");
      assert.equal(await todo("init"), undefined);
      await hook("session_switch");
      assert.equal(await todo("append"), undefined, "the sent flag must survive resume");
      await hook("session_compact");
      await hook("input", { source: "user", text: "ulw continue" });
      assert.deepEqual(await todo("init"), result, "compaction rearms the fan-out reminder");
      return;
    }
    const initial = await snapshot();
    assert.equal(initial.state, null);
    assert.deepEqual(Object.keys(initial).sort(), ["plugin", "schema", "seq", "sessionId", "state", "updatedAt", "version"]);
    assert.equal(initial.schema, "wows-omp-plugins/plugin-state");
    assert.equal(initial.version, 1);
    assert.equal(initial.plugin, "omo-ultrawork");
    assert.equal(initial.sessionId, manager.getSessionId());
    assert.equal(initial.seq, 1);
    assert(Number.isFinite(Date.parse(initial.updatedAt)));
    await command("hyperplan");
    await command("ulw-research");
    await command("ulw", "orchestrate the migration");
    assert.equal((await snapshot()).state, null);
    const feedback = () => (ctx.hasUI ? notices : messages.filter((message) => message.display).map((message) => message.content));
    assert.deepEqual(feedback().slice(0, 2), ["Usage: /hyperplan <request>", "Usage: /ulw-research <request>"]);
    assert(feedback()[2]?.startsWith("Ultrawork mode not enabled:"));
    await command("ultrawork");
    const enabled = await snapshot();
    assert.deepEqual(enabled.state, payload(true, false));
    assert(enabled.seq > initial.seq);
    assert((await send("continue the work")).message?.content.includes("<ultrawork-mode>"));
    assert.deepEqual((await snapshot()).state, payload(true, true));
    await hook("input", { source: "user", text: "orchestrate this" });
    assert(feedback().some((text) => text.startsWith("Ultrawork skipped for this message:")));
    await command("ulw");
    assert.deepEqual((await snapshot()).state, null);
    assert(feedback().includes("Ultrawork mode on"));
    assert(feedback().includes("Ultrawork mode off"));
    await hook("input", { source: "user", text: "ulw fix the parser" });
    assert.deepEqual((await snapshot()).state, payload(false, true));
    await hook("session_compact");
    await hook("input", { source: "user", text: "ulw continue" });
    assert.deepEqual((await snapshot()).state, payload(false, true));
    const previous = stateFile();
    manager = SessionManager.create(cwd, join(root, "sessions"));
    await hook("session_switch");
    assert.deepEqual(JSON.parse(await readFile(previous, "utf8")).state, payload(false, true));
    assert.equal((await snapshot()).state, null);
    manager.appendCustomEntry("wows-omp-omo-ultrawork.state", { version: 1, armed: true });
    await hook("session_tree");
    assert.deepEqual((await snapshot()).state, payload(false, true));
    await command("ultrawork", "fix the parser");
    assert.deepEqual((await snapshot()).state, payload(true, true));
    assert.deepEqual(requests, ["fix the parser"]);
    await hook("session_shutdown");
    assert.deepEqual(JSON.parse(await readFile(stateFile(), "utf8")).state, payload(true, true));
    if (ctx.hasUI) assert.equal(messages.filter((message) => message.display).length, 0);
    else {
      assert.equal(notices.length, 0);
      assert(messages.filter((message) => message.display).every((message) => message.attribution === "agent"));
    }
    AgentRegistry.resetGlobalForTests();
    manager = SessionManager.create(cwd, join(root, "sessions"));
    await hook("session_start");
    await command("ulw");
    await hook("input", { source: "user", text: "ulw continue" });
    await hook("session_shutdown");
    assert.equal(await Bun.file(stateFile()).exists(), false, "non-main sessions must not publish workflow state");
    assert(feedback().includes("ultrawork runs in the main session only"));
    assert.deepEqual(warnings, []);
    assert.deepEqual(modeRequests, [], "precise mode is opt-in");
  } finally {
    await hook("session_shutdown");
    AgentRegistry.resetGlobalForTests();
  }
}

if (process.env[CHILD_ENV]) {
  await scenario(process.env[CHILD_ENV] as string, process.env.ULTRAWORK_EXTENSION_ROOT as string);
  console.log("ULTRAWORK_EXTENSION_OK");
} else {
  // bun:test cannot load in the executable child; this intentionally exercises an isolated module-loading boundary.
  const { describe, expect, test } = await import("bun:test");
  describe("ultrawork command feedback and session state projection", () => {
    for (const name of [
      "headless",
      "tui",
      "rpc",
      "publish-failure",
      "loop-projection",
      "busy-input",
      "todo-reminder",
      "pointers",
      "precise-enters",
      "precise-refused",
      "precise-unavailable",
    ]) {
      test(name, async () => {
        const root = await mkdtemp(join(tmpdir(), "ultrawork-extension-"));
        try {
          const child = Bun.spawn([process.execPath, THIS_FILE], {
            env: {
              ...process.env,
              [CHILD_ENV]: name,
              ULTRAWORK_EXTENSION_ROOT: root,
              HOME: root,
              XDG_RUNTIME_DIR: join(root, "run"),
              PI_CODING_AGENT_DIR: join(root, "agent"),
              TERN_PANE: "",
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
          expect(stdout).toContain("ULTRAWORK_EXTENSION_OK");
        } finally {
          await rm(root, { recursive: true, force: true });
        }
      }, 20_000);
    }
  });
}
