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
const WORKER_TRIGGERED_BY = 'system:workflow-automation-worker';
const CONTROL_CHAR_RE = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/;
const ALLOWED_UPDATE_KEYS = new Set(['killSwitchActive', 'rules']);
const ALLOWED_RULE_PATCH_KEYS = new Set(['ruleKey', 'enabled', 'thresholdMinutes', 'severity']);
const ALLOWED_EVALUATE_KEYS = new Set(['dryRun']);

export interface ScheduledWorkspaceTickOutcome {
  readonly workspaceId: string;
  readonly status: 'evaluated' | 'skipped_kill_switch' | 'failed';
  readonly runId: string | null;
  readonly evaluatedRules: number;
  readonly findingsCount: number;
  readonly errorCode: string | null;
}

export interface ScheduledEvaluationTickSummary {
  readonly tickedAt: string;
  readonly totalWorkspaces: number;
  readonly evaluated: number;
  readonly skippedKillSwitch: number;
  readonly failed: number;
  readonly results: readonly ScheduledWorkspaceTickOutcome[];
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
    const startedAtIso = this.clock().toISOString();
    const config = await this.store.getWorkspaceRules(actor.workspaceId);

    if (config.killSwitchActive) {
      const completedAtIso = this.clock().toISOString();
      if (dryRun) {
        return Object.freeze({
          runId: randomUUID(),
          workspaceId: actor.workspaceId,
          triggeredBy: actor.userId,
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
        workspaceId: actor.workspaceId,
        triggeredBy: actor.userId,
        dryRun: false,
        killSwitchActive: true,
        evaluatedRules: 0,
        startedAtIso,
        completedAtIso,
        findings: [],
      });
    }

    const enabledRules = config.rules.filter((rule) => rule.enabled);
    const findings = deduplicateFindings(
      await this.store.collectFindings(actor.workspaceId, enabledRules, startedAtIso),
    );
    const completedAtIso = this.clock().toISOString();

    if (dryRun) {
      const previewRunId = randomUUID();
      return Object.freeze({
        runId: previewRunId,
        workspaceId: actor.workspaceId,
        triggeredBy: actor.userId,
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
              workspaceId: actor.workspaceId,
              ...draft,
              createdAt: completedAtIso,
            }),
          ),
        ),
      });
    }

    return this.store.recordRun({
      workspaceId: actor.workspaceId,
      triggeredBy: actor.userId,
      dryRun: false,
      killSwitchActive: false,
      evaluatedRules: enabledRules.length,
      startedAtIso,
      completedAtIso,
      findings,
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
   * Opt-in internal periodic worker tick (GR06-F07).
   *
   * Evaluates each unique valid workspace ID independently with `dryRun: false` under a
   * dedicated internal worker actor (`system:workflow-automation-worker`).
   * - Respects `killSwitchActive`: skips finding collection without error.
   * - Per-workspace error isolation: a failure in one workspace never aborts the tick.
   * - Strictly I-03 advisory-only: delegates to `evaluate()` which only persists bounded findings.
   */
  async runScheduledEvaluationTick(
    workspaceIds: readonly string[],
    workerActorId = WORKER_TRIGGERED_BY,
  ): Promise<ScheduledEvaluationTickSummary> {
    const tickedAt = this.clock().toISOString();
    const actorId = hasValidIdentity(workerActorId) ? workerActorId.trim() : WORKER_TRIGGERED_BY;
    const uniqueWorkspaces = Array.from(
      new Set(workspaceIds.map((id) => id.trim()).filter((id) => hasValidIdentity(id))),
    );

    const results: ScheduledWorkspaceTickOutcome[] = [];
    let evaluated = 0;
    let skippedKillSwitch = 0;
    let failed = 0;

    for (const workspaceId of uniqueWorkspaces) {
      try {
        const internalCtx: AuthContext = {
          workspaceId,
          userId: actorId,
          role: 'admin',
          isDemo: false,
        };
        const run = await this.evaluate(internalCtx, { dryRun: false });
        if (run.killSwitchActive) {
          skippedKillSwitch += 1;
          results.push(
            Object.freeze({
              workspaceId,
              status: 'skipped_kill_switch',
              runId: run.runId,
              evaluatedRules: 0,
              findingsCount: 0,
              errorCode: null,
            }),
          );
        } else {
          evaluated += 1;
          results.push(
            Object.freeze({
              workspaceId,
              status: 'evaluated',
              runId: run.runId,
              evaluatedRules: run.evaluatedRules,
              findingsCount: run.findingsCount,
              errorCode: null,
            }),
          );
        }
      } catch (error) {
        failed += 1;
        const errorCode = error instanceof WorkflowAutomationError ? error.code : 'AUTOMATION_UNAVAILABLE';
        results.push(
          Object.freeze({
            workspaceId,
            status: 'failed',
            runId: null,
            evaluatedRules: 0,
            findingsCount: 0,
            errorCode,
          }),
        );
      }
    }

    return Object.freeze({
      tickedAt,
      totalWorkspaces: uniqueWorkspaces.length,
      evaluated,
      skippedKillSwitch,
      failed,
      results: Object.freeze(results),
    });
  }
}
