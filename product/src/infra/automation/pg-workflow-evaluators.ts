import {
  buildFindingDedupKey,
  sanitizeFindingText,
  type WorkflowFindingDraft,
  type WorkflowRuleConfig,
} from '../../domain/automation/workflow-automation';
import type { SqlExecutor } from '../postgres/postgres.service';
import { effectiveLeadNotSupersededSql } from '../source-continuity/effective-lead-projection';

const MAX_FINDINGS_PER_RULE = 100;

/**
 * Read-only parameterized SQL evaluators for the 5 bounded internal automation rules (NCB-WF-01).
 * Never mutates commercial state; every query enforces `workspace_id = $1` (I-09).
 */
export async function evaluateBoundedRule(
  db: SqlExecutor,
  workspaceId: string,
  rule: WorkflowRuleConfig,
  asOfIso: string,
): Promise<WorkflowFindingDraft[]> {
  switch (rule.ruleKey) {
    case 'UNASSIGNED_LEAD_ALERT':
      return evaluateUnassignedLeads(db, workspaceId, rule, asOfIso);
    case 'UNACCEPTED_HANDOFF_REMINDER':
      return evaluateUnacceptedHandoffs(db, workspaceId, rule, asOfIso);
    case 'OVERDUE_WORKITEM_ESCALATION':
      return evaluateOverdueWorkItems(db, workspaceId, rule, asOfIso);
    case 'ATTENTION_SLA_BREACH_ESCALATION':
      return evaluateAttentionBreaches(db, workspaceId, rule, asOfIso);
    case 'SYNC_SCHEDULE_DEGRADED_ALERT':
      return evaluateDegradedSyncSchedules(db, workspaceId, rule, asOfIso);
  }
}

async function evaluateUnassignedLeads(
  db: SqlExecutor,
  workspaceId: string,
  rule: WorkflowRuleConfig,
  asOfIso: string,
): Promise<WorkflowFindingDraft[]> {
  const res = await db.query<{ id: string; display_name: string; age_minutes: number }>(
    `SELECT l.id::text AS id,
            l.display_name,
            GREATEST(0, FLOOR(EXTRACT(EPOCH FROM ($2::timestamptz - l.created_at)) / 60))::int AS age_minutes
       FROM lead l
      WHERE l.workspace_id = $1
        AND ${effectiveLeadNotSupersededSql('l')}
        AND (l.owner_user_id IS NULL OR btrim(l.owner_user_id) = '')
        AND l.status NOT IN ('Won', 'Lost')
        AND l.created_at <= ($2::timestamptz - ($3::int * interval '1 minute'))
      ORDER BY l.created_at ASC, l.id ASC
      LIMIT $4`,
    [workspaceId, asOfIso, rule.thresholdMinutes, MAX_FINDINGS_PER_RULE],
  );
  return res.rows.map((row) => ({
    ruleKey: rule.ruleKey,
    targetEntityType: 'lead',
    targetEntityId: row.id,
    leadId: row.id,
    dedupKey: buildFindingDedupKey(rule.ruleKey, 'lead', row.id),
    severity: rule.severity,
    summary: sanitizeFindingText(
      `Lead "${row.display_name}" chưa được phân công Sales trong ${row.age_minutes} phút (ngưỡng ${rule.thresholdMinutes} phút).`,
    ),
    recommendedAction:
      'Xem xét tạo đề xuất phân công (Distribution Proposal) hoặc bàn giao cho nhân sự Sales phụ trách.',
  }));
}

