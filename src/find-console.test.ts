import { beforeAll, describe, expect, test, vi } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { initTheme } from "@oh-my-pi/pi-coding-agent";
import type { FindHit } from "@oh-my-pi/pi-coding-agent/tools/details/find";
import { createRoot, type KeyEvent, setNativeRenderingForTest, signal, type UiNode } from "@oh-my-pi/pi-tui";
import { staticEnvironment } from "@oh-my-pi/pi-tui/term/paint";
import { renderBlock } from "@oh-my-pi/pi-tui/term/render";
import { describeTree } from "@oh-my-pi/pi-tui/testing/corpus";
import { stripEscapes } from "@oh-my-pi/pi-tui/text/ansi";
import { visibleWidth } from "@oh-my-pi/pi-tui/text/width";
import { loadThemeSync } from "@oh-my-pi/pi-tui/theme/loader";

import { parseFindArgs } from "../plugins/find-console/src/args.ts";
import { FindConsole } from "../plugins/find-console/src/console.ts";
import { type ConsoleResult, FindProgressController, FindResultsController } from "../plugins/find-console/src/controller.ts";
import { fileMatcher, filterHits } from "../plugins/find-console/src/filters.ts";
import { HISTORY_LIMIT, type HistoryEntry, HistoryStore, historyCommand } from "../plugins/find-console/src/history.ts";
import type { PreviewReader } from "../plugins/find-console/src/preview.ts";
import { FindProgress } from "../plugins/find-console/src/progress-view.ts";
import { decideHitScope } from "../plugins/find-console/src/refinement.ts";
import type { ConsoleHit, ConsoleReport } from "../plugins/find-console/src/report.ts";
import {
  cacheLabel,
  coverageWarning,
  disabledReason,
  formatCost,
  hitMessage,
  previewWindow,
  rankedDigest,
  reference,
  runStats,
  selectedRange,
} from "../plugins/find-console/src/results.ts";
import { parseUiMenu } from "../plugins/find-console/src/settings.ts";
import { needsTranslation } from "../plugins/find-console/src/translation.ts";
import { mountResultsConsole } from "../plugins/find-console/src/ui.ts";
import { hostShimPreloads } from "./test-host-shims.ts";

const hit: FindHit = {
  rel: "plugins/example/src/index.ts",
  contentScore: 0.92,
  linesSeen: 120,
  truncated: false,
  ranges: [
    { start: 4, end: 7, p: 0.65, snippet: "early context" },
    { start: 80, end: 88, p: 0.92, snippet: "the implementation" },
    { start: 40, end: 40, p: 0.92, snippet: "same score, earlier line" },
  ],
};

function report(extra: Partial<ConsoleReport> = {}): ConsoleReport {
  const stats = {
    listed: 200,
    judged: 128,
    requests: 12,
    failed: 0,
    expired: 0,
    unanswered: 1,
    filesRead: 20,
    filesVerified: 20,
    fileBytes: 1000,
    inputTokens: 2000,
    outputTokens: 100,
    cost: 0.0123,
    apiMs: 4000,
    windowsJudged: 30,
    windowsPruned: 5,
    mapCards: 30,
    failures: [],
  };
  return {
    query: "where versions are bumped",
    keywords: ["versions"],
    threshold: 0.2,
    coverage: "complete",
    hits: [{ ...hit, scope: "ranges", refined: hit.ranges } satisfies ConsoleHit],
    lexicalFallback: [],
    cache: { mode: "on", cached: 0, total: 0 },
    previewMode: "snippet",
    elapsedMs: 2000,
    cwd: "/project",
    scopePath: "plugins/",
    stats,
    ...extra,
  };
}

