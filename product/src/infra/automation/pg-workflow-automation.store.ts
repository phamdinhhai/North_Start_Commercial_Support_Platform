import { randomUUID } from 'node:crypto';
import {
  buildDefaultWorkspaceRules,
  deduplicateFindings,
  getRuleDefinition,
  type WorkflowEvaluationRunRecord,
  type WorkflowFindingDraft,
  type WorkflowFindingRecord,
  type WorkflowRuleConfig,
  type WorkflowRuleKey,
  type WorkflowSeverity,
  type WorkflowTargetEntityType,
  type WorkflowWorkspaceRulesView,
} from '../../domain/automation/workflow-automation';
import type {
  CancelGovernedActionInput,
  CreateGovernedActionInput,
  CreateGovernedActionResult,
  ListGovernedActionsOptions,
  PersistAutomationRunInput,
  ResolveGovernedActionInput,
  SaveWorkspaceRulesInput,
  WorkflowAutomationStore,
} from '../../ports/workflow-automation';
import type { WorkflowGovernedActionRecord } from '../../domain/automation/workflow-governed-action';
import type { PostgresService, SqlExecutor } from '../postgres/postgres.service';
import {
  pgCancelGovernedAction,
  pgCreateInternalWorkItemAction,
  pgFindGovernedActionByFindingId,
  pgFindOpenGovernedActionByOccurrenceKey,
  pgListGovernedActions,
  pgResolveGovernedAction,
} from './pg-workflow-actions';
import { evaluateBoundedRule } from './pg-workflow-evaluators';

interface WorkspaceStateRow {
  readonly kill_switch_active: boolean;
  readonly updated_by: string;
  readonly updated_at: string;
}

interface RuleRow {
  readonly id: string;
  readonly rule_key: WorkflowRuleKey;
  readonly display_name: string;
  readonly enabled: boolean;
  readonly threshold_minutes: number;
  readonly severity: WorkflowSeverity;
  readonly updated_by: string;
  readonly updated_at: string;
}

interface RunRow {
  readonly id: string;
  readonly workspace_id: string;
  readonly triggered_by: string;
  readonly dry_run: boolean;
  readonly kill_switch_active: boolean;
  readonly evaluated_rules: number;
  readonly findings_count: number;
  readonly started_at: string;
  readonly completed_at: string;
}

interface FindingRow {
  readonly id: string;
  readonly run_id: string;
  readonly workspace_id: string;
  readonly rule_key: WorkflowRuleKey;
  readonly target_entity_type: WorkflowTargetEntityType;
  readonly target_entity_id: string;
  readonly dedup_key: string;
  readonly severity: WorkflowSeverity;
  readonly summary: string;
  readonly recommended_action: string;
  readonly created_at: string;
}

function formatIso(value: string | Date): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function summarizeRules(view: WorkflowWorkspaceRulesView) {
  return {
    killSwitchActive: view.killSwitchActive,
    rules: view.rules.map((r) => ({
      ruleKey: r.ruleKey,
      enabled: r.enabled,
      thresholdMinutes: r.thresholdMinutes,
      severity: r.severity,
    })),
  };
}

/**
 * PostgreSQL store for Bounded Internal Workflow Automation (NCB-WF-01, Migration 048).
 *
 * Guardrails:
 * - Parameterized SQL on every query; `workspace_id = $1` enforced on every relation (I-09).
 * - Evaluation queries are strictly read-only; zero commercial mutations (I-03).
 * - Runs and findings are strictly append-only (enforced by DB triggers + I-05).
 */
export class PgWorkflowAutomationStore implements WorkflowAutomationStore {
  constructor(private readonly db: PostgresService) {}

