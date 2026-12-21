import type { ExtensionContext } from "@oh-my-pi/pi-coding-agent";
import { createRoot, type KeyEvent, nativeRendering, type ScrollRequest, signal, type UiNode } from "@oh-my-pi/pi-tui";

import { runningTarget } from "../viewer/follow.ts";
import type { FollowTarget } from "../viewer/render.ts";
import { type TranscriptLine, TranscriptReader, transcriptLines } from "../viewer/transcript.ts";
import type { DagDestination } from "./dag-navigation.ts";
import { type Graph, projectGraph, SOURCES } from "./dag-projection.ts";
import {
  type DagControls,
  type DagTab,
  type GraphSelection,
  nativeDetail,
  nativeDetailBar,
  nativeGraph,
  nativeTasks,
  nativeToolbar,
  nativeTranscript,
  terminalDetail,
  terminalGraph,
  terminalTasks,
  windowedTerminalRows,
} from "./dag-views.ts";
import type { Snapshot, TaskCard } from "./model.ts";
import { h, span } from "./tsp.ts";

import "./dag-styles.ts";

const TITLE = "Dependency graph";
const EMPTY = "No todo, plan, Atlas or child task activity in this session.";
const TASKS_TAB = "child-tasks";

type View = "graph" | "detail" | "transcript";
interface DagConsoleOptions {
  native: boolean;
  linkClicks?: () => boolean;
  size: () => { columns: number; rows: number };
  done: () => void;
}
interface OpenTranscript {
  task: TaskCard;
  reader: TranscriptReader;
  lines: TranscriptLine[];
  notice?: string;
  busy: boolean;
}

export class DagConsole {
  readonly node: UiNode;
  readonly #revision = signal(0);
  readonly #options: DagConsoleOptions;
  readonly #controls: DagControls;
  #snapshot?: Snapshot;
  #tab?: string;
  #graph?: Graph;
  #view: View = "graph";
  #selected?: string;
  #lastVisible?: string;
  #detailActionId?: string;
  #follow: boolean;
  #target?: FollowTarget;
  #fold = false;
  #critical = true;
  #reveal = 0;
  #offset?: number = 0;
  #nativeScroll?: ScrollRequest;
  #transcript?: OpenTranscript;

