import type { Model } from "@oh-my-pi/pi-ai";
import { type Effort, STANDARD_EFFORTS } from "@oh-my-pi/pi-catalog/effort";
import { clampThinkingLevelForModel, getSupportedEfforts } from "@oh-my-pi/pi-catalog/model-thinking";
import type { ThinkingLevelCeiling } from "@oh-my-pi/pi-coding-agent/thinking/levels";
import { BUILTIN_TOOL_NAMES } from "@oh-my-pi/pi-coding-agent/tools/builtin-names";
import type { ConfiguredThinkingLevel } from "@oh-my-pi/pi-coding-agent/utils/render-utils";

/** The judged difficulty of an assignment; `standard` leaves the agent's own model and thinking level in place. */
export const TASK_DIFFICULTIES = ["routine", "standard", "demanding"] as const;
export type TaskDifficulty = (typeof TASK_DIFFICULTIES)[number];

/** Difficulties a model tier can name; `standard` always runs on the agent's own model. */
export const TIER_DIFFICULTIES = ["routine", "demanding"] as const;
export type TierDifficulty = (typeof TIER_DIFFICULTIES)[number];

/** Tier selectors keyed `<agent>.<difficulty>` for one agent or `<difficulty>` for every agent. */
export type ModelTiers = ReadonlyMap<string, string>;

export interface JudgeDispatchSettings {
  routeAgent: boolean;
  judgeEffort: boolean;
  modelTiers: ModelTiers;
  minimumConfidence: number;
  includeSharedContext: boolean;
  indicator: boolean;
}

export interface RoutingCandidate {
  name: string;
  description: string;
  source: string;
  readOnly: boolean;
  spawnGrant: "none" | "unavailable" | "available";
  tools?: readonly string[];
  taggedModel?: boolean;
  /** Expanded model selectors the agent spawns with, in attempt order. */
  patterns: readonly string[];
  /** The agent definition's own thinking level, which applies when its model selector carries none. */
  thinkingLevel?: ConfiguredThinkingLevel;
}

export interface ParsedTaskRoute {
  /** `null` identifies the flat task shape; a number identifies a batch item. */
  index: number | null;
  /** The item's `task`, or its ordered `steps` as one numbered list; read only by the judge. */
  assignment: string;
  context?: string;
  /** The caller's own description of how open the problem is. */
  solutionSpace?: string;
  /** The item sets `effort` itself, so its thinking level is never stepped. */
  explicitEffort?: true;
  /** Native model approvals can depend on the original agent, so the whole route stays unchanged. */
  nativeModel?: true;
  requestedAgent?: string;
  /** Spawn label the caller supplied, if any. */
  name?: string;
}

export interface SerializedCandidate {
  name: string;
  description: string;
  source: string;
  access: "read-only" | "write-capable";
}

export interface RoutingDecision {
  kind: string;
  choice: string;
  confidence: number;
}

/** Why a re-dispatched task is raised: its child answered `ESCALATE: deep-high`, or failed after a lowered route. */
export type EscalationReason = "escalate" | "failure";

/** One thinking-level step at spawn: the level the child would have run at, and the level it runs at instead. */
export interface ThinkingStep {
  from: Effort;
  to: Effort;
}

/** A configured model tier for one route: the swap made, or why the agent's own model stays. */
export interface TierChoice {
  /** `provider/id[@upstream]` the agent's own selectors resolve to, when one does. */
  primary?: string;
  /** The tier selector as configured. */
  tier: string;
  keptReason?: string;
}

/** Accepted decisions for one route; an absent field leaves that part of the call as requested. */
export interface RouteChoice {
  agent?: string;
  agentConfidence?: number;
  /** The difficulty acted on: a confident judgment, or one forced by an escalation. */
  difficulty?: TaskDifficulty;
  difficultyConfidence?: number;
  escalation?: EscalationReason;
  thinking?: ThinkingStep;
  model?: TierChoice;
}

