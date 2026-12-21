import type { ExtensionContext } from "@oh-my-pi/pi-coding-agent";
import { type KeyEvent, nativeRendering, signal } from "@oh-my-pi/pi-tui";

import type { AuditState, Finding, RoundRecord, Verdict } from "#src/ledger.ts";
import { h, kv, span } from "#src/tsp.ts";

export interface RoundTarget {
  goalId?: string;
  round?: number;
  finding?: number;
}

export function parseAuditLink(url: string): RoundTarget | undefined {
  const match = /^audit:round\/([a-zA-Z0-9_-]{1,128})\/([1-9][0-9]{0,14})(?:\/finding\/([1-9][0-9]{0,14}))?$/.exec(url);
  return match && match[0] === url
    ? { goalId: match[1], round: Number(match[2]), ...(match[3] ? { finding: Number(match[3]) } : {}) }
    : undefined;
}

const heading = (text: string) => h("text", { spans: [span(text, "strong")], wrap: "word" });
const text = (value: string) => h("text", { text: value, wrap: "word" });
const actionButton = (label: string, role: string, run: () => void) =>
  h("button", { text: label, role: `audit-goal.${role}`, onAction: run });

export function roundJson(round: object) {
  return h(
    "section",
    { key: "round-json", head: "Round JSON", collapsible: true, collapsed: true },
    h("json", { value: round }),
    h(
      "section",
      { head: "Raw source", collapsible: true, collapsed: true },
      h("code", { text: JSON.stringify(round, null, 2), lang: "json" }),
    ),
  );
}

function resolution(state: AuditState, finding: Finding): string | undefined {
  return finding.resolution ?? state.rounds.flatMap((round) => round.resolutions).find((item) => item.findingId === finding.id)?.evidence;
}

function findingFacts(state: AuditState, finding: Finding) {
  const resolved = resolution(state, finding);
  return [
    ["Severity", finding.severity],
    ["Status", resolved ? "resolved" : finding.status],
    ["Origin", finding.origin],
    ["Evidence", finding.evidence],
    ["Resolution", resolved],
  ] as const;
}

function roundFacts(round: RoundRecord, recordedVerdict: Verdict) {
  return [
    ["Verdict", recordedVerdict],
    ["Severity", `Critical ${round.critical} · Major ${round.major} · Minor ${round.minor} · Picky ${round.picky}`],
    ["Auditors", round.auditorModels.join(", ")],
    ["Coverage", round.coverage],
    ["Checks", round.checks],
  ] as const;
}

export function roundText(state: AuditState, round: RoundRecord, recordedVerdict: Verdict, finding?: Finding): string {
  const fields = finding ? findingFacts(state, finding) : roundFacts(round, recordedVerdict);
  return [
    finding ? `${finding.id} · ${finding.summary}` : `Audit round ${round.round} · ${state.target}`,
    ...fields.flatMap(([label, value]) => (value ? [`${label}: ${value}`] : [])),
    ...(finding ? [] : round.findings.map((item) => `${item.id} [${item.severity}] ${item.summary}\n${item.evidence}`)),
  ].join("\n\n");
}

export async function showAuditRound(
  ctx: ExtensionContext,
  state: AuditState,
  round: RoundRecord,
  recordedVerdict: Verdict,
  initial?: Finding,
): Promise<void> {
  const title = `Audit round ${round.round}`;
  if (ctx.mode !== "tui" || !nativeRendering()) {
    await ctx.ui.editor(`${title} (read-only)`, roundText(state, round, recordedVerdict, initial));
    return;
  }
  await ctx.ui.custom<void>(
    (_ui, _theme, _keys, done) => {
      const selected = signal(initial);
      const onKey = (key: KeyEvent): boolean => {
        if (key.id === "escape") {
          if (selected()) selected.set(undefined);
          else done();
          return true;
        }
        return false;
      };
      return h(
        "overlay",
        { role: "omp.overlay.audit-goal.round", size: "lg", modal: true, head: title, onKey },
        h("col", { gap: "sm" }, () => {
          const finding = selected();
          const nav = h(
            "row",
            { gap: "sm", wrap: true },
            finding ? actionButton("Back to findings", "back", () => selected.set(undefined)) : undefined,
            actionButton("Close", "close", done),
          );
          if (finding) {
            return [nav, heading(`${finding.id} · ${finding.summary}`), kv(findingFacts(state, finding))];
          }
          return [
            nav,
            text(state.target),
            kv(roundFacts(round, recordedVerdict)),
            heading(`Findings (${round.findings.length})`),
            ...round.findings.map((item, index) =>
              h(
                "row",
                { key: `finding-${index}`, gap: "sm", wrap: true },
                actionButton(item.id, `finding.${index}`, () => selected.set(item)),
                h("badge", { text: item.severity, tone: item.severity === "critical" ? "error" : "warning" }),
                text(item.summary),
              ),
            ),
            roundJson(round),
          ];
        }),
      );
    },
    { overlay: true },
  );
}
