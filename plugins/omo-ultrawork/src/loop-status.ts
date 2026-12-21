import type { ExtensionContext, ExtensionCustomFactory } from "@oh-my-pi/pi-coding-agent";
import { createRoot, type KeyEvent, nativeRendering, signal } from "@oh-my-pi/pi-tui";
import { installNativeStylesheet } from "@oh-my-pi/pi-tui/native/stylesheets";
import { truncate, wrap } from "@oh-my-pi/pi-tui/text/width";
import type { TspTone } from "@oh-my-pi/pi-wire";

import { h, kv, span } from "#src/tsp.ts";
import { latestCapture } from "#src/ulw-loop-evidence.ts";
import type { LoopCriterion, LoopGoal, LoopState } from "#src/ulw-loop-state.ts";

export interface LoopTarget {
  runId?: string;
  goalId?: string;
  criterionId?: string;
}

export interface LoopInspection {
  state?: LoopState;
  unreadable?: string;
  fresh: ReadonlyMap<string, ReadonlySet<string>>;
  warning?: string;
  actions: readonly string[];
}

export function parseLoopLink(url: string): LoopTarget | undefined {
  const match = /^ulw:loop\/([a-zA-Z0-9_-]{1,128})(?:\/goal\/(G[0-9]{3,12})(?:\/criterion\/(C[0-9]{3,12}))?)?$/.exec(url);
  return match && match[0] === url ? { runId: match[1], goalId: match[2], criterionId: match[3] } : undefined;
}

function criterionStatus(view: LoopInspection, goal: LoopGoal, criterion: LoopCriterion): string {
  const capture = latestCapture(goal, criterion);
  if (!capture) return "pending";
  if (capture.status !== "pass") return capture.status;
  if (view.warning || goal.status === "superseded") return "pass recorded";
  if (!view.fresh.get(goal.id)?.has(criterion.id)) return "stale";
  return capture.status;
}

installNativeStylesheet(
  "omo-ultrawork-status",
  `@media (max-width: 480px) { .sf-button[data-role^="omo-ultrawork."] { min-height: 44px; min-width: 44px; } }`,
);

const TONES: Partial<Record<string, TspTone>> = {
  complete: "success",
  pass: "success",
  active: "accent",
  in_progress: "accent",
  paused: "warning",
  stopped: "warning",
  stale: "warning",
  blocked: "warning",
  unreadable: "error",
  failed: "error",
  fail: "error",
};
const statusLabel = (status: string) => status.replaceAll("_", " ");
const statusBadge = (status: string) => h("badge", { text: statusLabel(status), tone: TONES[status] ?? "muted" });
const text = (value: string, style?: string) => h("text", { spans: [span(value, style)], wrap: "word" });
const button = (label: string, role: string, run: () => void, keys?: string[]) =>
  h("button", { text: label, role: `omo-ultrawork.${role}`, size: "md", onAction: run, keys });

export function inspectionText(view: LoopInspection, goal?: LoopGoal, criterion?: LoopCriterion): string {
  const { state } = view;
  const lines = [`Ultrawork loop · ${view.unreadable ? "unreadable" : (state?.status ?? "no authorized loop")}`];
  if (view.unreadable) lines.push(view.unreadable);
  if (view.warning) lines.push(view.warning);
  if (state) {
    lines.push(state.objective);
    if (state.pauseReason) lines.push(state.pauseReason);
    for (const item of goal ? [goal] : state.goals) {
      lines.push(`${item.id} · ${statusLabel(item.status)} · ${item.title}`);
      if (goal) lines.push(item.objective);
      if (item.blockedReason) lines.push(item.blockedReason);
      for (const check of criterion ? [criterion] : item.criteria) {
        lines.push(`${check.id} · ${criterionStatus(view, item, check)} · ${check.scenario}`);
        if (!criterion) continue;
        lines.push(`Expected evidence: ${check.expectedEvidence}`);
        for (const capture of check.evidenceHistory.toReversed()) {
          lines.push(
            `${capture.status} · ${capture.capturedAt} · attempt ${capture.goalAttempt}, criterion revision ${capture.criterionRevision}`,
          );
          lines.push(capture.evidence);
          if (capture.notes) lines.push(capture.notes);
          for (const artifact of capture.artifacts) lines.push(artifact.path);
        }
      }
    }
  }
  if (view.actions.length) lines.push("Next actions", ...view.actions);
  return lines.join("\n\n");
}

