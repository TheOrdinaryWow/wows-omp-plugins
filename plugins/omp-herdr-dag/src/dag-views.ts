import type { KeyEvent, Reveal, UiNode } from "@oh-my-pi/pi-tui";
import { wrap } from "@oh-my-pi/pi-tui/text/width";

import type { TranscriptLine } from "../viewer/transcript.ts";
import { dagUrl } from "./dag-navigation.ts";
import { type Graph, type GraphCard, STATES } from "./dag-projection.ts";
import { sanitizeText, type TaskCard, taskTotals } from "./model.ts";
import { h, kv, span } from "./tsp.ts";

const COLOR: Record<GraphCard["status"], string> = {
  pending: "muted",
  running: "accent",
  stalled: "warning",
  blocked: "warning",
  done: "success",
  failed: "error",
  abandoned: "dim",
};

export interface DagTab {
  id: string;
  label: string;
}

export interface GraphSelection {
  id?: string;
  following?: string;
  reveal?: Reveal;
  critical: boolean;
}

export interface DagControls {
  onKey: (key: KeyEvent) => boolean;
  close: () => void;
  selectTab: (id: string) => void;
  selectNode: (id: string) => void;
  openTask: (task: TaskCard) => void;
  openTranscript: (task: TaskCard) => void;
}

function nativeButton(
  label: string,
  click: () => void,
  options: { on?: boolean; primary?: boolean; key?: string; role?: string; keys?: readonly string[]; reveal?: Reveal } = {},
): UiNode {
  return h("button", {
    key: options.key ?? label,
    role: options.role,
    keys: options.keys,
    reveal: options.reveal,
    text: label,
    on: options.on,
    variant: options.primary ? "primary" : "default",
    actions: { click: "dag-press" },
    onAction: (action) => {
      if (action === "dag-press") click();
    },
  });
}

function nativeText(className: string, text: string, key?: string): UiNode {
  return h("el", { key, tag: "span", class: `omp-herdr-dag-${className}`, text: sanitizeText(text) });
}

function nativeCard(
  id: string,
  title: string,
  status: string,
  color: string,
  click: () => void,
  selection: GraphSelection,
  meta: string | undefined,
  extra: readonly UiNode[] = [],
): UiNode {
  const followed = id === selection.following;
  const selected = id === selection.id;
  return h(
    "el",
    {
      key: id,
      class: "omp-herdr-dag-node",
      role: "omp.herdr-dag.node",
      attrs: { role: "button", "aria-pressed": selected, "data-state": color, "data-followed": followed },
      reveal: id === (selection.following ?? selection.id) ? selection.reveal : undefined,
      actions: { click: "dag-inspect" },
      onAction: (action) => {
        if (action === "dag-inspect") click();
      },
    },
    h("el", { class: "omp-herdr-dag-marks" }, nativeText("status", status), ...extra),
    nativeText("node-title", title),
    meta ? nativeText("muted", meta) : undefined,
  );
}

function taskState(task: TaskCard): string {
  if (task.status === "completed") return "Completed";
  if (task.status === "aborted") return "Aborted";
  return STATES[task.stalled ? "stalled" : task.status];
}

function taskProgress(task: TaskCard): string | undefined {
  return task.completionPercent === undefined ? undefined : `${Math.round(task.completionPercent)}%`;
}

function cardMeta(card: GraphCard): string | undefined {
  const task = card.tasks.find(({ status }) => status === "running") ?? card.tasks.at(-1);
  return task ? [task.model ?? task.agent, taskProgress(task)].filter(Boolean).join(" · ") : card.node.agent;
}

export function nativeGraph(graph: Graph, selection: GraphSelection, select: (id: string) => void): UiNode {
  return h(
    "el",
    { class: "omp-herdr-dag-board", role: "omp.herdr-dag.board" },
    graph.layers.map(({ index, title, folded, cards }) =>
      h(
        "el",
        { key: String(index), class: "omp-herdr-dag-layer", role: "omp.herdr-dag.layer", tag: "section", aria: sanitizeText(title) },
        h("el", { class: "omp-herdr-dag-layer-head" }, nativeText("layer-title", title), nativeText("muted", String(cards.length))),
        folded
          ? nativeText("folded", `${cards.length} finished · folded`)
          : cards.map((card) => {
              const { node, status, dependencies, critical } = card;
              const showCritical = selection.critical && critical;
              return h(
                "el",
                { key: node.id, class: "omp-herdr-dag-card", attrs: { "data-critical": showCritical } },
                nativeCard(
                  node.id,
                  node.label,
                  STATES[status],
                  COLOR[status],
                  () => select(node.id),
                  selection,
                  cardMeta(card),
                  showCritical ? [nativeText("critical-label", "Critical path")] : [],
                ),
                dependencies.length
                  ? h(
                      "el",
                      { class: "omp-herdr-dag-dependencies" },
                      dependencies.map(({ kind, node: predecessor }) =>
                        nativeText(
                          "dependency",
                          `${kind === "depends" ? "After" : "Related fix"} · ${predecessor.label}`,
                          `${kind}:${predecessor.id}`,
                        ),
                      ),
                    )
                  : undefined,
              );
            }),
      ),
    ),
  );
}

