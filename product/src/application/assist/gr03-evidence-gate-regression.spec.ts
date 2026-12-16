import { describe, expect, it } from 'vitest';
import { evaluateEvidenceSufficiency } from './evidence-sufficiency-gate';

const candidate = (title: string, snippet: string, id: string) => ({
  documentId: id, revisionNumber: 1, title, snippet, approvalStatus: 'approved', status: 'active', isSynthetic: false,
});

describe('GR03 evidence gate regressions', () => {
  it('rejects an approved operational document for a pricing question', () => {
    const result = evaluateEvidenceSufficiency({
      rawQuery: 'KAIWA Mây Đỏ học phí bao nhiêu?', expectedSynthetic: false, nowMs: Date.parse('2026-12-16T00:00:00Z'),
      candidates: [
        candidate('KAIWA Mây Đỏ · học phí', 'KAIWA Mây Đỏ học phí 2.410.000 VND', 'price'),
        candidate('KAIWA Mây Đỏ · học bù', 'KAIWA Mây Đỏ học bù 2 buổi', 'ops'),
      ],
    });
    expect(result.status).toBe('SUFFICIENT_APPROVED');
    expect(result.accepted.map((hit) => hit.documentId)).toEqual(['price']);
  });

  it('abstains when current same-entity pricing evidence conflicts', () => {
    const result = evaluateEvidenceSufficiency({
      rawQuery: 'KAIWA Mây Đỏ học phí bao nhiêu?', expectedSynthetic: false, nowMs: Date.parse('2026-12-16T00:00:00Z'),
      candidates: [
        candidate('KAIWA Mây Đỏ · học phí', 'KAIWA Mây Đỏ học phí 2.410.000 VND', 'price-a'),
        candidate('KAIWA Mây Đỏ · học phí cập nhật', 'KAIWA Mây Đỏ học phí 2.990.000 VND', 'price-b'),
      ],
    });
    expect(result.status).toBe('CONTRADICTORY_EVIDENCE');
    expect(result.accepted).toHaveLength(0);
  });
});
