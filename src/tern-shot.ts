import { cp, mkdir, mkdtemp, readdir, realpath, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join, relative, resolve, sep } from "node:path";
import { parseArgs } from "node:util";

import { REPO_ROOT, readCatalog } from "@/catalog.ts";

import { installPlugins, prepareRun, run, runSettledScenario, writeLauncher } from "./tern-shot-runtime.ts";

const USAGE = `Usage: bun run tern:shot <plugin> [scenario...] [--device desktop|phone|both] [--out DIR] [--keep] [--omp PATH]

Requires Tern 1.0.1-compatible tooling and an installed omp. Without --omp it uses
the first omp on PATH outside node_modules/.bin: the package-local npm build cannot
load plugins that import @oh-my-pi/pi-natives (adr, roadmap, find-console). With no scenario names, runs all
<name>.scenario files in tern-scenarios/<plugin>/. Optional <name>.desktop.scenario
and <name>.phone.scenario files add steps after the shared scenario on that device.
Use Tern commands such as run "/snippets", type "/roadmap", click
"[data-role='omp.composer.send']", settle SELECTOR after a touch or click
that mounts an asynchronous custom view, and shot NAME. Scenarios using settle
run through Tern's live headless control server and wait for a visible selector.
Use settle-gone SELECTOR to wait until the selector has no visible matches.
Use settle-file-line ["path", "line"] to wait for a line in a scratch workspace file.
Use submit "/command args" to type into the native composer and press its send control.
Use tap SELECTOR to send a touch at the center of a visible element.
A comment '# expect-layout PATH' after a shot requires a visible element
whose layout path contains PATH.
Use '# expect-layout 44x44 PATH' to also check a minimum visible size in CSS pixels.
Optional <name>.fixtures/ overlays the scratch root (e.g. cwd/ or omp-agent/).
Set fixtures in <name>.json to reuse another fixture stem in the same directory.
If cwd/.tern-shot-seed exists in that overlay, it runs with bash and the
isolated environment after installing plugins and before starting OMP.
Optional <name>.json accepts plugins (additional catalog names), readyText
(text in the native surface's main region, default: No default model selected),
and persistSession (true to keep session data inside the scratch root during a
run), or session (an existing session file relative to the scratch cwd, implies
persistence). For sessions with a model, set startup.quiet to false and use
readyText "omp" to wait for the welcome card.
Scenarios that need model replies are out of scope. --keep uses a unique scratch
path and retains those files for inspection after all processes have exited.
--out selects a fresh capture root (default: .tern-shots).
Ordinary runs give displayed paths a stable prefix per checkout and plugin.`;
const SHOT_NAME = /^shot\s+(?:"([\w.-]+)"|([\w.-]+))(?:\s+#.*)?$/;
const SCENARIO_NAME = /^[a-z0-9][a-z0-9_-]*$/;
const DEVICES = {
  desktop: { width: 1000, height: 760, scale: 1, setup: "" },
  phone: { width: 390, height: 844, scale: 2, setup: "phone\nhome-indicator 34\n" },
};

function installedOmp(): string | null {
  const dirs = (process.env.PATH ?? "").split(delimiter).filter((dir) => !dir.endsWith(`${sep}node_modules${sep}.bin`));
  return Bun.which("omp", { PATH: dirs.join(delimiter) });
}

async function optionalText(filename: string): Promise<string> {
  const file = Bun.file(filename);
  return (await file.exists()) ? file.text() : "";
}

async function readScenario(directory: string, name: string) {
  const source = join(directory, `${name}.scenario`);
  const text = await Bun.file(source).text();
  if (!text.trim()) throw new Error(`Empty scenario ${relative(REPO_ROOT, source)}`);
  const metadataFile = join(directory, `${name}.json`);
  const metadata = await optionalText(metadataFile);
  const config: unknown = metadata ? JSON.parse(metadata) : {};
  if (
    !config ||
    typeof config !== "object" ||
    ("plugins" in config && (!Array.isArray(config.plugins) || !config.plugins.every((value: unknown) => typeof value === "string"))) ||
    ("fixtures" in config && (typeof config.fixtures !== "string" || !SCENARIO_NAME.test(config.fixtures))) ||
    ("persistSession" in config && typeof config.persistSession !== "boolean") ||
    ("session" in config &&
      (typeof config.session !== "string" ||
        !config.session.trim() ||
        config.session.startsWith("/") ||
        config.session.split("/").includes(".."))) ||
    ("readyText" in config && (typeof config.readyText !== "string" || !config.readyText.trim() || /[\r\n]/.test(config.readyText)))
  ) {
    throw new Error(`Invalid scenario metadata in ${relative(REPO_ROOT, metadataFile)}`);
  }
  const plugins: string[] = "plugins" in config && Array.isArray(config.plugins) ? config.plugins : [];
  const readyText = "readyText" in config && typeof config.readyText === "string" ? config.readyText : "No default model selected";
  const session = "session" in config && typeof config.session === "string" ? config.session : undefined;
  const fixtures = "fixtures" in config && typeof config.fixtures === "string" ? config.fixtures : name;
  return {
    name,
    text,
    plugins,
    readyText,
    session,
    fixtures,
    persistSession: "persistSession" in config && config.persistSession === true,
  };
}

async function makeScratch(plugin: string, keep: boolean): Promise<string> {
  const temp = await realpath(tmpdir());
  const stem = `tern-shot-${process.getuid?.() ?? "user"}-${Bun.hash(REPO_ROOT).toString(36)}-${plugin}`;
  if (keep) return mkdtemp(join(temp, `${stem}-`));
  const scratch = join(temp, stem);
  try {
    await mkdir(scratch, { mode: 0o700 });
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "EEXIST")) throw error;
    throw new Error(`Scratch directory already exists: ${scratch}. See --keep to run separately.`, { cause: error });
  }
  return scratch;
}