export function nativeTasks(tasks: readonly TaskCard[], selection: GraphSelection, open: (task: TaskCard) => void): UiNode {
  return h(
    "el",
    { class: "omp-herdr-dag-task-grid", role: "omp.herdr-dag.tasks" },
    tasks.map((task) =>
      nativeCard(
        task.id,
        task.description ?? task.agent,
        taskState(task),
        COLOR[task.stalled ? "stalled" : task.status === "completed" ? "done" : task.status === "aborted" ? "abandoned" : task.status],
        () => open(task),
        selection,
        [task.model, taskProgress(task)].filter(Boolean).join(" · "),
      ),
    ),
  );
}

interface TaskDetails {
  facts: [string, string | undefined][];
  output: string[];
}

function taskDetails(task: TaskCard): TaskDetails {
  const { durationMs, tokens, costUsd } = taskTotals(task);
  return {
    facts: [
      ["Status", taskState(task)],
      ["Model", task.model],
      ["Progress", taskProgress(task)],
      ["Duration", durationMs > 0 ? `${(durationMs / 1_000).toFixed(1)} s` : undefined],
      ["Tokens", tokens?.toLocaleString("en-US")],
      ["Cost", costUsd === undefined ? undefined : `$${costUsd.toFixed(4)}`],
      ["Retry", task.retry ? `${task.retry.attempt}/${task.retry.maxAttempts} · ${task.retry.errorMessage}` : undefined],
      ["Activity", task.activityAvailable ? task.currentTool : "Unavailable"],
      ["Arguments", task.currentToolArgs],
    ],
    output: task.recentOutput.map(sanitizeText),
  };
}

function cardFacts(card: GraphCard): [string, string | undefined][] {
  return [
    ["Status", STATES[card.status]],
    ["Phase", card.node.bandName],
    ["Agent", card.node.agent],
    ["Tier", card.node.tier?.toUpperCase()],
    ["Verification", card.node.verification?.status],
  ];
}

export function nativeDetail(
  card: GraphCard | undefined,
  tasks: readonly TaskCard[],
  controls: DagControls,
  scroll: UiNode,
  selected?: { id: string; reveal?: Reveal },
): UiNode {
  return h(
    "el",
    { class: "omp-herdr-dag-detail", role: "omp.herdr-dag.detail" },
    scroll,
    card
      ? h(
          "el",
          { class: "omp-herdr-dag-detail-block" },
          nativeText("detail-title", card.node.label),
          kv(cardFacts(card).map(([label, value]) => [label, value && sanitizeText(value)])),
          card.node.detail ? nativeText("body", card.node.detail) : undefined,
          card.dependencies.length
            ? h(
                "el",
                { class: "omp-herdr-dag-detail-block" },
                nativeText("section-title", "Dependencies"),
                card.dependencies.map(({ kind, node }) =>
                  h(
                    "el",
                    { key: `${kind}:${node.id}`, class: "omp-herdr-dag-related" },
                    nativeText("body", `${kind === "depends" ? "After" : "Related fix"} · ${node.label}`),
                    nativeButton("Open", () => controls.selectNode(node.id), {
                      on: selected?.id === `node:${node.id}`,
                      reveal: selected?.id === `node:${node.id}` ? selected.reveal : undefined,
                    }),
                  ),
                ),
              )
            : undefined,
        )
      : undefined,
    tasks.map((task) => {
      const { facts, output } = taskDetails(task);
      return h(
        "el",
        { key: task.id, class: "omp-herdr-dag-detail-block omp-herdr-dag-task-detail" },
        nativeText(card ? "section-title" : "detail-title", task.agent),
        task.description ? nativeText("body", task.description) : undefined,
        kv(facts.map(([label, value]) => [label, value && sanitizeText(value)])),
        output.length ? nativeText("body", output.join("\n")) : undefined,
        task.sessionFile
          ? nativeButton("Open transcript", () => controls.openTranscript(task), {
              primary: true,
              role: "omp.herdr-dag.transcript-open",
              on: selected?.id === `task:${task.id}`,
              reveal: selected?.id === `task:${task.id}` ? selected.reveal : undefined,
            })
          : undefined,
      );
    }),
  );
}

export function nativeTranscript(lines: readonly TranscriptLine[], notice: string | undefined, scroll: UiNode | undefined): UiNode {
  return h(
    "el",
    { class: "omp-herdr-dag-detail omp-herdr-dag-transcript", role: "omp.herdr-dag.transcript" },
    scroll,
    notice ? nativeText("muted", notice) : undefined,
    lines.length
      ? h("el", { tag: "pre", class: "omp-herdr-dag-transcript-body", text: lines.map(({ text }) => text).join("\n") })
      : undefined,
  );
}

interface TerminalRow {
  text: string;
  tone?: string;
  id?: string;
  open?: () => void;
  href?: string;
}

