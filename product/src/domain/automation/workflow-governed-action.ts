import type {
  WorkflowFindingDraft,
  WorkflowRuleConfig,
  WorkflowRuleKey,
  WorkflowTargetEntityType,
} from './workflow-automation';

/**
 * Governed Internal Automation Action Domain (GR06-F07 / §15).
 *
 * Framework-independent domain core (no ports, no @nestjs, no pg).
 * Guardrails:
 * - Completes ONE bounded internal action: `CREATE_INTERNAL_WORK_ITEM` for overdue
 *   Lead / Follow-up findings (`OVERDUE_WORKITEM_ESCALATION`, `UNASSIGNED_LEAD_ALERT`).
 * - Strictly internal: NEVER dispatches outbound customer messages or mutates external systems (I-03).
 * - Strictly idempotent per `(workspaceId, ruleId, leadId, windowBucket)`.
 * - Explicitly discloses `workerTopology: 'single_worker_verified'` (never claims horizontal
 *   multi-worker readiness without distributed leases).
 */

export const WORKFLOW_AUTOMATION_SERVICE_IDENTITY = 'system:workflow-automation' as const;
export const WORKFLOW_WORKER_TOPOLOGY = 'single_worker_verified' as const;
export const GOVERNED_WORKFLOW_ACTION_TYPE = 'CREATE_INTERNAL_WORK_ITEM' as const;

export const GOVERNED_ACTION_CAPABILITIES = Object.freeze([
  'workflow_automation:evaluate',
  'workflow_automation:create_internal_work_item',
] as const);

export type WorkflowAutomationCapability = (typeof GOVERNED_ACTION_CAPABILITIES)[number];
export type WorkflowGovernedActionType = typeof GOVERNED_WORKFLOW_ACTION_TYPE;
export type WorkflowGovernedActionStatus = 'open' | 'resolved' | 'cancelled';
export type WorkflowWorkItemCreationMode =
  | 'authoritative_pilot_work_item'
  | 'audit_proposal_only';

export const ACTIONABLE_OVERDUE_RULES: ReadonlySet<WorkflowRuleKey> = new Set([
  'OVERDUE_WORKITEM_ESCALATION',
  'UNASSIGNED_LEAD_ALERT',
]);

export interface WorkflowGovernedActionRecord {
  readonly actionId: string;
  readonly findingId: string;
  readonly runId: string;
  readonly workspaceId: string;
  readonly actionType: WorkflowGovernedActionType;
  readonly status: WorkflowGovernedActionStatus;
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
  readonly workItemAssignedActor: string | null;
  readonly workItemStatus: string | null;
  readonly title: string;
  readonly summary: string;
  readonly recommendedAction: string;
  readonly createdAt: string;
  readonly resolvedAt: string | null;
  readonly resolvedBy: string | null;
  readonly resolutionEvidence: string | null;
  readonly cancelledAt: string | null;
  readonly cancelledBy: string | null;
  readonly cancellationReason: string | null;
}

export function isActionableOverdueFinding(finding: Pick<WorkflowFindingDraft, 'ruleKey'>): boolean {
  return ACTIONABLE_OVERDUE_RULES.has(finding.ruleKey);
}

export function resolveRuleId(rule: Pick<WorkflowRuleConfig, 'id' | 'ruleKey'>): string {
  return rule.id ?? `default:${rule.ruleKey}`;
}

export function buildRuleVersion(
  rule: Pick<WorkflowRuleConfig, 'ruleKey' | 'thresholdMinutes' | 'severity' | 'isCustomized' | 'updatedAt'>,
): string {
  const origin = rule.isCustomized && rule.updatedAt ? `custom@${rule.updatedAt}` : 'default';
  return `v1:${rule.ruleKey}:${rule.thresholdMinutes}m:${rule.severity}:${origin}`;
}

export function resolveFindingLeadScopeId(
  finding: Pick<WorkflowFindingDraft, 'targetEntityId' | 'leadId'>,
): string {
  const leadId = typeof finding.leadId === 'string' ? finding.leadId.trim() : '';
  return leadId.length > 0 ? leadId : finding.targetEntityId;
}

/**
 * Typed business occurrence identity for a governed automation finding (CP-03 §4).
 * Independent of rolling `windowBucket` and never derived from human-readable `reason` text.
 * Preserves independent obligations on the same Lead (e.g. two overdue WorkItems produce
 * two distinct occurrence keys).
 */
export function buildBusinessOccurrenceKey(
  workspaceId: string,
  ruleKey: WorkflowRuleKey,
  targetEntityType: WorkflowTargetEntityType,
  targetEntityId: string,
): string {
  return `occ:${workspaceId.trim()}:${ruleKey}:${targetEntityType}:${targetEntityId.trim()}`;
}

export function buildActionIdempotencyKey(
  workspaceId: string,
  ruleId: string,
  scopeKey: string,
  windowBucket: string,
): string {
  return `${workspaceId}|${ruleId}|${scopeKey}|${windowBucket}`;
}

export function buildInternalWorkItemTitle(ruleKey: WorkflowRuleKey, leadId: string): string {
  return ruleKey === 'OVERDUE_WORKITEM_ESCALATION'
    ? `Xử lý công việc nội bộ quá hạn (Lead ${leadId})`
    : `Theo dõi Lead quá hạn chưa phân công (${leadId})`;
}
