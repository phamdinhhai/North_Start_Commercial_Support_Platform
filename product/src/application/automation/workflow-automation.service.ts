import { randomUUID } from 'node:crypto';
import type { AuthContext, AuthRole } from '../../ports/auth';
import {
  computeDryRunImpact,
  deduplicateFindings,
  type WorkflowEvaluationRunRecord,
  type WorkflowWorkspaceRulesView,
} from '../../domain/automation/workflow-automation';
import {
  GOVERNED_ACTION_CAPABILITIES,
  WORKFLOW_AUTOMATION_SERVICE_IDENTITY,
  WORKFLOW_WORKER_TOPOLOGY,
  type WorkflowGovernedActionRecord,
  type WorkflowGovernedActionStatus,
} from '../../domain/automation/workflow-governed-action';
import {
  WorkflowAutomationError,
  type AutomationDeadLetterRecorder,
  type WorkflowAutomationStore,
  type WorkflowWorkItemExecutor,
} from '../../ports/workflow-automation';
import {
  materializeOverdueFollowUpActions,
  projectLiveWorkItemStatuses,
  reconcileWorkspaceCompletedWorkItems,
  type WorkflowActionOrchestratorDeps,
} from './workflow-action-orchestrator';
import {
  assertFindingId,
  hasValidIdentity,
  parseActionStatusFilter,
  parseCancelActionBody,
  parseEvaluateBody,
  parseResolveActionBody,
  parseUpdateRulesBody,
  tickOutcome,
  type ScheduledEvaluationTickOptions,
  type ScheduledEvaluationTickSummary,
  type ScheduledWorkspaceTickOutcome,
  type WorkflowAutomationServiceContext,
} from './workflow-automation.validation';
import {
  activateSavedAutomationDraft,
  buildAutomationDraftFromPrompt,
  pauseSavedAutomationDraft,
  runAutomationDraftDryRun,
  WorkspaceAutomationDraftStore,
  type AutomationDraftStoreLike,
  type ActivatedAutomationDraftReceipt,
  type AutomationDraftDryRunResult,
  type AutomationNlDraftResult,
  type SavedAutomationDraftRecord,
} from './automation-nl-draft';

export type {
  ScheduledEvaluationTickOptions,
  ScheduledEvaluationTickSummary,
  ScheduledWorkspaceTickOutcome,
  WorkflowAutomationServiceContext,
};

const OPERATOR_ROLES = new Set<AuthRole>(['admin', 'manager']);
export const WORKFLOW_AUTOMATION_SERVICE_USER_ID = WORKFLOW_AUTOMATION_SERVICE_IDENTITY;
export const DEFAULT_TICK_IDEMPOTENCY_WINDOW_MS = 60_000;

interface ExecutedEvaluationResult {
  readonly run: WorkflowEvaluationRunRecord;
  readonly actionsCreated: number;
  readonly actionsReplayed: number;
  readonly actions: readonly WorkflowGovernedActionRecord[];
}

/**
 * Bounded Internal Workflow Automation Application Service (NCB-WF-01, GR06-F07 / §15).
 * Admin/Manager only (I-09); 5 bounded rules; draft-first + kill-switch guarded; no auto-mutation (I-03).
 */
export class WorkflowAutomationService {
  private readonly inFlightTickWindows = new Set<string>();
  private readonly draftStore: AutomationDraftStoreLike;

  constructor(
    private readonly store: WorkflowAutomationStore,
    private readonly clock: () => Date = () => new Date(),
    private readonly workItemExecutor?: WorkflowWorkItemExecutor,
    draftStore?: AutomationDraftStoreLike,
    private readonly deadLetterRecorder?: AutomationDeadLetterRecorder | null,
  ) {
    this.draftStore = draftStore ?? new WorkspaceAutomationDraftStore();
  }

  private orchestratorDeps(): WorkflowActionOrchestratorDeps {
    return { store: this.store, clock: this.clock, workItemExecutor: this.workItemExecutor };
  }

  private authorize(ctx: AuthContext | null | undefined): AuthContext {
    if (!ctx || !hasValidIdentity(ctx.workspaceId) || !hasValidIdentity(ctx.userId)) throw new WorkflowAutomationError('UNAUTHORIZED', 401);
    if (ctx.isDemo || !OPERATOR_ROLES.has(ctx.role)) throw new WorkflowAutomationError('FORBIDDEN', 403);
    return ctx;
  }

  async getRules(ctx: AuthContext | null): Promise<WorkflowWorkspaceRulesView> {
    const actor = this.authorize(ctx);
    return this.store.getWorkspaceRules(actor.workspaceId);
  }

