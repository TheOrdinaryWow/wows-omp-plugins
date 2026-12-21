export interface RoadmapDestination {
  kind: "stage" | "round" | "todo";
  id: string;
}

const LINK_PATTERN = /^roadmap:(?:stage\/(S[0-9]{2,})|round\/(R[1-9][0-9]*)|todo\/(T[0-9]{3,}))(?![\s\S])/;

export function parseRoadmapLink(url: string): RoadmapDestination | undefined {
  const match = LINK_PATTERN.exec(url);
  if (!match) return undefined;
  const [, stage, round, todo] = match;
  if (stage && /[1-9]/.test(stage)) return { kind: "stage", id: stage };
  if (round) return { kind: "round", id: round };
  if (todo && /[1-9]/.test(todo)) return { kind: "todo", id: todo };
}

export function roadmapLink({ kind, id }: RoadmapDestination): string {
  return `roadmap:${kind}/${id}`;
}

export function roadmapMarkdown(destination: RoadmapDestination): string {
  return `[${destination.id}](${roadmapLink(destination)})`;
}
