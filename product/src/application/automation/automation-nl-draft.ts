import { randomUUID } from 'node:crypto';
import type { AuthContext, AuthRole } from '../../ports/auth';
import { WorkflowAutomationError, type WorkflowAutomationStore } from '../../ports/workflow-automation';
import {
  WORKFLOW_RULE_KEYS,
  type WorkflowRuleConfig,
  type WorkflowRuleKey,
  type WorkflowSeverity,
} from '../../domain/automation/workflow-automation';

export interface AutomationNlDraftResult {
  readonly draftOnly: true;
  readonly activated: false;
  readonly requiresExplicitActivation: true;
  readonly prompt: string;
  readonly matchedRuleKey: WorkflowRuleKey;
  readonly displayName: string;
  readonly suggestedThresholdMinutes: number;
  readonly suggestedSeverity: WorkflowSeverity;
  readonly triggerSummary: string;
  readonly impactPreview: string;
  readonly dryRunRecommended: true;
}

export interface AutomationDraftDryRunResult {
  readonly valid: boolean;
  readonly permissionErrors: readonly string[];
  readonly schemaErrors: readonly string[];
  readonly estimatedAffectedEntities: number;
  readonly sideEffectsBlocked: true;
  readonly killSwitchActive: boolean;
  readonly readyToSaveAsDraft: boolean;
  readonly matchedRuleKey: WorkflowRuleKey | null;
  readonly thresholdMinutes: number | null;
  readonly severity: WorkflowSeverity | null;
  readonly previewSummary: string;
}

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

export interface ActivatedAutomationDraftReceipt {
  readonly activationReceiptId: string;
  readonly draftId: string;
  readonly workspaceId: string;
  readonly version: number;
  readonly ruleKey: WorkflowRuleKey;
  readonly status: 'ACTIVATED' | 'PAUSED';
  readonly activatedBy: string;
  readonly activatedAt: string;
  readonly runId: string | null;
  readonly findingsCount: number;
  readonly actionsCreated: number;
  readonly killSwitchReversible: true;
  readonly draft: SavedAutomationDraftRecord;
}

const VALID_RULE_KEYS = new Set<string>(WORKFLOW_RULE_KEYS);
const VALID_SEVERITIES = new Set<string>(['info', 'warning', 'critical']);
const OPERATOR_ROLES = new Set<AuthRole>(['admin', 'manager']);
const ALLOWED_ACTIONS = new Set<string>(['ALERT_INTERNAL', 'CREATE_INTERNAL_WORK_ITEM', 'REMIND_MANAGER']);
const FORBIDDEN_ACTION_RE = /(send|outbound|message|mutate|status|delete|webhook|external)/i;

function foldVi(raw: string): string {
  return raw.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').toLowerCase();
}

function extractMinutes(folded: string, fallback: number): number {
  const hourMatch = folded.match(/(\d{1,3})\s*(?:gio|tieng|hour|hr|h)\b/);
  if (hourMatch) return Math.min(43200, Math.max(1, Number(hourMatch[1]) * 60));
  const dayMatch = folded.match(/(\d{1,2})\s*(?:ngay|day|d)\b/);
  if (dayMatch) return Math.min(43200, Math.max(1, Number(dayMatch[1]) * 1440));
  const minMatch = folded.match(/(\d{1,4})\s*(?:phut|min|m)\b/);
  if (minMatch) return Math.min(43200, Math.max(1, Number(minMatch[1])));
  return fallback;
}

/**
 * §37 Natural-Language AI Workflow Draft Generator (Draft-Only).
 * Converts Vietnamese/English business descriptions into a bounded, schema-valid draft rule
 * that MUST be explicitly reviewed, dry-run, and activated by an authorized Admin/Manager.
 */