function billedRefinement(fallback: boolean): { cost: number; judgmentCost: number; translationCost: number } {
  // Isolate the factory override; dynamic imports load the host only after its transport replacement.
  const script = `
    import { mock } from "bun:test";
    const ai = await import("@oh-my-pi/pi-ai");
    const { Settings } = await import("@oh-my-pi/pi-coding-agent/config/settings");
    const { cfgModelRoles } = await import("@oh-my-pi/pi-coding-agent/config/model-settings");
    const { cfgRetryFallbackChains } = await import("@oh-my-pi/pi-coding-agent/session/settings");
    const settings = Settings.isolated();
    const fallback = ${fallback};
    cfgModelRoles.override(settings, { judge: "typesafe/fixture-paid" });
    cfgRetryFallbackChains.override(settings, { judge: fallback ? ["typesafe/fixture-success"] : [] });
    mock.module("@oh-my-pi/pi-ai", () => ({
      ...ai,
      createNativeJudge: (model) => new ai.NativeJudge({
        api: "typesafe", provider: "typesafe", model: model.id, apiKey: "fixture", baseUrl: "http://fixture.invalid", maxQuestions: 1,
        fetch: async (_url, init) => {
          const payload = JSON.parse(init.body);
          // A later chunk starts only after earlier chunks completed; no clock delay is needed.
          if (model.id === "fixture-paid" && Object.keys(payload.questions)[0] === "s4")
            return new Response("injected failed chunk", { status: 400 });
          return Response.json({
            model: model.id,
            answers: Object.fromEntries(Object.keys(payload.questions).map((id) => [id, { type: "noul", noul: 0.95 }])),
            usage: { input_tokens: 17, output_tokens: 3 },
          });
        },
      }),
    }));
    const { resolveJudge } = await import("@oh-my-pi/pi-coding-agent/judgment");
    const { emptyCascade } = await import("./plugins/find-console/src/filters.ts");
    const { refineHits } = await import("./plugins/find-console/src/refinement.ts");
    const { formatCost, reportStats } = await import("./plugins/find-console/src/results.ts");
    const { trackJudgmentUsage } = await import("./plugins/find-console/src/usage.ts");
    const models = ["fixture-paid", "fixture-success"].map((id) => ({
      api: "typesafe", provider: "typesafe", id, name: id, input: ["text"], reasoning: false,
      cost: { input: 0.1, output: 0.1, cacheRead: 0, cacheWrite: 0 }, contextWindow: 32768, maxTokens: 4096,
    }));
    const registry = { getAvailable: () => models, getApiKey: async () => "fixture", resolver: () => "fixture", resolveModelHeaders: async () => undefined };
    const ledger = [];
    const usage = trackJudgmentUsage((event) => ledger.push(event));
    const chain = resolveJudge({ settings, registry, purpose: "find", onUsage: usage.onUsage, telemetry: { enabled: false } });
    const judge = {
      judge: (request, options) => chain.withCandidate((candidate, kind) => {
        if (kind !== "native") throw new Error("Expected a native judge");
        return candidate.judge(request, options);
      }, options),
    };
    const raw = emptyCascade();
    if (fallback) {
      const initial = await judge.judge({ state: "cascade", questions: { cascade: { type: "noul", instructions: "Does this match?", criteria: { false: "No", true: "Yes" } } } });
      raw.stats.cost += initial.usage.cost.total;
      raw.stats.requests++;
    }
    const hits = await refineHits({
      hits: [{ rel: "fixture.ts", contentScore: 0.9, linesSeen: 60, truncated: false, ranges: [{ start: 1, end: 60, p: 0.9, snippet: "original" }] }],
      query: "implementation", threshold: 0.2,
      reader: { read: async () => ({ lines: Array.from({ length: 60 }, () => "implementation answer"), truncated: false }) },
      judge, stats: raw.stats, signal: new AbortController().signal, onProgress: () => {},
    });
    const translationCost = fallback ? 0.00003 : 0;
    usage.setReportCost(raw.stats, translationCost);
    console.log(JSON.stringify({
      cost: raw.stats.cost,
      judgmentCost: ledger.reduce((sum, event) => sum + event.usage.cost.total, 0),
      display: formatCost(raw.stats.cost),
      summary: reportStats({ ...raw, hits, query: "implementation", cwd: process.cwd(), elapsedMs: 1 }),
      failed: raw.stats.failed,
      scope: hits[0]?.scope,
      refineFailed: hits[0]?.refineFailed,
      translationCost,
      ledger: ledger.map((event) => ({ stopReason: event.stopReason, cost: event.usage.cost.total })),
    }));
  `;
  const result = Bun.spawnSync([process.execPath, ...hostShimPreloads, "-e", script], {
    cwd: join(import.meta.dir, ".."),
    env: process.env,
    timeout: 5000,
  });
  expect(result.exitCode).toBe(0);
  return JSON.parse(new TextDecoder().decode(result.stdout));
}

beforeAll(() => {
  initTheme();
});

const theme = loadThemeSync("dark");

/** A node as Tern receives it, flattened depth-first. */
interface Described {
  k: string;
  key?: string;
  p?: Record<string, unknown> & { min?: { h?: string }; start?: number; text?: string; marks?: { line: number; tone: string }[] };
  reveal?: unknown;
  c?: Described[];
}

function described(node: UiNode): Described[] {
  const flat = (entry: Described): Described[] => [entry, ...(entry.c ?? []).flatMap(flat)];
  return flat(describeTree(node, staticEnvironment(theme)) as Described);
}

function frame(node: UiNode, width: number): string[] {
  return renderBlock(node, width, { theme }).rows.map((row) => stripEscapes(row).trimEnd());
}

function press(id: string): KeyEvent {
  return { id, kind: "press", raw: "" };
}

function screen(columns: number, rows: number) {
  return { size: () => ({ columns, rows }) };
}

/** Builds a view the way the host mounts it: under a reactive root, natively when `native`. */
function mount(build: () => UiNode, native = false): UiNode {
  setNativeRenderingForTest(native);
  try {
    return createRoot(build);
  } finally {
    setNativeRenderingForTest(false);
  }
}

