import { randomUUID } from 'node:crypto';
import type { AuthContext, AuthRole } from '../../ports/auth';
import {
  MAX_THRESHOLD_MINUTES,
  MIN_THRESHOLD_MINUTES,
  deduplicateFindings,
  isWorkflowRuleKey,
  isWorkflowSeverity,
  type WorkflowEvaluationRunRecord,
  type WorkflowRuleKey,
  type WorkflowRulePatch,
  type WorkflowWorkspaceRulesView,
} from '../../domain/automation/workflow-automation';
import {
  WorkflowAutomationError,
  type WorkflowAutomationStore,
} from '../../ports/workflow-automation';

const OPERATOR_ROLES = new Set<AuthRole>(['admin', 'manager']);
export const WORKFLOW_AUTOMATION_SERVICE_USER_ID = 'system:workflow-automation' as const;
export const DEFAULT_TICK_IDEMPOTENCY_WINDOW_MS = 60_000;
const CONTROL_CHAR_RE = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/;
const ALLOWED_UPDATE_KEYS = new Set(['killSwitchActive', 'rules']);
const ALLOWED_RULE_PATCH_KEYS = new Set(['ruleKey', 'enabled', 'thresholdMinutes', 'severity']);
const ALLOWED_EVALUATE_KEYS = new Set(['dryRun']);

/**
 * Capability-scoped internal service context used by scheduled evaluation ticks.
 * Explicitly distinct from human `AuthContext` — carries ONLY `workflow_automation:evaluate`
 * and a `system:` service identity (never a forged human admin session).
 */
export interface WorkflowAutomationServiceContext {
  readonly kind: 'internal_service';
  readonly workspaceId: string;
  readonly userId: string;
  readonly capabilities: readonly ['workflow_automation:evaluate'];
}

export interface ScheduledEvaluationTickOptions {
  readonly workerActorId?: string;
  readonly idempotencyWindowMs?: number;
}

export interface ScheduledWorkspaceTickOutcome {
  readonly workspaceId: string;
  readonly status: 'evaluated' | 'skipped_kill_switch' | 'skipped_idempotent' | 'failed';
  readonly runId: string | null;
  readonly evaluatedRules: number;
  readonly findingsCount: number;
  readonly errorCode: string | null;
}

export interface ScheduledEvaluationTickSummary {
  readonly tickedAt: string;
  readonly discoveryMode: 'server_authoritative' | 'explicit_override';
  readonly actorId: string;
  readonly totalWorkspaces: number;
  readonly evaluated: number;
  readonly skippedKillSwitch: number;
  readonly skippedIdempotent: number;
  readonly failed: number;
  readonly results: readonly ScheduledWorkspaceTickOutcome[];
}

function tickOutcome(
  workspaceId: string,
  status: ScheduledWorkspaceTickOutcome['status'],
  runId: string | null = null,
  evaluatedRules = 0,
  findingsCount = 0,
  errorCode: string | null = null,
): ScheduledWorkspaceTickOutcome {
  return Object.freeze({ workspaceId, status, runId, evaluatedRules, findingsCount, errorCode });
}

function hasValidIdentity(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= 256 && !CONTROL_CHAR_RE.test(value);
}

function assertObjectWithKeys(value: unknown, allowedKeys: ReadonlySet<string>): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new WorkflowAutomationError('INPUT_INVALID', 400);
  }
  const obj = value as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (!allowedKeys.has(key)) {
      throw new WorkflowAutomationError('INPUT_INVALID', 400);
    }
  }
  return obj;
}

/**
 * Bounded Internal Workflow Automation Application Service (NCB-WF-01).
 *
 * Guardrails:
 * - Admin & Manager roles only; Sales, Viewer, Demo, and unauthenticated requests are denied (I-09, ADR-006).
 * - Workspace comes strictly from server-verified `AuthContext` (never request payload).
 * - Strictly 5 bounded internal rules; zero arbitrary DSL/scripts (NCB-REJ-03).
 * - Advisory findings only: never auto-mutates commercial entities or dispatches external messages (I-03).
 * - Kill switch immediately halts evaluation (0 rules evaluated, 0 findings).
 */
export class WorkflowAutomationService {
  private readonly inFlightTickWindows = new Set<string>();

