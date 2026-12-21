import { SOURCES, STATES } from "./dag-projection.ts";
import { type Snapshot, sanitizeText } from "./model.ts";

export interface DagDestination {
  runId: string;
  nodeId?: string;
}

export function dagUrl({ runId, nodeId }: DagDestination): string {
  return `dag:run/${encodeURIComponent(runId)}${nodeId ? `/node/${encodeURIComponent(nodeId)}` : ""}`;
}

export function parseDagUrl(url: string): DagDestination | undefined {
  const match = /^dag:run\/([^/?#\s]+)(?:\/node\/([^/?#\s]+))?$/.exec(url);
  if (!match?.[1]) return undefined;
  try {
    const runId = decodeURIComponent(match[1]);
    const nodeId = match[2] === undefined ? undefined : decodeURIComponent(match[2]);
    const todo = /^todo:[\w-]+:([1-9]\d*)$/.exec(runId);
    const atlas = /^atlas:[\w.-]+$/.test(runId);
    if (!todo && !atlas) return undefined;
    if (nodeId) {
      const node = /^todo:([1-9]\d*):\d+:[a-f0-9]{10}$/.exec(nodeId);
      if (!(todo ? node?.[1] === todo[1] : /^atlas:[\w.-]+$/.test(nodeId))) return undefined;
    }
    const destination = nodeId ? { runId, nodeId } : { runId };
    return dagUrl(destination) === url ? destination : undefined;
  } catch (error) {
    if (error instanceof URIError) return undefined;
    throw error;
  }
}

export function dagSummary(snapshot: Snapshot | undefined): string {
  const runs = snapshot?.runs ?? [];
  const tasks = snapshot?.tasks ?? [];
  if (!runs.length && !tasks.length) return "No todo, plan, Atlas or child task activity in this session.";
  const lines = runs.flatMap((run) => [
    `${SOURCES[run.source]} · ${sanitizeText(run.title)} · ${run.stats.done}/${run.stats.total} done`,
    ...run.nodes.map(
      (node) => `  [${STATES[node.stalled && node.state === "running" ? "stalled" : node.state]}] ${sanitizeText(node.label)}`,
    ),
  ]);
  if (tasks.length)
    lines.push("Child tasks", ...tasks.map((task) => `  [${task.stalled ? "stalled" : task.status}] ${sanitizeText(task.agent)}`));
  return lines.join("\n");
}