  /** Server-side unified kill-switch lookup used by DurableAgentRuntimeService (H3-SEC-01 / §29). */
  async isKillSwitchActive(workspaceId: string): Promise<boolean> {
    if (!workspaceId?.trim()) return false;
    const view = await this.store.getWorkspaceRules(workspaceId.trim()).catch(() => null);
    return Boolean(view?.killSwitchActive);
  }

  /** §37 Natural-language workflow draft generator (strictly draft-only; never auto-activates). */
  async draftFromPrompt(ctx: AuthContext | null, body: unknown): Promise<AutomationNlDraftResult> {
    this.authorize(ctx);
    return buildAutomationDraftFromPrompt(body);
  }

  /** §24–§26 Dry-run validation & impact preview for an automation draft (zero side effects). */
  async dryRunDraft(ctx: AuthContext | null, draft: unknown): Promise<AutomationDraftDryRunResult> {
    if (!ctx || !hasValidIdentity(ctx.workspaceId) || !hasValidIdentity(ctx.userId)) {
      throw new WorkflowAutomationError('UNAUTHORIZED', 401);
    }
    if (ctx.isDemo) throw new WorkflowAutomationError('FORBIDDEN', 403);
    return runAutomationDraftDryRun(ctx, draft, this.store, this.clock().toISOString());
  }

  /** §24–§26 Persist a versioned inactive draft (activated=false, requiresExplicitActivation=true). */
  async saveVersionedDraft(ctx: AuthContext | null, draft: unknown): Promise<SavedAutomationDraftRecord> {
    const actor = this.authorize(ctx);
    return this.draftStore.save(actor, draft, this.clock().toISOString());
  }

  async listSavedDrafts(ctx: AuthContext | null): Promise<{ readonly items: readonly SavedAutomationDraftRecord[] }> {
    const actor = this.authorize(ctx);
    return Object.freeze({ items: await this.draftStore.list(actor.workspaceId) });
  }

  /** §15 Explicit authorized activation & pause recovery for saved drafts (never auto-activated). */
  async activateSavedDraft(ctx: AuthContext | null, draftId: unknown, body: unknown): Promise<ActivatedAutomationDraftReceipt> {
    const actor = this.authorize(ctx);
    const windowBucket = String(Math.floor(this.clock().getTime() / DEFAULT_TICK_IDEMPOTENCY_WINDOW_MS));
    return activateSavedAutomationDraft({
      actor, draftId, body, draftStore: this.draftStore, store: this.store, nowIso: this.clock().toISOString(),
      executeRun: (ws, uid) => this.executeEvaluation(ws, uid, false, false, windowBucket),
    });
  }
  async pauseSavedDraft(ctx: AuthContext | null, draftId: unknown): Promise<ActivatedAutomationDraftReceipt> {
    return pauseSavedAutomationDraft({ actor: this.authorize(ctx), draftId, draftStore: this.draftStore, store: this.store, nowIso: this.clock().toISOString() });
  }
  async updateRules(ctx: AuthContext | null, body: unknown): Promise<WorkflowWorkspaceRulesView> {
    const actor = this.authorize(ctx);
    const parsed = parseUpdateRulesBody(body);
    // ADR-006: Changing automation killSwitchActive state is strictly restricted to canonical `admin` role.
    if (parsed.killSwitchActive !== undefined && actor.role !== 'admin') {
      const current = await this.store.getWorkspaceRules(actor.workspaceId);
      if (parsed.killSwitchActive !== current.killSwitchActive) {
        throw new WorkflowAutomationError('FORBIDDEN', 403, 'Only workspace admin may modify automation killSwitchActive (ADR-006)');
      }
    }
    return this.store.saveWorkspaceRules({ workspaceId: actor.workspaceId, actorId: actor.userId, ...parsed, updatedAtIso: this.clock().toISOString() });
  }

  async evaluate(ctx: AuthContext | null, body: unknown): Promise<WorkflowEvaluationRunRecord> {
    const actor = this.authorize(ctx);
    const { dryRun } = parseEvaluateBody(body);
    const windowBucket = String(Math.floor(this.clock().getTime() / DEFAULT_TICK_IDEMPOTENCY_WINDOW_MS));
    const executed = await this.executeEvaluation(actor.workspaceId, actor.userId, dryRun, false, windowBucket);
    return executed.run;
  }

  async listRuns(
    ctx: AuthContext | null,
    options: { readonly limit?: number } = {},
  ): Promise<{ readonly items: readonly WorkflowEvaluationRunRecord[]; readonly limit: number }> {
    const actor = this.authorize(ctx);
    const limit = options.limit ?? 20;
    if (!Number.isInteger(limit) || limit < 1 || limit > 50) {
      throw new WorkflowAutomationError('INPUT_INVALID', 400);
    }
    const items = await this.store.listRuns(actor.workspaceId, limit);
    return { items, limit };
  }

