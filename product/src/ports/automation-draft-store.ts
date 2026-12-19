import type { AuthContext, AuthRole } from './auth';
import {
  WORKFLOW_RULE_KEYS,
  type WorkflowRuleKey,
  type WorkflowSeverity,
} from '../domain/automation/workflow-automation';

export interface SavedAutomationDraftRecord {
  readonly draftId: string;
  readonly workspaceId: string;
  readonly version: number;
  readonly activated: boolean;
  readonly activationState?: 'DRAFT_INACTIVE' | 'ACTIVATED' | 'PAUSED';
  readonly activatedBy?: string | null;
  readonly activatedAt?: string | null;
  readonly activationReceiptId?: string | null;
  readonly requiresExplicitActivation: true;
  readonly matchedRuleKey: WorkflowRuleKey;
  readonly displayName: string;
  readonly thresholdMinutes: number;
  readonly severity: WorkflowSeverity;
  readonly prompt: string;
  readonly triggerSummary: string;
  readonly createdBy: string;
  readonly createdAt: string;
}

export interface ParsedDraftPayload {
  readonly matchedRuleKey: WorkflowRuleKey | null;
  readonly displayName: string;
  readonly thresholdMinutes: number | null;
  readonly severity: WorkflowSeverity | null;
  readonly prompt: string;
  readonly triggerSummary: string;
  readonly schemaErrors: readonly string[];
  readonly permissionErrors: readonly string[];
}

export interface AutomationDraftStoreLike {
  save(actor: AuthContext, body: unknown, nowIso: string): SavedAutomationDraftRecord | Promise<SavedAutomationDraftRecord>;
  list(workspaceId: string): readonly SavedAutomationDraftRecord[] | Promise<readonly SavedAutomationDraftRecord[]>;
  find(workspaceId: string, draftId: string): SavedAutomationDraftRecord | null | Promise<SavedAutomationDraftRecord | null>;
  updateActivation(
    workspaceId: string,
    draftId: string,
    patch: { readonly activated: boolean; readonly activationState: 'ACTIVATED' | 'PAUSED'; readonly actorId: string; readonly atIso: string; readonly receiptId: string },
  ): SavedAutomationDraftRecord | null | Promise<SavedAutomationDraftRecord | null>;
}

const VALID_RULE_KEYS = new Set<string>(WORKFLOW_RULE_KEYS);
const VALID_SEVERITIES = new Set<string>(['info', 'warning', 'critical']);
const OPERATOR_ROLES = new Set<AuthRole>(['admin', 'manager']);
const ALLOWED_ACTIONS = new Set<string>(['ALERT_INTERNAL', 'CREATE_INTERNAL_WORK_ITEM', 'REMIND_MANAGER']);
const FORBIDDEN_ACTION_RE = /(send|outbound|message|mutate|status|delete|webhook|external)/i;

export function validateAutomationDraft(actor: AuthContext, body: unknown): ParsedDraftPayload {
  const schemaErrors: string[] = [];
  const permissionErrors: string[] = [];

  if (!OPERATOR_ROLES.has(actor.role)) {
    permissionErrors.push(`RBAC_DENIED: Vai trò "${actor.role}" không có quyền chạy thử hoặc lưu quy tắc tự động hóa (chỉ Admin/Manager).`);
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    schemaErrors.push('BODY_INVALID: Dữ liệu bản nháp phải là JSON object.');
    return { matchedRuleKey: null, displayName: '', thresholdMinutes: null, severity: null, prompt: '', triggerSummary: '', schemaErrors, permissionErrors };
  }
  const obj = body as Record<string, unknown>;
  const rawRuleKey = typeof obj.matchedRuleKey === 'string' ? obj.matchedRuleKey.trim() : typeof obj.ruleKey === 'string' ? obj.ruleKey.trim() : '';
  const matchedRuleKey = VALID_RULE_KEYS.has(rawRuleKey) ? (rawRuleKey as WorkflowRuleKey) : null;
  if (!matchedRuleKey) {
    schemaErrors.push(`UNKNOWN_RULE_KEY: Mã quy tắc "${rawRuleKey || 'trống'}" không thuộc 5 quy tắc chuẩn được phép.`);
  }

  const rawMinutes = obj.thresholdMinutes ?? obj.suggestedThresholdMinutes;
  const thresholdMinutes = typeof rawMinutes === 'number' && Number.isInteger(rawMinutes) && rawMinutes >= 1 && rawMinutes <= 43200
    ? rawMinutes : null;
  if (thresholdMinutes === null) {
    schemaErrors.push('THRESHOLD_INVALID: thresholdMinutes phải là số nguyên từ 1 đến 43200 phút.');
  }

  const rawSeverity = typeof obj.severity === 'string' ? obj.severity.trim() : typeof obj.suggestedSeverity === 'string' ? obj.suggestedSeverity.trim() : '';
  const severity = VALID_SEVERITIES.has(rawSeverity) ? (rawSeverity as WorkflowSeverity) : null;
  if (!severity) {
    schemaErrors.push('SEVERITY_INVALID: severity phải thuộc tập info | warning | critical.');
  }

  if (obj.activated === true) {
    permissionErrors.push('AUTO_ACTIVATION_FORBIDDEN: Bản nháp không được tự động kích hoạt (activated phải là false).');
  }
  const requestedActions = Array.isArray(obj.requestedActions) ? obj.requestedActions : [];
  for (const act of requestedActions) {
    const label = typeof act === 'string' ? act.trim() : '';
    if (!label || !ALLOWED_ACTIONS.has(label) || FORBIDDEN_ACTION_RE.test(label)) {
      permissionErrors.push(`ACTION_FORBIDDEN_I03: Hành động "${label || 'unknown'}" vượt phạm vi cảnh báo nội bộ an toàn.`);
    }
  }

  const displayName = typeof obj.displayName === 'string' && obj.displayName.trim().length > 0
    ? obj.displayName.trim().slice(0, 160) : (matchedRuleKey ?? 'Bản nháp quy tắc');
  const prompt = typeof obj.prompt === 'string' ? obj.prompt.trim().slice(0, 500) : '';
  const triggerSummary = typeof obj.triggerSummary === 'string' && obj.triggerSummary.trim().length > 0
    ? obj.triggerSummary.trim().slice(0, 300)
    : `Ngưỡng ${thresholdMinutes ?? '?'} phút (${severity ?? '?'})`;

  return { matchedRuleKey, displayName, thresholdMinutes, severity, prompt, triggerSummary, schemaErrors, permissionErrors };
}
