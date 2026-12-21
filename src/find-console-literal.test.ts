import { beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";

import { initTheme } from "@oh-my-pi/pi-coding-agent";
import { createRoot, setNativeRenderingForTest, type UiEvent, type UiNode } from "@oh-my-pi/pi-tui";
import { bubbleEvent, bubbleKey, pathTo } from "@oh-my-pi/pi-tui/dispatch";
import { staticEnvironment } from "@oh-my-pi/pi-tui/term/paint";
import { describeTree } from "@oh-my-pi/pi-tui/testing/corpus";
import { createTestTerminal } from "@oh-my-pi/pi-tui/testing/terminal";
import { loadThemeSync } from "@oh-my-pi/pi-tui/theme/loader";

import { FindConsole } from "../plugins/find-console/src/console.ts";
import { FindResultsController } from "../plugins/find-console/src/controller.ts";
import type { PreviewReader } from "../plugins/find-console/src/preview.ts";
import type { ConsoleReport } from "../plugins/find-console/src/report.ts";
import { hitMessage, rankedDigest } from "../plugins/find-console/src/results.ts";
import { hostShimPreloads } from "./test-host-shims.ts";

interface CommandOutcome {
  judgeCalls: number;
  notices: string[];
  dialogs: { title: string; options: string[] }[];
  uiNotices: string[];
  opened: string;
  deadlines: { timeoutMs: number; deadlineAt: number }[];
}

function runFailingJudgeCommand(hasUI: boolean, explicitUrlFile = false, timeoutMs?: number): CommandOutcome {
  // Dynamic imports let this subprocess install its transport and cascade spies before loading their callers.
  const script = `
    import { mock } from "bun:test";
    import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
    import { tmpdir } from "node:os";
    import { join } from "node:path";
    const ai = await import("@oh-my-pi/pi-ai");
    let judgeCalls = 0;
    mock.module("@oh-my-pi/pi-ai", () => ({
      ...ai,
      createNativeJudge: (model) => new ai.NativeJudge({
        api: "typesafe", provider: "typesafe", model: model.id, apiKey: "fixture", baseUrl: "http://fixture.invalid",
        fetch: async () => {
          judgeCalls++;
          return new Response("injected judge outage", { status: 400 });
        },
      }),
    }));
    const { Settings, withActiveSettings } = await import("@oh-my-pi/pi-coding-agent/config/settings");
    const { cfgModelRoles } = await import("@oh-my-pi/pi-coding-agent/config/model-settings");
    const { cfgFindEnabled, cfgFindTimeoutMs } = await import("@oh-my-pi/pi-coding-agent/tools/settings");
    const timeoutMs = ${JSON.stringify(timeoutMs)};
    const deadlines = [];
    if (timeoutMs !== undefined) {
      const { runCascade } = await import("@oh-my-pi/pi-coding-agent/tools/jfind/cascade");
      const signalTimeout = new WeakMap();
      const createTimeout = AbortSignal.timeout;
      AbortSignal.timeout = (ms) => {
        const signal = createTimeout(ms);
        signalTimeout.set(signal, ms);
        return signal;
      };
      mock.module("@oh-my-pi/pi-coding-agent/tools/jfind/cascade", () => ({
        runCascade(options) {
          deadlines.push({ timeoutMs: signalTimeout.get(options.deadline), deadlineAt: options.deadlineAt });
          return runCascade(options);
        },
      }));
      Object.defineProperty(performance, "now", { value: () => 100 });
    }
    const { default: findConsole } = await import("./plugins/find-console/src/find-console.ts");
    const settings = Settings.isolated();
    cfgFindEnabled.override(settings, "on");
    if (timeoutMs !== undefined) cfgFindTimeoutMs.override(settings, timeoutMs);
    cfgModelRoles.override(settings, { judge: "typesafe/fixture-judge" });
    const models = [{ api: "typesafe", provider: "typesafe", id: "fixture-judge", name: "Judge", input: ["text"], reasoning: false,
      cost: { input: 0.1, output: 0.1, cacheRead: 0, cacheWrite: 0 }, contextWindow: 32768, maxTokens: 4096 }];
    const modelRegistry = { getAvailable: () => models, getApiKey: async () => "fixture", resolver: () => "fixture",
      resolveModelHeaders: async () => undefined };
    const cwd = await mkdtemp(join(tmpdir(), "find-console-literal-"));
    const explicitUrlFile = ${explicitUrlFile};
    const opened = join(cwd, "opened.txt");
    process.env.VISUAL = "printf '%s %s' > '" + opened + "'";
    const notices = [];
    const uiNotices = [];
    const dialogs = [];
    try {
      await mkdir(join(cwd, "src"));
      await writeFile(join(cwd, "src", "alpha.ts"), "const a = 1;\\nexport function implementation() {\\n  return 'implementation answer';\\n}\\n");
      await writeFile(join(cwd, "src", "beta.ts"), "// unrelated\\nexport const implementation = 2;\\n");
      if (explicitUrlFile) {
        const docs = join(cwd, "local", "docs");
        await mkdir(docs, { recursive: true });
        await writeFile(join(docs, "my file.ts"), "export const implementation = 3;\\n");
      }
      const sessionManager = {
        getSessionId: () => "fixture-session", getSessionDir: () => cwd, getSessionFile: () => undefined,
        getArtifactsDir: () => cwd, getLeafId: () => null, appendModelUsage: () => {},
      };
      const ui = {
        supportsEditor: false,
        setStatus() {},
        notify: (message) => uiNotices.push(message),
        input: async () => undefined,
        select: async (title, options, opts) => {
          const labels = options.map((option) => (typeof option === "string" ? option : option.label));
          dialogs.push({ title, options: labels });
          if (labels[0] === "Cancel search") {
            const { promise, resolve } = Promise.withResolvers();
            opts.signal.addEventListener("abort", () => resolve(undefined));
            return promise;
          }
          if (dialogs.filter((dialog) => dialog.options[0] !== "Cancel search").length === 1)
            return labels.find((label) => label.includes("src/beta.ts:2"));
          if (labels.includes("Open externally") && !uiNotices.some((notice) => notice.startsWith("Opened"))) return "Open externally";
          return undefined;
        },
      };
      const ctx = { cwd, sessionManager, modelRegistry, hasUI: ${hasUI}, mode: "rpc", ui, isIdle: () => true };
      let command;
      findConsole({
        setLabel() {}, on() {}, logger: { warn() {} },
        registerCommand: (_name, value) => { command = value; },
        sendMessage: (message) => notices.push(message.content),
        sendUserMessage() {},
      });
      const scope = explicitUrlFile ? '--path local://docs/my%20file.ts --glob "my *.ts"' : "--path src";
      await withActiveSettings(settings, () => command.handler("--no-cache --no-translate " + scope + " -k implementation implementation", ctx));
      if (timeoutMs !== undefined) {
        const { FindTool } = await import("@oh-my-pi/pi-coding-agent/tools/jfind/index");
        const tool = new FindTool({ cwd, settings, modelRegistry, sessionManager, ...sessionManager });
        await tool.execute("find-deadline-test", { query: "implementation", grep_keywords: ["implementation"], path: "src" });
      }
      const openedText = await readFile(opened, "utf8").catch(() => "");
      console.log(JSON.stringify({ judgeCalls, notices, dialogs, uiNotices, opened: openedText.replace(cwd, "<cwd>"), deadlines }));
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  `;
  const result = Bun.spawnSync([process.execPath, ...hostShimPreloads, "-e", script], {
    cwd: join(import.meta.dir, ".."),
    env: process.env,
    timeout: 20000,
  });
  expect({ exitCode: result.exitCode, stderr: new TextDecoder().decode(result.stderr) }).toMatchObject({ exitCode: 0 });
  return JSON.parse(new TextDecoder().decode(result.stdout));
}

function literalReport(): ConsoleReport {
  const stats = {
    listed: 20,
    judged: 0,
    requests: 3,
    failed: 3,
    expired: 0,
    unanswered: 0,
    filesRead: 2,
    filesVerified: 0,
    fileBytes: 400,
    inputTokens: 0,
    outputTokens: 0,
    cost: 0,
    apiMs: 0,
    windowsJudged: 0,
    windowsPruned: 0,
    mapCards: 0,
    failures: ["naming: injected outage"],
  };
  return {
    query: "where versions are bumped",
    keywords: ["versions"],
    threshold: 0.2,
    coverage: "unavailable",
    hits: [],
    lexicalFallback: [
      { rel: "plugins/example/src/index.ts", line: 12, snippet: "const versions = bump(manifest);" },
      { rel: "release-please-config.json", line: 3, snippet: '"versioning": "default"' },
    ],
    cache: { mode: "off", cached: 0, total: 0 },
    previewMode: "snippet",
    elapsedMs: 900,
    cwd: "/project",
    scopePath: ".",
    stats,
  };
}

const reader = {
  read: async (hit: { rel: string }) => ({
    lines: Array.from({ length: 30 }, (_, index) => `${hit.rel} line ${index + 1}`),
    truncated: false,
  }),
  invalidate() {},
} as unknown as PreviewReader;
const screen = { size: () => ({ columns: 120, rows: 36 }) };
const theme = loadThemeSync("dark");

/** A node as Tern receives it, flattened depth-first. */
interface Described {
  k: string;
  key?: string;
  p?: Record<string, unknown> & { marks?: unknown[] };
  c?: Described[];
}

function described(node: UiNode): Described[] {
  const flat = (entry: Described): Described[] => [entry, ...(entry.c ?? []).flatMap(flat)];
  return flat(describeTree(node, staticEnvironment(theme)) as Described);
}

/** The live node at `keys` below `root` (each step a child's key). */
function nodeAt(root: UiNode, ...keys: string[]): UiNode {
  const find = (node: UiNode, key: string): UiNode | undefined => {
    for (const child of node.children()) {
      if (child.key() === key) return child;
      const nested = find(child, key);
      if (nested) return nested;
    }
    return undefined;
  };
  return keys.reduce((node, key) => {
    const next = find(node, key);
    if (!next) throw new Error(`missing node ${key}`);
    return next;
  }, root);
}

beforeAll(() => {
  initTheme();
});

test("the slash command passes the same configured deadline to the cascade as the built-in tool", () => {
  const timeoutMs = 12_345;
  const { deadlines } = runFailingJudgeCommand(false, false, timeoutMs);
  expect(deadlines).toEqual([
    { timeoutMs, deadlineAt: 100 + timeoutMs },
    { timeoutMs, deadlineAt: 100 + timeoutMs },
  ]);
});

describe("literal keyword fallback when every judge request failed", () => {
  test("the headless command reports cwd-relative literal matches under the coverage warning", () => {
    const outcome = runFailingJudgeCommand(false);
    expect(outcome.judgeCalls).toBeGreaterThan(0);
    const notice = outcome.notices.join("\n");
    expect(notice).toContain("Find unavailable: nothing was judged");
    expect(notice).toContain("The literal matches shown are unranked and are not ranked evidence");
    expect(notice).toContain("Literal matches (unranked), not semantically judged:");
    expect(notice).toContain("src/alpha.ts:2 · export function implementation() {");
    expect(notice).toContain("src/beta.ts:2 · export const implementation = 2;");
    expect(notice).not.toContain("try grep");
  });

  test("a glob matches the decoded basename of an explicit URL file and reports its encoded URL", () => {
    const outcome = runFailingJudgeCommand(false, true);
    const notices = outcome.notices.join("\n");
    expect(notices).toContain("local://docs/my%20file.ts");
    expect(notices).toContain("export const implementation = 3;");
  });

  test("a dialog host lists the literal rows as selectable entries and opens the chosen line", () => {
    const outcome = runFailingJudgeCommand(true);
    const results = outcome.dialogs.find((dialog) => dialog.options.includes("Search within results"));
    expect(results?.title).toContain("The literal matches shown are unranked");
    expect(results?.options.filter((label) => label.endsWith("· unranked"))).toEqual(
      expect.arrayContaining([expect.stringContaining("src/alpha.ts:2-2"), expect.stringContaining("src/beta.ts:2-2")]),
    );
    expect(outcome.dialogs.some((dialog) => dialog.title === "src/beta.ts:2-2 · unranked literal match")).toBe(true);
    expect(outcome.opened).toBe("+2 <cwd>/src/beta.ts");
    expect(outcome.uiNotices).toContain("Opened src/beta.ts:2-2.");
  });

  test("the digest and a sent message keep literal rows apart from ranked evidence", () => {
    const report = literalReport();
    const digest = rankedDigest(report);
    expect(digest).toContain("Literal matches (unranked), not semantically judged:\n   plugins/example/src/index.ts:12 · const versions");
    expect(digest).not.toContain("No hits.");
    const controller = new FindResultsController(report, reader, true);
    const [first] = controller.entries;
    if (!first) throw new Error("missing literal entry");
    const message = hitMessage(report, [first]);
    expect(message).toContain("plugins/example/src/index.ts:12-12 (literal keyword match, unranked)");
    expect(message).not.toContain("score");
  });

  test("the terminal console renders a literal group without scores, and keys select and open its rows", async () => {
    const controller = new FindResultsController(literalReport(), reader, true);
    const actions: string[] = [];
    controller.onAction = (result) => actions.push(`${result.action} ${controller.selectedReference}`);
    const root = createRoot(() => new FindConsole(controller, screen).view());
    const term = createTestTerminal(() => ({ layer: root }), { columns: 120, rows: 36 });
    try {
      term.focus(root);
      await Promise.resolve();
      term.press("down");
      await Promise.resolve();
      term.render();
      const frame = term.screen().join("\n");
      expect(frame).toContain("Find · 0 hits · 2 literal matches");
      expect(frame).toContain("No ranked hits.");
      expect(frame).toContain("Literal matches (unranked)");
      expect(frame).toContain("❯ release-please-config.json:3");
      expect(frame).toContain("[unranked literal match]");
      expect(frame).toContain("literal 2/2");
      expect(frame).not.toMatch(/0\.00/);
      expect(frame).toContain("release-please-config.json line 3");
      term.press("o");
      term.press("enter");
      expect(actions).toEqual(["open release-please-config.json:3-3", "insert release-please-config.json:3-3"]);
    } finally {
      term.dispose();
    }
  });

  test("the Tern surface lists literal matches in their own list, and a click selects that row's source", async () => {
    const controller = new FindResultsController(literalReport(), reader, true);
    setNativeRenderingForTest(true);
    let sheet: UiNode;
    try {
      sheet = createRoot(() => new FindConsole(controller, screen).view());
    } finally {
      setNativeRenderingForTest(false);
    }
    await Promise.resolve();
    const literal = described(sheet).find((node) => node.k === "list" && node.key === "literal");
    const items = (literal?.c ?? []).filter((child) => child.k === "item");
    expect(items.map((node) => [node.p?.label, node.p?.detail, node.p?.tone])).toEqual([
      ["index.ts:12", "const versions = bump(manifest);", "muted"],
      ["release-please-config.json:3", '"versioning": "default"', "muted"],
    ]);
    expect(literal?.p?.selected).toBe("literal-0");
    const nodes = described(sheet);
    expect(nodes.some((node) => node.k === "list" && node.key === "hit")).toBe(false);
    expect(nodes.some((node) => node.k === "list" && node.key === "range")).toBe(false);
    expect(nodes.some((node) => node.k === "badge" && node.p?.text === "unranked literal match")).toBe(true);
    const send = (target: UiNode, event: UiEvent) => expect(bubbleEvent(pathTo([sheet], target), event)).toBe(true);
    send(nodeAt(sheet, "literal", "literal-1"), { type: "select", key: "literal", item: "literal-1" });
    await Promise.resolve();
    expect(controller.selectedReference).toBe("release-please-config.json:3-3");
    const marks = described(sheet)
      .filter((node) => node.k === "code")
      .flatMap((node) => node.p?.marks ?? []);
    expect(marks).toEqual([{ line: 3, tone: "accent" }]);
    const actions: string[] = [];
    controller.onAction = (result) => actions.push(result.action);
    send(nodeAt(sheet, "literal", "literal-1"), { type: "activate", key: "literal", item: "literal-1" });
    expect(actions).toEqual([]);
    send(nodeAt(sheet, "actions", "insert"), { type: "action", key: "actions/insert", act: "insert", mods: [] });
    send(nodeAt(sheet, "actions", "more"), { type: "action", key: "actions/more", act: "open", mods: [] });
    expect(bubbleKey(pathTo([sheet], nodeAt(sheet, "literal", "literal-1")), { id: "enter", kind: "press", raw: "" })).toBe(true);
    expect(actions).toEqual(["insert", "open", "insert"]);
  });
});

describe("zero ranked hits", () => {
  function zeroHits(filesVerified: number): ConsoleReport {
    const report = literalReport();
    report.coverage = "complete";
    report.lexicalFallback = [];
    report.stats.failures = [];
    Object.assign(report.stats, { listed: 20, judged: 20, failed: 0, filesVerified });
    return report;
  }
  const partial = "not exhaustive: passages were verified in 3 of 20 eligible files; the others may still match";

  async function views(report: ConsoleReport): Promise<{ frame: string; texts: string[] }> {
    const root = createRoot(() => new FindConsole(new FindResultsController(report, reader, true), screen).view());
    const term = createTestTerminal(() => ({ layer: root }), { columns: 160, rows: 36 });
    let frame: string;
    try {
      await Promise.resolve();
      term.render();
      frame = term.screen().join("\n");
    } finally {
      term.dispose();
    }
    setNativeRenderingForTest(true);
    let sheet: UiNode;
    try {
      sheet = createRoot(() => new FindConsole(new FindResultsController(report, reader, true), screen).view());
    } finally {
      setNativeRenderingForTest(false);
    }
    await Promise.resolve();
    const texts = described(sheet)
      .filter((node) => node.key === "no-hits")
      .map((node) => JSON.stringify(node.p));
    return { frame, texts };
  }

  test("files left unverified make the empty result a not-exhaustive notice with both counts", async () => {
    const report = zeroHits(3);
    const digest = rankedDigest(report);
    expect(digest).toContain(`No hits, ${partial}.`);
    expect(digest).not.toContain("No hits.");
    const { frame, texts } = await views(report);
    expect(frame.replace("No hit selected.", "").replace(/\s+/g, " ")).toContain(`No ranked hits, ${partial}.`);
    expect(texts.join("\n")).toContain(`No ranked hits, ${partial}.`);
  });

  test("every eligible file verified keeps the plain empty result", async () => {
    const report = zeroHits(20);
    const digest = rankedDigest(report);
    expect(digest).toContain("No hits.");
    expect(digest).not.toContain("not exhaustive");
    const { frame, texts } = await views(report);
    expect(frame).toContain("No ranked hits.");
    expect(frame).not.toContain("not exhaustive");
    expect(texts.join("\n")).toContain("No ranked hits.");
  });

  test("a wrapped notice above many literal matches keeps a short terminal console inside its rows", async () => {
    const report = zeroHits(3);
    report.lexicalFallback = Array.from({ length: 12 }, (_, index) => ({
      rel: `src/file${index}.ts`,
      line: index + 1,
      snippet: `const versions${index} = 1;`,
    }));
    const short = { size: () => ({ columns: 100, rows: 18 }) };
    const root = createRoot(() => new FindConsole(new FindResultsController(report, reader, true), short).view());
    const term = createTestTerminal(() => ({ layer: root }), { columns: 100, rows: 18 });
    let full: string[];
    try {
      await Promise.resolve();
      term.render();
      full = term.screen();
    } finally {
      term.dispose();
    }
    expect(full).toHaveLength(18);
    expect(full[17]).toContain("[ Close ⎋ ]");
    expect(full.slice(0, 6).join("\n").replace(/\s+/g, " ")).toContain("not exhaustive");
    setNativeRenderingForTest(true);
    let sheet: UiNode;
    try {
      sheet = createRoot(() => new FindConsole(new FindResultsController(report, reader, true), short).view());
    } finally {
      setNativeRenderingForTest(false);
    }
    await Promise.resolve();
    const literal = described(sheet).find((node) => node.k === "list" && node.key === "literal");
    expect((literal?.c ?? []).filter((child) => child.k === "item")).toHaveLength(12);
  });
});