/** Accepted answers from one native judgment, or a difficulty an escalation forces; an absent field was not asked or not confident enough. */
export interface JudgedRoute {
  agent?: string;
  difficulty?: TaskDifficulty;
  agentConfidence?: number;
  difficultyConfidence?: number;
  /** The agent question was asked but no legal answer cleared `minimumConfidence`. */
  agentUndecided?: boolean;
  escalation?: EscalationReason;
}

/** Why a route kept its requested agent without a usable judgment. */
export type KeptReason =
  | "workflow-owned or unknown agent"
  | "user-tagged model agent"
  | "unknown default agent"
  | "native model"
  | "no alternatives"
  | "judge unavailable"
  | "judge failed"
  | "timed out";

export type RouteOutcome = JudgedRoute | KeptReason;

const DESCRIPTION_LIMIT = 320;
const MAX_ROUTING_DEADLINE_MS = 8_000;
const TOOL_CALL_SAFETY_MARGIN_MS = 1_000;
const MINIMUM_USEFUL_DEADLINE_MS = 250;

/** Fit routing safely inside OMP's scoped tool-call handler timeout. */
export function routingDeadlineMs(toolCallTimeoutMs: unknown): number | undefined {
  if (typeof toolCallTimeoutMs !== "number" || !Number.isFinite(toolCallTimeoutMs)) return undefined;
  const deadline = Math.min(MAX_ROUTING_DEADLINE_MS, Math.floor(toolCallTimeoutMs) - TOOL_CALL_SAFETY_MARGIN_MS);
  return deadline >= MINIMUM_USEFUL_DEADLINE_MS ? deadline : undefined;
}

const TIER_KEY = /^(?:[A-Za-z0-9_-]+\.)?(?:routine|demanding)$/;
const TIER_ROLE = /^@[^\s@,/:]+$/;
const TIER_MODEL = /^[^\s@,/]+\/[^\s,]+$/;

/**
 * Parse `modelTiers`: comma-separated `[<agent>.]<routine|demanding>=<selector>`
 * entries, where the selector is `@<role>` or `provider/model[:level]`. Throws on
 * any malformed or repeated entry, so a typo never half-applies.
 */
export function parseModelTiers(raw: string): ModelTiers {
  const tiers = new Map<string, string>();
  if (!raw.trim()) return tiers;
  for (const entry of raw.split(",")) {
    const trimmed = entry.trim();
    const separator = trimmed.indexOf("=");
    const key = trimmed.slice(0, separator).trim();
    const selector = trimmed.slice(separator + 1).trim();
    const validSelector = TIER_ROLE.test(selector) || (TIER_MODEL.test(selector) && !selector.startsWith("pi/"));
    if (separator < 0 || !TIER_KEY.test(key) || !validSelector || tiers.has(key)) {
      throw new Error(
        `invalid modelTiers entry ${JSON.stringify(trimmed)}; expected unique [<agent>.]<routine|demanding>=<@role or provider/model[:level]>`,
      );
    }
    tiers.set(key, selector);
  }
  return tiers;
}

/** The tier selector for an agent at a difficulty: its own entry first, then the entry for every agent. */
export function tierFor(tiers: ModelTiers, agent: string, difficulty: TaskDifficulty): string | undefined {
  if (difficulty === "standard") return undefined;
  return tiers.get(`${agent}.${difficulty}`) ?? tiers.get(difficulty);
}

export function hasTier(tiers: ModelTiers, agent: string): boolean {
  return TIER_DIFFICULTIES.some((difficulty) => tierFor(tiers, agent, difficulty) !== undefined);
}

/**
 * One supported thinking level down for routine work, one up for demanding work,
 * from the level the child would run at without any `effort`. `baseline` is that
 * level as configured: the explicit `:level` of the primary selector, else the
 * agent definition's own. Only supported reasoning depths can be stepped, with
 * the result capped by the host task effort ceiling for this model.
 */