async function seedFixtures(directory: string, name: string, root: string): Promise<void> {
  const fixtures = join(directory, `${name}.fixtures`);
  try {
    await cp(fixtures, root, { recursive: true });
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
  }
}

async function publishCaptures(staging: string, output: string, script: string, theme: string): Promise<string[]> {
  const shots = new Map<string, string[]>();
  let checks: string[] | undefined;
  for (const line of script.split("\n").map((line) => line.trim())) {
    const match = line.match(SHOT_NAME);
    const name = match?.[1] ?? match?.[2];
    if (name) {
      const stem = theme === "dark" ? `${name}-dark` : name;
      if (shots.has(stem)) throw new Error(`Duplicate shot ${name}`);
      checks = [];
      shots.set(stem, checks);
    } else if (line.startsWith("# expect-layout ")) {
      if (!checks) throw new Error("expect-layout must follow a shot");
      checks.push(line.slice("# expect-layout ".length));
    }
  }
  if (!shots.size) throw new Error("Scenario has no captures. Add a shot NAME step.");
  const captures: string[] = [];
  for (const [stem, checks] of shots) {
    const image = `${stem}.png`;
    const layout = `${stem}.layout.json`;
    const layoutFile = Bun.file(join(staging, layout));
    if (!(await layoutFile.exists()) || !(await Bun.file(join(staging, image)).exists())) throw new Error(`Missing capture ${stem}`);
    if (checks.length) {
      const data = (await layoutFile.json()) as {
        viewport: { width: number; height: number };
        elements: { path: string; visible: boolean; rect: [number, number, number, number] }[];
      };
      for (const check of checks) {
        const size = /^(\d+)x(\d+) (.+)$/.exec(check);
        const fragment = size?.[3] ?? check;
        const minWidth = size ? Number(size[1]) : 0;
        const minHeight = size ? Number(size[2]) : 0;
        const visible = data.elements.some(({ path, visible, rect: [x, y, width, height] }) => {
          if (!visible || !path.includes(fragment)) return false;
          const visibleWidth = Math.min(x + width, data.viewport.width) - Math.max(x, 0);
          const visibleHeight = Math.min(y + height, data.viewport.height) - Math.max(y, 0);
          return visibleWidth > 0 && visibleHeight > 0 && visibleWidth >= minWidth && visibleHeight >= minHeight;
        });
        if (!visible) {
          throw new Error(`${layout} is missing a visible element matching ${check}`);
        }
      }
    }
    captures.push(image, layout);
  }
  for (const file of captures) {
    await cp(join(staging, file), join(output, file));
    console.log(relative(REPO_ROOT, join(output, file)));
  }
  return captures;
}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    args: process.argv.slice(2),
    allowPositionals: true,
    options: {
      device: { type: "string", default: "both" },
      keep: { type: "boolean" },
      omp: { type: "string" },
      out: { type: "string" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.help) {
    console.log(USAGE);
    return;
  }
  const [plugin, ...requested] = positionals;
  if (!plugin) throw new Error(USAGE);
  const device = values.device;
  if (device !== "desktop" && device !== "phone" && device !== "both")
    throw new Error(`Invalid device ${device}. Use desktop, phone, or both.`);
  const devices: (keyof typeof DEVICES)[] = device === "both" ? ["desktop", "phone"] : [device];
  const catalog = await readCatalog();
  if (!catalog.plugins.some((entry) => entry.name === plugin)) throw new Error(`Unknown plugin ${plugin}`);
  const directory = join(REPO_ROOT, "tern-scenarios", plugin);
  const names = requested.length
    ? requested
    : (await readdir(directory))
        .flatMap((file) => {
          const name = file.match(/^([a-z0-9][a-z0-9_-]*)\.scenario$/)?.[1];
          return name ? [name] : [];
        })
        .sort();
  const scenarios = await Promise.all(
    [...new Set(names)].map((name) => {
      if (!SCENARIO_NAME.test(name)) throw new Error(`Invalid scenario name ${name}`);
      return readScenario(directory, name);
    }),
  );
  if (!scenarios.length) throw new Error(`No scenarios for ${plugin}`);
  const tern = Bun.which("tern");
  const omp = values.omp ? Bun.which(resolve(values.omp)) : installedOmp();
  if (!tern || !omp) throw new Error(`Executable not found: ${!tern ? "tern" : (values.omp ?? "omp")}`);
  const scratch = await makeScratch(plugin, values.keep ?? false);
  const outputRoot = values.out ? resolve(values.out) : join(REPO_ROOT, ".tern-shots");
  const failures: string[] = [];
  const abort = new AbortController();
  const stop = (signal: NodeJS.Signals) => abort.abort(new Error(`Interrupted (${signal})`));
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);

  try {
    const base = await prepareRun(join(scratch, "versions"), tern, omp, abort.signal);
    const [ternVersion, ompVersion, revision] = await Promise.all([
      run([tern, "--version"], base),
      run([omp, "--version"], base),
      run(["git", "rev-parse", "HEAD"], { ...base, cwd: REPO_ROOT }),
    ]);
    console.log(`${ternVersion} / ${ompVersion}`);
    for (const scenario of scenarios) {
      for (const device of devices) {
        const viewport = DEVICES[device];
        const deviceSteps = await optionalText(join(directory, `${scenario.name}.${device}.scenario`));
        const output = join(outputRoot, plugin, scenario.name, device);
        await mkdir(output, { recursive: true });
        for (const theme of ["light", "dark"]) {
          abort.signal.throwIfAborted();
          const started = performance.now();
          const root = join(scratch, scenario.name, device, theme);
          const size = `${viewport.width}x${viewport.height}@${viewport.scale}`;
          const script = `reduce-motion on\nready\nrun "./.tern-shot-omp"\nplugins expect ${JSON.stringify(scenario.readyText)}\n${viewport.setup}${scenario.text}\n${deviceSteps}`;
          const staging = join(root, "shots");
          const log = join(output, `tern-${theme}.log`);
          const manifest = { ternVersion, ompVersion, revision, device, size, theme, script };
          try {
            const context = await prepareRun(root, tern, omp, abort.signal);
            await seedFixtures(directory, scenario.fixtures, root);
            const plugins = await installPlugins(omp, catalog, [...new Set([plugin, ...scenario.plugins])], context);
            const seed = join(context.cwd, ".tern-shot-seed");
            if (await Bun.file(seed).exists()) await run(["/bin/bash", seed], context, join(output, `seed-${theme}.log`));
            await writeLauncher(omp, context, scenario.persistSession, scenario.session);
            await mkdir(staging);
            if (/^\s*(?:settle|settle-gone|settle-file-line|submit|tap)(?:\s|$)/m.test(script)) {
              await runSettledScenario(tern, script, staging, viewport, theme, context, log);
            } else {
              const scriptFile = join(root, `${scenario.name}.txt`);
              await Bun.write(scriptFile, script);
              await run([tern, "shot", scriptFile, "--out", staging, "--flat", "--size", size, "--theme", theme], context, log);
            }
            const captures = await publishCaptures(staging, output, script, theme);
            await Bun.write(
              join(output, `manifest-${theme}.json`),
              `${JSON.stringify({ ...manifest, plugins, elapsedMs: Math.round(performance.now() - started), captures }, null, 2)}\n`,
            );
          } catch (error) {
            abort.signal.throwIfAborted();
            const message = error instanceof Error ? error.message : String(error);
            const label = `${scenario.name}/${device}/${theme}`;
            console.error(`${label}: ${message}`);
            failures.push(label);
            const evidence = join(output, `failure-${theme}`);
            if (await stat(staging).catch(() => undefined)) await cp(staging, evidence, { recursive: true });
            await Bun.write(join(evidence, "failure.json"), `${JSON.stringify({ ...manifest, error: message }, null, 2)}\n`);
          } finally {
            if (!values.keep) await rm(root, { recursive: true, force: true });
          }
        }
      }
    }
    if (failures.length) throw new Error(`Failed captures: ${failures.join(", ")}`);
  } finally {
    process.off("SIGTERM", stop);
    process.off("SIGINT", stop);
    if (values.keep) console.log(`Scratch files: ${scratch}`);
    else await rm(scratch, { recursive: true, force: true });
  }
}

try {
  await main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