  async listActions(
    ctx: AuthContext | null,
    options: { readonly status?: unknown; readonly limit?: number } = {},
  ): Promise<{
    readonly items: readonly WorkflowGovernedActionRecord[];
    readonly limit: number;
    readonly workerTopology: typeof WORKFLOW_WORKER_TOPOLOGY;
  }> {
    const actor = this.authorize(ctx);
    const status: WorkflowGovernedActionStatus | undefined = parseActionStatusFilter(options.status);
    const limit = options.limit ?? 50;
    if (!Number.isInteger(limit) || limit < 1 || limit > 50) {
      throw new WorkflowAutomationError('INPUT_INVALID', 400);
    }
    const deps = this.orchestratorDeps();
    await reconcileWorkspaceCompletedWorkItems(deps, actor.workspaceId);
    const rawItems = await this.store.listGovernedActions(actor.workspaceId, { status, limit });
    const items = await projectLiveWorkItemStatuses(deps, actor.workspaceId, rawItems);
    return { items, limit, workerTopology: WORKFLOW_WORKER_TOPOLOGY };
  }

  /**
   * Reconciles open governed actions with their authoritative `PilotWorkItem` completion state (§14).
   */
  async syncCompletedWorkItems(ctx: AuthContext | null): Promise<{
    readonly syncedCount: number;
    readonly items: readonly WorkflowGovernedActionRecord[];
    readonly workerTopology: typeof WORKFLOW_WORKER_TOPOLOGY;
  }> {
    const actor = this.authorize(ctx);
    const items = await reconcileWorkspaceCompletedWorkItems(this.orchestratorDeps(), actor.workspaceId);
    return Object.freeze({ syncedCount: items.length, items, workerTopology: WORKFLOW_WORKER_TOPOLOGY });
  }

  async resolveAction(
    ctx: AuthContext | null,
    findingId: unknown,
    body: unknown,
  ): Promise<WorkflowGovernedActionRecord> {
    const actor = this.authorize(ctx);
    const validFindingId = assertFindingId(findingId);
    const { resolutionEvidence } = parseResolveActionBody(body);

    let liveWorkItemStatus: string | null | undefined;
    let formattedEvidence = resolutionEvidence;
    if (this.workItemExecutor) {
      const target = this.store.findGovernedActionByFindingId
        ? await this.store.findGovernedActionByFindingId(actor.workspaceId, validFindingId)
        : (await this.store.listGovernedActions(actor.workspaceId, { limit: 100 })).find(
            (item) => item.findingId === validFindingId,
          ) ?? null;
      if (target?.workItemId && target.workItemCreationMode === 'authoritative_pilot_work_item') {
        const snapshot = await this.workItemExecutor.getWorkItemStatus(
          actor.workspaceId,
          target.leadId,
          target.workItemId,
        );
        liveWorkItemStatus = snapshot?.status ?? target.workItemStatus;
        if (!formattedEvidence.includes(target.workItemId)) {
          formattedEvidence = `${formattedEvidence} [workItemId=${target.workItemId}]`;
        }
      }
    }

    return this.store.resolveGovernedAction({
      workspaceId: actor.workspaceId,
      findingId: validFindingId,
      actorId: actor.userId,
      resolutionEvidence: formattedEvidence,
      resolvedAtIso: this.clock().toISOString(),
      ...(liveWorkItemStatus !== undefined ? { workItemStatus: liveWorkItemStatus } : {}),
    });
  }

  async cancelAction(
    ctx: AuthContext | null,
    findingId: unknown,
    body: unknown,
  ): Promise<WorkflowGovernedActionRecord> {
    const actor = this.authorize(ctx);
    const validFindingId = assertFindingId(findingId);
    const { reason } = parseCancelActionBody(body);
    return this.store.cancelGovernedAction({
      workspaceId: actor.workspaceId,
      findingId: validFindingId,
      actorId: actor.userId,
      reason,
      cancelledAtIso: this.clock().toISOString(),
    });
  }

  private createInternalServiceContext(
    workspaceId: string,
    workerActorId?: string,
  ): WorkflowAutomationServiceContext {
    const trimmed = typeof workerActorId === 'string' ? workerActorId.trim() : '';
    const userId =
      hasValidIdentity(trimmed) && trimmed.startsWith('system:')
        ? trimmed
        : WORKFLOW_AUTOMATION_SERVICE_IDENTITY;
    return Object.freeze({
      kind: 'internal_service' as const,
      workspaceId,
      userId,
      serviceIdentity: WORKFLOW_AUTOMATION_SERVICE_IDENTITY,
      capabilities: GOVERNED_ACTION_CAPABILITIES,
    });
  }

