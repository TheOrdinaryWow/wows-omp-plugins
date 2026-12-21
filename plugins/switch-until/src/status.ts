import type { ExtensionContext } from "@oh-my-pi/pi-coding-agent";
import { nativeRendering } from "@oh-my-pi/pi-tui";
import { installNativeStylesheet } from "@oh-my-pi/pi-tui/native/stylesheets";

import type { ActiveUntil, Judgment, ModelSelection, UntilRecord } from "#src/state.ts";
import { h, kv, span } from "#src/tsp.ts";

const STATUS_ROLE = "omp.overlay.switch-until.status";

installNativeStylesheet(
  "switch-until-status",
  `
  .sf-overlay.ph[data-role="${STATUS_ROLE}"] .sf-ov-end > .sf-button {
    height: var(--tp-ctl, 44px);
    min-width: var(--tp-ctl, 44px);
    padding-inline: 14px;
    border-radius: var(--ctl-r-touch);
    font-size: 16px;
  }
  `,
);

type RunStatus = Pick<UntilRecord, "run" | "ended">;

export const REASONS: Record<NonNullable<UntilRecord["ended"]>, string> = {
  met: "Goal met",
  cancel: "Switch-until cancelled",
  "foreign-change": "Session model changed",
  limit: "Switch-until reached a limit",
  "turn-limit": "Switch-until reached its turn limit",
  "time-limit": "Switch-until reached its time limit",
};

const IDLE = "No switch-until is active.";
const model = (selection: ModelSelection) => `${selection.selector} (${selection.thinking ?? "default"} thinking)`;
const probability = (judgment: Judgment) => `${(judgment.probability * 100).toFixed(1)}% P(met)`;
const time = (judgment: Judgment) => new Date(judgment.at).toISOString();
const reading = (judgment: Judgment) =>
  judgment.probability > 0.5 ? "judge favored met" : judgment.probability < 0.5 ? "judge favored not met" : "judge was evenly split";

function runFields(run: ActiveUntil, ended?: RunStatus["ended"]): [string, string][] {
  const fields: [string, string][] = [
    ["Temporary model", model(run.target)],
    ["Restore model", model(run.original)],
    ["Additional context", run.context ? "present" : "none"],
    ["Judged turns", `${run.judgedTurns} of ${run.turns}`],
  ];
  if (ended) return fields;
  const elapsed = Math.max(0, Math.floor((Date.now() - run.startedAt) / 1000));
  fields.push(["Elapsed", `${Math.floor(elapsed / 3600)}h ${Math.floor((elapsed % 3600) / 60)}m ${elapsed % 60}s`]);
  return fields;
}

export function describeStatus(status: RunStatus | undefined): string {
  if (!status) return IDLE;
  const { run, ended } = status;
  const judgment = run.lastJudgment;
  return [
    ...(ended ? [`Last switch-until: ${REASONS[ended]}.`] : []),
    `Goal: ${run.goal}`,
    ...runFields(run, ended).map(([label, value]) => `${label}: ${value}`),
    `Last judgment: ${judgment ? `${probability(judgment)} at ${time(judgment)} (${reading(judgment)})` : "none yet"}`,
  ].join("\n");
}

export async function showStatus(ctx: ExtensionContext, status: RunStatus | undefined): Promise<void> {
  await ctx.ui.custom<void>(
    (_ui, _theme, _keys, done) => {
      const close = () => done(undefined);
      const handlers = {
        onKey: (key: { id: string }) => {
          if (key.id !== "escape") return false;
          close();
          return true;
        },
        onAction: (act: string) => {
          if (act === "close") close();
        },
      };
      const native = nativeRendering();
      const title = "Switch Until status";
      const judgment = status?.run.lastJudgment;
      const doneButton = h("button", { key: "end", text: "Close", actions: { click: "close" } });
      const body = status
        ? h(
            "col",
            { gap: "md" },
            h("text", { spans: [span(status.ended ? `Last run · ${REASONS[status.ended]}` : "Active run", "strong accent")] }),
            h("text", { text: status.run.goal, wrap: "word" }),
            kv(runFields(status.run, status.ended)),
            h(
              "col",
              { gap: "xs" },
              h("text", { spans: [span("Last judgment", "strong")] }),
              judgment
                ? kv([
                    ["Probability", probability(judgment)],
                    ["At", time(judgment)],
                    ["Result", reading(judgment)],
                  ])
                : h("text", { text: "None yet", tone: "muted" }),
            ),
          )
        : h("text", { text: IDLE });
      return native
        ? h("overlay", { head: title, role: STATUS_ROLE, modal: true, size: "md", ...handlers }, body, doneButton)
        : h("card", { head: title, ...handlers }, body, doneButton);
    },
    { overlay: true },
  );
}
