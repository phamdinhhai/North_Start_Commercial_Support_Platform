/**
 * Bounded Internal Workflow Automation Domain (NCB-WF-01).
 *
 * Framework-independent domain core (no ports, no @nestjs, no pg).
 *
 * Guardrails:
 * - Strictly 5 bounded internal rules; zero arbitrary DSL/scripts (NCB-REJ-03).
 * - Advisory findings only: never auto-mutates Lead, Customer, Handoff, Outcome, or sends
 *   external messages (I-03).
 * - External work expectations are never flagged as overdue (V2 §9.3).
 * - Evaluation runs and findings are append-only (I-05).
 */

export const WORKFLOW_RULE_KEYS = [
  'UNASSIGNED_LEAD_ALERT',
  'UNACCEPTED_HANDOFF_REMINDER',
  'OVERDUE_WORKITEM_ESCALATION',
  'ATTENTION_SLA_BREACH_ESCALATION',
  'SYNC_SCHEDULE_DEGRADED_ALERT',
] as const;

export type WorkflowRuleKey = (typeof WORKFLOW_RULE_KEYS)[number];

export const WORKFLOW_SEVERITIES = ['info', 'warning', 'critical'] as const;
export type WorkflowSeverity = (typeof WORKFLOW_SEVERITIES)[number];

export const WORKFLOW_TARGET_ENTITY_TYPES = [
  'lead',
  'handoff',
  'work_item',
  'attention_obligation',
  'sync_schedule',
] as const;
export type WorkflowTargetEntityType = (typeof WORKFLOW_TARGET_ENTITY_TYPES)[number];

export const MIN_THRESHOLD_MINUTES = 1;
export const MAX_THRESHOLD_MINUTES = 43_200; // 30 days

export interface WorkflowRuleDefinition {
  readonly ruleKey: WorkflowRuleKey;
  readonly displayName: string;
  readonly description: string;
  readonly targetEntityType: WorkflowTargetEntityType;
  readonly defaultEnabled: boolean;
  readonly defaultThresholdMinutes: number;
  readonly defaultSeverity: WorkflowSeverity;
}

export const BOUNDED_WORKFLOW_RULE_CATALOG: readonly WorkflowRuleDefinition[] = Object.freeze([
  Object.freeze({
    ruleKey: 'UNASSIGNED_LEAD_ALERT',
    displayName: 'Cảnh báo Lead chưa phân công',
    description: 'Phát hiện Lead đang mở chưa có Sales phụ trách vượt quá ngưỡng thời gian.',
    targetEntityType: 'lead',
    defaultEnabled: true,
    defaultThresholdMinutes: 30,
    defaultSeverity: 'warning',
  }),
  Object.freeze({
    ruleKey: 'UNACCEPTED_HANDOFF_REMINDER',
    displayName: 'Nhắc nhở bàn giao chưa xác nhận',
    description: 'Phát hiện gói bàn giao (Handoff) còn ở trạng thái đề xuất quá ngưỡng chờ.',
    targetEntityType: 'handoff',
    defaultEnabled: true,
    defaultThresholdMinutes: 60,
    defaultSeverity: 'warning',
  }),
  Object.freeze({
    ruleKey: 'OVERDUE_WORKITEM_ESCALATION',
    displayName: 'Cảnh báo công việc nội bộ quá hạn',
    description: 'Phát hiện công việc nội bộ còn mở đã quá hạn xử lý (không áp dụng cho kỳ vọng bên ngoài).',
    targetEntityType: 'work_item',
    defaultEnabled: true,
    defaultThresholdMinutes: 30,
    defaultSeverity: 'critical',
  }),
  Object.freeze({
    ruleKey: 'ATTENTION_SLA_BREACH_ESCALATION',
    displayName: 'Cảnh báo vi phạm SLA phản hồi',
    description: 'Phát hiện nghĩa vụ phản hồi khách hàng đang vi phạm hoặc vượt quá mốc SLA.',
    targetEntityType: 'attention_obligation',
    defaultEnabled: true,
    defaultThresholdMinutes: 15,
    defaultSeverity: 'critical',
  }),
  Object.freeze({
    ruleKey: 'SYNC_SCHEDULE_DEGRADED_ALERT',
    displayName: 'Cảnh báo lịch đồng bộ kết nối suy giảm',
    description: 'Phát hiện lịch đồng bộ kết nối bị tạm dừng, có lỗi liên tiếp hoặc trễ lịch chạy.',
    targetEntityType: 'sync_schedule',
    defaultEnabled: true,
    defaultThresholdMinutes: 30,
    defaultSeverity: 'warning',
  }),
]);

const RULE_CATALOG_BY_KEY = new Map<WorkflowRuleKey, WorkflowRuleDefinition>(
  BOUNDED_WORKFLOW_RULE_CATALOG.map((item) => [item.ruleKey, item]),
);

const RULE_KEY_SET = new Set<string>(WORKFLOW_RULE_KEYS);
const SEVERITY_SET = new Set<string>(WORKFLOW_SEVERITIES);

export interface WorkflowRuleConfig {
  readonly id: string | null;
  readonly workspaceId: string;
  readonly ruleKey: WorkflowRuleKey;
  readonly displayName: string;
  readonly enabled: boolean;
  readonly thresholdMinutes: number;
  readonly severity: WorkflowSeverity;
  readonly isCustomized: boolean;
  readonly updatedBy: string | null;
  readonly updatedAt: string | null;
}