export function thinkingStep(
  model: Model | undefined,
  baseline: ConfiguredThinkingLevel | undefined,
  difficulty: TaskDifficulty,
  ceiling: ThinkingLevelCeiling | undefined,
): ThinkingStep | undefined {
  if (!model || difficulty === "standard") return undefined;
  const requested = STANDARD_EFFORTS.find((level) => level === baseline);
  if (requested === undefined) return undefined;
  const from = clampThinkingLevelForModel(model, requested);
  if (from === undefined || from === "persistent") return undefined;
  const supported = getSupportedEfforts(model);
  const fromIndex = STANDARD_EFFORTS.indexOf(from);
  const maxEffort = typeof ceiling === "function" ? ceiling(model) : ceiling;
  const maxIndex =
    maxEffort === undefined || maxEffort === "persistent" ? STANDARD_EFFORTS.length - 1 : STANDARD_EFFORTS.indexOf(maxEffort);
  const to =
    difficulty === "demanding"
      ? STANDARD_EFFORTS.find((level, index) => index > fromIndex && index <= maxIndex && supported.includes(level))
      : STANDARD_EFFORTS.findLast((level, index) => index < fromIndex && index <= maxIndex && supported.includes(level));
  return to === undefined ? undefined : { from, to };
}

const AVAILABLE_AGENTS_HEADING = "# Available Agents";
const AGENT_HEADING_PATTERN = /^###\s+([A-Za-z0-9_-]+)(?:\s|$)/;
const AGENT_BULLET_PATTERN = /^-\s+`([A-Za-z0-9_-]+)`(?:\s|:|$)/;
const DEFAULT_AGENT_PATTERN = /^[\t ]+- Omit only for the default \(`([A-Za-z0-9_-]+)`\); NEVER name it\.[\t ]*\r?$/m;

export function parseDefaultAgent(taskDescription: string): string | undefined {
  const rosterStart = taskDescription.indexOf(AVAILABLE_AGENTS_HEADING);
  const header = rosterStart < 0 ? taskDescription : taskDescription.slice(0, rosterStart);
  return DEFAULT_AGENT_PATTERN.exec(header)?.[1];
}

/**
 * Read the spawnable agent names out of the live `task` tool description. The
 * host renders that list after applying the session's spawn policy and
 * disabled-agent settings, so it is the only authoritative legal set a plugin
 * can observe from a `tool_call` hook. An absent or unrecognized section is
 * unknown; only an explicit disabled message means an empty legal set.
 */
export function parseLegalAgentNames(taskDescription: string): string[] | undefined {
  const headingIndex = taskDescription.indexOf(AVAILABLE_AGENTS_HEADING);
  if (headingIndex < 0) return undefined;
  const names: string[] = [];
  const section = taskDescription.slice(headingIndex + AVAILABLE_AGENTS_HEADING.length);
  let disabled = false;
  for (const line of section.split("\n")) {
    if (/^#{1,2}(?:\s|$)/.test(line)) break;
    if (line.includes("Agent spawning is currently disabled.")) disabled = true;
    const name = AGENT_HEADING_PATTERN.exec(line)?.[1] ?? AGENT_BULLET_PATTERN.exec(line)?.[1];
    if (name && !names.includes(name)) names.push(name);
  }
  if (names.length) return names;
  return disabled ? [] : undefined;
}

function compactDescription(value: string): string {
  const compact = value.replace(/\s+/g, " ").trim();
  if (compact.length <= DESCRIPTION_LIMIT) return compact;
  return `${compact.slice(0, DESCRIPTION_LIMIT - 1)}…`;
}

function optionalNonEmptyString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed || undefined;
}

/** The host treats a blank string or an empty list as no per-call model. */
function substantiveModel(model: unknown): boolean {
  if (model === undefined) return false;
  if (typeof model === "string") return model.trim() !== "";
  return !Array.isArray(model) || model.length > 0;
}

