import type {
  WorkflowEvaluationRunRecord,
  WorkflowRuleConfig,
} from '../../domain/automation/workflow-automation';
import {
  GOVERNED_ACTION_CAPABILITIES,
  GOVERNED_WORKFLOW_ACTION_TYPE,
  WORKFLOW_AUTOMATION_SERVICE_IDENTITY,
  WORKFLOW_WORKER_TOPOLOGY,
  buildActionIdempotencyKey,
  buildBusinessOccurrenceKey,
  buildInternalWorkItemTitle,
  buildRuleVersion,
  isActionableOverdueFinding,
  resolveFindingLeadScopeId,
  resolveRuleId,
  type WorkflowGovernedActionRecord,
} from '../../domain/automation/workflow-governed-action';
import {
  WorkflowAutomationError,
  type WorkflowAutomationStore,
  type WorkflowWorkItemExecutor,
  type WorkflowWorkItemStatusSnapshot,
} from '../../ports/workflow-automation';

export interface WorkflowActionOrchestratorDeps {
  readonly store: WorkflowAutomationStore;
  readonly clock: () => Date;
  readonly workItemExecutor?: WorkflowWorkItemExecutor;
}

export function formatWorkItemCompletionEvidence(snapshot: WorkflowWorkItemStatusSnapshot): string {
  const parts = [
    `PilotWorkItem ${snapshot.workItemId} completed by ${snapshot.actor}`,
    `evidence=${snapshot.completionEvidence}`,
  ];
  if (snapshot.declaration) {
    parts.push(`declaration="${snapshot.declaration}"`);
  }
  if (snapshot.evidenceRef) {
    parts.push(`evidenceRef=${snapshot.evidenceRef}`);
  }
  return parts.join('; ');
}

export async function materializeOverdueFollowUpActions(
  deps: WorkflowActionOrchestratorDeps,
  workspaceId: string,
  run: WorkflowEvaluationRunRecord,
  enabledRules: readonly WorkflowRuleConfig[],
  windowBucket: string,
): Promise<{
  readonly actionsCreated: number;
  readonly actionsReplayed: number;
  readonly actions: readonly WorkflowGovernedActionRecord[];
}> {
  const ruleByKey = new Map(enabledRules.map((rule) => [rule.ruleKey, rule]));
  const actions: WorkflowGovernedActionRecord[] = [];
  let actionsCreated = 0;
  let actionsReplayed = 0;

  for (const finding of run.findings) {
    if (!isActionableOverdueFinding(finding)) continue;

    // Re-verify kill switch immediately before creating any WorkItem or governed action (§14)
    const latestConfig = await deps.store.getWorkspaceRules(workspaceId);
    if (latestConfig.killSwitchActive) break;

    const rule = ruleByKey.get(finding.ruleKey);
    if (!rule) continue;

    const ruleId = resolveRuleId(rule);
    const ruleVersion = buildRuleVersion(rule);
    const leadId = resolveFindingLeadScopeId(finding);
    const occurrenceKey = buildBusinessOccurrenceKey(
      workspaceId,
      finding.ruleKey,
      finding.targetEntityType,
      finding.targetEntityId,
    );

    // Unbounded typed occurrence lookup (CP-03 §4 — zero 50-row cap)
    let existingOpen = await deps.store.findOpenGovernedActionByOccurrenceKey(
      workspaceId,
      occurrenceKey,
    );
    if (existingOpen) {
      const reconciled = await tryReconcileTerminalOpenAction(deps, workspaceId, existingOpen);
      if (!reconciled) {
        actionsReplayed += 1;
        actions.push(existingOpen);
        continue;
      }
      existingOpen = null;
    }

    const idempotencyKey = buildActionIdempotencyKey(workspaceId, ruleId, occurrenceKey, windowBucket);
    const title = buildInternalWorkItemTitle(finding.ruleKey, leadId);
    const createdAtIso = deps.clock().toISOString();

    const execution = deps.workItemExecutor
      ? await deps.workItemExecutor.createOrGetWorkItem({
          workspaceId,
          leadId,
          occurrenceKey,
          idempotencyKey,
          ruleId,
          ruleKey: finding.ruleKey,
          ruleVersion,
          findingId: finding.id,
          runId: run.runId,
          title,
          summary: finding.summary,
          recommendedAction: finding.recommendedAction,
          serviceIdentity: WORKFLOW_AUTOMATION_SERVICE_IDENTITY,
          createdAtIso,
        })
      : {
          workItemId: null,
          workItemCreationMode: 'audit_proposal_only' as const,
          created: false,
          assignedActor: null,
          workItemStatus: null,
        };

    const outcome = await deps.store.createInternalWorkItemAction({
      workspaceId,
      findingId: finding.id,
      runId: run.runId,
      actionType: GOVERNED_WORKFLOW_ACTION_TYPE,
      ruleId,
      ruleKey: finding.ruleKey,
      ruleVersion,
      leadId,
      targetEntityType: finding.targetEntityType,
      targetEntityId: finding.targetEntityId,
      windowBucket,
      occurrenceKey,
      idempotencyKey,
      serviceIdentity: WORKFLOW_AUTOMATION_SERVICE_IDENTITY,
      capabilities: GOVERNED_ACTION_CAPABILITIES,
      workerTopology: WORKFLOW_WORKER_TOPOLOGY,
      workItemId: execution.workItemId,
      workItemCreationMode: execution.workItemCreationMode,
      workItemAssignedActor: execution.assignedActor,
      workItemStatus: execution.workItemStatus,
      title,
      summary: finding.summary,
      recommendedAction: finding.recommendedAction,
      createdAtIso,
    });

    if (outcome.created) actionsCreated += 1;
    else actionsReplayed += 1;
    actions.push(outcome.action);
  }

  return { actionsCreated, actionsReplayed, actions: Object.freeze(actions) };
}

