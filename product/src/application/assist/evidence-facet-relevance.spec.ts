import { describe, expect, it } from 'vitest';
import { evaluateEvidenceSufficiency } from './evidence-sufficiency-gate';

function status(rawQuery: string, title: string, snippet: string) {
  return evaluateEvidenceSufficiency({
    rawQuery, expectedSynthetic: true, nowMs: 0,
    candidates: [{
      title, snippet, documentId: 'fixture', revisionNumber: 1,
      approvalStatus: 'approved', status: 'active', isSynthetic: true,
    }],
  }).status;
}

describe('evidence relevance beyond the matching product name', () => {
  it.each([
    ['Gói Tern Stock có chức năng ghép bộ linh kiện tự động không?', 'INSUFFICIENT_EVIDENCE'],
    ['Gói Tern Stock tính tiền mỗi tháng hết mấy triệu?', 'SUFFICIENT_APPROVED'],
    ['Đăng ký Tern Stock thì tiền cước mỗi tháng là bao nhiêu?', 'SUFFICIENT_APPROVED'],
  ])('requires evidence of the requested subject for %s', (query, expected) => {
    expect(status(query, 'Gói Tern Stock — Bảng giá', 'Gói Tern Stock có mức cước 2.500.000 VND/tháng.'))
      .toBe(expected);
  });

  it('recognizes a tier described with its class classifier', () => {
    expect(status('Khóa Thiết Kế Cobalt lớp tiêu chuẩn đóng bao nhiêu tiền?',
      'Khóa Thiết Kế Cobalt Tiêu chuẩn — Biểu phí',
      'Khóa Thiết Kế Cobalt Tiêu chuẩn có học phí 4.800.000 VND.'))
      .toBe('SUFFICIENT_APPROVED');
  });

  it('requires an exact named payment method while allowing open-ended method questions', () => {
    const snippet = 'Tern Stock hỗ trợ thanh toán qua chuyển khoản ngân hàng hoặc thẻ tín dụng.';
    expect(status('Tern Stock thanh toán bằng phương thức nào tiện nhất?', 'Chính sách thanh toán', snippet))
      .toBe('SUFFICIENT_APPROVED');
    expect(status('Tern Stock thanh toán bằng Bitcoin có được không?', 'Chính sách thanh toán', snippet))
      .toBe('INSUFFICIENT_EVIDENCE');
  });
});
