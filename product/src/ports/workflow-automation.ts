/**
 * Bounded Internal Workflow Automation Ports (NCB-WF-01).
 *
 * Architecture rule: ports may import ONLY `domain/*` and sibling `ports/*` (no @nestjs, no pg).
 */

import type {
  WorkflowEvaluationRunRecord,
  WorkflowFindingDraft,
  WorkflowRuleConfig,
  WorkflowRuleKey,
  WorkflowRulePatch,
  WorkflowTargetEntityType,
  WorkflowWorkspaceRulesView,
} from '../domain/automation/workflow-automation';
import type {
  WORKFLOW_AUTOMATION_SERVICE_IDENTITY,
  WORKFLOW_WORKER_TOPOLOGY,
  WorkflowAutomationCapability,
  WorkflowGovernedActionRecord,
  WorkflowGovernedActionStatus,
  WorkflowGovernedActionType,
  WorkflowWorkItemCreationMode,
} from '../domain/automation/workflow-governed-action';

export type WorkflowAutomationErrorCode =
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'INPUT_INVALID'
  | 'ACTION_NOT_FOUND'
  | 'ACTION_ALREADY_TERMINAL'
  | 'KILL_SWITCH_ACTIVE'
  | 'DURABLE_STORAGE_REQUIRED'
  | 'AUTOMATION_UNAVAILABLE';

export class WorkflowAutomationError extends Error {
  constructor(
    readonly code: WorkflowAutomationErrorCode,
    readonly status: number,
    message?: string,
  ) {
    super(message ?? code);
    this.name = 'WorkflowAutomationError';
  }
}

export interface SaveWorkspaceRulesInput {
  readonly workspaceId: string;
  readonly actorId: string;
  readonly killSwitchActive?: boolean;
  readonly rules?: readonly WorkflowRulePatch[];
  readonly updatedAtIso: string;
}

export interface PersistAutomationRunInput {
  readonly workspaceId: string;
  readonly triggeredBy: string;
  readonly dryRun: boolean;
  readonly killSwitchActive: boolean;
  readonly evaluatedRules: number;
  readonly startedAtIso: string;
  readonly completedAtIso: string;
  readonly findings: readonly WorkflowFindingDraft[];
}

export interface CreateGovernedActionInput {
  readonly workspaceId: string;
  readonly findingId: string;
  readonly runId: string;
  readonly actionType: WorkflowGovernedActionType;
  readonly ruleId: string;
  readonly ruleKey: WorkflowRuleKey;
  readonly ruleVersion: string;
  readonly leadId: string;
  readonly targetEntityType: WorkflowTargetEntityType;
  readonly targetEntityId: string;
  readonly windowBucket: string;
  readonly occurrenceKey: string;
  readonly idempotencyKey: string;
  readonly serviceIdentity: typeof WORKFLOW_AUTOMATION_SERVICE_IDENTITY;
  readonly capabilities: readonly WorkflowAutomationCapability[];
  readonly workerTopology: typeof WORKFLOW_WORKER_TOPOLOGY;
  readonly workItemId: string | null;
  readonly workItemCreationMode: WorkflowWorkItemCreationMode;
  readonly workItemAssignedActor?: string | null;
  readonly workItemStatus?: string | null;
  readonly title: string;
  readonly summary: string;
  readonly recommendedAction: string;
  readonly createdAtIso: string;
}

export interface CreateGovernedActionResult {
  readonly created: boolean;
  readonly action: WorkflowGovernedActionRecord;
}

export interface ListGovernedActionsOptions {
  readonly status?: WorkflowGovernedActionStatus;
  readonly limit?: number;
}

export interface ResolveGovernedActionInput {
  readonly workspaceId: string;
  readonly findingId: string;
  readonly actorId: string;
  readonly resolutionEvidence: string;
  readonly resolvedAtIso: string;
  readonly workItemStatus?: string | null;
}

export interface WorkflowWorkItemExecutionInput {
  readonly workspaceId: string;
  readonly leadId: string;
  readonly occurrenceKey: string;
  readonly idempotencyKey: string;
  readonly ruleId: string;
  readonly ruleKey: WorkflowRuleKey;
  readonly ruleVersion: string;
  readonly findingId: string;
  readonly runId: string;
  readonly title: string;
  readonly summary: string;
  readonly recommendedAction: string;
  readonly serviceIdentity: typeof WORKFLOW_AUTOMATION_SERVICE_IDENTITY;
  readonly createdAtIso: string;
}

export interface WorkflowWorkItemExecutionResult {
  readonly workItemId: string | null;
  readonly workItemCreationMode: WorkflowWorkItemCreationMode;
  readonly created: boolean;
  readonly assignedActor: string | null;
  readonly workItemStatus: string | null;
}

export interface WorkflowWorkItemStatusSnapshot {
  readonly workItemId: string;
  readonly leadId: string;
  readonly status: string;
  readonly actor: string;
  readonly completionEvidence: string;
  readonly declaration: string | null;
  readonly occurredAt: string;
  readonly evidenceRef: string | null;
}

/**
 * Authoritative bridge from Workflow Automation to the Pilot WorkItem store/authority (§14).
 * Creates real `pilot_work_item` records with deterministic idempotency and reads back live status.
 */