  private async readWorkspaceRules(
    executor: SqlExecutor,
    workspaceId: string,
  ): Promise<WorkflowWorkspaceRulesView> {
    const [stateRes, rulesRes] = await Promise.all([
      executor.query<WorkspaceStateRow>(
        `SELECT kill_switch_active, updated_by, updated_at
           FROM workflow_automation_workspace_state
          WHERE workspace_id = $1`,
        [workspaceId],
      ),
      executor.query<RuleRow>(
        `SELECT id, rule_key, display_name, enabled, threshold_minutes, severity, updated_by, updated_at
           FROM workflow_automation_rule
          WHERE workspace_id = $1`,
        [workspaceId],
      ),
    ]);

    const overrides = new Map<
      WorkflowRuleKey,
      {
        readonly id: string;
        readonly displayName: string;
        readonly enabled: boolean;
        readonly thresholdMinutes: number;
        readonly severity: WorkflowSeverity;
        readonly updatedBy: string;
        readonly updatedAt: string;
      }
    >();

    for (const row of rulesRes.rows) {
      overrides.set(row.rule_key, {
        id: row.id,
        displayName: row.display_name,
        enabled: row.enabled,
        thresholdMinutes: Number(row.threshold_minutes),
        severity: row.severity,
        updatedBy: row.updated_by,
        updatedAt: formatIso(row.updated_at),
      });
    }

    const ws = stateRes.rows[0];
    return Object.freeze({
      workspaceId,
      killSwitchActive: ws?.kill_switch_active ?? false,
      updatedBy: ws?.updated_by ?? null,
      updatedAt: ws ? formatIso(ws.updated_at) : null,
      rules: buildDefaultWorkspaceRules(workspaceId, overrides),
    });
  }

  async getWorkspaceRules(workspaceId: string): Promise<WorkflowWorkspaceRulesView> {
    return this.readWorkspaceRules(this.db, workspaceId);
  }

  async saveWorkspaceRules(input: SaveWorkspaceRulesInput): Promise<WorkflowWorkspaceRulesView> {
    return this.db.withTransaction(async (tx) => {
      const previous = await this.readWorkspaceRules(tx, input.workspaceId);
      const nextKillSwitch = input.killSwitchActive ?? previous.killSwitchActive;

      await tx.query(
        `INSERT INTO workflow_automation_workspace_state (workspace_id, kill_switch_active, updated_by, updated_at)
         VALUES ($1, $2, $3, $4::timestamptz)
         ON CONFLICT (workspace_id) DO UPDATE
           SET kill_switch_active = EXCLUDED.kill_switch_active,
               updated_by = EXCLUDED.updated_by,
               updated_at = EXCLUDED.updated_at`,
        [input.workspaceId, nextKillSwitch, input.actorId, input.updatedAtIso],
      );

      if (input.rules) {
        for (const patch of input.rules) {
          const def = getRuleDefinition(patch.ruleKey);
          await tx.query(
            `INSERT INTO workflow_automation_rule (
               id, workspace_id, rule_key, display_name, enabled, threshold_minutes, severity, updated_by, updated_at
             )
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::timestamptz)
             ON CONFLICT (workspace_id, rule_key) DO UPDATE
               SET display_name = EXCLUDED.display_name,
                   enabled = EXCLUDED.enabled,
                   threshold_minutes = EXCLUDED.threshold_minutes,
                   severity = EXCLUDED.severity,
                   updated_by = EXCLUDED.updated_by,
                   updated_at = EXCLUDED.updated_at`,
            [
              randomUUID(),
              input.workspaceId,
              patch.ruleKey,
              def.displayName,
              patch.enabled,
              patch.thresholdMinutes,
              patch.severity,
              input.actorId,
              input.updatedAtIso,
            ],
          );
        }
      }

      const updated = await this.readWorkspaceRules(tx, input.workspaceId);
      await tx.query(
        `INSERT INTO audit_record (
           id, entity_type, entity_id, workspace_id, actor, previous_value, new_value, timestamp, reason, event_type
         )
         VALUES ($1, 'workflow-automation', $2, $3, $4, $5::jsonb, $6::jsonb, $7::timestamptz, $8, 'workflow_automation_rules_updated')`,
        [
          randomUUID(),
          input.workspaceId,
          input.workspaceId,
          input.actorId,
          JSON.stringify(summarizeRules(previous)),
          JSON.stringify(summarizeRules(updated)),
          input.updatedAtIso,
          'Updated bounded workflow automation policy',
        ],
      );

      return updated;
    });
  }