  private async executeEvaluation(
    workspaceId: string,
    triggeredBy: string,
    dryRun: boolean,
    recheckKillSwitchBeforePersist: boolean,
    windowBucket: string,
  ): Promise<ExecutedEvaluationResult> {
    const startedAtIso = this.clock().toISOString();
    const config = await this.store.getWorkspaceRules(workspaceId);

    if (config.killSwitchActive) {
      const run = await this.finalizeKillSwitchRun(workspaceId, triggeredBy, dryRun, startedAtIso);
      return { run, actionsCreated: 0, actionsReplayed: 0, actions: Object.freeze([]) };
    }

    const enabledRules = config.rules.filter((rule) => rule.enabled);
    const findings = deduplicateFindings(
      await this.store.collectFindings(workspaceId, enabledRules, startedAtIso),
    );

    // Mid-tick kill-switch protection: re-verify before persisting findings or actions (W8-F2 / §15)
    if (recheckKillSwitchBeforePersist) {
      const latestConfig = await this.store.getWorkspaceRules(workspaceId);
      if (latestConfig.killSwitchActive) {
        const run = await this.finalizeKillSwitchRun(workspaceId, triggeredBy, dryRun, startedAtIso);
        return { run, actionsCreated: 0, actionsReplayed: 0, actions: Object.freeze([]) };
      }
    }

    const completedAtIso = this.clock().toISOString();

    if (dryRun) {
      const previewRunId = randomUUID();
      const previewRun: WorkflowEvaluationRunRecord = Object.freeze({
        runId: previewRunId,
        workspaceId,
        triggeredBy,
        dryRun: true,
        killSwitchActive: false,
        evaluatedRules: enabledRules.length,
        findingsCount: findings.length,
        startedAt: startedAtIso,
        completedAt: completedAtIso,
        dryRunImpact: computeDryRunImpact(findings),
        findings: Object.freeze(
          findings.map((draft) =>
            Object.freeze({
              id: randomUUID(),
              runId: previewRunId,
              workspaceId,
              ...draft,
              createdAt: completedAtIso,
            }),
          ),
        ),
      });
      return { run: previewRun, actionsCreated: 0, actionsReplayed: 0, actions: Object.freeze([]) };
    }

    const run = await this.store.recordRun({
      workspaceId,
      triggeredBy,
      dryRun: false,
      killSwitchActive: false,
      evaluatedRules: enabledRules.length,
      startedAtIso,
      completedAtIso,
      findings,
    });

    const { actionsCreated, actionsReplayed, actions } = await materializeOverdueFollowUpActions(
      this.orchestratorDeps(),
      workspaceId,
      run,
      enabledRules,
      windowBucket,
    );
    return { run, actionsCreated, actionsReplayed, actions };
  }

  private async finalizeKillSwitchRun(
    workspaceId: string,
    triggeredBy: string,
    dryRun: boolean,
    startedAtIso: string,
  ): Promise<WorkflowEvaluationRunRecord> {
    const completedAtIso = this.clock().toISOString();
    if (dryRun) {
      return Object.freeze({
        runId: randomUUID(),
        workspaceId,
        triggeredBy,
        dryRun: true,
        killSwitchActive: true,
        evaluatedRules: 0,
        findingsCount: 0,
        startedAt: startedAtIso,
        completedAt: completedAtIso,
        findings: Object.freeze([]),
      });
    }
    return this.store.recordRun({
      workspaceId,
      triggeredBy,
      dryRun: false,
      killSwitchActive: true,
      evaluatedRules: 0,
      startedAtIso,
      completedAtIso,
      findings: [],
    });
  }

