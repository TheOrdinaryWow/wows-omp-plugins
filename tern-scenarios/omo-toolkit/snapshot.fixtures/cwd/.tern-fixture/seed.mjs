const timestamp = "2026-01-15T10:00:00.000Z";
const time = Date.parse(timestamp);
const tool = "toolkit_init_deep";
const baseline = { commitSha: "0123456789abcdef0123456789abcdef01234567", fileCount: 42, loc: 1980, timestamp: time, mode: "local" };
const guidance = { created: ["AGENTS.md"], updated: ["src/AGENTS.md", "src/worker/AGENTS.md"] };
const usage = {
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 0,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};
const entries = [
  { type: "session", version: 3, id: "init-deep-fixture", timestamp, cwd: process.cwd() },
  {
    type: "message",
    id: "a1b2c3d4",
    parentId: null,
    timestamp,
    message: {
      role: "assistant",
      content: [{ type: "toolCall", id: "snapshot", name: tool, arguments: { action: "record", mode: "local", guidance } }],
      api: "openai-responses",
      provider: "openai",
      model: "fixture",
      usage,
      stopReason: "toolUse",
      timestamp: time,
    },
  },
  {
    type: "message",
    id: "b1c2d3e4",
    parentId: "a1b2c3d4",
    timestamp,
    message: {
      role: "toolResult",
      toolCallId: "snapshot",
      toolName: tool,
      content: [{ type: "text", text: JSON.stringify(baseline) }],
      details: { ...baseline, guidance },
      isError: false,
      timestamp: time,
    },
  },
];
await Bun.write(".tern-fixture/snapshot.jsonl", `${entries.map((entry) => JSON.stringify(entry)).join("\n")}\n`);