export function buildAutomationDraftFromPrompt(body: unknown): AutomationNlDraftResult {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new WorkflowAutomationError('INPUT_INVALID', 400, 'Request body must be a JSON object');
  }
  const obj = body as Record<string, unknown>;
  const rawPrompt = typeof obj.prompt === 'string' ? obj.prompt.trim() : '';
  if (rawPrompt.length < 5 || rawPrompt.length > 500) {
    throw new WorkflowAutomationError('INPUT_INVALID', 400, 'prompt must be 5..500 characters');
  }
  const folded = foldVi(rawPrompt);
  const criticalHint = /(khan\s*cap|nghiem\s*trong|critical|ngay\s*lap\s*tuc|uu\s*tien\s*cao)/i.test(folded);

  if (/(dong\s*bo|sync|ket\s*noi|connector|meta\s*ads|tiktok|pancake)/i.test(folded)) {
    const minutes = extractMinutes(folded, 30);
    return Object.freeze({
      draftOnly: true, activated: false, requiresExplicitActivation: true, prompt: rawPrompt,
      matchedRuleKey: 'SYNC_SCHEDULE_DEGRADED_ALERT',
      displayName: 'Cảnh báo lịch đồng bộ kết nối suy giảm',
      suggestedThresholdMinutes: minutes,
      suggestedSeverity: criticalHint ? 'critical' : 'warning',
      triggerSummary: `Kích hoạt khi lịch đồng bộ kết nối bị tạm dừng, lỗi liên tiếp hoặc trễ hơn ${minutes} phút.`,
      impactPreview: 'Chỉ tạo cảnh báo vận hành nội bộ — không tự sửa cấu hình hay gọi lại nhà cung cấp khi chưa duyệt.',
      dryRunRecommended: true,
    });
  }
  if (/(sla|phan\s*hoi|chua\s*tra\s*loi|tin\s*nhan|hoi\s*thoai|attention)/i.test(folded)) {
    const minutes = extractMinutes(folded, 15);
    return Object.freeze({
      draftOnly: true, activated: false, requiresExplicitActivation: true, prompt: rawPrompt,
      matchedRuleKey: 'ATTENTION_SLA_BREACH_ESCALATION',
      displayName: 'Cảnh báo vi phạm SLA phản hồi',
      suggestedThresholdMinutes: minutes,
      suggestedSeverity: 'critical',
      triggerSummary: `Kích hoạt khi nghĩa vụ phản hồi khách hàng vượt ngưỡng ${minutes} phút trong giờ làm việc.`,
      impactPreview: 'Tạo cảnh báo SLA nội bộ cho Quản lý — tuyệt đối không tự gửi tin nhắn ra ngoài (I-03).',
      dryRunRecommended: true,
    });
  }
  if (/(ban\s*giao|handoff|chua\s*tiep\s*nhan|chua\s*xac\s*nhan)/i.test(folded)) {
    const minutes = extractMinutes(folded, 60);
    return Object.freeze({
      draftOnly: true, activated: false, requiresExplicitActivation: true, prompt: rawPrompt,
      matchedRuleKey: 'UNACCEPTED_HANDOFF_REMINDER',
      displayName: 'Nhắc nhở bàn giao chưa xác nhận',
      suggestedThresholdMinutes: minutes,
      suggestedSeverity: criticalHint ? 'critical' : 'warning',
      triggerSummary: `Kích hoạt khi gói bàn giao ở trạng thái đề xuất quá ${minutes} phút chưa được nhận.`,
      impactPreview: 'Ghi nhận nhắc nhở nội bộ trong hàng đợi Quản lý, giữ nguyên bất biến chấp nhận tường minh DIST-POL-04.',
      dryRunRecommended: true,
    });
  }
  if (/(qua\s*han|overdue|work\s*item|cong\s*viec|nhac\s*viec|follow[\s-]?up|bao\s*gia|deal)/i.test(folded)) {
    const minutes = extractMinutes(folded, 30);
    return Object.freeze({
      draftOnly: true, activated: false, requiresExplicitActivation: true, prompt: rawPrompt,
      matchedRuleKey: 'OVERDUE_WORKITEM_ESCALATION',
      displayName: 'Cảnh báo công việc nội bộ quá hạn',
      suggestedThresholdMinutes: minutes,
      suggestedSeverity: 'critical',
      triggerSummary: `Kích hoạt khi công việc nội bộ (WorkItem) quá hạn xử lý hơn ${minutes} phút.`,
      impactPreview: 'Phát hành cảnh báo quá hạn và đề xuất hành động có kiểm toán (có thể chạy Dry-Run trước khi bật).',
      dryRunRecommended: true,
    });
  }
  const minutes = extractMinutes(folded, 30);
  return Object.freeze({
    draftOnly: true, activated: false, requiresExplicitActivation: true, prompt: rawPrompt,
    matchedRuleKey: 'UNASSIGNED_LEAD_ALERT',
    displayName: 'Cảnh báo Lead chưa phân công',
    suggestedThresholdMinutes: minutes,
    suggestedSeverity: criticalHint ? 'critical' : 'warning',
    triggerSummary: `Kích hoạt khi Lead mới mở hơn ${minutes} phút chưa có Sales phụ trách.`,
    impactPreview: 'Cảnh báo cho Quản lý/Admin để phân công thủ công hoặc rà soát chính sách phân phối.',
    dryRunRecommended: true,
  });
}

