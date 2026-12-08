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
  type WorkflowWorkspaceRulesView,
} from '../../domain/automation/workflow-automation';
import type {
  PersistAutomationRunInput,
  SaveWorkspaceRulesInput,
  WorkflowAutomationStore,
} from '../../ports/workflow-automation';

export interface InMemoryAutomationAuditEntry {
  readonly id: string;
  readonly workspaceId: string;
  readonly actor: string;
  readonly eventType: string;
  readonly previousValue?: unknown;
  readonly newValue: unknown;
  readonly timestamp: string;
}

interface StoredRuleOverride {
  readonly id: string;
  readonly displayName: string;
  readonly enabled: boolean;
  readonly thresholdMinutes: number;
  readonly severity: WorkflowSeverity;
  readonly updatedBy: string;
  readonly updatedAt: string;
}

interface WorkspaceAutomationMemory {
  killSwitchActive: boolean;
  updatedBy: string | null;
  updatedAt: string | null;
  readonly rules: Map<WorkflowRuleKey, StoredRuleOverride>;
  readonly runs: WorkflowEvaluationRunRecord[];
}

export type InMemoryCandidateEvaluator = (
  workspaceId: string,
  enabledRules: readonly WorkflowRuleConfig[],
  asOfIso: string,
) => Promise<readonly WorkflowFindingDraft[]> | readonly WorkflowFindingDraft[];

/**
 * In-memory workflow automation store for local/test DB-less mode.
 * Never selected in pilot/production modes (fail-closed in WorkflowAutomationModule).
 */
export class InMemoryWorkflowAutomationStore implements WorkflowAutomationStore {
  private readonly workspaces = new Map<string, WorkspaceAutomationMemory>();
  private readonly audits: InMemoryAutomationAuditEntry[] = [];

  constructor(
    private readonly evaluator: InMemoryCandidateEvaluator = () => [],
    private readonly clock: () => Date = () => new Date(),
  ) {}

  private ensureWorkspace(workspaceId: string): WorkspaceAutomationMemory {
    let state = this.workspaces.get(workspaceId);
    if (!state) {
      state = {
        killSwitchActive: false,
        updatedBy: null,
        updatedAt: null,
        rules: new Map(),
        runs: [],
      };
      this.workspaces.set(workspaceId, state);
    }
    return state;
  }

  listAudits(workspaceId: string): readonly InMemoryAutomationAuditEntry[] {
    return this.audits.filter((entry) => entry.workspaceId === workspaceId);
  }

  async getWorkspaceRules(workspaceId: string): Promise<WorkflowWorkspaceRulesView> {
    const state = this.workspaces.get(workspaceId);
    return Object.freeze({
      workspaceId,
      killSwitchActive: state?.killSwitchActive ?? false,
      updatedBy: state?.updatedBy ?? null,
      updatedAt: state?.updatedAt ?? null,
      rules: buildDefaultWorkspaceRules(workspaceId, state?.rules),
    });
  }

  async saveWorkspaceRules(input: SaveWorkspaceRulesInput): Promise<WorkflowWorkspaceRulesView> {
    const previous = await this.getWorkspaceRules(input.workspaceId);
    const state = this.ensureWorkspace(input.workspaceId);

    if (input.killSwitchActive !== undefined) {
      state.killSwitchActive = input.killSwitchActive;
    }
    state.updatedBy = input.actorId;
    state.updatedAt = input.updatedAtIso;

    if (input.rules) {
      for (const patch of input.rules) {
        const existing = state.rules.get(patch.ruleKey);
        const def = getRuleDefinition(patch.ruleKey);
        state.rules.set(patch.ruleKey, {
          id: existing?.id ?? randomUUID(),
          displayName: def.displayName,
          enabled: patch.enabled,
          thresholdMinutes: patch.thresholdMinutes,
          severity: patch.severity,
          updatedBy: input.actorId,
          updatedAt: input.updatedAtIso,
        });
      }
    }

    const updated = await this.getWorkspaceRules(input.workspaceId);
    this.audits.push({
      id: randomUUID(),
      workspaceId: input.workspaceId,
      actor: input.actorId,
      eventType: 'workflow_automation_rules_updated',
      previousValue: {
        killSwitchActive: previous.killSwitchActive,
        rules: previous.rules.map((r) => ({
          ruleKey: r.ruleKey,
          enabled: r.enabled,
          thresholdMinutes: r.thresholdMinutes,
          severity: r.severity,
        })),
      },
      newValue: {
        killSwitchActive: updated.killSwitchActive,
        rules: updated.rules.map((r) => ({
          ruleKey: r.ruleKey,
          enabled: r.enabled,
          thresholdMinutes: r.thresholdMinutes,
          severity: r.severity,
        })),
      },
      timestamp: this.clock().toISOString(),
    });

    return updated;
  }

  async listWorkspacesWithActiveRules(): Promise<readonly string[]> {
    const active: string[] = [];
    for (const [workspaceId, state] of this.workspaces.entries()) {
      if (state.killSwitchActive) continue;
      const effectiveRules = buildDefaultWorkspaceRules(workspaceId, state.rules);
      if (effectiveRules.some((rule) => rule.enabled)) {
        active.push(workspaceId);
      }
    }
    return Object.freeze(active.sort((a, b) => a.localeCompare(b)));
  }

  async collectFindings(
    workspaceId: string,
    enabledRules: readonly WorkflowRuleConfig[],
    asOfIso: string,
  ): Promise<readonly WorkflowFindingDraft[]> {
    if (enabledRules.length === 0) return [];
    const raw = await this.evaluator(workspaceId, enabledRules, asOfIso);
    return deduplicateFindings(raw);
  }

  async recordRun(input: PersistAutomationRunInput): Promise<WorkflowEvaluationRunRecord> {
    const state = this.ensureWorkspace(input.workspaceId);
    const runId = randomUUID();
    const deduped = deduplicateFindings(input.findings);
    const findings: readonly WorkflowFindingRecord[] = Object.freeze(
      deduped.map((draft) =>
        Object.freeze({
          id: randomUUID(),
          runId,
          workspaceId: input.workspaceId,
          ...draft,
          createdAt: input.completedAtIso,
        }),
      ),
    );
    const record: WorkflowEvaluationRunRecord = Object.freeze({
      runId,
      workspaceId: input.workspaceId,
      triggeredBy: input.triggeredBy,
      dryRun: input.dryRun,
      killSwitchActive: input.killSwitchActive,
      evaluatedRules: input.evaluatedRules,
      findingsCount: findings.length,
      startedAt: input.startedAtIso,
      completedAt: input.completedAtIso,
      findings,
    });
    state.runs.push(record);

    this.audits.push({
      id: randomUUID(),
      workspaceId: input.workspaceId,
      actor: input.triggeredBy,
      eventType: 'workflow_automation_evaluated',
      newValue: {
        runId,
        dryRun: input.dryRun,
        killSwitchActive: input.killSwitchActive,
        evaluatedRules: input.evaluatedRules,
        findingsCount: findings.length,
      },
      timestamp: input.completedAtIso,
    });
    return record;
  }

  async listRuns(workspaceId: string, limit: number): Promise<readonly WorkflowEvaluationRunRecord[]> {
    const state = this.workspaces.get(workspaceId);
    if (!state) return [];
    return [...state.runs]
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt) || b.runId.localeCompare(a.runId))
      .slice(0, limit);
  }
}