test.each([60, 80, 120])("terminal results show every action and its shortcut at %i columns", (columns) => {
  const reader = { read: async () => undefined } as unknown as PreviewReader;
  const root = mount(() => new FindConsole(new FindResultsController(report(), reader, true), screen(columns, 36)).view());
  const rows = frame(root, columns);
  expect(rows).toHaveLength(36);
  const actions = rows.slice(columns === 60 ? -3 : -2).join("\n");
  for (const label of [
    "[ Insert reference ⏎ ]",
    "[ Send to agent S ]",
    "[ Mark ␣ ]",
    "[ Open in editor O ]",
    "[ Search within results R ]",
    "[ Recent searches H ]",
    "[ Close ⎋ ]",
  ]) {
    expect(actions).toContain(label);
  }
});

describe("loading presentation", () => {
  test("source loading reserves the native scroller extent and terminal frame height of loaded content", async () => {
    const reader = {
      read: async () => ({ lines: Array.from({ length: 120 }, (_, index) => `line ${index + 1} ${"x".repeat(200)}`), truncated: false }),
    } as unknown as PreviewReader;
    const sheet = mount(() => new FindConsole(new FindResultsController(report(), reader, true), screen(120, 36)).view(), true);
    expect(sheet.kind).toBe("overlay");
    expect(sheet.props()).toMatchObject({ role: "omp.overlay.find-console.results", size: "lg", head: "Find: where versions are bumped" });
    const scroller = () => described(sheet).find((node) => node.k === "list" && node.p?.role === "find-console.source");
    const loading = scroller();
    const full = mount(() => new FindConsole(new FindResultsController(report(), reader, true), screen(120, 36)).view());
    const half = mount(() => new FindConsole(new FindResultsController(report(), reader, true), screen(80, 36), true).view());
    expect(frame(full, 120)).toHaveLength(36);
    expect(frame(half, 80)).toHaveLength(18);
    expect(frame(full, 120).join("\n")).toContain("Loading preview…");
    await Promise.resolve();
    const loaded = scroller();
    if (!loading || !loaded) throw new Error("source scroller missing");
    expect(loading.p?.max).toEqual(loaded.p?.max);
    expect(loaded.p?.min).toBeUndefined();
    const blocks = (loaded.c ?? []).filter((child) => child.k === "code");
    expect(blocks.map((block) => [block.p?.start, block.p?.text?.split("\n").length])).toEqual([
      [35, 2],
      [37, 4],
      [41, 5],
    ]);
    expect(blocks.map((block) => block.reveal)).toEqual([undefined, "start", undefined]);
    expect(blocks.map((block) => block.p?.lang)).toEqual(["typescript", "typescript", "typescript"]);
    const sourceLines = blocks.flatMap((block) => block.p?.text?.split("\n") ?? []);
    expect(sourceLines.some((line) => visibleWidth(line) > 64)).toBe(true);
    expect(sourceLines.some((line) => line.endsWith("…"))).toBe(false);
    expect(frame(full, 120)).toHaveLength(36);
    expect(frame(half, 80)).toHaveLength(18);
    expect(frame(full, 120).join("\n")).toContain("*40 line 40");
  });

  test("full-file previews hold the whole file, highlight only refined ranges, and leave whole-file hits unmarked", async () => {
    const reader = {
      read: async () => ({ lines: Array.from({ length: 120 }, (_, index) => `line ${index + 1}`), truncated: false }),
    } as unknown as PreviewReader;
    const blocksOf = (node: UiNode) => described(node).filter((entry) => entry.k === "code" && entry.key !== undefined);
    const ranged = mount(
      () => new FindConsole(new FindResultsController(report({ previewMode: "full-file" }), reader, true), screen(120, 36)).view(),
      true,
    );
    await Promise.resolve();
    const blocks = blocksOf(ranged);
    expect(blocks.reduce((sum, block) => sum + (block.p?.text?.split("\n").length ?? 0), 0)).toBe(120);
    expect(blocks.flatMap((block) => block.p?.marks ?? []).map((mark) => mark.line)).toEqual([
      4, 5, 6, 7, 40, 80, 81, 82, 83, 84, 85, 86, 87, 88,
    ]);
    expect(blocks.find((block) => block.reveal)?.p?.marks?.[0]).toEqual({ line: 40, tone: "accent" });
    const wholeReport = () => report({ previewMode: "full-file", hits: [{ ...hit, scope: "whole-file", refined: [] }] });
    const whole = mount(() => new FindConsole(new FindResultsController(wholeReport(), reader, true), screen(120, 36)).view(), true);
    const terminal = mount(() => new FindConsole(new FindResultsController(wholeReport(), reader, true), screen(120, 36)).view());
    await Promise.resolve();
    const wholeBlocks = blocksOf(whole);
    expect(wholeBlocks).toHaveLength(1);
    expect(wholeBlocks[0]?.p?.marks).toBeUndefined();
    expect(wholeBlocks[0]?.reveal).toBeUndefined();
    const painted = frame(terminal, 120).join("\n");
    expect(painted).toContain("[whole file]");
    expect(painted).toContain("Whole file · index.ts answers");
    expect(painted).not.toMatch(/\*\s*\d+ line/);
  });

  test("a narrow terminal stacks the hits over the source, and page keys scroll the source", async () => {
    const reader = {
      read: async () => ({ lines: Array.from({ length: 120 }, (_, index) => `line ${index + 1}`), truncated: false }),
    } as unknown as PreviewReader;
    const view = new FindConsole(new FindResultsController(report({ previewMode: "full-file" }), reader, true), screen(80, 30));
    const root = mount(() => view.view());
    await Promise.resolve();
    const before = frame(root, 80);
    expect(before).toHaveLength(30);
    const hits = before.findIndex((line) => line.startsWith("Hits"));
    const source = before.findIndex((line) => line.includes("index.ts:40"));
    expect(hits).toBeGreaterThan(0);
    expect(source).toBeGreaterThan(hits);
    const firstLine = (rows: string[]) => rows.find((line) => /^[ *]\s*\d+ line \d+$/.test(line));
    expect(firstLine(before)).toMatch(/ 3\d line 3\d$/);
    expect(view.key(press("pageDown"))).toBe(true);
    expect(firstLine(frame(root, 80))).toMatch(/ 4\d line 4\d$/);
    expect(frame(root, 80).at(-2)).toContain("[ Insert reference ⏎ ]");
    expect(frame(root, 80).at(-1)).toContain("[ Close ⎋ ]");
  });

  test("fast searches stay static, a still-pending search animates after a second, and Esc cancels", () => {
    vi.useFakeTimers();
    const cancelled: string[] = [];
    const controller = new FindProgressController("where versions are bumped", () => cancelled.push("abort"));
    const view = new FindProgress(controller);
    const native = new FindProgress(new FindProgressController("q", () => {}));
    expect(mount(() => native.view(), true).props()).toMatchObject({ role: "omp.overlay.find-console.search", size: "md" });
    native.dispose();
    try {
      const root = mount(() => view.view());
      const spinning = () => described(root).some((node) => node.k === "spinner");
      expect(spinning()).toBe(false);
      vi.advanceTimersByTime(160);
      expect(spinning()).toBe(false);
      vi.advanceTimersByTime(1000);
      expect(spinning()).toBe(true);
      controller.update("filename ranking 12/40");
      const painted = frame(root, 80).join("\n");
      expect(painted).toContain("Rank file names  12/40");
      expect(painted).toContain("30% 12/40 names");
      expect(painted).toContain("[ Cancel search ⎋ ]");
      expect(view.key(press("escape"))).toBe(true);
      expect(cancelled).toEqual(["abort"]);
      expect(frame(root, 80).join("\n")).toContain("Waiting for in-flight judge requests to stop.");
    } finally {
      view.dispose();
      vi.useRealTimers();
    }
  });
});

