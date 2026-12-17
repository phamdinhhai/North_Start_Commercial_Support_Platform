import { describe, expect, it } from 'vitest';
import { evaluateEvidenceSufficiency } from './evidence-sufficiency-gate';

function status(question: string, titles: string[], snippets: string[]) {
  return evaluateEvidenceSufficiency({
    rawQuery: question,
    expectedSynthetic: true,
    nowMs: Date.parse('2026-12-17T00:00:00Z'),
    candidates: titles.map((title, index) => ({
      title, snippet: snippets[index], documentId: String(index), revisionNumber: 1,
      approvalStatus: 'approved', status: 'active', isSynthetic: true,
    })),
  }).status;
}

describe('scoped contradictions in approved evidence', () => {
  it('treats numbered price documents for the same entity as comparable', () => {
    expect(status('Giá gói Quartz CRM theo USD bao nhiêu?', [
      'Quartz CRM — Bảng phí USD 1', 'Quartz CRM — Bảng phí USD 2',
    ], ['Quartz CRM có giá 120.50 USD/tháng.', 'Quartz CRM có giá 158.50 USD/tháng.']))
      .toBe('CONTRADICTORY_EVIDENCE');
  });

  it('keeps numbered products distinct even with numbered price documents', () => {
    expect(status('Giá gói Quartz CRM 1 bao nhiêu?', [
      'Quartz CRM 1 — Bảng phí 1', 'Quartz CRM 2 — Bảng phí 2',
    ], ['Quartz CRM 1 có giá 120 USD.', 'Quartz CRM 2 có giá 158 USD.']))
      .toBe('SUFFICIENT_APPROVED');
  });

  it.each([
    ['thứ Ba và thứ Năm', 'CONTRADICTORY_EVIDENCE'],
    ['thứ Tư và thứ Hai', 'SUFFICIENT_APPROVED'],
  ])('compares complete weekday sets independent of order (%s)', (alternate, expected) => {
    expect(status('Phiên hỗ trợ triển khai Quartz CRM diễn ra vào thứ mấy?', [
      'Quartz CRM — Lịch triển khai A', 'Quartz CRM — Lịch triển khai B',
    ], [
      'Quartz CRM tổ chức phiên hỗ trợ triển khai vào thứ Hai và thứ Tư hàng tuần.',
      `Quartz CRM tổ chức phiên hỗ trợ triển khai vào ${alternate} hàng tuần.`,
    ])).toBe(expected);
  });

  it('keeps recurring schedules for different shifts distinct', () => {
    expect(status('Lịch học của Khóa Thiết Kế Quartz diễn ra vào thứ mấy?', [
      'Khóa Thiết Kế Quartz — Lịch học A', 'Khóa Thiết Kế Quartz — Lịch học B',
    ], [
      'Khóa Thiết Kế Quartz học buổi tối vào thứ Hai và thứ Tư hàng tuần.',
      'Khóa Thiết Kế Quartz học buổi sáng vào thứ Ba và thứ Năm hàng tuần.',
    ])).toBe('SUFFICIENT_APPROVED');
  });

  it.each([
    ['buổi tối từ 18h00 đến 20h00', 'CONTRADICTORY_EVIDENCE'],
    ['buổi tối từ 19:00 đến 21:00', 'SUFFICIENT_APPROVED'],
    ['buổi sáng từ 08h00 đến 10h00', 'SUFFICIENT_APPROVED'],
  ])('compares equivalent clock formats within the same shift (%s)', (alternate, expected) => {
    expect(status('Khung giờ học của Khóa Thiết Kế Quartz là mấy giờ?', [
      'Khóa Thiết Kế Quartz — Lịch học A', 'Khóa Thiết Kế Quartz — Lịch học B',
    ], [
      'Khóa Thiết Kế Quartz học buổi tối từ 19h00 đến 21h00.',
      `Khóa Thiết Kế Quartz học ${alternate}.`,
    ])).toBe(expected);
  });
});
