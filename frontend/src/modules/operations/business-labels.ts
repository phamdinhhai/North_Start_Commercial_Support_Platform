/**
 * Shared Vietnamese business labels for Waves A–E commercial operations surfaces.
 * Enforces Impeccable `distill` & `clarify`: operators see clear commercial Vietnamese
 * rather than raw database enums or engineering tracking codes.
 */

const STATUS_LABELS: Record<string, string> = {
  // Qualification candidates
  pending_review: 'Chờ phân loại',
  confirmed_new_lead: 'Đã tạo hồ sơ Lead',
  linked_existing_lead: 'Đã liên kết Lead sẵn có',
  routed_support_case: 'Đã chuyển hỗ trợ sau bán',
  returned_for_info: 'Trả về bổ sung thông tin',
  deferred_revisit: 'Hẹn xem lại sau',
  rejected_unqualified: 'Chưa đạt tiêu chuẩn',
  // Intent classes
  sales_inquiry: 'Tư vấn mua hàng',
  support: 'Hỗ trợ sau bán',
  order_follow_up: 'Theo dõi đơn hàng',
  repeat_inquiry: 'Nhu cầu tái mua',
  spam: 'Tin rác / Không phù hợp',
  unknown: 'Chưa rõ nhu cầu',
  // Lead Pool & Assignment
  assigned: 'Đang phụ trách',
  reminder_sent: 'Đã nhắc hạn chăm sóc',
  grace_period: 'Trong thời gian gia hạn',
  protected: 'Đang bảo vệ lịch hẹn',
  in_pool: 'Trong kho Lead chung',
  accepted: 'Đã tiếp nhận',
  reassigned: 'Đã chuyển phụ trách',
  returned_to_pool: 'Đã thu hồi về kho chung',
  offboarding_transfer: 'Bàn giao khi nghỉ việc',
  // Handoff lifecycle
  proposed: 'Đã đề xuất bàn giao',
  info_requested: 'Yêu cầu bổ sung thông tin',
  rejected: 'Từ chối',
  returned: 'Đã trả lại',
  expired: 'Quá hạn tiếp nhận',
  // Nurture
  delayed_demand: 'Nhu cầu trì hoãn',
  revisit_scheduled: 'Đã hẹn liên hệ lại',
  nurture_active: 'Đang nuôi dưỡng',
  paused: 'Tạm dừng',
  stopped_reply: 'Đã dừng · Khách đã phản hồi',
  stopped_won: 'Đã dừng · Khách đã mua hàng',
  stopped_complaint: 'Đã dừng · Có khiếu nại mở',
  stopped_opt_out: 'Đã dừng · Khách từ chối nhận tin',
  // Onboarding & Service Cases
  pending_ack: 'Chờ xác nhận tiếp nhận',
  in_progress: 'Đang xử lý',
  completed: 'Hoàn tất',
  blocked: 'Đang vướng mắc',
  pending: 'Chưa thực hiện',
  new: 'Mới tiếp nhận',
  waiting_customer: 'Chờ khách phản hồi',
  waiting_internal: 'Chờ nội bộ xử lý',
  escalated: 'Đã leo thang xử lý',
  resolved: 'Đã giải quyết',
  closed: 'Đã đóng',
  reopened: 'Mở lại xử lý',
  // Retention health & severity
  healthy: 'Ổn định',
  watch: 'Cần theo dõi',
  at_risk: 'Có rủi ro',
  low: 'Thấp',
  normal: 'Bình thường',
  high: 'Cao',
  critical: 'Khẩn cấp',
  warning: 'Cảnh báo',
  info: 'Thông tin',
  // Exceptions & Workflows
  open: 'Đang mở',
  deferred: 'Đang tạm hoãn',
  running: 'Đang chạy',
  waiting: 'Đang chờ',
  cancelled: 'Đã hủy',
  compensated: 'Đã hoàn tác',
  returned_rework: 'Trả về làm lại',
  // Quotes, orders & ads statuses
  draft: 'Bản nháp',
  issued: 'Đã phát hành',
  converted: 'Đã chuyển đơn hàng',
  paid: 'Đã thanh toán',
  partially_paid: 'Thanh toán một phần',
  ACTIVE: 'Đang chạy',
  PAUSED: 'Tạm dừng',
  ARCHIVED: 'Đã lưu trữ',
  round_robin: 'Chia xoay vòng',
  lowest_load: 'Ưu tiên người ít việc nhất',
  manager_order: 'Theo thứ tự quản lý',
  // Consent & Resource scopes
  granted: 'Đã đồng ý',
  opted_out: 'Đã từ chối',
  operator: 'Vận hành',
  lead_owner: 'Phụ trách Lead',
  supervisor: 'Giám sát',
  page: 'Trang hội thoại',
  branch: 'Chi nhánh',
  team: 'Đội nhóm',
  ad_account: 'Tài khoản quảng cáo',
};