describe("console layout and lifetime", () => {
  const reader = {
    read: async () => ({ lines: Array.from({ length: 120 }, (_, index) => `line ${index + 1}`), truncated: false }),
  } as unknown as PreviewReader;

  test("without room for the preview a narrow terminal still shows which range Left and Right chose", async () => {
    const lists = new FindResultsController(report(), reader, true);
    const roomy = new FindConsole(lists, screen(80, 14));
    const roomyRoot = mount(() => roomy.view());
    await Promise.resolve();
    expect(frame(roomyRoot, 80)).toHaveLength(14);
    expect(frame(roomyRoot, 80).join("\n")).toContain("❯ :40");
    roomy.key(press("right"));
    expect(frame(roomyRoot, 80).join("\n")).toContain("❯ :80-88");
    expect(lists.selectedReference).toBe("plugins/example/src/index.ts:80-88");

    const labels = new FindResultsController(report({ coverage: "partial" }), reader, true);
    const cramped = new FindConsole(labels, screen(80, 12));
    const crampedRoot = mount(() => cramped.view());
    await Promise.resolve();
    expect(frame(crampedRoot, 80)).toHaveLength(12);
    expect(frame(crampedRoot, 80).join("\n")).toContain("❯ index.ts:40");
    cramped.key(press("right"));
    expect(frame(crampedRoot, 80).join("\n")).toContain("❯ index.ts:80-88");
    expect(labels.selectedReference).toBe("plugins/example/src/index.ts:80-88");
  });

  test("native Backspace preserves the range, reopening Source reveals it again, and Escape closes", async () => {
    setNativeRenderingForTest(true);
    try {
      const choices: ConsoleResult[] = [];
      const controller = new FindResultsController(report({ previewMode: "full-file" }), reader, true);
      controller.onAction = (choice) => choices.push(choice);
      const console = new FindConsole(controller, screen(120, 30));
      const root = createRoot(() => console.view());
      await Promise.resolve();
      console.pick("range-1", true, true);
      const source = described(root);
      expect(source.find((node) => node.key?.endsWith("mobile-pages"))?.p?.active).toBe("source");
      const revealed = source.find((node) => node.k === "code" && node.reveal);
      expect(revealed?.p?.marks).toContainEqual({ line: 80, tone: "accent" });
      expect(console.key(press("backspace"))).toBe(true);
      expect(described(root).find((node) => node.key?.endsWith("mobile-pages"))?.p?.active).toBe("results");
      expect(controller.selectedReference).toBe("plugins/example/src/index.ts:80-88");
      expect(console.key(press("backspace"))).toBe(false);
      expect(choices).toEqual([]);
      console.pick("source", true, true);
      const restored = described(root).find((node) => node.k === "code" && node.reveal);
      expect(restored?.p?.marks).toContainEqual({ line: 80, tone: "accent" });
      expect(restored?.reveal).not.toEqual(revealed?.reveal);
      expect(console.key(press("escape"))).toBe(true);
      expect(choices).toMatchObject([{ action: "close", state: { range: 1 } }]);
    } finally {
      setNativeRenderingForTest(false);
    }
  });

  test("a closed console stops following the terminal size", async () => {
    const rows = signal(36);
    const controller = new FindResultsController(report(), reader, true);
    const built = Promise.withResolvers<UiNode>();
    const closed = Promise.withResolvers<ConsoleResult | undefined>();
    const ui = {
      custom: async (factory: (...args: unknown[]) => UiNode) => {
        built.resolve(factory({ size: () => ({ columns: 120, rows: rows() }) }, theme, undefined, closed.resolve));
        return closed.promise;
      },
    };
    const mounted = mountResultsConsole({ cwd: tmpdir(), ui } as never, controller);
    const view = await built.promise;
    expect(frame(view, 120)).toHaveLength(36);
    rows.set(30);
    expect(frame(view, 120)).toHaveLength(30);
    closed.resolve({ action: "close", state: controller.state });
    expect(await mounted).toMatchObject({ choice: { action: "close" } });
    rows.set(20);
    expect(frame(view, 120)).toHaveLength(30);
  });
});

