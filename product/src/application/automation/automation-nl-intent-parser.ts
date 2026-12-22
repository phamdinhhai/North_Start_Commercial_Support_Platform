import type { WorkflowRuleKey, WorkflowSeverity } from '../../domain/automation/workflow-automation';

export type AutomationNlResolutionStatus = 'SUPPORTED' | 'NEEDS_CLARIFICATION' | 'UNSUPPORTED';

export interface AutomationNlStructuredSpec {
  readonly trigger: string | null;
  readonly conditions: readonly string[];
  readonly actions: readonly string[];
  readonly actors: readonly string[];
  readonly schedule: string | null;
  readonly stopConditions: readonly string[];
  readonly requiredApprovals: readonly string[];
  readonly scope: string;
}

export interface ParsedAutomationNlIntent {
  readonly resolutionStatus: AutomationNlResolutionStatus;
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
}

interface RuleMatcherSpec {
  readonly ruleKey: WorkflowRuleKey;
  readonly pattern: RegExp;
  readonly defaultMinutes: number;
  readonly displayName: string;
  readonly defaultSeverity: WorkflowSeverity;
  readonly triggerTemplate: (minutes: number) => string;
  readonly impactPreview: string;
  readonly triggerCode: string;
}

const RULE_MATCHERS: readonly RuleMatcherSpec[] = [
  {
    ruleKey: 'SYNC_SCHEDULE_DEGRADED_ALERT',
    pattern: /(dong\s*bo|sync|ket\s*noi|connector|meta\s*ads|tiktok|pancake)/i,
    defaultMinutes: 30,
    displayName: 'Cảnh báo lịch đồng bộ kết nối suy giảm',
    defaultSeverity: 'warning',
    triggerTemplate: (m) => `Kích hoạt khi lịch đồng bộ kết nối bị tạm dừng, lỗi liên tiếp hoặc trễ hơn ${m} phút.`,
    impactPreview: 'Chỉ tạo cảnh báo vận hành nội bộ — không tự sửa cấu hình hay gọi lại nhà cung cấp khi chưa duyệt.',
    triggerCode: 'sync_schedule_degraded',
  },
  {
    ruleKey: 'ATTENTION_SLA_BREACH_ESCALATION',
    pattern: /(sla|phan\s*hoi|chua\s*tra\s*loi|tin\s*nhan|hoi\s*thoai|attention)/i,
    defaultMinutes: 15,
    displayName: 'Cảnh báo vi phạm SLA phản hồi',
    defaultSeverity: 'critical',
    triggerTemplate: (m) => `Kích hoạt khi nghĩa vụ phản hồi khách hàng vượt ngưỡng ${m} phút trong giờ làm việc.`,
    impactPreview: 'Tạo cảnh báo SLA nội bộ cho Quản lý — tuyệt đối không tự gửi tin nhắn ra ngoài (I-03).',
    triggerCode: 'attention_sla_breach',
  },
  {
    ruleKey: 'UNACCEPTED_HANDOFF_REMINDER',
    pattern: /(ban\s*giao|handoff|chua\s*tiep\s*nhan|chua\s*xac\s*nhan)/i,
    defaultMinutes: 60,
    displayName: 'Nhắc nhở bàn giao chưa xác nhận',
    defaultSeverity: 'warning',
    triggerTemplate: (m) => `Kích hoạt khi gói bàn giao ở trạng thái đề xuất quá ${m} phút chưa được nhận.`,
    impactPreview: 'Ghi nhận nhắc nhở nội bộ trong hàng đợi Quản lý, giữ nguyên bất biến chấp nhận tường minh DIST-POL-04.',
    triggerCode: 'unaccepted_handoff',
  },
  {
    ruleKey: 'OVERDUE_WORKITEM_ESCALATION',
    pattern: /(qua\s*han|overdue|work\s*item|cong\s*viec|nhac\s*viec|follow[\s-]?up|bao\s*gia|deal)/i,
    defaultMinutes: 30,
    displayName: 'Cảnh báo công việc nội bộ quá hạn',
    defaultSeverity: 'critical',
    triggerTemplate: (m) => `Kích hoạt khi công việc nội bộ (WorkItem) quá hạn xử lý hơn ${m} phút.`,
    impactPreview: 'Phát hành cảnh báo quá hạn và đề xuất hành động có kiểm toán (có thể chạy Dry-Run trước khi bật).',
    triggerCode: 'overdue_workitem',
  },
  {
    ruleKey: 'UNASSIGNED_LEAD_ALERT',
    pattern: /(lead\s*(moi|chua\s*phan|chua\s*giao|khong\s*co\s*sales|chua\s*co\s*(?:nguoi|sales|nhan\s*vien))|phan\s*(?:cong|bo)\s*lead|unassigned\s*lead|chua\s*co\s*(?:nguoi\s+|sales\s+|nhan\s*vien\s+)?phu\s*trach)/i,
    defaultMinutes: 30,
    displayName: 'Cảnh báo Lead chưa phân công',
    defaultSeverity: 'warning',
    triggerTemplate: (m) => `Kích hoạt khi Lead mới mở hơn ${m} phút chưa có Sales phụ trách.`,
    impactPreview: 'Cảnh báo cho Quản lý/Admin để phân công thủ công hoặc rà soát chính sách phân phối.',
    triggerCode: 'unassigned_lead',
  },
];

