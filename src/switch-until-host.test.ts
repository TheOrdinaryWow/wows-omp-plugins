import { expect, spyOn, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { type AssistantMessage, AuthStorage, createAssistantMessageEventStream } from "@oh-my-pi/pi-ai";
import type { AgentSession } from "@oh-my-pi/pi-coding-agent/session/agent-session";

import { DEFAULT_SETTINGS } from "../plugins/switch-until/src/settings.ts";
import { prepareHostShims } from "./test-host-shims.ts";

const provider = "switch-until-fixture";
const smallWindow = 40_960;
const usage = {
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 0,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

test("leaves the smaller model's model-switch compaction to host pre-prompt maintenance", async () => {
  await prepareHostShims();
  const { createAgentSession, initTheme, SessionManager } = await import("@oh-my-pi/pi-coding-agent");
  const { initializeExtensions } = await import("@oh-my-pi/pi-coding-agent/modes/runtime-init");
  const { Settings } = await import("@oh-my-pi/pi-coding-agent/config/settings");
  const { registerSwitchUntil } = await import("../plugins/switch-until/src/switch-until.ts");
  const cwd = mkdtempSync(join(tmpdir(), "switch-until-"));
  const authStorage = await AuthStorage.create(":memory:");
  let session: AgentSession | undefined;
  try {
    initTheme();
    const sessionManager = SessionManager.inMemory(cwd);
    const now = Date.now();
    const response = {
      role: "assistant",
      api: "switch-until-fixture-api",
      provider,
      model: "large",
      usage,
      timestamp: now + 1,
    } as const;
    const largeResult = "Oversized tool output line. ".repeat(10_000);
    sessionManager.appendMessage({ role: "user", content: "Read the earlier tool output.", timestamp: now });
    sessionManager.appendMessage({
      ...response,
      stopReason: "toolUse",
      content: [{ type: "toolCall", id: "read-1", name: "read", arguments: { path: "fixture.txt" } }],
    });
    sessionManager.appendMessage({
      role: "toolResult",
      toolCallId: "read-1",
      toolName: "read",
      content: [{ type: "text", text: largeResult }],
      isError: false,
      timestamp: now + 2,
    });
    sessionManager.appendMessage({ role: "user", content: "Recent context. ".repeat(6_000), timestamp: now + 3 });
    const sent: { model: string; content: string }[] = [];
    const models = [
      { id: "large", contextWindow: 100_000 },
      { id: "small", contextWindow: smallWindow },
    ].map(({ id, contextWindow }) => ({
      id,
      name: id,
      contextWindow,
      maxTokens: 1_024,
      input: ["text" as const],
      reasoning: false,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    }));
    ({ session } = await createAgentSession({
      cwd,
      agentDir: join(cwd, "agent"),
      sessionManager,
      authStorage,
      settings: Settings.isolated({
        "compaction.idleMethodOrder": ["shake"],
        "compaction.idleThresholdTokens": 200_000,
        "compaction.thresholdPercent": 90,
      }),
      modelPattern: `${provider}/large`,
      toolNames: ["read"],
      extensions: [
        (pi) => {
          pi.registerProvider(provider, {
            api: "switch-until-fixture-api",
            baseUrl: "https://fixture.invalid",
            apiKey: "fixture-key",
            models,
            streamSimple(model, context) {
              const stream = createAssistantMessageEventStream();
              sent.push({ model: model.id, content: JSON.stringify(context.messages) });
              const message: AssistantMessage = {
                ...response,
                api: model.api,
                model: model.id,
                stopReason: "stop",
                content: [{ type: "text", text: "Done" }],
                timestamp: Date.now(),
              };
              stream.push({ type: "done", reason: "stop", message });
              return stream;
            },
          });
          registerSwitchUntil(pi, {
            sessionFor: () => session,
            readSettings: async () => DEFAULT_SETTINGS,
            hasNativeJudge: () => true,
            resolveSelection: () => {
              const model = session?.modelRegistry
                .getAvailable()
                .find((candidate) => candidate.provider === provider && candidate.id === "small");
              if (!model) throw new Error("Missing fixture model");
              return { model };
            },
            judgeGoal: async () => 0,
            translateToEnglish: async (_ctx, _session, text) => text,
            readSidecars: async () => [],
          });
        },
      ],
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
    await initializeExtensions(session, {
      reportSendError: (_action, error) => {
        throw error;
      },
      reportRuntimeError: (error) => {
        throw new Error(error.error);
      },
    });
    const compact = spyOn(session, "compact").mockRejectedValue(new Error("Setup compaction is unavailable"));
    expect(session.model?.id).toBe("large");
    expect(session.getContextUsage()?.tokens).toBeGreaterThan(smallWindow);
    const maintenance: string[] = [];
    session.subscribe((event) => {
      if (event.type === "auto_compaction_start") maintenance.push(`${event.reason}:${event.action}`);
    });

    await session.prompt(`/switch-until ${provider}/small --until "Ship the fix"`);

    expect(session.model?.id).toBe("small");
    expect(compact).not.toHaveBeenCalled();
    expect(session.getPendingColdCompaction()).toMatchObject({ reason: "model-switch", method: "shake" });
    expect(sent).toEqual([]);

    await session.prompt("Continue with the fix.");

    expect(maintenance).toEqual(["idle:shake"]);
    expect(sent.map((request) => request.model)).toEqual(["small"]);
    expect(sent[0]?.content).toContain("Continue with the fix.");
    expect(sent[0]?.content).not.toContain("Oversized tool output line. ".repeat(1_000));
    expect(session.getPendingColdCompaction()).toBeUndefined();
  } finally {
    await session?.dispose();
    authStorage.close();
    rmSync(cwd, { recursive: true, force: true });
  }
});
