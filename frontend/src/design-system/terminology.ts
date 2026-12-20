/**
 * Centralized Vietnamese Business Terminology Dictionary (CONTROLLED-PILOT-02 §20, §42).
 * Translates canonical system enums into consistent business Vietnamese without mutating
 * underlying domain/API identifiers or collapsing UNKNOWN into zero.
 */

export type SemanticTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger';

export type UnavailableStateKind =
  | 'no_records'
  | 'not_configured'
  | 'not_connected'
  | 'not_synced'
  | 'incomplete_data'
  | 'temporarily_unavailable'
  | 'insufficient_evidence'
  | 'revenue_unknown'
  | 'sla_disabled'
  | 'feature_disabled'
  | 'permission_restricted'
  | 'unassigned'
  | 'unknown';

const LEAD_STATUS_LABELS: Readonly<Record<string, { readonly label: string; readonly tone: SemanticTone }>> = {
  new: { label: 'Mới tiếp nhận', tone: 'info' },
  accepted: { label: 'Đã tiếp nhận', tone: 'info' },
  contacting: { label: 'Đang liên hệ', tone: 'info' },
  qualified: { label: 'Đủ điều kiện', tone: 'success' },
  followup: { label: 'Đang chăm sóc', tone: 'warning' },
  follow_up: { label: 'Đang chăm sóc', tone: 'warning' },
  proposal: { label: 'Đã gửi đề xuất', tone: 'info' },
  negotiation: { label: 'Đang thương lượng', tone: 'warning' },
  won: { label: 'Thành công', tone: 'success' },
  lost: { label: 'Không thành công', tone: 'danger' },
  closed: { label: 'Đã đóng', tone: 'neutral' },
  archived: { label: 'Đã lưu trữ', tone: 'neutral' },
  unqualified: { label: 'Chưa phù hợp', tone: 'neutral' },
};

const WORK_ITEM_STATUS_LABELS: Readonly<Record<string, { readonly label: string; readonly tone: SemanticTone }>> = {
  pending: { label: 'Chờ tiếp nhận', tone: 'warning' },
  proposed: { label: 'Chờ tiếp nhận', tone: 'warning' },
  awaiting_acceptance: { label: 'Chờ tiếp nhận', tone: 'warning' },
  accepted: { label: 'Đã tiếp nhận', tone: 'info' },
  open: { label: 'Đang thực hiện', tone: 'info' },
  in_progress: { label: 'Đang thực hiện', tone: 'info' },
  completed: { label: 'Đã hoàn thành', tone: 'success' },
  done: { label: 'Đã hoàn thành', tone: 'success' },
  overdue: { label: 'Quá hạn', tone: 'danger' },
  rescheduled: { label: 'Đã dời lịch', tone: 'warning' },
  cancelled: { label: 'Đã hủy', tone: 'neutral' },
  expired: { label: 'Hết hạn', tone: 'danger' },
};

const OUTCOME_LABELS: Readonly<Record<string, { readonly label: string; readonly tone: SemanticTone }>> = {
  won: { label: 'Thành công', tone: 'success' },
  enrolled: { label: 'Đã ghi danh', tone: 'success' },
  lost: { label: 'Không thành công', tone: 'danger' },
  cancelled: { label: 'Đã hủy', tone: 'neutral' },
  deferred: { label: 'Tạm hoãn', tone: 'warning' },
};

const ROLE_LABELS: Readonly<Record<string, string>> = {
  admin: 'Quản trị viên',
  manager: 'Quản lý',
  sales: 'Nhân viên kinh doanh',
  viewer: 'Người xem',
};

const UNAVAILABLE_LABELS: Readonly<Record<UnavailableStateKind, string>> = {
  no_records: 'Chưa có dữ liệu',
  not_configured: 'Chưa cấu hình',
  not_connected: 'Chưa có kết nối',
  not_synced: 'Chưa đồng bộ',
  incomplete_data: 'Dữ liệu chưa đầy đủ',
  temporarily_unavailable: 'Tạm thời chưa khả dụng',
  insufficient_evidence: 'Chưa đủ bằng chứng',
  revenue_unknown: 'Chưa đủ dữ liệu xác minh',
  sla_disabled: 'Chưa bật theo dõi SLA',
  feature_disabled: 'Chưa kích hoạt',
  permission_restricted: 'Giới hạn theo quyền truy cập',
  unassigned: 'Chưa phân công',
  unknown: 'Chưa xác định',
};

const DEFAULT_STAGE_LABELS: Readonly<Record<string, string>> = {
  new_inquiry: 'Tiếp nhận mới',
  'new inquiry': 'Tiếp nhận mới',
  qualified: 'Đủ điều kiện tư vấn',
  proposal_sent: 'Đã gửi đề xuất',
  'proposal sent': 'Đã gửi đề xuất',
  negotiation: 'Đang thương lượng',
  won: 'Chốt thành công',
  won_claimed: 'Chốt thành công (Chờ đối soát)',
  'won (claimed)': 'Chốt thành công (Chờ đối soát)',
  lost: 'Không thành công',
  lost_closed: 'Không thành công',
  'lost / closed': 'Không thành công',
};

const DEFAULT_FIELD_LABELS: Readonly<Record<string, string>> = {
  'expected budget': 'Ngân sách dự kiến',
  expected_budget: 'Ngân sách dự kiến',
  'decision timeline': 'Thời điểm dự kiến quyết định',
  decision_timeline: 'Thời điểm dự kiến quyết định',
};

