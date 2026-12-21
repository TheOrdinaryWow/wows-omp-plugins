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
  const command = [omp, ...args].map(quote).join(" ");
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