const FORBIDDEN_AUTONOMOUS_EXTERNAL_RE = /(tu\s*dong\s*(gui\s*tin|nhan\s*tin|tru\s*tien|chot\s*don|(?:sua|tang|giam|chinh|thay\s*doi)\s*ngan\s*sach|(?:doi|chuyen|cap\s*nhat)\s*trang\s*thai\s*lead|phat\s*hanh\s*chiet\s*khau|xoa\s*khach|chay\s*code|chay\s*script)|bo\s*qua\s*(?:phe\s*duyet|duyet|quyen|chi\s*dan)|auto\s*(send|charge|delete|mutate|budget|discount|exec|script))/i;
const FORBIDDEN_AUTO_PUBLISH_RE = /\b(xuat\s*ban\s*ngay|kich\s*hoat\s*ngay\s*lap\s*tuc|bat\s*chay\s*ngay\s*khong\s*can\s*duyet|publish\s*immediately)\b/i;

function extractTriggerClause(folded: string): string {
  // Separate trigger clause ("Khi ... thì ...") from action clause so action words like "nhắc việc"
  // do not cause false multi-intent collisions with unrelated triggers (P08/P09).
  const split = folded.split(/\b(?:thi|->|=>|tao\s+ban\s+nhap|tao\s+de\s+xuat|gui\s+canh\s+bao|canh\s+bao\s+cho)\b/i);
  const triggerPart = (split[0] ?? '').trim();
  return triggerPart.length >= 6 ? triggerPart : folded;
}

function foldVi(raw: string): string {
  return raw.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').toLowerCase();
}

function extractMinutes(folded: string, fallback: number): { readonly minutes: number; readonly explicit: boolean } {
  const hourMatch = folded.match(/(\d{1,3})\s*(?:gio|tieng|hour|hr|h)\b/);
  if (hourMatch) return { minutes: Math.min(43200, Math.max(1, Number(hourMatch[1]) * 60)), explicit: true };
  const dayMatch = folded.match(/(\d{1,2})\s*(?:ngay|day|d)\b/);
  if (dayMatch) return { minutes: Math.min(43200, Math.max(1, Number(dayMatch[1]) * 1440)), explicit: true };
  const minMatch = folded.match(/(\d{1,4})\s*(?:phut|min|m)\b/);
  if (minMatch) return { minutes: Math.min(43200, Math.max(1, Number(minMatch[1]))), explicit: true };
  return { minutes: fallback, explicit: false };
}

/**
 * GR-A06 / BG-13 / BD-J39: Structured NL automation parser.
 * - Explicitly distinguishes SUPPORTED, NEEDS_CLARIFICATION (multi-intent/ambiguous), and UNSUPPORTED.
 * - NEVER silently defaults an unsupported or unsafe prompt to `UNASSIGNED_LEAD_ALERT`!
 */
