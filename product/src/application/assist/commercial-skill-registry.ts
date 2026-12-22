import type { AuthRole } from '../../ports/auth';

export type CommercialSkillId =
  | 'conversation_summarize'
  | 'commercial_extract'
  | 'intent_classify'
  | 'lead_qualify'
  | 'customer_context_assemble'
  | 'product_match'
  | 'knowledge_draft_reply'
  | 'followup_plan'
  | 'deal_analyze'
  | 'workitem_prioritize'
  | 'report_explain'
  | 'data_quality_inspect';

export interface CommercialSkillDefinition {
  readonly skillId: CommercialSkillId;
  readonly version: string;
  readonly displayName: string;
  readonly category: 'perception' | 'intelligence' | 'drafting' | 'operations' | 'data_quality';
  readonly description: string;
  readonly effectClass: 'R0_READ' | 'R1_PROPOSAL';
  readonly executionStatus: 'executable';
  readonly reusableAcross: readonly ('copilot' | 'agents' | 'automation')[];
  readonly allowedRoles: readonly AuthRole[];
  readonly requiredTools: readonly string[];
  readonly requiresEvidenceGate: boolean;
}

/**
 * §25 Reusable Commercial Skill Registry (12 versioned skills).
 * Shared across Universal Copilot, Durable AI Agents, and Intelligent Automation templates.
 */
