import { join } from "node:path";

import type { ExtensionAPI } from "@oh-my-pi/pi-coding-agent";
import type { SubagentLifecyclePayload, SubagentProgressPayload } from "@oh-my-pi/pi-coding-agent/task/session-observer-registry";

export default function register(pi: ExtensionAPI): void {
  pi.registerCommand("dag-fixture", {
    description: "Supply child activity for the dependency graph screenshot",
    handler: async (_args, ctx) => {
      pi.appendEntry("omp-herdr-dag:todo-edges", {
        v: 1,
        generation: 1,
        edges: [
          { task: "Build the parser", after: ["Confirm the parser contract"] },
          { task: "Verify invalid input", after: ["Build the parser"] },
          { task: "Run the acceptance checks", after: ["Build the parser", "Document input constraints"] },
        ],
      });
      const id = "parser-child";
      const agent = "Parser worker";
      const task = "Implement the parser and exercise the malformed-input cases.";
      const sessionFile = join(ctx.cwd, "dag-child.jsonl");
      pi.events.emit("task:subagent:lifecycle", {
        id,
        status: "started",
        agent,
        agentSource: "project",
        description: task,
        sessionFile,
        index: 0,
      } satisfies SubagentLifecyclePayload);
      pi.events.emit("task:subagent:progress", {
        agent,
        agentSource: "project",
        task,
        sessionFile,
        index: 0,
        progress: {
          id,
          agent,
          agentSource: "project",
          task,
          index: 0,
          status: "running",
          recentTools: [],
          toolCount: 1,
          requests: 1,
          currentTool: "read",
          currentToolArgs: "parser.ts",
          recentOutput: ["The first parser cases pass. Checking malformed input."],
          tokens: 8246,
          cost: 0.0145,
          durationMs: 14600,
          resolvedModel: "demo/parser-model",
          completionPercent: 62,
          retryState: { attempt: 2, maxAttempts: 3, errorMessage: "Temporary connection error", delayMs: 500, startedAtMs: Date.now() },
        },
      } satisfies SubagentProgressPayload);
    },
  });
}