async function tryReconcileTerminalOpenAction(
  deps: WorkflowActionOrchestratorDeps,
  workspaceId: string,
  action: WorkflowGovernedActionRecord,
): Promise<boolean> {
  if (!deps.workItemExecutor || !action.workItemId || action.workItemCreationMode !== 'authoritative_pilot_work_item') {
    return false;
  }
  const snapshot = await deps.workItemExecutor.getWorkItemStatus(
    workspaceId,
    action.leadId,
    action.workItemId,
  );
  if (!snapshot) return false;
  if (snapshot.status === 'completed') {
    try {
      await deps.store.resolveGovernedAction({
        workspaceId,
        findingId: action.findingId,
        actorId: snapshot.actor,
        resolutionEvidence: formatWorkItemCompletionEvidence(snapshot),
        resolvedAtIso: deps.clock().toISOString(),
        workItemStatus: snapshot.status,
      });
    } catch (error) {
      if (!(error instanceof WorkflowAutomationError && error.code === 'ACTION_ALREADY_TERMINAL')) {
        throw error;
      }
    }
    return true;
  }
  if (snapshot.status === 'cancelled') {
    try {
      await deps.store.cancelGovernedAction({
        workspaceId,
        findingId: action.findingId,
        actorId: snapshot.actor,
        reason: `PilotWorkItem ${snapshot.workItemId} cancelled by ${snapshot.actor}`,
        cancelledAtIso: deps.clock().toISOString(),
      });
    } catch (error) {
      if (!(error instanceof WorkflowAutomationError && error.code === 'ACTION_ALREADY_TERMINAL')) {
        throw error;
      }
    }
    return true;
  }
  return false;
}

/**
 * Reconciles open governed actions whose authoritative `PilotWorkItem` has been completed
 * (or cancelled) through the Pilot command path, appending audit-backed automation evidence.
 */
export async function reconcileWorkspaceCompletedWorkItems(
  deps: WorkflowActionOrchestratorDeps,
  workspaceId: string,
): Promise<readonly WorkflowGovernedActionRecord[]> {
  if (!deps.workItemExecutor) {
    return Object.freeze([]);
  }

  const openActions = await deps.store.listGovernedActions(workspaceId, {
    status: 'open',
    limit: 10_000,
  });
  const synced: WorkflowGovernedActionRecord[] = [];

  for (const action of openActions) {
    if (!action.workItemId || action.workItemCreationMode !== 'authoritative_pilot_work_item') {
      continue;
    }
    const snapshot = await deps.workItemExecutor.getWorkItemStatus(
      workspaceId,
      action.leadId,
      action.workItemId,
    );
    if (!snapshot) continue;

    if (snapshot.status === 'completed') {
      try {
        const resolved = await deps.store.resolveGovernedAction({
          workspaceId,
          findingId: action.findingId,
          actorId: snapshot.actor,
          resolutionEvidence: formatWorkItemCompletionEvidence(snapshot),
          resolvedAtIso: deps.clock().toISOString(),
          workItemStatus: snapshot.status,
        });
        synced.push(resolved);
      } catch (error) {
        if (error instanceof WorkflowAutomationError && error.code === 'ACTION_ALREADY_TERMINAL') {
          continue;
        }
        throw error;
      }
    } else if (snapshot.status === 'cancelled') {
      try {
        const cancelled = await deps.store.cancelGovernedAction({
          workspaceId,
          findingId: action.findingId,
          actorId: snapshot.actor,
          reason: `PilotWorkItem ${snapshot.workItemId} cancelled by ${snapshot.actor}`,
          cancelledAtIso: deps.clock().toISOString(),
        });
        synced.push(cancelled);
      } catch (error) {
        if (error instanceof WorkflowAutomationError && error.code === 'ACTION_ALREADY_TERMINAL') {
          continue;
        }
        throw error;
      }
    }
  }

  return Object.freeze(synced);
}

/**
 * Projects live `PilotWorkItem` status onto governed action records during readback.
 */
export async function projectLiveWorkItemStatuses(
  deps: WorkflowActionOrchestratorDeps,
  workspaceId: string,
  actions: readonly WorkflowGovernedActionRecord[],
): Promise<readonly WorkflowGovernedActionRecord[]> {
  if (!deps.workItemExecutor || actions.length === 0) {
    return actions;
  }

  const enriched = await Promise.all(
    actions.map(async (action) => {
      if (!action.workItemId || action.workItemCreationMode !== 'authoritative_pilot_work_item') {
        return action;
      }
      const snapshot = await deps.workItemExecutor!.getWorkItemStatus(
        workspaceId,
        action.leadId,
        action.workItemId,
      );
      if (!snapshot || snapshot.status === action.workItemStatus) {
        return action;
      }
      return Object.freeze({
        ...action,
        workItemStatus: snapshot.status,
      });
    }),
  );

  return Object.freeze(enriched);
}
