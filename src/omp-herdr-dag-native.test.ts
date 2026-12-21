import { expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setImmediate as immediate } from "node:timers/promises";

import type { ExtensionContext, ExtensionCustomFactory } from "@oh-my-pi/pi-coding-agent";
import { isUiNode, onCleanup, signal } from "@oh-my-pi/pi-tui";
import { setLinkSchemes } from "@oh-my-pi/pi-tui/term/painters/md";
import { createTestTerminal } from "@oh-my-pi/pi-tui/testing/terminal";

import { DagConsole, showDag } from "../plugins/omp-herdr-dag/src/dag-console.ts";
import { dagUrl, parseDagUrl } from "../plugins/omp-herdr-dag/src/dag-navigation.ts";
import { projectGraph, projectRuns } from "../plugins/omp-herdr-dag/src/dag-projection.ts";
import { layoutRun } from "../plugins/omp-herdr-dag/src/layout.ts";
import { attachTask, type Snapshot, todoRun } from "../plugins/omp-herdr-dag/src/model.ts";
import { h } from "../plugins/omp-herdr-dag/src/tsp.ts";

const at = 5_000;
const run = todoRun({
  sessionId: "session-1",
  generation: 1,
  now: 1_000,
  phases: [
    { name: "Prepare", tasks: [{ content: "Review the input", status: "completed" }] },
    {
      name: "Build",
      tasks: [
        { content: "Parse the input", status: "in_progress" },
        { content: "Publish the result", status: "pending" },
      ],
    },
  ],
  edges: [
    { task: "Parse the input", after: ["Review the input"] },
    { task: "Publish the result", after: ["Parse the input", "Review the input"] },
  ],
});
const child = attachTask(undefined, {
  id: "parser",
  nodeId: run.nodes[1]?.id,
  at: 2_000,
  agent: "Parser worker",
  model: "test/parser",
  tokens: 1_235,
  costUsd: 0.042,
  status: "started",
});

function snapshot(file: string): Snapshot {
  const tasks = [{ ...child, sessionFile: file, completionPercent: 57 }];
  return {
    version: 2,
    at,
    sessionId: "session-1",
    connected: true,
    generation: 1,
    runs: projectRuns([run], undefined, tasks),
    tasks,
    theme: {
      text: "#fff",
      muted: "#777",
      dim: "#555",
      accent: "#37f",
      success: "#2a5",
      error: "#f42",
      warning: "#d92",
      border: "#777",
      borderAccent: "#37f",
      borderMuted: "#555",
    },
    atlasAvailable: false,
    sources: { todo: "#37f", plan: "#a5e", atlas: "#2a5" },
  };
}

test("graph cards preserve the standalone viewer's layers, critical path and folds", () => {
  const [projected] = projectRuns([run], undefined, [{ ...child, stalled: true }]);
  if (!projected) throw new Error("Expected a todo run");
  const graph = projectGraph(projected, [{ ...child, stalled: true }], true, at);
  const viewer = layoutRun(projected, { foldCompleted: true, width: 200, now: at });
  expect(graph.layers.map(({ cards }) => cards.map(({ node }) => node.id))).toEqual(
    viewer.layers.map(({ nodes }) => nodes.filter(({ dummy }) => !dummy).map(({ id }) => id)),
  );
  expect(graph.layers.filter(({ folded }) => folded).map(({ index }) => index)).toEqual(viewer.folded.map(({ layer }) => layer));
  expect([...graph.cards.values()].filter(({ critical }) => critical).map(({ node }) => node.id)).toEqual(viewer.criticalPath);
  expect(graph.layers[1]?.cards[0]).toMatchObject({ status: "stalled", tasks: [{ id: "parser", model: "test/parser" }] });
  expect(graph.layers[2]?.cards[0]?.dependencies.map(({ node }) => node.label)).toEqual(["Parse the input", "Review the input"]);
  expect(projected.stats).toMatchObject({ tokens: 1_235, costUsd: 0.042 });
  expect(run.nodes[1]?.taskIds).toEqual([]);
});