export interface WorkflowWorkItemExecutor {
  createOrGetWorkItem(
    input: WorkflowWorkItemExecutionInput,
  ): Promise<WorkflowWorkItemExecutionResult>;
  getWorkItemStatus(
    workspaceId: string,
    leadId: string,
    workItemId: string,
  ): Promise<WorkflowWorkItemStatusSnapshot | null>;
}

export interface CancelGovernedActionInput {
  readonly workspaceId: string;
  readonly findingId: string;
  readonly actorId: string;
  readonly reason: string;
  readonly cancelledAtIso: string;
}

export interface WorkflowAutomationStore {
  getWorkspaceRules(workspaceId: string): Promise<WorkflowWorkspaceRulesView>;
  saveWorkspaceRules(input: SaveWorkspaceRulesInput): Promise<WorkflowWorkspaceRulesView>;
  /**
   * Server-authoritative discovery of workspaces with active automation rules
   * (killSwitchActive = false and at least 1 enabled bounded rule).
   */
  listWorkspacesWithActiveRules(): Promise<readonly string[]>;
  /**
   * Evaluates the enabled bounded rules against live workspace records (read-only).
   * Never mutates commercial entities or dispatches external messages (I-03).
   */
  collectFindings(
    workspaceId: string,
    enabledRules: readonly WorkflowRuleConfig[],
    asOfIso: string,
  ): Promise<readonly WorkflowFindingDraft[]>;
  /** Persists append-only run and findings atomically with an audit record (I-05). */
  recordRun(input: PersistAutomationRunInput): Promise<WorkflowEvaluationRunRecord>;
  listRuns(workspaceId: string, limit: number): Promise<readonly WorkflowEvaluationRunRecord[]>;
  /**
   * Durably creates (or idempotently replays) a governed internal follow-up WorkItem
   * keyed by `(workspaceId, ruleId, leadId, windowBucket)` via `idempotencyKey`.
   */
  createInternalWorkItemAction(input: CreateGovernedActionInput): Promise<CreateGovernedActionResult>;
  /**
   * Unbounded lookup for an active (`status = 'open'`) governed action matching `occurrenceKey`
   * within `workspaceId` (CP-03 §4 — never truncated by a 50-row listing cap).
   */
  findOpenGovernedActionByOccurrenceKey(
    workspaceId: string,
    occurrenceKey: string,
  ): Promise<WorkflowGovernedActionRecord | null>;
  /** Indexed point lookup by `(workspaceId, findingId)` — avoids scanning full action lists (AUT-01). */
  findGovernedActionByFindingId?(
    workspaceId: string,
    findingId: string,
  ): Promise<WorkflowGovernedActionRecord | null>;
  listGovernedActions(
    workspaceId: string,
    options?: ListGovernedActionsOptions,
  ): Promise<readonly WorkflowGovernedActionRecord[]>;
  resolveGovernedAction(input: ResolveGovernedActionInput): Promise<WorkflowGovernedActionRecord>;
  cancelGovernedAction(input: CancelGovernedActionInput): Promise<WorkflowGovernedActionRecord>;
}

export interface AutomationDeadLetterRecord {
  readonly id: string;
  readonly workspaceId: string;
  readonly ruleKey: string;
  readonly runId: string | null;
  readonly payloadJson: Readonly<Record<string, unknown>>;
  readonly errorCode: string;
  readonly errorMessage: string;
  readonly retryCount: number;
  readonly maxRetries: number;
  readonly nextRetryAt: string | null;
  readonly status: 'pending_retry' | 'dead_letter' | 'replayed' | 'dismissed';
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface AutomationDeadLetterRecorder {
  recordFailure(input: {
    readonly workspaceId: string;
    readonly ruleKey: string;
    readonly runId?: string | null;
    readonly payloadJson?: Readonly<Record<string, unknown>>;
    readonly errorCode: string;
    readonly errorMessage: string;
    readonly maxRetries?: number;
  }): Promise<AutomationDeadLetterRecord>;
}

export interface AutomationDeadLetterStore extends AutomationDeadLetterRecorder {
  findById?(workspaceId: string, id: string): Promise<AutomationDeadLetterRecord | null>;
  list(workspaceId: string, status?: string, limit?: number): Promise<readonly AutomationDeadLetterRecord[]>;
  listDueRetries?(limit?: number): Promise<readonly AutomationDeadLetterRecord[]>;
  markReplayed(workspaceId: string, id: string): Promise<AutomationDeadLetterRecord | null>;
  recordReplayFailure(workspaceId: string, id: string, errorMessage: string): Promise<AutomationDeadLetterRecord | null>;
  dismiss(workspaceId: string, id: string): Promise<AutomationDeadLetterRecord | null>;
}

export const AUTOMATION_DEAD_LETTER_STORE = Symbol('AUTOMATION_DEAD_LETTER_STORE');
export const WORKFLOW_AUTOMATION_STORE = Symbol('WORKFLOW_AUTOMATION_STORE');
export const WORKFLOW_WORK_ITEM_EXECUTOR = Symbol('WORKFLOW_WORK_ITEM_EXECUTOR');
