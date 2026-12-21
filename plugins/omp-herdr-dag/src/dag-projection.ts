import { type Run, runStats, type TaskCard } from "./model.ts";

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