describe("find arguments", () => {
  test("unquoted queries remain natural language while explicit scopes and repeated keywords stay separate", () => {
    expect(parseFindArgs('where release versions are bumped --path "plugins/with spaces" -k release-please -k "package version"')).toEqual({
      query: "where release versions are bumped",
      path: "plugins/with spaces",
      keywords: ["release-please", "package version"],
      help: false,
      cancel: false,
      noCache: false,
      noTranslate: false,
      history: false,
      globs: [],
      extensions: [],
      minScore: 0.2,
    });
  });

  test("quotes, escaped whitespace, internal URLs and literal dash-leading queries survive parsing", () => {
    expect(parseFindArgs('--path omp://extensions.md -k "sendUserMessage" -- -how "commands work"').query).toBe("-how commands work");
    expect(parseFindArgs('--path omp://extensions.md "judge role"').path).toBe("omp://extensions.md");
    expect(parseFindArgs("-p path\\ with\\ spaces 'how \\\\ paths work'").path).toBe("path with spaces");
    expect(parseFindArgs('-p "C:\\source\\project" windows paths').path).toBe("C:\\source\\project");
  });

  test("an empty invocation can prompt, and cancellation cannot silently discard a query", () => {
    expect(parseFindArgs(" ").query).toBe("");
    expect(parseFindArgs("--cancel").cancel).toBe(true);
    expect(() => parseFindArgs("--cancel where versions change")).toThrow("on its own");
    expect(() => parseFindArgs("--cancel --path src")).toThrow("on its own");
  });

  test("missing values and ambiguous scopes refuse instead of searching the wrong project area", () => {
    for (const input of [
      "-k",
      "--path",
      "-k --path src query",
      '--path "" query',
      "--path src -p lib query",
      '"unfinished',
      "--unknown query",
    ]) {
      expect(() => parseFindArgs(input)).toThrow();
    }
  });

  test("repeatable file filters and numeric result limits parse without consuming the query", () => {
    const args = parseFindArgs(
      'version bump --glob "plugins/**/*.ts" --glob "*.json" --ext .TS --ext json --min-score 0.6 --limit 3 --no-cache --no-translate',
    );
    expect(args).toMatchObject({
      query: "version bump",
      globs: ["plugins/**/*.ts", "*.json"],
      extensions: ["ts", "json"],
      minScore: 0.6,
      limit: 3,
      noCache: true,
      noTranslate: true,
    });
    for (const input of [
      "--glob",
      "--ext",
      "--ext '*' query",
      "--min-score 0.1 query",
      "--min-score 1.1 query",
      "--min-score NaN query",
      "--limit 0 query",
      "--limit 1.5 query",
    ])
      expect(() => parseFindArgs(input)).toThrow();
  });
});

