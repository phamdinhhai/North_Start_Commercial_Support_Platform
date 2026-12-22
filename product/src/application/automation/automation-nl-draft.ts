import { randomUUID } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import { WorkflowAutomationError, type WorkflowAutomationStore } from '../../ports/workflow-automation';
import {
  validateAutomationDraft,
  type AutomationDraftStoreLike,
  type SavedAutomationDraftRecord,
} from '../../ports/automation-draft-store';
import {
  type WorkflowRuleConfig,
  type WorkflowRuleKey,
  type WorkflowSeverity,
} from '../../domain/automation/workflow-automation';

import {
  parseAutomationNlIntent,
  type AutomationNlResolutionStatus,
  type AutomationNlStructuredSpec,
} from './automation-nl-intent-parser';

export { validateAutomationDraft, type AutomationDraftStoreLike, type SavedAutomationDraftRecord };

/**
 * Formats an operator-facing Vietnamese preview of an NL automation draft & dry-run (P08/P09),
 * eliminating raw JSON payloads and spurious UNKNOWN_RULE_KEY schema noise for business users.
 */
export function formatAutomationDraftPreviewVi(
  draft: AutomationNlDraftResult,
  dryRun: AutomationDraftDryRunResult,
): string {
  const lines: string[] = [];
  if (dryRun.permissionErrors.length > 0) {
    lines.push('Từ chối theo phân quyền (RBAC): tài khoản hiện tại không có quyền tạo hoặc kích hoạt quy tắc tự động hóa.');
    lines.push('Trạng thái: Chưa kích hoạt (chỉ nháp, không tạo tác động ngoài hệ thống).');
    return lines.join('\n');
  }
  if (draft.resolutionStatus === 'UNSUPPORTED') {
    lines.push(`Không thể kích hoạt quy tắc tự động: ${draft.displayName}.`);
    lines.push(`Lý do: ${draft.triggerSummary}`);
    if (draft.clarificationQuestions.length > 0) {
      lines.push(`Gợi ý an toàn: ${draft.clarificationQuestions[0]}`);
    }
    return lines.join('\n');
  }
  if (draft.resolutionStatus === 'NEEDS_CLARIFICATION') {
    lines.push(`Cần làm rõ thêm trước khi lưu bản nháp: ${draft.displayName}.`);
    lines.push(...draft.clarificationQuestions.map((q) => `- ${q}`));
    lines.push('Trạng thái: Chưa lưu/chưa kích hoạt — không tự động gửi tin nhắn ra ngoài cho khách hàng (I-03).');
    return lines.join('\n');
  }
  lines.push(`Bản nháp quy tắc tự động (chưa kích hoạt — cần phê duyệt): ${draft.displayName}`);
  lines.push(`Điều kiện kích hoạt: ${draft.triggerSummary}`);
  lines.push(`Tác động dự kiến (Xem trước): ${draft.impactPreview} (ước tính ảnh hưởng: ${dryRun.estimatedAffectedEntities} bản ghi; chặn hoàn toàn tác động ngoài).`);
  lines.push('Bước tiếp theo: Quản trị viên hoặc Quản lý rà soát, lưu bản nháp và bấm kích hoạt tường minh.');
  return lines.join('\n');
}

export interface AutomationNlDraftResult {
  readonly draftOnly: true;
  readonly activated: false;
  readonly requiresExplicitActivation: true;
  readonly resolutionStatus: AutomationNlResolutionStatus;
  readonly prompt: string;
  readonly matchedRuleKey: WorkflowRuleKey | null;
  readonly candidateRuleKeys: readonly WorkflowRuleKey[];
  readonly displayName: string;
  readonly suggestedThresholdMinutes: number;
  readonly suggestedSeverity: WorkflowSeverity;
  readonly triggerSummary: string;
  readonly impactPreview: string;
  readonly clarificationQuestions: readonly string[];
  readonly unsupportedReason: string | null;
  readonly structuredSpec: AutomationNlStructuredSpec;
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

export function buildAutomationDraftFromPrompt(body: unknown): AutomationNlDraftResult {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new WorkflowAutomationError('INPUT_INVALID', 400, 'Request body must be a JSON object');
  }
  const obj = body as Record<string, unknown>;
  const rawPrompt = typeof obj.prompt === 'string' ? obj.prompt.trim() : '';
  if (rawPrompt.length < 5 || rawPrompt.length > 500) {
    throw new WorkflowAutomationError('INPUT_INVALID', 400, 'prompt must be 5..500 characters');
  }
  const parsed = parseAutomationNlIntent(rawPrompt);
  return Object.freeze({
    draftOnly: true,
    activated: false,
    requiresExplicitActivation: true,
    resolutionStatus: parsed.resolutionStatus,
    prompt: rawPrompt,
    matchedRuleKey: parsed.matchedRuleKey,
    candidateRuleKeys: parsed.candidateRuleKeys,
    displayName: parsed.displayName,
    suggestedThresholdMinutes: parsed.suggestedThresholdMinutes,
    suggestedSeverity: parsed.suggestedSeverity,
    triggerSummary: parsed.triggerSummary,
    impactPreview: parsed.impactPreview,
    clarificationQuestions: parsed.clarificationQuestions,
    unsupportedReason: parsed.unsupportedReason,
    structuredSpec: parsed.structuredSpec,
    dryRunRecommended: true,
  });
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

export class WorkspaceAutomationDraftStore implements AutomationDraftStoreLike {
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
  readonly draftStore: AutomationDraftStoreLike;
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
  const existing = await draftStore.find(actor.workspaceId, id);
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
  const updated = (await draftStore.updateActivation(actor.workspaceId, id, {
    activated: true, activationState: 'ACTIVATED', actorId: actor.userId, atIso: nowIso, receiptId,
  })) ?? existing;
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
  readonly draftStore: AutomationDraftStoreLike;
  readonly store: Pick<WorkflowAutomationStore, 'saveWorkspaceRules'>;
  readonly nowIso: string;
}): Promise<ActivatedAutomationDraftReceipt> {
  const { actor, draftId, draftStore, store, nowIso } = input;
  const id = typeof draftId === 'string' ? draftId.trim() : '';
  if (!id) throw new WorkflowAutomationError('INPUT_INVALID', 400, 'draftId is required');
  const existing = await draftStore.find(actor.workspaceId, id);
  if (!existing) throw new WorkflowAutomationError('ACTION_NOT_FOUND', 404, 'Saved automation draft not found');
  await store.saveWorkspaceRules({
    workspaceId: actor.workspaceId, actorId: actor.userId,
    rules: [{ ruleKey: existing.matchedRuleKey, enabled: false, thresholdMinutes: existing.thresholdMinutes, severity: existing.severity }],
    updatedAtIso: nowIso,
  });
  const receiptId = randomUUID();
  const updated = (await draftStore.updateActivation(actor.workspaceId, id, {
    activated: false, activationState: 'PAUSED', actorId: actor.userId, atIso: nowIso, receiptId,
  })) ?? existing;
  return Object.freeze({
    activationReceiptId: receiptId, draftId: id, workspaceId: actor.workspaceId, version: updated.version,
    ruleKey: updated.matchedRuleKey, status: 'PAUSED', activatedBy: actor.userId, activatedAt: nowIso,
    runId: null, findingsCount: 0, actionsCreated: 0, killSwitchReversible: true, draft: updated,
  });
}
