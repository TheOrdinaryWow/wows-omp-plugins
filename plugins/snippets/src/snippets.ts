import type { ExtensionAPI, ExtensionContext } from "@oh-my-pi/pi-coding-agent";
import { nativeRendering } from "@oh-my-pi/pi-tui";
import { installNativeStylesheet } from "@oh-my-pi/pi-tui/native/stylesheets";

import { openSnippetLink, runSnippetCommand, type SnippetCommandDeps, snippetArgumentCompletions } from "#src/command.ts";
import { SnippetHighlights } from "#src/highlight.ts";
import { LIST_TYPE, type SnippetList, snippetListCard } from "#src/list-card.ts";
import { expandSnippets, triggerWord } from "#src/matching.ts";
import { readSnippetSettings } from "#src/settings.ts";
import { SnippetStore } from "#src/store.ts";

installNativeStylesheet(
  "snippets-picker",
  `
  .sf-picker[data-role="snippets.picker"].pv-below > .pk-sheet > .pk-body > .pk-center > .pk-pv {
    display: flex;
    overscroll-behavior: contain;
  }
  .sf-picker[data-role="snippets.picker"].ph .pk-row.sel:not(.grp) {
    box-shadow: inset 0 0 0 2px var(--accent);
  }
  .sf-picker[data-role="snippets.picker"].ph .pk-row.sel:not(.grp, .cur) {
    background-color: color-mix(in srgb, var(--accent) 12%, transparent);
  }
  `,
);

export default function snippets(pi: ExtensionAPI): void {
  pi.setLabel("Snippets");
  const highlights = new SnippetHighlights();
  const stores = new Map<string, SnippetStore>();
  const settingsWarnings = new Set<string>();
  const storeWarnings = new Map<string, Set<string>>();
  let currentStore: SnippetStore | undefined;
  let interactive: ExtensionContext | undefined;

  const warn = (ctx: ExtensionContext, content: string): void => {
    if (ctx.hasUI) ctx.ui.notify(content, "warning");
    else pi.sendMessage({ customType: "wows-omp-snippets.notice", content, display: true, attribution: "agent" });
  };

  const storeFor = (cwd: string): SnippetStore => {
    let store = stores.get(cwd);
    if (!store) {
      store = new SnippetStore({ cwd });
      stores.set(cwd, store);
    }
    currentStore = store;
    return store;
  };

  const reload = async (ctx: ExtensionContext) => {
    const store = storeFor(ctx.cwd);
    await store.load();
    const settings = await readSnippetSettings(ctx.cwd);
    highlights.update(
      ctx,
      store.active().flatMap((entry) => triggerWord(settings, entry.key) ?? []),
    );
    const session = ctx.sessionManager.getSessionId();
    if (settings.problem && !settingsWarnings.has(session)) {
      warn(ctx, settings.problem);
      settingsWarnings.add(session);
    }
    const warned = storeWarnings.get(session) ?? new Set<string>();
    storeWarnings.set(session, warned);
    for (const problem of store.problems) {
      const warning = `${problem.path}: ${problem.message}`;
      if (warned.has(warning)) continue;
      warn(ctx, warning);
      warned.add(warning);
    }
    return { store, settings };
  };

  const commandDeps = (ctx: ExtensionContext, store: SnippetStore): SnippetCommandDeps => ({
    store,
    settings: () => readSnippetSettings(ctx.cwd),
    send: (text) => pi.sendUserMessage(text),
    message: (content, details) =>
      pi.sendMessage({
        customType: details ? LIST_TYPE : "wows-omp-snippets.notice",
        content,
        details,
        display: true,
        attribution: "agent",
      }),
    changed: async () => {
      await reload(ctx);
    },
  });

  pi.registerLinkScheme("snippet");
  pi.on("link_activate", async ({ url }, ctx) => {
    await openSnippetLink(ctx, commandDeps(ctx, storeFor(ctx.cwd)), url);
  });
  pi.registerMessageRenderer<SnippetList>(LIST_TYPE, ({ details }) => {
    if (!nativeRendering() || !details) return undefined;
    return snippetListCard(details, (url) => {
      const ctx = interactive;
      if (ctx) void openSnippetLink(ctx, commandDeps(ctx, storeFor(ctx.cwd)), url);
    });
  });

  pi.on("session_start", async (_event, ctx) => {
    interactive = ctx;
    await reload(ctx);
  });
  pi.on("session_switch", async (_event, ctx) => {
    interactive = ctx;
    await reload(ctx);
  });
  pi.on("session_shutdown", () => {
    interactive = undefined;
    highlights.detach();
  });
  pi.on("input", async (event, ctx) => {
    if (event.source !== "interactive" && event.source !== "rpc") return;
    const { store, settings } = await reload(ctx);
    const expanded = expandSnippets(event.text, store.active(), settings);
    if (expanded.used.length) {
      try {
        await store.recordUse(expanded.used.map((entry) => entry.id));
      } catch (error) {
        warn(ctx, `Snippet usage could not be saved: ${error instanceof Error ? error.message : String(error)}`);
      }
      highlights.update(
        ctx,
        store.active().flatMap((entry) => triggerWord(settings, entry.key) ?? []),
      );
    }
    if (expanded.text !== event.text) return { text: expanded.text };
  });

  pi.registerCommand("snippets", {
    description: "Browse, insert, send, and manage global or workspace text snippets",
    getArgumentCompletions: (prefix) => snippetArgumentCompletions(prefix, currentStore?.entries ?? []),
    async handler(args, ctx) {
      interactive = ctx;
      const { store } = await reload(ctx);
      await runSnippetCommand(args, ctx, commandDeps(ctx, store));
    },
  });
}
