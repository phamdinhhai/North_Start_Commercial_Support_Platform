import { describe, expect, it, vi } from 'vitest';
import { resolveCommercialCopilotQuestion } from './copilot-commercial-resolver';
import { GovernedRagRetriever } from './governed-rag-retriever';
import type { AuthContext } from '../../ports/auth';

const salesAuth: AuthContext = {
  workspaceId: 'ws-holdout',
  userId: 'user-sales-1',
  role: 'sales',
  isDemo: false,
};

const mgrAuth: AuthContext = {
  workspaceId: 'ws-holdout',
  userId: 'user-mgr-1',
  role: 'manager',
  isDemo: false,
};

describe('Wave H P08 Holdout Verification (Disambiguation, Revoked Mid-Turn, Multi-Currency, RAG Write-Through)', () => {
  it('disambiguates same-name customers instead of silently picking the first matching Lead', async () => {
    const res = await resolveCommercialCopilotQuestion(
      {
        pilotStore: {
          leads: vi.fn().mockResolvedValue({
            items: [
              { leadId: 'lead-a', displayName: 'Nguyễn Minh Anh', status: 'qualified', currentContext: 'Hỏi lớp N2' },
              { leadId: 'lead-b', displayName: 'Nguyễn Minh Anh', status: 'in_progress', currentContext: 'Hỏi lớp N3' },
            ],
            nextCursor: null,
          }),
          load: vi.fn(),
        },
        leadAccessPolicy: { canViewLead: () => true } as never,
        knowledge: { search: vi.fn().mockResolvedValue({ hits: [] }) },
      },
      mgrAuth,
      'Tóm tắt tình trạng hồ sơ của khách hàng Nguyễn Minh Anh giúp tôi',
    );

    expect(res.handled).toBe(true);
    expect(res.sufficiencyStatus).toBe('INSUFFICIENT_EVIDENCE');
    expect(res.answer).toContain('2 hồ sơ khách hàng trùng khớp tên');
    expect(res.citations?.length).toBe(2);
  });

  it('denies multi-turn anaphora immediately when Lead access is revoked between Turn 1 and Turn 2 (I-09)', async () => {
    const res = await resolveCommercialCopilotQuestion(
      {
        pilotStore: {
          leads: vi.fn().mockResolvedValue({ items: [], nextCursor: null }),
          load: vi.fn().mockResolvedValue(null),
        },
        leadAccessPolicy: { canViewLead: () => false } as never,
        knowledge: { search: vi.fn().mockResolvedValue({ hits: [] }) },
      },
      salesAuth,
      'Khách hàng đó còn vướng mắc gì trước khi bán thêm không?',
      { entityType: 'lead', entityId: 'lead-revoked-between-turns' },
    );

    expect(res.handled).toBe(true);
    expect(res.sufficiencyStatus).toBe('POLICY_VIOLATION');
    expect(res.answer).toContain('Từ chối truy cập');
  });

  it('keeps VND and USD revenues strictly separated without cross-currency summing', async () => {
    const res = await resolveCommercialCopilotQuestion(
      {
        pilotStore: {
          leads: vi.fn().mockResolvedValue({ items: [], nextCursor: null }),
          load: vi.fn(),
        },
        leadAccessPolicy: { canViewLead: () => true } as never,
        revenue: {
          listOrders: vi.fn().mockResolvedValue({
            items: [
              { currency: 'VND', grossAmountMinor: 12_000_000, verifiedRevenueMinor: 7_000_000, payments: [] },
              { currency: 'USD', grossAmountMinor: 50_000, verifiedRevenueMinor: 30_000, payments: [] },
            ],
          }),
          getRevenueIntelligence: vi.fn(),
        },
        knowledge: { search: vi.fn().mockResolvedValue({ hits: [] }) },
      },
      mgrAuth,
      'Cho tôi biết doanh thu đã xác minh và tổng giá trị đơn hàng hiện tại',
    );

    expect(res.handled).toBe(true);
    expect(res.sufficiencyStatus).toBe('SUFFICIENT_APPROVED');
    expect(res.answer).toContain('Tiền tệ VND:');
    expect(res.answer).toContain('Tiền tệ USD:');
    expect(res.answer).toContain('7.000.000 VND');
    expect(res.answer).toContain('300.00 USD');
  });

  it('returns honest UNKNOWN for unsupported ad channels & untracked after-tax margin', async () => {
    const baseDeps = {
      pilotStore: { leads: vi.fn().mockResolvedValue({ items: [], nextCursor: null }), load: vi.fn() },
      leadAccessPolicy: { canViewLead: () => true } as never,
      knowledge: { search: vi.fn().mockResolvedValue({ hits: [] }) },
    };
    const yt = await resolveCommercialCopilotQuestion(baseDeps, mgrAuth, 'ROAS YouTube Shorts tại Đà Nẵng là bao nhiêu?');
    expect(yt.sufficiencyStatus).toBe('INSUFFICIENT_EVIDENCE');
    expect(yt.answer).toContain('UNKNOWN');

    const tax = await resolveCommercialCopilotQuestion(baseDeps, mgrAuth, 'Tính giúp tỷ suất lợi nhuận ròng sau thuế thu nhập doanh nghiệp');
    expect(tax.sufficiencyStatus).toBe('INSUFFICIENT_EVIDENCE');
    expect(tax.answer).toContain('UNKNOWN');
  });

  it('writes newly computed E5 embeddings back through GovernedRagSource cache', async () => {
    const upsertSpy = vi.fn().mockResolvedValue(undefined);
    const vec = Array.from({ length: 384 }, (_, i) => (i === 0 ? 1 : 0));
    const retriever = new GovernedRagRetriever({
      source: {
        listCandidateChunks: vi.fn().mockResolvedValue([
          {
            chunkId: 'chunk-1',
            documentId: 'doc-1',
            version: 1,
            workspaceId: 'ws-holdout',
            title: 'Chính sách chiết khấu JLPT N2',
            content: 'Mức chiết khấu tối đa cho Sales là 10% học phí khóa JLPT N2.',
            approvalStatus: 'approved',
            documentStatus: 'active',
          },
        ]),
        getDocumentAuthorization: vi.fn().mockResolvedValue({
          documentId: 'doc-1',
          workspaceId: 'ws-holdout',
          version: 1,
          approvalStatus: 'approved',
          documentStatus: 'active',
          isRemoved: false,
          excludeFromAiRetrieval: false,
        }),
        upsertChunkEmbeddings: upsertSpy,
      },
      embeddingProvider: {
        modelId: 'intfloat/multilingual-e5-small',
        dimension: 384,
        embedQuery: vi.fn().mockResolvedValue(vec),
        embedPassages: vi.fn().mockResolvedValue([vec]),
      },
    });

    const out = await retriever.retrieve(mgrAuth, { query: 'chiết khấu JLPT N2' });
    expect(out.status).toBe('GROUNDED');
    expect(out.retrievalMode).toBe('hybrid_e5_semantic');
    expect(upsertSpy).toHaveBeenCalledTimes(1);
    expect(upsertSpy.mock.calls[0]?.[0]).toBe('ws-holdout');
    expect(upsertSpy.mock.calls[0]?.[1]?.[0]?.chunkId).toBe('chunk-1');
  });
});
