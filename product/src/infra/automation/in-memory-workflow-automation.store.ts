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
import {
  WorkflowAutomationError,
  type CancelGovernedActionInput,
  type CreateGovernedActionInput,
  type CreateGovernedActionResult,
  type ListGovernedActionsOptions,
  type PersistAutomationRunInput,
  type ResolveGovernedActionInput,
  type SaveWorkspaceRulesInput,
  type WorkflowAutomationStore,
} from '../../ports/workflow-automation';
import type { WorkflowGovernedActionRecord } from '../../domain/automation/workflow-governed-action';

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
  readonly actionsByFindingId: Map<string, WorkflowGovernedActionRecord>;
  readonly actionFindingIdByIdempotencyKey: Map<string, string>;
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
        actionsByFindingId: new Map(),
        actionFindingIdByIdempotencyKey: new Map(),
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

  async createInternalWorkItemAction(
    input: CreateGovernedActionInput,
  ): Promise<CreateGovernedActionResult> {
    const state = this.ensureWorkspace(input.workspaceId);
    const existingFindingId = state.actionFindingIdByIdempotencyKey.get(input.idempotencyKey);
    if (existingFindingId) {
      const existing = state.actionsByFindingId.get(existingFindingId);
      if (existing) {
        return Object.freeze({ created: false, action: existing });
      }
    }

    const existingOpen = await this.findOpenGovernedActionByOccurrenceKey(
      input.workspaceId,
      input.occurrenceKey,
    );
    if (existingOpen) {
      return Object.freeze({ created: false, action: existingOpen });
    }

    const action: WorkflowGovernedActionRecord = Object.freeze({
      actionId: randomUUID(),
      findingId: input.findingId,
      runId: input.runId,
      workspaceId: input.workspaceId,
      actionType: input.actionType,
      status: 'open',
      ruleId: input.ruleId,
      ruleKey: input.ruleKey,
      ruleVersion: input.ruleVersion,
      leadId: input.leadId,
      targetEntityType: input.targetEntityType,
      targetEntityId: input.targetEntityId,
      windowBucket: input.windowBucket,
      occurrenceKey: input.occurrenceKey,
      idempotencyKey: input.idempotencyKey,
      serviceIdentity: input.serviceIdentity,
      capabilities: Object.freeze([...input.capabilities]),
      workerTopology: input.workerTopology,
      workItemId: input.workItemId,
      workItemCreationMode: input.workItemCreationMode,
      workItemAssignedActor: input.workItemAssignedActor ?? null,
      workItemStatus: input.workItemStatus ?? null,
      title: input.title,
      summary: input.summary,
      recommendedAction: input.recommendedAction,
      createdAt: input.createdAtIso,
      resolvedAt: null,
      resolvedBy: null,
      resolutionEvidence: null,
      cancelledAt: null,
      cancelledBy: null,
      cancellationReason: null,
    });

    state.actionsByFindingId.set(action.findingId, action);
    state.actionFindingIdByIdempotencyKey.set(action.idempotencyKey, action.findingId);
    this.audits.push({
      id: randomUUID(),
      workspaceId: input.workspaceId,
      actor: input.serviceIdentity,
      eventType: 'workflow_automation_action_created',
      newValue: action,
      timestamp: input.createdAtIso,
    });

    return Object.freeze({ created: true, action });
  }

  async findOpenGovernedActionByOccurrenceKey(
    workspaceId: string,
    occurrenceKey: string,
  ): Promise<WorkflowGovernedActionRecord | null> {
    const state = this.workspaces.get(workspaceId);
    if (!state) return null;
    for (const action of state.actionsByFindingId.values()) {
      if (action.status === 'open' && action.occurrenceKey === occurrenceKey) {
        return action;
      }
    }
    return null;
  }

  async findGovernedActionByFindingId(
    workspaceId: string,
    findingId: string,
  ): Promise<WorkflowGovernedActionRecord | null> {
    const state = this.workspaces.get(workspaceId);
    return state?.actionsByFindingId.get(findingId) ?? null;
  }

  async listGovernedActions(
    workspaceId: string,
    options: ListGovernedActionsOptions = {},
  ): Promise<readonly WorkflowGovernedActionRecord[]> {
    const state = this.workspaces.get(workspaceId);
    if (!state) return [];
    const limit = options.limit ?? 50;
    const filtered = [...state.actionsByFindingId.values()].filter(
      (item) => options.status === undefined || item.status === options.status,
    );
    return Object.freeze(
      filtered
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.actionId.localeCompare(a.actionId))
        .slice(0, limit),
    );
  }

  async resolveGovernedAction(
    input: ResolveGovernedActionInput,
  ): Promise<WorkflowGovernedActionRecord> {
    const state = this.workspaces.get(input.workspaceId);
    const existing = state?.actionsByFindingId.get(input.findingId);
    if (!existing) {
      throw new WorkflowAutomationError('ACTION_NOT_FOUND', 404, 'Governed automation action not found');
    }
    if (existing.status !== 'open') {
      throw new WorkflowAutomationError(
        'ACTION_ALREADY_TERMINAL',
        409,
        `Governed action is already ${existing.status}`,
      );
    }

    const resolved: WorkflowGovernedActionRecord = Object.freeze({
      ...existing,
      status: 'resolved',
      workItemStatus: input.workItemStatus ?? existing.workItemStatus,
      resolvedAt: input.resolvedAtIso,
      resolvedBy: input.actorId,
      resolutionEvidence: input.resolutionEvidence,
    });
    state!.actionsByFindingId.set(input.findingId, resolved);
    this.audits.push({
      id: randomUUID(),
      workspaceId: input.workspaceId,
      actor: input.actorId,
      eventType: 'workflow_automation_action_resolved',
      previousValue: {
        status: existing.status,
        actionId: existing.actionId,
        workItemId: existing.workItemId,
      },
      newValue: {
        actionId: resolved.actionId,
        findingId: resolved.findingId,
        workItemId: resolved.workItemId,
        workItemCreationMode: resolved.workItemCreationMode,
        workItemStatus: resolved.workItemStatus,
        status: resolved.status,
        resolutionEvidence: resolved.resolutionEvidence,
        resolvedBy: resolved.resolvedBy,
        resolvedAt: resolved.resolvedAt,
      },
      timestamp: input.resolvedAtIso,
    });
    return resolved;
  }

  async cancelGovernedAction(
    input: CancelGovernedActionInput,
  ): Promise<WorkflowGovernedActionRecord> {
    const state = this.workspaces.get(input.workspaceId);
    const existing = state?.actionsByFindingId.get(input.findingId);
    if (!existing) {
      throw new WorkflowAutomationError('ACTION_NOT_FOUND', 404, 'Governed automation action not found');
    }
    if (existing.status !== 'open') {
      throw new WorkflowAutomationError(
        'ACTION_ALREADY_TERMINAL',
        409,
        `Governed action is already ${existing.status}`,
      );
    }

    const cancelled: WorkflowGovernedActionRecord = Object.freeze({
      ...existing,
      status: 'cancelled',
      cancelledAt: input.cancelledAtIso,
      cancelledBy: input.actorId,
      cancellationReason: input.reason,
    });
    state!.actionsByFindingId.set(input.findingId, cancelled);
    this.audits.push({
      id: randomUUID(),
      workspaceId: input.workspaceId,
      actor: input.actorId,
      eventType: 'workflow_automation_action_cancelled',
      previousValue: { status: existing.status, actionId: existing.actionId },
      newValue: {
        actionId: cancelled.actionId,
        findingId: cancelled.findingId,
        status: cancelled.status,
        cancellationReason: cancelled.cancellationReason,
        cancelledBy: cancelled.cancelledBy,
        cancelledAt: cancelled.cancelledAt,
      },
      timestamp: input.cancelledAtIso,
    });
    return cancelled;
  }
}
