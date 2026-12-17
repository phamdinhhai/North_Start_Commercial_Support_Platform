import { describe, expect, it } from 'vitest';
import { evaluateEvidenceSufficiency } from './evidence-sufficiency-gate';

function status(query: string, candidates: Array<{ title: string; snippet: string }>) {
  return evaluateEvidenceSufficiency({
    rawQuery: query,
    expectedSynthetic: true,
    nowMs: Date.parse('2026-12-17T06:00:00.000Z'),
    candidates: candidates.map((candidate, index) => ({
      ...candidate,
      documentId: String(index),
      revisionNumber: 1,
      approvalStatus: 'approved',
      status: 'active',
      isSynthetic: true,
    })),
  }).status;
}

describe('OD-06 stratified contradiction cases', () => {
  it('blocks conflicting payment methods', () => {
    expect(status('Phuong thuc thanh toan goi Cloud Backup Lite la gi?', [
      { title: 'Cloud Backup Lite - Phuong thuc thanh toan (Ban A)', snippet: 'Phuong thuc thanh toan goi Cloud Backup Lite: chuyen khoan ngan hang.' },
      { title: 'Cloud Backup Lite - Phuong thuc thanh toan (Ban B)', snippet: 'Phuong thuc thanh toan goi Cloud Backup Lite: the ghi no noi dia.' },
    ])).toBe('CONTRADICTORY_EVIDENCE');
  });

  it('blocks conflicting support hours', () => {
    expect(status('What are the support hours for Helpdesk Plus?', [
      { title: 'Helpdesk Plus - Support Hours (Rev A)', snippet: 'The support hours for Helpdesk Plus are 08:00 to 17:00 on business days.' },
      { title: 'Helpdesk Plus - Support Hours (Rev B)', snippet: 'The support hours for Helpdesk Plus are 10:00 to 20:00 Monday through Saturday.' },
    ])).toBe('CONTRADICTORY_EVIDENCE');
  });
});
