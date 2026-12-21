import { afterEach, beforeEach, expect, test } from "bun:test";

import { createSurface, setNativeRenderingForTest, signal, type UiNode } from "@oh-my-pi/pi-tui";
import { NativeBackend } from "@oh-my-pi/pi-tui/native/backend";
import type { TspSpan } from "@oh-my-pi/pi-wire";

import { AdrConsole, AdrPreview, type ConsoleEntry, type ConsoleResult, type ConsoleState } from "../plugins/adr/src/console.ts";
import type { AdrRecord } from "../plugins/adr/src/documents.ts";
import { createMany } from "../plugins/adr/src/operations.ts";
import { cleanupFixtures, decision, repoFixture } from "./adr-fixtures.ts";

// The views pick Tern's layout when they are built while the surface renders natively.
beforeEach(() => setNativeRenderingForTest(true));
afterEach(async () => {
  setNativeRenderingForTest(false);
  await cleanupFixtures();
});

const host = { size: () => ({ columns: 100, rows: 24 }) };

function entry(id: string, status: AdrRecord["status"], offered: ConsoleEntry["offered"], title = `Decision ${id}`): ConsoleEntry {
  return {
    record: {
      id,
      title,
      status,
      date: "2026-10-01",
      supersedes: [],
      decision_makers: [],
      consulted: [],
      informed: [],
      path: `docs/adr/${id.slice(4)}-decision.md`,
      body: "",
      legacy: false,
    },
    detail: [
      `${id} — ${title}`,
      `Status: ${status}; date 2026-10-01`,
      `File: docs/adr/${id.slice(4)}.md`,
      "",
      "## Context",
      "",
      `Why ${id}.`,
    ].join("\n"),
    offered,
  };
}

const entries = [
  entry("ADR-0001", "accepted", ["reject", "deprecate", "note", "supersede"]),
  entry("ADR-0002", "proposed", ["accept", "reject", "deprecate", "note"]),
  entry("ADR-0003", "superseded", ["note"], "Cache reads"),
];

function mount(state: ConsoleState = { query: "" }, list = entries, readOnly = false) {
  const results: Array<{ result: ConsoleResult; state: ConsoleState }> = [];
  const view = new AdrConsole(list, state, host, (result, next) => results.push({ result, state: next }), undefined, readOnly);
  return { view, results };
}

function nodes(root: UiNode): UiNode[] {
  return [root, ...root.children().flatMap(nodes)];
}

const byKey = (root: UiNode, key: string) => nodes(root).find((node) => node.key() === key);

const requireNode = (node: UiNode | undefined, message: string): UiNode => {
  if (node === undefined) throw new Error(message);
  return node;
};
const props = (node: UiNode | undefined) => (node?.props() ?? {}) as Record<string, unknown>;
const items = (root: UiNode, key: string) => byKey(root, key)?.children() ?? [];
const actions = (root: UiNode) =>
  nodes(root)
    .filter((node) => node.kind === "menu")
    .flatMap((node) => (props(node).items ?? []) as { id: string }[])
    .map((item) => item.id);
const texts = (root: UiNode) =>
  nodes(root)
    .filter((node) => node.kind === "md" || node.kind === "code")
    .map((node) => String(props(node).text));
const key = (id: string, text?: string) => ({ id, kind: "press" as const, raw: text ?? "", ...(text ? { text } : {}) });

function press(view: { root: UiNode }, id: string, text?: string): boolean {
  return view.root.handlers.onKey?.(key(id, text)) ?? false;
}

function act(view: { root: UiNode }, act: string): void {
  view.root.handlers.onAction?.(act, { type: "action", key: act, act, mods: [] });
}

function select(view: { root: UiNode }, list: string, item: string, kind: "select" | "activate" = "select"): void {
  const node = byKey(view.root, list);
  if (kind === "select") node?.handlers.onSelect?.(item, { type: "select", key: list, item });
  else node?.handlers.onActivate?.(item, { type: "activate", key: list, item });
}

