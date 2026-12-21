import type { UiNode } from "@oh-my-pi/pi-tui";

import { SNIPPET_KEY, type SnippetScope } from "#src/snippet.ts";
import { h, span } from "#src/tsp.ts";

export const LIST_TYPE = "wows-omp-snippets.list";

type SnippetTarget = { scope: SnippetScope; key: string };

export function snippetUrl({ scope, key }: SnippetTarget, workspaceDir: string): string {
  if (scope === "global") return `snippet:global/${key}`;
  return `snippet:workspace/${key}/${Buffer.from(workspaceDir).toString("base64url")}`;
}

export function parseSnippetUrl(url: string, workspaceDir: string): SnippetTarget | undefined {
  if (!url.startsWith("snippet:")) return;
  const [scope, key, identity, ...extra] = url.slice("snippet:".length).split("/");
  if (key === undefined || !SNIPPET_KEY.test(key) || extra.length) return;
  if (scope === "global" && identity === undefined) return { scope, key };
  if (scope === "workspace" && identity === Buffer.from(workspaceDir).toString("base64url")) return { scope, key };
}

export interface SnippetList {
  summary: string;
  items: { key: string; trigger?: string; label: string; description: string; url: string }[];
  directories?: readonly [string, string];
  problems: string[];
}

export function snippetListCard(list: SnippetList, open: (url: string) => void): UiNode {
  return h(
    "card",
    { head: "Snippets", icon: "clipboard" },
    h(
      "col",
      { gap: "sm" },
      h("text", { text: list.summary, tone: "muted", wrap: "word" }),
      list.items.map((entry) =>
        h(
          "row",
          { key: entry.url, align: "center", gap: "md" },
          h(
            "col",
            { grow: 1, shrink: 1, min: { w: 0 } },
            h("text", { spans: [span(entry.key, "strong")], truncate: "end" }),
            h("text", { text: entry.label, tone: "muted", wrap: "word" }),
            entry.trigger ? h("text", { text: entry.trigger, tone: "muted", truncate: "end" }) : undefined,
            entry.description ? h("text", { text: entry.description, wrap: "word" }) : undefined,
          ),
          h("button", {
            text: "Open",
            aria: `Open ${entry.key} (${entry.label})`,
            actions: { click: "open-snippet" },
            onAction: (act) => {
              if (act === "open-snippet") open(entry.url);
            },
          }),
        ),
      ),
      list.directories
        ? h(
            "col",
            undefined,
            h("text", { text: "No snippets yet. Create one from /snippets, or add <key>.md files:", wrap: "word" }),
            list.directories.map((path) => h("text", { key: path, text: path, title: path, truncate: "middle" })),
          )
        : undefined,
      list.problems.length
        ? h(
            "col",
            undefined,
            h("text", { spans: [span("Problems", "strong warning")] }),
            list.problems.map((problem) => h("text", { text: problem, wrap: "word" })),
          )
        : undefined,
    ),
  );
}