async function evaluateUnacceptedHandoffs(
  db: SqlExecutor,
  workspaceId: string,
  rule: WorkflowRuleConfig,
  asOfIso: string,
): Promise<WorkflowFindingDraft[]> {
  const res = await db.query<{
    id: string;
    lead_id: string;
    display_name: string;
    recipient_user_id: string | null;
    age_minutes: number;
  }>(
    `SELECT h.id::text AS id,
            h.lead_id::text AS lead_id,
            l.display_name,
            h.recipient_user_id,
            GREATEST(0, FLOOR(EXTRACT(EPOCH FROM ($2::timestamptz - h.created_at)) / 60))::int AS age_minutes
       FROM handoff h
       JOIN lead l ON l.id = h.lead_id AND l.workspace_id = h.workspace_id
      WHERE h.workspace_id = $1
        AND h.created_at <= ($2::timestamptz - ($3::int * interval '1 minute'))
        AND EXISTS (
          SELECT 1
            FROM pilot_work_item w
           WHERE w.workspace_id = $1
             AND w.lead_id = h.lead_id
             AND w.status = 'proposed'
             AND (h.recipient_user_id IS NULL OR w.actor = h.recipient_user_id)
             AND NOT EXISTS (
               SELECT 1
                 FROM pilot_work_item s
                WHERE s.workspace_id = $1
                  AND s.lead_id = h.lead_id
                  AND s.supersedes_work_id = w.id
             )
        )
      ORDER BY h.created_at ASC, h.id ASC
      LIMIT $4`,
    [workspaceId, asOfIso, rule.thresholdMinutes, MAX_FINDINGS_PER_RULE],
  );
  return res.rows.map((row) => ({
    ruleKey: rule.ruleKey,
    targetEntityType: 'handoff',
    targetEntityId: row.id,
    leadId: row.lead_id,
    dedupKey: buildFindingDedupKey(rule.ruleKey, 'handoff', row.id),
    severity: rule.severity,
    summary: sanitizeFindingText(
      `Gói bàn giao cho Lead "${row.display_name}" chưa được xác nhận sau ${row.age_minutes} phút (người nhận: ${row.recipient_user_id ?? 'chưa rõ'}).`,
    ),
    recommendedAction:
      'Nhắc nhân sự nhận bàn giao xác nhận tiếp nhận hoặc điều phối lại cho Sales khác.',
  }));
}

async function evaluateOverdueWorkItems(
  db: SqlExecutor,
  workspaceId: string,
  rule: WorkflowRuleConfig,
  asOfIso: string,
): Promise<WorkflowFindingDraft[]> {
  const res = await db.query<{
    id: string;
    lead_id: string;
    action: string;
    actor: string;
    overdue_minutes: number;
  }>(
    `SELECT w.id::text AS id,
            w.lead_id::text AS lead_id,
            w.action,
            w.actor,
            GREATEST(0, FLOOR(EXTRACT(EPOCH FROM ($2::timestamptz - w.due_at)) / 60))::int AS overdue_minutes
       FROM pilot_work_item w
      WHERE w.workspace_id = $1
        AND w.responsible_party = 'internal'
        AND w.status IN ('proposed', 'accepted', 'open')
        AND w.due_at IS NOT NULL
        AND w.due_at <= ($2::timestamptz - ($3::int * interval '1 minute'))
        AND NOT EXISTS (
          SELECT 1
            FROM pilot_work_item s
           WHERE s.workspace_id = $1
             AND s.lead_id = w.lead_id
             AND s.supersedes_work_id = w.id
        )
      ORDER BY w.due_at ASC, w.id ASC
      LIMIT $4`,
    [workspaceId, asOfIso, rule.thresholdMinutes, MAX_FINDINGS_PER_RULE],
  );
  return res.rows.map((row) => ({
    ruleKey: rule.ruleKey,
    targetEntityType: 'work_item',
    targetEntityId: row.id,
    leadId: row.lead_id,
    dedupKey: buildFindingDedupKey(rule.ruleKey, 'work_item', row.id),
    severity: rule.severity,
    summary: sanitizeFindingText(
      `Công việc nội bộ "${row.action}" (${row.actor}) quá hạn ${row.overdue_minutes} phút (ngưỡng ${rule.thresholdMinutes} phút).`,
    ),
    recommendedAction:
      'Kiểm tra tiến độ với người phụ trách, cập nhật hoàn tất có bằng chứng hoặc dời lịch có lý do.',
  }));
}