  constructor(options: DagConsoleOptions, snapshot: Snapshot, destination?: DagDestination) {
    this.#options = options;
    this.#controls = {
      onKey: (key) => this.#key(key),
      close: options.done,
      selectTab: (id) => this.#selectTab(id),
      selectNode: (id) => this.#inspect(id),
      openTask: (task) => this.#inspect(task.id),
      openTranscript: (task) => this.#openTranscript(task),
    };
    this.#tab = destination?.runId;
    this.#selected = destination?.nodeId;
    this.#view = destination?.nodeId ? "detail" : "graph";
    this.#follow = destination === undefined;
    this.update(snapshot);
    this.node = options.native
      ? h(
          "overlay",
          { size: "full", page: { role: "omp.page.herdr-dag" }, onKey: this.#controls.onKey },
          h("el", { class: "omp-herdr-dag-view", role: "omp.herdr-dag.view" }, () => this.#renderNative()),
        )
      : h("col", { onKey: this.#controls.onKey }, () => this.#renderTerminal());
  }

  update(snapshot: Snapshot): void {
    if (this.#snapshot && this.#snapshot.sessionId !== snapshot.sessionId) {
      this.#tab = undefined;
      this.#selected = undefined;
      this.#view = "graph";
      this.#transcript = undefined;
      this.#target = undefined;
    }
    this.#snapshot = snapshot;
    const tabs = this.#tabs();
    if (!tabs.some((tab) => tab.id === this.#tab)) {
      this.#tab = tabs.findLast(({ id }) => id !== TASKS_TAB)?.id ?? tabs[0]?.id;
      this.#selected = undefined;
      this.#lastVisible = undefined;
    }
    if (this.#follow) this.#followRunning();
    this.#project();
    if (this.#view !== "graph" && !this.#graph?.cards.has(this.#selected ?? "") && !this.#detailTasks().length) {
      this.#view = "graph";
      this.#transcript = undefined;
    }
    this.#revision.update((n) => n + 1);
    void this.#readTranscript();
  }

  #tabs(): DagTab[] {
    const runs = this.#snapshot?.runs ?? [];
    const tabs = runs.map((run, index) => {
      const source = SOURCES[run.source];
      const title = runs.findLastIndex((next) => next.source === run.source) === index ? source : `Previous ${source.toLowerCase()}`;
      return { id: run.id, label: `${title} · ${run.stats.done}/${run.stats.total}` };
    });
    if (this.#snapshot?.tasks.length) tabs.push({ id: TASKS_TAB, label: `Child tasks · ${this.#snapshot.tasks.length}` });
    return tabs;
  }

  #project(): void {
    const run = this.#snapshot?.runs.find(({ id }) => id === this.#tab);
    this.#graph = run && this.#snapshot ? projectGraph(run, this.#snapshot.tasks, this.#fold, this.#snapshot.at) : undefined;
  }

  #followRunning(): void {
    const previous = this.#target;
    this.#target = runningTarget(this.#snapshot, true, previous);
    const id = this.#target?.view === "dag" ? this.#target.nodeId : this.#target?.taskId;
    const before = previous?.view === "dag" ? previous.nodeId : previous?.taskId;
    if (!this.#target) return;
    const tab = this.#target.view === "dag" ? this.#target.runId : TASKS_TAB;
    if (this.#tab !== tab) {
      this.#selected = undefined;
      this.#tab = tab;
      this.#reveal++;
    } else if (id !== before) this.#reveal++;
  }

  #selection(): GraphSelection {
    const followed = this.#target?.view === "dag" ? this.#target.nodeId : this.#target?.taskId;
    return {
      id: this.#selected,
      following: this.#follow ? followed : undefined,
      reveal: { at: "nearest", n: this.#reveal },
      critical: this.#critical,
    };
  }

  #selectTab(id: string): void {
    if (!this.#tabs().some((tab) => tab.id === id)) return;
    this.#follow = false;
    this.#tab = id;
    this.#selected = undefined;
    this.#lastVisible = undefined;
    this.#project();
    this.#changeView("graph");
  }

  #inspect(id: string): void {
    if (!(this.#tab === TASKS_TAB ? this.#snapshot?.tasks.some((task) => task.id === id) : this.#graph?.cards.has(id))) return;
    this.#follow = false;
    if (this.#view === "graph" || this.#order().includes(id)) this.#lastVisible = id;
    this.#selected = id;
    this.#detailActionId = undefined;
    this.#changeView("detail");
  }

  #detailTasks(): readonly TaskCard[] {
    if (this.#tab === TASKS_TAB) return this.#snapshot?.tasks.filter(({ id }) => id === this.#selected) ?? [];
    return this.#graph?.cards.get(this.#selected ?? "")?.tasks ?? [];
  }

  #detailActions(): { id: string; open: () => void }[] {
    const dependencies = this.#graph?.cards.get(this.#selected ?? "")?.dependencies ?? [];
    return [
      ...this.#detailTasks().flatMap((task) =>
        task.sessionFile ? [{ id: `task:${task.id}`, open: () => this.#openTranscript(task) }] : [],
      ),
      ...dependencies.map(({ node }) => ({ id: `node:${node.id}`, open: () => this.#inspect(node.id) })),
    ];
  }

  #changeView(view: View): void {
    this.#view = view;
    if (view !== "transcript") this.#transcript = undefined;
    this.#offset = 0;
    this.#nativeScroll = undefined;
    this.#reveal++;
    this.#revision.update((n) => n + 1);
  }

  #back(): void {
    if (this.#view === "transcript") this.#changeView("detail");
    else if (this.#view === "detail") {
      const order = this.#order();
      if (!this.#selected || !order.includes(this.#selected)) {
        this.#selected = this.#lastVisible && order.includes(this.#lastVisible) ? this.#lastVisible : order[0];
      }
      this.#lastVisible = undefined;
      this.#changeView("graph");
    } else this.#controls.close();
  }

  #openTranscript(task: TaskCard): void {
    if (!task.sessionFile || !this.#detailTasks().some(({ id }) => id === task.id)) return;
    this.#detailActionId = `task:${task.id}`;
    this.#transcript = {
      task,
      reader: new TranscriptReader(task.sessionFile),
      lines: [],
      notice: "Loading transcript…",
      busy: false,
    };
    this.#changeView("transcript");
    void this.#readTranscript();
  }

  async #readTranscript(): Promise<void> {
    const transcript = this.#transcript;
    if (!transcript || transcript.busy) return;
    transcript.busy = true;
    try {
      const { entries, reset } = await transcript.reader.read();
      if (this.#transcript !== transcript) return;
      if (reset) transcript.lines = [];
      for (const line of transcriptLines(entries)) transcript.lines.push(line);
      transcript.notice = transcript.lines.length ? undefined : "No transcript messages yet.";
    } catch (error) {
      if (this.#transcript !== transcript) return;
      transcript.notice = `Unable to read transcript: ${error instanceof Error ? error.message : String(error)}`;
    } finally {
      transcript.busy = false;
      if (this.#transcript === transcript) this.#revision.update((n) => n + 1);
    }
  }

  #toggle(option: "follow" | "fold" | "critical"): void {
    if (option === "follow") {
      this.#follow = !this.#follow;
      if (this.#follow) {
        this.#selected = undefined;
        this.#followRunning();
        this.#reveal++;
      }
    } else {
      this.#follow = false;
      if (option === "fold") this.#fold = !this.#fold;
      else this.#critical = !this.#critical;
    }
    this.#project();
    if (option === "fold" && this.#selected) {
      const order = this.#order();
      if (!order.includes(this.#selected)) {
        this.#selected = order[0];
        this.#reveal++;
      }
    }
    this.#revision.update((n) => n + 1);
  }

  #order(): string[] {
    if (this.#tab === TASKS_TAB) return this.#snapshot?.tasks.map(({ id }) => id) ?? [];
    return this.#graph?.layers.flatMap(({ folded, cards }) => (folded ? [] : cards.map(({ node }) => node.id))) ?? [];
  }

  #move(step: number): void {
    const order = this.#order();
    const state = this.#selection();
    const index = order.indexOf(state.id ?? state.following ?? "");
    const next = index < 0 ? (step > 0 ? 0 : order.length - 1) : Math.min(order.length - 1, Math.max(0, index + step));
    this.#selected = order[next];
    this.#follow = false;
    this.#reveal++;
    this.#revision.update((n) => n + 1);
  }

  #key(key: KeyEvent): boolean {
    if (key.kind === "release") return false;
    const char = key.text ?? key.id;
    if (key.id === "escape" || char === "q") {
      this.#back();
      return true;
    }
    const delta = key.id === "up" || key.id === "left" ? -1 : key.id === "down" || key.id === "right" ? 1 : 0;
    const page = key.id === "pageUp" ? -1 : key.id === "pageDown" ? 1 : 0;
    if (this.#view !== "graph") {
      const actions = this.#view === "detail" ? this.#detailActions() : [];
      const index = Math.max(
        0,
        actions.findIndex(({ id }) => id === this.#detailActionId),
      );
      if (key.id === "enter" && actions[index]) actions[index].open();
      else if (char === "o" && this.#view === "detail") {
        const task =
          this.#detailTasks().find((item) => item.sessionFile && `task:${item.id}` === this.#detailActionId) ??
          this.#detailTasks().find(({ sessionFile }) => sessionFile);
        if (task) this.#openTranscript(task);
      } else if ((key.id === "left" || key.id === "right") && actions.length) {
        this.#detailActionId = actions[(index + delta + actions.length) % actions.length]?.id;
        this.#offset = undefined;
        this.#reveal++;
        this.#revision.update((n) => n + 1);
      } else if (page || key.id === "up" || key.id === "down") {
        this.#offset = Math.max(0, (this.#offset ?? 0) + (page ? page * this.#capacity() : delta));
        this.#nativeScroll = {
          by: page ? (page < 0 ? "page-up" : "page-down") : delta < 0 ? "line-up" : "line-down",
          n: (this.#nativeScroll?.n ?? 0) + 1,
        };
        this.#revision.update((n) => n + 1);
      } else return false;
      return true;
    }
    if (delta || page) this.#move(delta || page * this.#capacity());
    else if (key.id === "enter") {
      const selected = this.#selection();
      const order = this.#order();
      const current = selected.id ?? selected.following;
      const id = current && order.includes(current) ? current : order[0];
      if (id) this.#inspect(id);
    } else if (char === "[" || char === "]") {
      const tabs = this.#tabs();
      const index = tabs.findIndex(({ id }) => id === this.#tab);
      const tab = tabs[(index + (char === "[" ? -1 : 1) + tabs.length) % tabs.length];
      if (tab) this.#selectTab(tab.id);
    } else if (char === "c" || char === "p" || char === "f") {
      this.#toggle(char === "c" ? "fold" : char === "p" ? "critical" : "follow");
    } else return false;
    return true;
  }

  #capacity(): number {
    return Math.max(1, this.#options.size().rows - 7);
  }

  #renderNative(): UiNode[] {
    this.#revision();
    const tabs = this.#tabs();
    const run = this.#snapshot?.runs.find((item) => item.id === this.#tab);
    const heading = h("el", { class: "omp-herdr-dag-heading", tag: "h2", text: TITLE });
    const scroll = h("el", { scroll: this.#nativeScroll });
    if (this.#view === "transcript") {
      return [
        nativeDetailBar(`Transcript · ${this.#transcript?.task.agent ?? "Child task"}`, () => this.#back()),
        nativeTranscript(this.#transcript?.lines ?? [], this.#transcript?.notice, scroll),
      ];
    }
    if (this.#view === "detail") {
      const selected = this.#detailActionId;
      return [
        nativeDetailBar("Task details", () => this.#back()),
        nativeDetail(
          this.#graph?.cards.get(this.#selected ?? ""),
          this.#detailTasks(),
          this.#controls,
          scroll,
          selected ? { id: selected, reveal: { n: this.#reveal, at: "nearest" } } : undefined,
        ),
      ];
    }
    const toolbar = nativeToolbar(
      tabs,
      this.#tab,
      tabs.length
        ? [
            { label: "Follow", key: "f", on: this.#follow, toggle: () => this.#toggle("follow") },
            ...(run
              ? [
                  { label: "Fold finished", key: "c", on: this.#fold, toggle: () => this.#toggle("fold") },
                  { label: "Critical path", key: "p", on: this.#critical, toggle: () => this.#toggle("critical") },
                ]
              : []),
          ]
        : [],
      this.#controls,
    );
    const content = this.#graph
      ? nativeGraph(this.#graph, this.#selection(), this.#controls.selectNode)
      : this.#tab === TASKS_TAB
        ? nativeTasks(this.#snapshot?.tasks ?? [], this.#selection(), this.#controls.openTask)
        : h("el", { class: "omp-herdr-dag-muted", text: EMPTY });
    return [heading, ...toolbar, ...(run ? [h("el", { class: "omp-herdr-dag-section-title", text: run.title })] : []), content];
  }

  #renderTerminal(): UiNode[] {
    this.#revision();
    const tabs = this.#tabs();
    const transcript = this.#transcript;
    const card = this.#graph?.cards.get(this.#selected ?? "");
    const tasks = this.#detailTasks();
    const detailSelection = this.#detailActionId ?? this.#detailActions()[0]?.id;
    const state = this.#selection();
    const rows =
      this.#view === "transcript"
        ? [...(transcript?.notice ? [{ text: transcript.notice, tone: "muted" }] : []), ...(transcript?.lines ?? [])]
        : this.#view === "detail"
          ? terminalDetail(card, tasks, this.#controls, this.#options.linkClicks?.() ? this.#tab : undefined)
          : this.#graph
            ? terminalGraph(this.#graph, this.#critical)
            : this.#tab === TASKS_TAB
              ? terminalTasks(this.#snapshot?.tasks ?? [])
              : [{ text: EMPTY, tone: "muted" }];
    const terminal = windowedTerminalRows(rows, {
      width: Math.max(1, this.#options.size().columns - 4),
      capacity: this.#capacity(),
      selected: this.#view === "graph" ? state.id : detailSelection,
      followed: this.#view === "graph" ? state.following : undefined,
      offset: this.#view === "graph" ? undefined : this.#offset,
    });
    if (this.#view !== "graph") this.#offset = terminal.start;
    const position =
      terminal.total > this.#capacity() ? `  ${terminal.start + 1}–${terminal.start + terminal.nodes.length}/${terminal.total}` : "";
    const title =
      this.#view === "graph" ? TITLE : this.#view === "detail" ? "Task details" : `Transcript · ${transcript?.task.agent ?? "Child task"}`;
    const hints =
      this.#view === "graph"
        ? "↑↓ select  Enter details  [ ] runs  c fold  p critical  f follow  Esc close"
        : this.#view === "detail" && detailSelection
          ? "↑↓ scroll  ←→ choose action  Enter open  Esc back"
          : "↑↓ scroll  Esc back";
    return [
      h("text", { spans: [span(title, "strong accent"), span(position, "muted")] }),
      ...(this.#view === "graph" && tabs.length
        ? [
            h("text", {
              spans: [
                ...tabs.flatMap(({ id, label }) => [span(label, id === this.#tab ? "accent strong" : "muted"), span("  ")]),
                span(this.#follow ? "Follow on" : "Follow off", "muted"),
              ],
              wrap: "none",
            }),
          ]
        : []),
      ...terminal.nodes,
      h("text", { spans: [span(hints, "muted")], wrap: "word" }),
    ];
  }
}

export async function showDag(
  ctx: ExtensionContext,
  snapshot: Snapshot,
  destination: DagDestination | undefined,
  subscribe: (listener: (next: Snapshot) => void) => () => void,
): Promise<void> {
  let unsubscribe: (() => void) | undefined;
  let dispose: (() => void) | undefined;
  try {
    await ctx.ui.custom<void>(
      (ui, _theme, _keys, done) =>
        createRoot((release) => {
          dispose = release;
          const view = new DagConsole(
            { native: nativeRendering(), size: () => ui.size(), linkClicks: () => ctx.ui.getLinkClicksAvailable(), done },
            snapshot,
            destination,
          );
          unsubscribe = subscribe((next) => view.update(next));
          return view.node;
        }),
      { overlay: true, fullscreen: true },
    );
  } finally {
    unsubscribe?.();
    dispose?.();
  }
}
