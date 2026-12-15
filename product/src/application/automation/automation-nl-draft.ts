import { WorkflowAutomationError } from '../../ports/workflow-automation';
import type { WorkflowRuleKey, WorkflowSeverity } from '../../domain/automation/workflow-automation';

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
