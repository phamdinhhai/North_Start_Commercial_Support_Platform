/**
 * Industry-aware phrasing helpers for AI Sales Copilot (W8-F2 / §14).
 *
 * Defaults to industry-neutral phrasing for generic & B2B workspaces so Education-only
 * wording ("trung tâm", "lịch khai giảng", "học phí", "xếp lớp") is only emitted when
 * the workspace explicitly uses an Education profile (`education_*`).
 */

export type CopilotProfileFamily = 'generic' | 'education';

export interface CopilotPhrasingTemplate {
  readonly family: CopilotProfileFamily;
  readonly draftIntro: string;
  readonly draftOutro: string;
  readonly depositLabel: string;
  readonly depositRationale: string;
  readonly pricingScheduleLabel: string;
  readonly pricingScheduleRationale: string;
  readonly assessmentLabel: string;
  readonly assessmentRationaleWithInquiry: string;
  readonly assessmentRationaleFallback: string;
  readonly clarifyLabel: string;
  readonly clarifyRationale: string;
}

const GENERIC_PHRASING: CopilotPhrasingTemplate = Object.freeze({
  family: 'generic',
  draftIntro:
    'Chào anh/chị, cảm ơn anh/chị đã quan tâm. Dưới đây là thông tin tham khảo từ tài liệu chính thức của chúng tôi:\n\n',
  draftOutro:
    '\n\nAnh/chị vui lòng phản hồi để đội ngũ tư vấn hỗ trợ chi tiết và phương án phù hợp nhất.',
  depositLabel: 'Theo sát xác nhận đơn hàng & đặt cọc',
  depositRationale:
    'Khách hàng thể hiện tín hiệu sẵn sàng chốt giao dịch hoặc hỏi quy trình xác nhận/đặt cọc.',
  pricingScheduleLabel: 'Gửi báo giá & lịch triển khai phù hợp',
  pricingScheduleRationale:
    'Khách hàng đang quan tâm hoặc còn băn khoăn về chi phí và khung thời gian phù hợp.',
  assessmentLabel: 'Đề xuất đặt lịch khảo sát & đánh giá nhu cầu',
  assessmentRationaleWithInquiry:
    'Khách hàng đã có định hướng nhu cầu nhưng cần buổi đánh giá chi tiết để đề xuất phương án phù hợp.',
  assessmentRationaleFallback:
    'Cần xác nhận hiện trạng và phạm vi nhu cầu để đề xuất phương án phù hợp.',
  clarifyLabel: 'Khai thác thêm mục tiêu, phạm vi nhu cầu và thời gian mong muốn',
  clarifyRationale:
    'Chưa đủ tín hiệu xác nhận về sản phẩm/dịch vụ, phạm vi nhu cầu hoặc thời gian phù hợp.',
});

const EDUCATION_PHRASING: CopilotPhrasingTemplate = Object.freeze({
  family: 'education',
  draftIntro:
    'Chào anh/chị, cảm ơn anh/chị đã quan tâm. Dưới đây là thông tin tham khảo từ tài liệu chính thức của trung tâm:\n\n',
  draftOutro:
    '\n\nAnh/chị vui lòng phản hồi để tư vấn viên hỗ trợ lộ trình và lịch học phù hợp nhất.',
  depositLabel: 'Theo sát xác nhận đăng ký & giữ chỗ',
  depositRationale:
    'Khách hàng thể hiện tín hiệu sẵn sàng đăng ký hoặc hỏi quy trình giữ chỗ/đặt cọc.',
  pricingScheduleLabel: 'Gửi bảng học phí & lịch khai giảng phù hợp',
  pricingScheduleRationale:
    'Khách hàng đang quan tâm hoặc còn băn khoăn về học phí và khung giờ học.',
  assessmentLabel: 'Đề xuất đặt lịch kiểm tra trình độ đầu vào',
  assessmentRationaleWithInquiry:
    'Khách hàng đã có định hướng khóa học/mục tiêu nhưng cần đánh giá trình độ để xếp lớp chính xác.',
  assessmentRationaleFallback:
    'Cần xác nhận trình độ hiện tại để đề xuất lộ trình học.',
  clarifyLabel: 'Khai thác thêm mục tiêu, trình độ và lịch học mong muốn',
  clarifyRationale:
    'Chưa đủ tín hiệu xác nhận về khóa học, trình độ hoặc thời gian học phù hợp.',
});

export function resolveCopilotProfileFamily(workspaceProfileKey?: string | null): CopilotProfileFamily {
  const normalized = workspaceProfileKey?.trim().toLowerCase() ?? '';
  if (normalized.startsWith('education')) return 'education';
  return 'generic';
}

export function getCopilotPhrasing(workspaceProfileKey?: string | null): CopilotPhrasingTemplate {
  return resolveCopilotProfileFamily(workspaceProfileKey) === 'education'
    ? EDUCATION_PHRASING
    : GENERIC_PHRASING;
}
