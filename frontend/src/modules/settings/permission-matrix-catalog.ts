export const CAPABILITY_DOMAINS: readonly {
  readonly domain: string;
  readonly items: readonly { readonly cap: string; readonly label: string }[];
}[] = [
  {
    domain: 'Tổ chức & Bảo mật',
    items: [
      { cap: 'workspace:admin', label: 'Quản trị không gian' },
      { cap: 'membership:manage', label: 'Quản lý thành viên & mời' },
      { cap: 'org:manage', label: 'Cơ cấu tổ chức & ủy quyền' },
      { cap: 'kill_switch:manage', label: 'Nút dừng khẩn cấp' },
      { cap: 'data:export_delete', label: 'Xuất & xóa dữ liệu' },
    ],
  },
  {
    domain: 'Khách hàng & Kinh doanh',
    items: [
      { cap: 'crm:lead_read_workspace', label: 'Xem Lead toàn công ty' },
      { cap: 'crm:lead_write', label: 'Tạo & cập nhật Lead' },
      { cap: 'crm:lead_reclaim', label: 'Thu hồi Lead quá hạn' },
      { cap: 'sales:quote_order_write', label: 'Tạo báo giá & đơn hàng' },
      { cap: 'sales:discount_approve', label: 'Duyệt vượt trần chiết khấu' },
    ],
  },
  {
    domain: 'Doanh thu & Kế toán',
    items: [
      { cap: 'revenue:read', label: 'Xem sổ doanh thu' },
      { cap: 'revenue:payment_record', label: 'Ghi nhận thanh toán' },
      { cap: 'revenue:payment_corroborate', label: 'Đối soát sao kê thực thu' },
      { cap: 'pricing:policy_write', label: 'Cấu hình bảng giá' },
    ],
  },
  {
    domain: 'Marketing, CSKH & AI',
    items: [
      { cap: 'ads:read', label: 'Xem hiệu suất quảng cáo' },
      { cap: 'ads:optimization_manage', label: 'Tối ưu chiến dịch Ads' },
      { cap: 'inbox:manage_sla', label: 'Điều phối hội thoại & SLA' },
      { cap: 'service:case_write', label: 'Xử lý phiếu CSKH' },
      { cap: 'service:consent_manage', label: 'Quản lý đồng ý nhận tin' },
      { cap: 'ai:copilot_use', label: 'Dùng Trợ lý AI (nháp)' },
      { cap: 'ai:proposal_review', label: 'Duyệt đề xuất AI' },
      { cap: 'automation:activate', label: 'Kích hoạt tự động hóa' },
    ],
  },
];

export const APPROVAL_LABELS: Record<string, string> = {
  discount_exception: 'Ngoại lệ chiết khấu vượt trần',
  identity_merge_split: 'Gộp / tách danh tính khách hàng',
  outcome_correction: 'Hiệu chỉnh kết quả chốt đơn',
  lead_reclaim_transfer: 'Thu hồi & chuyển giao Lead',
  workflow_step: 'Bước duyệt tự động hóa',
  agent_proposal: 'Đề xuất hành động từ AI',
};
