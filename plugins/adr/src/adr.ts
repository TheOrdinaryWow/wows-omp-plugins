import type { ExtensionAPI, ExtensionContext } from "@oh-my-pi/pi-coding-agent";
import { findScopedSettings } from "@oh-my-pi/pi-coding-agent/config/settings";
import { magicEditSchema } from "@oh-my-pi/pi-coding-agent/edit/schemas";
import { AgentRegistry } from "@oh-my-pi/pi-coding-agent/registry/agent-registry";
import { isLocalAgentSession } from "@oh-my-pi/pi-coding-agent/session/agent-session-handle";
import { defaultLoadModeForToolName } from "@oh-my-pi/pi-coding-agent/tools/essential-tools";
import { cfgToolsCommands } from "@oh-my-pi/pi-coding-agent/tools/settings";
import { isMountableAsToolCommand } from "@oh-my-pi/pi-coding-agent/tools/tool-commands";

import { registerMessageTitles } from "#src/cards.ts";
import { registerCommands } from "#src/commands.ts";
import { loadInitialized, ordered, toRecord } from "#src/documents.ts";
import { discoverRepo } from "#src/git.ts";
import { interceptionReason } from "#src/interception.ts";
import { parseAdrLink } from "#src/links.ts";
import { PluginStatePublisher } from "#src/plugin-state.ts";
import { registerService } from "#src/service.ts";
import { AdrSession, type UiFactory } from "#src/ses.ts";
import { readUiMenu } from "#src/settings.ts";
import { adrStatus, renderInjection } from "#src/state.ts";
import { detailText, registerTools } from "#src/tools.ts";
import { createTuiUi } from "#src/ui.ts";
import { AdrVisualizer } from "#src/visualize-server.ts";

let testUiFactory: UiFactory | undefined;

/** Test-only injection; reset to undefined to restore the host UI. */
export function __setUiFactory(factory?: UiFactory): void {
  testUiFactory = factory;
}

export default function adr(pi: ExtensionAPI): void {
  const ses = new AdrSession();
  const visualizer = new AdrVisualizer();
  const uiFor: UiFactory = async (ctx) => {
    if (testUiFactory) return testUiFactory(ctx);
    // Only the terminal UI can show the fullscreen console, so other clients never read the setting.
    const uiMenu = ctx.hasUI && ctx.mode === "tui" ? await readUiMenu(ctx.cwd, (message, data) => pi.logger.warn(message, data)) : "inline";
    return createTuiUi(ctx, pi, uiMenu);
  };
  let warned = false;
  const warn = (error: unknown): void => {
    if (warned) return;
    warned = true;
    pi.logger.warn("ADR state sidecar could not be published", { error: error instanceof Error ? error.message : String(error) });
  };
  const publisher = new PluginStatePublisher("adr", warn);
  let publishing = Promise.resolve();
  /** Re-derives the sidecar from the files on disk; serialized so a slower read never overwrites a newer state. */
  const changed = (ctx: ExtensionContext): void => {
    if (ctx.agent.kind !== "main") return;
    visualizer.notify(ctx);
    const sessionId = ctx.sessionManager.getSessionId();
    const cwd = ctx.cwd;
    publishing = publishing.then(async () => {
      try {
        const model = discoverRepo(cwd) ? await loadInitialized(cwd) : null;
        publisher.publish(sessionId, model ? adrStatus(model) : null);
      } catch (error) {
        warn(error);
      }
    });
  };
  const service = registerService(pi, changed);
  let activeContext: ExtensionContext | undefined;
  let opening = false;
  async function openDestination(url: string, ctx: ExtensionContext): Promise<void> {
    const id = parseAdrLink(url);
    if (!id || !ctx.hasUI || ctx.mode !== "tui" || ctx.agent.kind !== "main" || opening) return;
    opening = true;
    const ui = createTuiUi(ctx, pi, "fullscreen");
    try {
      const model = await loadInitialized(ctx.cwd);
      if (!model?.adrs.some((doc) => doc.id === id)) throw new Error(`Unknown ADR ${id}. Run /adr list for ids.`);
      if (activeContext?.sessionManager.getSessionId() !== ctx.sessionManager.getSessionId()) return;
      await ui.menu(
        ordered(model.adrs).map((doc) => ({ record: toRecord(model.repo, doc), detail: detailText(model, doc) })),
        { selectedId: id, readOnly: true },
      );
    } catch (error) {
      ui.notify(error instanceof Error ? error.message : String(error), "error");
    } finally {
      opening = false;
    }
  }
  const openCard = (url: string) => {
    if (activeContext) void openDestination(url, activeContext);
  };
  pi.registerLinkScheme("adr");
  pi.on("link_activate", (event, ctx) => (event.scheme === "adr" ? openDestination(event.url, ctx) : undefined));
  registerTools(pi, changed, service.resolver, openCard);
  registerMessageTitles(pi, openCard);
  const commands = registerCommands(pi, ses, uiFor, changed, visualizer);

  async function rebuild(_event: unknown, ctx: ExtensionContext): Promise<void> {
    activeContext = ctx;
    ses.rebuild(ctx);
    changed(ctx);
    try {
      await commands.refresh(ctx);
    } catch (error) {
      (await uiFor(ctx)).notify(`ADR state could not be read: ${error instanceof Error ? error.message : String(error)}`, "error");
    }
  }
  pi.on("session_start", rebuild);
  pi.on("session_switch", rebuild);
  pi.on("session_branch", rebuild);
  pi.on("session_tree", rebuild);
  pi.on("session_shutdown", async () => {
    visualizer.stop();
    await publishing;
    await publisher.flush();
  });

  pi.on("tool_call", async (event, ctx) => {
    try {
      const magic =
        event.toolName === "edit" && pi.getAllTools().some((tool) => tool.name === "edit" && tool.parameters === magicEditSchema);
      let toolNames: Set<string> | undefined;
      if (event.toolName === "bash") {
        const session = AgentRegistry.global().get(ctx.agent.id)?.session;
        if (session && isLocalAgentSession(session) && session.sessionManager === ctx.sessionManager) {
          toolNames = new Set(session.getMountedToolCommandNames());
        } else {
          const settings = findScopedSettings(ctx.cwd);
          if (settings && cfgToolsCommands.get(settings)) {
            toolNames = new Set(
              pi.getActiveTools().filter((name) => isMountableAsToolCommand({ name, loadMode: defaultLoadModeForToolName(name) })),
            );
          }
        }
      }
      const reason = await interceptionReason(event.toolName, { ...event.input }, ctx.cwd, magic, toolNames);
      if (reason) return { block: true, reason };
    } catch (error) {
      return {
        block: true,
        reason: `The adr plugin could not validate this mutation and refused it: ${error instanceof Error ? error.message : String(error)}. Run adr_check.`,
      };
    }
  });

  pi.on("before_agent_start", async (event, ctx) => {
    // Subagents and external edits change files without this session's tools; resync once per turn.
    changed(ctx);
    try {
      if (!discoverRepo(ctx.cwd)) return;
      const model = await loadInitialized(ctx.cwd);
      await commands.refresh(ctx);
      if (!model) return;
      return { systemPrompt: [...event.systemPrompt, renderInjection(model)] };
    } catch (error) {
      (await uiFor(ctx)).notify(`ADR context could not be read: ${error instanceof Error ? error.message : String(error)}`, "error");
    }
  });
}

// The host cache-busts the entry and its graph; tests use the actual prepared factory.
adr.__setUiFactory = __setUiFactory;