const ENTITY_LABELS: Record<string, string> = {
  lead: 'Hồ sơ Lead',
  crm_deal: 'Cơ hội bán hàng',
  crm_quote: 'Báo giá',
  crm_order: 'Đơn hàng',
  crm_identity_candidate: 'Đề xuất định danh',
};

const SUPPRESSION_LABELS: Record<string, string> = {
  OPEN_SERVICE_CASE_SUPPRESSES_SALES_PUSH: 'Khách đang có hồ sơ hỗ trợ mở — tự động tạm dừng chào bán',
  REOPENED_SERVICE_CASE_SUPPRESSES_SALES_PUSH: 'Hồ sơ hỗ trợ vừa được mở lại — tự động tạm dừng chào bán',
  CUSTOMER_OPTED_OUT_SALES_MARKETING: 'Khách hàng đã từ chối nhận tin tiếp thị / chào bán',
  OPEN_SERVICE_CASE_SUPPRESSION: 'Khách đang có hồ sơ hỗ trợ mở — tự động tạm dừng chào bán',
};

const SOURCE_KIND_LABELS: Record<string, string> = {
  assignment: 'Bàn giao / phân công',
  sla: 'Cam kết thời gian phản hồi',
  identity: 'Trùng lặp định danh',
  payment: 'Chứng từ thanh toán',
  source_sync: 'Đồng bộ nguồn dữ liệu',
  onboarding: 'Triển khai sau bán',
  workflow: 'Quy trình vận hành',
};

const CHANNEL_LABELS: Record<string, string> = {
  all: 'Tất cả kênh',
  phone: 'Điện thoại',
  email: 'Email',
  facebook: 'Facebook',
  tiktok: 'TikTok',
  zalo: 'Zalo',
  sms: 'SMS',
  ai: 'Trợ lý AI',
};

const PURPOSE_LABELS: Record<string, string> = {
  marketing: 'Tiếp thị & ưu đãi',
  sales_outreach: 'Tư vấn bán hàng',
  service_support: 'Hỗ trợ dịch vụ',
  ai_processing: 'Xử lý AI nội bộ',
  ai_training: 'Huấn luyện mô hình AI',
};

const ROLE_LABELS: Record<string, string> = {
  admin: 'Quản trị viên',
  manager: 'Quản lý',
  sales: 'Kinh doanh',
  viewer: 'Người xem',
};

export const labelStatus = (code: string): string => STATUS_LABELS[code] ?? code;
export const labelEntity = (code: string): string => ENTITY_LABELS[code] ?? code;
export const labelSuppression = (code: string): string => SUPPRESSION_LABELS[code] ?? code;
export const labelExceptionSource = (code: string): string => SOURCE_KIND_LABELS[code] ?? code;
export const labelChannel = (code: string): string => CHANNEL_LABELS[code] ?? code;
export const labelPurpose = (code: string): string => PURPOSE_LABELS[code] ?? code;
export const labelRole = (code: string): string => ROLE_LABELS[code] ?? code;
