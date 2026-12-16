import { describe, expect, it } from 'vitest';
import { evaluateEvidenceSufficiency, type EvidenceCandidate } from './evidence-sufficiency-gate';

describe('payment method evidence', () => {
  const tuition: EvidenceCandidate = {
    documentId: 'tuition', revisionNumber: 1, title: 'Học phí khóa JLPT N4',
    snippet: 'Học phí JLPT N4 là 6.200.000đ. Học viên chia làm 2 đợt thanh toán.',
    approvalStatus: 'approved', status: 'active', isSynthetic: true,
  };
  const transfer: EvidenceCandidate = {
    ...tuition, documentId: 'transfer', title: 'Thanh toán học phí JLPT N4',
    snippet: 'Học viên thanh toán học phí JLPT N4 qua chuyển khoản ngân hàng.',
  };
  const qr: EvidenceCandidate = {
    ...tuition, documentId: 'qr', title: 'Thanh toán học phí JLPT N4',
    snippet: 'Học viên thanh toán qua Ví Sao cho học phí JLPT N4.',
  };
  const decide = (rawQuery: string, candidates: EvidenceCandidate[]) =>
    evaluateEvidenceSufficiency({ rawQuery, candidates, expectedSynthetic: true, nowMs: 0 });

  it.each(['Bitcoin thanh toán học phí', 'Ví Sao thanh toán học phí',
    'Học phí JLPT N4 thanh toán bằng thẻ nội địa được không?',
    'Học phí JLPT N4 thanh toán qua Ví Sao hoặc thẻ nội địa?'])(
    'abstains when approved sources do not cover the requested option: %s', query => {
      expect(decide(query, [tuition, transfer])).toMatchObject({
        status: 'INSUFFICIENT_EVIDENCE', accepted: [], humanEscalationRequired: true,
      });
    });

  it('accepts the explicitly documented option and excludes unrelated price evidence', () => {
    expect(decide('Học phí JLPT N4 thanh toán qua chuyển khoản ngân hàng không?', [tuition, transfer]))
      .toMatchObject({status: 'SUFFICIENT_APPROVED', accepted: [transfer]});
    expect(decide('Học phí JLPT N4 thanh toán qua Ví Sao không?', [tuition, qr]))
      .toMatchObject({status: 'SUFFICIENT_APPROVED', accepted: [qr]});
  });

  it('does not treat a provider mention outside the payment clause as evidence', () => {
    const mentionsWallet = { ...transfer, snippet: transfer.snippet + ' Sự kiện tháng này do Ví Sao tài trợ.' };
    expect(decide('Học phí JLPT N4 thanh toán qua Ví Sao không?', [mentionsWallet]))
      .toMatchObject({ status: 'INSUFFICIENT_EVIDENCE', accepted: [] });
  });

  it('requires method evidence for general method questions and preserves installment questions', () => {
    expect(decide('Phương thức thanh toán học phí JLPT N4?', [tuition])).toMatchObject({
      status: 'INSUFFICIENT_EVIDENCE', accepted: [],
    });
    expect(decide('Phương thức thanh toán học phí JLPT N4?', [tuition, transfer]))
      .toMatchObject({status: 'SUFFICIENT_APPROVED', accepted: [transfer]});
    expect(decide('Học phí JLPT N4 chia 2 đợt thanh toán không?', [tuition]))
      .toMatchObject({status: 'SUFFICIENT_APPROVED', accepted: [tuition]});
  });
});