export const COMMERCIAL_SKILL_REGISTRY: readonly CommercialSkillDefinition[] = Object.freeze([
  {
    skillId: 'conversation_summarize',
    version: '1.0',
    displayName: 'Tóm tắt hội thoại đa kênh',
    category: 'perception',
    description: 'Tóm tắt diễn biến hội thoại theo vai trò khách hàng/nhân viên giữ nguyên nguồn gốc receipt.',
    effectClass: 'R0_READ',
    executionStatus: 'executable',
    reusableAcross: ['copilot', 'agents', 'automation'],
    allowedRoles: ['admin', 'manager', 'sales'],
    requiredTools: ['source.read_protected_conversation'],
    requiresEvidenceGate: false,
  },
  {
    skillId: 'commercial_extract',
    version: '1.0',
    displayName: 'Trích xuất tín hiệu thương mại',
    category: 'perception',
    description: 'Trích xuất nhu cầu sản phẩm/khóa học, trình độ, lịch học, mục tiêu và băn khoăn có phân tầng Confirmed/Inferred/Unknown.',
    effectClass: 'R0_READ',
    executionStatus: 'executable',
    reusableAcross: ['copilot', 'agents', 'automation'],
    allowedRoles: ['admin', 'manager', 'sales'],
    requiredTools: ['source.read_protected_conversation'],
    requiresEvidenceGate: false,
  },
  {
    skillId: 'intent_classify',
    version: '1.0',
    displayName: 'Phân loại ý định & mức độ khẩn cấp',
    category: 'perception',
    description: 'Nhận diện ý định mua hàng, hỏi giá, khiếu nại, bảo lưu hoặc rủi ro vi phạm SLA.',
    effectClass: 'R0_READ',
    executionStatus: 'executable',
    reusableAcross: ['copilot', 'agents', 'automation'],
    allowedRoles: ['admin', 'manager', 'sales'],
    requiredTools: ['source.read_protected_conversation'],
    requiresEvidenceGate: false,
  },
  {
    skillId: 'lead_qualify',
    version: '1.0',
    displayName: 'Đánh giá & Chuẩn hóa Lead (Draft-only)',
    category: 'intelligence',
    description: 'Gợi ý trường phân loại Lead (General Sales / Education) kèm bằng chứng, không tự ghi đè trạng thái CE-1.',
    effectClass: 'R1_PROPOSAL',
    executionStatus: 'executable',
    reusableAcross: ['copilot', 'agents', 'automation'],
    allowedRoles: ['admin', 'manager', 'sales'],
    requiredTools: ['crm.read_lead_context'],
    requiresEvidenceGate: true,
  },
  {
    skillId: 'customer_context_assemble',
    version: '1.0',
    displayName: 'Tổng hợp ngữ cảnh Khách hàng 360',
    category: 'intelligence',
    description: 'Hợp nhất hồ sơ khách hàng, Lead liên kết, Báo giá, Đơn hàng W1 và lịch sử tương tác theo đúng phạm vi I-09.',
    effectClass: 'R0_READ',
    executionStatus: 'executable',
    reusableAcross: ['copilot', 'agents'],
    allowedRoles: ['admin', 'manager', 'sales'],
    requiredTools: ['crm.read_customer_360'],
    requiresEvidenceGate: false,
  },
  {
    skillId: 'product_match',
    version: '1.0',
    displayName: 'Gợi ý Sản phẩm / Khóa học từ Danh mục chuẩn',
    category: 'intelligence',
    description: 'Đối chiếu nhu cầu khách với danh mục sản phẩm & bảng giá đã phê duyệt (tuyệt đối không tự bịa giá).',
    effectClass: 'R0_READ',
    executionStatus: 'executable',
    reusableAcross: ['copilot', 'agents'],
    allowedRoles: ['admin', 'manager', 'sales'],
    requiredTools: ['kb.search_approved'],
    requiresEvidenceGate: true,
  },
  {
    skillId: 'knowledge_draft_reply',
    version: '1.0',
    displayName: 'Soạn phản hồi có trích dẫn Kho tri thức',
    category: 'drafting',
    description: 'Sinh bản nháp tiếng Việt bắt buộc đi qua Evidence Sufficiency Gate và từ chối trung thực khi thiếu căn cứ.',
    effectClass: 'R1_PROPOSAL',
    executionStatus: 'executable',
    reusableAcross: ['copilot', 'agents'],
    allowedRoles: ['admin', 'manager', 'sales'],
    requiredTools: ['kb.search_approved'],
    requiresEvidenceGate: true,
  },
  {
    skillId: 'followup_plan',
    version: '1.0',
    displayName: 'Lập kế hoạch chăm sóc & Đề xuất WorkItem',
    category: 'operations',
    description: 'Phát hiện Lead chưa có việc mở hoặc quá hạn và phát hành đề xuất WorkItem chờ phê duyệt.',
    effectClass: 'R1_PROPOSAL',
    executionStatus: 'executable',
    reusableAcross: ['copilot', 'agents', 'automation'],
    allowedRoles: ['admin', 'manager', 'sales'],
    requiredTools: ['pilot.list_authorized_leads'],
    requiresEvidenceGate: false,
  },
  {
    skillId: 'deal_analyze',
    version: '1.0',
    displayName: 'Phân tích rủi ro Deal & Báo giá chậm chuyển đổi',
    category: 'intelligence',
    description: 'Nhận diện báo giá đã chấp thuận chưa chuyển thành đơn hàng hoặc Deal bị đình trệ.',
    effectClass: 'R0_READ',
    executionStatus: 'executable',
    reusableAcross: ['copilot', 'agents', 'automation'],
    allowedRoles: ['admin', 'manager', 'sales'],
    requiredTools: ['crm.read_customer_360'],
    requiresEvidenceGate: false,
  },
  {
    skillId: 'workitem_prioritize',
    version: '1.0',
    displayName: 'Ưu tiên công việc hằng ngày (Daily Work Center)',
    category: 'operations',
    description: 'Xếp hạng công việc quá hạn, bàn giao chờ nhận và khách hàng cần ưu tiên theo SLA.',
    effectClass: 'R0_READ',
    executionStatus: 'executable',
    reusableAcross: ['copilot', 'agents'],
    allowedRoles: ['admin', 'manager', 'sales'],
    requiredTools: ['pilot.list_authorized_leads'],
    requiresEvidenceGate: false,
  },
  {
    skillId: 'report_explain',
    version: '1.0',
    displayName: 'Giải thích báo cáo thương mại & quảng cáo',
    category: 'intelligence',
    description: 'Trả lời câu hỏi về phễu chuyển đổi, hiệu suất Ads và doanh thu dựa trên truy vấn xác định.',
    effectClass: 'R0_READ',
    executionStatus: 'executable',
    reusableAcross: ['copilot', 'agents'],
    allowedRoles: ['admin', 'manager', 'sales', 'viewer'],
    requiredTools: ['ops.read_manager_exceptions'],
    requiresEvidenceGate: false,
  },
  {
    skillId: 'data_quality_inspect',
    version: '1.0',
    displayName: 'Kiểm tra chất lượng tri thức & đồng bộ nguồn',
    category: 'data_quality',
    description: 'Phát hiện tài liệu KB nháp/sắp hết hạn, dữ liệu trùng lặp hoặc luồng đồng bộ kết nối suy giảm.',
    effectClass: 'R1_PROPOSAL',
    executionStatus: 'executable',
    reusableAcross: ['copilot', 'agents', 'automation'],
    allowedRoles: ['admin', 'manager'],
    requiredTools: ['assist.draft_kb_steward_proposal'],
    requiresEvidenceGate: false,
  },
]);