function parseTaskItem(item: Record<string, unknown>): Omit<ParsedTaskRoute, "index" | "context"> | undefined {
  if ((item.task !== undefined) === (item.steps !== undefined)) return undefined;
  let assignment = optionalNonEmptyString(item.task);
  if (item.steps !== undefined) {
    const steps = Array.isArray(item.steps) ? item.steps.map(optionalNonEmptyString) : [];
    if (steps.length === 0 || steps.includes(undefined)) return undefined;
    assignment = steps.map((step, index) => `${index + 1}. ${step}`).join("\n");
  }
  if (!assignment) return undefined;
  const requestedAgent = optionalNonEmptyString(item.agent);
  if (Object.hasOwn(item, "agent") && requestedAgent === undefined) return undefined;
  const solutionSpace = optionalNonEmptyString(item.solutionSpace);
  const name = optionalNonEmptyString(item.name);
  return {
    assignment,
    ...(requestedAgent ? { requestedAgent } : {}),
    ...(solutionSpace ? { solutionSpace } : {}),
    ...(item.effort !== undefined ? { explicitEffort: true } : {}),
    ...(substantiveModel(item.model) ? { nativeModel: true } : {}),
    ...(name ? { name } : {}),
  };
}

/** Parse only valid ordinary task-tool wire shapes; malformed calls remain untouched. */
export function parseTaskInput(input: unknown): ParsedTaskRoute[] | undefined {
  if (!input || typeof input !== "object" || Array.isArray(input)) return undefined;
  const record = input as Record<string, unknown>;

  if (Object.hasOwn(record, "tasks")) {
    if (!Array.isArray(record.tasks) || record.tasks.length === 0) return undefined;
    if (Object.hasOwn(record, "task") || Object.hasOwn(record, "steps")) return undefined;
    const context = optionalNonEmptyString(record.context);
    if (!context) return undefined;

    const routes: ParsedTaskRoute[] = [];
    for (const [index, rawItem] of record.tasks.entries()) {
      if (!rawItem || typeof rawItem !== "object" || Array.isArray(rawItem)) return undefined;
      const item = parseTaskItem(rawItem as Record<string, unknown>);
      if (!item) return undefined;
      routes.push({ index, context, ...item });
    }
    return routes;
  }

  const item = parseTaskItem(record);
  if (!item) return undefined;
  const context = optionalNonEmptyString(record.context);
  return [{ index: null, ...(context ? { context } : {}), ...item }];
}

function rewriteTaskItem(item: Record<string, unknown>, route: ParsedTaskRoute, choice: RouteChoice | undefined): Record<string, unknown> {
  const agent = choice?.agent;
  return agent !== undefined && agent !== route.requestedAgent && agent !== item.agent ? { ...item, agent } : item;
}

export function rewriteTaskRoutes(
  input: Record<string, unknown>,
  routes: readonly ParsedTaskRoute[],
  choices: readonly (RouteChoice | undefined)[],
): Record<string, unknown> {
  if (routes.length !== choices.length) return input;

  const flatRoute = routes.length === 1 && routes[0]?.index === null ? routes[0] : undefined;
  if (flatRoute) return rewriteTaskItem(input, flatRoute, choices[0]);

  if (!Array.isArray(input.tasks)) return input;
  let changed = false;
  const tasks = [...input.tasks];
  for (const [routeIndex, route] of routes.entries()) {
    if (route.index === null) continue;
    const item = tasks[route.index];
    if (!item || typeof item !== "object" || Array.isArray(item)) return input;
    const rewritten = rewriteTaskItem(item as Record<string, unknown>, route, choices[routeIndex]);
    if (rewritten === item) continue;
    tasks[route.index] = rewritten;
    changed = true;
  }
  return changed ? { ...input, tasks } : input;
}