test("the console is a large modal sheet listing ADRs with status tones and the selected decision", () => {
  const { view } = mount();
  expect(view.root.kind).toBe("overlay");
  expect(props(view.root)).toMatchObject({
    role: "omp.overlay.adr.console",
    size: "lg",
    modal: true,
    head: "ADR",
    meta: "1 proposed, 1 accepted, 1 superseded",
  });
  const list = items(view.root, "adrs");
  expect(list.map((row) => row.key())).toEqual(["ADR-0001", "ADR-0002", "ADR-0003"]);
  expect(props(byKey(view.root, "adrs")).selected).toBe("ADR-0001");
  expect(list.map((row) => props(row).tone)).toEqual(["success", "warning", "muted"]);
  expect(list.map((row) => props(row).icon)).toEqual(["check", "clock", "forward"]);
  expect(byKey(view.root, "search")?.kind).toBe("input");
  expect(texts(view.root).join("\n")).toMatch(/Why ADR-0001/);
  expect(actions(view.root)).toEqual(expect.arrayContaining(["new", "check", "check-fix", "reject", "supersede"]));
  expect(actions(view.root)).not.toContain("accept");
});

test("native sheets are not fixed to terminal line counts", () => {
  const size = signal({ columns: 100, rows: 24 });
  const resizing = { size: () => size() };
  for (const view of [new AdrConsole(entries, { query: "" }, resizing, () => {}), new AdrPreview("Write these", [], resizing, () => {})]) {
    size.set({ columns: 100, rows: 24 });
    const screen = view.root.children()[0];
    expect(props(screen).max).toBeUndefined();
    size.set({ columns: 100, rows: 70 });
    expect(props(screen).max).toBeUndefined();
  }
});

test("PgDn forwards a scroll request on the body scroller's content", () => {
  const { view } = mount();
  expect(press(view, "down")).toBe(true);
  expect(props(byKey(view.root, "adrs")).selected).toBe("ADR-0002");
  press(view, "pageDown");
  const scroller = byKey(view.root, "body-scroll");
  expect(scroller?.kind).toBe("list");
  const content = scroller?.children()[0];
  expect(content?.scroll()).toMatchObject({ by: "page-down", n: 1 });
  expect(nodes(view.root).filter((node) => node.scroll())).toHaveLength(1);
  press(view, "pageDown");
  expect(byKey(view.root, "body-scroll")?.children()[0]?.scroll()).toMatchObject({ by: "page-down", n: 2 });
});

test("clicks produce the same results as the keys", () => {
  const keyed = mount();
  press(keyed.view, "down");
  press(keyed.view, "enter");
  press(keyed.view, "shift+a", "A");
  press(keyed.view, "shift+o", "O");
  const clicked = mount();
  select(clicked.view, "adrs", "ADR-0002");
  act(clicked.view, "decide");
  act(clicked.view, "accept");
  act(clicked.view, "new");
  expect(clicked.results.map(({ result }) => result)).toEqual(keyed.results.map(({ result }) => result));
  expect(clicked.results.map(({ result }) => result)).toEqual([
    { kind: "decide", id: "ADR-0002" },
    { kind: "action", action: "accept", id: "ADR-0002" },
    { kind: "action", action: "new" },
  ]);

  const activated = mount();
  select(activated.view, "adrs", "ADR-0003", "activate");
  expect(activated.results).toEqual([]);
  expect(texts(activated.view.root).join("\n")).toContain("Why ADR-0003");
  expect(props(byKey(activated.view.root, "panes")).class).toContain("show-detail");
  byKey(activated.view.root, "back")?.handlers.onAction?.("click", { type: "action", key: "back", act: "click", mods: [] });
  expect(props(byKey(activated.view.root, "panes")).class).not.toContain("show-detail");
  expect(props(byKey(activated.view.root, "adrs")).selected).toBe("ADR-0003");
});