test("terminal fallback follows the running node and opens its detail and read-only transcript", async () => {
  const dir = await mkdtemp(join(tmpdir(), "dag-console-"));
  const file = join(dir, "parser.jsonl");
  let closed = false;
  const size = { columns: 48, rows: 25 };
  const view = new DagConsole(
    {
      native: false,
      size: () => size,
      done: () => {
        closed = true;
      },
    },
    snapshot(file),
  );
  const term = createTestTerminal(() => ({ layer: h("overlay", { size: "full", role: "omp.sheet.bare" }, view.node) }), size);
  term.focus(view.node);
  try {
    await writeFile(
      file,
      `${JSON.stringify({ type: "message", message: { role: "assistant", content: [{ type: "text", text: "Checked parser errors." }] } })}\n`,
    );
    const screen = () => term.screen().join("\n");
    expect(screen()).toContain("* [Running] Parse the input");
    term.press("c");
    expect(screen()).toContain("Prepare  ·  1 finished (folded)");
    term.press("down");
    term.press("down");
    expect(screen()).toContain("› [Pending] Publish the result");
    term.press("f");
    term.press("enter");
    expect(screen()).toContain("Task details");
    expect(screen()).toContain("Model: test/parser");
    expect(screen()).toContain("Progress: 57%");
    expect(screen()).toContain("Tokens: 1,235");
    const openTranscript = term.screen().findIndex((line) => line.includes("Open transcript"));
    expect(openTranscript).toBeGreaterThanOrEqual(0);
    term.mouse({
      row: openTranscript,
      col: term.screen()[openTranscript]?.indexOf("Open transcript") ?? 0,
      button: "left",
      action: "press",
      mods: [],
    });
    const deadline = performance.now() + 1_000;
    while (!screen().includes("Checked parser errors.") && performance.now() < deadline) {
      await immediate();
      term.render();
    }
    expect(screen()).toContain("Transcript · Parser worker");
    expect(screen()).toContain("Checked parser errors.");
    term.press("escape");
    term.press("right");
    term.press("enter");
    expect(screen()).toContain("Review the input");
    expect(screen()).toContain("Status: Done");
    term.press("escape");
    term.press("]");
    expect(screen()).toContain("[Running] Parser worker");
    term.press("escape");
    expect(closed).toBe(true);
  } finally {
    term.dispose();
    await rm(dir, { recursive: true, force: true });
  }
});

test.each([false, true])("folding the selected node keeps Enter on visible cards (all folded: %s)", (allFinished) => {
  const size = { columns: 78, rows: 28 };
  const data = snapshot("");
  if (allFinished) {
    const finished = { ...run, nodes: run.nodes.map((node) => ({ ...node, state: "done" as const })) };
    data.runs = projectRuns([finished], undefined, []);
    data.tasks = [];
  }
  const view = new DagConsole({ native: false, size: () => size, done: () => {} }, data, { runId: run.id });
  const terminal = createTestTerminal(() => ({ layer: h("overlay", { size: "full", role: "omp.sheet.bare" }, view.node) }), size);
  const screen = () => terminal.screen().join("\n");
  try {
    terminal.focus(view.node);
    terminal.press("down");
    expect(screen()).toContain("› [Done] Review the input");
    terminal.press("c");
    expect(screen()).toContain("Prepare  ·  1 finished (folded)");
    expect(screen()).not.toContain("› [Done] Review the input");
    if (!allFinished) expect(screen()).toContain("› [Running] Parse the input");
    terminal.press("enter");
    if (allFinished) {
      expect(screen()).toContain("Prepare  ·  1 finished (folded)");
      expect(screen()).not.toContain("Task details");
    } else {
      expect(screen()).toContain("Task details");
      expect(screen()).toContain("Status: Running");
    }
  } finally {
    terminal.dispose();
  }
});