  constructor(
    private readonly store: WorkflowAutomationStore,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  private authorize(ctx: AuthContext | null | undefined): AuthContext {
    if (!ctx) throw new WorkflowAutomationError('UNAUTHORIZED', 401);
    if (!hasValidIdentity(ctx.workspaceId) || !hasValidIdentity(ctx.userId)) {
      throw new WorkflowAutomationError('UNAUTHORIZED', 401);
    }
    if (ctx.isDemo || !OPERATOR_ROLES.has(ctx.role)) {
      throw new WorkflowAutomationError('FORBIDDEN', 403);
    }
    return ctx;
  }

  private parseUpdateBody(body: unknown): {
    readonly killSwitchActive?: boolean;
    readonly rules?: readonly WorkflowRulePatch[];
  } {
    const obj = assertObjectWithKeys(body, ALLOWED_UPDATE_KEYS);
    if (obj.killSwitchActive === undefined && obj.rules === undefined) {
      throw new WorkflowAutomationError('INPUT_INVALID', 400);
    }
    if (obj.killSwitchActive !== undefined && typeof obj.killSwitchActive !== 'boolean') {
      throw new WorkflowAutomationError('INPUT_INVALID', 400);
    }

    let parsedRules: WorkflowRulePatch[] | undefined;
    if (obj.rules !== undefined) {
      if (!Array.isArray(obj.rules) || obj.rules.length > 5) {
        throw new WorkflowAutomationError('INPUT_INVALID', 400);
      }
      const seen = new Set<WorkflowRuleKey>();
      parsedRules = [];
      for (const rawItem of obj.rules) {
        const item = assertObjectWithKeys(rawItem, ALLOWED_RULE_PATCH_KEYS);
        if (!isWorkflowRuleKey(item.ruleKey)) {
          throw new WorkflowAutomationError('INPUT_INVALID', 400);
        }
        if (seen.has(item.ruleKey)) {
          throw new WorkflowAutomationError('INPUT_INVALID', 400);
        }
        if (typeof item.enabled !== 'boolean') {
          throw new WorkflowAutomationError('INPUT_INVALID', 400);
        }
        if (
          typeof item.thresholdMinutes !== 'number' ||
          !Number.isInteger(item.thresholdMinutes) ||
          item.thresholdMinutes < MIN_THRESHOLD_MINUTES ||
          item.thresholdMinutes > MAX_THRESHOLD_MINUTES
        ) {
          throw new WorkflowAutomationError('INPUT_INVALID', 400);
        }
        if (!isWorkflowSeverity(item.severity)) {
          throw new WorkflowAutomationError('INPUT_INVALID', 400);
        }
        seen.add(item.ruleKey);
        parsedRules.push({
          ruleKey: item.ruleKey,
          enabled: item.enabled,
          thresholdMinutes: item.thresholdMinutes,
          severity: item.severity,
        });
      }
    }

    return {
      ...(obj.killSwitchActive !== undefined ? { killSwitchActive: obj.killSwitchActive } : {}),
      ...(parsedRules !== undefined ? { rules: parsedRules } : {}),
    };
  }

  private parseEvaluateBody(body: unknown): { readonly dryRun: boolean } {
    if (body === undefined || body === null) {
      return { dryRun: false };
    }
    const obj = assertObjectWithKeys(body, ALLOWED_EVALUATE_KEYS);
    if (obj.dryRun !== undefined && typeof obj.dryRun !== 'boolean') {
      throw new WorkflowAutomationError('INPUT_INVALID', 400);
    }
    return { dryRun: obj.dryRun ?? false };
  }

  async getRules(ctx: AuthContext | null): Promise<WorkflowWorkspaceRulesView> {
    const actor = this.authorize(ctx);
    return this.store.getWorkspaceRules(actor.workspaceId);
  }

  async updateRules(ctx: AuthContext | null, body: unknown): Promise<WorkflowWorkspaceRulesView> {
    const actor = this.authorize(ctx);
    const parsed = this.parseUpdateBody(body);
    return this.store.saveWorkspaceRules({
      workspaceId: actor.workspaceId,
      actorId: actor.userId,
      ...parsed,
      updatedAtIso: this.clock().toISOString(),
    });
  }

  async evaluate(ctx: AuthContext | null, body: unknown): Promise<WorkflowEvaluationRunRecord> {
    const actor = this.authorize(ctx);
    const { dryRun } = this.parseEvaluateBody(body);
    return this.executeEvaluation(actor.workspaceId, actor.userId, dryRun, false);
  }

  private createInternalServiceContext(
    workspaceId: string,
    workerActorId?: string,
  ): WorkflowAutomationServiceContext {
    const trimmed = typeof workerActorId === 'string' ? workerActorId.trim() : '';
    const userId =
      hasValidIdentity(trimmed) && trimmed.startsWith('system:')
        ? trimmed
        : WORKFLOW_AUTOMATION_SERVICE_USER_ID;
    return Object.freeze({
      kind: 'internal_service' as const,
      workspaceId,
      userId,
      capabilities: Object.freeze(['workflow_automation:evaluate'] as const),
    });
  }

  private async executeEvaluation(
    workspaceId: string,
    triggeredBy: string,
    dryRun: boolean,
    recheckKillSwitchBeforePersist: boolean,
  ): Promise<WorkflowEvaluationRunRecord> {
    const startedAtIso = this.clock().toISOString();
    const config = await this.store.getWorkspaceRules(workspaceId);

    if (config.killSwitchActive) {
      return this.finalizeKillSwitchRun(workspaceId, triggeredBy, dryRun, startedAtIso);
    }

    const enabledRules = config.rules.filter((rule) => rule.enabled);
    const findings = deduplicateFindings(
      await this.store.collectFindings(workspaceId, enabledRules, startedAtIso),
    );

    // Mid-tick kill-switch protection: re-verify before persisting findings (W8-F2)
    if (recheckKillSwitchBeforePersist) {
      const latestConfig = await this.store.getWorkspaceRules(workspaceId);
      if (latestConfig.killSwitchActive) {
        return this.finalizeKillSwitchRun(workspaceId, triggeredBy, dryRun, startedAtIso);
      }
    }

    const completedAtIso = this.clock().toISOString();

    if (dryRun) {
      const previewRunId = randomUUID();
      return Object.freeze({
        runId: previewRunId,
        workspaceId,
        triggeredBy,
        dryRun: true,
        killSwitchActive: false,
        evaluatedRules: enabledRules.length,
        findingsCount: findings.length,
        startedAt: startedAtIso,
        completedAt: completedAtIso,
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
    }

    return this.store.recordRun({
      workspaceId,
      triggeredBy,
      dryRun: false,
      killSwitchActive: false,
      evaluatedRules: enabledRules.length,
      startedAtIso,
      completedAtIso,
      findings,
    });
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

  /**
   * Opt-in internal periodic worker tick (GR06-F07, W8-F2).
   *
   * - Supports server-authoritative workspace discovery (`store.listWorkspacesWithActiveRules()`)
   *   when `workspaceIds` is omitted or empty, instead of relying only on ENV configuration.
   * - Runs under a capability-scoped internal service context (`system:workflow-automation`).
   * - Enforces per-window idempotency, pre-tick + mid-tick kill-switch protection, and
   *   append-only run history recording with strict I-03 advisory-only boundaries.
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
    const windowBucket = Math.floor(tickNow.getTime() / windowMs);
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
            Math.floor(Date.parse(run.startedAt) / windowMs) === windowBucket,
        );

        if (config.killSwitchActive) {
          const existingKillRun =
            sameWindowScheduledRun?.killSwitchActive ? sameWindowScheduledRun : null;
          const run =
            existingKillRun ??
            (await this.finalizeKillSwitchRun(
              serviceCtx.workspaceId,
              serviceCtx.userId,
              false,
              this.clock().toISOString(),
            ));
          skippedKillSwitch += 1;
          results.push(tickOutcome(workspaceId, 'skipped_kill_switch', run.runId));
          continue;
        }

        if (sameWindowScheduledRun && !sameWindowScheduledRun.killSwitchActive) {
          skippedIdempotent += 1;
          results.push(tickOutcome(workspaceId, 'skipped_idempotent', sameWindowScheduledRun.runId));
          continue;
        }

        const run = await this.executeEvaluation(
          serviceCtx.workspaceId,
          serviceCtx.userId,
          false,
          true,
        );
        if (run.killSwitchActive) {
          skippedKillSwitch += 1;
          results.push(tickOutcome(workspaceId, 'skipped_kill_switch', run.runId));
        } else {
          evaluated += 1;
          results.push(
            tickOutcome(workspaceId, 'evaluated', run.runId, run.evaluatedRules, run.findingsCount),
          );
        }
      } catch (error) {
        failed += 1;
        const errorCode = error instanceof WorkflowAutomationError ? error.code : 'AUTOMATION_UNAVAILABLE';
        results.push(tickOutcome(workspaceId, 'failed', null, 0, 0, errorCode));
      } finally {
        this.inFlightTickWindows.delete(inFlightKey);
      }
    }

    return Object.freeze({
      tickedAt,
      discoveryMode,
      actorId: sampleCtx.userId,
      totalWorkspaces: uniqueWorkspaces.length,
      evaluated,
      skippedKillSwitch,
      skippedIdempotent,
      failed,
      results: Object.freeze(results),
    });
  }
}