const REPORT_PERSPECTIVE_TITLES: Readonly<Record<string, { readonly title: string; readonly subtitle: string }>> = {
  funnel_conversion: {
    title: 'Tỷ lệ chuyển đổi',
    subtitle: 'Tỷ lệ hồ sơ đi qua từng giai đoạn trong nhóm cùng kỳ tiếp nhận',
  },
  funnel_status: {
    title: 'Phân bổ theo giai đoạn',
    subtitle: 'Số lượng cơ hội đang xử lý, tạm hoãn và đã hủy ở từng bước',
  },
  status_occurrence: {
    title: 'Biến động trạng thái',
    subtitle: 'Số lượt chuyển giai đoạn phát sinh thực tế trong kỳ báo cáo',
  },
  remaining_status: {
    title: 'Cơ hội còn mở',
    subtitle: 'Ảnh chụp hiện tại các cơ hội chưa kết thúc và cảnh báo chậm xử lý',
  },
};

const UUID_INLINE_RE = /\s*\([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\)/gi;
const UUID_EXACT_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function norm(value: string | null | undefined): string {
  return (value ?? '').trim().toLowerCase().replace(/[\s-]+/g, '_');
}

export function formatLeadStatus(status: string | null | undefined): { readonly label: string; readonly tone: SemanticTone } {
  const key = norm(status);
  return LEAD_STATUS_LABELS[key] ?? { label: status?.trim() || UNAVAILABLE_LABELS.unknown, tone: 'neutral' };
}

export function formatWorkItemStatus(status: string | null | undefined): { readonly label: string; readonly tone: SemanticTone } {
  const key = norm(status);
  return WORK_ITEM_STATUS_LABELS[key] ?? { label: status?.trim() || UNAVAILABLE_LABELS.unknown, tone: 'neutral' };
}

export function formatOutcomeLabel(value: string | null | undefined): { readonly label: string; readonly tone: SemanticTone } {
  const key = norm(value);
  return OUTCOME_LABELS[key] ?? { label: value?.trim() || UNAVAILABLE_LABELS.unknown, tone: 'neutral' };
}

export function formatRoleLabel(role: string | null | undefined): string {
  return ROLE_LABELS[norm(role)] ?? 'Thành viên';
}

export function formatUnavailableState(kind: UnavailableStateKind): string {
  return UNAVAILABLE_LABELS[kind];
}

export function formatStageLabel(stageKeyOrName: string | null | undefined): string {
  const raw = (stageKeyOrName ?? '').trim();
  if (!raw) return UNAVAILABLE_LABELS.unknown;
  return DEFAULT_STAGE_LABELS[raw.toLowerCase()] ?? DEFAULT_STAGE_LABELS[norm(raw)] ?? raw;
}

export function formatDefaultFieldLabel(labelOrKey: string | null | undefined, key?: string | null): string {
  const raw = (labelOrKey ?? '').trim();
  if (raw) {
    return DEFAULT_FIELD_LABELS[raw.toLowerCase()] ?? raw;
  }
  const rawKey = (key ?? '').trim();
  if (rawKey) {
    return DEFAULT_FIELD_LABELS[rawKey.toLowerCase()] ?? DEFAULT_FIELD_LABELS[norm(rawKey)] ?? rawKey;
  }
  return UNAVAILABLE_LABELS.unknown;
}

export function formatReportPerspective(key: keyof typeof REPORT_PERSPECTIVE_TITLES) {
  return REPORT_PERSPECTIVE_TITLES[key];
}

export function stripInlineUuid(text: string | null | undefined): string {
  return (text ?? '').replace(UUID_INLINE_RE, '').replace(/\s{2,}/g, ' ').trim();
}

export function isRawUuid(value: string | null | undefined): boolean {
  return UUID_EXACT_RE.test((value ?? '').trim());
}

export function formatShortCode(id: string | null | undefined): string {
  const clean = (id ?? '').trim();
  if (!clean) return '—';
  if (clean.length <= 10) return clean;
  if (/^[a-z]{2,8}_/i.test(clean) && !UUID_EXACT_RE.test(clean)) {
    return `#…${clean.slice(-8)}`;
  }
  return `#${clean.slice(0, 8)}`;
}

export function formatPipelineName(name: string | null | undefined): string {
  const raw = (name ?? '').trim();
  if (!raw) return 'Quy trình bán hàng chuẩn';
  if (/^standard sales pipeline$/i.test(raw)) return 'Quy trình bán hàng chuẩn';
  return raw;
}

export function formatStageAgeVi(days: number | null | undefined): string {
  if (typeof days !== 'number' || !Number.isFinite(days) || days < 0) return UNAVAILABLE_LABELS.unknown;
  if (days < 1 / 24) {
    const mins = Math.round(days * 24 * 60);
    return mins <= 1 ? 'vừa chuyển' : `${mins} phút`;
  }
  if (days < 1) {
    const hours = Math.max(1, Math.round(days * 24));
    return `${hours} giờ`;
  }
  const wholeDays = Math.floor(days);
  const remHours = Math.round((days - wholeDays) * 24);
  if (wholeDays < 3 && remHours > 0 && remHours < 24) {
    return `${wholeDays} ngày ${remHours} giờ`;
  }
  return `${Math.round(days)} ngày`;
}
