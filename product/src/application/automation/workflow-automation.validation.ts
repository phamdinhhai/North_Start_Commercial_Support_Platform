import {
  MAX_THRESHOLD_MINUTES,
  MIN_THRESHOLD_MINUTES,
  isWorkflowRuleKey,
  isWorkflowSeverity,
  type WorkflowRuleKey,
  type WorkflowRulePatch,
} from '../../domain/automation/workflow-automation';
import type {
  WORKFLOW_AUTOMATION_SERVICE_IDENTITY,
  WORKFLOW_WORKER_TOPOLOGY,
  WorkflowAutomationCapability,
  WorkflowGovernedActionStatus,
} from '../../domain/automation/workflow-governed-action';
import { WorkflowAutomationError } from '../../ports/workflow-automation';

export interface WorkflowAutomationServiceContext {
  readonly kind: 'internal_service';
  readonly workspaceId: string;
  readonly userId: string;
  readonly serviceIdentity: typeof WORKFLOW_AUTOMATION_SERVICE_IDENTITY;
  readonly capabilities: readonly WorkflowAutomationCapability[];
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
  readonly actionsCreated: number;
  readonly actionsReplayed: number;
  readonly errorCode: string | null;
}

export interface ScheduledEvaluationTickSummary {
  readonly tickedAt: string;
  readonly discoveryMode: 'server_authoritative' | 'explicit_override';
  readonly workerTopology: typeof WORKFLOW_WORKER_TOPOLOGY;
  readonly actorId: string;
  readonly totalWorkspaces: number;
  readonly evaluated: number;
  readonly skippedKillSwitch: number;
  readonly skippedIdempotent: number;
  readonly failed: number;
  readonly actionsCreated: number;
  readonly actionsReplayed: number;
  readonly results: readonly ScheduledWorkspaceTickOutcome[];
}

export function tickOutcome(
  workspaceId: string,
  status: ScheduledWorkspaceTickOutcome['status'],
  runId: string | null = null,
  evaluatedRules = 0,
  findingsCount = 0,
  actionsCreated = 0,
  actionsReplayed = 0,
  errorCode: string | null = null,
): ScheduledWorkspaceTickOutcome {
  return Object.freeze({
    workspaceId,
    status,
    runId,
    evaluatedRules,
    findingsCount,
    actionsCreated,
    actionsReplayed,
    errorCode,
  });
}

const CONTROL_CHAR_RE = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/;
const FINDING_ID_RE = /^[A-Za-z0-9_.:-]{1,128}$/;
const ALLOWED_UPDATE_KEYS = new Set(['killSwitchActive', 'rules']);
const ALLOWED_RULE_PATCH_KEYS = new Set(['ruleKey', 'enabled', 'thresholdMinutes', 'severity']);
const ALLOWED_EVALUATE_KEYS = new Set(['dryRun']);
const ALLOWED_RESOLVE_KEYS = new Set(['resolutionEvidence']);
const ALLOWED_CANCEL_KEYS = new Set(['reason']);
const VALID_ACTION_STATUSES = new Set<WorkflowGovernedActionStatus>(['open', 'resolved', 'cancelled']);

export function hasValidIdentity(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.trim().length > 0 &&
    value.length <= 256 &&
    !CONTROL_CHAR_RE.test(value)
  );
}

export function assertObjectWithKeys(
  value: unknown,
  allowedKeys: ReadonlySet<string>,
): Record<string, unknown> {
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

export function parseUpdateRulesBody(body: unknown): {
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
      if (!isWorkflowRuleKey(item.ruleKey) || seen.has(item.ruleKey)) {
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

export function parseEvaluateBody(body: unknown): { readonly dryRun: boolean } {
  if (body === undefined || body === null) {
    return { dryRun: false };
  }
  const obj = assertObjectWithKeys(body, ALLOWED_EVALUATE_KEYS);
  if (obj.dryRun !== undefined && typeof obj.dryRun !== 'boolean') {
    throw new WorkflowAutomationError('INPUT_INVALID', 400);
  }
  return { dryRun: obj.dryRun ?? false };
}

export function assertFindingId(findingId: unknown): string {
  if (typeof findingId !== 'string' || !FINDING_ID_RE.test(findingId.trim())) {
    throw new WorkflowAutomationError('INPUT_INVALID', 400);
  }
  return findingId.trim();
}

function parseRequiredBoundedText(raw: unknown, maxLen = 2_000): string {
  if (typeof raw !== 'string') {
    throw new WorkflowAutomationError('INPUT_INVALID', 400);
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > maxLen || CONTROL_CHAR_RE.test(trimmed)) {
    throw new WorkflowAutomationError('INPUT_INVALID', 400);
  }
  return trimmed;
}

export function parseResolveActionBody(body: unknown): { readonly resolutionEvidence: string } {
  const obj = assertObjectWithKeys(body, ALLOWED_RESOLVE_KEYS);
  return { resolutionEvidence: parseRequiredBoundedText(obj.resolutionEvidence) };
}

export function parseCancelActionBody(body: unknown): { readonly reason: string } {
  const obj = assertObjectWithKeys(body, ALLOWED_CANCEL_KEYS);
  return { reason: parseRequiredBoundedText(obj.reason) };
}

export function parseActionStatusFilter(raw: unknown): WorkflowGovernedActionStatus | undefined {
  if (raw === undefined) return undefined;
  if (typeof raw !== 'string' || !VALID_ACTION_STATUSES.has(raw as WorkflowGovernedActionStatus)) {
    throw new WorkflowAutomationError('INPUT_INVALID', 400);
  }
  return raw as WorkflowGovernedActionStatus;
}
