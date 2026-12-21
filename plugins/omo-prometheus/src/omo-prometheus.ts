/** Prometheus plans through native approval; Atlas executes shared approved plans. */
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

import type { AgentSession, ExtensionAPI, ExtensionCommandContext, ExtensionContext } from "@oh-my-pi/pi-coding-agent";
import { getPluginSettings } from "@oh-my-pi/pi-coding-agent/extensibility/plugins";
import { resolveLocalUrlToPath } from "@oh-my-pi/pi-coding-agent/internal-urls/local-protocol";
import { type ResolvedApprovedPlan, resolveApprovedPlan } from "@oh-my-pi/pi-coding-agent/plan-mode/approved-plan";
import { listPlanFiles, readPlanFile } from "@oh-my-pi/pi-coding-agent/plan-mode/plan-files";
import { cfgPlanEnabled } from "@oh-my-pi/pi-coding-agent/plan-mode/settings";
import { AgentRegistry } from "@oh-my-pi/pi-coding-agent/registry/agent-registry";
import { isLocalAgentSession } from "@oh-my-pi/pi-coding-agent/session/agent-session-handle";
import { discoverAgents } from "@oh-my-pi/pi-coding-agent/task/discovery";
import { cfgTaskIsolationEnabled } from "@oh-my-pi/pi-coding-agent/task/settings";
import { TASK_SUBAGENT_LIFECYCLE_CHANNEL } from "@oh-my-pi/pi-coding-agent/task/types";
import { isTodoPhase, USER_TODO_EDIT_CUSTOM_TYPE } from "@oh-my-pi/pi-coding-agent/tools/todo";
import { createRoot } from "@oh-my-pi/pi-tui";
import { isRecord } from "@oh-my-pi/pi-utils";

import { copyPlanReviews, PlanReviews, planReviewBindings, readPlanReviews } from "#src/plan-reviews.ts";

import { AdrContract } from "./adr-contract.ts";
import { parseLegalAgentNames } from "./agents.ts";
import { ATLAS_ASSET, loadPromptAsset, loadRequiredPromptAssets, SKILL_ASSET } from "./assets.ts";
import { runAtlasGit } from "./atlas-git.ts";
import { type AtlasDestination, parseAtlasLink } from "./atlas-links.ts";
import { AtlasLive } from "./atlas-live.ts";
import {
  type AtlasFilter,
  AtlasMenu,
  type AtlasMenuAction,
  AtlasPlanView,
  type AtlasPlanViewAction,
  type AtlasPlanViewMode,
  atlasPlanList,
  atlasPlanText,
  dispatchBlock,
  formatTime,
} from "./atlas-menu.ts";
import { AtlasPlanReferences, atlasPlanUrl } from "./atlas-plan-url.ts";
import { applyAtlasModel, exposeAtlasApprovalTier, registerAtlasModelRole, restoreApprovalTiers } from "./atlas-role.ts";
import { findPlanSessions } from "./atlas-sessions.ts";
import { type AtlasPlan, type AtlasPlanDetail, AtlasStore, deliveryResult, gateResults } from "./atlas-store.ts";
import { retitleForAtlas } from "./atlas-title.ts";
import { atlasTodoRefreshCall, mergeAtlasTodos, syncAtlasTodos } from "./atlas-todo.ts";
import { atlasStatusWidget, atlasWidgetLines } from "./atlas-widget.ts";
import {
  amendDecision,
  DEFAULT_DECISION_SETTINGS,
  type DecisionSettings,
  decide,
  deleteDecision,
  exitEarlyDecision,
  oneLine,
  parseDecisionSettings,
  releaseDecision,
  resolveDiverging,
  retryDecision,
  type Settled,
  settle,
  settledBySetting,
  withoutAutoApproval,
} from "./decision-dialog.ts";
import { ChildEvidence, gateOutputSchema, parseGateOutput, parseVerifyOutput, verifyOutputSchema } from "./evidence.ts";
import { collectComplianceEvidence, isGitWorkTree } from "./git-evidence.ts";
import { HerdrDagContract } from "./herdr-dag-contract.ts";
import { forceBranchMerge, restoreIsolationMerge } from "./isolation-merge.ts";
import {
  addDeferredFinding,
  addDiscoveredRow,
  addFixRow,
  amendAcceptance,
  assertRetryAvailable,
  automaticRetryGrants,
  chargeSupersededFailures,
  checkAmendment,
  currentAttempt,
  type ExecutionLedger,
  effectiveAcceptance,
  effectiveTimeLimitHours,
  type FailedOutcome,
  type FailureClass,
  grantRetry,
  haltRow,
  isComplete,
  type LedgerItem,
  ledgerRows,
  movableRows,
  nextDispatchable,
  type ParsedPlan,
  parsePlanChecklist,
  parseTimeLimit,
  planDigest,
  recordFailure,
  recordReceipt,
  recordVerification,
  refreshDispatchAgents,
  renderLedgerSummary,
  renderOwnerRulings,
  reopenRow,
  retryWindow,
  startRow,
  startVerification,
  triageFinding,
  untriagedFindings,
} from "./ledger.ts";
import { writeLedgerAtomic } from "./ledger-store.ts";
import { PluginStatePublisher } from "./plugin-state.ts";
import { prometheusState } from "./prometheus-state.ts";
import {
  type AtlasCompleted,
  checkRoadmapCriteria,
  isRoadmapStage,
  RoadmapContract,
  type RoadmapStage,
  type RoadmapStageAnswer,
} from "./roadmap-contract.ts";
import { forceStructuredResults, restoreStructuredResults } from "./structured-results.ts";
import { DEFAULT_TIER_JUDGE_SETTINGS, parseTierJudgeSettings, resolveTierJudge, TierJudge, type TierJudgeSettings } from "./tier-judge.ts";
import {
  activateCard,
  gitCard,
  ledgerCard,
  ledgerCardRow,
  ledgerProgress,
  registerMessageTitle,
  releaseCard,
  rowSummary,
} from "./tool-cards.ts";
import {
  ATLAS_USAGE,
  type AtlasCompletionPlan,
  assignedRowIds,
  atlasArgumentCompletions,
  BLOCKED_TOOL_NOTICE,
  blockedToolMessage,
  canonicalPlanPath,
  carriesAtlasAssignment,
  DEFAULT_REVIEW_ROUND_LIMIT,
  EXECUTION_PREAMBLE,
  EXECUTION_START_NOTICE,
  executionBlockReason,
  executionToolSourceBlockReason,
  inlinesApprovedPlan,
  isApprovedPlanHandoff,
  isPlanReviewDispatch,
  OPT_IN_ADDENDUM,
  PLANNING_PREAMBLE,
  PLUGIN_OWNED_TOOLS,
  parseAtlasCommand,
  parseAtlasSubcommand,
  parsePrometheusCommand,
  parseReviewRoundLimit,
  planReferencesMatch,
  prometheusArtifactUrl,
  proposedPlanPathFromToolResult,
  researchSpawnBlockReason,
  type TrustedToolSources,
  taskSpawnBlockReason,
  trustedToolFamily,
} from "./workflow.ts";

const ACTIVATE_TOOL = "prometheus_activate";
const RELEASE_TOOL = "atlas_release";
const LEDGER_TOOL = "atlas_ledger";
const GIT_TOOL = "atlas_git";
const STANDARD_PLANNING_CHOICE = "Standard planning: stay in OMP's plan mode";
const PROMETHEUS_PLANNING_CHOICE = "Prometheus: interview, gap analysis and plan review, then Atlas executes the approved plan";
const STATE_ENTRY = "wows-omp-omo-prometheus.state";
const COMMAND_STATUS_TYPE = "wows-omp-omo-prometheus.command-status";
const ATLAS_START_TYPE = "wows-omp-omo-prometheus.atlas-start";
const PLANNING_CONTEXT_TYPE = "wows-omp-omo-prometheus.planning-context";
const EXECUTION_CONTEXT_TYPE = "wows-omp-omo-prometheus.execution-context";
const NATIVE_PLAN_CONTEXT_TYPE = "plan-mode-context";
const WORKFLOW_CONTEXT_TYPES: ReadonlySet<string> = new Set([NATIVE_PLAN_CONTEXT_TYPE, PLANNING_CONTEXT_TYPE, EXECUTION_CONTEXT_TYPE]);
const BLOCK_NOTICE_BURST_MS = 5_000;
const PLAN_MODE_DISABLED =
  "Prometheus needs OMP plan mode, which is turned off in settings. Enable plan mode (plan.enabled), then run /prometheus again.";
const RUNTIME_SOURCE_PATH = fileURLToPath(import.meta.url);
const DEFAULT_PLAN_REFERENCE = "local://PLAN.md";
const PACKAGE_NAME = "wows-omp-plugin-omo-prometheus";
/** Plain terminals paint the plan view over the whole screen; Tern shows these overlays as large glass sheets. */
const CONSOLE_OVERLAY = { overlay: true, fullscreen: true } as const;
const NON_GIT_PLANNING =
  '<workspace git="none">This workspace is not a Git repository, and this workflow never uses or creates one. Plan without Git: write `Delivery: direct`, give every task `Commit: none (workspace is not a Git repository)`, assign no git, commit or `git init` work, and prove each task by its observed behavior rather than a diff. If the user wants Git, they initialize it themselves before planning.</workspace>';
const NON_GIT_EXECUTION =
  '<workspace git="none">This workspace is not a Git repository, and this workflow never uses or creates one. In every assignment, replace the commit rule with: do not run git, do not commit, and never run `git init`; list changed files in the done-claim instead. Do not call `atlas_git`. Isolation is not required here, and F1 receives no Git evidence.</workspace>';
const PROGRESS_REPORTS_EXECUTION = `<progress-reports>
The user turned on progress reports. Write each report as plain text in your reply, alongside your tool calls, as a block with one field per line in this order. Word the labels and the content as you normally address the user. Report progress and outcomes, not assignment details. A report never replaces a ledger record, a todo refresh or an ask.

Before each dispatch batch, once for the whole batch:
Progress: <rows done>/<total rows>
Dispatching: <each row id with its short title>
Goal: <what the batch delivers, one sentence>
Agents: <agent per row, with HEAVY when the row is HEAVY>
Running alongside: <rows still in progress, or none>

After recording a row with done, block or reopen:
Progress: <rows done>/<total rows>
Row: <row id and short title>
Status: <passed | implementation recorded, awaiting verification | failed and reopened | blocked>
Result: <what changed or was found, one or two sentences>
Evidence: <how it was checked: tests, real-surface runs, verifier verdict>
Problem: <only when failed or blocked: what went wrong, or what the user must decide or do>
Next: <the next step>
</progress-reports>`;
const DISPATCH_REPORT =
  "Progress report: before dispatching, write the dispatch block (Progress, Dispatching, Goal, Agents, Running alongside) once for this batch.";
const OUTCOME_REPORT =
  "Progress report: write the outcome block for this row (Progress, Row, Status, Result, Evidence, Problem when any, Next).";
const PROGRESS_REPORT_REMINDERS: Record<string, string> = {
  start: DISPATCH_REPORT,
  verify: DISPATCH_REPORT,
  done: OUTCOME_REPORT,
  block: OUTCOME_REPORT,
  reopen: OUTCOME_REPORT,
};
/** Where an acceptance change goes when the plugin cannot get the user's confirmation. */
const RULING_FALLBACK = "The path is /atlas exit, then a revised plan through /prometheus with fresh approval.";

type ReviewLevel = "off" | "ask" | "standard" | "high-accuracy";

function parseReviewLevel(value: unknown): ReviewLevel {
  if (value === undefined) return "ask";
  if (value === "off" || value === "ask" || value === "standard" || value === "high-accuracy") return value;
  throw new Error(`invalid reviewLevel ${JSON.stringify(value)}`);
}

type DeliverySetting = "ask" | "direct" | "pr" | "ship";

function parseDeliverySetting(value: unknown): DeliverySetting {
  if (value === undefined) return "ask";
  if (value === "ask" || value === "direct" || value === "pr" || value === "ship") return value;
  throw new Error(`invalid delivery ${JSON.stringify(value)}`);
}

type Phase = "idle" | "planning" | "executing";

interface Ownership {
  store: AtlasStore;
  plan: AtlasPlan;
  sessionId: string;
  live: AgentSession;
  parentAgentId: string;
  ledgerId: string;
  artifactsDir: string | null;
  detached: boolean;
  operations: number;
  releasing?: Promise<void>;
}

interface SessionRecord {
  phase: Phase;
  /** Canonical path returned by the host's successful native `propose`. */
  planFilePath?: string;
  /** Exact content observed at the successful native proposal. */
  planSha256?: string;
  /** Tool-call provenance for the proposal that chose planFilePath. */
  proposedByToolCallId?: string;
  roadmapStage?: RoadmapStage;
  /** `mode_change` entry for which native opt-in guidance was already supplied. */
  offerPendingForModeEntryId?: string;
  planningModeEntryId?: string;
  offeredForModeEntryId?: string;
  suppressedForModeEntryId?: string;
  proposalAwaitingApproval?: boolean;
  approvalCompactionPending?: boolean;
  /** In-memory, single-use proof that this native compact approval may reset the host reference. */
  compactHandoffPending?: boolean;
  /** Shared pointer only; approval, attempts and proof are owned by AtlasStore. */
  atlasPlanId?: string;
  sourceSessionId?: string;
  bashWasActive?: boolean;
  ledgerPath?: string;
  ledgerError?: string;
  /** Never persisted: a pathname/session entry cannot grant execution ownership. */
  ownership?: Ownership;
  activation?: object;
  /** In-memory: newest ledger `updatedAt` seen by the last session_stop continuation. */
  lastContinuationLedgerStamp?: number;
  /** In-memory: consecutive session_stop continuations without ledger progress. */
  stallCount: number;
  lastBlockedAt: number;
  /** Plan-review rounds dispatched while planning the current plan, and rounds the user added at the limit. */
  reviewRounds?: ReviewRounds;
}

interface ReviewRounds {
  used: number;
  extra: number;
}