interface ParsedDraftPayload {
  readonly matchedRuleKey: WorkflowRuleKey | null;
  readonly displayName: string;
  readonly thresholdMinutes: number | null;
  readonly severity: WorkflowSeverity | null;
  readonly prompt: string;
  readonly triggerSummary: string;
  readonly schemaErrors: readonly string[];
  readonly permissionErrors: readonly string[];
}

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

export async function runAutomationDraftDryRun(
  actor: AuthContext,
  body: unknown,
  store: Pick<WorkflowAutomationStore, 'getWorkspaceRules' | 'collectFindings'>,
  nowIso: string,
): Promise<AutomationDraftDryRunResult> {
  const parsed = validateAutomationDraft(actor, body);
  let killSwitchActive = false;
  let estimatedAffectedEntities = 0;

  if (parsed.permissionErrors.length === 0) {
    const wsRules = await store.getWorkspaceRules(actor.workspaceId);
    killSwitchActive = wsRules.killSwitchActive;
    if (parsed.schemaErrors.length === 0 && parsed.matchedRuleKey && parsed.thresholdMinutes !== null && parsed.severity) {
      const baseRule = wsRules.rules.find((r) => r.ruleKey === parsed.matchedRuleKey);
      const probeRule: WorkflowRuleConfig = {
        id: baseRule?.id ?? null,
        workspaceId: actor.workspaceId,
        ruleKey: parsed.matchedRuleKey,
        displayName: parsed.displayName,
        enabled: true,
        thresholdMinutes: parsed.thresholdMinutes,
        severity: parsed.severity,
        isCustomized: true,
        updatedBy: actor.userId,
        updatedAt: nowIso,
      };
      const rawFindings = await store.collectFindings(actor.workspaceId, [probeRule], nowIso);
      const seenDedupKeys = new Set<string>();
      const findings = rawFindings.filter((f) => {
        if (seenDedupKeys.has(f.dedupKey)) return false;
        seenDedupKeys.add(f.dedupKey);
        return true;
      });
      estimatedAffectedEntities = findings.length;
    }
  }

  const valid = parsed.schemaErrors.length === 0 && parsed.permissionErrors.length === 0;
  const readyToSaveAsDraft = valid;
  const previewSummary = !valid
    ? `Chưa đạt kiểm định (${parsed.schemaErrors.length} lỗi lược đồ, ${parsed.permissionErrors.length} lỗi quyền hạn). Không thực hiện thay đổi nào.`
    : killSwitchActive
      ? `Bản nháp hợp lệ về lược đồ (${estimatedAffectedEntities} thực thể ước tính chịu tác động), nhưng Kill-Switch không gian làm việc đang BẬT — vẫn có thể lưu bản nháp chưa kích hoạt.`
      : `Dry-Run thành công (chặn mọi tác động phụ): ước tính ${estimatedAffectedEntities} thực thể phù hợp ngưỡng ${parsed.thresholdMinutes} phút. Sẵn sàng lưu bản nháp chưa kích hoạt.`;

  return Object.freeze({
    valid,
    permissionErrors: Object.freeze([...parsed.permissionErrors]),
    schemaErrors: Object.freeze([...parsed.schemaErrors]),
    estimatedAffectedEntities,
    sideEffectsBlocked: true as const,
    killSwitchActive,
    readyToSaveAsDraft,
    matchedRuleKey: parsed.matchedRuleKey,
    thresholdMinutes: parsed.thresholdMinutes,
    severity: parsed.severity,
    previewSummary,
  });
}