async function evaluateAttentionBreaches(
  db: SqlExecutor,
  workspaceId: string,
  rule: WorkflowRuleConfig,
  asOfIso: string,
): Promise<WorkflowFindingDraft[]> {
  const res = await db.query<{
    id: string;
    effective_lead_id: string | null;
    conversation_id: string;
    lifecycle_state: string;
  }>(
    `SELECT ao.id::text AS id,
            ao.effective_lead_id::text AS effective_lead_id,
            ao.conversation_id,
            ao.lifecycle_state
       FROM attention_obligation ao
      WHERE ao.workspace_id = $1
        AND (
          ao.lifecycle_state = 'BREACHING'
          OR (
            ao.lifecycle_state = 'OPEN_SCHEDULED'
            AND ao.deadline_status = 'COMPUTED'
            AND ao.due_at IS NOT NULL
            AND ao.due_at <= ($2::timestamptz - ($3::int * interval '1 minute'))
          )
        )
      ORDER BY COALESCE(ao.due_at, ao.updated_at) ASC, ao.id ASC
      LIMIT $4`,
    [workspaceId, asOfIso, rule.thresholdMinutes, MAX_FINDINGS_PER_RULE],
  );
  return res.rows.map((row) => ({
    ruleKey: rule.ruleKey,
    targetEntityType: 'attention_obligation',
    targetEntityId: row.id,
    ...(row.effective_lead_id ? { leadId: row.effective_lead_id } : {}),
    dedupKey: buildFindingDedupKey(rule.ruleKey, 'attention_obligation', row.id),
    severity: rule.severity,
    summary: sanitizeFindingText(
      `Nghĩa vụ phản hồi hội thoại ${row.conversation_id} đang ở trạng thái ${row.lifecycle_state} vượt ngưỡng SLA (${rule.thresholdMinutes} phút).`,
    ),
    recommendedAction:
      'Ưu tiên phản hồi khách hàng ngay qua kênh gốc và rà soát phân bổ trực ca tư vấn.',
  }));
}

async function evaluateDegradedSyncSchedules(
  db: SqlExecutor,
  workspaceId: string,
  rule: WorkflowRuleConfig,
  asOfIso: string,
): Promise<WorkflowFindingDraft[]> {
  const res = await db.query<{
    connection_id: string;
    connector_id: string;
    paused: boolean;
    pause_reason: string | null;
    consecutive_failures: number;
  }>(
    `SELECT iss.connection_id::text AS connection_id,
            iss.connector_id,
            iss.paused,
            iss.pause_reason,
            iss.consecutive_failures
       FROM integration_sync_schedule iss
       JOIN source_connection sc
         ON sc.workspace_id = iss.workspace_id
        AND sc.id = iss.connection_id
      WHERE iss.workspace_id = $1
        AND sc.status = 'active'
        AND (
          iss.paused = true
          OR iss.consecutive_failures > 0
          OR (iss.enabled = true AND iss.next_run_at <= ($2::timestamptz - ($3::int * interval '1 minute')))
        )
      ORDER BY iss.updated_at ASC, iss.connection_id ASC
      LIMIT $4`,
    [workspaceId, asOfIso, rule.thresholdMinutes, MAX_FINDINGS_PER_RULE],
  );
  return res.rows.map((row) => {
    const reason = row.paused
      ? `tạm dừng (${row.pause_reason ?? 'cần xác thực lại'})`
      : row.consecutive_failures > 0
        ? `${row.consecutive_failures} lỗi liên tiếp`
        : `trễ lịch chạy quá ${rule.thresholdMinutes} phút`;
    return {
      ruleKey: rule.ruleKey,
      targetEntityType: 'sync_schedule',
      targetEntityId: row.connection_id,
      dedupKey: buildFindingDedupKey(rule.ruleKey, 'sync_schedule', row.connection_id),
      severity: rule.severity,
      summary: sanitizeFindingText(
        `Lịch đồng bộ kết nối ${row.connector_id} (${row.connection_id}) suy giảm: ${reason}.`,
      ),
      recommendedAction:
        'Kiểm tra trạng thái token/kết nối trong Integration Hub và kích hoạt đồng bộ lại sau khi khắc phục.',
    };
  });
}
