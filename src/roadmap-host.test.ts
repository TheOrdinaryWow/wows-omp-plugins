import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { hostShimPreloads } from "./test-host-shims.ts";

const CHILD_ENV = "ROADMAP_HOST_CHECK";
const THIS_FILE = fileURLToPath(import.meta.url);
const ENTRY = fileURLToPath(new URL("../plugins/roadmap/src/roadmap.ts", import.meta.url));
const ADR_ENTRY = fileURLToPath(new URL("../plugins/adr/src/adr.ts", import.meta.url));

async function hostCheck(root: string): Promise<void> {
  // Host paths are initialized at import time, after the child has its isolated HOME.
  const { createAgentSession, initTheme, SessionManager } = await import("@oh-my-pi/pi-coding-agent");
  const { Settings } = await import("@oh-my-pi/pi-coding-agent/config/settings");
  const { initializeExtensions } = await import("@oh-my-pi/pi-coding-agent/modes/runtime-init");
  initTheme();
  const { session, extensionsResult } = await createAgentSession({
    cwd: root,
    agentDir: join(root, "agent"),
    sessionManager: SessionManager.create(root, join(root, "sessions")),
    settings: Settings.isolated({ "tools.approvalMode": "yolo", "autolearn.enabled": false }),
    toolNames: [],
    additionalExtensionPaths: [ENTRY, ADR_ENTRY],
    disableExtensionDiscovery: true,
    enableMCP: false,
    enableLsp: false,
    enableIrc: false,
    skipPythonPreflight: true,
    cacheWarming: "off",
    skills: [],
    rules: [],
    contextFiles: [],
    promptTemplates: [],
    slashCommands: [],
  });
  try {
    await initializeExtensions(session, {
      reportSendError: (_action, error) => {
        throw error;
      },
      reportRuntimeError: (error) => {
        throw new Error(error.error);
      },
    });
    assert.deepEqual(extensionsResult.errors, []);
    const status = session.getToolByName("roadmap_status");
    assert(status, "Explicit extension path must register roadmap_status through the real loader.");
    const result = await status.execute("roadmap-host-status", {});
    assert(result.details && typeof result.details === "object" && "ok" in result.details);
    assert.equal(result.details.ok, false);
    assert.match(result.content.map((part) => (part.type === "text" ? part.text : "")).join("\n"), /not initialized/);
    const loaded = extensionsResult.preparedExtensions?.find((extension) => extension.resolvedPath === ENTRY)?.factory;
    assert(loaded && "discoverRepo" in loaded && typeof loaded.discoverRepo === "function");
    assert.deepEqual(loaded.discoverRepo(root), { repoRoot: root, commonDir: join(root, ".git") });
    console.log("ROADMAP_HOST_OK roadmap_status discoverRepo; host helpers loaded without fallback");
  } finally {
    await session.dispose();
  }
}

if (process.env[CHILD_ENV]) {
  await hostCheck(process.env.ROADMAP_HOST_ROOT as string);
} else {
  // This file also runs as a plain Bun child, where importing bun:test is invalid.
  const { expect, test } = await import("bun:test");

  test("real SDK extension loader resolves all roadmap host helpers", async () => {
    const root = await mkdtemp(join(tmpdir(), "roadmap-host-"));
    try {
      const cwd = join(root, "cwd");
      await mkdir(cwd);
      const git = Bun.spawn(["git", "init", "--quiet", cwd], { stdout: "pipe", stderr: "pipe" });
      const gitError = await new Response(git.stderr).text();
      expect(await git.exited, gitError).toBe(0);
      const child = Bun.spawn([process.execPath, ...hostShimPreloads, THIS_FILE], {
        cwd,
        env: { ...process.env, [CHILD_ENV]: "1", ROADMAP_HOST_ROOT: cwd, HOME: root, PI_CODING_AGENT_DIR: join(root, "agent") },
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, code] = await Promise.all([
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
        child.exited,
      ]);
      expect(code, `${stdout}\n${stderr}`).toBe(0);
      expect(stdout).toContain("ROADMAP_HOST_OK");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 60_000);
}