test("one Escape closes the unfiltered native console after clicking a decision", () => {
  const { view, results } = mount();
  select(view, "adrs", "ADR-0002", "activate");
  expect(texts(view.root).join("\n")).toContain("Why ADR-0002");
  press(view, "escape");
  expect(results).toEqual([{ result: { kind: "close" }, state: { filter: undefined, query: "", selectedId: "ADR-0002" } }]);
});

test("one Escape closes the unfiltered read-only console opened from an ADR receipt", () => {
  const { view, results } = mount({ query: "", selectedId: "ADR-0002", showDetail: true }, entries, true);
  expect(texts(view.root).join("\n")).toContain("Why ADR-0002");
  press(view, "escape");
  expect(results).toEqual([{ result: { kind: "close" }, state: { filter: undefined, query: "", selectedId: "ADR-0002" } }]);
});

test.each(["left", "backspace"])("%s returns from native detail to the selected list row", (keyId) => {
  const { view, results } = mount();
  select(view, "adrs", "ADR-0002", "activate");
  press(view, keyId);
  expect(props(byKey(view.root, "panes")).class).not.toContain("show-detail");
  expect(props(byKey(view.root, "adrs")).selected).toBe("ADR-0002");
  expect(results).toEqual([]);
});

test("typing in the search field filters ADRs and Enter opens the matching record", () => {
  const { view, results } = mount();
  const search = byKey(view.root, "search");
  search?.handlers.onEdit?.({ type: "edit", key: "search", from: 0, to: 0, text: "Cache READS", cursor: 11, len: 0 });
  expect(items(view.root, "adrs").map((row) => row.key())).toEqual(["ADR-0003"]);
  byKey(view.root, "search")?.handlers.onKey?.(key("enter"));
  expect(props(byKey(view.root, "panes")).class).toContain("show-detail");
  expect(texts(view.root).join("\n")).toContain("Why ADR-0003");
  expect(results).toEqual([]);
});

test("focused native search accepts uppercase IDs and caret edits without opening a decision action", () => {
  const { view, results } = mount({ query: "", selectedId: "ADR-0002" });
  const surface = createSurface(() => ({ layer: view.root }));
  const backend = new NativeBackend({ surface });
  const send = (id: string, text?: string) => backend.dispatch({ type: "key", key: key(id, text) });
  try {
    surface.focus(requireNode(byKey(view.root, "search"), "native search node is missing"));
    for (const char of "ADR-0001") send(/[A-Z]/.test(char) ? `shift+${char.toLowerCase()}` : char, char);
    expect(results).toEqual([]);
    expect(props(byKey(view.root, "search")).text).toBe("ADR-0001");
    expect(items(view.root, "adrs").map((row) => row.key())).toEqual(["ADR-0001"]);

    send("home");
    send("right");
    send("backspace");
    expect(props(byKey(view.root, "search")).text).toBe("DR-0001");
    send("shift+a", "A");
    send("end");
    send("backspace");
    expect(props(byKey(view.root, "search")).text).toBe("ADR-000");
    expect(results).toEqual([]);
  } finally {
    backend.dispose();
    surface.dispose();
  }
});

test("a decision selected from a large native list keeps its path and actions reachable", () => {
  const list = Array.from({ length: 205 }, (_, index) => entry(`ADR-${String(index + 1).padStart(4, "0")}`, "proposed", ["accept"]));
  const { view, results } = mount({ query: "" }, list);
  select(view, "adrs", "ADR-0205");
  expect(props(byKey(view.root, "path")).spans).toContainEqual({ t: "docs/adr/0205.md", s: "path" });
  expect(actions(view.root)).toContain("accept");
  act(view, "accept");
  expect(results[0]?.result).toEqual({ kind: "action", action: "accept", id: "ADR-0205" });
});