export interface WorkflowWorkspaceRulesView {
  readonly workspaceId: string;
  readonly killSwitchActive: boolean;
  readonly updatedBy: string | null;
  readonly updatedAt: string | null;
  readonly rules: readonly WorkflowRuleConfig[];
}

export interface WorkflowRulePatch {
  readonly ruleKey: WorkflowRuleKey;
  readonly enabled: boolean;
  readonly thresholdMinutes: number;
  readonly severity: WorkflowSeverity;
}

export interface WorkflowFindingDraft {
  readonly ruleKey: WorkflowRuleKey;
  readonly targetEntityType: WorkflowTargetEntityType;
  readonly targetEntityId: string;
  readonly leadId?: string | null;
  readonly dedupKey: string;
  readonly severity: WorkflowSeverity;
  readonly summary: string;
  readonly recommendedAction: string;
}

export interface WorkflowFindingRecord extends WorkflowFindingDraft {
  readonly id: string;
  readonly runId: string;
  readonly workspaceId: string;
  readonly createdAt: string;
}

export interface WorkflowDryRunImpact {
  readonly matchedLeadsCount: number;
  readonly existingOpenWorkItemsCount: number;
  readonly newActionableFindingsCount: number;
  readonly sideEffectsCount: 0;
  readonly sideEffectsBlocked: true;
}

export interface WorkflowEvaluationRunRecord {
  readonly runId: string;
  readonly workspaceId: string;
  readonly triggeredBy: string;
  readonly dryRun: boolean;
  readonly killSwitchActive: boolean;
  readonly evaluatedRules: number;
  readonly findingsCount: number;
  readonly startedAt: string;
  readonly completedAt: string;
  readonly findings: readonly WorkflowFindingRecord[];
  readonly dryRunImpact?: WorkflowDryRunImpact;
}

export function computeDryRunImpact(findings: readonly WorkflowFindingDraft[]): WorkflowDryRunImpact {
  const leadIds = new Set<string>();
  let existingWorkItems = 0;
  for (const f of findings) {
    if (f.targetEntityType === 'lead') leadIds.add(f.targetEntityId);
    if (f.targetEntityType === 'work_item') existingWorkItems += 1;
  }
  return Object.freeze({
    matchedLeadsCount: leadIds.size,
    existingOpenWorkItemsCount: existingWorkItems,
    newActionableFindingsCount: findings.length,
    sideEffectsCount: 0 as const,
    sideEffectsBlocked: true as const,
  });
}

export function isWorkflowRuleKey(value: unknown): value is WorkflowRuleKey {
  return typeof value === 'string' && RULE_KEY_SET.has(value);
}

export function isWorkflowSeverity(value: unknown): value is WorkflowSeverity {
  return typeof value === 'string' && SEVERITY_SET.has(value);
}

export function getRuleDefinition(ruleKey: WorkflowRuleKey): WorkflowRuleDefinition {
  const def = RULE_CATALOG_BY_KEY.get(ruleKey);
  if (!def) {
    throw new Error(`Unknown workflow rule key: ${String(ruleKey)}`);
  }
  return def;
}

export function buildDefaultWorkspaceRules(
  workspaceId: string,
  overrides: ReadonlyMap<WorkflowRuleKey, {
    readonly id: string;
    readonly displayName: string;
    readonly enabled: boolean;
    readonly thresholdMinutes: number;
    readonly severity: WorkflowSeverity;
    readonly updatedBy: string;
    readonly updatedAt: string;
  }> = new Map(),
): readonly WorkflowRuleConfig[] {
  return Object.freeze(
    BOUNDED_WORKFLOW_RULE_CATALOG.map((def) => {
      const custom = overrides.get(def.ruleKey);
      if (custom) {
        return Object.freeze({
          id: custom.id,
          workspaceId,
          ruleKey: def.ruleKey,
          displayName: custom.displayName,
          enabled: custom.enabled,
          thresholdMinutes: custom.thresholdMinutes,
          severity: custom.severity,
          isCustomized: true,
          updatedBy: custom.updatedBy,
          updatedAt: custom.updatedAt,
        });
      }
      return Object.freeze({
        id: null,
        workspaceId,
        ruleKey: def.ruleKey,
        displayName: def.displayName,
        enabled: def.defaultEnabled,
        thresholdMinutes: def.defaultThresholdMinutes,
        severity: def.defaultSeverity,
        isCustomized: false,
        updatedBy: null,
        updatedAt: null,
      });
    }),
  );
}

export function buildFindingDedupKey(
  ruleKey: WorkflowRuleKey,
  targetEntityType: WorkflowTargetEntityType,
  targetEntityId: string,
): string {
  return `${ruleKey}:${targetEntityType}:${targetEntityId}`;
}

export function sanitizeFindingText(text: string, maxLength = 500): string {
  const cleaned = text.replace(/[\x00-\x1f\x7f]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!cleaned) return 'Không có chi tiết bổ sung.';
  return cleaned.length > maxLength ? `${cleaned.slice(0, maxLength - 1)}…` : cleaned;
}

export function deduplicateFindings(
  findings: readonly WorkflowFindingDraft[],
): readonly WorkflowFindingDraft[] {
  const seen = new Set<string>();
  const unique: WorkflowFindingDraft[] = [];
  for (const finding of findings) {
    if (seen.has(finding.dedupKey)) continue;
    seen.add(finding.dedupKey);
    unique.push(
      Object.freeze({
        ...finding,
        summary: sanitizeFindingText(finding.summary, 500),
        recommendedAction: sanitizeFindingText(finding.recommendedAction, 500),
      }),
    );
  }
  return Object.freeze(unique);
}