test("returning from a folded dependency restores the last visible card", () => {
  const size = { columns: 78, rows: 28 };
  const view = new DagConsole({ native: false, size: () => size, done: () => {} }, snapshot(""), { runId: run.id });
  const terminal = createTestTerminal(() => ({ layer: h("overlay", { size: "full", role: "omp.sheet.bare" }, view.node) }), size);
  const screen = () => terminal.screen().join("\n");
  try {
    terminal.focus(view.node);
    terminal.press("c");
    terminal.press("down");
    terminal.press("down");
    terminal.press("enter");
    expect(screen()).toMatch(/Task details[\s\S]*Publish the result/);
    terminal.press("right");
    terminal.press("enter");
    expect(screen()).toMatch(/Task details[\s\S]*Review the input[\s\S]*Status: Done/);
    terminal.press("escape");
    expect(screen()).toContain("Prepare  ·  1 finished (folded)");
    expect(screen()).toContain("› [Pending] Publish the result");
    terminal.press("enter");
    expect(screen()).toMatch(/Task details[\s\S]*Publish the result/);
  } finally {
    terminal.dispose();
  }
});

test("closing each terminal graph releases its reactive terminal size reader", async () => {
  const size = signal({ columns: 80, rows: 26 });
  let readers = 0;
  const ctx = {
    ui: {
      getLinkClicksAvailable: () => false,
      async custom(factory: ExtensionCustomFactory<void>) {
        const host = {
          size: () => {
            readers++;
            onCleanup(() => {
              readers--;
            });
            return size();
          },
        } as Parameters<ExtensionCustomFactory<void>>[0];
        const { promise, resolve } = Promise.withResolvers<void>();
        const view = await factory(
          host,
          {} as Parameters<ExtensionCustomFactory<void>>[1],
          {} as Parameters<ExtensionCustomFactory<void>>[2],
          resolve,
        );
        if (!isUiNode(view)) throw new Error("Expected the terminal graph node");
        view.children();
        expect(readers).toBeGreaterThan(0);
        size.set({ columns: 60, rows: 20 });
        view.children();
        resolve();
        return promise;
      },
    },
  } as unknown as ExtensionContext;
  for (let opening = 0; opening < 3; opening++) {
    await showDag(ctx, snapshot(""), undefined, () => () => {});
    expect(readers).toBe(0);
    size.set({ columns: 80, rows: 26 });
  }
});

test("terminal details open a related node with a routed DAG link", () => {
  const view = new DagConsole(
    { native: false, linkClicks: () => true, size: () => ({ columns: 70, rows: 26 }), done: () => {} },
    snapshot(""),
    { runId: run.id, nodeId: run.nodes[1]?.id },
  );
  setLinkSchemes(["dag"]);
  const term = createTestTerminal(() => ({ layer: h("overlay", { size: "full", role: "omp.sheet.bare" }, view.node) }), {
    columns: 70,
    rows: 26,
  });
  try {
    term.focus(view.node);
    const row = term.screen().findIndex((line) => line.includes("Open dependency"));
    expect(row).toBeGreaterThanOrEqual(0);
    term.mouse({ row, col: term.screen()[row]?.indexOf("Open dependency") ?? 0, button: "left", action: "press", mods: [] });
    expect(term.screen().join("\n")).toContain("Status: Done");
  } finally {
    term.dispose();
    setLinkSchemes([]);
  }
});

test("DAG links round-trip stable run and node identities and refuse other shapes", () => {
  const destination = { runId: run.id, nodeId: run.nodes[1]?.id };
  expect(parseDagUrl(dagUrl(destination))).toEqual(destination);
  expect(parseDagUrl(dagUrl({ runId: run.id }))).toEqual({ runId: run.id });
  for (const url of [
    "dag:open/todo%3Asession-1%3A1",
    "dag:run/foo",
    "dag:run/todo:session-1:1",
    "dag:run/todo%3Asession-1%3A0",
    "dag:run/todo%3Asession-1%3A1/node/%",
    "dag:run/todo%3Asession-1%3A1/node/nope",
    "dag:run/todo%3Asession-1%3A1/node/todo%3A1%3A2%3A0123456789?edit",
  ])
    expect(parseDagUrl(url)).toBeUndefined();
});