describe("result filters", () => {
  test("file filters intersect extension and glob alternatives before judging", () => {
    const matches = fileMatcher({ globs: ["plugins/**/*.ts", "*.json"], extensions: ["ts"] });
    expect(matches("plugins/example/src/index.ts")).toBe(true);
    expect(matches("src/index.ts")).toBe(false);
    expect(matches("package.json")).toBe(false);
  });

  test("min-score removes weak hits and ranges before the hit limit", () => {
    const hits: ConsoleHit[] = [
      { ...hit, contentScore: 0.4, scope: "ranges", refined: hit.ranges },
      { ...hit, rel: "precise.ts", scope: "ranges", refined: hit.ranges },
      { ...hit, rel: "whole.ts", scope: "whole-file", refined: [] },
    ];
    const result = filterHits(hits, { minScore: 0.8, limit: 1 });
    expect(result.map((hit) => hit.rel)).toEqual(["precise.ts"]);
    expect(result[0]?.refined.map((range) => range.p)).toEqual([0.92, 0.92]);
    expect(filterHits(hits, { minScore: 0.8 }).map((hit) => hit.rel)).toEqual(["precise.ts", "whole.ts"]);
  });
});

describe("project search history", () => {
  test("recent searches dedupe, retain the newest flags, stay bounded and survive a new store instance", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "find-history-"));
    try {
      const store = new HistoryStore(cwd);
      const entries: HistoryEntry[] = Array.from({ length: HISTORY_LIMIT + 5 }, (_, index) => ({
        args: parseFindArgs(`query ${index}`),
        searchedAt: index,
      }));
      await mkdir(dirname(store.file), { recursive: true });
      await writeFile(store.file, JSON.stringify({ version: 1, entries }));
      const updated = await store.remember({ args: parseFindArgs("--no-cache --ext ts --limit 2 query 54"), searchedAt: 100 });
      expect(updated).toHaveLength(HISTORY_LIMIT);
      expect(updated[0]?.args).toMatchObject({ query: "query 54", noCache: true, extensions: ["ts"], limit: 2 });
      expect(updated.filter((entry) => entry.args.query === "query 54")).toHaveLength(1);
      expect(await new HistoryStore(cwd).load()).toEqual(updated);
      const first = updated[0];
      if (!first) throw new Error("missing saved query");
      expect(parseFindArgs(historyCommand(first))).toEqual(first.args);
      expect(parseFindArgs("--history").history).toBe(true);
      expect(() => parseFindArgs("--history query")).toThrow("on its own");
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  test("an unknown history version is reported as empty and never overwritten", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "find-history-unknown-"));
    try {
      const store = new HistoryStore(cwd);
      await mkdir(dirname(store.file), { recursive: true });
      const source = JSON.stringify({ version: 99, entries: [{ future: "preserve this data" }] });
      await writeFile(store.file, source);
      expect(await store.load()).toEqual([]);
      expect(store.warning).toContain("Unsupported find history version");
      await expect(store.remember({ args: parseFindArgs("query"), searchedAt: 42 })).rejects.toThrow("preserving the file");
      expect(await readFile(store.file, "utf8")).toBe(source);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });
});

describe("cost and cache accounting labels", () => {
  test("non-zero costs never round to zero", () => {
    expect([0, 0.00004, 0.0005, 0.0123].map(formatCost)).toEqual(["$0", "<$0.0001", "$0.0005", "$0.0123"]);
    expect(parseFindArgs("--no-cache query").noCache).toBe(true);
  });

  test("a billed split judgment that later fails still displays its non-zero search cost", () => {
    const outcome = billedRefinement(false);
    expect(outcome.cost).toBeGreaterThan(0);
    expect(outcome.cost).toBeCloseTo(outcome.judgmentCost, 12);
    expect(outcome).toMatchObject({
      display: "<$0.0001",
      summary: expect.stringContaining("<$0.0001"),
      failed: 1,
      scope: "ranges",
      refineFailed: expect.stringContaining("using verified windows"),
      ledger: [{ stopReason: "error", cost: expect.any(Number) }],
    });
  });

  test("failed and successful candidates plus translation are charged once, without re-adding successful cascade cost", () => {
    const outcome = billedRefinement(true);
    expect(outcome.cost).toBeCloseTo(outcome.judgmentCost + outcome.translationCost, 12);
    expect(outcome.cost).toBeGreaterThan(outcome.translationCost);
    expect(outcome).toMatchObject({
      display: "<$0.0001",
      translationCost: 0.00003,
      failed: 0,
      scope: "whole-file",
      ledger: [
        { stopReason: "stop", cost: expect.closeTo(0.000002, 12) },
        { stopReason: "error", cost: expect.any(Number) },
        { stopReason: "stop", cost: expect.closeTo(0.000012, 12) },
      ],
    });
  });

  test("cache state uses measured question counts, not cost", () => {
    expect(cacheLabel({ mode: "on", cached: 8, total: 8 })).toBe("all cached · answers 8/8");
    expect(cacheLabel({ mode: "on", cached: 2, total: 8 })).toBe("partly cached · answers 2/8");
    expect(cacheLabel({ mode: "on", cached: 0, total: 8 })).toBe("fresh");
    expect(cacheLabel({ mode: "off", cached: 0, total: 8 })).toBe("cache off");
    expect(cacheLabel({ mode: "unavailable", cached: 0, total: 8 })).toBe("cache unavailable");
  });
});