function restoreReviewRounds(value: unknown): ReviewRounds | undefined {
  if (!value || typeof value !== "object") return undefined;
  const { used, extra } = value as { used?: unknown; extra?: unknown };
  const counts = [used, extra].map((n) => (typeof n === "number" && Number.isSafeInteger(n) && n >= 0 ? n : 0));
  return { used: counts[0] ?? 0, extra: counts[1] ?? 0 };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export default function prometheus(pi: ExtensionAPI): void {
  const records = new Map<string, SessionRecord>();
  const bashOverrides = new WeakMap<AgentSession, { sessionId: string; wasActive: boolean }>();
  const reviewLevels = new Map<string, ReviewLevel>();
  const reviewRoundLimits = new Map<string, number>();
  const tierJudgeSettings = new Map<string, TierJudgeSettings>();
  const tierJudges = new Map<string, TierJudge>();
  const deliverySettings = new Map<string, DeliverySetting>();
  const atlasWidgets = new Map<string, boolean>();
  const progressReports = new Map<string, boolean>();
  const decisionSettings = new Map<string, DecisionSettings>();
  const childEvidence = new ChildEvidence();
  const planReviews = new PlanReviews((error) => {
    pi.logger.warn("prometheus could not archive a diagnostic plan review", { error: errorMessage(error) });
  });
  /** The latest todo refresh call each session still owes after a ledger row changed. */
  const pendingTodoRefreshes = new Map<string, string>();
  /** Rows whose live child waits on a user-only step, per session, bound to the attempt that was running when marked. */
  const awaitingUser = new Map<string, Map<string, { attempt?: string; question: string }>>();
  /** A mark lapses by itself once the row's attempt ends or no native work for it is live any more. */
  const awaitingRows = (sessionId: string, ledger: ExecutionLedger): LedgerItem[] => {
    const marks = awaitingUser.get(sessionId);
    if (!marks?.size) return [];
    return ledgerRows(ledger).filter((row) => {
      const mark = marks.get(row.id);
      return (
        mark !== undefined &&
        row.status === "in_progress" &&
        mark.attempt === currentAttempt(row) &&
        childEvidence.pendingRowChildren(sessionId, ledger.ledgerId, row.id).length > 0
      );
    });
  };
  /** Rows that can progress without the user; a row whose child waits on the user cannot. */
  const movableWithoutUser = (sessionId: string, ledger: ExecutionLedger): LedgerItem[] => {
    const waiting = new Set(awaitingRows(sessionId, ledger).map((row) => row.id));
    return movableRows(ledger).filter((row) => !waiting.has(row.id));
  };
  const stores = new Map<string, AtlasStore>();
  const ownerships = new Set<Ownership>();
  const liveModels = new Map<string, AtlasLive>();
  const herdrDag = new HerdrDagContract(pi.events);
  const roadmap = new RoadmapContract(pi.events);
  const adr = new AdrContract(pi.events);
  const WIDGET_KEY = "atlas";
  let stateWarned = false;
  const statePublisher = new PluginStatePublisher("omo-prometheus", (error) => {
    if (stateWarned) return;
    stateWarned = true;
    pi.logger.warn("prometheus could not write its plugin state file", { error: errorMessage(error) });
  });
  /** Last serialized sidecar state per session; an unpublished session counts as `null`. */
  const publishedStates = new Map<string, string>();
  let atlasPlans: AtlasCompletionPlan[] = [];
  let planReferences = new AtlasPlanReferences();
  const hostBindings = new WeakMap<AgentSession, { sessionId: string; planUrl: string; previousReference: string | undefined }>();
  let settlementTimer: NodeJS.Timeout | undefined;
  pi.events.on(TASK_SUBAGENT_LIFECYCLE_CHANNEL, (payload) => {
    childEvidence.observe(payload);
    // Wake turns reuse the original dispatch id; retain their exact jobs before history eviction.
    for (const ownership of ownerships) {
      try {
        observeNativeJobs(ownership.sessionId, ownership.live, ownership.parentAgentId);
      } catch (error) {
        pi.logger.warn("Atlas could not observe native child reactivation", { error: errorMessage(error) });
      }
    }
  });

  const loadPlanningSettings = async (ctx: ExtensionContext): Promise<void> => {
    const sessionId = ctx.sessionManager.getSessionId();
    let herdrDagEnabled = true;
    let settings: Record<string, unknown> = {};
    try {
      settings = await getPluginSettings(PACKAGE_NAME, ctx.cwd);
      herdrDagEnabled = settings.herdrDag !== false;
      atlasWidgets.set(sessionId, settings.atlasWidget !== false);
      progressReports.set(sessionId, settings.progressReports === true);
    } catch (error) {
      atlasWidgets.set(sessionId, true);
      pi.logger.warn("prometheus settings could not be read; using defaults", { error: errorMessage(error) });
    }
    decisionSettings.set(
      sessionId,
      parseDecisionSettings(settings, (message) => pi.logger.warn(`prometheus Atlas decision setting: ${message}`)),
    );
    try {
      reviewLevels.set(sessionId, parseReviewLevel(settings.reviewLevel));
    } catch (error) {
      reviewLevels.set(sessionId, "ask");
      pi.logger.warn("prometheus reviewLevel is invalid; using ask", { error: errorMessage(error) });
    }
    try {
      reviewRoundLimits.set(sessionId, parseReviewRoundLimit(settings.reviewRoundLimit));
    } catch (error) {
      reviewRoundLimits.set(sessionId, DEFAULT_REVIEW_ROUND_LIMIT);
      pi.logger.warn("prometheus reviewRoundLimit is invalid; using 5", { error: errorMessage(error) });
    }
    tierJudgeSettings.set(
      sessionId,
      parseTierJudgeSettings(settings, (message) => pi.logger.warn(`prometheus ${message}`)),
    );
    try {
      deliverySettings.set(sessionId, parseDeliverySetting(settings.delivery));
    } catch (error) {
      deliverySettings.set(sessionId, "ask");
      pi.logger.warn("prometheus delivery is invalid; using ask", { error: errorMessage(error) });
    }
    if (mainSession(ctx)) herdrDag.configure(sessionId, herdrDagEnabled);
  };

  const notify = (ctx: ExtensionContext, message: string, type: "info" | "warning" | "error" = "info"): void => {
    try {
      ctx.ui.notify(message, type);
    } catch (error) {
      pi.logger.warn("prometheus could not display a notice", { error: errorMessage(error) });
    }
  };

  const commandNotice = (ctx: ExtensionContext, message: string, type: "info" | "warning" | "error" = "info"): void => {
    if (ctx.hasUI) {
      notify(ctx, message, type);
      return;
    }
    pi.sendMessage({
      customType: COMMAND_STATUS_TYPE,
      content: message,
      display: true,
      attribution: "agent",
    });
  };

  const planningModeConflict = (ctx: ExtensionContext, live: AgentSession): boolean => {
    const goal = live.getGoalModeState();
    const mode = live.getPreciseModeState()?.enabled
      ? "precise mode (/precise)"
      : goal?.enabled || goal?.goal.status === "paused"
        ? "goal mode (/goal drop)"
        : live.getVibeModeState()?.enabled
          ? "vibe mode (/vibe)"
          : undefined;
    if (!mode) return false;
    commandNotice(ctx, `Exit ${mode} before starting Prometheus.`, "warning");
    return true;
  };

  const preciseBlocksAtlas = (ctx: ExtensionContext, live: AgentSession | undefined): boolean => {
    if (!live?.getPreciseModeState()?.enabled) return false;
    commandNotice(ctx, "Exit precise mode (/precise) before entering Atlas.", "warning");
    return true;
  };

  const tierBlockReason = (ctx: ExtensionContext, tasks: ParsedPlan["items"]): Promise<string | undefined> => {
    const sessionId = ctx.sessionManager.getSessionId();
    let judge = tierJudges.get(sessionId);
    if (!judge) {
      judge = new TierJudge(
        () => resolveTierJudge(ctx),
        (message) => commandNotice(ctx, message, "warning"),
      );
      tierJudges.set(sessionId, judge);
    }
    return judge.check(tasks, tierJudgeSettings.get(sessionId) ?? DEFAULT_TIER_JUDGE_SETTINGS);
  };

  const reviewTierBlockReason = async (ctx: ExtensionContext, input: unknown): Promise<string | undefined> => {
    const reasons: string[] = [];
    for (const planPath of new Set(planReviewBindings(input).map((binding) => binding.absolute_plan_path))) {
      let content: string;
      try {
        content = await fs.readFile(planPath, "utf8");
      } catch {
        continue;
      }
      const reason = await tierBlockReason(ctx, parsePlanChecklist(content, availableAgents()).items);
      if (reason) reasons.push(`${planPath}: ${reason}`);
    }
    return reasons.length ? reasons.join("\n") : undefined;
  };

  /** Prometheus plans inside native plan mode; with plan.enabled off the host refuses /plan and `propose` never exists. */
  const planModeDisabled = (live: AgentSession): boolean => !cfgPlanEnabled.get(live.settings);

  const mainSession = (ctx: ExtensionContext): AgentSession | undefined => {
    try {
      const session = AgentRegistry.global()
        .list()
        .find(
          (candidate) =>
            candidate.kind === "main" &&
            candidate.session &&
            isLocalAgentSession(candidate.session) &&
            candidate.session.sessionManager === ctx.sessionManager,
        )?.session;
      return session && isLocalAgentSession(session) ? session : undefined;
    } catch (error) {
      pi.logger.warn("prometheus could not resolve the main session", { error: errorMessage(error) });
      return undefined;
    }
  };

  /**
   * The host appends another `plan` mode_change without leaving plan mode when it restores a resumed session
   * or retargets the plan file at approval, so an episode starts at the first `plan` entry after a non-plan one.
   */
  const planModeEpisodeId = (ctx: ExtensionContext): string | undefined => {
    const branch = ctx.sessionManager.getBranch();
    let episodeId: string | undefined;
    for (let index = branch.length - 1; index >= 0; index--) {
      const entry = branch[index];
      if (entry?.type !== "mode_change") continue;
      if (entry.mode !== "plan") break;
      episodeId = entry.id;
    }
    return episodeId;
  };

  const recordFor = (sessionId: string): SessionRecord => {
    const existing = records.get(sessionId);
    if (existing) return existing;
    const created: SessionRecord = { phase: "idle", lastBlockedAt: 0, stallCount: 0 };
    records.set(sessionId, created);
    return created;
  };

  const persist = (ctx: ExtensionContext, record: SessionRecord): void => {
    try {
      pi.appendEntry(STATE_ENTRY, {
        version: 3,
        phase: record.phase,
        planningModeEntryId: record.planningModeEntryId,
        planFilePath: record.planFilePath,
        planSha256: record.planSha256,
        proposedByToolCallId: record.proposedByToolCallId,
        atlasPlanId: record.atlasPlanId,
        sourceSessionId: record.sourceSessionId,
        bashWasActive: record.phase === "idle" ? undefined : record.bashWasActive,
        roadmapStage: record.roadmapStage,
        offeredForModeEntryId: record.offeredForModeEntryId,
        suppressedForModeEntryId: record.suppressedForModeEntryId,
        ledgerPath: record.ledgerPath,
        reviewRounds: record.reviewRounds,
      });
    } catch (error) {
      pi.logger.warn("prometheus could not persist workflow state", { error: errorMessage(error) });
    }
    publishState(ctx);
  };

  /** Output-only sidecar for RPC/ACP/SDK clients, derived from the session record and the Herdr DAG snapshot. */
  const publishState = (ctx: ExtensionContext): void => {
    if (!mainSession(ctx)) return;
    const sessionId = ctx.sessionManager.getSessionId();
    const record = records.get(sessionId);
    const detail = liveModels.get(sessionId)?.snapshot.detail;
    const state = prometheusState({
      phase: record?.phase ?? "idle",
      proposalAwaitingApproval: record?.proposalAwaitingApproval,
      planFilePath: record?.planFilePath,
      atlasPlanId: record?.atlasPlanId,
      planName: record?.ownership?.plan.name,
      ledgerError: record?.ledgerError,
      snapshot: herdrDag.snapshot(sessionId),
      delivery: detail?.delivery,
      deferredCount: detail?.deferred?.length,
    });
    const serialized = JSON.stringify(state);
    if ((publishedStates.get(sessionId) ?? "null") === serialized) return;
    publishedStates.set(sessionId, serialized);
    statePublisher.publish(sessionId, state);
  };

  const rehydrate = (ctx: ExtensionContext, force = false): SessionRecord | undefined => {
    if (!mainSession(ctx)) return undefined;
    const sessionId = ctx.sessionManager.getSessionId();
    if (!force && records.has(sessionId)) return records.get(sessionId);
    records.delete(sessionId);
    let restored: SessionRecord | undefined;
    for (const entry of ctx.sessionManager.getBranch()) {
      if (entry.type !== "custom" || entry.customType !== STATE_ENTRY) continue;
      const data = entry.data as
        | {
            phase?: unknown;
            atlasPlanId?: unknown;
            bashWasActive?: unknown;
            sourceSessionId?: unknown;
            planFilePath?: unknown;
            planSha256?: unknown;
            planningModeEntryId?: unknown;
            proposedByToolCallId?: unknown;
            offeredForModeEntryId?: unknown;
            suppressedForModeEntryId?: unknown;
            ledgerPath?: unknown;
            roadmapStage?: unknown;
            reviewRounds?: unknown;
          }
        | undefined;
      if (data?.phase !== "idle" && data?.phase !== "planning" && data?.phase !== "executing") continue;
      restored = {
        phase: data.phase,
        atlasPlanId: typeof data.atlasPlanId === "string" && data.atlasPlanId ? data.atlasPlanId : undefined,
        bashWasActive: data.phase !== "idle" && typeof data.bashWasActive === "boolean" ? data.bashWasActive : undefined,
        sourceSessionId: typeof data.sourceSessionId === "string" && data.sourceSessionId ? data.sourceSessionId : undefined,
        roadmapStage: isRoadmapStage(data.roadmapStage) ? data.roadmapStage : undefined,
        planFilePath: typeof data.planFilePath === "string" && data.planFilePath.trim() ? data.planFilePath : undefined,
        planSha256: typeof data.planSha256 === "string" && /^[a-f0-9]{64}$/.test(data.planSha256) ? data.planSha256 : undefined,
        proposedByToolCallId:
          typeof data.proposedByToolCallId === "string" && data.proposedByToolCallId ? data.proposedByToolCallId : undefined,
        offeredForModeEntryId:
          typeof data.offeredForModeEntryId === "string" && data.offeredForModeEntryId ? data.offeredForModeEntryId : undefined,
        suppressedForModeEntryId:
          typeof data.suppressedForModeEntryId === "string" && data.suppressedForModeEntryId ? data.suppressedForModeEntryId : undefined,
        // The approval window lives only between one proposal and its overlay choice in this process. Older
        // entries persisted it; a reload, resume or branch must never revive it (e.g. after native "Save and quit").
        proposalAwaitingApproval: false,
        approvalCompactionPending: false,
        ledgerPath: typeof data.ledgerPath === "string" && data.ledgerPath ? data.ledgerPath : undefined,
        reviewRounds: restoreReviewRounds(data.reviewRounds),
        stallCount: 0,
        lastBlockedAt: 0,
        planningModeEntryId:
          typeof data.planningModeEntryId === "string" && data.planningModeEntryId ? data.planningModeEntryId : undefined,
      };
    }
    if (restored) records.set(sessionId, restored);
    return restored;
  };

  /** Atlas execution also needs the host's structured task results for gates and verifiers. */
  const syncTools = async (ctx: ExtensionContext, wantActivate = false): Promise<void> => {
    const live = mainSession(ctx);
    const sessionId = ctx.sessionManager.getSessionId();
    const record = records.get(sessionId);
    const wantLedger = record?.phase === "executing";
    if (live && !wantLedger) restoreStructuredResults(live);
    else if (live && forceStructuredResults(live)) {
      notify(
        ctx,
        "Atlas turned on task.structured while it executes, so gates and verifiers can return their schema-checked results. Your setting returns when Atlas exits.",
      );
    }
    try {
      const active = pi.getActiveTools();
      const desired = new Set(active);
      const previous = live && bashOverrides.get(live);
      const planActive = live?.getPlanModeState()?.enabled === true;
      const holdBash =
        wantLedger ||
        (record?.phase === "planning" && (planActive || previous?.sessionId === sessionId || record.planFilePath !== undefined));
      let override: typeof previous;
      if (live && holdBash && record) {
        if (record.bashWasActive === undefined) {
          record.bashWasActive = previous?.wasActive ?? desired.has("bash");
          persist(ctx, record);
        }
        override = { sessionId, wasActive: record.bashWasActive };
        desired.delete("bash");
      } else if (live) {
        const original = record?.phase === "idle" ? (record.bashWasActive ?? previous?.wasActive) : previous?.wasActive;
        if (original === true) desired.add("bash");
        else if (original === false) desired.delete("bash");
      }
      if (wantActivate) desired.add(ACTIVATE_TOOL);
      else desired.delete(ACTIVATE_TOOL);
      if (wantLedger) desired.add(RELEASE_TOOL);
      else desired.delete(RELEASE_TOOL);
      if (wantLedger) {
        desired.add(LEDGER_TOOL);
        desired.add(GIT_TOOL);
      } else {
        desired.delete(LEDGER_TOOL);
        desired.delete(GIT_TOOL);
      }
      if (previous?.sessionId !== override?.sessionId || desired.size !== active.length || !active.every((name) => desired.has(name))) {
        await pi.setActiveTools([...desired]);
      }
      if (live) {
        if (override) bashOverrides.set(live, override);
        else bashOverrides.delete(live);
      }
      if (record?.phase === "idle") record.bashWasActive = undefined;
    } catch (error) {
      pi.logger.warn("prometheus could not reconcile workflow tools", { error: errorMessage(error) });
    }
  };

  const availableAgents = (): string[] | undefined => {
    try {
      const description = pi.getAllTools().find((tool) => tool.name === "task")?.description;
      return typeof description === "string" ? parseLegalAgentNames(description) : undefined;
    } catch (error) {
      pi.logger.warn("prometheus could not inspect available task agents", { error: errorMessage(error) });
      return undefined;
    }
  };

  /** `changedId` selects the compact form returned after a row changes; status and refusals keep the full table and proofs. */
  const ledgerSummary = (ledger: ExecutionLedger, changedId?: string): string => {
    const owner = [...ownerships].find((owner) => owner.ledgerId === ledger.ledgerId && !owner.detached);
    const liveStops = owner
      ? ledgerRows(ledger)
          .filter((row) => retryWindow(row)?.stop)
          .flatMap((row) => {
            const children = childEvidence.pendingRowChildren(owner.sessionId, ledger.ledgerId, row.id);
            return children.length
              ? [
                  `${row.id} stopped with live native children: ${children.join(", ")}. Cancel via proc://<id>/kill and observe terminal settlement; ownership is retained until then.`,
                ]
              : [];
          })
      : [];
    const summary = [renderLedgerSummary(ledger, availableAgents(), changedId), ...liveStops].join("\n");
    if (changedId !== undefined) return summary;
    const proofs = ledgerRows(ledger).flatMap((row) =>
      row.receipt && row.status === "done"
        ? [
            `- ${row.id}: ${path.join(path.dirname(ledger.planFilePath), "evidence", `${row.receipt.receiptId}.md`)} (origin session ${row.receipt.sessionId}, child ${row.receipt.childAgentId})`,
          ]
        : [],
    );
    return `${summary}${proofs.length ? `\n\nShared verified outputs:\n${proofs.join("\n")}` : ""}`;
  };

  const localOptions = (ctx: ExtensionContext) => ({
    getArtifactsDir: () => ctx.sessionManager.getArtifactsDir(),
    getSessionId: () => ctx.sessionManager.getSessionId(),
  });

  const clearProposalMarker = async (ctx: ExtensionContext, planFilePath: string | undefined): Promise<void> => {
    if (!planFilePath) return;
    try {
      await fs.rm(resolveLocalUrlToPath(prometheusArtifactUrl(planFilePath), localOptions(ctx)), { force: true });
    } catch (error) {
      pi.logger.warn("prometheus could not remove the proposal marker", { error: errorMessage(error) });
    }
  };

  const pauseMessage = (record: SessionRecord): string =>
    `Atlas execution paused: ${record.ledgerError ?? "the shared approved execution ledger is unavailable"}. No new task dispatch or completion is permitted. Restore the exact shared proof, or run /atlas exit and obtain fresh native approval. Existing artifacts are preserved; there is no prompt-only fallback.`;

  const storeFor = (ctx: ExtensionContext): AtlasStore => {
    if (!ctx.sessionManager.getArtifactsDir()) {
      throw new Error("Atlas requires a file-backed session with a durable session directory");
    }
    const sessionDir = ctx.sessionManager.getSessionDir();
    if (!sessionDir) throw new Error("Atlas requires a durable session directory");
    const root = path.resolve(sessionDir);
    let store = stores.get(root);
    if (!store) {
      store = new AtlasStore(root);
      stores.set(root, store);
    }
    return store;
  };

  /** Main sessions whose live id may receive `atlas:plans`, keyed by session manager so a session switch follows along. */
  const plansSessions = new Map<object, ExtensionContext>();
  let activeContext: ExtensionContext | undefined;
  let openingAtlas = false;
  roadmap.answerPlans(
    (request) => {
      const ctx = [...plansSessions.values()].find((candidate) => candidate.sessionManager.getSessionId() === request.sessionId);
      if (!ctx) return undefined;
      const sessionDir = ctx.sessionManager.getSessionDir();
      // An in-memory session has no shared plan store, hence no plans.
      if (!sessionDir) return [];
      const root = path.resolve(sessionDir);
      let store = stores.get(root);
      if (!store) {
        store = new AtlasStore(root);
        stores.set(root, store);
      }
      return store.stagePlans(request.repoRoot, request.stage, (planId, error) =>
        pi.logger.warn("Atlas skipped an unreadable plan bundle in its roadmap plans answer", { planId, error: errorMessage(error) }),
      );
    },
    (error) => pi.logger.warn("Atlas could not answer a roadmap plans request", { error: errorMessage(error) }),
  );

  /** Notice only, never a pause: the bound stage's planning basis changed after this plan was approved. */
  const stageDriftNotice = (ctx: ExtensionContext, plan: AtlasPlan): string | undefined => {
    const approved = plan.roadmapStage;
    if (!approved?.revision) return undefined;
    let answer: RoadmapStageAnswer | undefined;
    try {
      answer = roadmap.requestStage(ctx.sessionManager.getSessionId(), approved.repoRoot, approved.id);
    } catch (error) {
      pi.logger.warn("Atlas could not ask the roadmap plugin for its stage", { error: errorMessage(error) });
      return undefined;
    }
    const current = answer?.stage;
    if (!current || current.revision === approved.revision) return undefined;
    const retired = approved.criteria?.filter((id) => !current.criteria.includes(id)) ?? [];
    return `Roadmap stage ${approved.id} (${current.title}) changed after plan ${plan.name} was approved: its objective, scope, done criteria or design constraints differ. Atlas continues; re-check the plan against the stage's current done criteria (${current.criteria.join(", ") || "none"})${retired.length ? `, where the declared ${retired.join(", ")} no longer appear` : ""}.`;
  };

  /** Why row work must wait for the approved stage's start or its commit; undefined when nothing is owed or roadmap is silent. */
  const stageActivationBlock = (ctx: ExtensionContext, record: SessionRecord): string | undefined => {
    const approved = record.roadmapStage;
    if (!approved) return undefined;
    let answer: RoadmapStageAnswer | undefined;
    try {
      answer = roadmap.requestStage(ctx.sessionManager.getSessionId(), approved.repoRoot, approved.id);
    } catch (error) {
      pi.logger.warn("Atlas could not ask the roadmap plugin for its stage", { error: errorMessage(error) });
      return undefined;
    }
    const owed = answer?.stage?.activation;
    if (!owed) return undefined;
    return owed.action === "start"
      ? `roadmap stage ${approved.id} is still planned: planning bound it without starting it. Call roadmap_stage with action "start" and id "${approved.id}", then commit the files its result lists with atlas_git commit, before dispatching row work.`
      : `the start of roadmap stage ${approved.id} is not committed. Commit ${owed.files.join(", ")} with atlas_git commit before dispatching row work, so other work trees and clones see the stage active.`;
  };

  const clearObservation = (ctx: ExtensionContext, sessionId: string): void => {
    liveModels.get(sessionId)?.dispose();
    liveModels.delete(sessionId);
    if (ctx.hasUI) ctx.ui.setWidget(WIDGET_KEY, undefined);
  };

  const installObservation = async (ctx: ExtensionContext, store: AtlasStore, plan: AtlasPlan): Promise<void> => {
    const sessionId = ctx.sessionManager.getSessionId();
    clearObservation(ctx, sessionId);
    try {
      const detail = (await store.details(plan.cwd)).find((item) => item.plan.id === plan.id);
      if (!detail || detail.status.startsWith("Invalid")) return;
      const live = new AtlasLive(detail, childEvidence, {
        sessionId,
        events: pi.events,
        subscribeLedger: (listener) => store.subscribe(plan.id, listener),
        reload: async () => (await store.details(plan.cwd)).find((item) => item.plan.id === plan.id),
        warn: (error) => pi.logger.warn("Atlas live observation failed", { error: errorMessage(error) }),
      });
      liveModels.set(sessionId, live);
      herdrDag.bind(sessionId, plan);
      live.subscribe((snapshot) => {
        herdrDag.publish(sessionId, snapshot);
        if (ctx.sessionManager.getSessionId() === sessionId) publishState(ctx);
      });
      if (ctx.hasUI && atlasWidgets.get(sessionId) !== false) {
        if (ctx.mode === "tui") {
          ctx.ui.setWidget(WIDGET_KEY, () => atlasStatusWidget(live, (destination) => void openAtlasDestination(ctx, destination)), {
            placement: "aboveEditor",
          });
        } else if (ctx.mode === "rpc") {
          // RPC clients accept only string-array widgets; publish the latest snapshot at most twice a second.
          let latest = live.snapshot;
          let shown = "";
          let timer: NodeJS.Timeout | undefined;
          live.subscribe((snapshot) => {
            latest = snapshot;
            timer ??= setTimeout(() => {
              timer = undefined;
              if (liveModels.get(sessionId) !== live) return;
              const lines = atlasWidgetLines(latest);
              const text = lines.join("\n");
              if (text === shown) return;
              shown = text;
              ctx.ui.setWidget(WIDGET_KEY, lines);
            }, 500);
            timer.unref?.();
          });
        }
      }
    } catch (error) {
      pi.logger.warn("Atlas live observation could not start", { error: errorMessage(error) });
    }
  };

  const refreshAtlasCompletions = async (ctx: ExtensionContext): Promise<void> => {
    try {
      const cwd = await fs.realpath(ctx.cwd);
      atlasPlans = (await storeFor(ctx).details(cwd)).map(({ plan, unfinished }) => ({ id: plan.id, name: plan.name, unfinished }));
    } catch (error) {
      atlasPlans = [];
      pi.logger.warn("Atlas plan completions are unavailable", { error: errorMessage(error) });
    }
  };

  const observeNativeJobs = (sessionId: string, live: AgentSession, parentAgentId: string): void => {
    const manager = live.asyncJobManager;
    if (!manager) return;
    const native = {
      ownerId: parentAgentId,
      jobs: manager.getAllJobs({ ownerId: parentAgentId }),
      getJob: (id: string) => manager.getJob(id),
    };
    planReviews.observeJobs(sessionId, native);
    childEvidence.observeAsyncJobs(sessionId, {
      ...native,
      onSettled: () => {
        void settleDetached();
      },
    });
    for (const ownership of ownerships) {
      if (ownership.sessionId !== sessionId) continue;
      childEvidence.unboundJobs.observe({
        sessionId,
        ledgerId: ownership.ledgerId,
        planSha256: ownership.plan.planSha256,
        artifactsDir: ownership.artifactsDir,
        ownerId: parentAgentId,
        jobs: native.jobs,
        registry: AgentRegistry.global(),
        bound: (job) => childEvidence.knowsNativeJob(sessionId, job),
        inFlight: (job) => childEvidence.hasInFlightDispatch(sessionId, job.startTime),
        onSettled: () => {
          void settleDetached();
        },
      });
    }
  };

  const settleDetached = async (): Promise<void> => {
    for (const ownership of ownerships) {
      if (!ownership.detached || ownership.operations > 0) continue;
      try {
        observeNativeJobs(ownership.sessionId, ownership.live, ownership.parentAgentId);
        if (childEvidence.hasPending(ownership.sessionId, ownership.ledgerId)) continue;
        ownership.releasing ??= ownership.store.release(ownership.plan.id, ownership.sessionId);
        await ownership.releasing;
        planReferences.unbind(ownership.sessionId, ownership.plan.id);
        ownerships.delete(ownership);
      } catch (error) {
        ownership.releasing = undefined;
        pi.logger.warn("Atlas could not settle detached plan ownership", { error: errorMessage(error) });
      }
    }
    if (![...ownerships].some((ownership) => ownership.detached) && settlementTimer) {
      clearInterval(settlementTimer);
      settlementTimer = undefined;
    }
  };

  const detach = (ownership: Ownership | undefined): void => {
    if (!ownership) return;
    ownership.detached = true;
    // Exit is immediate. This timer only observes native terminal results and releases locks.
    settlementTimer ??= setInterval(() => {
      void settleDetached();
    }, 250);
    settlementTimer.unref?.();
  };

  const observeFinalJobs = (ctx: ExtensionContext): void => {
    const parent = AgentRegistry.global()
      .list()
      .find(
        (candidate) =>
          candidate.kind === "main" &&
          candidate.session &&
          isLocalAgentSession(candidate.session) &&
          candidate.session.sessionManager === ctx.sessionManager,
      );
    if (parent?.session && isLocalAgentSession(parent.session))
      observeNativeJobs(ctx.sessionManager.getSessionId(), parent.session, parent.id);
    void settleDetached();
  };

  const withExecutionLedger = async <T>(
    ctx: ExtensionContext,
    record: SessionRecord,
    run: (ledger: ExecutionLedger, plan: AtlasPlan, store: AtlasStore) => T | Promise<T>,
  ): Promise<T> => {
    const ownership = record.ownership;
    if (ownership) ownership.operations += 1;
    try {
      if (!record.atlasPlanId)
        throw new Error(record.ledgerError ?? "Legacy session-local execution is not migrated; fresh native reapproval is required");
      if (!ownership || ownership.detached || ownership.sessionId !== ctx.sessionManager.getSessionId()) {
        throw new Error("shared plan execution ownership is unavailable");
      }
      if (!planReferencesMatch(mainSession(ctx)?.getPlanReferencePath(), atlasPlanUrl(ownership.plan.id))) {
        throw new Error("the host plan reference differs from the approved Atlas plan");
      }
      if ((await fs.realpath(ctx.cwd)) !== ownership.plan.cwd) throw new Error("the approved plan belongs to a different workspace");
      let validatedLedger: ExecutionLedger | undefined;
      const result = await ownership.store.transaction(
        ownership.plan.id,
        ownership.sessionId,
        async (ledger, plan) => {
          refreshDispatchAgents(ledger, availableAgents());
          validatedLedger = ledger;
          record.ledgerError = undefined;
          return await run(ledger, plan, ownership.store);
        },
        {
          observeDispatches: (ledger) => childEvidence.noteObservedDispatches(ownership.sessionId, ledger),
          assertActive: () => {
            if (
              record.phase !== "executing" ||
              record.ownership !== ownership ||
              ownership.detached ||
              ctx.sessionManager.getSessionId() !== ownership.sessionId ||
              !planReferencesMatch(mainSession(ctx)?.getPlanReferencePath(), atlasPlanUrl(ownership.plan.id))
            )
              throw new Error("Atlas attachment changed before ledger publication");
          },
        },
      );
      if (validatedLedger && record.phase === "executing" && record.ownership === ownership && !ownership.detached)
        syncLedgerTodos(ctx, validatedLedger);
      return result;
    } catch (error) {
      if (record.ownership === ownership) record.ledgerError = errorMessage(error);
      publishState(ctx);
      throw error;
    } finally {
      if (ownership) ownership.operations -= 1;
      void settleDetached();
    }
  };

  const readLedger = async (ctx: ExtensionContext, record: SessionRecord): Promise<ExecutionLedger | undefined> => {
    try {
      return await withExecutionLedger(ctx, record, (ledger) => ledger);
    } catch (error) {
      pi.logger.warn("Atlas shared execution ledger is unavailable", { error: errorMessage(error) });
      return undefined;
    }
  };

  const syncLedgerTodos = (ctx: ExtensionContext, ledger: ExecutionLedger): void => {
    const live = mainSession(ctx);
    if (!live) return;
    try {
      syncAtlasTodos(live, live.sessionManager, ledger);
    } catch (error) {
      pi.logger.warn("Atlas could not persist session todo phases", { error: errorMessage(error) });
    }
  };

  const bindPlan = async (
    ctx: ExtensionContext,
    record: SessionRecord,
    store: AtlasStore,
    plan: AtlasPlan,
    resume: boolean,
    expectedReference?: string,
  ): Promise<void> => {
    const live = mainSession(ctx);
    const activation = record.activation;
    if (!live) throw new Error("the registered main session is unavailable to bind the approved Atlas plan reference");
    if ((await fs.realpath(ctx.cwd)) !== plan.cwd) throw new Error("the approved plan belongs to a different workspace");
    const sessionId = ctx.sessionManager.getSessionId();
    await settleDetached();
    let ownership = [...ownerships].find(
      (candidate) => candidate.store === store && candidate.plan.id === plan.id && candidate.sessionId === sessionId,
    );
    if (ownership?.detached) throw new Error("this plan still has detached native work; wait for its final outcomes before entering again");
    const newlyOwned = !ownership;
    if (ownership) ownership.operations += 1;
    let acquired = false;
    try {
      await store.acquire(plan.id, sessionId);
      acquired = true;
      if (record.phase !== "executing" || record.activation !== activation)
        throw new Error("Atlas attachment changed during ownership acquisition");
      let validatedLedger: ExecutionLedger | undefined;
      const ledgerId = await store.transaction(
        plan.id,
        sessionId,
        (ledger) => {
          if (record.phase !== "executing" || record.activation !== activation)
            throw new Error("Atlas attachment changed during plan validation");
          refreshDispatchAgents(ledger, availableAgents());
          validatedLedger = ledger;
          return ledger.ledgerId;
        },
        { resume: resume && newlyOwned },
      );
      if (record.phase !== "executing" || record.activation !== activation)
        throw new Error("Atlas attachment changed during plan validation");
      const parent = AgentRegistry.global()
        .list()
        .find((candidate) => candidate.kind === "main" && candidate.session === live);
      if (!parent) throw new Error("registered native parent identity is unavailable");
      ownership ??= {
        store,
        plan,
        sessionId,
        live,
        parentAgentId: parent.id,
        ledgerId,
        artifactsDir: ctx.sessionManager.getArtifactsDir(),
        detached: false,
        operations: 0,
      };
      ownerships.add(ownership);
      if (newlyOwned) ownership.operations += 1;
      record.ownership = ownership;
      if (expectedReference && !planReferencesMatch(live.getPlanReferencePath(), expectedReference))
        throw new Error("the native approval handoff reference changed during validation");
      planReferences = AtlasPlanReferences.current(planReferences);
      await planReferences.bind(sessionId, plan);
      if (record.phase !== "executing" || record.activation !== activation)
        throw new Error("Atlas attachment changed during plan reference binding");
      const previousReference = live.getPlanReferencePath();
      const planUrl = atlasPlanUrl(plan.id);
      live.setPlanReferencePath(planUrl);
      if (!planReferencesMatch(live.getPlanReferencePath(), planUrl)) throw new Error("the host did not bind the approved Atlas plan");
      hostBindings.set(live, { sessionId, planUrl, previousReference });
      record.atlasPlanId = plan.id;
      record.planFilePath = plan.planFilePath;
      record.planSha256 = plan.planSha256;
      record.ledgerPath = plan.ledgerPath;
      record.proposedByToolCallId = plan.proposedByToolCallId;
      record.sourceSessionId = plan.sourceSessionId;
      record.roadmapStage = plan.roadmapStage;
      record.ledgerError = undefined;
      persist(ctx, record);
      if (validatedLedger) syncLedgerTodos(ctx, validatedLedger);
      await installObservation(ctx, store, plan);
    } catch (error) {
      const binding = hostBindings.get(live);
      if (binding?.sessionId === sessionId && binding.planUrl === atlasPlanUrl(plan.id)) {
        if (planReferencesMatch(live.getPlanReferencePath(), binding.planUrl))
          live.setPlanReferencePath(binding.previousReference?.startsWith("local://") ? binding.previousReference : DEFAULT_PLAN_REFERENCE);
        hostBindings.delete(live);
      }
      if (newlyOwned && acquired) {
        if (ownership) ownerships.delete(ownership);
        if (record.ownership === ownership) record.ownership = undefined;
        planReferences.unbind(sessionId, plan.id);
        await store.release(plan.id, sessionId);
      } else if (ownership) {
        detach(ownership);
      }
      throw error;
    } finally {
      if (ownership) ownership.operations -= 1;
      void settleDetached();
    }
  };

  const resumeLedger = async (ctx: ExtensionContext, record: SessionRecord | undefined, previousReference?: string): Promise<void> => {
    if (record?.phase !== "executing") return;
    record.activation = {};
    try {
      if (!record.atlasPlanId)
        throw new Error("Legacy session-local progress is not migrated; fresh native reapproval is required. Run /atlas exit");
      const store = storeFor(ctx);
      const plan = await store.find(record.atlasPlanId);
      if (
        record.planSha256 !== plan.planSha256 ||
        record.proposedByToolCallId !== plan.proposedByToolCallId ||
        record.sourceSessionId !== plan.sourceSessionId
      ) {
        throw new Error("the session pointer does not match the shared approval provenance");
      }
      const reference = mainSession(ctx)?.getPlanReferencePath();
      if (
        reference &&
        !planReferencesMatch(reference, DEFAULT_PLAN_REFERENCE) &&
        !planReferencesMatch(reference, atlasPlanUrl(plan.id)) &&
        !planReferencesMatch(reference, plan.planFilePath) &&
        !planReferencesMatch(reference, plan.sourcePlanPath) &&
        !planReferencesMatch(reference, previousReference)
      ) {
        throw new Error("the host plan reference differs from the persisted approved Atlas plan");
      }
      await bindPlan(ctx, record, store, plan, true);
    } catch (error) {
      record.ledgerError = errorMessage(error);
      publishState(ctx);
      notify(ctx, pauseMessage(record), "error");
    }
  };

  const release = async (ctx: ExtensionContext, reason: string, expected: "planning" | "executing"): Promise<void> => {
    const live = mainSession(ctx);
    if (!live) return;
    restoreApprovalTiers(live);
    restoreIsolationMerge(live);
    const record = records.get(ctx.sessionManager.getSessionId()) ?? rehydrate(ctx);
    if (record?.phase !== expected) return;
    const proposalPath = expected === "planning" ? record.planFilePath : undefined;
    const binding = hostBindings.get(live);
    if (
      expected === "executing" &&
      binding?.sessionId === ctx.sessionManager.getSessionId() &&
      planReferencesMatch(live.getPlanReferencePath(), binding.planUrl)
    ) {
      live.setPlanReferencePath(binding.previousReference?.startsWith("local://") ? binding.previousReference : DEFAULT_PLAN_REFERENCE);
    }
    const ownership = record.ownership;
    const episodeId = planModeEpisodeId(ctx);
    // Invalidate in-flight publication synchronously, before any file or UI operation.
    record.phase = "idle";
    pendingTodoRefreshes.delete(ctx.sessionManager.getSessionId());
    if (expected === "executing") herdrDag.release(ctx.sessionManager.getSessionId(), "exit");
    clearObservation(ctx, ctx.sessionManager.getSessionId());
    record.ownership = undefined;
    record.activation = undefined;
    detach(ownership);
    record.planFilePath = undefined;
    record.planSha256 = undefined;
    record.atlasPlanId = undefined;
    record.sourceSessionId = undefined;
    record.roadmapStage = undefined;
    record.ledgerError = undefined;
    record.proposedByToolCallId = undefined;
    record.offeredForModeEntryId = episodeId;
    record.suppressedForModeEntryId = episodeId;
    record.proposalAwaitingApproval = false;
    record.approvalCompactionPending = false;
    record.compactHandoffPending = false;
    record.planningModeEntryId = undefined;
    record.offerPendingForModeEntryId = undefined;
    record.ledgerPath = undefined;
    record.lastContinuationLedgerStamp = undefined;
    record.stallCount = 0;
    persist(ctx, record);
    await syncTools(ctx);
    if (proposalPath) await clearProposalMarker(ctx, proposalPath);
    await settleDetached();
    await refreshAtlasCompletions(ctx);
    commandNotice(
      ctx,
      expected === "executing"
        ? `Atlas exited (${reason}). Shared progress is preserved. Native children have not been cancelled; any unfinished native work retains its plan ownership until final outcomes.`
        : `Prometheus planning exited (${reason}).`,
    );
  };

  const atlasCommand = async (args: string, ctx: ExtensionContext): Promise<void> => {
    const command = parseAtlasSubcommand(args);
    const live = mainSession(ctx);
    if (!live) {
      commandNotice(ctx, "Atlas requires the registered main session.", "error");
      return;
    }
    const current = records.get(ctx.sessionManager.getSessionId()) ?? rehydrate(ctx);
    if (current?.phase === "executing") {
      if (command.kind === "exit") {
        await exitAtlas(ctx, current);
        return;
      }
      const activePlan = current.ownership?.plan.name ?? current.atlasPlanId ?? "the current plan";
      if (command.kind !== "menu") {
        commandNotice(
          ctx,
          `Already in an Atlas session for ${activePlan}. Switching plans is not allowed; run /atlas exit first, then /atlas ${args.trim()}.`,
          "error",
        );
        return;
      }
      await showActivePlan(ctx, current);
      return;
    }
    if (command.kind === "exit") {
      commandNotice(ctx, "Atlas is not active; there is nothing to exit.");
      return;
    }
    if (command.kind === "usage") {
      commandNotice(ctx, command.message, "error");
      return;
    }
    if (command.kind === "enter" || command.kind === "start") {
      await enterPlan(ctx, command.selector, true);
      return;
    }
    if (command.kind === "resume" && preciseBlocksAtlas(ctx, live)) return;
    let store: AtlasStore;
    try {
      store = storeFor(ctx);
    } catch (error) {
      commandNotice(ctx, `Atlas entry refused: ${errorMessage(error)}`, "error");
      return;
    }
    try {
      if (command.kind === "menu") {
        if (!ctx.hasUI) {
          const details = await store.details(await fs.realpath(ctx.cwd));
          commandNotice(
            ctx,
            `Atlas is inactive. Use /atlas <plan-name-or-id> to enter an approved plan.\n${ATLAS_USAGE}\n${atlasPlanList(details)}`,
          );
        } else if (ctx.mode === "tui") {
          await dispatchMenu(ctx, store);
        } else {
          await selectDispatchMenu(ctx, store);
        }
      } else if (command.kind === "list") {
        await showText(ctx, "Atlas plans", atlasPlanList(await store.details(await fs.realpath(ctx.cwd))));
      } else if (command.kind === "show") {
        const target = await planDetail(ctx, store, command.selector);
        if (ctx.mode === "tui") await openPlanView(ctx, target, "display");
        else await showText(ctx, `Atlas plan ${target.plan.name}`, atlasPlanText(target));
      } else if (command.kind === "resume") {
        await resumeCommand(ctx, await planDetail(ctx, store, command.selector));
      } else if (command.kind === "rename") {
        await store.rename(command.planId, command.name);
        commandNotice(ctx, `Atlas plan ${command.planId} renamed to ${command.name}.`);
      } else if (command.confirmed || (ctx.hasUI && (await confirmDelete(ctx, (await store.find(command.planId)).name, command.planId)))) {
        await deletePlan(store, command.planId);
        commandNotice(ctx, `Atlas plan ${command.planId} deleted with its evidence.`);
      } else {
        commandNotice(
          ctx,
          ctx.hasUI
            ? "Atlas plan deletion cancelled."
            : `Deleting an Atlas plan is permanent; run /atlas delete ${command.planId} --yes to confirm.`,
          ctx.hasUI ? "info" : "error",
        );
      }
    } catch (error) {
      commandNotice(ctx, `Atlas command refused: ${errorMessage(error)}`, "error");
    } finally {
      await refreshAtlasCompletions(ctx);
    }
  };

  /** Read-only text: an editor dialog when a client can show one, otherwise a transcript message. */
  const showText = async (ctx: ExtensionContext, title: string, text: string): Promise<void> => {
    if (ctx.hasUI) await ctx.ui.editor(`${title} (read-only)`, text);
    else commandNotice(ctx, text);
  };

  const planDetail = async (ctx: ExtensionContext, store: AtlasStore, selector: string): Promise<AtlasPlanDetail> => {
    const plan = await store.find(selector);
    const detail = (await store.details(await fs.realpath(ctx.cwd))).find((item) => item.plan.id === plan.id);
    if (!detail) throw new Error(`Atlas plan ${plan.id} disappeared from the shared store`);
    return detail;
  };

  const confirmDelete = (ctx: ExtensionContext, name: string, planId: string): Promise<boolean> =>
    decide(ctx.ui, deleteDecision(name, planId));

  const deletePlan = (store: AtlasStore, planId: string): Promise<void> =>
    store.delete(
      planId,
      () =>
        [...ownerships].some((ownership) => ownership.store === store && ownership.plan.id === planId) ||
        [...records.values()].some((record) => record.phase === "executing" && record.atlasPlanId === planId),
    );

  /** Same refusals as the dispatch menu, worded for a command line. */
  const resumeRefusal = (target: AtlasPlanDetail): string | undefined =>
    target.started ? dispatchBlock(target, "resume", false) : `Cannot resume ${target.plan.name}: it has not started yet; start it instead`;

  /** `/atlas resume`: dialogs may pick a session; without them only the current session can resume. */
  const resumeCommand = async (ctx: ExtensionContext, target: AtlasPlanDetail): Promise<void> => {
    const blocked = resumeRefusal(target);
    if (blocked) {
      commandNotice(ctx, blocked, "error");
      return;
    }
    if (!ctx.hasUI) {
      const sessionDir = ctx.sessionManager.getSessionDir();
      const sessions = sessionDir ? await findPlanSessions(sessionDir, STATE_ENTRY, target.plan.id) : [];
      const only = sessions.length === 1 ? sessions[0] : undefined;
      if (only?.id !== ctx.sessionManager.getSessionId()) {
        commandNotice(
          ctx,
          sessions.length
            ? `Resuming ${target.plan.name} needs a session choice, which requires an interactive client. Open the session to resume and run /atlas resume ${target.plan.id} there:\n${sessions.map((session) => `- ${session.id} ${formatTime(session.modified)} ${session.path}`).join("\n")}`
            : `Cannot resume: no session in this project has executed ${target.plan.name}; run /atlas start ${target.plan.id}.`,
          "error",
        );
        return;
      }
    }
    const refusal = await resumePlan(ctx, target);
    if (refusal) commandNotice(ctx, refusal, "error");
  };

  const openPlanView = async (
    ctx: ExtensionContext,
    detail: AtlasPlanDetail,
    mode: AtlasPlanViewMode,
    initial?: { rowId: string; evidence?: boolean },
  ): Promise<AtlasPlanViewAction> => {
    let view: AtlasPlanView | undefined;
    // The host calls the factory outside any reactive owner: the view's computations live in a root of their own.
    let disposeView: (() => void) | undefined;
    try {
      return await ctx.ui.custom<AtlasPlanViewAction>(
        (ui, _theme, _keys, done) =>
          createRoot((dispose) => {
            disposeView = dispose;
            view = new AtlasPlanView(
              detail,
              mode,
              (file) => fs.readFile(file, "utf8"),
              done,
              liveModels.get(ctx.sessionManager.getSessionId())?.snapshot.detail.plan.id === detail.plan.id &&
                (mode === "active" || mode === "inspect")
                ? liveModels.get(ctx.sessionManager.getSessionId())
                : undefined,
              () => ui.size(),
              initial,
            );
            return view.view();
          }),
        CONSOLE_OVERLAY,
      );
    } finally {
      view?.dispose();
      disposeView?.();
    }
  };

  async function openAtlasDestination(ctx: ExtensionContext, destination: AtlasDestination): Promise<void> {
    if (!ctx.hasUI || ctx.mode !== "tui" || !mainSession(ctx) || openingAtlas) return;
    const sessionId = ctx.sessionManager.getSessionId();
    openingAtlas = true;
    try {
      const detail = await planDetail(ctx, storeFor(ctx), destination.planId);
      if (ctx.sessionManager.getSessionId() !== sessionId) return;
      if (destination.rowId && !detail.rows.some((row) => row.id === destination.rowId))
        throw new Error(`Unknown Atlas row ${destination.rowId}`);
      await openPlanView(
        ctx,
        detail,
        "inspect",
        destination.rowId ? { rowId: destination.rowId, evidence: destination.evidence } : undefined,
      );
    } catch (error) {
      if (ctx.sessionManager.getSessionId() === sessionId) notify(ctx, `Atlas inspection refused: ${errorMessage(error)}`, "error");
    } finally {
      openingAtlas = false;
    }
  }

  const openAtlasCard = (destination: AtlasDestination): void => {
    if (activeContext) void openAtlasDestination(activeContext, destination);
  };
  pi.registerLinkScheme("atlas");
  pi.on("link_activate", (event, ctx) => {
    const destination = event.scheme === "atlas" ? parseAtlasLink(event.url) : undefined;
    if (destination) return openAtlasDestination(ctx, destination);
  });

  /** Exits right away when every row is done; otherwise asks first. Shared progress is always kept. */
  const exitAtlas = async (ctx: ExtensionContext, record: SessionRecord): Promise<void> => {
    const activePlan = record.ownership?.plan.name ?? record.atlasPlanId ?? "the current plan";
    if (ctx.hasUI) {
      // Exit must never wait on the ledger lock (an evidence capture may hold it), so this
      // advisory count reads the last published ledger directly and authorizes nothing.
      let remaining: number | undefined;
      try {
        const snapshot: unknown = JSON.parse(await fs.readFile(record.ledgerPath ?? "", "utf8"));
        const rows =
          snapshot && typeof snapshot === "object" && "items" in snapshot && "gates" in snapshot
            ? [
                snapshot.items,
                "discoveries" in snapshot ? snapshot.discoveries : [],
                "fixes" in snapshot ? snapshot.fixes : [],
                snapshot.gates,
                "deliveries" in snapshot ? snapshot.deliveries : [],
              ].flatMap((list) => (Array.isArray(list) ? list : []))
            : [];
        if (rows.length) remaining = rows.filter((row) => row?.status !== "done" || !row.receipt).length;
      } catch {
        remaining = undefined;
      }
      if (remaining !== 0) {
        const confirmed = await decide(ctx.ui, exitEarlyDecision(activePlan, remaining));
        if (!confirmed) {
          commandNotice(ctx, "Atlas exit cancelled; Atlas stays active.");
          return;
        }
      }
    }
    await release(ctx, "/atlas", "executing");
  };

  /** Read-only view of the plan this session executes; the only action it offers is exit. */
  const showActivePlan = async (ctx: ExtensionContext, record: SessionRecord): Promise<void> => {
    let detail: AtlasPlanDetail | undefined;
    try {
      detail = (await storeFor(ctx).details(await fs.realpath(ctx.cwd))).find((item) => item.plan.id === record.atlasPlanId);
    } catch (error) {
      commandNotice(ctx, `Atlas plan details are unavailable: ${errorMessage(error)}. Run /atlas exit to leave Atlas.`, "error");
      return;
    }
    if (!detail) {
      commandNotice(
        ctx,
        `Atlas plan ${record.atlasPlanId ?? "(unknown)"} is not in the shared store. Run /atlas exit to leave Atlas.`,
        "error",
      );
      return;
    }
    if (ctx.mode === "tui") {
      if ((await openPlanView(ctx, detail, "active")) === "exit") await exitAtlas(ctx, record);
      return;
    }
    if (!ctx.hasUI) {
      commandNotice(ctx, `Atlas is executing ${detail.plan.name}. Run /atlas exit to leave it.\n\n${atlasPlanText(detail)}`);
      return;
    }
    const keep = "Keep Atlas running";
    const view = "View plan details";
    const exit = "Exit Atlas";
    const running = detail.rows.filter((row) => row.status === "in_progress").map((row) => `${row.id} ${row.title} (${row.agent})`);
    const summary = [`Atlas is executing ${detail.plan.name} (${detail.plan.id})`, detail.status, ...running].join("\n");
    while (true) {
      const choice = await ctx.ui.select(summary, [keep, view, exit]);
      if (choice === view) {
        await ctx.ui.editor(`Atlas plan ${detail.plan.name} (read-only)`, atlasPlanText(detail));
        continue;
      }
      if (choice === exit) await exitAtlas(ctx, record);
      return;
    }
  };

  const planningBlocks = (ctx: ExtensionContext): boolean => {
    const record = records.get(ctx.sessionManager.getSessionId()) ?? rehydrate(ctx);
    if (record?.phase !== "planning" && mainSession(ctx)?.getPlanModeState()?.enabled !== true) return false;
    commandNotice(ctx, "Atlas cannot enter during planning. Exit planning first; Atlas only executes plans with native approval.", "error");
    return true;
  };

  /** Runs in the background so a failed title never affects Atlas. */
  const retitleSession = (ctx: ExtensionContext, plan: AtlasPlan, content?: string): void => {
    const live = mainSession(ctx);
    if (!live) return;
    void (async () =>
      retitleForAtlas(live, { name: plan.name, content: content ?? (await fs.readFile(plan.planFilePath, "utf8")) }))().catch((error) =>
      pi.logger.warn("prometheus could not retitle the Atlas session", { error: errorMessage(error) }),
    );
  };

  /** Binds the plan to the current session; `autoStart` then kicks off execution like native plan approval does. */
  const enterPlan = async (ctx: ExtensionContext, selector: string, autoStart: boolean): Promise<void> => {
    const live = mainSession(ctx);
    if (!live) {
      commandNotice(ctx, "Atlas requires the registered main session.", "error");
      return;
    }
    if (preciseBlocksAtlas(ctx, live) || planningBlocks(ctx)) return;
    const activation = {};
    const record = recordFor(ctx.sessionManager.getSessionId());
    record.phase = "executing";
    record.activation = activation;
    persist(ctx, record);
    try {
      const store = storeFor(ctx);
      const plan = await store.find(selector);
      if (record.phase !== "executing" || record.activation !== activation) throw new Error("Atlas entry changed during plan selection");
      record.atlasPlanId = plan.id;
      record.planSha256 = plan.planSha256;
      record.proposedByToolCallId = plan.proposedByToolCallId;
      record.sourceSessionId = plan.sourceSessionId;
      record.roadmapStage = plan.roadmapStage;
      persist(ctx, record);
      await bindPlan(ctx, record, store, plan, true);
      await syncTools(ctx);
      retitleSession(ctx, plan);
      let modelNotice = "";
      try {
        const model = await applyAtlasModel(live);
        if (model) modelNotice = ` Switched to the atlas model role (${model}).`;
      } catch (error) {
        modelNotice = ` The atlas model role could not be applied (${errorMessage(error)}); the current model is kept.`;
      }
      commandNotice(
        ctx,
        `Atlas entered ${plan.name} (${plan.id}). Shared completed rows and evidence are retained. /atlas shows the plan; /atlas exit leaves Atlas.${modelNotice}`,
      );
      const drift = stageDriftNotice(ctx, plan);
      if (drift) commandNotice(ctx, drift, "warning");
      await refreshAtlasCompletions(ctx);
      if (autoStart) {
        pi.sendMessage(
          {
            customType: ATLAS_START_TYPE,
            content: `Execute the approved plan ${plan.name} (${plan.id}) now. Check \`${LEDGER_TOOL}\` status, then dispatch every ready row to its assigned agent.${drift ? `\n${drift}` : ""}`,
            details: { planId: plan.id },
            display: true,
          },
          { triggerTurn: true, deliverAs: "followUp" },
        );
      }
    } catch (error) {
      if (record.activation !== activation) return;
      record.ledgerError = errorMessage(error);
      publishState(ctx);
      await syncTools(ctx);
      await refreshAtlasCompletions(ctx);
      commandNotice(ctx, pauseMessage(record), "error");
    }
  };

  const isCommandContext = (ctx: ExtensionContext): ctx is ExtensionCommandContext =>
    "newSession" in ctx && typeof ctx.newSession === "function" && "switchSession" in ctx && typeof ctx.switchSession === "function";

  const hasConversation = (ctx: ExtensionContext): boolean =>
    ctx.sessionManager
      .getBranch()
      .some((entry) => entry.type === "message" && (entry.message.role === "user" || entry.message.role === "assistant"));

  /** Returns false when the user backed out, so the dispatch menu reopens. */
  const startPlan = async (ctx: ExtensionContext, target: AtlasPlanDetail): Promise<boolean> => {
    if (hasConversation(ctx)) {
      const fresh = "Start in a new session";
      const here = "Start in this session";
      const choice = await ctx.ui.select(`This session already has a conversation. Where should Atlas run ${target.plan.name}?`, [
        ...(isCommandContext(ctx) ? [fresh] : []),
        here,
        "Cancel",
      ]);
      if (choice !== fresh && choice !== here) return false;
      if (choice === fresh && isCommandContext(ctx) && (await ctx.newSession()).cancelled) {
        commandNotice(ctx, "A new session could not be started; Atlas did not start.", "warning");
        return true;
      }
    }
    await enterPlan(ctx, target.plan.id, true);
    return true;
  };

  /** Returns a refusal to show in the menu, or undefined once the plan is resumed (or the user backed out). */
  const resumePlan = async (ctx: ExtensionContext, target: AtlasPlanDetail): Promise<string | undefined | false> => {
    const live = mainSession(ctx);
    if (!live) return "Atlas requires the registered main session";
    const here = records.get(ctx.sessionManager.getSessionId()) ?? rehydrate(ctx);
    if (here?.phase === "planning" || live.getPlanModeState()?.enabled === true)
      return "Cannot resume during planning; exit planning first";
    const sessionDir = ctx.sessionManager.getSessionDir();
    const sessions = sessionDir ? await findPlanSessions(sessionDir, STATE_ENTRY, target.plan.id) : [];
    if (!sessions.length) return `Cannot resume: no session in this project has executed ${target.plan.name}; press Enter to start it`;
    const currentId = ctx.sessionManager.getSessionId();
    let session = sessions[0];
    if (sessions.length > 1) {
      const labels = sessions.map(
        (candidate) =>
          `${formatTime(candidate.modified)}  ${candidate.title.slice(0, 60) || "Untitled session"}  ${candidate.id.slice(0, 8)}${candidate.id === currentId ? "  (this session)" : ""}`,
      );
      const choice = await ctx.ui.select(`Resume ${target.plan.name} in which session? Most recent first.`, labels);
      if (choice === undefined) return false;
      session = sessions[labels.indexOf(choice)];
    }
    if (!session) return false;
    if (session.id !== currentId) {
      if (!isCommandContext(ctx)) return "Cannot resume from here: switching sessions needs the /atlas command";
      // The host keeps the plan reference across a switch; drop this idle session's stale one so the target can rebind.
      live.setPlanReferencePath(DEFAULT_PLAN_REFERENCE);
      if ((await ctx.switchSession(session.path)).cancelled) return "Session switch was cancelled";
      const restored = records.get(ctx.sessionManager.getSessionId()) ?? rehydrate(ctx);
      if (restored?.phase === "executing") {
        if (restored.atlasPlanId !== target.plan.id) {
          commandNotice(
            ctx,
            `This session is executing another Atlas plan (${restored.atlasPlanId ?? "unknown"}). Run /atlas exit first.`,
            "error",
          );
        } else if (!restored.ledgerError) {
          retitleSession(ctx, target.plan);
          commandNotice(ctx, `Atlas resumed ${target.plan.name} in this session. Send a message to continue; /atlas exit leaves Atlas.`);
          const drift = stageDriftNotice(ctx, target.plan);
          if (drift) commandNotice(ctx, drift, "warning");
        }
        return undefined;
      }
    }
    await enterPlan(ctx, target.plan.id, false);
    return undefined;
  };

  /** Start, resume, delete or rename one plan; `done` closes the dispatch flow, `message` is a refusal to show. */
  const runPlanAction = async (
    ctx: ExtensionContext,
    store: AtlasStore,
    target: AtlasPlanDetail,
    kind: "start" | "resume" | "delete" | "rename",
  ): Promise<{ done: boolean; message?: string }> => {
    if ((kind === "start" || kind === "resume") && preciseBlocksAtlas(ctx, mainSession(ctx))) return { done: true };
    try {
      if (kind === "start") {
        if (await startPlan(ctx, target)) return { done: true };
      } else if (kind === "resume") {
        const refusal = await resumePlan(ctx, target);
        if (refusal === undefined) return { done: true };
        if (refusal) return { done: false, message: refusal };
      } else if (kind === "delete") {
        if (await confirmDelete(ctx, target.plan.name, target.plan.id)) await deletePlan(store, target.plan.id);
      } else {
        const name = await ctx.ui.input("Rename Atlas plan", target.plan.name);
        if (name !== undefined) await store.rename(target.plan.id, name);
      }
    } catch (error) {
      return { done: false, message: `Atlas plan change refused: ${errorMessage(error)}` };
    }
    return { done: false };
  };

  const dispatchMenu = async (ctx: ExtensionContext, store: AtlasStore): Promise<void> => {
    let filter: AtlasFilter = "unfinished";
    let query = "";
    let selectedId: string | undefined;
    let message: string | undefined;
    while (true) {
      const workspace = await fs.realpath(ctx.cwd);
      const details = await store.details(workspace);
      const options = { selectedId, message };
      let disposeMenu: (() => void) | undefined;
      let action: AtlasMenuAction;
      try {
        // The menu takes the editor's place; Tern draws its picker as a sheet of its own. Its computations live in a
        // root of their own, since the host calls the factory outside any reactive owner.
        action = await ctx.ui.custom<AtlasMenuAction>((_ui, _theme, _keys, done) =>
          createRoot((dispose) => {
            disposeMenu = dispose;
            return new AtlasMenu(details, filter, query, done, options).view();
          }),
        );
      } finally {
        disposeMenu?.();
      }
      filter = action.filter;
      query = action.query;
      selectedId = action.planId ?? selectedId;
      message = undefined;
      if (action.kind === "cancel") return;
      const target = details.find((detail) => detail.plan.id === action.planId);
      if (!target) continue;
      let kind = action.kind;
      if (kind === "inspect") {
        const next = await openPlanView(ctx, target, action.filter === "all" ? "display" : "dispatch");
        if (next === "back" || next === "exit") continue;
        kind = next;
      }
      const outcome = await runPlanAction(ctx, store, target, kind);
      if (outcome.done) return;
      message = outcome.message;
    }
  };

  /** The dispatch menu composed from select/confirm/input/editor for clients without terminal components (RPC, ACP). */
  const selectDispatchMenu = async (ctx: ExtensionContext, store: AtlasStore): Promise<void> => {
    const actions = {
      start: "Start",
      resume: "Resume",
      view: "View details",
      rename: "Rename",
      delete: "Delete",
      back: "Back",
    } as const;
    let filter: AtlasFilter = "unfinished";
    let message: string | undefined;
    while (true) {
      const details = (await store.details(await fs.realpath(ctx.cwd))).filter((detail) => filter === "all" || detail.unfinished);
      const labels = details.map(({ plan, status }) => `${plan.name} — ${status} (${plan.id})`);
      const toggle = filter === "unfinished" ? "Show all plans (display only)" : "Show unfinished plans";
      const close = "Close";
      const heading =
        filter === "all"
          ? "All plans; display only. Show unfinished plans to start or resume."
          : details.length
            ? "Unfinished plans"
            : "No unfinished plans";
      const choice = await ctx.ui.select([`Atlas Dispatch: ${heading}`, message].filter(Boolean).join("\n"), [...labels, toggle, close]);
      message = undefined;
      if (choice === undefined || choice === close) return;
      if (choice === toggle) {
        filter = filter === "unfinished" ? "all" : "unfinished";
        continue;
      }
      const target = details[labels.indexOf(choice)];
      if (!target) continue;
      const offered =
        filter === "all"
          ? [actions.view, actions.rename, actions.delete, actions.back]
          : [actions.start, actions.resume, actions.view, actions.rename, actions.delete, actions.back];
      let note: string | undefined;
      while (true) {
        const picked = await ctx.ui.select(
          [`${target.plan.name} (${target.plan.id})`, target.status, note].filter(Boolean).join("\n"),
          offered,
        );
        note = undefined;
        if (picked === undefined || picked === actions.back) break;
        if (picked === actions.view) {
          await ctx.ui.editor(`Atlas plan ${target.plan.name} (read-only)`, atlasPlanText(target));
          continue;
        }
        const kind =
          picked === actions.start ? "start" : picked === actions.resume ? "resume" : picked === actions.rename ? "rename" : "delete";
        const blocked = kind === "start" ? dispatchBlock(target, "start", false) : kind === "resume" ? resumeRefusal(target) : undefined;
        if (blocked) {
          note = blocked;
          continue;
        }
        const outcome = await runPlanAction(ctx, store, target, kind);
        if (outcome.done) return;
        message = outcome.message;
        break;
      }
    }
  };

  const activate = async (ctx: ExtensionContext): Promise<boolean> => {
    const live = mainSession(ctx);
    if (!live) {
      notify(ctx, "Prometheus runs in the main session only.", "warning");
      return false;
    }
    try {
      loadRequiredPromptAssets();
    } catch (error) {
      const detail = errorMessage(error);
      pi.logger.warn("prometheus refused activation without prompt assets", { error: detail });
      notify(ctx, `Prometheus could not load its prompt assets (${detail}); activation was refused.`, "error");
      return false;
    }
    const record = recordFor(ctx.sessionManager.getSessionId());
    if (record.phase === "executing") {
      notify(ctx, "Atlas is active. Run /atlas exit before entering Prometheus planning.", "error");
      return false;
    }
    if (record.phase !== "planning") {
      record.phase = "planning";
      record.planFilePath = undefined;
      record.planSha256 = undefined;
      record.atlasPlanId = undefined;
      record.sourceSessionId = undefined;
      record.roadmapStage = undefined;
      record.ledgerError = undefined;
      record.proposedByToolCallId = undefined;
      record.offeredForModeEntryId = undefined;
      record.suppressedForModeEntryId = undefined;
      record.proposalAwaitingApproval = false;
      record.approvalCompactionPending = false;
      record.compactHandoffPending = false;
      record.offerPendingForModeEntryId = undefined;
      record.planningModeEntryId = planModeEpisodeId(ctx);
      record.ledgerPath = undefined;
      record.lastContinuationLedgerStamp = undefined;
      record.stallCount = 0;
      record.reviewRounds = undefined;
    }
    persist(ctx, record);
    if (live.getPlanModeState()?.enabled === true) await syncTools(ctx);
    return true;
  };

  /**
   * Count one plan-review round per review dispatch while planning. At the limit, ask the user to add rounds for
   * this plan or stop; without a user to ask, stop. Returns a block reason, or undefined to let the round run.
   */
  const reviewRoundBlockReason = async (ctx: ExtensionContext, record: SessionRecord): Promise<string | undefined> => {
    const configured = reviewRoundLimits.get(ctx.sessionManager.getSessionId()) ?? DEFAULT_REVIEW_ROUND_LIMIT;
    record.reviewRounds ??= { used: 0, extra: 0 };
    const rounds = record.reviewRounds;
    const stopGuidance =
      "Do not dispatch more Momus or Oracle plan reviews for this plan. Propose it now as it stands by calling the propose tool with title set to the slug, and list every outstanding eligible blocker from the latest round in the proposal summary so the user can weigh them at approval.";
    while (configured > 0 && rounds.used >= configured + rounds.extra) {
      const limit = configured + rounds.extra;
      if (!ctx.hasUI) return `Plan review reached its limit of ${limit} rounds and no user is available to raise it. ${stopGuidance}`;
      const raise = "Raise the limit for this plan";
      const stop = "Stop reviewing and propose the plan with its open blockers";
      const choice = await ctx.ui.select(`Plan review has used all ${limit} rounds allowed for this plan. Raise the limit, or stop here?`, [
        raise,
        stop,
      ]);
      if (choice === stop) return `The user stopped plan review at its limit of ${limit} rounds. ${stopGuidance}`;
      if (choice !== raise) {
        return "The user dismissed the review-round limit prompt. Do not dispatch another plan review now; ask the user whether to keep reviewing or to propose the plan as it stands.";
      }
      const answer = (await ctx.ui.input("Additional review rounds for this plan", String(configured)))?.trim();
      if (answer && /^[1-9]\d*$/.test(answer) && Number.isSafeInteger(Number(answer))) rounds.extra += Number(answer);
      else if (answer !== undefined) notify(ctx, `"${answer}" is not a positive whole number of rounds.`, "warning");
    }
    rounds.used += 1;
    persist(ctx, record);
    return undefined;
  };

  const toolProvenance = (toolName: string) => {
    try {
      return pi.getAllTools().find((tool) => tool.name === toolName)?.sourceInfo;
    } catch (error) {
      pi.logger.warn("prometheus could not inspect tool provenance", { toolName, error: errorMessage(error) });
      return undefined;
    }
  };

  const provenanceBlockReason = (toolName: string, trusted?: TrustedToolSources): string | undefined => {
    const provenance = toolProvenance(toolName);
    const trustedPrometheusTool =
      PLUGIN_OWNED_TOOLS[toolName] === true && provenance?.source === "extension" && provenance.path === RUNTIME_SOURCE_PATH;
    return executionToolSourceBlockReason(toolName, provenance?.source, trustedPrometheusTool, trusted, provenance?.path);
  };

  const trustedProposalResult = (live: AgentSession, toolName: string): boolean => {
    if (toolName !== "propose" || live.extensionRunner?.getRegisteredTool(toolName)) return false;
    return toolProvenance(toolName)?.source === "builtin";
  };

  /** Refuses a Prometheus proposal Atlas could not execute, before the native approval overlay opens. */
  const proposalGrammarBlockReason = async (
    ctx: ExtensionContext,
    statePlanFilePath: string,
    title: unknown,
  ): Promise<string | undefined> => {
    if (typeof title !== "string") return undefined;

    let selected: ResolvedApprovedPlan;
    const localProtocolOptions = localOptions(ctx);
    try {
      selected = await resolveApprovedPlan({
        suppliedTitle: title.trim(),
        statePlanFilePath,
        readPlan: (url) => readPlanFile(url, { localProtocolOptions, cwd: ctx.sessionManager.getCwd() }),
        listPlanFiles: () => listPlanFiles({ localProtocolOptions }),
      });
    } catch {
      // The host resolves the plan itself and reports a missing file.
      return undefined;
    }
    const { planFilePath: planUrl, planContent: content } = selected;
    if (!canonicalPlanPath(planUrl).startsWith("local://")) {
      return `Prometheus refused the plan at ${planUrl}. Write it to \`local://<slug>-plan.md\` and call \`propose\` with \`title\` set to that slug.`;
    }
    const { items, errors, roadmapCriteria } = parsePlanChecklist(content, availableAgents());
    const reasons: string[] = [];
    if (errors.length) {
      reasons.push(
        `Prometheus refused this proposal: ${planUrl} does not follow the plan grammar Atlas executes (${errors.join("; ")}). Rewrite it with \`## Tasks\` (sequential T rows with Agent, Depends on and Acceptance) and \`## Final gates\` (exactly F1–F4 with their required titles), then propose again.`,
      );
    }
    if (!errors.length) {
      const tierReason = await tierBlockReason(ctx, items);
      if (tierReason) reasons.push(tierReason);
    }
    // Coverage is declared before approval only against a roadmap that reports the stage's current criteria.
    const stage = roadmap.requestBinding(ctx.sessionManager.getSessionId())?.stage;
    const coverage = stage?.criteria ? checkRoadmapCriteria(roadmapCriteria, { id: stage.id, criteria: stage.criteria }) : undefined;
    if (coverage && "error" in coverage) {
      reasons.push(`Prometheus refused this proposal: in ${planUrl}, ${coverage.error} Then propose again.`);
    }
    return reasons.length ? reasons.join("\n") : undefined;
  };

  const planningBlock = async (ctx: ExtensionContext): Promise<string> => {
    const roster = availableAgents();
    const agentBlock = roster
      ? `<available-agents>\n${roster.join("\n") || "(none; spawning is disabled)"}\n</available-agents>`
      : '<available-agents status="unknown">The task tool\'s spawnable-agent list could not be parsed; use only known agents with documented fallbacks.</available-agents>';
    const guidance =
      "Choose the most specific listed specialist for each Agent: row; prefer installed specialist agents (including omo-toolkit) over task/sonic. Names not listed are allowed only when they have a known fallback. Pass this exact available-agents list (or unknown) into every Momus review binding.";
    const sessionId = ctx.sessionManager.getSessionId();
    const roundLimit = reviewRoundLimits.get(sessionId) ?? DEFAULT_REVIEW_ROUND_LIMIT;
    const roundLimitLabel = roundLimit === 0 ? "unlimited" : String(roundLimit + (records.get(sessionId)?.reviewRounds?.extra ?? 0));
    const reviewPolicy =
      `<review-policy level="${reviewLevels.get(sessionId) ?? "ask"}" round-limit="${roundLimitLabel}">` +
      "Apply this session's plan-review setting in section 7 of the planning skill. The plugin counts and enforces the round limit.</review-policy>\n" +
      `<delivery-policy mode="${deliverySettings.get(sessionId) ?? "ask"}">` +
      "Apply this session's delivery setting from the Delivery rule in section 4 of the planning skill.</delivery-policy>" +
      ((await isGitWorkTree(ctx.cwd)) ? "" : `\n${NON_GIT_PLANNING}`);
    try {
      return `${PLANNING_PREAMBLE}\n\n${agentBlock}\n${guidance}\n\n${reviewPolicy}\n\n${loadPromptAsset(SKILL_ASSET)}`;
    } catch (error) {
      const detail = errorMessage(error);
      pi.logger.warn("prometheus planning asset became unavailable", { error: detail });
      notify(ctx, `Prometheus planning instructions could not be loaded (${detail}).`, "error");
      return `${PLANNING_PREAMBLE}\n\n${agentBlock}\n${guidance}\n\n${reviewPolicy}`;
    }
  };

  const atlasBlock = async (ctx: ExtensionContext, record: SessionRecord): Promise<string> => {
    const planPath = record.planFilePath ?? "unavailable (retain the inline native plan and report this recovery limitation)";
    const taskIssue =
      provenanceBlockReason("task") ??
      (pi.getActiveTools().includes("task") ? undefined : "the native task tool is disabled in this session");
    const capability = taskIssue
      ? `\n\n<capability-block>The required native task tool is unavailable: ${taskIssue}. Report this blocker; do not implement in the parent.</capability-block>`
      : "";
    const ledger = await readLedger(ctx, record);
    const ledgerBlock = ledger
      ? `\n\n<execution-ledger path="${record.ledgerPath}">\n${ledgerSummary(ledger)}\n</execution-ledger>`
      : `\n\n<execution-ledger status="paused">${pauseMessage(record)}</execution-ledger>`;
    const workspace = (await isGitWorkTree(ctx.cwd)) ? "" : `\n\n${NON_GIT_EXECUTION}`;
    const reports = progressReports.get(ctx.sessionManager.getSessionId()) ? `\n\n${PROGRESS_REPORTS_EXECUTION}` : "";
    const decisions = decisionSettings.get(ctx.sessionManager.getSessionId()) ?? DEFAULT_DECISION_SETTINGS;
    const decisionPolicy =
      `\n\n<decision-policy retry="${decisions.retry}" amend="${decisions.amend}" release="${decisions.release}" ask-timeout-minutes="${decisions.timeoutMs / 60_000}" auto-retry-limit="${decisions.autoRetryLimit || "unlimited"}">` +
      'Apply this session\'s decision settings as "Decision settings" describes. The plugin settles each decision and enforces the limit.</decision-policy>';
    const header = `${EXECUTION_PREAMBLE}\n\n<approved-plan-reference path="${planPath}" provenance="native-propose" />${ledgerBlock}${capability}${workspace}${reports}${decisionPolicy}`;
    try {
      return `${header}\n\n${loadPromptAsset(ATLAS_ASSET)}`;
    } catch (error) {
      const detail = errorMessage(error);
      pi.logger.warn("prometheus Atlas asset became unavailable", { error: detail });
      notify(ctx, `Prometheus could not load the Atlas asset (${detail}); the execution guard remains active.`, "error");
      return header;
    }
  };

  const enterExecution = async (ctx: ExtensionContext, record: SessionRecord, handoff?: string): Promise<void> => {
    if (record.phase !== "planning") return;
    const { planFilePath: sourcePlanPath, planSha256, sourceSessionId, proposedByToolCallId } = record;
    record.phase = "executing";
    const activation = {};
    record.activation = activation;
    record.proposalAwaitingApproval = false;
    record.approvalCompactionPending = false;
    record.offeredForModeEntryId = undefined;
    record.offerPendingForModeEntryId = undefined;
    record.planningModeEntryId = undefined;
    record.lastContinuationLedgerStamp = undefined;
    record.stallCount = 0;
    persist(ctx, record);
    try {
      const live = mainSession(ctx);
      if (!sourcePlanPath?.startsWith("local://") || !sourceSessionId || !proposedByToolCallId || !planSha256) {
        throw new Error("Legacy or incomplete proposal provenance requires fresh native reapproval; existing artifacts are preserved");
      }
      if (!live || live.getPlanModeState()?.enabled === true || !planReferencesMatch(live.getPlanReferencePath(), sourcePlanPath)) {
        throw new Error("the native approved plan reference is unavailable or changed");
      }
      const content = await fs.readFile(resolveLocalUrlToPath(sourcePlanPath, localOptions(ctx)), "utf8");
      if (planDigest(content) !== planSha256 || (handoff !== undefined && !inlinesApprovedPlan(handoff, sourcePlanPath, content))) {
        throw new Error("the approved plan differs from the exact native proposal");
      }
      if (record.phase !== "executing" || record.activation !== activation) throw new Error("Atlas exited before shared approval storage");
      const store = storeFor(ctx);
      const plan = await store.create({
        name: path.posix.basename(sourcePlanPath).replace(/(?:-plan)?\.md$/, ""),
        content,
        cwd: await fs.realpath(ctx.cwd),
        sourcePlanPath,
        sourceSessionId,
        proposedByToolCallId,
        availableAgents: availableAgents(),
        roadmapStage: record.roadmapStage,
      });
      await planReviews.flush();
      const reviewWarning = (error: unknown) => {
        pi.logger.warn("prometheus could not copy diagnostic plan reviews into the approved bundle", { error: errorMessage(error) });
      };
      let reviewHistory: unknown;
      try {
        reviewHistory = JSON.parse(
          await fs.readFile(resolveLocalUrlToPath(prometheusArtifactUrl(sourcePlanPath), localOptions(ctx)), "utf8"),
        ).reviewHistory;
      } catch (error) {
        reviewWarning(error);
      }
      await copyPlanReviews(
        resolveLocalUrlToPath(sourcePlanPath, localOptions(ctx)),
        path.join(plan.directory, "reviews"),
        reviewWarning,
        reviewHistory,
      );
      if (record.phase !== "executing" || record.activation !== activation)
        throw new Error("Atlas exited while the approved plan was being stored");
      record.atlasPlanId = plan.id;
      persist(ctx, record);
      await bindPlan(ctx, record, store, plan, false);
      retitleSession(ctx, plan, content);
      notify(ctx, `${EXECUTION_START_NOTICE} Plan: ${plan.name} (${plan.id}).`);
    } catch (error) {
      if (record.activation === activation) {
        record.ledgerError = errorMessage(error);
        publishState(ctx);
        notify(ctx, pauseMessage(record), "error");
      }
    }
  };

  pi.on("input", async (event, ctx) => {
    const live = mainSession(ctx);
    if (live) restoreApprovalTiers(live);
    const current = records.get(ctx.sessionManager.getSessionId()) ?? rehydrate(ctx);
    if (current && event.source !== "extension") current.stallCount = 0;
    const atlas = parseAtlasCommand(event.text);
    if (atlas) {
      // Plan selectors run here; the registered command handles the rest.
      // The dispatch menu and session-switching resume need the host command context, which only the registered command gets.
      const needsCommandContext = !atlas.selector || parseAtlasSubcommand(atlas.selector).kind === "resume";
      if (needsCommandContext && event.source === "interactive" && current?.phase !== "executing") return undefined;
      await atlasCommand(atlas.selector, ctx);
      return { handled: true };
    }
    if (current?.phase === "executing" && /^\/(?:prometheus|plan)(?:[ \t]|$)/.test(event.text.trim())) {
      notify(ctx, "Atlas is active. Run /atlas exit before entering or changing planning mode.", "error");
      return { handled: true };
    }
    const command = parsePrometheusCommand(event.text);
    if (!command) {
      const trimmed = event.text.trim();
      if (trimmed.startsWith("/") && current?.phase === "planning") current.proposalAwaitingApproval = false;
      if (trimmed.startsWith("/") && current?.phase === "planning") current.approvalCompactionPending = false;
      if (trimmed.startsWith("/") && current?.phase === "planning") publishState(ctx);
      return undefined;
    }
    if (!live) {
      notify(ctx, "Prometheus requires the registered main session; this host/session cannot enter it.", "error");
      return { handled: true };
    }
    const record = records.get(ctx.sessionManager.getSessionId()) ?? rehydrate(ctx);
    const planModeActive = live.getPlanModeState()?.enabled === true;
    if (record?.phase === "planning") {
      if (ctx.mode === "tui" && planModeActive) return { text: "/plan" };
      await release(ctx, "/prometheus", "planning");
      return planModeActive ? { text: "/plan" } : { handled: true };
    }
    if (planningModeConflict(ctx, live)) return { handled: true };
    if (planModeDisabled(live)) {
      notify(ctx, PLAN_MODE_DISABLED, "error");
      return { handled: true };
    }
    if (!(await activate(ctx))) return { handled: true };
    if (planModeActive) {
      notify(ctx, "Prometheus planning is active in this native plan-mode session.");
      return command.prompt ? { text: command.prompt } : { handled: true };
    }
    notify(ctx, "Prometheus planning is active — entering native plan mode.");
    return { text: command.prompt ? `/plan ${command.prompt}` : "/plan" };
  });

  const commandHandler = async (args: string, ctx: ExtensionCommandContext): Promise<void> => {
    const prompt = args.trim();
    const live = mainSession(ctx);
    if (!live) {
      commandNotice(ctx, "Prometheus requires the registered main session and is unavailable in this host/session.", "error");
      return;
    }
    const record = records.get(ctx.sessionManager.getSessionId()) ?? rehydrate(ctx);
    if (record?.phase === "executing") {
      commandNotice(ctx, "Atlas is active. /prometheus cannot release it; run /atlas exit.", "error");
      return;
    }
    if (record?.phase === "planning") {
      await release(ctx, "/prometheus", "planning");
      return;
    }
    if (planningModeConflict(ctx, live)) return;
    if (planModeDisabled(live)) {
      commandNotice(ctx, PLAN_MODE_DISABLED, "error");
      return;
    }
    if (live.getPlanModeState()?.enabled !== true) {
      commandNotice(
        ctx,
        `Prometheus cannot enter native plan mode through a ${ctx.mode} extension command. Enter native /plan first, then run /prometheus.`,
        "error",
      );
      return;
    }
    if (!(await activate(ctx))) return;
    if (prompt) pi.sendUserMessage(prompt);
    notify(ctx, "Prometheus planning is active in this native plan-mode session.");
  };

  pi.registerCommand("prometheus", {
    description:
      "[request]: toggle Prometheus planning mode (Metis, Momus); when entering, a request is sent as the first planning message",
    handler: commandHandler,
  });

  pi.registerCommand("atlas", {
    description: "Open Atlas Dispatch, enter an approved plan, or view the running plan; /atlas exit leaves Atlas",
    getArgumentCompletions: (prefix) => atlasArgumentCompletions(prefix, atlasPlans),
    handler: atlasCommand,
  });

  const z = pi.zod;
  const activateParameters = z.object({});
  const releaseParameters = z.object({
    reason: z.string().describe("Concise summary of completed child-produced evidence shown to the user before release"),
  });
  const ledgerParameters = z.object({
    action: z
      .enum(["status", "start", "done", "fail", "retry", "verify", "block", "reopen", "await", "fix", "discover", "triage", "amend"])
      .describe(
        "status shows every row; start, done, fail, block, and reopen change id; await marks a live child waiting on a user-only step; fail authenticates native terminal diagnostics once, exempting only native-proven pre-execution dispatch rejection from retry accounting; retry opens a granted window, with optional timeLimit honored only when the user confirms it in the dialog, and on a diverging row asks the user how it ends; verify binds a fresh HEAVY verifier with its scope and lists earlier diagnostic paths, replacing cancelled verification directly after native settlement; harness verifier failure retains implementation, product/unknown reopens it; reopen deliberately discards implementation; fix appends X for rejecting F1–F4 or P1; discover records D or deferred O; triage disposes O; amend confirms a T/D/X acceptance ruling",
      ),
    id: z
      .string()
      .optional()
      .describe(
        "Row id such as T3, D1, X1, F2, or P1, or a deferred finding id such as O2 for triage; required for every action except status and an out-of-scope discover. amend: a T, D or X row that is not in progress",
      ),
    evidence: z
      .string()
      .optional()
      .describe(
        "Inspected evidence required for done, fail, block, fix (the origin's rejection), and discover (scope reason). await: the question or user-only step the child waits on. retry: the changed hypothesis/reason for another window, with acceptance unchanged; for a diverging row, the remaining finding and its measured consequence. triage: TODO id, duplicate reference, wontfix reason, or optional report note. amend: what changed and why. Structured gate/verifier verdicts come from native output, not this text",
      ),
    childAgentId: z
      .string()
      .optional()
      .describe("Exact owned native child id for done or fail; fail may omit it only for an authenticated native pre-spawn failure"),
    check: z.string().optional().describe("fail: the failing acceptance check or command, inspected in native output"),
    firstError: z.string().optional().describe("fail: the first meaningful error line; volatile metadata is normalized by code"),
    failureClass: z
      .enum(["product", "harness", "unknown"])
      .optional()
      .describe("fail: harness only with evidence that product behavior was never exercised; unknown counts (default)"),
    timeLimit: z
      .string()
      .optional()
      .describe(
        "retry only: <N>h, integer hours 1–72, for this and later windows. Honored only when the user confirms this limit in the dialog; ignored for a setting-granted window and when resolving a diverging row. Omit to keep the current approved limit (default 4h)",
      ),
    title: z.string().optional().describe("Required for fix and discover: the correction or finding"),
    acceptance: z
      .string()
      .optional()
      .describe(
        "Required for fix and in-scope discover: the observable check that proves the work. amend: the complete acceptance text now in force for the row, replacing the previous one, not a delta. retry of a diverging row: the complete acceptance text in force if the owner accepts the remaining finding as a known limitation",
      ),
    scope: z
      .enum(["in", "out", "full"])
      .optional()
      .describe(
        "discover (required): in = a defect inside this change's blast radius (new D row); out = outside it (deferred, no row). start of a gate or verify: full forces a full pass where the ledger would bind a confirmation pass, as after a reimplementation",
      ),
    blocksOrigin: z
      .boolean()
      .optional()
      .describe(
        "In-scope discover only: true when this defect blocks the origin row's acceptance; otherwise the D row waits for its origin",
      ),
    tier: z
      .enum(["LIGHT", "HEAVY"])
      .optional()
      .describe(
        "fix and in-scope discover: HEAVY for auth, security, migrations, concurrency, persistence formats, public API, or data-loss risk (default LIGHT). A fix for F2, F3 or F4 is always LIGHT: that gate's rerun checks the repair",
      ),
    agent: z
      .string()
      .optional()
      .describe(
        "fix and discover: agent that performs the work (default task). verify: the verifier agent (default deep-high, falling back to task). start: the listed agent to dispatch when the row shows unavailable, i.e. neither its requested agent nor a fallback can be spawned; pick the most specific fit for the row's work",
      ),
    disposition: z
      .enum(["todo", "duplicate", "wontfix", "report"])
      .optional()
      .describe(
        "Required for triage: todo = you created a Roadmap TODO with roadmap_todo add (roadmap usable in this repository); duplicate = already tracked elsewhere; wontfix = deliberately not pursued; report = only listed in the final report (no roadmap usable in this repository)",
      ),
  });
  type LedgerParams = {
    action:
      | "status"
      | "start"
      | "done"
      | "fail"
      | "retry"
      | "verify"
      | "block"
      | "reopen"
      | "await"
      | "fix"
      | "discover"
      | "triage"
      | "amend";
    id?: string;
    evidence?: string;
    childAgentId?: string;
    check?: string;
    firstError?: string;
    failureClass?: FailureClass;
    timeLimit?: string;
    title?: string;
    acceptance?: string;
    scope?: "in" | "out" | "full";
    blocksOrigin?: boolean;
    tier?: "LIGHT" | "HEAVY";
    agent?: string;
    disposition?: "todo" | "duplicate" | "wontfix" | "report";
  };

  registerMessageTitle(pi, COMMAND_STATUS_TYPE, "Prometheus");
  registerMessageTitle(pi, ATLAS_START_TYPE, "Atlas", openAtlasCard);

  pi.registerTool({
    name: ACTIVATE_TOOL,
    sourcePath: RUNTIME_SOURCE_PATH,
    label: "Prometheus Activate",
    description:
      "Offer the user Prometheus deep planning for a complex request in native plan mode. Takes no arguments: the plugin shows the choice itself and activates Prometheus only when the user picks it.",
    parameters: activateParameters,
    ...activateCard,
    defaultInactive: true,
    loadMode: "essential",
    approval: "read",
    execute: async (_toolCallId, _params: typeof activateParameters.infer, signal, _onUpdate, ctx) => {
      const refuse = (text: string) => ({ content: [{ type: "text" as const, text }], isError: true, details: {} });
      const live = mainSession(ctx);
      const sessionId = ctx.sessionManager.getSessionId();
      const record = records.get(sessionId) ?? rehydrate(ctx) ?? recordFor(sessionId);
      const episodeId = planModeEpisodeId(ctx);
      const offerable = () =>
        live?.getPlanModeState()?.enabled === true &&
        record.phase === "idle" &&
        episodeId !== undefined &&
        planModeEpisodeId(ctx) === episodeId;
      if (!ctx.hasUI || !offerable()) {
        return refuse("Prometheus can be offered only in the interactive main session, in native plan mode, before planning has started.");
      }
      if (record.suppressedForModeEntryId === episodeId) {
        return refuse("The user already kept standard planning for this plan-mode episode. Continue native planning.");
      }
      const choice = await ctx.ui.select(
        "This request looks complex. Plan it with Prometheus?",
        [STANDARD_PLANNING_CHOICE, PROMETHEUS_PLANNING_CHOICE],
        signal ? { initialIndex: 1, signal } : { initialIndex: 1 },
      );
      if (!offerable()) return refuse("Plan mode changed while the choice was open; nothing was activated.");
      if (choice !== PROMETHEUS_PLANNING_CHOICE) {
        record.suppressedForModeEntryId = episodeId;
        persist(ctx, record);
        await syncTools(ctx);
        return {
          content: [
            {
              type: "text" as const,
              text: "The user kept standard planning. Continue ordinary native plan mode; Prometheus is not offered again in this plan-mode episode.",
            },
          ],
          details: { activated: false },
        };
      }
      if (!(await activate(ctx))) return refuse("Prometheus prompt assets are unavailable; activation was refused.");
      return {
        content: [
          {
            type: "text" as const,
            text: "Prometheus activated. The complete workflow is injected for the next model step and subsequent planning turns.",
          },
        ],
        details: { activated: true },
      };
    },
  });

  pi.registerTool({
    name: RELEASE_TOOL,
    sourcePath: RUNTIME_SOURCE_PATH,
    label: "Atlas Release",
    description:
      "After every delegated plan item and final gate has verified child evidence, request the release of Atlas, settled by the user's confirmation or the atlasRelease setting. Refused while execution-ledger rows remain unfinished or any deferred finding lacks a triage; never releases unless that decision approves.",
    parameters: releaseParameters,
    ...releaseCard,
    defaultInactive: true,
    loadMode: "essential",
    approval: "read",
    execute: async (_toolCallId, params: { reason: string }, _signal, _onUpdate, ctx) => {
      const live = mainSession(ctx);
      const record = records.get(ctx.sessionManager.getSessionId()) ?? rehydrate(ctx);
      if (!live || record?.phase !== "executing") {
        return {
          content: [{ type: "text" as const, text: "Atlas execution is not active in this main session." }],
          isError: true,
          details: {},
        };
      }
      const ownership = record.ownership;
      const ledger = await readLedger(ctx, record);
      if (!ledger) return { content: [{ type: "text" as const, text: pauseMessage(record) }], isError: true, details: {} };
      if (!isComplete(ledger)) {
        const unfinished = ledgerRows(ledger).filter((item) => item.status !== "done");
        return {
          content: [
            {
              type: "text" as const,
              text: `Release refused: unfinished ledger rows remain (${unfinished.map((item) => `${item.id} ${item.status}`).join(", ")}). Keep delegating.\n\n${ledgerSummary(ledger)}`,
            },
          ],
          isError: true,
          details: { unfinished: unfinished.map(rowSummary), progress: ledgerProgress(ledger) },
        };
      }
      const untriaged = untriagedFindings(ledger);
      if (untriaged.length) {
        return {
          content: [
            {
              type: "text" as const,
              text: `Release refused: deferred findings still lack a triage (${untriaged.map((finding) => `${finding.id} ${finding.title}`).join("; ")}). Record each one's disposition with atlas_ledger triage (create a Roadmap TODO with roadmap_todo add first when the roadmap is usable in this repository), then list every finding with its disposition in the final report.\n\n${ledgerSummary(ledger)}`,
            },
          ],
          isError: true,
          details: {
            untriaged: untriaged.map((finding) => finding.id),
            findings: untriaged.map((finding) => ({ id: finding.id, title: finding.title })),
            progress: ledgerProgress(ledger),
          },
        };
      }
      const decisions = decisionSettings.get(ctx.sessionManager.getSessionId()) ?? DEFAULT_DECISION_SETTINGS;
      let settled: Settled | undefined = { accepted: false, decidedBy: "user" };
      try {
        settled = await settle(
          ctx.hasUI ? ctx.ui : undefined,
          decisions.release,
          releaseDecision(params.reason.trim()),
          decisions.timeoutMs,
        );
      } catch (error) {
        pi.logger.warn("prometheus release confirmation failed", { error: errorMessage(error) });
      }
      if (!settled) {
        return {
          content: [{ type: "text" as const, text: "No confirmation UI is available. Ask the user to run /atlas exit." }],
          isError: true,
          details: {},
        };
      }
      const bySetting = settledBySetting("atlasRelease", decisions.release, settled, decisions.timeoutMs);
      if (!settled.accepted) {
        return {
          content: [
            {
              type: "text" as const,
              text: bySetting
                ? `${bySetting} Atlas stays active until the user runs /atlas exit; report completion and stop dispatching.`
                : "The user did not release the guard. Keep delegating.",
            },
          ],
          isError: true,
          details: {},
        };
      }
      try {
        if (record.ownership !== ownership) throw new Error("The Atlas attachment changed while awaiting confirmation");
        await withExecutionLedger(ctx, record, (current) => {
          if (!isComplete(current)) throw new Error("Completion evidence changed while awaiting confirmation; release refused");
          if (untriagedFindings(current).length) throw new Error("A deferred finding lost its triage while awaiting confirmation");
        });
        if (record.ownership !== ownership) throw new Error("The Atlas attachment changed during confirmation");
        await release(ctx, bySetting ? "setting-approved completion release" : "human-confirmed completion release", "executing");
        return {
          content: [
            {
              type: "text" as const,
              text: bySetting
                ? `Atlas exited. ${bySetting} Shared evidence and progress are preserved.`
                : "Atlas exited by the user; shared evidence and progress are preserved.",
            },
          ],
          details: {},
        };
      } catch (error) {
        return { content: [{ type: "text" as const, text: `Release refused: ${errorMessage(error)}` }], isError: true, details: {} };
      }
    },
  });

  /**
   * `atlas_ledger amend`: the `atlasAmend` setting settles the ruling, by default through the user's dialog, before
   * anything is written, outside the ledger lock because the answer may take hours. Model text alone never records a ruling.
   */
  const recordRuling = async (ctx: ExtensionContext, record: SessionRecord, params: LedgerParams) => {
    const fail = (text: string) => ({ content: [{ type: "text" as const, text }], isError: true, details: {} });
    const refused = (error: unknown) =>
      fail(
        `Ledger operation refused: ${errorMessage(error)}. Execution requires a valid shared approved ledger; /atlas exit remains the user exit.`,
      );
    const ownership = record.ownership;
    const id = params.id?.trim() ?? "";
    let proposal: { rowId: string; title: string; current: string; currentRuling?: string; acceptance: string; note: string };
    try {
      proposal = await withExecutionLedger(ctx, record, (ledger) => {
        const checked = checkAmendment(ledger, id, params.acceptance, params.evidence);
        const current = effectiveAcceptance(ledger, checked.row);
        return {
          rowId: checked.row.id,
          title: checked.row.title,
          current: current.text,
          currentRuling: current.ruling?.id,
          acceptance: checked.acceptance,
          note: checked.note,
        };
      });
    } catch (error) {
      return refused(error);
    }
    const decisions = decisionSettings.get(ctx.sessionManager.getSessionId()) ?? DEFAULT_DECISION_SETTINGS;
    let settled: Settled | undefined;
    try {
      settled = await settle(ctx.hasUI ? ctx.ui : undefined, decisions.amend, amendDecision(proposal), decisions.timeoutMs);
    } catch (error) {
      pi.logger.warn("prometheus ruling confirmation failed", { error: errorMessage(error) });
      return fail(`Ruling refused: the confirmation dialog failed, so nothing was recorded. ${RULING_FALLBACK}`);
    }
    if (!settled) {
      return fail(
        `Ruling refused: no confirmation dialog is available, and an acceptance change needs the user's confirmation. ${RULING_FALLBACK}`,
      );
    }
    const bySetting = settledBySetting("atlasAmend", decisions.amend, settled, decisions.timeoutMs);
    if (!settled.accepted) {
      return fail(
        bySetting
          ? `${bySetting} Nothing was recorded for ${proposal.rowId}; the row keeps its current acceptance. Report the blocker. ${RULING_FALLBACK}`
          : `The user declined the ruling for ${proposal.rowId}; nothing was recorded. The row keeps its current acceptance; take the decision back to the user or report the blocker.`,
      );
    }
    const decidedBy = settled.decidedBy;
    try {
      if (record.ownership !== ownership) throw new Error("The Atlas attachment changed while awaiting confirmation");
      return await withExecutionLedger(ctx, record, (ledger) => {
        const checked = checkAmendment(ledger, id, params.acceptance, params.evidence);
        const before = effectiveAcceptance(ledger, checked.row);
        if (before.text !== proposal.current || before.ruling?.id !== proposal.currentRuling) {
          throw new Error(`${checked.row.id} changed while awaiting confirmation; amend again against its current acceptance`);
        }
        const ruling = amendAcceptance(ledger, id, params.acceptance, params.evidence, decidedBy);
        return {
          content: [
            {
              type: "text" as const,
              text: `${ruling.id} records the ${bySetting ? `setting-approved acceptance of ${ruling.rowId} (${bySetting})` : `user-confirmed acceptance of ${ruling.rowId}`}; the row stays ${checked.row.status}. Reopen it if it is blocked and dispatch a fresh child against the new acceptance; gate children and verifiers receive every ruling, and the final report lists it as a deviation from the approved plan${bySetting ? " that the user did not confirm" : ""}.\n\n${ledgerSummary(ledger, ruling.rowId)}`,
            },
          ],
          details: {
            id: ruling.rowId,
            status: checked.row.status,
            ruling,
            row: ledgerCardRow(ledger, checked.row),
            progress: ledgerProgress(ledger),
          },
        };
      });
    } catch (error) {
      return refused(error);
    }
  };
  /** How a diverging row ends is the owner's call: a setting can decline it, never resolve it. */
  const resolveDivergingRow = async (
    ctx: ExtensionContext,
    record: SessionRecord,
    request: { id: string; note: string; limitation: string | undefined; timeLimit: string | undefined },
    proposal: { state: string; acceptance: string; history: string; redesign: boolean },
    decisions: DecisionSettings,
  ) => {
    const refused = (text: string) => ({ content: [{ type: "text" as const, text }], isError: true, details: {} });
    const { id, limitation } = request;
    const ownership = record.ownership;
    if (!limitation)
      return refused(
        `Retry refused: ${id} is diverging, so the owner chooses how it ends. Request it again with, in acceptance, the complete acceptance text in force if the owner accepts the remaining finding as a known limitation, and in evidence that finding with its measured consequence.`,
      );
    if (decisions.retry === "decline")
      return refused(
        `The atlasRetry setting (decline) declined it without asking. Nothing was recorded and ${id} stays blocked; report it.`,
      );
    if (!ctx.hasUI)
      return refused(
        `Retry refused: only the user resolves a diverging row, and no dialog is available. ${id} stays blocked; /atlas exit and a revised plan through /prometheus remain available.`,
      );
    const answer = await resolveDiverging(
      ctx.ui,
      {
        rowId: id,
        history: proposal.history,
        acceptance: proposal.acceptance,
        limitation,
        note: request.note,
        redesign: proposal.redesign,
      },
      decisions.retry === "ask-then-decline" ? decisions.timeoutMs : undefined,
    );
    if (answer === "timeout")
      return refused(
        `The dialog went unanswered for ${Math.round(decisions.timeoutMs / 60_000)} minute(s), so the atlasRetry setting (ask-then-decline) declined it. Nothing was recorded and ${id} stays blocked; report it.`,
      );
    if (!answer) return refused(`The user kept ${id} blocked; nothing was recorded.`);
    if (record.ownership !== ownership) throw new Error("The Atlas attachment changed while awaiting confirmation");
    return await withExecutionLedger(ctx, record, (ledger) => {
      const row = ledgerRows(ledger).find((row) => row.id === id);
      if (!row || JSON.stringify(row.retry) !== proposal.state || effectiveAcceptance(ledger, row).text !== proposal.acceptance)
        throw new Error("Retry history or acceptance changed while awaiting confirmation; request it again");
      if (childEvidence.pendingRowChildren(ctx.sessionManager.getSessionId(), ledger.ledgerId, row.id).length)
        throw new Error("Native work became live while awaiting confirmation");
      const ruling = grantRetry(ledger, row, request.note, "user", Date.now(), undefined, { resolution: answer, acceptance: limitation });
      const refresh = atlasTodoRefreshCall(ledger);
      if (pi.getActiveTools().includes("todo")) pendingTodoRefreshes.set(ctx.sessionManager.getSessionId(), refresh);
      const gate = row.id.startsWith("F");
      const next = {
        limit: `${ruling?.id} records the known limitation as ${id}'s acceptance in force, a deviation the final report lists. Record the accepted finding with discover scope out and triage it. ${gate ? `Then start ${id} again without a fix row for that finding; its child receives the ruling.` : `Then start ${id} again against the acceptance in force; when the last implementation already meets it, say that no code change is expected.`}`,
        redesign: `Start ${id} again as a reimplementation: name the design that replaces the repaired one and adopt nothing from the earlier attempts. Its verifier runs a full pass.`,
        continue: gate
          ? `Record the corrections for the last rejection with fix; ${id} reruns after them.`
          : `Start ${id} again with the complete defect list of its last failure.`,
      }[answer];
      return {
        content: [
          {
            type: "text" as const,
            text: `${refresh}\n\n${id}: the user resolved the diverging row. ${next} Previous history is preserved. Time limit: ${effectiveTimeLimitHours(row)}h.${request.timeLimit === undefined ? "" : " Requested timeLimit ignored: resolving a diverging row keeps the current limit."}\n\n${ledgerSummary(ledger, id)}`,
          },
        ],
        details: {
          id: row.id,
          status: row.status,
          ...(ruling ? { ruling } : {}),
          row: ledgerCardRow(ledger, row),
          progress: ledgerProgress(ledger),
        },
      };
    });
  };
  /** Like owner rulings, the `atlasRetry` setting settles the grant outside the lock, and it is rechecked before writing. */
  const recordRetryGrant = async (ctx: ExtensionContext, record: SessionRecord, params: LedgerParams) => {
    const refused = (text: string) => ({ content: [{ type: "text" as const, text }], isError: true, details: {} });
    const ownership = record.ownership;
    const id = params.id?.trim();
    const note = params.evidence?.trim();
    try {
      const timeLimit = params.timeLimit === undefined ? undefined : `${parseTimeLimit(params.timeLimit)}h`;
      const proposal = await withExecutionLedger(ctx, record, (ledger) => {
        const row = ledgerRows(ledger).find((row) => row.id === id);
        if (!row || !retryWindow(row)?.stop || !note)
          throw new Error("retry needs an exhausted row and evidence describing the changed hypothesis for another window");
        const pending = childEvidence.pendingRowChildren(ctx.sessionManager.getSessionId(), ledger.ledgerId, row.id);
        if (pending.length) throw new Error(`Cancel and observe native terminal settlement first: ${pending.join(", ")}`);
        if (nextDispatchable(ledger).length)
          throw new Error("Dispatch the rows that are ready before asking for a retry grant; rows already running do not hold it back");
        return {
          state: JSON.stringify(row.retry),
          automaticGrants: automaticRetryGrants(row),
          diverging: retryWindow(row)?.stop?.reason === "diverging",
          redesign: /^[TDX]/.test(row.id),
          acceptance: effectiveAcceptance(ledger, row).text,
          timeLimit: `${effectiveTimeLimitHours(row)}h`,
          history: `${ledgerSummary(ledger, row.id)}\n\nFailure history:\n${row.retry?.windows.flatMap((window, index) => window.failures.map((failure) => `Window ${index + 1}: ${failure.failureClass}${failure.progress ? " (progress: earlier failures proved fixed; not counted)" : ""}; ${failure.check}; ${failure.firstError}\nSignature: ${failure.signature}\n${failure.evidence}${failure.output ? `\n${failure.output.path}` : ""}`)).join("\n\n") || "No failed outcome; elapsed limit reached"}`,
        };
      });
      const decisions = decisionSettings.get(ctx.sessionManager.getSessionId()) ?? DEFAULT_DECISION_SETTINGS;
      if (proposal.diverging)
        return await resolveDivergingRow(
          ctx,
          record,
          { id: id as string, note: note as string, limitation: params.acceptance?.trim(), timeLimit },
          proposal,
          decisions,
        );
      const limited = decisions.autoRetryLimit > 0 && proposal.automaticGrants >= decisions.autoRetryLimit;
      const policy = limited ? withoutAutoApproval(decisions.retry) : decisions.retry;
      const settled = await settle(
        ctx.hasUI ? ctx.ui : undefined,
        policy,
        retryDecision({
          rowId: id as string,
          history: proposal.history,
          acceptance: proposal.acceptance,
          note: note as string,
          timeLimit: timeLimit ?? proposal.timeLimit,
        }),
        decisions.timeoutMs,
      );
      if (!settled)
        return refused(
          "Retry refused: no confirmation dialog is available. The row stays blocked; /atlas exit and a revised plan through /prometheus remain available.",
        );
      const limit = limited
        ? ` ${id} already used ${proposal.automaticGrants} retry window(s) granted without the user, the atlasAutoRetryLimit of ${decisions.autoRetryLimit}.`
        : "";
      const bySetting = settledBySetting("atlasRetry", policy, settled, decisions.timeoutMs);
      if (!settled.accepted)
        return refused(
          bySetting
            ? `${bySetting}${limit} Nothing was recorded and the row stays blocked; report it.`
            : "The user did not grant another retry window; nothing was recorded and the row stays blocked.",
        );
      if (record.ownership !== ownership) throw new Error("The Atlas attachment changed while awaiting confirmation");
      return await withExecutionLedger(ctx, record, (ledger) => {
        const row = ledgerRows(ledger).find((row) => row.id === id);
        if (!row || JSON.stringify(row.retry) !== proposal.state || effectiveAcceptance(ledger, row).text !== proposal.acceptance)
          throw new Error("Retry history or acceptance changed while awaiting confirmation; request it again");
        if (childEvidence.pendingRowChildren(ctx.sessionManager.getSessionId(), ledger.ledgerId, row.id).length)
          throw new Error("Native work became live while awaiting confirmation");
        grantRetry(ledger, row, note as string, settled.decidedBy, Date.now(), settled.decidedBy === "user" ? timeLimit : undefined);
        const refresh = atlasTodoRefreshCall(ledger);
        if (pi.getActiveTools().includes("todo")) pendingTodoRefreshes.set(ctx.sessionManager.getSessionId(), refresh);
        return {
          content: [
            {
              type: "text" as const,
              text: `${refresh}\n\n${row.id}: ${bySetting ? `a new retry window was granted. ${bySetting} Previous` : "owner confirmed a new retry window; previous"} history is preserved. Time limit: ${effectiveTimeLimitHours(row)}h.${timeLimit !== undefined && settled.decidedBy !== "user" ? " Requested timeLimit ignored: only a user-confirmed dialog can change it." : ""}${row.attempt && !row.receipt ? " The elapsed attempt is retained: use done with its original child if it settled with native final success, not a new confirmation child. Otherwise use fail, or reopen then start for fresh work. Recording it does not start this window's clock." : ""}\n\n${ledgerSummary(ledger, row.id)}`,
            },
          ],
          details: { id: row.id, status: row.status, row: ledgerCardRow(ledger, row), progress: ledgerProgress(ledger) },
        };
      });
    } catch (error) {
      return refused(`Retry refused: ${errorMessage(error)}. Nothing was granted; /atlas exit remains available.`);
    }
  };

  pi.registerTool({
    name: LEDGER_TOOL,
    sourcePath: RUNTIME_SOURCE_PATH,
    label: "Atlas Ledger",
    description:
      "Read/update the shared approved ledger. Start before task and copy atlas_assignment. Done requires owned final native success plus inspected evidence; HEAVY then needs a fresh independent verifier PASS. Gate/verifier FAIL or INCONCLUSIVE records durable diagnostics; harness verification retains implementation, product/unknown reopens it. A gate start and verify bind a full or confirmation scope, and the task must carry the returned outputSchema; in confirmation scope a FAIL that is not a harness failure and lists at least one finding, all of them new without a severe consequence, is recorded as PASS and its findings are deferred as O. verify lists earlier verifier diagnostic paths and replaces a cancelled verifier directly after native settlement; reopen discards implementation. fail records authenticated terminal outcomes once; native-proven pre-execution dispatch rejection consumes no failures, harness reservation or product-work time and preserves the implementation reservation. Execution stops at consecutive identical counted signatures, three counted failures, the second failure whose child proved the earlier ones fixed and found a different defect (diverging), repeated harness failure, or the approved per-row elapsed limit (default 4h, plan Time limit: <N>h with integer hours 1–72; P1 waiting exempt). Cancel a still-live child at elapsed expiry and observe native settlement. T/D/X elapsed stops retain the implementation attempt: after a retry grant, record its original successfully settled child with done instead of re-dispatching; all evidence checks still apply and recording starts no new clock. For fresh work, reopen to discard it, then start. retry requires a grant; optional timeLimit changes this and later windows only when the user confirms it in the dialog, never by setting. A diverging row takes only the user's answer: accept the remaining finding as a known limitation (retry carries that acceptance text), redo with another design, or continue. Reopen, amendments and replacement children do not reset budgets. fix creates X from F1–F4 or P1, preserving passed gates; a fresh origin child waits for repairs; a fix for F2–F4 is LIGHT. discover adds D before gates or deferred O; triage disposes O; amend records T/D/X acceptance rulings. Missing or corrupt state pauses execution; status lists details.",
    parameters: ledgerParameters,
    ...ledgerCard,
    renderResult: (result, options, theme, args) => ledgerCard.renderResult(result, options, theme, args, openAtlasCard),
    defaultInactive: true,
    loadMode: "essential",
    approval: "read",
    execute: async (_toolCallId, params: LedgerParams, _signal, _onUpdate, ctx) => {
      const fail = (text: string) => ({ content: [{ type: "text" as const, text }], isError: true, details: {} });
      const record = records.get(ctx.sessionManager.getSessionId()) ?? rehydrate(ctx);
      if (!mainSession(ctx) || record?.phase !== "executing") return fail("Atlas execution is not active in this main session.");
      const ownership = record.ownership;
      if (params.action === "amend" || params.action === "retry") {
        const result = await (params.action === "amend" ? recordRuling(ctx, record, params) : recordRetryGrant(ctx, record, params));
        return { ...result, details: { ...result.details, planId: ownership?.plan.id } };
      }
      let todoRefresh: string | undefined;
      let completion: Omit<AtlasCompleted, "v" | "at"> | undefined;
      let completedPlan: AtlasPlan | undefined;
      let compliance:
        | { cwd: string; baseline?: string; since: number; plan: AtlasPlan; attempt: string; ledgerSummary: string; rulings: string }
        | undefined;
      try {
        const result = await withExecutionLedger(ctx, record, async (ledger, plan, store) => {
          const wasComplete = isComplete(ledger);
          if (params.action === "status") return { content: [{ type: "text" as const, text: ledgerSummary(ledger) }], details: { ledger } };
          const id = params.id?.trim();
          const evidence = params.evidence?.trim();
          if (params.action === "discover" && params.scope === "out") {
            const finding = addDeferredFinding(ledger, { title: params.title ?? "", reason: evidence ?? "", origin: id });
            return {
              content: [
                {
                  type: "text" as const,
                  text: `Deferred out of scope as ${finding.id}: ${finding.title}. No row waits for it. Triage it with atlas_ledger triage before release, and list it with its disposition in the final report.\n\n${ledgerSummary(ledger)}`,
                },
              ],
              details: {
                id: finding.id,
                deferred: ledger.deferred.length,
                finding: { id: finding.id, title: finding.title },
                progress: ledgerProgress(ledger),
              },
            };
          }
          if (params.action === "triage") {
            // Asked afresh: a roadmap initialized during execution becomes usable. No answer means no roadmap at all.
            const binding = roadmap.requestBinding(ctx.sessionManager.getSessionId());
            const finding = triageFinding(ledger, id ?? "", params.disposition, evidence, binding ? binding.usable : false);
            const remaining = untriagedFindings(ledger).map((entry) => entry.id);
            return {
              content: [
                {
                  type: "text" as const,
                  text: `${finding.id} triaged as ${finding.triage?.disposition}${finding.triage?.reference ? ` (${finding.triage.reference})` : ""}. Untriaged findings: ${remaining.join(", ") || "none"}.\n\n${ledgerSummary(ledger)}`,
                },
              ],
              details: {
                id: finding.id,
                triage: finding.triage,
                finding: { id: finding.id, title: finding.title, disposition: finding.triage?.disposition },
                progress: ledgerProgress(ledger),
              },
            };
          }
          const item = ledgerRows(ledger).find((entry) => entry.id === id);
          if (!item) throw new Error(`Unknown ledger row ${id || "(missing id)"}`);
          if (params.action === "await") {
            const sessionId = ctx.sessionManager.getSessionId();
            if (!evidence) throw new Error("await requires the question or user-only step the child waits on in evidence");
            if (item.status !== "in_progress") throw new Error(`${item.id} is ${item.status}; await applies only to a row in progress`);
            const children = childEvidence.pendingRowChildren(sessionId, ledger.ledgerId, item.id);
            if (!children.length)
              throw new Error(
                `${item.id} has no live native child; record its final result, or block the row when the user must act before a fresh attempt`,
              );
            const marks = awaitingUser.get(sessionId) ?? new Map();
            marks.set(item.id, { attempt: currentAttempt(item), question: evidence });
            awaitingUser.set(sessionId, marks);
            const movable = movableWithoutUser(sessionId, ledger);
            const next = movable.length
              ? `ask stays held back while ${movable.map((row) => row.id).join(", ")} can still move: keep them moving, and ask once nothing else can.`
              : "Nothing else can move without the user: call ask now with this question.";
            return {
              content: [
                {
                  type: "text" as const,
                  text: `${item.id} waits on the user; ${children.join(", ")} keeps running and the ask guard no longer counts ${item.id} as movable. ${next} After the answer, tell the child through write agent://<id> what changed; the user's answer to the next ask ends the mark.\n\n${ledgerSummary(ledger, item.id)}`,
                },
              ],
              details: {
                id: item.id,
                status: item.status,
                awaiting: evidence,
                row: ledgerCardRow(ledger, item),
                progress: ledgerProgress(ledger),
              },
            };
          }
          if (
            ["start", "verify", "fix", "reopen", "block"].includes(params.action) &&
            childEvidence.unrecordedFailures(ctx.sessionManager.getSessionId(), ledger).includes(item.id)
          ) {
            const outcomes = childEvidence
              .unrecordedOutcomeDetails(ctx.sessionManager.getSessionId(), ledger)
              .filter((outcome) => outcome.rowId === item.id);
            throw new Error(
              `${item.id} has an unrecorded final native failure (${outcomes.map((outcome) => `task ${outcome.toolCallId}, outcome ${outcome.outcomeKey} (${outcome.status})`).join("; ")}); use atlas_ledger fail before replacing or reopening it`,
            );
          }
          if (["start", "verify"].includes(params.action)) {
            const pending = childEvidence.pendingRowChildren(ctx.sessionManager.getSessionId(), ledger.ledgerId, item.id);
            if (pending.length)
              throw new Error(`${item.id} still has live native work: ${pending.join(", ")}; wait for terminal settlement`);
          }
          let schema: Record<string, unknown> | undefined;
          let planBinding = "";
          let note = "";
          let rulings = "";
          if (params.action === "discover") {
            if (params.scope !== "in") throw new Error("discover requires scope in (a D row) or out (a deferred finding)");
            const found = addDiscoveredRow(
              ledger,
              item.id,
              {
                title: params.title ?? "",
                acceptance: params.acceptance ?? "",
                agent: params.agent?.trim() || "task",
                reason: evidence ?? "",
                tier: params.tier,
                blocksOrigin: params.blocksOrigin,
              },
              availableAgents(),
            );
            todoRefresh = atlasTodoRefreshCall(ledger);
            return {
              content: [
                {
                  type: "text" as const,
                  text: `${found.id} records in-scope work found during ${item.id}; ${found.blocksOrigin ? "it blocks the origin's acceptance and may dispatch now" : `it waits for ${item.id} to finish`}. Every gate waits for it.\n\n${ledgerSummary(ledger, found.id)}`,
                },
              ],
              details: {
                id: found.id,
                status: found.status,
                origin: item.id,
                row: ledgerCardRow(ledger, found),
                progress: ledgerProgress(ledger),
              },
            };
          }
          if (params.action === "fix") {
            const fix = addFixRow(
              ledger,
              item.id,
              {
                title: params.title ?? "",
                acceptance: params.acceptance ?? "",
                agent: params.agent?.trim() || "task",
                reason: evidence ?? "",
                tier: params.tier,
              },
              availableAgents(),
            );
            todoRefresh = atlasTodoRefreshCall(ledger);
            return {
              content: [
                {
                  type: "text" as const,
                  text: `${fix.id} records the correction for ${item.id}; ${item.id} reopens once ${item.dependsOn.filter((row) => row.startsWith("X")).join(", ")} are done.${/^F[234]$/.test(item.id) ? ` ${fix.id} is LIGHT whatever tier was requested: ${item.id}'s rerun runs its own checks against the repair, so it gets no separate verifier.` : ""}\n\n${ledgerSummary(ledger, fix.id)}`,
                },
              ],
              details: {
                id: fix.id,
                status: fix.status,
                origin: item.id,
                row: ledgerCardRow(ledger, fix),
                progress: ledgerProgress(ledger),
              },
            };
          }
          if (params.action === "start") {
            if (params.scope !== undefined && params.scope !== "full")
              throw new Error("start takes only scope full; in and out belong to discover");
            if (params.scope === "full" && !item.id.startsWith("F"))
              throw new Error(`scope full reruns a gate in full or forces a full verify; it does not apply to starting ${item.id}`);
            startRow(ledger, item.id, params.agent?.trim() || undefined, availableAgents(), params.scope === "full");
            if (item.id === "F1") {
              // Git runs after the ledger lock is released; an unrecorded baseline is dated by the earliest execution start.
              const starts = ledgerRows(ledger).flatMap((row) => (row.startedAt === undefined || row.id === "F1" ? [] : [row.startedAt]));
              compliance = {
                cwd: plan.cwd,
                baseline: ledger.gitBaseline,
                since: starts.length ? Math.min(...starts) : ledger.createdAt,
                plan,
                attempt: item.attempt as string,
                ledgerSummary: ledgerSummary(ledger),
                rulings: renderOwnerRulings(ledger),
              };
            }
            if (item.id.startsWith("F")) {
              schema = gateOutputSchema(ledger, item);
              planBinding = `\ngate_scope: ${item.reviewScope}`;
              // F1 reads its rulings from the compliance bundle.
              if (item.id !== "F1") rulings = renderOwnerRulings(ledger);
            }
            const amended = effectiveAcceptance(ledger, item).ruling;
            if (amended) {
              note = `\n${item.id} acceptance was amended by ${amended.id}: give the child the effective acceptance below, not the plan's original text.`;
            }
            if (item.id.startsWith("F")) {
              const earlier =
                item.retry?.windows.flatMap((window, index) =>
                  window.failures.flatMap((failure) => (failure.output ? [`window ${index + 1}: ${failure.output.path}`] : [])),
                ) ?? [];
              if (earlier.length)
                note += `\nEarlier ${item.id} outputs, oldest first (give them to the child: the findings a confirmation pass confirms, and the results it may adopt):\n${earlier.join("\n")}`;
            }
            if (/^[TDX]/.test(item.id)) {
              const windows = item.retry?.windows ?? [];
              const redo = windows.map((window) => window.grant?.resolution).lastIndexOf("redesign");
              if (redo >= 0 && redo === windows.length - 1)
                note += `\nThe owner chose to redo ${item.id} with another design: the assignment names the design that replaces the repaired one and adopts nothing from the attempts before that choice.`;
              const preserved = windows
                .slice(Math.max(redo, 0))
                .flatMap((window) =>
                  window.failures.flatMap((failure) => (!failure.verifyAttempt && failure.output ? [failure.output.path] : [])),
                );
              if (preserved.length)
                note += `\nPreserved output of ${item.id}'s earlier attempts (adopt every result nothing since can change; rerun only what failed, was never reached, or a ruling or the new diff affects):\n${preserved.join("\n")}`;
            }
            if (item.tier === "heavy") {
              note += `\n${item.id} is HEAVY: mark its implementation child done, then bind a distinct fresh verifier with atlas_ledger verify.`;
              if (item.verification?.verdict === "fail") {
                note += `\nIts previous verification failed; give this to the implementation child: ${item.verification.summary ?? ""}`;
              }
            }
            if (item.id === "P1")
              note += `\nDelivery ${ledger.delivery}: use the explicit parent integration branch/head and PR remote head/base, never a native isolation branch. Reuse the existing PR; no product edits. pr hands off without merge. ship waits for current-head repository-required checks/reviews with no unresolved blocking change request; never self-approve. Report in-scope failures for P1-origin X repairs with fresh affected QA, then a fresh P1 child. Missing human approval/access is an external blocker, not a counted product failure.`;
          } else if (params.action === "verify") {
            if (params.scope !== undefined && params.scope !== "full")
              throw new Error("verify takes only scope full; in and out belong to discover");
            startVerification(ledger, item.id, params.agent?.trim() || undefined, availableAgents(), params.scope === "full");
            schema = verifyOutputSchema(ledger, item);
            rulings = renderOwnerRulings(ledger);
            planBinding = `\nVerifier binding for a fresh ${item.verification?.dispatchAgent} child (copy literally): atlas_assignment: ${JSON.stringify({ planSha256: ledger.planSha256, verify: { [item.id]: item.verification?.attempt } })}`;
            planBinding += `\nverification_scope: ${item.verification?.scope}`;
            const diagnostics =
              item.retry?.windows.flatMap((window) =>
                window.failures.flatMap((failure) => (failure.verifyAttempt && failure.output ? [failure.output.path] : [])),
              ) ?? [];
            if (diagnostics.length)
              note = `\nEarlier verifier diagnostics (inspect preserved output before judging reuse):\n${diagnostics.join("\n")}`;
          } else if (params.action === "done" || params.action === "fail") {
            const childAgentId = params.childAgentId?.trim();
            if (!evidence || (params.action === "done" && !childAgentId))
              throw new Error(`Recording ${item.id} requires inspected evidence${params.action === "done" ? " and childAgentId" : ""}`);
            const replay =
              params.action === "fail" ? childEvidence.recordedFailure(ctx.sessionManager.getSessionId(), item, childAgentId) : undefined;
            if (replay)
              return {
                content: [
                  {
                    type: "text" as const,
                    text: `${item.id}: native outcome already recorded; no additional failure charged.\n\n${ledgerSummary(ledger, item.id)}`,
                  },
                ],
                details: { id: item.id, status: item.status },
              };
            assertRetryAvailable(item);
            const verifying = item.tier === "heavy" && item.receipt !== undefined;
            if (verifying && (item.verification?.attempt === undefined || item.verification.verdict !== undefined))
              throw new Error(`${item.id} implementation is already recorded; bind its verifier with atlas_ledger verify first`);
            const parent = AgentRegistry.global()
              .list()
              .find(
                (candidate) =>
                  candidate.kind === "main" &&
                  candidate.session &&
                  isLocalAgentSession(candidate.session) &&
                  candidate.session.sessionManager === ctx.sessionManager,
              );
            if (!parent) throw new Error("Registered parent identity is unavailable");
            observeFinalJobs(ctx);
            const captureOptions = {
              registry: AgentRegistry.global(),
              parentAgentId: parent.id,
              sessionId: ctx.sessionManager.getSessionId(),
              artifactsDir: ctx.sessionManager.getArtifactsDir() as string,
              ledger,
              row: item,
              priorReceipts: ledgerRows(ledger).flatMap((row) => [
                ...(row.receipt ? [row.receipt] : []),
                ...(row.verification?.receipt ? [row.verification.receipt] : []),
              ]),
              verify: verifying,
            };
            const diagnostic =
              params.action === "fail" || verifying || item.id.startsWith("F")
                ? await childEvidence.diagnostic({ ...captureOptions, childAgentId })
                : undefined;
            const verdict =
              diagnostic?.nativeStatus === "completed"
                ? verifying
                  ? parseVerifyOutput(diagnostic.output, ledger, item)
                  : item.id.startsWith("F")
                    ? parseGateOutput(diagnostic.output, ledger, item)
                    : undefined
                : undefined;
            const passed = verdict?.verdict === "PASS";
            if (params.action === "fail" && passed)
              throw new Error(
                verdict?.adjudicated
                  ? `${item.id}'s child stated FAIL in confirmation scope listing only new findings without a severe consequence, which is a PASS with observations; record it with done`
                  : "A structured PASS is not a failed native outcome",
              );
            // A woken child carries its attempt on past failed generations that no fail recorded; they still cost budget.
            const chargeSuperseded = async (recording?: string): Promise<boolean> => {
              const superseded = childEvidence.supersededFailures(
                ctx.sessionManager.getSessionId(),
                ledger,
                item,
                `Charged when ${item.id} recorded ${childAgentId ?? "its outcome"}: no atlas_ledger fail recorded this failed generation before the attempt went on.`,
                recording,
              );
              for (const { failure, output } of superseded) {
                await store.saveFailure(plan, item, failure, output);
                if (record.ownership !== ownership || ownership?.detached)
                  throw new Error("Atlas exited while diagnostic output was copied");
              }
              return chargeSupersededFailures(
                item,
                superseded.map(({ failure }) => failure),
              );
            };
            if (diagnostic && (params.action === "fail" || diagnostic.nativeStatus === "failed" || !passed)) {
              const check = verdict?.failure?.check ?? params.check?.trim() ?? (params.action === "fail" ? "" : `${item.id} acceptance`);
              const firstError =
                verdict?.failure?.firstError ??
                params.firstError?.trim() ??
                verdict?.summary ??
                diagnostic.output.trim().split("\n")[0] ??
                "";
              if (!check || !firstError) throw new Error("fail requires the inspected check and first meaningful error line");
              const failure: FailedOutcome = {
                ...diagnostic.binding,
                check,
                firstError,
                failureClass: verdict?.failure?.failureClass ?? params.failureClass ?? "unknown",
                evidence,
                signature: "",
                // Only the failing child's structured output may claim progress; Atlas's own `fail` parameters cannot.
                ...(verdict?.failure?.priorResolved === true ? { progress: true as const } : {}),
              };
              if (record.ownership !== ownership || ownership?.detached) throw new Error("Atlas exited during failure capture");
              await chargeSuperseded(failure.outcomeKey);
              await store.saveFailure(plan, item, failure, diagnostic.output);
              if (record.ownership !== ownership || ownership?.detached) throw new Error("Atlas exited while diagnostic output was copied");
              recordFailure(ledger, item, failure);
              note =
                failure.origin === "dispatch"
                  ? `\nNative dispatch diagnostic recorded without charging failures, harness repair, or product-work time. ${verifying ? "Implementation retained; bind a corrected verifier with atlas_ledger verify." : "The implementation reservation is unchanged; correct the native task input and dispatch with the same binding."}`
                  : `\nAuthenticated failure recorded (${failure.failureClass}); ${item.status === "blocked" ? "retry limit reached — retain/inventory unverified commits and files; delivery blocked; owner confirmation required" : verifying && item.receipt ? "implementation retained; bind a fresh verifier with atlas_ledger verify" : "give this diagnostic to a fresh repair attempt"}: ${firstError}`;
            } else {
              if (!childAgentId) throw new Error("done requires childAgentId");
              const nativeOutput = path.join(captureOptions.artifactsDir, `${childAgentId}.md`);
              const { receipt, output } = await childEvidence.capture({ ...captureOptions, childAgentId });
              if (record.ownership !== ownership || ownership?.detached) throw new Error("Atlas exited during child evidence capture");
              if (await chargeSuperseded()) {
                haltRow(
                  ledger,
                  item,
                  `Retry stopped (${retryWindow(item)?.stop?.reason}): ${childAgentId} was woken after failed generations of this attempt that no fail recorded, and charging them spent the retry budget.`,
                );
                note = `\n${childAgentId}'s outcome was not recorded; owner confirmation (atlas_ledger retry) is required before ${item.id} continues.`;
              } else {
                const archived = `${path.join(plan.directory, "evidence", `${receipt.receiptId}.md`)}: ${evidence}`;
                await store.saveReceipt(plan, receipt, nativeOutput);
                if (record.ownership !== ownership || ownership?.detached) throw new Error("Atlas exited while child evidence was copied");
                const verified = verifying ? parseVerifyOutput(output, ledger, item) : undefined;
                const recorded = verified ?? (item.id.startsWith("F") ? parseGateOutput(output, ledger, item) : undefined);
                if (verified) recordVerification(ledger, item, { verdict: "pass", receipt, summary: verified.summary, evidence: archived });
                else recordReceipt(item, receipt, archived);
                if (item.status === "in_progress")
                  note = `\n${item.id} is HEAVY: its implementation is recorded. Bind a distinct fresh verifier with atlas_ledger verify id=${item.id}.`;
                if (recorded?.adjudicated) {
                  const deferred = recorded.findings.map((finding) =>
                    addDeferredFinding(ledger, {
                      title: oneLine(finding.summary),
                      reason: `${childAgentId} first observed it while confirming ${item.id}'s repairs, with no severe consequence: ${finding.summary}`,
                      origin: item.id,
                    }),
                  );
                  note += `\n${item.id} is recorded as PASS: in confirmation scope ${childAgentId} stated FAIL listing only new findings without a severe consequence. They are deferred as ${deferred.map((finding) => finding.id).join(", ")}; triage each. To repair one in this plan instead, record it as plan work (discover scope in before any gate starts, afterwards reopen the gate and fix) and triage its finding as duplicate.`;
                } else if (recorded?.findings.length) {
                  note += `\n${item.id} PASS observations to record with atlas_ledger discover:\n${recorded.findings.map((finding) => `- ${finding.summary}`).join("\n")}`;
                }
              }
            }
            const completedNow = !wasComplete && isComplete(ledger);
            if (completedNow) completedPlan = plan;
            // A plan proposed before its stage was started has no approved stage; the executing session's live binding stands in.
            const liveStage = completedNow && !plan.roadmapStage ? roadmap.requestBinding(ctx.sessionManager.getSessionId()) : undefined;
            const approvedStage = plan.roadmapStage;
            const roadmapStage = approvedStage
              ? { repoRoot: approvedStage.repoRoot, id: approvedStage.id }
              : liveStage?.stage
                ? { repoRoot: liveStage.repoRoot, id: liveStage.stage.id }
                : undefined;
            if (completedNow && roadmapStage) {
              const delivery = deliveryResult(ledger, plan.directory);
              completion = {
                sessionId: ctx.sessionManager.getSessionId(),
                planId: plan.id,
                roadmapStage,
                gates: gateResults(ledger, plan.directory),
                ...(delivery ? { delivery } : {}),
              };
            }
          } else {
            if (params.action === "block" && !evidence) throw new Error("Blocking a row requires an explanation");
            if ((params.action === "reopen" && item.status === "open") || (params.action === "block" && item.status === "blocked")) {
              throw new Error(`${item.id} is already ${item.status}`);
            }
            const answered = params.action === "reopen" && item.status === "blocked" && /^[TDX]/.test(item.id);
            reopenRow(ledger, item.id, evidence);
            if (params.action === "block") item.status = "blocked";
            if (answered)
              note = `\nIf an owner answer changed how ${item.id}'s acceptance is met and no ruling records that change yet, record it with atlas_ledger amend before start: until a ruling replaces it, the acceptance status shows stays in force for the child, the verifier, F1 and F4.`;
          }
          todoRefresh = atlasTodoRefreshCall(ledger);
          const schemaLabel = params.action === "verify" ? "Verifier task outputSchema" : "Gate task outputSchema";
          return {
            content: [
              {
                type: "text" as const,
                text: `${item.id} is now ${item.status}.${note}\n\n${ledgerSummary(ledger, item.id)}${rulings ? `\n\n${rulings}\n` : ""}${schema ? `\n${schemaLabel} (use schemaMode strict): ${JSON.stringify(schema)}` : ""}${planBinding}`,
              },
            ],
            details: {
              id: item.id,
              status: item.status,
              outputSchema: schema,
              row: ledgerCardRow(ledger, item),
              progress: ledgerProgress(ledger),
            },
          };
        });
        if (completion) roadmap.emitCompleted(completion);
        const drift = completedPlan && stageDriftNotice(ctx, completedPlan);
        if (drift) notify(ctx, drift, "warning");
        const gitEvidence = compliance && (await collectComplianceEvidence(compliance));
        const complianceBundle =
          compliance && gitEvidence && ownership
            ? await ownership.store.saveComplianceBundle(
                compliance.plan,
                ctx.sessionManager.getSessionId(),
                compliance.attempt,
                [
                  "# F1 compliance binding",
                  "",
                  `Written by the plugin when F1 attempt ${compliance.attempt} started. This file is the authority for ledger_summary, the owner rulings and diff_stat; read it whole.`,
                  "",
                  "review_kind: compliance",
                  `absolute_plan_path: ${compliance.plan.planFilePath}`,
                  "",
                  "## ledger_summary",
                  "",
                  compliance.ledgerSummary,
                  "",
                  "## Owner rulings",
                  "",
                  compliance.rulings || "The ledger holds no owner ruling.",
                  "",
                  "## diff_stat",
                  "",
                  gitEvidence.text,
                  "",
                ].join("\n"),
              )
            : undefined;
        if (todoRefresh) {
          const refresh = todoRefresh;
          if (pi.getActiveTools().includes("todo")) pendingTodoRefreshes.set(ctx.sessionManager.getSessionId(), refresh);
          const report = progressReports.get(ctx.sessionManager.getSessionId()) ? PROGRESS_REPORT_REMINDERS[params.action] : undefined;
          return {
            ...result,
            content: [
              { type: "text" as const, text: refresh },
              ...result.content,
              ...(drift ? [{ type: "text" as const, text: `${drift} Name this in the final report.` }] : []),
              ...(complianceBundle
                ? [
                    {
                      type: "text" as const,
                      text: `F1 binding (copy these lines literally into the F1 assignment, with a fresh review_round; never inline the plan, the ledger, the rulings or the Git evidence):\nreview_kind: compliance\nabsolute_plan_path: ${compliance?.plan.planFilePath}\ncompliance_bundle_path: ${complianceBundle}`,
                    },
                  ]
                : []),
              ...(report ? [{ type: "text" as const, text: report }] : []),
            ],
            details: { ...result.details, planId: ownership?.plan.id, ...(gitEvidence ? { complianceEvidence: gitEvidence } : {}) },
          };
        }
        return { ...result, details: { ...result.details, planId: ownership?.plan.id } };
      } catch (error) {
        return fail(
          `Ledger operation refused: ${errorMessage(error)}. Execution requires a valid shared approved ledger; /atlas exit remains the user exit.`,
        );
      }
    },
  });

  const gitParameters = z.object({
    action: z
      .enum(["status", "diff", "log", "show", "commit"])
      .describe("status, diff, log and show inspect the repository; commit commits exactly the named files"),
    revision: z.string().optional().describe("diff: revision or A..B range; log: revision range; show: the revision"),
    paths: z.array(z.string()).optional().describe("diff/log: limit to these paths; commit: every file to commit, by name"),
    staged: z.boolean().optional().describe("diff: staged changes instead of unstaged ones"),
    stat: z.boolean().optional().describe("diff/show: a diffstat instead of the patch"),
    count: z.number().int().optional().describe("log: number of commits, 1-200, default 20"),
    message: z.string().optional().describe("commit: the commit message, following the project's and user's commit rules"),
  });

  pi.registerTool({
    name: GIT_TOOL,
    sourcePath: RUNTIME_SOURCE_PATH,
    label: "Atlas Git",
    description:
      "Git for the Atlas main session only; there is no shell. status, diff, log and show inspect the repository. commit stages and commits exactly the files named in paths (no directories, no globs) with your message; it is refused while any bound child task is still running. Commit roadmap documents you changed, and finished child work a child left uncommitted. Hooks run; a failed hook leaves the files staged.",
    parameters: gitParameters,
    ...gitCard,
    defaultInactive: true,
    loadMode: "essential",
    approval: (args: unknown) =>
      args && typeof args === "object" && "action" in args && args.action === "commit"
        ? { tier: "write", reason: "commits files" }
        : "read",
    execute: async (_toolCallId, params: typeof gitParameters.infer, signal, _onUpdate, ctx) => {
      const fail = (text: string) => ({ content: [{ type: "text" as const, text }], isError: true, details: {} });
      const record = records.get(ctx.sessionManager.getSessionId()) ?? rehydrate(ctx);
      const live = mainSession(ctx);
      if (ctx.agent.kind !== "main" || !live || record?.phase !== "executing") {
        return fail(`${GIT_TOOL} belongs to the Atlas main session while it executes a plan.`);
      }
      const ownership = record.ownership;
      if (!ownership || !(await readLedger(ctx, record))) return fail(pauseMessage(record));
      if (!(await isGitWorkTree(ctx.cwd))) {
        return fail(
          "This workspace is not a Git repository, and Atlas never uses or creates one here. Nothing to inspect or commit; skip Git steps.",
        );
      }
      if (params.action === "commit") {
        observeNativeJobs(ownership.sessionId, ownership.live, ownership.parentAgentId);
        if (childEvidence.hasPending(ownership.sessionId, ownership.ledgerId)) {
          return fail("Commit refused: a bound child task is still running and may be writing these files. Commit after it finishes.");
        }
      }
      const result = await runAtlasGit(ctx.cwd, params, signal);
      return {
        content: [{ type: "text" as const, text: result.text }],
        isError: !result.ok,
        details: { action: params.action, ...(result.commit ? { commit: result.commit } : {}) },
      };
    },
  });

  const recoverCompactHandoff = async (ctx: ExtensionContext, record: SessionRecord, prompt: string): Promise<void> => {
    const live = mainSession(ctx);
    const owned = record.phase === "executing" ? record.ownership : undefined;
    if (
      !record.compactHandoffPending ||
      !live ||
      !owned ||
      owned.detached ||
      live.getPlanModeState()?.enabled === true ||
      !isApprovedPlanHandoff(prompt, owned.plan.sourcePlanPath, live.getPlanReferencePath())
    )
      return;
    try {
      const approvedContent = await fs.readFile(owned.plan.planFilePath, "utf8");
      if (planDigest(approvedContent) !== owned.plan.planSha256 || !inlinesApprovedPlan(prompt, owned.plan.sourcePlanPath, approvedContent))
        throw new Error("the compact approval handoff differs from the exact approved plan");
      const approved = await owned.store.find(owned.plan.id);
      if (
        approved.planSha256 !== owned.plan.planSha256 ||
        approved.sourcePlanPath !== owned.plan.sourcePlanPath ||
        approved.sourceSessionId !== owned.plan.sourceSessionId ||
        approved.proposedByToolCallId !== owned.plan.proposedByToolCallId ||
        record.ownership !== owned
      )
        throw new Error("the compact approval handoff no longer matches the owned shared approval");
      // Approve+compact may reset the shared binding before a normal prompt or a queued
      // synthetic developer turn. Both paths revalidate this same single-use native transition.
      await bindPlan(ctx, record, owned.store, approved, false, owned.plan.sourcePlanPath);
      record.compactHandoffPending = false;
    } catch (error) {
      record.ledgerError = errorMessage(error);
      notify(ctx, pauseMessage(record), "error");
    }
  };

  const endPlanning = async (ctx: ExtensionContext, record: SessionRecord): Promise<void> => {
    const planFilePath = record.planFilePath;
    record.phase = "idle";
    record.planFilePath = undefined;
    record.roadmapStage = undefined;
    record.proposedByToolCallId = undefined;
    record.planningModeEntryId = undefined;
    record.proposalAwaitingApproval = false;
    record.approvalCompactionPending = false;
    record.offerPendingForModeEntryId = undefined;
    persist(ctx, record);
    await clearProposalMarker(ctx, planFilePath);
  };

  pi.on("mode_changed", async (event, ctx) => {
    const live = mainSession(ctx);
    if (!live) return;
    const record = records.get(ctx.sessionManager.getSessionId()) ?? rehydrate(ctx);
    if (record?.phase === "executing") {
      if (event.previous.precise.status === "inactive" && event.state.precise.status === "active") {
        notify(
          ctx,
          "Precise mode conflicts with Atlas: its automatic continuations pre-empt Atlas's stop handling and forbid commits. Run /precise to turn it off.",
          "warning",
        );
      }
      if (pi.getActiveTools().includes("bash")) await syncTools(ctx);
      return;
    }
    if (record?.phase !== "planning") return;
    if (event.state.plan.status !== "active" && event.previous.plan.status !== "active") return;
    if (event.state.plan.status === "inactive" && !record.planFilePath) {
      restoreApprovalTiers(live);
      await endPlanning(ctx, record);
    }
    await syncTools(ctx);
  });

  pi.on("before_agent_start", async (event, ctx) => {
    const live = mainSession(ctx);
    if (!live) return undefined;
    restoreApprovalTiers(live);
    const sessionId = ctx.sessionManager.getSessionId();
    let record = records.get(sessionId) ?? rehydrate(ctx);
    const reference = live.getPlanReferencePath();
    if (record) await recoverCompactHandoff(ctx, record, event.prompt);
    if ((!record || record.phase === "idle") && reference && isApprovedPlanHandoff(event.prompt, reference, reference)) {
      try {
        const marker = JSON.parse(
          await fs.readFile(resolveLocalUrlToPath(prometheusArtifactUrl(reference), localOptions(ctx)), "utf8"),
        ) as {
          version?: unknown;
          planFilePath?: unknown;
          planSha256?: unknown;
          proposedByToolCallId?: unknown;
          sourceSessionId?: unknown;
          bashWasActive?: unknown;
          roadmapStage?: unknown;
        };
        // A present but invalid plugin marker must pause this handoff, not silently become ordinary execution.
        if (
          // Version 5 carries diagnostic history through fresh-session approval; older markers still resume without it.
          (marker.version !== 3 && marker.version !== 4 && marker.version !== 5 && marker.version !== 6) ||
          typeof marker.planFilePath !== "string" ||
          !planReferencesMatch(marker.planFilePath, reference) ||
          typeof marker.proposedByToolCallId !== "string" ||
          !marker.proposedByToolCallId ||
          typeof marker.sourceSessionId !== "string" ||
          !marker.sourceSessionId
        )
          throw new Error("Invalid Prometheus proposal marker");
        record = {
          phase: "planning",
          planFilePath: reference,
          planSha256: typeof marker.planSha256 === "string" && /^[a-f0-9]{64}$/.test(marker.planSha256) ? marker.planSha256 : undefined,
          proposedByToolCallId: marker.proposedByToolCallId,
          sourceSessionId: marker.sourceSessionId,
          bashWasActive: typeof marker.bashWasActive === "boolean" ? marker.bashWasActive : undefined,
          roadmapStage: isRoadmapStage(marker.roadmapStage) ? marker.roadmapStage : undefined,
          lastBlockedAt: 0,
          stallCount: 0,
        };
        records.set(sessionId, record);
      } catch (error) {
        // No marker means an ordinary native plan approval, which stays untouched.
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
          pi.logger.warn("prometheus could not read the proposal marker", { error: errorMessage(error) });
          record = { phase: "planning", planFilePath: reference, lastBlockedAt: 0, stallCount: 0 };
          records.set(sessionId, record);
        }
      }
    }

    const planModeActive = live.getPlanModeState()?.enabled === true;
    if (record?.phase === "planning" && planModeActive) {
      const episodeId = planModeEpisodeId(ctx);
      if (record.planningModeEntryId && episodeId && record.planningModeEntryId !== episodeId) {
        await endPlanning(ctx, record);
      } else if (!record.planningModeEntryId && episodeId) {
        record.planningModeEntryId = episodeId;
        persist(ctx, record);
      }
    }
    if (
      record?.phase === "planning" &&
      !planModeActive &&
      record.approvalCompactionPending === true &&
      planReferencesMatch(live.getPlanReferencePath(), record.planFilePath)
    ) {
      record.compactHandoffPending = true;
      await enterExecution(ctx, record);
    }
    let injected: string | undefined;
    let wantActivate = false;
    let executing = record?.phase === "executing";

    if (record?.phase === "planning") {
      if (planModeActive) {
        injected = await planningBlock(ctx);
      } else if (isApprovedPlanHandoff(event.prompt, record.planFilePath, live.getPlanReferencePath())) {
        await enterExecution(ctx, record, event.prompt);
        executing = true;
      } else {
        await endPlanning(ctx, record);
      }
    } else if (!executing && planModeActive) {
      const episodeId = planModeEpisodeId(ctx);
      const tracked = record ?? recordFor(sessionId);
      if (episodeId && tracked.suppressedForModeEntryId !== episodeId) {
        wantActivate = true;
        if (tracked.offeredForModeEntryId !== episodeId) {
          tracked.offerPendingForModeEntryId = episodeId;
          injected = OPT_IN_ADDENDUM;
        }
      }
    }

    if (executing && record) {
      injected = await atlasBlock(ctx, record);
    }

    await syncTools(ctx, wantActivate);
    if (!injected) return undefined;
    return { systemPrompt: [...event.systemPrompt, injected] };
  });

  pi.on("agent_start", (_event, ctx) => {
    if (!mainSession(ctx)) return;
    const record = records.get(ctx.sessionManager.getSessionId());
    if (!record?.offerPendingForModeEntryId) return;
    record.offeredForModeEntryId = record.offerPendingForModeEntryId;
    record.offerPendingForModeEntryId = undefined;
    persist(ctx, record);
  });

  pi.on("context", async (event, ctx) => {
    const live = mainSession(ctx);
    if (!live) return undefined;
    observeFinalJobs(ctx);
    const record = records.get(ctx.sessionManager.getSessionId()) ?? rehydrate(ctx);
    if (!record || (record.phase !== "planning" && record.phase !== "executing")) return undefined;
    if (record.phase === "planning" && live.getPlanModeState()?.enabled !== true) return undefined;
    if (record.phase === "executing" && record.compactHandoffPending) {
      for (const message of event.messages) {
        if (message.role !== "developer" || message.attribution !== "agent" || message.synthetic !== true) continue;
        const prompt =
          typeof message.content === "string"
            ? message.content
            : message.content.length === 1 && message.content[0]?.type === "text"
              ? message.content[0].text
              : undefined;
        if (prompt) await recoverCompactHandoff(ctx, record, prompt);
        if (!record.compactHandoffPending) break;
      }
    }

    // Context handlers chain in load order, and a handler that ran earlier (Magic Context's dispatch fence) may have
    // recorded the turn's row structure. Rewrite matching rows in place only; the policy itself reaches every turn
    // through the system prompt that before_agent_start sets for the request and its continuations.
    const rows = event.messages.flatMap((message, index) =>
      message.role === "custom" && WORKFLOW_CONTEXT_TYPES.has(message.customType) ? [index] : [],
    );
    const first = rows[0];
    if (first === undefined) return undefined;
    const planning = record.phase === "planning";
    const policyHeading = planning ? "# Prometheus planning workflow (active)" : "# Atlas execution (active)";
    const policyAlreadyInSystem = ctx.getSystemPrompt().some((part) => part.includes(policyHeading));
    const content = policyAlreadyInSystem
      ? `${policyHeading}\n\nThe complete workflow policy is active in the system prompt; this message replaces conflicting native plan context.`
      : planning
        ? await planningBlock(ctx)
        : await atlasBlock(ctx, record);
    const replacedNote = `${policyHeading}\n\nThis message replaces conflicting native plan context; the complete workflow policy is ${
      policyAlreadyInSystem ? "active in the system prompt" : "in the first workflow context message of this conversation"
    }.`;
    const customType = planning ? PLANNING_CONTEXT_TYPE : EXECUTION_CONTEXT_TYPE;
    const messages = event.messages.map((message, index) =>
      rows.includes(index)
        ? {
            role: "custom" as const,
            customType,
            content: index === first ? content : replacedNote,
            display: false,
            attribution: "agent" as const,
            timestamp: message.timestamp,
          }
        : message,
    );
    return { messages };
  });

  pi.on("tool_call", async (event, ctx) => {
    const live = mainSession(ctx);
    const record = live && (records.get(ctx.sessionManager.getSessionId()) ?? rehydrate(ctx));
    if (record && record.phase !== "idle" && pi.getActiveTools().includes("bash")) await syncTools(ctx);
    observeFinalJobs(ctx);
    if (event.toolName === ACTIVATE_TOOL) {
      if (!live || !ctx.hasUI) return { block: true, reason: "Prometheus activation requires an interactive main session." };
      const provenance = toolProvenance(ACTIVATE_TOOL);
      if (provenance?.source !== "extension" || provenance.path !== RUNTIME_SOURCE_PATH) {
        return { block: true, reason: "Prometheus activation tool provenance is not trusted." };
      }
      return undefined;
    }
    if (!live) return undefined;
    if (record?.phase === "planning" && event.toolName === "bash") {
      return { block: true, reason: "Bash is disabled during Prometheus planning. Call the tools directly." };
    }
    const planning = record?.phase === "planning" ? live.getPlanModeState() : undefined;
    if (planning?.enabled && event.toolName === "propose") {
      const proposalDetail = await proposalGrammarBlockReason(ctx, planning.planFilePath, event.input.title);
      if (proposalDetail) return { block: true, reason: proposalDetail };
    }
    if (event.toolName === "task") {
      const taskSpawnDetail = taskSpawnBlockReason(record?.phase, event.input);
      if (taskSpawnDetail) return { block: true, reason: taskSpawnDetail };
      if (record?.phase === "planning" && isPlanReviewDispatch(event.input)) {
        const tierDetail = await reviewTierBlockReason(ctx, event.input);
        if (tierDetail) return { block: true, reason: tierDetail };
        const roundDetail = await reviewRoundBlockReason(ctx, record);
        if (roundDetail) return { block: true, reason: roundDetail };
        const artifactsDir = ctx.sessionManager.getArtifactsDir();
        if (artifactsDir && provenanceBlockReason("task") === undefined) {
          await planReviews.remember(ctx.sessionManager.getSessionId(), event.toolCallId, event.input, artifactsDir);
        }
      }
    }
    if (record?.phase !== "executing") return undefined;

    // Only the families actually called ask their plugin for a handshake; each family is trusted only through its own binding.
    const family = trustedToolFamily(event.toolName);
    const sessionId = ctx.sessionManager.getSessionId();
    const trusted: TrustedToolSources = {};
    if (family === "roadmap") trusted.roadmap = roadmap.binding(sessionId)?.toolSourcePath;
    else if (family === "adr") trusted.adr = adr.binding(sessionId)?.toolSourcePath;
    const detail = executionBlockReason(event.toolName, event.input, trusted) ?? provenanceBlockReason(event.toolName, trusted);
    // Progress guard: the HUD only redraws on a model-made todo call, and a finished child must be recorded before Atlas moves on.
    if (!detail && (event.toolName === "task" || event.toolName === "wait" || event.toolName === RELEASE_TOOL)) {
      if (record.ownership && (event.toolName === RELEASE_TOOL || (event.toolName === "task" && carriesAtlasAssignment(event.input)))) {
        const unbound = await childEvidence.unboundJobs.blockReason(
          sessionId,
          record.ownership.ledgerId,
          event.toolName === RELEASE_TOOL ? undefined : assignedRowIds(event.input),
        );
        if (unbound) return { block: true, reason: unbound };
      }
      const refresh = pendingTodoRefreshes.get(sessionId);
      if (refresh && pi.getActiveTools().includes("todo")) {
        return {
          block: true,
          reason: `Atlas progress guard: the todo HUD still shows the rows from before the last ledger change. ${refresh}`,
        };
      }
      const ledger = event.toolName === RELEASE_TOOL ? undefined : await readLedger(ctx, record);
      const unrecorded = ledger ? childEvidence.unrecordedOutcomes(sessionId, ledger) : [];
      const replacing =
        event.toolName === "task" &&
        assignedRowIds(event.input).some((id) => unrecorded.includes(id)) &&
        !childEvidence.unrecordedFailures(sessionId, ledger as ExecutionLedger).length;
      if (unrecorded.length && !replacing) {
        return {
          block: true,
          reason: `Atlas progress guard: ${unrecorded.join(", ")} has a final result not recorded in the ledger: ${
            ledger
              ? childEvidence
                  .unrecordedOutcomeDetails(sessionId, ledger)
                  .map((outcome) => `${outcome.rowId}: task ${outcome.toolCallId}, outcome ${outcome.outcomeKey} (${outcome.status})`)
                  .join("; ")
              : ""
          }. Record done with inspected passing evidence, fail with the failing check/first error/classification, or block an external blocker. A terminal native failure must be recorded with fail before replacement; a new child cannot erase the budget.`,
        };
      }
    }
    // ask holds the whole session until the user answers, so no child is recorded and nothing is dispatched meanwhile.
    // While the stage's start is owed no row can move, so a failed start can always reach the user.
    if (!detail && event.toolName === "ask" && !stageActivationBlock(ctx, record)) {
      const ledger = await readLedger(ctx, record);
      const movable = ledger ? movableWithoutUser(ctx.sessionManager.getSessionId(), ledger) : [];
      if (movable.length) {
        const rows = movable.map((item) => `${item.id} (${item.status === "in_progress" ? "in progress" : "dispatchable"})`).join(", ");
        return {
          block: true,
          reason: `Atlas ask guard: ask is held back, not denied. It blocks this session until the user answers, and the user may be away for hours, so while it is open no finished child would be recorded and no row dispatched. These rows can still move without the user: ${rows}. If any plausible answer could change what a row delivers, how its acceptance is met, the approved scope, or an irreversible step, the question is blocking: record atlas_ledger block on that row (stopping its child first if one is running) with the question in evidence, keep the other rows moving, and ask once every unfinished row is blocked, waits on a blocked row, or awaits the user; the continuation will then tell you to ask. When a running child itself waits on a user-only step (a service to start, a login, a credential) whose answer leaves its work unchanged, record atlas_ledger await on its row with that step in evidence instead: the child keeps running. Never work around a blocker or treat it as optional to get past this guard. Only a question whose every answer leaves the approved work valid goes in your reply, with the assumption you proceed under.`,
        };
      }
    }
    if (!detail && event.toolName === "task" && !carriesAtlasAssignment(event.input)) {
      // Unbound read-only research needs no ledger row, yet still requires a valid ledger: a paused plan dispatches nothing.
      try {
        if (!(await readLedger(ctx, record))) throw new Error(pauseMessage(record));
        const { agents } = await discoverAgents(ctx.cwd, undefined, live.effectiveExtensionRoots);
        const research = researchSpawnBlockReason(event.input, availableAgents(), [...agents, ...live.getSessionAgents()]);
        if (research) throw new Error(research);
        const artifactsDir = ctx.sessionManager.getArtifactsDir();
        if (artifactsDir)
          childEvidence.unboundJobs.rememberResearch(ctx.sessionManager.getSessionId(), event.toolCallId, event.input, artifactsDir);
      } catch (error) {
        return { block: true, reason: `Task dispatch refused: ${errorMessage(error)}. /atlas exit is the user exit.` };
      }
    } else if (!detail && event.toolName === "task") {
      const activation = stageActivationBlock(ctx, record);
      if (activation) return { block: true, reason: `Atlas stage guard: ${activation}` };
      const originSessionId = ctx.sessionManager.getSessionId();
      // Host isolation copies and merges through Git, so outside a work tree an isolated spawn always fails.
      const isolationRequired = cfgTaskIsolationEnabled.get(live.settings) && (await isGitWorkTree(ctx.cwd));
      let remembered = false;
      try {
        await withExecutionLedger(ctx, record, (ledger) => {
          const artifactsDir = ctx.sessionManager.getArtifactsDir();
          if (!artifactsDir) throw new Error("native task artifacts are unavailable");
          childEvidence.rememberDispatch(event.toolCallId, originSessionId, ledger, event.input, artifactsDir, { isolationRequired });
          remembered = true;
        });
      } catch (error) {
        if (remembered) childEvidence.discardUnstartedDispatch(originSessionId, event.toolCallId);
        return {
          block: true,
          reason: `Task dispatch refused: ${errorMessage(error)}. Use a valid shared ledger and its current start binding; /atlas exit is the user exit.`,
        };
      }
      if (isolationRequired && forceBranchMerge(live)) {
        notify(
          ctx,
          "Atlas uses task.isolation.merge: branch and task.isolation.apply: true during execution so isolated task commits land in this checkout. Your settings return when Atlas exits.",
        );
      }
    }
    if (!detail) return undefined;

    const now = Date.now();
    if (now - record.lastBlockedAt > BLOCK_NOTICE_BURST_MS) notify(ctx, BLOCKED_TOOL_NOTICE, "warning");
    record.lastBlockedAt = now;
    return { block: true, reason: blockedToolMessage(event.toolName, detail) };
  });

  pi.on("tool_result", async (event, ctx) => {
    const live = mainSession(ctx);
    const sessionId = ctx.sessionManager.getSessionId();
    if (event.toolName === "task" && provenanceBlockReason("task") === undefined) {
      childEvidence.observeTaskResult(
        sessionId,
        event.toolCallId,
        event.details,
        event.isError,
        event.content.find((part) => part.type === "text")?.text,
      );
      observeFinalJobs(ctx);
      await settleDetached();
      const executing = records.get(sessionId);
      if (executing?.phase === "executing") await readLedger(ctx, executing);
    }
    if (!live) return undefined;
    const record = records.get(sessionId) ?? rehydrate(ctx) ?? recordFor(sessionId);
    if (event.toolName === "todo" && record.phase === "executing") {
      if (event.isError) observeFinalJobs(ctx);
      const details = event.details;
      if (
        details &&
        typeof details === "object" &&
        "op" in details &&
        details.op !== "view" &&
        "phases" in details &&
        Array.isArray(details.phases) &&
        details.phases.every(isTodoPhase)
      ) {
        if (event.isError) {
          if ("uncommitted" in details && details.uncommitted === "refused" && pendingTodoRefreshes.has(sessionId)) {
            const ledger = await readLedger(ctx, record);
            if (ledger && !mergeAtlasTodos(details.phases, ledger)) pendingTodoRefreshes.delete(sessionId);
          }
          return undefined;
        }
        pendingTodoRefreshes.delete(sessionId);
        const ledger = await readLedger(ctx, record);
        if (!ledger) return undefined;
        // The host todo tool normalizes to one running item; restore parallel Atlas rows before
        // its tracker and HUD consume this result, while leaving non-Atlas edits intact.
        const corrected = mergeAtlasTodos(details.phases, ledger);
        if (corrected) {
          if (JSON.stringify(live.getTodoPhases()) !== JSON.stringify(corrected)) {
            live.setTodoPhases(corrected);
            live.sessionManager.appendCustomEntry(USER_TODO_EDIT_CUSTOM_TYPE, { phases: corrected });
          }
          return { details: { ...details, phases: corrected } };
        }
      }
      return undefined;
    }
    observeFinalJobs(ctx);

    const proposedPath = proposedPlanPathFromToolResult(event.toolName, event.isError, event.details);
    if (!proposedPath || record.phase !== "planning" || !trustedProposalResult(live, event.toolName)) return undefined;
    record.planFilePath = proposedPath;
    record.proposedByToolCallId = event.toolCallId;
    record.sourceSessionId = sessionId;
    record.proposalAwaitingApproval = true;
    record.approvalCompactionPending = false;
    record.ledgerPath = undefined;
    record.planSha256 = undefined;
    const binding = roadmap.requestBinding(sessionId);
    const bound = binding?.stage;
    record.roadmapStage =
      binding && bound ? { repoRoot: binding.repoRoot, id: bound.id, ...(bound.revision ? { revision: bound.revision } : {}) } : undefined;
    try {
      const content = await fs.readFile(resolveLocalUrlToPath(proposedPath, localOptions(ctx)), "utf8");
      record.planSha256 = planDigest(content);
      // The tool_call guard already refused a missing or invalid line; an older roadmap without criteria leaves coverage undeclared.
      if (record.roadmapStage && bound?.criteria) {
        const coverage = checkRoadmapCriteria(parsePlanChecklist(content).roadmapCriteria, { id: bound.id, criteria: bound.criteria });
        if ("criteria" in coverage) record.roadmapStage.criteria = coverage.criteria;
        else pi.logger.warn("prometheus stored the proposal without declared roadmap criteria", { error: coverage.error });
      }
      const markerFile = resolveLocalUrlToPath(prometheusArtifactUrl(proposedPath), localOptions(ctx));
      await planReviews.flush();
      const reviewHistory = await readPlanReviews(resolveLocalUrlToPath(proposedPath, localOptions(ctx)), (error) => {
        pi.logger.warn("prometheus could not collect diagnostic review history for the native handoff", { error: errorMessage(error) });
      });
      await writeLedgerAtomic(markerFile, {
        version: 6,
        planFilePath: proposedPath,
        planSha256: record.planSha256,
        proposedByToolCallId: event.toolCallId,
        sourceSessionId: sessionId,
        bashWasActive: record.bashWasActive,
        roadmapStage: record.roadmapStage,
        reviewHistory,
        createdAt: Date.now(),
      });
    } catch (error) {
      pi.logger.warn("prometheus could not write the proposal marker", { error: errorMessage(error) });
    }
    persist(ctx, record);
    // The native approval overlay opens after this hook and offers cycleOrder roles as execution tiers.
    exposeAtlasApprovalTier(live);

    const approvedInResult = event.content.some((part) => part.type === "text" && part.text.trimStart().startsWith("Plan approved at "));
    if (approvedInResult && live.getPlanModeState()?.enabled !== true && planReferencesMatch(live.getPlanReferencePath(), proposedPath)) {
      await enterExecution(ctx, record);
      await syncTools(ctx);
    }
    return undefined;
  });

  pi.on("session_before_compact", (_event, ctx) => {
    const live = mainSession(ctx);
    const record = records.get(ctx.sessionManager.getSessionId()) ?? rehydrate(ctx);
    if (
      live &&
      record?.phase === "planning" &&
      record.proposalAwaitingApproval === true &&
      live.getPlanModeState()?.enabled !== true &&
      planReferencesMatch(live.getPlanReferencePath(), record.planFilePath)
    ) {
      record.approvalCompactionPending = true;
    }
    return undefined;
  });

  pi.on("session_compact", async (_event, ctx) => {
    const record = records.get(ctx.sessionManager.getSessionId()) ?? rehydrate(ctx);
    if (record?.phase === "planning" && record.approvalCompactionPending === true) {
      record.compactHandoffPending = true;
      await enterExecution(ctx, record);
      await syncTools(ctx);
    }
  });

  pi.on("message_end", (_event, ctx) => observeFinalJobs(ctx));

  // Observation-only: archive native reviewer outcomes without adding a result-rewriting hook.
  pi.on("tool_execution_end", async (event, ctx) => {
    if (event.toolName === "ask" && !event.isError) {
      // A form the timeout submitted, one without named controls, or one submitted with every field empty returns no answer from the user.
      const details = isRecord(event.result) && isRecord(event.result.details) ? event.result.details : undefined;
      const answered =
        Array.isArray(details?.answers) &&
        details.answers.some((row) => isRecord(row) && typeof row.answer === "string" && row.answer.trim() !== "");
      if (answered && details?.timedOut !== true) awaitingUser.delete(ctx.sessionManager.getSessionId());
    }
    if (event.toolName === "task" && provenanceBlockReason("task") === undefined) {
      await planReviews.observeResult(ctx.sessionManager.getSessionId(), event.toolCallId, event.result);
      observeFinalJobs(ctx);
    }
  });

  pi.on("session_stop", async (_event, ctx) => {
    if (!mainSession(ctx)) return undefined;
    const record = records.get(ctx.sessionManager.getSessionId()) ?? rehydrate(ctx);
    if (record?.phase !== "executing") return undefined;
    const ledger = await readLedger(ctx, record);
    if (!ledger) {
      notify(ctx, pauseMessage(record), "error");
      return undefined;
    }
    if (isComplete(ledger)) return undefined;
    const stamp = Math.max(...ledgerRows(ledger).map((item) => item.updatedAt));
    record.stallCount = stamp === record.lastContinuationLedgerStamp ? record.stallCount + 1 : 0;
    if (record.stallCount >= 2) {
      notify(ctx, "Atlas execution stalled; run /atlas exit or send new instructions", "warning");
      return undefined;
    }
    record.lastContinuationLedgerStamp = stamp;
    const sessionId = ctx.sessionManager.getSessionId();
    const waiting = movableWithoutUser(sessionId, ledger).length
      ? []
      : [
          ...ledgerRows(ledger)
            .filter((item) => item.status === "blocked")
            .map((item) => `${item.id}: ${item.evidence ?? "no reason recorded"}`),
          ...awaitingRows(sessionId, ledger).map(
            (item) => `${item.id} (child live, waiting): ${awaitingUser.get(sessionId)?.get(item.id)?.question ?? ""}`,
          ),
        ];
    const next = waiting.length
      ? `Nothing can move without the user: every unfinished row is blocked, waits on a blocked row, or has a live child waiting on the user (${waiting.join("; ")}). Call ask now with one question per blocker, so the session waits for the user instead of ending with a chat-only question. Then reopen and dispatch the blocked rows the answers unblock, and tell each waiting child what changed.`
      : "Dispatch the next unblocked items with task; record progress with atlas_ledger; call atlas_release only when every row is done.";
    return {
      continue: true,
      additionalContext: `<atlas-continuation>\n${ledgerSummary(ledger)}\n${next}\n</atlas-continuation>`,
    };
  });

  const recoverSession = async (ctx: ExtensionContext, fresh = false, switched = false): Promise<void> => {
    for (const sessionId of liveModels.keys()) {
      if (switched && sessionId !== ctx.sessionManager.getSessionId()) {
        herdrDag.release(sessionId, "session-switch");
        herdrDag.forget(sessionId);
      }
      clearObservation(ctx, sessionId);
    }
    const sessionId = ctx.sessionManager.getSessionId();
    const live = mainSession(ctx);
    const knownBinding = live ? hostBindings.get(live) : undefined;
    const previousReference =
      switched && knownBinding?.sessionId !== sessionId && planReferencesMatch(live?.getPlanReferencePath(), knownBinding?.planUrl)
        ? knownBinding?.planUrl
        : undefined;
    const previous = records.get(sessionId);
    if (previous) {
      previous.ownership = undefined;
      previous.activation = undefined;
    }
    const restored = fresh ? undefined : rehydrate(ctx, true);
    if (fresh) records.delete(sessionId);
    for (const ownership of ownerships) {
      if (ownership.sessionId !== sessionId || restored?.phase !== "executing" || restored.atlasPlanId !== ownership.plan.id) {
        detach(ownership);
      }
    }
    if (live && restored?.phase !== "executing") restoreIsolationMerge(live);
    await settleDetached();
    await resumeLedger(ctx, restored, previousReference);
    if (!restored?.ownership) herdrDag.release(sessionId, "exit");
    if (live && knownBinding && !restored?.ownership && planReferencesMatch(live.getPlanReferencePath(), knownBinding.planUrl)) {
      live.setPlanReferencePath(DEFAULT_PLAN_REFERENCE);
    }
    await syncTools(ctx);
    publishState(ctx);
  };

  /** Registers the atlas model role and lets this main session answer roadmap plan queries. */
  const attachSession = (ctx: ExtensionContext): void => {
    const live = mainSession(ctx);
    if (!live) return;
    registerAtlasModelRole(live.settings);
    plansSessions.set(ctx.sessionManager, ctx);
    activeContext = ctx;
  };

  pi.on("session_start", async (_event, ctx) => {
    attachSession(ctx);
    await loadPlanningSettings(ctx);
    await recoverSession(ctx);
    herdrDag.announce(ctx.sessionManager.getSessionId());
    await refreshAtlasCompletions(ctx);
  });

  pi.on("session_switch", async (event, ctx) => {
    attachSession(ctx);
    await loadPlanningSettings(ctx);
    await recoverSession(ctx, event.reason === "new", true);
    herdrDag.announce(ctx.sessionManager.getSessionId());
    await refreshAtlasCompletions(ctx);
  });

  pi.on("session_branch", async (_event, ctx) => {
    // Rewind and /branch continue in a new session, so they recover as a session switch: settings are keyed by the
    // new session id, and the plan the branch point held replaces the one bound before it.
    attachSession(ctx);
    await loadPlanningSettings(ctx);
    await recoverSession(ctx, false, true);
    herdrDag.announce(ctx.sessionManager.getSessionId());
    await refreshAtlasCompletions(ctx);
  });

  pi.on("session_tree", async (_event, ctx) => {
    await recoverSession(ctx);
  });

  pi.on("session_shutdown", async (_event, ctx) => {
    const live = mainSession(ctx);
    if (live) {
      restoreApprovalTiers(live);
      restoreIsolationMerge(live);
      restoreStructuredResults(live);
    }
    const sessionId = ctx.sessionManager.getSessionId();
    tierJudges.delete(sessionId);
    tierJudgeSettings.delete(sessionId);
    plansSessions.delete(ctx.sessionManager);
    if (activeContext?.sessionManager === ctx.sessionManager) activeContext = undefined;
    herdrDag.release(sessionId, "shutdown");
    clearObservation(ctx, sessionId);
    const record = records.get(sessionId);
    if (record) {
      record.phase = "idle";
      record.ownership = undefined;
      record.activation = undefined;
    }
    for (const ownership of ownerships) if (ownership.sessionId === sessionId) detach(ownership);
    // Keep observations and locks for still-live native work; process death is recovered by AtlasStore.
    await settleDetached();
    if (live) {
      const binding = hostBindings.get(live);
      if (binding?.sessionId === sessionId && planReferencesMatch(live.getPlanReferencePath(), binding.planUrl)) {
        live.setPlanReferencePath(DEFAULT_PLAN_REFERENCE);
      }
    }
    records.delete(sessionId);
    await statePublisher.flush();
    publishedStates.delete(sessionId);
    reviewLevels.delete(sessionId);
    deliverySettings.delete(sessionId);
    atlasWidgets.delete(sessionId);
    progressReports.delete(sessionId);
    decisionSettings.delete(sessionId);
    herdrDag.forget(sessionId);
    roadmap.forget(sessionId);
    adr.forget(sessionId);
  });
}
