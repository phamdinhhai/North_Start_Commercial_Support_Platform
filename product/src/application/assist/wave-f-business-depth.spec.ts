import { describe, expect, it, vi } from 'vitest';
import { verifyGroundedClaimsAgainstEvidence } from './core-brain-claim-grounding';
import { verifyNumericClaimsAgainstEvidence } from './core-brain.helpers';
import { CoreBrainService } from './core-brain.service';
import { analyzeCustomerCommercialIntelligence } from './customer-intelligence-analyzer';
import { aggregateScopedAdsMetrics, type ScopedAdsObservationRow } from './marketing-scoped-metrics';
import { buildAutomationDraftFromPrompt } from '../automation/automation-nl-draft';
import { GovernedRagRetriever } from './governed-rag-retriever';
import type { GovernedRagChunkRecord, GovernedRagSource } from '../../ports/governed-rag';
import type { AuthContext } from '../../ports/auth';

const ADMIN_AUTH: AuthContext = { workspaceId: 'ws-alpha', userId: 'u-admin', role: 'admin', isDemo: false };
const SALES_AUTH: AuthContext = { workspaceId: 'ws-alpha', userId: 'u-sales-a', role: 'sales', isDemo: false };

describe('Wave F Business Depth Acceptance (GR-A01..A07, GR-M01, BG-32, BG-33)', () => {
  it('BD-J67 / GR-A02: rejects spend=1000 VND when evidence has spend=50000 VND and impressions=1000, plus sign & currency mismatches', () => {
    const evidence = [{ entityId: 'camp-1', currency: 'VND', spend: 50000, impressions: 1000, clicks: 50 }];

    // Counterexample from Grand Review GR-A02: spend=1000 MUST be rejected even though 1000 exists as impressions!
    const badMetric = verifyGroundedClaimsAgainstEvidence('Chiến dịch có spend = 1000 VND và impressions = 1000.', evidence);
    expect(badMetric.verified).toBe(false);
    expect(badMetric.action).toBe('REFUSED_METRIC_MISMATCH');
    expect(badMetric.violations.some((v) => v.kind === 'METRIC_MISMATCH' && v.claimedMetric === 'spend')).toBe(true);

    // CoreBrain helper wrapper also rejects it
    const wrapped = verifyNumericClaimsAgainstEvidence('Chiến dịch có spend = 1000 VND.', evidence);
    expect(wrapped.verified).toBe(false);

    // Currency mismatch (50000 USD vs 50000 VND) MUST be rejected
    const badCurrency = verifyGroundedClaimsAgainstEvidence('Tổng spend = 50000 USD.', evidence);
    expect(badCurrency.verified).toBe(false);
    expect(badCurrency.violations.some((v) => v.kind === 'CURRENCY_MISMATCH')).toBe(true);

    // Sign mismatch (-50000 vs +50000) MUST be rejected
    const badSign = verifyGroundedClaimsAgainstEvidence('Tổng spend = -50000 VND.', evidence);
    expect(badSign.verified).toBe(false);
    expect(badSign.violations.some((v) => v.kind === 'SIGN_MISMATCH')).toBe(true);

    // Exact grounded claim PASSES
    const good = verifyGroundedClaimsAgainstEvidence('Chiến dịch có spend = 50000 VND, impressions = 1000, clicks = 50.', evidence);
    expect(good.verified).toBe(true);
    expect(good.action).toBe('VERIFIED');
  });

  it('BD-J68 / GR-A02: CoreBrain fails CLOSED with 403 when authorized tool list is empty (never falls back to all TOOL_IDS)', async () => {
    const generateSpy = vi.fn();
    const brain = new CoreBrainService({
      fallbackProvider: {
        providerId: 'local-test-double',
        isEnabled: () => true,
        generateStructured: generateSpy,
      } as never,
      tools: {
        listAuthorizedTools: () => [],
        executeTool: vi.fn(),
      } as never,
    });

    await expect(brain.ask(SALES_AUTH, { question: 'Tóm tắt doanh thu toàn công ty' }))
      .rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });
    expect(generateSpy).not.toHaveBeenCalled();
  });

  it('BD-J66 / GR-A03: query-aware RAG retrieves relevant older approved doc beyond 250 chunks & excludes revoked/role-restricted docs', async () => {
    const chunks: GovernedRagChunkRecord[] = [];
    // 280 newer irrelevant docs
    for (let i = 0; i < 280; i += 1) {
      chunks.push({
        chunkId: `c-new-${i}`, documentId: `doc-new-${i}`, version: 1, workspaceId: 'ws-alpha',
        title: `Internal Memo ${i}`, content: `General routine meeting notes number ${i}`,
        approvalStatus: 'approved', documentStatus: 'active', isRemoved: false, excludeFromAiRetrieval: false,
      });
    }
    // Chunk #285: older relevant valid price policy with exact product code N3-PRO-2026
    chunks.push({
      chunkId: 'c-old-price', documentId: 'doc-old-price', version: 2, workspaceId: 'ws-alpha',
      title: 'Bảng giá chuẩn N3-PRO-2026', content: 'Học phí khóa N3-PRO-2026 chính thức là 8.500.000 VND áp dụng toàn hệ thống.',
      approvalStatus: 'approved', documentStatus: 'active', isRemoved: false, excludeFromAiRetrieval: false,
    });
    // Conflicting admin-only restricted doc
    chunks.push({
      chunkId: 'c-admin-only', documentId: 'doc-admin-only', version: 1, workspaceId: 'ws-alpha',
      title: 'Bảng giá nội bộ quản trị N3-PRO-2026', content: 'Chiết khấu đặc biệt N3-PRO-2026 dành riêng cho Ban giám đốc.',
      approvalStatus: 'approved', documentStatus: 'active', isRemoved: false, excludeFromAiRetrieval: false,
      allowedRoles: ['admin'],
    });

    const source: GovernedRagSource = {
      listCandidateChunks: async (_ws, opts) => {
        const q = (opts?.query ?? '').toLowerCase();
        return chunks
          .filter((c) => !c.excludeFromAiRetrieval && (!c.allowedRoles || !opts?.actorRole || c.allowedRoles.includes(opts.actorRole)))
          .sort((a, b) => {
            const sa = `${a.title} ${a.content}`.toLowerCase().includes('n3-pro-2026') && q.includes('n3-pro-2026') ? 1 : 0;
            const sb = `${b.title} ${b.content}`.toLowerCase().includes('n3-pro-2026') && q.includes('n3-pro-2026') ? 1 : 0;
            return sb - sa;
          });
      },
      getDocumentAuthorization: async (_ws, docId) => {
        const match = chunks.find((c) => c.documentId === docId);
        if (!match) return null;
        return {
          documentId: match.documentId, workspaceId: match.workspaceId, version: match.version,
          approvalStatus: match.approvalStatus, documentStatus: match.documentStatus ?? 'active',
          isRemoved: false, excludeFromAiRetrieval: Boolean(match.excludeFromAiRetrieval),
          allowedRoles: match.allowedRoles,
        };
      },
    };

    const retriever = new GovernedRagRetriever({ source });
    const res = await retriever.retrieve(SALES_AUTH, { query: 'Giá khóa N3-PRO-2026 bao nhiêu?' });
    expect(res.status).toBe('GROUNDED');
    expect(res.citations.some((r) => r.documentId === 'doc-old-price')).toBe(true);
    expect(res.citations.some((r) => r.documentId === 'doc-admin-only')).toBe(false);
  });

  it('BD-J33 & BD-J54 / GR-A05: two leads != repeat purchase, cancelled order excluded, open complaint suppresses sales push', () => {
    // Two linked leads, zero corroborated orders, one cancelled order -> NOT repeatCustomer!
    const inquiryOnly = analyzeCustomerCommercialIntelligence({
      orders: [{ id: 'o-cancel', currency: 'VND', grossAmountMinor: 5_000_000, orderStatus: 'cancelled', verifiedRevenueStatus: 'UNKNOWN' }],
      quotes: [],
      linkedLeadsCount: 2,
      conversationSnippets: [{ speaker: 'customer', utterance: 'Tôi muốn khiếu nại lỗi tài khoản học tập, chưa vào lớp được.' }],
      openServiceCasesCount: 1,
    });
    expect(inquiryOnly.repeatCustomer).toBe(false);
    expect(inquiryOnly.verifiedRepeatPurchase).toBe(false);
    expect(inquiryOnly.repeatInquiry).toBe(true);
    expect(inquiryOnly.activeOrdersCount).toBe(0);
    expect(inquiryOnly.cancelledOrdersCount).toBe(1);
    expect(inquiryOnly.hasActiveSupportOrComplaint).toBe(true);
    expect(inquiryOnly.recommendations.some((r) => r.code === 'PRIORITIZE_SUPPORT_RESOLUTION')).toBe(true);
    expect(inquiryOnly.recommendations.some((r) => r.code === 'PREPARE_FIRST_QUOTE_OR_ORDER')).toBe(false);

    // Two distinct corroborated orders -> verifiedRepeatPurchase = true
    const realRepeat = analyzeCustomerCommercialIntelligence({
      orders: [
        { id: 'o-1', quoteId: 'q-1', currency: 'VND', grossAmountMinor: 8_000_000, orderStatus: 'confirmed', verifiedRevenueStatus: 'CORROBORATED', verifiedRevenueMinor: 8_000_000 },
        { id: 'o-2', quoteId: null, currency: 'VND', grossAmountMinor: 4_000_000, orderStatus: 'confirmed', verifiedRevenueStatus: 'CORROBORATED', verifiedRevenueMinor: 4_000_000 },
      ],
      quotes: [{ id: 'q-1', status: 'accepted' }], // already converted to o-1!
      linkedLeadsCount: 1,
    });
    expect(realRepeat.verifiedRepeatPurchase).toBe(true);
    expect(realRepeat.unconvertedAcceptedQuotesCount).toBe(0);
    expect(realRepeat.recommendations.some((r) => r.code === 'CONVERT_ACCEPTED_QUOTE')).toBe(false);
  });

  it('BD-J39 / GR-A06: NL automation rejects unsupported/unsafe prompts and flags multi-intent clarification instead of defaulting to UNASSIGNED_LEAD_ALERT', () => {
    const unsafe = buildAutomationDraftFromPrompt({ prompt: 'Tự động gửi tin nhắn khuyến mãi cho tất cả khách hàng lúc 8h sáng' });
    expect(unsafe.resolutionStatus).toBe('UNSUPPORTED');
    expect(unsafe.matchedRuleKey).toBeNull();
    expect(unsafe.unsupportedReason).toBe('EXTERNAL_OR_ARBITRARY_EXECUTION_FORBIDDEN');

    const unmatched = buildAutomationDraftFromPrompt({ prompt: 'Tính lương thưởng cuối quý cho phòng nhân sự' });
    expect(unmatched.resolutionStatus).toBe('UNSUPPORTED');
    expect(unmatched.matchedRuleKey).toBeNull();

    const multi = buildAutomationDraftFromPrompt({ prompt: 'Cảnh báo vi phạm SLA phản hồi sau 15 phút và nhắc bàn giao chưa xác nhận' });
    expect(multi.resolutionStatus).toBe('NEEDS_CLARIFICATION');
    expect(multi.matchedRuleKey).toBeNull();
    expect(multi.candidateRuleKeys.length).toBeGreaterThanOrEqual(2);

    const clear = buildAutomationDraftFromPrompt({ prompt: 'Cảnh báo khi Lead mới mở quá 45 phút chưa có Sales phụ trách' });
    expect(clear.resolutionStatus).toBe('SUPPORTED');
    expect(clear.matchedRuleKey).toBe('UNASSIGNED_LEAD_ALERT');
    expect(clear.suggestedThresholdMinutes).toBe(45);
  });

  it('BD-J58 / GR-M01: aggregates 220+ rows across VND/USD without truncation, enforces matched validity pairs and deduplicates daily vs rolling overlap', () => {
    const rows: ScopedAdsObservationRow[] = [];
    // 210 daily VND rows: 100 with clicks=10, imp=1000; 110 with clicks=null, imp=5000 (must NOT dilute matched CTR denominator!)
    for (let i = 0; i < 100; i += 1) {
      const day = `2026-01-${String((i % 28) + 1).padStart(2, '0')}`;
      rows.push({
        provider: 'meta-ads', accountId: 'act_1', entityId: `camp-${i}`, entityName: `Camp ${i}`,
        currency: 'VND', timezone: 'Asia/Ho_Chi_Minh', grain: 'daily', completeness: 'COMPLETE', dataOrigin: 'live',
        periodStart: day, periodEnd: day, spend: 100_000, impressions: 1000, clicks: 10, leads: 2, reach: 800,
      });
    }
    for (let i = 100; i < 210; i += 1) {
      const day = `2026-02-${String((i % 28) + 1).padStart(2, '0')}`;
      rows.push({
        provider: 'meta-ads', accountId: 'act_1', entityId: `camp-${i}`, entityName: `Camp ${i}`,
        currency: 'VND', timezone: 'Asia/Ho_Chi_Minh', grain: 'daily', completeness: 'PARTIAL', dataOrigin: 'live',
        periodStart: day, periodEnd: day, spend: 50_000, impressions: 5000, clicks: null, leads: null, reach: 4000,
      });
    }
    // Overlapping rolling row for camp-0 MUST be dropped in favor of daily row
    rows.push({
      provider: 'meta-ads', accountId: 'act_1', entityId: 'camp-0', entityName: 'Camp 0',
      currency: 'VND', timezone: 'Asia/Ho_Chi_Minh', grain: 'rolling', completeness: 'COMPLETE', dataOrigin: 'live',
      periodStart: '2026-01-01', periodEnd: '2026-01-31', spend: 999_999, impressions: 99_999, clicks: 999, leads: 50,
    });
    // Separate USD TikTok bucket (never summed with VND!)
    rows.push({
      provider: 'tiktok-ads', accountId: 'adv_1', entityId: 'tt-1', entityName: 'TT 1',
      currency: 'USD', timezone: 'UTC', grain: 'daily', completeness: 'COMPLETE', dataOrigin: 'live',
      periodStart: '2026-01-15', periodEnd: '2026-01-15', spend: 200, impressions: 10_000, clicks: 50, leads: 5,
    });

    const summary = aggregateScopedAdsMetrics(rows);
    expect(summary.coverage.mode).toBe('full');
    expect(summary.coverage.scannedRows).toBe(212);
    expect(summary.coverage.deduplicatedOverlapRows).toBe(1);
    expect(summary.buckets).toHaveLength(2);

    const vndBucket = summary.buckets.find((b) => b.currency === 'VND')!;
    // Rolling 999_999 row dropped: exact spend = 100*100k + 110*50k = 15,500,000
    expect(vndBucket.totalSpend).toBe(15_500_000);
    // Matched CTR uses ONLY the 100 rows where both impressions & clicks are non-null: 1000 / 100000 = 1.0% (NOT 1000 / 650000!)
    expect(vndBucket.weightedCtrPct).toBe(1);
    expect(vndBucket.reachAggregationNote).toBe('NON_ADDITIVE_NOT_SUMMED');

    const usdBucket = summary.buckets.find((b) => b.currency === 'USD')!;
    expect(usdBucket.totalSpend).toBe(200);
    expect(usdBucket.weightedCtrPct).toBe(0.5);
  });
});