  async listWorkspacesWithActiveRules(): Promise<readonly string[]> {
    const res = await this.db.query<{ readonly workspace_id: string }>(
      `SELECT candidate.workspace_id
         FROM (
           SELECT workspace_id FROM workflow_automation_workspace_state
           UNION
           SELECT workspace_id FROM workflow_automation_rule
         ) candidate
         LEFT JOIN workflow_automation_workspace_state ws
           ON ws.workspace_id = candidate.workspace_id
        WHERE COALESCE(ws.kill_switch_active, false) = false
          AND (
            EXISTS (
              SELECT 1 FROM workflow_automation_rule r
               WHERE r.workspace_id = candidate.workspace_id
                 AND r.enabled = true
            )
            OR (
              SELECT COUNT(*)::int FROM workflow_automation_rule r
               WHERE r.workspace_id = candidate.workspace_id
                 AND r.enabled = false
            ) < 5
          )
        ORDER BY candidate.workspace_id ASC`,
    );
    return Object.freeze(res.rows.map((row) => row.workspace_id));
  }

  async collectFindings(
    workspaceId: string,
    enabledRules: readonly WorkflowRuleConfig[],
    asOfIso: string,
  ): Promise<readonly WorkflowFindingDraft[]> {
    const collected: WorkflowFindingDraft[] = [];
    for (const rule of enabledRules) {
      if (!rule.enabled) continue;
      collected.push(...(await evaluateBoundedRule(this.db, workspaceId, rule, asOfIso)));
    }
    return deduplicateFindings(collected);
  }

  async recordRun(input: PersistAutomationRunInput): Promise<WorkflowEvaluationRunRecord> {
    const deduped = deduplicateFindings(input.findings);
    const runId = randomUUID();

    return this.db.withTransaction(async (tx) => {
      await tx.query(
        `INSERT INTO workflow_automation_run (
           id, workspace_id, triggered_by, dry_run, kill_switch_active,
           evaluated_rules, findings_count, started_at, completed_at
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8::timestamptz, $9::timestamptz)`,
        [
          runId,
          input.workspaceId,
          input.triggeredBy,
          input.dryRun,
          input.killSwitchActive,
          input.evaluatedRules,
          deduped.length,
          input.startedAtIso,
          input.completedAtIso,
        ],
      );

      const persistedFindings: WorkflowFindingRecord[] = [];
      for (const draft of deduped) {
        const findingId = randomUUID();
        await tx.query(
          `INSERT INTO workflow_automation_finding (
             id, run_id, workspace_id, rule_key, target_entity_type,
             target_entity_id, dedup_key, severity, summary, recommended_action, created_at
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::timestamptz)`,
          [
            findingId,
            runId,
            input.workspaceId,
            draft.ruleKey,
            draft.targetEntityType,
            draft.targetEntityId,
            draft.dedupKey,
            draft.severity,
            draft.summary,
            draft.recommendedAction,
            input.completedAtIso,
          ],
        );
        persistedFindings.push(
          Object.freeze({
            id: findingId,
            runId,
            workspaceId: input.workspaceId,
            ...draft,
            createdAt: input.completedAtIso,
          }),
        );
      }

      await tx.query(
        `INSERT INTO audit_record (
           id, entity_type, entity_id, workspace_id, actor, new_value, timestamp, reason, event_type
         )
         VALUES ($1, 'workflow-automation-run', $2, $3, $4, $5::jsonb, $6::timestamptz, $7, 'workflow_automation_evaluated')`,
        [
          randomUUID(),
          runId,
          input.workspaceId,
          input.triggeredBy,
          JSON.stringify({
            runId,
            dryRun: input.dryRun,
            killSwitchActive: input.killSwitchActive,
            evaluatedRules: input.evaluatedRules,
            findingsCount: persistedFindings.length,
          }),
          input.completedAtIso,
          'Executed bounded internal workflow automation evaluation',
        ],
      );

      return Object.freeze({
        runId,
        workspaceId: input.workspaceId,
        triggeredBy: input.triggeredBy,
        dryRun: input.dryRun,
        killSwitchActive: input.killSwitchActive,
        evaluatedRules: input.evaluatedRules,
        findingsCount: persistedFindings.length,
        startedAt: input.startedAtIso,
        completedAt: input.completedAtIso,
        findings: Object.freeze(persistedFindings),
      });
    });
  }