export function terminalGraph(graph: Graph, critical: boolean): TerminalRow[] {
  return graph.layers.flatMap(({ title, folded, cards }) => [
    { text: folded ? `${title}  ·  ${cards.length} finished (folded)` : title, tone: "strong" },
    ...(folded
      ? []
      : cards.map((card) => ({
          id: card.node.id,
          text: [
            `[${STATES[card.status]}] ${card.node.label}`,
            cardMeta(card),
            card.dependencies.map(({ kind, node }) => `${kind === "depends" ? "after" : "related fix"} ${node.label}`).join(", "),
            critical && card.critical ? "critical path" : undefined,
          ]
            .filter(Boolean)
            .join("  ·  "),
          tone: COLOR[card.status],
        }))),
  ]);
}

export function terminalTasks(tasks: readonly TaskCard[]): TerminalRow[] {
  return tasks.map((task) => ({
    id: task.id,
    text: [`[${taskState(task)}] ${task.description ?? task.agent}`, task.model, taskProgress(task)].filter(Boolean).join("  ·  "),
  }));
}

export function terminalDetail(
  card: GraphCard | undefined,
  tasks: readonly TaskCard[],
  controls: DagControls,
  linkedRun?: string,
): TerminalRow[] {
  const fields: TerminalRow[] = [];
  if (card) {
    fields.push({ text: card.node.label, tone: "strong" });
    for (const [key, value] of cardFacts(card)) if (value) fields.push({ text: `${key}: ${value}` });
    if (card.node.detail) fields.push({ text: card.node.detail });
    for (const { kind, node } of card.dependencies) {
      fields.push({ text: `${kind === "depends" ? "After" : "Related fix"}: ${node.label}`, tone: "muted" });
      fields.push({
        text: "Open dependency",
        id: `node:${node.id}`,
        open: () => controls.selectNode(node.id),
        href: linkedRun ? dagUrl({ runId: linkedRun, nodeId: node.id }) : undefined,
      });
    }
  }
  for (const task of tasks) {
    const { facts, output } = taskDetails(task);
    fields.push({ text: task.agent, tone: "strong" });
    if (task.description) fields.push({ text: task.description });
    for (const [key, value] of facts) if (value) fields.push({ text: `${key}: ${value}` });
    for (const text of output) fields.push({ text, tone: "muted" });
    if (task.sessionFile) fields.push({ text: "Open transcript", id: `task:${task.id}`, open: () => controls.openTranscript(task) });
  }
  return fields;
}

export function windowedTerminalRows(
  rows: readonly TerminalRow[],
  options: { width: number; capacity: number; selected?: string; followed?: string; offset?: number },
): { nodes: UiNode[]; start: number; total: number } {
  const { width, capacity, selected, followed, offset } = options;
  const lines = rows.flatMap((row) => {
    if (row.open) return [{ ...row, first: true }];
    const prefix = row.id === undefined ? "" : row.id === selected ? "› " : row.id === followed ? "* " : "  ";
    return sanitizeText(row.text)
      .split("\n")
      .flatMap((line) => wrap(line, Math.max(1, width - prefix.length)))
      .map((line, i) => ({ ...row, text: `${i === 0 ? prefix : " ".repeat(prefix.length)}${line}`, first: i === 0 }));
  });
  const anchor = followed ?? selected;
  const index = anchor ? lines.findIndex((line) => line.first && line.id === anchor) : -1;
  const start = Math.min(Math.max(0, lines.length - capacity), offset ?? Math.max(0, index - Math.floor(capacity / 2)));
  return {
    nodes: lines.slice(start, start + capacity).map((line) => {
      if (line.href) {
        return h("md", {
          text: `${line.id === selected ? "› " : ""}[${line.text}](${line.href})`,
          onSelect: (href) => {
            if (href === line.href) line.open?.();
          },
        });
      }
      if (line.open) return nativeButton(line.text, line.open, { on: line.id === selected });
      return h("text", { spans: [span(line.text, line.tone)], wrap: "none" });
    }),
    start,
    total: lines.length,
  };
}

export function nativeToolbar(
  tabs: readonly DagTab[],
  current: string | undefined,
  toggles: readonly { label: string; key: string; on: boolean; toggle: () => void }[],
  controls: DagControls,
): UiNode[] {
  return [
    h(
      "el",
      { class: "omp-herdr-dag-toolbar" },
      h(
        "el",
        { tag: "nav", class: "omp-herdr-dag-tabs", aria: "Runs" },
        tabs.map((tab) => nativeButton(tab.label, () => controls.selectTab(tab.id), { key: tab.id, on: tab.id === current })),
      ),
      nativeButton("Close", controls.close),
    ),
    h(
      "el",
      { class: "omp-herdr-dag-options" },
      toggles.map(({ label, key, on, toggle }) => nativeButton(label, toggle, { on, keys: [key], role: `omp.herdr-dag.toggle-${key}` })),
    ),
  ];
}

export function nativeDetailBar(label: string, back: () => void): UiNode {
  return h("el", { class: "omp-herdr-dag-toolbar" }, nativeButton("Back", back), nativeText("section-title", label));
}