describe("query language detection", () => {
  test("non-Latin letters trigger translation without treating accents or code punctuation as foreign script", () => {
    for (const query of ["版本号在哪里被提升", "где версия", "バージョン更新", "أين الإصدار", "find 中文 identifiers"])
      expect(needsTranslation(query)).toBe(true);
    for (const query of ["where versions change", "café parser déjà vu", "release-please v1.2 #42", "123 --path src", ""])
      expect(needsTranslation(query)).toBe(false);
    expect(parseFindArgs("--no-translate 版本号").noTranslate).toBe(true);
  });
});

describe("find enablement", () => {
  test("off always refuses, auto needs a native primary, and on follows the host gate", () => {
    expect(disabledReason("off", true)).toContain("find.enabled is off");
    expect(disabledReason("off", false)).toContain("find.enabled is off");
    expect(disabledReason("auto", false)).toContain("judge role");
    expect(disabledReason("auto", false)).toContain("no chat model");
    expect(disabledReason("auto", true)).toBeUndefined();
    expect(disabledReason("on", false)).toBeUndefined();
    expect(disabledReason("on", true)).toBeUndefined();
  });
});

describe("terminal layout setting", () => {
  test("explicit fullscreen and half-screen choices survive parsing while unsupported layouts are rejected", () => {
    expect(parseUiMenu("fullscreen")).toBe("fullscreen");
    expect(parseUiMenu("half-screen")).toBe("half-screen");
    for (const value of ["inline", "half", "", null, true, 50, { mode: "half-screen" }]) {
      expect(() => parseUiMenu(value)).toThrow("invalid uiMenu");
    }
  });
});

describe("judged references and previews", () => {
  test("only an explicit high-confidence full-file judgment removes line highlights and references", () => {
    expect(decideHitScope(0.95, true)).toBe("whole-file");
    expect(decideHitScope(0.79, true)).toBe("ranges");
    expect(decideHitScope(0.99, false)).toBe("ranges");
    expect(decideHitScope(undefined, true)).toBe("ranges");
    const whole: ConsoleHit = { ...hit, scope: "whole-file", refined: [] };
    expect(reference(whole)).toBe(hit.rel);
    expect(selectedRange(whole, 0)).toBeUndefined();
    const refined: ConsoleHit = { ...hit, scope: "ranges", refined: [{ start: 82, end: 85, p: 0.99, snippet: "precise" }] };
    expect(reference(refined)).toBe(`${hit.rel}:82-85`);
  });

  test("the strongest range wins and ties use the earlier line without changing cascade data", () => {
    expect(reference(hit)).toBe("plugins/example/src/index.ts:40-40");
    expect(reference(hit, 1)).toBe("plugins/example/src/index.ts:80-88");
    expect(selectedRange(hit, -1)?.start).toBe(4);
    expect(selectedRange(hit, 3)?.start).toBe(40);
    expect(hit.ranges[0]?.start).toBe(4);
  });

  test("references preserve internal URLs, spaces and a hit with no range", () => {
    expect(reference({ ...hit, rel: "omp://extensions.md" }, 1)).toBe("omp://extensions.md:80-88");
    expect(reference({ ...hit, rel: "a directory/file.ts" })).toBe("a directory/file.ts:40-40");
    expect(reference({ ...hit, rel: "skill://example/SKILL.md", ranges: [] })).toBe("skill://example/SKILL.md");
  });

  test("preview context keeps original line coordinates at either end of a short file", () => {
    const lines = Array.from({ length: 12 }, (_, index) => `line ${index + 1}`);
    expect(previewWindow(lines, { start: 2, end: 3, p: 1, snippet: "" })).toEqual({ start: 1, lines: lines.slice(0, 8) });
    expect(previewWindow(lines, { start: 10, end: 12, p: 1, snippet: "" })).toEqual({ start: 5, lines: lines.slice(4) });
  });

  test("sending a selected non-default range retains that reference and partial coverage", () => {
    const result = report({ coverage: "partial" });
    const message = hitMessage(result, [hit], { hit, range: 1 });
    expect(message).toContain("\nplugins/example/src/index.ts:80-88 (score 0.92)");
    expect(message).toContain("Partial coverage");
  });
});

