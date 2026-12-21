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
    expect(res.answer).toContain('Số liệu đối soát (VND):');
    expect(res.answer).toContain('Số liệu đối soát (USD):');
    expect(res.answer).toContain('7.000.000 VND');
    expect(res.answer).toContain('300.00 USD');
  });

  it('Wave I: refuses to conclude net profitability on corroborated revenue alone and lists missing cost components', async () => {
    const res = await resolveCommercialCopilotQuestion(
      {
        pilotStore: { leads: vi.fn().mockResolvedValue({ items: [], nextCursor: null }), load: vi.fn() },
        leadAccessPolicy: { canAccessLead: () => true } as never,
        revenue: {
          listOrders: vi.fn().mockResolvedValue({
            items: [{ currency: 'VND', grossAmountMinor: 15_000_000, verifiedRevenueMinor: 8_500_000, payments: [] }],
          }),
          getRevenueIntelligence: vi.fn(),
        },
        knowledge: { search: vi.fn().mockResolvedValue({ hits: [] }) },
      },
      mgrAuth,
      'Chiến dịch tháng này có đang lãi ròng thật không hay chỉ mới có doanh thu gộp?',
    );
    expect(res.handled).toBe(true);
    expect(res.answer).toContain('KHÔNG THỂ kết luận chiến dịch đang lãi ròng');
    expect(res.answer).toContain('8.500.000 VND');
    expect(res.answer).toContain('UNKNOWN');
  });

  it('Wave I: produces an I-03 tailored message draft grounded in raw customer utterance + approved KB policy', async () => {
    const res = await resolveCommercialCopilotQuestion(
      {
        pilotStore: {
          leads: vi.fn().mockResolvedValue({
            items: [{ leadId: 'lead-ha', displayName: 'Nguyễn Thu Hà', status: 'in_progress', currentContext: '' }],
            nextCursor: null,
          }),
          load: vi.fn().mockResolvedValue({
            lead: { id: 'lead-ha', workspaceId: 'ws-holdout', status: 'in_progress' },
            ownerUserId: 'user-mgr-1',
            envelope: {
              id: 'env-1',
              rawPayload: { displayName: 'Nguyễn Thu Hà', utterance: 'Mình quan tâm khóa JLPT-N2 và muốn biết mức ưu đãi chính thức' },
            },
            workItems: [],
          }),
        },
        leadAccessPolicy: { canAccessLead: () => true } as never,
        knowledge: {
          search: vi.fn().mockResolvedValue({
            hits: [{
              documentId: 'kb-doc-1',
              title: 'Chính sách ưu đãi JLPT N2 chính thức',
              snippet: 'Học phí chuẩn khóa JLPT N2 là 15.000.000 VND. Sales được chiết khấu tối đa 5%.',
            }],
          }),
        },
      },
      mgrAuth,
      'Hãy soạn nháp một đoạn ngắn gửi khách Nguyễn Thu Hà nhắc lại nhu cầu khóa học và mức ưu đãi chính thức.',
    );
    expect(res.handled).toBe(true);
    expect(res.sufficiencyStatus).toBe('SUFFICIENT_APPROVED');
    expect(res.answer).toContain('Bản nháp tin nhắn theo yêu cầu');
    expect(res.answer).toContain('JLPT-N2');
    expect(res.answer).toContain('15.000.000 VND');
    expect(res.answer).toContain('chưa gửi');
  });

  it('Wave I: evaluates upsell eligibility with real unverified balance + open service case + consent opt-out', async () => {
    const res = await resolveCommercialCopilotQuestion(
      {
        pilotStore: {
          leads: vi.fn().mockResolvedValue({
            items: [{ leadId: 'lead-ha', displayName: 'Nguyễn Thu Hà', status: 'in_progress', currentContext: '' }],
            nextCursor: null,
          }),
          load: vi.fn().mockResolvedValue({
            lead: { id: 'lead-ha', workspaceId: 'ws-holdout', status: 'in_progress' },
            ownerUserId: 'user-mgr-1',
            envelope: { id: 'env-1', rawPayload: { displayName: 'Nguyễn Thu Hà', utterance: 'Hỏi lớp N2' } },
            workItems: [],
          }),
        },
        nativeCrm: {
          listCustomers: vi.fn().mockResolvedValue({
            items: [{ id: 'cust-ha', displayName: 'Nguyễn Thu Hà', phone: '0908887766', email: null }],
          }),
          getCustomer: vi.fn(),
        },
        revenue: {
          listOrders: vi.fn().mockResolvedValue({
            items: [{ customerId: 'cust-ha', leadId: 'lead-ha', currency: 'VND', grossAmountMinor: 15_000_000, verifiedRevenueMinor: 8_500_000, payments: [] }],
          }),
          getRevenueIntelligence: vi.fn(),
        },
        commercialDepth: {
          listServiceCases: vi.fn().mockResolvedValue({
            items: [{ id: 'case-1', customerId: 'cust-ha', title: 'Chưa nhận được tài liệu bài 1', status: 'open', severity: 'high' }],
          }),
        },
        consentService: {
          evaluateCommunicationPolicy: vi.fn().mockResolvedValue({ allowed: false, reason: 'OPTED_OUT' }),
        } as never,
        leadAccessPolicy: { canAccessLead: () => true } as never,
        knowledge: { search: vi.fn().mockResolvedValue({ hits: [] }) },
      },
      mgrAuth,
      'Khách hàng Nguyễn Thu Hà còn vướng gì trước khi mời mua thêm gói nâng cao không?',
    );
    expect(res.handled).toBe(true);
    expect(res.answer).toContain('6.500.000 VND');
    expect(res.answer).toContain('Chưa nhận được tài liệu bài 1');
    expect(res.answer).toContain('Opt-out');
    expect(res.answer).toContain('KHÔNG NÊN / TẠM DỪNG');
  });

  it('Wave I: fault-isolates cross-domain service status + KB policy when KB returns 0 hits', async () => {
    const res = await resolveCommercialCopilotQuestion(
      {
        pilotStore: {
          leads: vi.fn().mockResolvedValue({
            items: [{ leadId: 'lead-ha', displayName: 'Nguyễn Thu Hà', status: 'in_progress', currentContext: '' }],
            nextCursor: null,
          }),
          load: vi.fn().mockResolvedValue({
            lead: { id: 'lead-ha', workspaceId: 'ws-holdout', status: 'in_progress' },
            ownerUserId: 'user-mgr-1',
            envelope: { id: 'env-1', rawPayload: { displayName: 'Nguyễn Thu Hà' } },
            workItems: [],
          }),
        },
        nativeCrm: {
          listCustomers: vi.fn().mockResolvedValue({ items: [{ id: 'cust-ha', displayName: 'Nguyễn Thu Hà' }] }),
          getCustomer: vi.fn(),
        },
        commercialDepth: {
          listServiceCases: vi.fn().mockResolvedValue({ items: [] }),
        },
        leadAccessPolicy: { canAccessLead: () => true } as never,
        knowledge: { search: vi.fn().mockResolvedValue({ hits: [] }) },
      },
      mgrAuth,
      'Kiểm tra tình trạng ca hỗ trợ của khách Nguyễn Thu Hà và chính sách bảo lưu học phí hiện hành.',
    );
    expect(res.handled).toBe(true);
    expect(res.answer).toContain('Tình trạng ca hỗ trợ/CSKH: 0 phiếu đang mở');
    expect(res.answer).toContain('Chính sách kho tri thức');
    expect(res.answer).toContain('UNKNOWN');
  });

  it('Wave I: HttpSemanticInferenceBridge rejects non-loopback SSRF URLs fail-closed and contracts loopback health/embed/rerank', async () => {
    const { HttpSemanticInferenceBridge } = await import('../../infra/assist/http-semantic-bridge');
    expect(() => new HttpSemanticInferenceBridge({ baseUrl: 'https://evil.example.com' })).toThrow('SEMANTIC_SIDECAR_URL_FORBIDDEN');
    const mockFetch = vi.fn(async (url: string | URL) => {
      const u = String(url);
      if (u.endsWith('/health')) return new Response(JSON.stringify({ status: 'ready', error: null }), { status: 200 });
      if (u.endsWith('/embed')) return new Response(JSON.stringify({ values: [[0.5, 0.5]] }), { status: 200 });
      if (u.endsWith('/rerank')) return new Response(JSON.stringify({ scores: [0.92, 0.14] }), { status: 200 });
      return new Response('not found', { status: 404 });
    });
    const localBridge = new HttpSemanticInferenceBridge({ baseUrl: 'http://127.0.0.1:18999', timeoutMs: 1000, fetchImpl: mockFetch as typeof fetch });
    await expect(localBridge.checkHealth()).resolves.toEqual({ ready: true, status: 'ready', error: null });
    await expect(localBridge.embedQuery('chiết khấu JLPT')).resolves.toEqual([0.5, 0.5]);
    await expect(localBridge.score('chiết khấu', [{ chunkId: 'c1', documentId: 'doc-1', text: 'A' }, { chunkId: 'c2', documentId: 'doc-2', text: 'B' }])).resolves.toEqual([0.92, 0.14]);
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
