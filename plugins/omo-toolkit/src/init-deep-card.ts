import type { ToolRenderResultOptions } from "@oh-my-pi/pi-coding-agent";
import { type JSXNode, nativeRendering, type UiNode } from "@oh-my-pi/pi-tui";
import type { TspCardStatus } from "@oh-my-pi/pi-wire";

import { modelTextNodes } from "./model-text.ts";
import { h, kv, span } from "./tsp.ts";

type Args = { action?: unknown; mode?: unknown };
interface Result {
  content: ReadonlyArray<{ type: string; text?: string }>;
  details?: unknown;
  isError?: boolean;
}

function object(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
}
function word(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}
function date(value: unknown): string {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return "Not recorded";
  const time = new Date(value);
  return Number.isFinite(time.getTime()) ? time.toISOString() : "Unknown";
}
/**
 * Tern frames the body under its tool card head (the tool's label); the terminal's custom-tool box draws no head,
 * so there the body sits under an inline head naming the action.
 */
function card(args: Args | undefined, status: TspCardStatus, body: readonly JSXNode[]): UiNode | undefined {
  if (nativeRendering()) return body.length > 0 ? h("col", {}, ...body) : undefined;
  const shown = [word(args?.action), word(args?.mode)].filter(Boolean).join(" ");
  return h(
    "tool",
    {
      name: "toolkit_init_deep",
      title: "Init Deep",
      frame: "inline",
      status,
      ...(shown ? { target: shown, targetKind: "text" as const } : {}),
    },
    ...body,
  );
}

type Fact = [string, string];

function snapshotFacts(snapshot: Record<string, unknown> | undefined): Fact[] {
  if (!snapshot) return [];
  const fields: Fact[] = [];
  const mode = word(snapshot.mode);
  const sha = word(snapshot.commitSha);
  if (mode) fields.push(["Delivery", mode]);
  if (sha) fields.push(["HEAD", sha.slice(0, 12)]);
  if (typeof snapshot.fileCount === "number") fields.push(["Tracked files", String(snapshot.fileCount)]);
  if (typeof snapshot.loc === "number") fields.push(["Source lines", String(snapshot.loc)]);
  if (snapshot.timestamp !== undefined) fields.push(["Recorded", date(snapshot.timestamp)]);
  return fields;
}

function advisorFacts(details: Record<string, unknown>): Fact[] {
  const project = object(details.project);
  const global = object(details.global);
  const snapshot = object(details.snapshot);
  const suppressed = global?.declined === true || project?.declined === true || details.enabled === false;
  const fields: Fact[] = [
    [
      "Advisor",
      global?.declined === true
        ? "Disabled everywhere"
        : project?.declined === true
          ? "Disabled in this project"
          : details.enabled === false
            ? "Disabled in settings"
            : project
              ? "Not suppressed"
              : "Unknown",
    ],
    [
      "Snapshot",
      details.snapshot === null ? "Not recorded" : details.snapshot === "invalid" ? "Invalid" : snapshot ? "Recorded" : "Unknown",
    ],
    ...snapshotFacts(snapshot),
  ];
  if (typeof project?.cooldownUntil === "number" && project.cooldownUntil > 0) fields.push(["Cooldown until", date(project.cooldownUntil)]);
  const lastHead = word(project?.lastProposedHead);
  if (lastHead) fields.push(["Last proposed HEAD", lastHead.slice(0, 12)]);
  if (typeof project?.lastProposedAt === "number" && project.lastProposedAt > 0)
    fields.push(["Last proposed", date(project.lastProposedAt)]);
  return [
    ...fields,
    [
      "Recommendation",
      suppressed
        ? "Automatic advice disabled; manual init-deep remains available"
        : details.snapshot === null || details.snapshot === "invalid"
          ? "Run init-deep to establish a verified snapshot"
          : "Snapshot available; drift is evaluated by the advisor",
    ],
  ];
}

function statePaths(details: Record<string, unknown>): Fact[] {
  const paths = object(details.paths);
  return [
    ["Project", word(paths?.project)],
    ["Snapshot", word(paths?.snapshot)],
    ["Global", word(paths?.global)],
  ].flatMap(([label, value]) => (label && value ? [[label, value] satisfies Fact] : []));
}

export function advisorStatusText(details: Record<string, unknown>): string {
  return [
    "Init-deep advisor",
    ...advisorFacts(details).map(([label, value]) => `${label}: ${value}`),
    `Repository: ${word(details.root) ?? "Unknown"}`,
    ...statePaths(details).map(([label, value]) => `${label} state: ${value}`),
  ].join("\n");
}

export function advisorStatusView(details: Record<string, unknown>, expanded: boolean): UiNode {
  const native = nativeRendering();
  return h(
    "card",
    { head: [span("Init-deep advisor", "strong")], role: "omo-toolkit.advisor" },
    kv(advisorFacts(details)),
    h("section", { head: "Repository" }, h("text", { text: word(details.root), wrap: "char" })),
    h(
      "section",
      { head: "State files", collapsible: native, collapsed: native && !expanded },
      ...statePaths(details).map(([label, text]) =>
        h("col", {}, h("text", { spans: [span(label, "muted")] }), h("text", { text, wrap: "char" })),
      ),
    ),
  );
}

function pathList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((path): path is string => typeof path === "string") : [];
}

function view(result: Result, expanded: boolean, args?: Args): UiNode | undefined {
  const source = result.content.flatMap((part) => (part.type === "text" && part.text ? [part.text] : [])).join("\n\n");
  const native = nativeRendering();
  if (result.isError) {
    const message = h("text", { text: source || "Init-deep failed", wrap: "word" });
    return card(args, "error", [message]);
  }
  let details = object(result.details);
  if (!details) {
    try {
      details = object(JSON.parse(source));
    } catch {}
  }
  const status = details && "snapshot" in details ? details : undefined;
  const guidance = object(details?.guidance);
  const created = pathList(guidance?.created);
  const updated = pathList(guidance?.updated);
  const fields: Fact[] = status
    ? advisorFacts(status)
    : [...(guidance ? [["Guides authored", String(created.length + updated.length)] satisfies Fact] : []), ...snapshotFacts(details)];
  const groups = (
    [
      ["Created", created],
      ["Updated", updated],
    ] as const
  ).flatMap(([label, paths]) => (paths.length ? [h("section", { head: label }, h("text", { text: paths.join("\n"), wrap: "char" }))] : []));
  return card(args, "done", [
    fields.length ? kv(fields) : h("text", { text: "Snapshot details unavailable" }),
    status && word(status.root) ? h("section", { head: "Repository" }, h("text", { text: word(status.root), wrap: "char" })) : undefined,
    groups.length && (native || expanded)
      ? h("section", { head: "Changed paths", collapsible: native, collapsed: native }, ...groups)
      : undefined,
    expanded && source
      ? h(
          "section",
          { key: "model-text", head: [span("Model text", "muted")], collapsible: true, collapsed: nativeRendering() },
          ...modelTextNodes(source),
        )
      : undefined,
  ]);
}

export const initDeepCard = {
  renderCall(args?: Args): UiNode | undefined {
    return card(args, "running", []);
  },
  renderResult(result: Result, options: ToolRenderResultOptions, _theme: unknown, args?: Args): UiNode | undefined {
    return view(result, options.expanded, args);
  },
  mergeCallAndResult: true,
};
