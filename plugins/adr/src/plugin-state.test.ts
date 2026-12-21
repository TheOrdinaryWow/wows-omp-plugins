import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { PluginStatePublisher, pluginStatePath } from "./plugin-state.ts";

test("version 1 snapshots carry the Tern pane only when set", async () => {
  const previousRuntime = process.env.XDG_RUNTIME_DIR;
  const previousPane = process.env.TERN_PANE;
  const runtime = await mkdtemp(join(tmpdir(), "plugin-state-test-"));
  try {
    process.env.XDG_RUNTIME_DIR = runtime;
    const errors: unknown[] = [];
    const publisher = new PluginStatePublisher("adr", (error) => errors.push(error));
    const state = { kind: "adr/status", version: 1 };
    const file = pluginStatePath("session", "adr");

    process.env.TERN_PANE = "73";
    publisher.publish("session", state);
    await publisher.flush();
    expect(JSON.parse(await readFile(file, "utf8"))).toMatchObject({ version: 1, tern: { pane: "73" }, state });

    delete process.env.TERN_PANE;
    publisher.publish("session", null);
    await publisher.flush();
    const envelope = JSON.parse(await readFile(file, "utf8"));
    expect(envelope).toMatchObject({ version: 1, state: null });
    expect(envelope).not.toHaveProperty("tern");
    expect(errors).toEqual([]);
  } finally {
    if (previousRuntime === undefined) delete process.env.XDG_RUNTIME_DIR;
    else process.env.XDG_RUNTIME_DIR = previousRuntime;
    if (previousPane === undefined) delete process.env.TERN_PANE;
    else process.env.TERN_PANE = previousPane;
    await rm(runtime, { recursive: true, force: true });
  }
});
