import { layoutRun } from "./layout.ts";
import { type DagEdge, type DagNode, type Run, runStats, type TaskCard } from "./model.ts";

export const SOURCES = { todo: "Todo", plan: "Plan execution", atlas: "Atlas" } satisfies Record<Run["source"], string>;
export const STATES = {
  pending: "Pending",
  running: "Running",
  stalled: "Stalled",
  blocked: "Blocked",
  done: "Done",
  failed: "Failed",
  abandoned: "Abandoned",
} satisfies Record<DagNode["state"] | "stalled", string>;

export interface Dependency {
  node: DagNode;
  kind: DagEdge["kind"];
}

export interface GraphCard {
  node: DagNode;
  dependencies: Dependency[];
  tasks: TaskCard[];
  critical: boolean;
  status: keyof typeof STATES;
}

export interface GraphLayer {
  index: number;
  title: string;
  folded: boolean;
  cards: GraphCard[];
}

export interface Graph {
  layers: GraphLayer[];
  cards: Map<string, GraphCard>;
}

export function projectGraph(run: Run, tasks: readonly TaskCard[], fold: boolean, now: number): Graph {
  const layout = layoutRun(run, { foldCompleted: fold, width: Number.POSITIVE_INFINITY, now });
  const nodes = new Map(run.nodes.map((node) => [node.id, node]));
  const byTask = new Map(tasks.map((task) => [task.id, task]));
  const critical = new Set(layout.criticalPath);
  const dependencies = new Map<string, Dependency[]>();
  for (const edge of run.edges) {
    const node = nodes.get(edge.from);
    if (!node || !nodes.has(edge.to)) continue;
    const list = dependencies.get(edge.to) ?? [];
    list.push({ node, kind: edge.kind });
    dependencies.set(edge.to, list);
  }
  const cards = new Map<string, GraphCard>();
  const layers = layout.layers.flatMap((layer) => {
    const members = layer.nodes.flatMap(({ node }) => {
      if (!node) return [];
      const card: GraphCard = {
        node,
        dependencies: dependencies.get(node.id) ?? [],
        tasks: node.taskIds.flatMap((id) => byTask.get(id) ?? []),
        critical: critical.has(node.id),
        status: node.state === "running" && node.stalled ? "stalled" : node.state,
      };
      cards.set(node.id, card);
      return [card];
    });
    return members.length ? [{ index: layer.index, title: layer.bandName, folded: layer.folded, cards: members }] : [];
  });
  return { layers, cards };
}

export function projectRuns(todo: readonly Run[], atlas: Run | undefined, tasks: TaskCard[]): Run[] {
  return (atlas ? [...todo, atlas] : todo).map((original) => {
    const run = structuredClone(original);
    for (const node of run.nodes) {
      const linked = tasks.filter((task) => task.nodeId === node.id || node.taskIds.includes(task.id));
      node.taskIds = [...new Set([...node.taskIds, ...linked.map((task) => task.id)])];
      node.stalled = linked.some((task) => task.stalled);
    }
    run.stats = runStats(run, tasks);
    return run;
  });
}