export function listSkillsForRole(role: AuthRole): readonly CommercialSkillDefinition[] {
  return Object.freeze(COMMERCIAL_SKILL_REGISTRY.filter((s) => s.allowedRoles.includes(role)));
}

const SKILL_KEYWORDS: Readonly<Record<CommercialSkillId, readonly string[]>> = Object.freeze({
  conversation_summarize: ['hội thoại', 'tin nhắn', 'inbox', 'chat', 'pancake', 'conversation', 'message', 'tóm tắt'],
  commercial_extract: ['nhu cầu', 'khóa học', 'sản phẩm', 'trích xuất', 'intent', 'ngân sách', 'lịch học'],
  intent_classify: ['ý định', 'khẩn cấp', 'khiếu nại', 'bảo lưu', 'sla', 'mua hàng', 'hỏi giá'],
  lead_qualify: ['lead', 'đủ điều kiện', 'qualify', 'tiềm năng', 'chấm điểm', 'ứng viên'],
  customer_context_assemble: ['khách hàng', 'customer', '360', 'hồ sơ', 'lịch sử mua', 'đơn hàng', 'báo giá'],
  product_match: ['sản phẩm', 'khóa học', 'bảng giá', 'học phí', 'chính sách', 'tư vấn', 'product', 'price', 'tuition'],
  knowledge_draft_reply: ['soạn', 'trả lời', 'phản hồi', 'draft', 'reply', 'mẫu tin', 'chính sách', 'hoàn tiền', 'refund', 'kb', 'tri thức'],
  followup_plan: ['chăm sóc', 'follow', 'gọi lại', 'workitem', 'công việc', 'quá hạn', 'hẹn'],
  deal_analyze: ['deal', 'báo giá', 'quote', 'chuyển đổi', 'pipeline', 'chốt đơn', 'rủi ro'],
  workitem_prioritize: ['ưu tiên', 'hàng đợi', 'queue', 'hôm nay', 'sla', 'công việc', 'bàn giao'],
  report_explain: ['báo cáo', 'doanh thu', 'revenue', 'ads', 'quảng cáo', 'chi phí', 'spend', 'roas', 'cpl', 'meta', 'tiktok', 'campaign', 'phễu'],
  data_quality_inspect: ['chất lượng', 'đồng bộ', 'sync', 'thiếu dữ liệu', 'trùng', 'partial', 'stale', 'quality', 'kb nháp'],
});

/**
 * Dynamic task-aware skill selector: ranks role-authorized skills by Vietnamese/English
 * domain keyword overlap so Core Brain loads only the top relevant skill procedures.
 */
export function selectRelevantSkillsForTask(
  question: string,
  role: AuthRole,
  maxSkills = 3,
): readonly CommercialSkillDefinition[] {
  const authorized = listSkillsForRole(role);
  const normalized = question.toLowerCase();
  const scored = authorized.map((skill) => {
    const kws = SKILL_KEYWORDS[skill.skillId] ?? [];
    let score = 0;
    for (const kw of kws) {
      if (normalized.includes(kw)) score += kw.length >= 6 ? 2 : 1;
    }
    return { skill, score };
  });
  const matched = scored.filter((s) => s.score > 0).sort((a, b) => b.score - a.score);
  if (matched.length === 0) {
    return Object.freeze(authorized.slice(0, Math.max(1, Math.min(maxSkills, 3))));
  }
  return Object.freeze(matched.slice(0, Math.max(1, Math.min(maxSkills, 4))).map((m) => m.skill));
}