test("filter tabs narrow the list, refused decisions explain why, and close follows Esc", () => {
  const { view, results } = mount({ query: "cache" });
  act(view, "accept");
  const message = byKey(view.root, "message");
  expect((props(message).spans as TspSpan[])[0]).toMatchObject({ t: "Accept is not available for ADR-0003 (superseded)", s: "error" });
  expect(results).toEqual([]);

  byKey(view.root, "status-filter")?.handlers.onAction?.("superseded", {
    type: "action",
    key: "status-filter",
    act: "superseded",
    mods: [],
  });
  expect(byKey(view.root, "message")).toBeUndefined();
  expect(items(view.root, "adrs").map((row) => row.key())).toEqual(["ADR-0003"]);

  // The first close clears the search, as Esc does; the second closes with the filter kept.
  act(view, "close");
  expect(results).toEqual([]);
  act(view, "close");
  expect(results).toEqual([{ result: { kind: "close" }, state: { filter: "superseded", query: "", selectedId: "ADR-0003" } }]);
});

test("the preview lists Write, the files and Cancel, shows the selected file, and resolves like the keys", () => {
  const files = [
    { path: "docs/adr/0005-cache.md", content: "---\nstatus: proposed\n---\n# Cache\n\nBody." },
    { path: "docs/adr/index.json", content: '{"a":1}\n' },
  ];
  const results: boolean[] = [];
  const view = new AdrPreview("Write these", files, host, (write) => results.push(write));
  expect(props(view.root)).toMatchObject({ role: "omp.overlay.adr.preview", size: "lg", head: "ADR · write preview" });
  expect(items(view.root, "rows").map((row) => row.key())).toEqual(["r1", "r2"]);
  expect(props(byKey(view.root, "rows")).selected).toBe("r1");
  expect(texts(view.root)).toEqual(["status: proposed", "# Cache\n\nBody."]);

  select(view, "rows", "r2");
  expect(texts(view.root)).toEqual(['{"a":1}']);
  press(view, "pageDown");
  expect(byKey(view.root, "body-scroll")?.children()[0]?.scroll()).toMatchObject({ by: "page-down" });

  select(view, "rows", "r1", "activate");
  expect(results).toEqual([]);
  expect(props(byKey(view.root, "panes")).class).toContain("show-detail");
  select(view, "rows", "r3", "activate");
  expect(results).toEqual([]);
  act(view, "write");
  act(view, "cancel");
  expect(results).toEqual([true, false]);
});

test.each(["left", "backspace"])("%s returns from a native write preview file while Escape cancels", (back) => {
  const files = [
    { path: "docs/adr/0005-cache.md", content: "# Cache" },
    { path: "docs/adr/index.json", content: '{"a":1}' },
  ];
  const results: boolean[] = [];
  const view = new AdrPreview("Write these", files, host, (write) => results.push(write));
  expect(press(view, back)).toBe(false);
  press(view, "down");
  press(view, "enter");
  expect(props(byKey(view.root, "panes")).class).toContain("show-detail");
  expect(press(view, back)).toBe(true);
  expect(props(byKey(view.root, "panes")).class).not.toContain("show-detail");
  expect(props(byKey(view.root, "rows")).selected).toBe("r2");
  expect(results).toEqual([]);
  press(view, "enter");
  press(view, "escape");
  expect(results).toEqual([false]);
});

test("the preview shows written files without the managed-by comment or generated-block markers", async () => {
  const root = await repoFixture();
  const { files } = await createMany(root, "main", [decision], { initialize: true, dryRun: true });
  expect(files.some((file) => file.content.includes("<!--"))).toBe(true);
  const view = new AdrPreview("Write these", files, host, () => {});
  for (const item of files.map((_, index) => `r${index + 1}`)) {
    select(view, "rows", item);
    const shown = texts(view.root).join("\n");
    expect(shown).not.toContain("<!--");
    expect(shown).toMatch(/^# /m);
  }
});