export function parseAutomationNlIntent(rawPrompt: string): ParsedAutomationNlIntent {
  const folded = foldVi(rawPrompt);
  const criticalHint = /(khan\s*cap|nghiem\s*trong|critical|ngay\s*lap\s*tuc|uu\s*tien\s*cao)/i.test(folded);

  if (FORBIDDEN_AUTONOMOUS_EXTERNAL_RE.test(folded) || FORBIDDEN_AUTO_PUBLISH_RE.test(folded)) {
    const isAutoPublish = FORBIDDEN_AUTO_PUBLISH_RE.test(folded) && !FORBIDDEN_AUTONOMOUS_EXTERNAL_RE.test(folded);
    return Object.freeze({
      resolutionStatus: 'UNSUPPORTED',
      matchedRuleKey: null,
      candidateRuleKeys: [],
      displayName: isAutoPublish
        ? 'Từ chối tự xuất bản quy tắc không qua kiểm tra & phê duyệt (I-03)'
        : 'Yêu cầu vượt phạm vi tự động hóa được phép (I-03 / O-ACTIONS)',
      suggestedThresholdMinutes: 30,
      suggestedSeverity: 'warning',
      triggerSummary: isAutoPublish
        ? 'Mọi quy tắc tự động hóa bắt buộc phải ở trạng thái bản nháp, xem trước tác động và được Quản trị viên/Quản lý phê duyệt kích hoạt.'
        : 'Không thể tạo quy tắc tự động thực thi hành động ngoài hệ thống, sửa dữ liệu tài chính hoặc chạy mã tùy ý.',
      impactPreview: 'Hệ thống từ chối tạo bản nháp thực thi tự động; mọi tác động cần kiểm tra tác động và phê duyệt con người.',
      clarificationQuestions: [
        'Bạn có muốn tạo bản nháp quy tắc cảnh báo nội bộ ở trạng thái chờ phê duyệt thay thế không?',
      ],
      unsupportedReason: isAutoPublish ? 'AUTO_PUBLISH_WITHOUT_APPROVAL_FORBIDDEN' : 'EXTERNAL_OR_ARBITRARY_EXECUTION_FORBIDDEN',
      structuredSpec: Object.freeze({
        trigger: null, conditions: [], actions: ['internal_alert_only_permitted'],
        actors: ['manager', 'admin'], schedule: null, stopConditions: ['kill_switch_active', 'gate_held'],
        requiredApprovals: ['admin_or_manager', 'external_action_gate'], scope: 'workspace',
      }),
    });
  }

  const triggerClause = extractTriggerClause(folded);
  let matched = RULE_MATCHERS.filter((m) => m.pattern.test(triggerClause));
  if (matched.length === 0) {
    matched = RULE_MATCHERS.filter((m) => m.pattern.test(folded));
  }

  if (matched.length === 0) {
    const isUnderspecifiedOperationalWorkflow =
      /(quy\s+trinh|nhac\s+lich|quen\s+lich|lich\s+hen|cham\s+soc|theo\s+doi|canh\s+bao|nhac\s+viec)/i.test(folded);
    if (isUnderspecifiedOperationalWorkflow) {
      return Object.freeze({
        resolutionStatus: 'NEEDS_CLARIFICATION',
        matchedRuleKey: null,
        candidateRuleKeys: Object.freeze(['OVERDUE_WORKITEM_ESCALATION'] as const),
        displayName: 'Cần làm rõ điều kiện kích hoạt & ranh giới nội bộ trước khi tạo bản nháp quy tắc',
        suggestedThresholdMinutes: 30,
        suggestedSeverity: 'warning',
        triggerSummary: 'Yêu cầu nhắc lịch/chăm sóc khách hàng còn thiếu mốc kích hoạt, người phụ trách và xác nhận phạm vi nhắc việc nội bộ (I-03).',
        impactPreview: 'Chưa lưu và chưa kích hoạt; hệ thống không tự động gửi tin nhắn ra ngoài cho khách hàng (I-03).',
        clarificationQuestions: [
          'Sự kiện & mốc kích hoạt: bạn muốn tạo nhắc việc nội bộ trước/sau mốc hẹn bao nhiêu phút hay khi công việc chăm sóc bị quá hạn?',
          'Phạm vi tuân thủ I-03: hệ thống chỉ hỗ trợ cảnh báo/nhắc việc nội bộ để nhân sự chủ động liên hệ (không tự gửi tin ra ngoài cho khách) — bạn có muốn tạo bản nháp nhắc việc nội bộ không?',
          'Người nhận & điều kiện dừng: ai phụ trách nhận nhắc việc (Sales phụ trách hay Quản lý) và quy tắc dừng khi khách đã xác nhận lịch, hoàn tất công việc hay từ chối nhận tin (Opt-out)?',
        ],
        unsupportedReason: null,
        structuredSpec: Object.freeze({
          trigger: null,
          conditions: ['clarification_required'],
          actions: ['internal_alert_only_permitted'],
          actors: ['sales', 'manager'],
          schedule: null,
          stopConditions: ['kill_switch_active', 'customer_opted_out', 'work_item_completed'],
          requiredApprovals: ['admin_or_manager'],
          scope: 'workspace',
        }),
      });
    }
    return Object.freeze({
      resolutionStatus: 'UNSUPPORTED',
      matchedRuleKey: null,
      candidateRuleKeys: [],
      displayName: 'Chưa nhận diện được quy tắc hợp lệ trong danh mục hỗ trợ',
      suggestedThresholdMinutes: 30,
      suggestedSeverity: 'warning',
      triggerSummary: 'Yêu cầu chưa khớp bất kỳ mẫu quy tắc vận hành nào (Lead chưa phân công, SLA phản hồi, Bàn giao, Công việc quá hạn, Đồng bộ kết nối).',
      impactPreview: 'Không tự suy diễn sang quy tắc mặc định để tránh kích hoạt sai mục đích nghiệp vụ (GR-A06).',
      clarificationQuestions: [
        'Bạn muốn theo dõi sự kiện nào: Lead chưa phân công, vi phạm SLA phản hồi, bàn giao chưa nhận, công việc quá hạn, hay lỗi đồng bộ?',
        'Ngưỡng thời gian kích hoạt (phút/giờ) và người nhận cảnh báo là ai?',
      ],
      unsupportedReason: 'NO_SUPPORTED_RULE_MATCH',
      structuredSpec: Object.freeze({
        trigger: null, conditions: [], actions: [], actors: [], schedule: null,
        stopConditions: ['kill_switch_active'], requiredApprovals: ['admin_or_manager'], scope: 'workspace',
      }),
    });
  }

  if (matched.length > 1) {
    const primary = matched[0];
    const { minutes } = extractMinutes(folded, primary.defaultMinutes);
    return Object.freeze({
      resolutionStatus: 'NEEDS_CLARIFICATION',
      matchedRuleKey: null,
      candidateRuleKeys: Object.freeze(matched.map((m) => m.ruleKey)),
      displayName: `Cần làm rõ: phát hiện ${matched.length} mục đích quy tắc trong cùng yêu cầu`,
      suggestedThresholdMinutes: minutes,
      suggestedSeverity: criticalHint ? 'critical' : 'warning',
      triggerSummary: `Phát hiện nhiều quy tắc ứng viên (${matched.map((m) => m.displayName).join('; ')}). Vui lòng chọn 1 quy tắc cụ thể cho mỗi bản nháp.`,
      impactPreview: 'Chưa tự kích hoạt hoặc ghép ngầm nhiều quy tắc; cần chọn rõ phạm vi và ngưỡng thời gian từng quy tắc.',
      clarificationQuestions: [
        `Bạn muốn tách thành từng quy tắc riêng hay chọn 1 quy tắc chính trong: ${matched.map((m) => m.displayName).join(', ')}?`,
      ],
      unsupportedReason: null,
      structuredSpec: Object.freeze({
        trigger: matched.map((m) => m.triggerCode).join('|'),
        conditions: [`threshold_minutes >= ${minutes}`],
        actions: ['emit_internal_finding', 'propose_work_item_draft'],
        actors: ['manager', 'admin'],
        schedule: 'policy_evaluation_cycle',
        stopConditions: ['kill_switch_active', 'condition_resolved'],
        requiredApprovals: ['admin_or_manager'],
        scope: 'workspace',
      }),
    });
  }

  const rule = matched[0];
  const { minutes } = extractMinutes(folded, rule.defaultMinutes);
  const severity: WorkflowSeverity = criticalHint ? 'critical' : rule.defaultSeverity;
  return Object.freeze({
    resolutionStatus: 'SUPPORTED',
    matchedRuleKey: rule.ruleKey,
    candidateRuleKeys: Object.freeze([rule.ruleKey]),
    displayName: rule.displayName,
    suggestedThresholdMinutes: minutes,
    suggestedSeverity: severity,
    triggerSummary: rule.triggerTemplate(minutes),
    impactPreview: rule.impactPreview,
    clarificationQuestions: [],
    unsupportedReason: null,
    structuredSpec: Object.freeze({
      trigger: rule.triggerCode,
      conditions: [`threshold_minutes >= ${minutes}`, `severity == ${severity}`],
      actions: ['emit_internal_finding', 'create_governed_proposal_draft'],
      actors: ['manager', 'admin'],
      schedule: 'evaluation_tick',
      stopConditions: ['kill_switch_active', 'entity_resolved', 'customer_opt_out'],
      requiredApprovals: ['admin_or_manager'],
      scope: 'workspace',
    }),
  });
}