export async function showLoopInspection(ctx: ExtensionContext, view: LoopInspection, target: LoopTarget): Promise<void> {
  const title = "Ultrawork loop status";
  const { state } = view;
  const goal = state?.goals.find((item) => item.id === target.goalId);
  const criterion = goal?.criteria.find((item) => item.id === target.criterionId);
  if (ctx.mode !== "tui") {
    await ctx.ui.editor(`${title} (read-only)`, inspectionText(view, goal, criterion));
    return;
  }
  const build: ExtensionCustomFactory<void> = (ui, _theme, _keys, done) => {
    const native = nativeRendering();
    const selection = signal({ goal, criterion });
    const goalList = { page: signal(0), cursor: signal(goal && state ? state.goals.indexOf(goal) : 0) };
    const criterionList = { page: signal(0), cursor: signal(criterion && goal ? goal.criteria.indexOf(criterion) : 0) };
    const evidence = { page: signal(0), cursor: signal(0) };
    let revealNonce = 0;
    const reveal = signal<number | undefined>(undefined);
    const inspectButton = (label: string, role: string, run: () => void, selected: boolean) => {
      const nonce = selected ? reveal() : undefined;
      return h("button", {
        text: label,
        role: `omo-ultrawork.${role}`,
        size: "md",
        variant: selected ? "primary" : "default",
        keys: selected ? ["enter"] : undefined,
        reveal: nonce === undefined ? undefined : { at: "nearest", n: nonce },
        onAction: run,
      });
    };
    const terminalReport = (goal?: LoopGoal, criterion?: LoopCriterion) => {
      const items = criterion ? [] : (goal?.criteria ?? state?.goals ?? []);
      const size = ui.size();
      const width = Math.max(18, size.columns - 14);
      const height = Math.max(3, size.rows - 12 - Math.min(items.length, 5));
      const lines = wrap(inspectionText(view, goal, criterion).replaceAll("\n\n", "\n"), width);
      return { width, height, lines, count: Math.max(1, Math.ceil(lines.length / height)) };
    };
    const pick = (goal: LoopGoal, criterion?: LoopCriterion) => {
      if (criterion) criterionList.cursor.set(goal.criteria.indexOf(criterion));
      else goalList.cursor.set(state?.goals.indexOf(goal) ?? 0);
      reveal.set(undefined);
      const detail = criterion ? evidence : criterionList;
      detail.page.set(0);
      detail.cursor.set(0);
      selection.set({ goal, criterion });
    };
    const back = () => {
      const { goal, criterion } = selection();
      if (goal) {
        selection.set({ goal: criterion ? goal : undefined, criterion: undefined });
        if (native) reveal.set(++revealNonce);
      } else done();
    };
    const onKey = (key: KeyEvent): boolean => {
      if (key.kind === "release") return false;
      const { goal, criterion } = selection();
      if (key.id === "escape") {
        back();
        return true;
      }
      const { page, cursor } = criterion ? evidence : goal ? criterionList : goalList;
      const items = criterion ? [] : (goal?.criteria ?? state?.goals ?? []);
      if (!native && (key.id === "pageUp" || key.id === "pageDown")) {
        const count = terminalReport(goal, criterion).count;
        page.update((value) => Math.max(0, Math.min(count - 1, value + (key.id === "pageUp" ? -1 : 1))));
        return true;
      }
      if (items.length && (key.id === "up" || key.id === "down")) {
        const next = Math.max(0, Math.min(items.length - 1, cursor() + (key.id === "up" ? -1 : 1)));
        if (next !== cursor()) {
          cursor.set(next);
          if (native) reveal.set(++revealNonce);
        }
        return true;
      }
      const item = key.id === "enter" ? items[cursor()] : undefined;
      if (!item) return false;
      if ("scenario" in item) {
        if (!goal) return false;
        pick(goal, item);
      } else pick(item);
      return true;
    };
    return h(
      "overlay",
      { size: "lg", modal: true, head: title, role: "omp.overlay.omo-ultrawork.status", onKey },
      h("col", { gap: "sm" }, () => {
        const { goal, criterion } = selection();
        const status = view.unreadable ? "unreadable" : (state?.status ?? "no authorized loop");
        if (!native) {
          const items = criterion ? [] : (goal?.criteria ?? state?.goals ?? []);
          const { page, cursor } = criterion ? evidence : goal ? criterionList : goalList;
          const { width, height, lines, count } = terminalReport(goal, criterion);
          const currentPage = Math.min(page(), count - 1);
          const start = Math.max(0, cursor() - 4);
          return [
            text(`${statusLabel(status)} · ${goal?.id ?? "Goals"}${criterion ? ` / ${criterion.id}` : ""}`, "strong"),
            ...items.slice(start, start + 5).map((item, index) => {
              const label = "scenario" in item ? item.scenario : item.title;
              return text(truncate(`${start + index === cursor() ? "›" : " "} ${item.id} ${label}`, width));
            }),
            text(lines.slice(currentPage * height, (currentPage + 1) * height).join("\n")),
            text(`${currentPage + 1}/${count} · PgUp/PgDn · Esc${items.length ? " · ↑↓ Enter to inspect" : ""}`, "muted"),
          ];
        }
        const nav = h(
          "row",
          { gap: "sm", wrap: true },
          goal ? button(criterion ? "Back to criteria" : "Back to goals", "back", back, ["escape"]) : undefined,
          button("Close", "close", done, goal ? undefined : ["escape"]),
        );
        const actions = view.actions.length
          ? h(
              "section",
              { key: "owner-actions", head: "Next actions" },
              view.actions.map((action) => text(action)),
            )
          : undefined;
        if (goal && criterion) {
          return [
            nav,
            statusBadge(criterionStatus(view, goal, criterion)),
            text(`${goal.id} / ${criterion.id} · ${criterion.scenario}`, "strong"),
            kv([
              ["Expected evidence", criterion.expectedEvidence],
              ["Revision", String(criterion.revision)],
            ]),
            text(`Evidence (${criterion.evidenceHistory.length})`, "strong"),
            ...criterion.evidenceHistory.toReversed().map((capture, index) =>
              h(
                "section",
                {
                  key: capture.id,
                  head: `${capture.status} · attempt ${capture.goalAttempt} · ${capture.capturedAt}`,
                  collapsible: true,
                  collapsed: index !== 0,
                },
                text(capture.evidence),
                kv([
                  ["Revision", String(capture.criterionRevision)],
                  ["Notes", capture.notes],
                  ["Artifacts", capture.artifacts.map((artifact) => artifact.path).join("\n")],
                ]),
              ),
            ),
          ];
        }
        if (goal) {
          const criteria = goal.criteria.map((check) => ({ check, status: criterionStatus(view, goal, check) }));
          const passed = criteria.filter(({ status }) => status === "pass").length;
          return [
            nav,
            statusBadge(goal.status),
            text(`${goal.id} · ${goal.title}`, "strong"),
            text(goal.objective),
            goal.blockedReason ? text(goal.blockedReason, "warning") : undefined,
            text(`Criteria ${passed}/${criteria.length}`, "strong"),
            ...criteria.map(({ check, status }, index) => {
              return h(
                "col",
                { key: check.id, gap: "xs" },
                h(
                  "row",
                  { gap: "sm", wrap: true },
                  inspectButton(
                    `${check.id} · Evidence`,
                    `criterion.${check.id}`,
                    () => pick(goal, check),
                    index === criterionList.cursor(),
                  ),
                  statusBadge(status),
                ),
                text(check.scenario),
              );
            }),
          ];
        }
        return [
          nav,
          statusBadge(status),
          view.unreadable ? text(view.unreadable, "error") : undefined,
          view.warning ? text(view.warning, "warning") : undefined,
          state ? text(state.objective, "strong") : undefined,
          state?.pauseReason ? text(state.pauseReason, "warning") : undefined,
          state
            ? text(`${state.goals.filter((item) => item.status === "complete").length}/${state.goals.length} goals complete`, "muted")
            : undefined,
          ...(state?.goals ?? []).map((item, index) =>
            h(
              "col",
              { key: item.id, gap: "xs" },
              h(
                "row",
                { gap: "sm", wrap: true },
                inspectButton(`Open ${item.id}`, `goal.${item.id}`, () => pick(item), index === goalList.cursor()),
                statusBadge(item.status),
              ),
              text(item.title),
            ),
          ),
          actions,
        ];
      }),
    );
  };
  let dispose: (() => void) | undefined;
  try {
    await ctx.ui.custom<void>(
      (ui, theme, keys, done) =>
        createRoot((release) => {
          dispose = release;
          return build(ui, theme, keys, done);
        }),
      { overlay: true },
    );
  } finally {
    dispose?.();
  }
}