/** Produce the bounded candidate data allowed to leave the host for routing; models never reach the judge. */
export function serializeCandidate(candidate: RoutingCandidate): SerializedCandidate {
  return {
    name: candidate.name,
    description: compactDescription(candidate.description),
    source: candidate.source,
    access: candidate.readOnly ? "read-only" : "write-capable",
  };
}

/** Workflow-owned roles retain their own agent, effort, and model policy. */
const RESERVED_AGENT_PREFIX = "audit-";
const RESERVED_AGENT_NAMES: Record<string, true> = { metis: true, momus: true, oracle: true };

export function isWorkflowOwnedAgent(name: string): boolean {
  return name.startsWith(RESERVED_AGENT_PREFIX) || Object.hasOwn(RESERVED_AGENT_NAMES, name);
}

// OMP 19.3.0 tools/registry.ts, buildBuiltinToolPlan: child sessions need an explicit list for these tools.
const EXPLICIT_SUBAGENT_TOOLS: Record<string, true> = { checkpoint: true, rewind: true, manage_skill: true, learn: true };

// SDK ToolInfo does not expose defaultInactive or hidden (sdk.ts, initial tool activation).
const DEFAULT_SUBAGENT_TOOLS = (BUILTIN_TOOL_NAMES as readonly string[]).filter((tool) => !Object.hasOwn(EXPLICIT_SUBAGENT_TOOLS, tool));

/** Candidates consistent with the requested authority, or undefined when access is unresolved. */
export function routableCandidates<T extends Pick<RoutingCandidate, "name" | "readOnly" | "spawnGrant" | "taggedModel" | "tools">>(
  requestedAgent: string | undefined,
  candidates: readonly T[],
): T[] | undefined {
  if (!requestedAgent || isWorkflowOwnedAgent(requestedAgent)) return undefined;
  const requested = candidates.find((candidate) => candidate.name === requestedAgent);
  if (!requested || requested.taggedModel) return undefined;
  const requestedTools = requested.tools;
  const needsDelegation = requestedTools?.includes("task");
  const defaultToolsCoverRequest = requestedTools?.every((tool) => DEFAULT_SUBAGENT_TOOLS.includes(tool));
  return candidates.filter((candidate) => {
    if (candidate === requested) return true;
    if (candidate.taggedModel || isWorkflowOwnedAgent(candidate.name)) return false;
    if (requested.readOnly && (!candidate.readOnly || candidate.spawnGrant !== "none")) return false;
    if (needsDelegation && candidate.spawnGrant !== "available") return false;
    if (requestedTools === undefined) return true;
    const tools = candidate.tools;
    return tools === undefined ? defaultToolsCoverRequest === true : requestedTools.every((tool) => tools.includes(tool));
  });
}

/** Accept only a legal, sufficiently confident answer from a native judgment transport. */
export function acceptRoutingDecision<T extends string>(
  decision: RoutingDecision,
  legalChoices: readonly T[],
  minimumConfidence: number,
): T | undefined {
  if (decision.kind !== "native") return undefined;
  if (!Number.isFinite(decision.confidence) || decision.confidence < minimumConfidence) return undefined;
  return legalChoices.find((choice) => choice === decision.choice);
}

export interface DispatchedTaskItem {
  name?: string;
  observesOutcome?: boolean;
  route?: PendingSpawnRoute;
  allocatedId?: string;
  lowered?: boolean;
  background?: boolean;
}

/** A spawn-time change decided at `tool_call`, for the spawn of `agent` only. */
interface PendingSpawnBase {
  agent: string;
  /** `provider/id[@upstream]` the host must still resolve first for the agent, or the decision is stale. */
  primary?: string;
  difficulty: TaskDifficulty;
  note: string;
}

export type PendingSpawnRoute =
  | (PendingSpawnBase & { kind: "tier"; patterns: string[] })
  /** Give the primary selector this thinking level, recomputed at spawn from the agent's own `thinkingLevel`. */
  | (PendingSpawnBase & { kind: "thinking"; to: Effort; thinkingLevel?: ConfiguredThinkingLevel });
