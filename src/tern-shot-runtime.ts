import { constants } from "node:fs";
import { access, chmod, cp, mkdir, readdir } from "node:fs/promises";
import { delimiter, dirname, join, resolve } from "node:path";

import { type Catalog, REPO_ROOT } from "@/catalog.ts";

const LAVAPIPE = "/usr/share/vulkan/icd.d/lvp_icd.json";
const PRIVATE_SHELL = `#!/bin/sh
export KITTY_BASH_INJECT="\${KITTY_BASH_INJECT:+$KITTY_BASH_INJECT }no-profile"
exec /bin/bash --noprofile --norc "$@"
`;

export type RunContext = {
  readonly cwd: string;
  readonly env: Record<string, string>;
  readonly signal: AbortSignal;
};

export async function run(argv: string[], context: RunContext, log?: string): Promise<string> {
  const signal = AbortSignal.any([context.signal, AbortSignal.timeout(120_000)]);
  signal.throwIfAborted();
  const child = Bun.spawn(argv, { cwd: context.cwd, env: context.env, stdin: "ignore", stdout: "pipe", stderr: "pipe", detached: true });
  let escalation: ReturnType<typeof setTimeout> | undefined;
  const killGroup = (name: NodeJS.Signals) => {
    try {
      process.kill(-child.pid, name);
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "ESRCH")) throw error;
    }
  };
  const stop = () => {
    killGroup("SIGTERM");
    escalation = setTimeout(() => killGroup("SIGKILL"), 1000);
  };
  signal.addEventListener("abort", stop, { once: true });
  try {
    const [code, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
    if (log) await Bun.write(log, `${stdout}${stderr}`);
    signal.throwIfAborted();
    if (code !== 0) throw new Error(`${argv[0]} ${argv[1] ?? ""} exited with status ${code}\n${stdout}${stderr}`.trimEnd());
    return stdout.trim();
  } finally {
    signal.removeEventListener("abort", stop);
    clearTimeout(escalation);
  }
}