  /**
   * Opt-in internal periodic worker tick (GR06-F07 / §15).
   * Explicitly discloses `workerTopology: 'single_worker_verified'`.
   */
  async runScheduledEvaluationTick(
    workspaceIds?: readonly string[],
    workerActorIdOrOptions?: string | ScheduledEvaluationTickOptions,
  ): Promise<ScheduledEvaluationTickSummary> {
    const tickNow = this.clock();
    const tickedAt = tickNow.toISOString();
    const options: ScheduledEvaluationTickOptions =
      typeof workerActorIdOrOptions === 'string'
        ? { workerActorId: workerActorIdOrOptions }
        : (workerActorIdOrOptions ?? {});
    const windowMs = Math.max(
      1_000,
      Math.floor(options.idempotencyWindowMs ?? DEFAULT_TICK_IDEMPOTENCY_WINDOW_MS),
    );
    const windowBucket = String(Math.floor(tickNow.getTime() / windowMs));
    const sampleCtx = this.createInternalServiceContext('__discovery__', options.workerActorId);

    const hasExplicitWorkspaces = Array.isArray(workspaceIds) && workspaceIds.length > 0;
    const discoveryMode = hasExplicitWorkspaces ? 'explicit_override' : 'server_authoritative';
    const rawWorkspaces = hasExplicitWorkspaces
      ? workspaceIds
      : await this.store.listWorkspacesWithActiveRules();
    const uniqueWorkspaces = Array.from(
      new Set(rawWorkspaces.map((id) => id.trim()).filter((id) => hasValidIdentity(id))),
    );

    const results: ScheduledWorkspaceTickOutcome[] = [];
    let evaluated = 0;
    let skippedKillSwitch = 0;
    let skippedIdempotent = 0;
    let failed = 0;
    let totalActionsCreated = 0;
    let totalActionsReplayed = 0;

    for (const workspaceId of uniqueWorkspaces) {
      const inFlightKey = `${workspaceId}:${windowBucket}`;
      if (this.inFlightTickWindows.has(inFlightKey)) {
        skippedIdempotent += 1;
        results.push(tickOutcome(workspaceId, 'skipped_idempotent'));
        continue;
      }

      this.inFlightTickWindows.add(inFlightKey);
      try {
        const serviceCtx = this.createInternalServiceContext(workspaceId, options.workerActorId);
        const config = await this.store.getWorkspaceRules(serviceCtx.workspaceId);
        const recentRuns = await this.store.listRuns(serviceCtx.workspaceId, 5);
        const sameWindowScheduledRun = recentRuns.find(
          (run) =>
            !run.dryRun &&
            run.triggeredBy.startsWith('system:') &&
            String(Math.floor(Date.parse(run.startedAt) / windowMs)) === windowBucket,
        );

        if (config.killSwitchActive) {
          const existingKillRun = sameWindowScheduledRun?.killSwitchActive ? sameWindowScheduledRun : null;
          const run = existingKillRun ?? (await this.finalizeKillSwitchRun(serviceCtx.workspaceId, serviceCtx.userId, false, this.clock().toISOString()));
          skippedKillSwitch += 1;
          results.push(tickOutcome(workspaceId, 'skipped_kill_switch', run.runId));
          continue;
        }

        if (sameWindowScheduledRun && !sameWindowScheduledRun.killSwitchActive) {
          skippedIdempotent += 1;
          results.push(tickOutcome(workspaceId, 'skipped_idempotent', sameWindowScheduledRun.runId));
          continue;
        }

        const executed = await this.executeEvaluation(serviceCtx.workspaceId, serviceCtx.userId, false, true, windowBucket);
        if (executed.run.killSwitchActive) {
          skippedKillSwitch += 1;
          results.push(tickOutcome(workspaceId, 'skipped_kill_switch', executed.run.runId));
        } else {
          evaluated += 1;
          totalActionsCreated += executed.actionsCreated;
          totalActionsReplayed += executed.actionsReplayed;
          results.push(tickOutcome(workspaceId, 'evaluated', executed.run.runId, executed.run.evaluatedRules, executed.run.findingsCount, executed.actionsCreated, executed.actionsReplayed));
        }
      } catch (error) {
        failed += 1;
        const errorCode = error instanceof WorkflowAutomationError ? error.code : 'AUTOMATION_UNAVAILABLE';
        const errorMessage = error instanceof Error ? error.message : String(error);
        if (this.deadLetterRecorder) {
          await this.deadLetterRecorder
            .recordFailure({
              workspaceId,
              ruleKey: 'scheduled_evaluation_tick',
              payloadJson: { windowBucket, discoveryMode, tickedAt },
              errorCode,
              errorMessage,
            })
            .catch(() => undefined);
        }
        results.push(tickOutcome(workspaceId, 'failed', null, 0, 0, 0, 0, errorCode));
      } finally {
        this.inFlightTickWindows.delete(inFlightKey);
      }
    }

    return Object.freeze({
      tickedAt, discoveryMode, workerTopology: WORKFLOW_WORKER_TOPOLOGY, actorId: sampleCtx.userId,
      totalWorkspaces: uniqueWorkspaces.length, evaluated, skippedKillSwitch, skippedIdempotent, failed,
      actionsCreated: totalActionsCreated, actionsReplayed: totalActionsReplayed, results: Object.freeze(results),
    });
  }
}