export class WorkspaceAutomationDraftStore {
  private readonly draftsByWorkspace = new Map<string, SavedAutomationDraftRecord[]>();

  save(actor: AuthContext, body: unknown, nowIso: string): SavedAutomationDraftRecord {
    const parsed = validateAutomationDraft(actor, body);
    if (parsed.permissionErrors.length > 0) {
      throw new WorkflowAutomationError('FORBIDDEN', 403, parsed.permissionErrors[0]);
    }
    if (parsed.schemaErrors.length > 0 || !parsed.matchedRuleKey || parsed.thresholdMinutes === null || !parsed.severity) {
      throw new WorkflowAutomationError('INPUT_INVALID', 400, parsed.schemaErrors[0] ?? 'Invalid draft payload');
    }
    const list = this.draftsByWorkspace.get(actor.workspaceId) ?? [];
    const prevVersion = list
      .filter((d) => d.matchedRuleKey === parsed.matchedRuleKey)
      .reduce((max, d) => Math.max(max, d.version), 0);
    const record: SavedAutomationDraftRecord = Object.freeze({
      draftId: randomUUID(),
      workspaceId: actor.workspaceId,
      version: prevVersion + 1,
      activated: false,
      activationState: 'DRAFT_INACTIVE',
      activatedBy: null,
      activatedAt: null,
      activationReceiptId: null,
      requiresExplicitActivation: true as const,
      matchedRuleKey: parsed.matchedRuleKey,
      displayName: parsed.displayName,
      thresholdMinutes: parsed.thresholdMinutes,
      severity: parsed.severity,
      prompt: parsed.prompt,
      triggerSummary: parsed.triggerSummary,
      createdBy: actor.userId,
      createdAt: nowIso,
    });
    list.unshift(record);
    if (list.length > 100) list.pop();
    this.draftsByWorkspace.set(actor.workspaceId, list);
    return record;
  }

  list(workspaceId: string): readonly SavedAutomationDraftRecord[] {
    return Object.freeze([...(this.draftsByWorkspace.get(workspaceId) ?? [])]);
  }

  find(workspaceId: string, draftId: string): SavedAutomationDraftRecord | null {
    const list = this.draftsByWorkspace.get(workspaceId) ?? [];
    return list.find((d) => d.draftId === draftId) ?? null;
  }

  updateActivation(
    workspaceId: string,
    draftId: string,
    patch: { readonly activated: boolean; readonly activationState: 'ACTIVATED' | 'PAUSED'; readonly actorId: string; readonly atIso: string; readonly receiptId: string },
  ): SavedAutomationDraftRecord | null {
    const list = this.draftsByWorkspace.get(workspaceId) ?? [];
    const idx = list.findIndex((d) => d.draftId === draftId);
    if (idx < 0) return null;
    const updated: SavedAutomationDraftRecord = Object.freeze({
      ...list[idx],
      activated: patch.activated,
      activationState: patch.activationState,
      activatedBy: patch.actorId,
      activatedAt: patch.atIso,
      activationReceiptId: patch.receiptId,
    });
    list[idx] = updated;
    return updated;
  }
}