export async function runSettledScenario(
  tern: string,
  script: string,
  staging: string,
  viewport: { width: number; height: number; scale: number },
  theme: string,
  context: RunContext,
  log: string,
): Promise<void> {
  const socket = "../tmp/tern.sock";
  const child = Bun.spawn([tern, "serve", "--control", socket, "--out", staging], {
    cwd: context.cwd,
    env: context.env,
    stdin: "ignore",
    stdout: Bun.file(log),
    stderr: Bun.file(`${log}.stderr`),
  });
  async function control(line: string): Promise<string> {
    return run([tern, "ctl", "--control", socket, line], context);
  }
  async function tree(selector: string): Promise<{ count?: number; nodes?: { text?: string; rect?: [number, number, number, number] }[] }> {
    return JSON.parse(await control(`tree ${selector}`));
  }
  async function until(condition: () => Promise<boolean>, description: string): Promise<void> {
    const deadline = performance.now() + 20_000;
    do {
      context.signal.throwIfAborted();
      if (child.exitCode !== null) throw new Error(`Tern serve exited: ${child.exitCode}`);
      if (await condition()) return;
      await Bun.sleep(100);
    } while (performance.now() < deadline);
    throw new Error(`Timed out waiting for ${description}`);
  }
  let currentStep = "starting Tern";
  try {
    await until(
      () =>
        access(join(context.cwd, socket)).then(
          () => true,
          () => false,
        ),
      "Tern control socket",
    );
    await control(`size ${viewport.width} ${viewport.height} ${viewport.scale}`);
    await control(`appearance ${theme}`);
    for (const raw of script.split("\n")) {
      const line = raw.trim();
      if (!line || line.startsWith("#")) continue;
      currentStep = line;
      const waitFor = line.match(/^(settle|settle-gone) (.+)$/);
      if (waitFor?.[2]) {
        const selector = waitFor[2];
        const expected = waitFor[1] === "settle";
        await until(async () => ((await tree(selector)).count ?? 0) > 0 === expected, line);
      } else if (line.startsWith("settle-file-line ")) {
        const [path, expected] = JSON.parse(line.slice("settle-file-line ".length)) as [string, string];
        const file = Bun.file(join(context.cwd, path));
        await until(async () => (await file.text()).split(/\r?\n/).includes(expected), line);
      } else if (line.startsWith("submit ")) {
        const command = JSON.parse(line.slice(7)) as string;
        const editor = "[data-role='omp.composer.line'] .sf-editor";
        await until(async () => ((await tree(editor)).count ?? 0) > 0, "OMP composer");
        if (((await tree(`.sf-dock.sf-folded ${editor}`)).count ?? 0) > 0) {
          await control(`click "${editor}"`);
        }
        const focused = `.sf-dock:not(.sf-folded) ${editor}.focused`;
        await until(async () => ((await tree(focused)).count ?? 0) > 0, "focused OMP composer");
        await control(`type ${JSON.stringify(command)}`);
        await until(async () => (await tree(focused)).nodes?.[0]?.text === command, "OMP command draft");
        await control("a11y click \"[data-role='omp.composer.send']\"");
      } else if (line.startsWith("tap ")) {
        const selector = line.slice(4);
        const rect = (await tree(selector)).nodes?.[0]?.rect;
        if (!rect) throw new Error(`No visible tap target: ${selector}`);
        const [x, y, width, height] = rect;
        await control(`touch tap 1 ${x + width / 2} ${y + height / 2}`);
      } else if (line === "settle") {
        await control("shot __tern-settle");
      } else {
        await control(line);
      }
    }
    for (const file of await readdir(join(staging, "serve"))) {
      if (file.startsWith("__tern-settle")) continue;
      const name = theme === "dark" ? file.replace(/\.(png|layout\.json)$/, "-dark.$1") : file;
      await cp(join(staging, "serve", file), join(staging, name));
    }
  } catch (error) {
    if (child.exitCode === null && !context.signal.aborted) {
      await control("shot __tern-failure").catch(() => {});
    }
    throw new Error(`${currentStep}: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  } finally {
    child.kill();
    await child.exited;
  }
}

async function gpuEnvironment(): Promise<Record<string, string>> {
  const { STENCIL_GPU: gpu, STENCIL_GPU_API: api, VK_DRIVER_FILES: driver } = process.env;
  if (gpu || api || driver) {
    return { ...(gpu && { STENCIL_GPU: gpu }), ...(api && { STENCIL_GPU_API: api }), ...(driver && { VK_DRIVER_FILES: driver }) };
  }
  if (process.platform !== "linux" || !(await Bun.file(LAVAPIPE).exists())) return {};
  const renderNodes = (await readdir("/dev/dri").catch(() => [])).filter((entry) => entry.startsWith("renderD"));
  const hasGpu = await Promise.any(renderNodes.map((entry) => access(join("/dev/dri", entry), constants.R_OK | constants.W_OK))).then(
    () => true,
    () => false,
  );
  return hasGpu ? {} : { STENCIL_GPU: "cpu", STENCIL_GPU_API: "vulkan", VK_DRIVER_FILES: LAVAPIPE };
}

export async function prepareRun(root: string, tern: string, omp: string, signal: AbortSignal): Promise<RunContext> {
  const cwd = join(root, "cwd");
  const dirs = {
    HOME: join(root, "home"),
    XDG_CONFIG_HOME: join(root, "config"),
    XDG_STATE_HOME: join(root, "state"),
    XDG_DATA_HOME: join(root, "data"),
    XDG_CACHE_HOME: join(root, "cache"),
    XDG_RUNTIME_DIR: join(root, "runtime"),
    TMPDIR: join(root, "tmp"),
    PI_CODING_AGENT_DIR: join(root, "omp-agent"),
    TERN_CONFIG_DIR: join(root, "tern-config"),
    STENCIL_LOG_DIR: join(root, "logs"),
  };
  await Promise.all([cwd, ...Object.values(dirs)].map((dir) => mkdir(dir, { recursive: true, mode: 0o700 })));
  const shell = join(root, "shell", "bash");
  await Bun.write(shell, PRIVATE_SHELL);
  await chmod(shell, 0o700);
  await Bun.write(join(dirs.PI_CODING_AGENT_DIR, "config.yml"), "startup:\n  quiet: true\n  checkUpdate: false\n");
  return {
    cwd,
    signal,
    env: {
      ...dirs,
      ...(await gpuEnvironment()),
      PATH: [dirname(omp), dirname(tern), dirname(process.execPath), "/usr/local/bin", "/usr/bin", "/bin"].join(delimiter),
      SHELL: shell,
      PI_CONFIG_DIR: ".omp",
      OMP_SKIP_SETUP: "1",
      LANG: "C.UTF-8",
      TZ: "UTC",
    },
  };
}

export async function installPlugins(omp: string, catalog: Catalog, names: string[], context: RunContext): Promise<Catalog["plugins"]> {
  const entries = names.map((name) => {
    const entry = catalog.plugins.find((plugin) => plugin.name === name);
    if (!entry) throw new Error(`Unknown plugin ${name}`);
    return entry;
  });
  const marketplaceName = `${catalog.name}-dev`;
  const marketplace = join(context.cwd, ".omp", "dev-marketplace");
  const manifest = join(marketplace, ".omp-plugin", "marketplace.json");
  for (const entry of entries) {
    const source = join(catalog.metadata?.pluginRoot ?? ".", entry.source);
    await cp(resolve(REPO_ROOT, source), resolve(marketplace, source), { recursive: true });
  }
  await Bun.write(manifest, JSON.stringify({ ...catalog, name: marketplaceName, plugins: entries }, null, 2));
  await run([omp, "plugin", "marketplace", "add", marketplace], context);
  for (const entry of entries) {
    await run([omp, "plugin", "install", "--force", "--scope", "project", `${entry.name}@${marketplaceName}`], context);
  }
  return entries;
}

export async function writeLauncher(omp: string, context: RunContext, persistSession: boolean, session?: string): Promise<void> {
  const quote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;
  const assignments = Object.entries(context.env).map(([key, value]) => `${key}=${quote(value)}`);
  const launcher = join(context.cwd, ".tern-shot-omp");
  const args = session ? ["--session", join(context.cwd, session)] : persistSession ? [] : ["--no-session"];
  const command = [omp, "--prepaint=off", ...args].map(quote).join(" ");
  await Bun.write(
    launcher,
    [
      "#!/bin/sh",
      "set -eu",
      `cd ${quote(context.cwd)}`,
      `exec /usr/bin/env -i ${assignments.join(" ")} \\\n  TERM="\${TERM:-xterm-256color}" TERM_PROGRAM="\${TERM_PROGRAM:-}" TERM_PROGRAM_VERSION="\${TERM_PROGRAM_VERSION:-}" \\\n  COLORTERM="\${COLORTERM:-truecolor}" ${command}`,
      "",
    ].join("\n"),
  );
  await chmod(launcher, 0o700);
}