describe("headless ranked digest", () => {
  test("the digest includes ranked references, partial-file coverage, accounting and failed requests", () => {
    const result = report({ coverage: "partial", hits: [{ ...hit, scope: "ranges", refined: hit.ranges, truncated: true }] });
    result.stats.failed = 2;
    result.stats.failures = ["verification: unavailable"];
    const text = rankedDigest(result);
    expect(text).toContain("1. ━━━━━━ 0.92 plugins/example/src/index.ts");
    expect(text).toContain("plugins/example/src/index.ts:40-40");
    expect(text).toContain("partial file");
    expect(text).toContain("2 of 12 judge requests failed");
    expect(text).toContain("unjudged files may still match");
    expect(text).toContain("$0.0123");
    expect(text).toContain("1 unanswered");
    expect(text).toContain("verification: unavailable");
  });

  test("an incomplete lexical scan appears in coverage even when every judge request succeeded", () => {
    const result = report({ coverage: "partial" });
    result.stats.failures = ["lexical scan: scan budget expired; using partial keyword counts"];
    for (const message of [coverageWarning(result), hitMessage(result, result.hits)]) {
      expect(message).toContain("lexical scan was incomplete");
      expect(message).toContain("unjudged files may still match");
    }
  });

  test("a deadline that cuts verification short is visible when using the literal fallback", () => {
    const result = report({
      coverage: "partial",
      timeout: { verified: 0, passages: 0 },
      hits: [],
      lexicalFallback: [{ rel: "src/file.ts", line: 1, snippet: "implementation" }],
    });
    result.stats.filesVerified = 0;
    result.stats.windowsJudged = 0;
    const message = rankedDigest(result);
    expect(message).toContain("deadline expired before any passage was verified");
    expect(message).toContain("Literal matches (unranked)");
  });

  test("an unavailable search still says the deadline cut verification short", () => {
    const result = report({
      coverage: "unavailable",
      timeout: { verified: 0, passages: 3 },
      hits: [],
      lexicalFallback: [{ rel: "src/file.ts", line: 1, snippet: "implementation" }],
    });
    result.stats.requests = 2;
    result.stats.failed = 2;
    const message = coverageWarning(result);
    expect(message).toContain("2 of 2 judge requests failed");
    expect(message).toContain("deadline expired after verifying 0 of 3 passages");
    expect(message).toContain("literal matches shown are unranked");
  });

  test("expired judge requests are distinguished from failed requests", () => {
    const unavailable = report({ coverage: "unavailable", hits: [] });
    Object.assign(unavailable.stats, { requests: 2, failed: 1, expired: 1 });
    expect(rankedDigest(unavailable)).toContain("1 of 2 judge requests failed, 1 ran out of time");
    const partial = report({ coverage: "partial" });
    Object.assign(partial.stats, { requests: 2, expired: 1 });
    expect(hitMessage(partial, partial.hits)).toContain("1 of 2 judge requests ran out of time");
  });

  test("numeric labels use singular nouns only for a single item", () => {
    const single = report({
      coverage: "partial",
      within: { query: "previous search", files: 1 },
      hits: [{ ...hit, scope: "whole-file", refined: [], linesSeen: 1 }],
    });
    Object.assign(single.stats, { listed: 1, judged: 1, filesRead: 1, requests: 1, failed: 1 });
    const multiple = report({ hits: [...single.hits, ...single.hits] });
    expect({
      single: runStats(single),
      multiple: runStats(multiple),
      coverage: coverageWarning(single),
      digest: rankedDigest(single),
      message: hitMessage(single, single.hits),
    }).toEqual({
      single: expect.stringMatching(/^1 hit · .* · 1\/1 name judged · 1 file read · 1 request/),
      multiple: expect.stringMatching(/^2 hits · .* · 128\/200 names judged · 20 files read · 12 requests/),
      coverage: expect.stringContaining("1 of 1 judge request failed"),
      digest: expect.stringContaining("1 line judged"),
      message: expect.stringContaining("within 1 file of: previous search"),
    });
  });

  test("translated and restricted reports preserve the original question in the digest and selected-hit message", () => {
    const result = report({
      query: "version bump location",
      originalQuery: "版本号在哪里被提升",
      translation: { model: "tiny: local/query" },
      within: { query: "release configuration", files: 2 },
    });
    for (const text of [rankedDigest(result), hitMessage(result, result.hits)]) {
      expect(text).toContain("版本号在哪里被提升");
      expect(text).toContain("searched as: version bump location");
      expect(text).toContain("within 2 files of: release configuration");
    }
  });

  test("nothing judged must not become an absence claim", () => {
    const text = rankedDigest(report({ hits: [], coverage: "unavailable" }));
    expect(text).toContain("nothing was judged");
    expect(text).toContain("not evidence of absence");
    expect(text).not.toContain("No hits.");
    const complete = report({ hits: [], coverage: "complete" });
    complete.stats.filesVerified = complete.stats.listed;
    expect(rankedDigest(complete)).toContain("No hits.");
  });
});