export async function activateSavedAutomationDraft(input: {
  readonly actor: AuthContext;
  readonly draftId: unknown;
  readonly body: unknown;
  readonly draftStore: WorkspaceAutomationDraftStore;
  readonly store: Pick<WorkflowAutomationStore, 'getWorkspaceRules' | 'saveWorkspaceRules'>;
  readonly executeRun: (workspaceId: string, actorId: string) => Promise<{ readonly run: { readonly runId: string; readonly findings: readonly unknown[] }; readonly actionsCreated: number }>;
  readonly nowIso: string;
}): Promise<ActivatedAutomationDraftReceipt> {
  const { actor, draftId, body, draftStore, store, executeRun, nowIso } = input;
  const id = typeof draftId === 'string' ? draftId.trim() : '';
  if (!id) throw new WorkflowAutomationError('INPUT_INVALID', 400, 'draftId is required');
  const obj = body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
  if (obj.confirmActivation !== true) {
    throw new WorkflowAutomationError('INPUT_INVALID', 400, 'Explicit confirmActivation=true is required');
  }
  const existing = draftStore.find(actor.workspaceId, id);
  if (!existing) throw new WorkflowAutomationError('ACTION_NOT_FOUND', 404, 'Saved automation draft not found');
  const wsRules = await store.getWorkspaceRules(actor.workspaceId);
  if (wsRules.killSwitchActive) {
    throw new WorkflowAutomationError('KILL_SWITCH_ACTIVE', 409, 'Workspace automation kill-switch is active');
  }
  await store.saveWorkspaceRules({
    workspaceId: actor.workspaceId, actorId: actor.userId, killSwitchActive: false,
    rules: [{ ruleKey: existing.matchedRuleKey, enabled: true, thresholdMinutes: existing.thresholdMinutes, severity: existing.severity }],
    updatedAtIso: nowIso,
  });
  const executed = await executeRun(actor.workspaceId, actor.userId);
  const receiptId = randomUUID();
  const updated = draftStore.updateActivation(actor.workspaceId, id, {
    activated: true, activationState: 'ACTIVATED', actorId: actor.userId, atIso: nowIso, receiptId,
  }) ?? existing;
  return Object.freeze({
    activationReceiptId: receiptId, draftId: id, workspaceId: actor.workspaceId, version: updated.version,
    ruleKey: updated.matchedRuleKey, status: 'ACTIVATED', activatedBy: actor.userId, activatedAt: nowIso,
    runId: executed.run.runId, findingsCount: executed.run.findings.length, actionsCreated: executed.actionsCreated,
    killSwitchReversible: true, draft: updated,
  });
}

export async function pauseSavedAutomationDraft(input: {
  readonly actor: AuthContext;
  readonly draftId: unknown;
  readonly draftStore: WorkspaceAutomationDraftStore;
  readonly store: Pick<WorkflowAutomationStore, 'saveWorkspaceRules'>;
  readonly nowIso: string;
}): Promise<ActivatedAutomationDraftReceipt> {
  const { actor, draftId, draftStore, store, nowIso } = input;
  const id = typeof draftId === 'string' ? draftId.trim() : '';
  if (!id) throw new WorkflowAutomationError('INPUT_INVALID', 400, 'draftId is required');
  const existing = draftStore.find(actor.workspaceId, id);
  if (!existing) throw new WorkflowAutomationError('ACTION_NOT_FOUND', 404, 'Saved automation draft not found');
  await store.saveWorkspaceRules({
    workspaceId: actor.workspaceId, actorId: actor.userId,
    rules: [{ ruleKey: existing.matchedRuleKey, enabled: false, thresholdMinutes: existing.thresholdMinutes, severity: existing.severity }],
    updatedAtIso: nowIso,
  });
  const receiptId = randomUUID();
  const updated = draftStore.updateActivation(actor.workspaceId, id, {
    activated: false, activationState: 'PAUSED', actorId: actor.userId, atIso: nowIso, receiptId,
  }) ?? existing;
  return Object.freeze({
    activationReceiptId: receiptId, draftId: id, workspaceId: actor.workspaceId, version: updated.version,
    ruleKey: updated.matchedRuleKey, status: 'PAUSED', activatedBy: actor.userId, activatedAt: nowIso,
    runId: null, findingsCount: 0, actionsCreated: 0, killSwitchReversible: true, draft: updated,
  });
}
