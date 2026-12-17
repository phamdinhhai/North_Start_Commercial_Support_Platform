import { describe, expect, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { rankSemanticCandidates, type SemanticCandidate } from './hybrid-semantic-reranker';
import { resolveConversationQuestion } from '../assist/copilot-conversation-reference';
import { asksOfferingDuration, readOfferingDurations } from '../assist/commercial-evidence-fact';

interface ComparativeCase {
  readonly id: string;
  readonly profile: 'general_sales' | 'education';
  readonly query: string;
  readonly priorCustomerTurn?: string;
  readonly expectedId: string;
  readonly candidates: readonly SemanticCandidate[];
}

const COMPARATIVE_SUITE: readonly ComparativeCase[] = [
  {
    id: 'CMP-01', profile: 'education',
    query: 'What is the tuition fee for JLPT N4 Evening?',
    expectedId: 'doc-price',
    candidates: [
      { id: 'doc-schedule', title: 'JLPT N4 Evening — Lịch học', content: 'Lớp JLPT N4 Evening học tối thứ 2-4-6 hàng tuần.' },
      { id: 'doc-price', title: 'JLPT N4 Evening — Học phí', content: 'Học phí khóa JLPT N4 Evening là 6.200.000 VND.' },
    ],
  },
  {
    id: 'CMP-02', profile: 'general_sales',
    query: 'Delivery lead time for Orbit CRM Enterprise?',
    expectedId: 'doc-delivery',
    candidates: [
      { id: 'doc-price', title: 'Orbit CRM Enterprise — Bảng giá', content: 'Orbit CRM Enterprise giá 28.000.000 VND mỗi quý.' },
      { id: 'doc-delivery', title: 'Orbit CRM Enterprise — Triển khai', content: 'Thời gian triển khai và bàn giao Orbit CRM Enterprise là 14 ngày làm việc.' },
    ],
  },
  {
    id: 'CMP-03', profile: 'education',
    query: 'How long is the free trial for Kaiwa Pro?',
    expectedId: 'doc-trial',
    candidates: [
      { id: 'doc-price', title: 'Kaiwa Pro — Học phí', content: 'Kaiwa Pro học phí 5.400.000 VND.' },
      { id: 'doc-trial', title: 'Kaiwa Pro — Học thử', content: 'Học viên Kaiwa Pro được học thử miễn phí 2 buổi.' },
    ],
  },
  {
    id: 'CMP-04', profile: 'general_sales',
    query: 'Does Nova POS support refund or return policy?',
    expectedId: 'doc-refund',
    candidates: [
      { id: 'doc-sla', title: 'Nova POS — Cam kết SLA', content: 'Nova POS hỗ trợ kỹ thuật 24/7 trong 30 phút.' },
      { id: 'doc-refund', title: 'Nova POS — Chính sách hoàn tiền', content: 'Nova POS hỗ trợ hoàn tiền 100% và đổi trả trong 7 ngày.' },
    ],
  },
  {
    id: 'CMP-05', profile: 'education',
    priorCustomerTurn: 'Mình đang tìm hiểu khóa IELTS Academic 6.5.',
    query: 'Khóa đó học trong bao lâu ạ?',
    expectedId: 'doc-dur',
    candidates: [
      { id: 'doc-other', title: 'IELTS Foundation — Thời lượng', content: 'Thời lượng IELTS Foundation là 8 tuần.' },
      { id: 'doc-dur', title: 'IELTS Academic 6.5 — Thời lượng', content: 'IELTS Academic 6.5 kéo dài 12 tuần.' },
    ],
  },
  {
    id: 'CMP-06', profile: 'general_sales',
    query: 'Software warranty and SLA for Apex Billing?',
    expectedId: 'doc-warranty',
    candidates: [
      { id: 'doc-pay', title: 'Apex Billing — Thanh toán', content: 'Apex Billing chấp nhận chuyển khoản ngân hàng và xuất hóa đơn VAT.' },
      { id: 'doc-warranty', title: 'Apex Billing — Bảo hành', content: 'Apex Billing áp dụng bảo hành phần mềm 12 tháng và hỗ trợ kỹ thuật.' },
    ],
  },
  {
    id: 'CMP-07', profile: 'education',
    query: 'Can students reschedule or defer TOCFL B1?',
    expectedId: 'doc-defer',
    candidates: [
      { id: 'doc-enroll', title: 'TOCFL B1 — Khai giảng', content: 'TOCFL B1 khai giảng ngày 05 hàng tháng.' },
      { id: 'doc-defer', title: 'TOCFL B1 — Bảo lưu', content: 'Học viên TOCFL B1 được bảo lưu tối đa 60 ngày và đổi lịch học.' },
    ],
  },
  {
    id: 'CMP-08', profile: 'general_sales',
    priorCustomerTurn: 'We are considering Pulse Analytics Pro.',
    query: 'How long does that plan last?',
    expectedId: 'doc-plan-dur',
    candidates: [
      { id: 'doc-base', title: 'Pulse Analytics — Duration', content: 'Pulse Analytics lasts 6 months.' },
      { id: 'doc-plan-dur', title: 'Pulse Analytics Pro — Duration', content: 'Pulse Analytics Pro lasts 12 months.' },
    ],
  },
];

describe('§4 Comparative AI Retrieval & Reranking Experiment (Arms A–D; Arm E GATED OD-06)', () => {
  it('measures Arms A (lexical), B (typed facts + conversation ref), C (hybrid semantic), and D (hybrid reranked) on identical tasks', () => {
    const evalArm = (arm: 'A_lexical' | 'B_typed_conv' | 'C_hybrid_semantic' | 'D_hybrid_reranked') => {
      let passed = 0;
      const failedIds: string[] = [];
      for (const tc of COMPARATIVE_SUITE) {
        const resolvedQuery = arm === 'A_lexical'
          ? tc.query
          : (resolveConversationQuestion(tc.query, tc.priorCustomerTurn) ?? tc.query);
        if (arm === 'B_typed_conv') {
          const typedMatch = tc.candidates.find(c => asksOfferingDuration(resolvedQuery, c.title) && readOfferingDurations({ documentId: c.id, revisionNumber: 1, title: c.title, snippet: c.content }).length > 0);
          const topId = typedMatch?.id ?? rankSemanticCandidates(resolvedQuery, tc.candidates, 'lexical')[0]?.candidate.id;
          if (topId === tc.expectedId) passed += 1; else failedIds.push(tc.id);
          continue;
        }
        const mode = arm === 'A_lexical' ? 'lexical' : arm === 'C_hybrid_semantic' ? 'hybrid_semantic' : 'hybrid_reranked';
        const ranked = rankSemanticCandidates(resolvedQuery, tc.candidates, mode);
        if (ranked[0]?.candidate.id === tc.expectedId) passed += 1; else failedIds.push(tc.id);
      }
      return { passed, total: COMPARATIVE_SUITE.length, ratePct: Number(((passed / COMPARATIVE_SUITE.length) * 100).toFixed(2)), failedIds };
    };

    const report = {
      generatedAtUtc: new Date().toISOString(),
      networkInvocations: 0,
      suiteSize: COMPARATIVE_SUITE.length,
      arms: {
        A_lexical_baseline: evalArm('A_lexical'),
        B_typed_facts_and_conversation: evalArm('B_typed_conv'),
        C_hybrid_semantic_subword_concept: evalArm('C_hybrid_semantic'),
        D_hybrid_semantic_with_reranking: evalArm('D_hybrid_reranked'),
        E_model_assisted_reasoning: { status: 'GATED_PENDING_OD_06_AUTHORIZATION', networkInvocations: 0 },
      },
    };

    if (process.env.AI_COMPARATIVE_OUT_DIR) {
      mkdirSync(process.env.AI_COMPARATIVE_OUT_DIR, { recursive: true });
      writeFileSync(join(process.env.AI_COMPARATIVE_OUT_DIR, 'comparative-arms-summary.json'), JSON.stringify(report, null, 2));
    }

    expect(report.arms.D_hybrid_semantic_with_reranking.passed).toBe(COMPARATIVE_SUITE.length);
    expect(report.arms.D_hybrid_semantic_with_reranking.passed).toBeGreaterThan(report.arms.A_lexical_baseline.passed);
    expect(report.arms.C_hybrid_semantic_subword_concept.passed).toBeGreaterThanOrEqual(report.arms.B_typed_facts_and_conversation.passed);
  });
});
