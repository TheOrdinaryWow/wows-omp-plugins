// Load the source shims before the 19.8 SDK installs a resolver that redirects their imports back to themselves.
const hostRoot = new URL("../extensibility/", import.meta.resolve("@oh-my-pi/pi-coding-agent/config/settings"));
const hostShims = ["legacy-pi-ai-shim.ts", "legacy-pi-coding-agent-shim.ts"].map((name) => new URL(name, hostRoot).href);

export const hostShimPreloads = hostShims.map((shim) => `--preload=${shim}`);

export async function prepareHostShims(): Promise<void> {
  for (const shim of hostShims) await import(shim);
}