  async listRuns(workspaceId: string, limit: number): Promise<readonly WorkflowEvaluationRunRecord[]> {
    const runsRes = await this.db.query<RunRow>(
      `SELECT id, workspace_id, triggered_by, dry_run, kill_switch_active,
              evaluated_rules, findings_count, started_at, completed_at
         FROM workflow_automation_run
        WHERE workspace_id = $1
        ORDER BY started_at DESC, id DESC
        LIMIT $2`,
      [workspaceId, limit],
    );
    if (runsRes.rows.length === 0) return [];

    const runIds = runsRes.rows.map((r) => r.id);
    const findingsRes = await this.db.query<FindingRow>(
      `SELECT id, run_id, workspace_id, rule_key, target_entity_type,
              target_entity_id, dedup_key, severity, summary, recommended_action, created_at
         FROM workflow_automation_finding
        WHERE workspace_id = $1
          AND run_id = ANY($2::uuid[])
        ORDER BY created_at ASC, id ASC`,
      [workspaceId, runIds],
    );

    const findingsByRun = new Map<string, WorkflowFindingRecord[]>();
    for (const row of findingsRes.rows) {
      const list = findingsByRun.get(row.run_id) ?? [];
      list.push(
        Object.freeze({
          id: row.id,
          runId: row.run_id,
          workspaceId: row.workspace_id,
          ruleKey: row.rule_key,
          targetEntityType: row.target_entity_type,
          targetEntityId: row.target_entity_id,
          dedupKey: row.dedup_key,
          severity: row.severity,
          summary: row.summary,
          recommendedAction: row.recommended_action,
          createdAt: formatIso(row.created_at),
        }),
      );
      findingsByRun.set(row.run_id, list);
    }

    return Object.freeze(
      runsRes.rows.map((row) =>
        Object.freeze({
          runId: row.id,
          workspaceId: row.workspace_id,
          triggeredBy: row.triggered_by,
          dryRun: row.dry_run,
          killSwitchActive: row.kill_switch_active,
          evaluatedRules: Number(row.evaluated_rules),
          findingsCount: Number(row.findings_count),
          startedAt: formatIso(row.started_at),
          completedAt: formatIso(row.completed_at),
          findings: Object.freeze(findingsByRun.get(row.id) ?? []),
        }),
      ),
    );
  }

  createInternalWorkItemAction(
    input: CreateGovernedActionInput,
  ): Promise<CreateGovernedActionResult> {
    return pgCreateInternalWorkItemAction(this.db, input);
  }

  findOpenGovernedActionByOccurrenceKey(
    workspaceId: string,
    occurrenceKey: string,
  ): Promise<WorkflowGovernedActionRecord | null> {
    return pgFindOpenGovernedActionByOccurrenceKey(this.db, workspaceId, occurrenceKey);
  }

  findGovernedActionByFindingId(
    workspaceId: string,
    findingId: string,
  ): Promise<WorkflowGovernedActionRecord | null> {
    return pgFindGovernedActionByFindingId(this.db, workspaceId, findingId);
  }

  listGovernedActions(
    workspaceId: string,
    options?: ListGovernedActionsOptions,
  ): Promise<readonly WorkflowGovernedActionRecord[]> {
    return pgListGovernedActions(this.db, workspaceId, options);
  }

  resolveGovernedAction(input: ResolveGovernedActionInput): Promise<WorkflowGovernedActionRecord> {
    return pgResolveGovernedAction(this.db, input);
  }

  cancelGovernedAction(input: CancelGovernedActionInput): Promise<WorkflowGovernedActionRecord> {
    return pgCancelGovernedAction(this.db, input);
  }
}
