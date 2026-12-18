import { createServer, type Server } from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import {
  E5_EMBEDDING_DIMENSION,
  E5_EMBEDDING_MODEL_ID,
  GovernedRagRetriever,
  MMARCO_RERANKER_MODEL_ID,
  createLocalHttpCrossEncoderReranker,
  type GovernedRagChunkRecord,
  type GovernedRagSource,
  type RagDocumentAuthorizationState,
} from './governed-rag-retriever';

const SALES: AuthContext = { workspaceId: 'ws-1', userId: 'u-sales', role: 'sales', isDemo: false };
const ADMIN: AuthContext = { workspaceId: 'ws-1', userId: 'u-admin', role: 'admin', isDemo: false };
const NOW = () => new Date('2026-12-18T09:00:00.000Z');

function basisVector(axis: number, secondaryAxis?: number, secondaryWeight = 0): readonly number[] {
  const vec = new Array<number>(E5_EMBEDDING_DIMENSION).fill(0);
  vec[axis] = 1;
  if (secondaryAxis !== undefined) vec[secondaryAxis] = secondaryWeight;
  return vec;
}

function makeSource(
  chunks: GovernedRagChunkRecord[],
  authMap?: Map<string, RagDocumentAuthorizationState | null>,
): GovernedRagSource {
  const defaultMap = new Map<string, RagDocumentAuthorizationState | null>();
  for (const c of chunks) {
    defaultMap.set(`${c.workspaceId}:${c.documentId}`, {
      documentId: c.documentId, workspaceId: c.workspaceId, version: c.version,
      approvalStatus: c.approvalStatus, documentStatus: c.documentStatus ?? 'active',
      isRemoved: Boolean(c.isRemoved), excludeFromAiRetrieval: Boolean(c.excludeFromAiRetrieval),
      allowedRoles: c.allowedRoles, effectiveFrom: c.effectiveFrom, effectiveUntil: c.effectiveUntil,
    });
  }
  const map = authMap ?? defaultMap;
  return {
    listCandidateChunks: async (workspaceId) => chunks.filter((c) => c.workspaceId === workspaceId || c.workspaceId === 'ws-leaked-in-index'),
    getDocumentAuthorization: async (workspaceId, documentId) => map.get(`${workspaceId}:${documentId}`) ?? null,
  };
}

describe('GovernedRagRetriever', () => {
  const servers: Server[] = [];
  afterEach(async () => {
    while (servers.length > 0) {
      const s = servers.pop()!;
      await new Promise<void>((resolve) => s.close(() => resolve()));
    }
  });

  it('ranks via 384-d E5 cosine similarity and reorders with mMARCO cross-encoder reranker', async () => {
    const chunks: GovernedRagChunkRecord[] = [
      {
        chunkId: 'c-1', documentId: 'doc-schedule', version: 2, workspaceId: 'ws-1',
        title: 'Lịch khai giảng JLPT N4', content: 'Lớp khai giảng tối thứ 2-4-6 lúc 19h.',
        approvalStatus: 'approved', embedding: basisVector(0, 1, 0.2),
      },
      {
        chunkId: 'c-2', documentId: 'doc-tuition', version: 3, workspaceId: 'ws-1',
        title: 'Bảng học phí IELTS Intensive', content: 'Học phí khóa IELTS Intensive là 8.500.000 VND cho 36 buổi.',
        approvalStatus: 'approved', embedding: basisVector(0, 2, 0.9),
      },
    ];
    const embedQuery = vi.fn(async () => basisVector(0, 1, 0.1));
    const rerankServer = createServer((req, res) => {
      const bufs: Buffer[] = [];
      req.on('data', (d: Buffer) => bufs.push(d));
      req.on('end', () => {
        const body = JSON.parse(Buffer.concat(bufs).toString('utf8')) as { documents: string[] };
        const scores = body.documents.map((doc) => (doc.includes('8.500.000') ? 0.94 : 0.41));
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ scores }));
      });
    });
    await new Promise<void>((resolve) => rerankServer.listen(0, '127.0.0.1', resolve));
    servers.push(rerankServer);
    const port = (rerankServer.address() as { port: number }).port;

    const retriever = new GovernedRagRetriever({
      source: makeSource(chunks),
      embeddingProvider: { modelId: E5_EMBEDDING_MODEL_ID, dimension: E5_EMBEDDING_DIMENSION, embedQuery },
      reranker: createLocalHttpCrossEncoderReranker({ endpointUrl: `http://127.0.0.1:${port}/rerank`, modelId: MMARCO_RERANKER_MODEL_ID }),
      clock: NOW,
    });

    const result = await retriever.retrieve(SALES, { query: 'Học phí khóa IELTS Intensive bao nhiêu?' });
    expect(result.status).toBe('GROUNDED');
    expect(result.retrievalMode).toBe('hybrid_e5_semantic');
    expect(result.rerankerUsed).toBe(true);
    expect(result.citations[0]).toMatchObject({ documentId: 'doc-tuition', version: 3, chunkId: 'c-2', score: 0.94, rerankerUsed: true });
    expect(result.autoSendForbidden).toBe(true);
    expect(result.commercialStateMutated).toBe(false);
  });

  it('falls back cleanly to accent-insensitive Vietnamese BM25 when local E5 embedding service is offline', async () => {
    const chunks: GovernedRagChunkRecord[] = [
      {
        chunkId: 'c-vn-1', documentId: 'doc-vn', version: 1, workspaceId: 'ws-1',
        title: 'Chính sách hoàn học phí khóa tiếng Nhật', content: 'Học viên được hoàn học phí trong 7 ngày đầu nếu chưa học quá 2 buổi.',
        approvalStatus: 'approved',
      },
      {
        chunkId: 'c-vn-2', documentId: 'doc-other', version: 1, workspaceId: 'ws-1',
        title: 'Nội quy văn phòng', content: 'Giờ làm việc từ 8h30 đến 17h30.',
        approvalStatus: 'approved',
      },
    ];
    const retriever = new GovernedRagRetriever({
      source: makeSource(chunks),
      embeddingProvider: {
        modelId: E5_EMBEDDING_MODEL_ID, dimension: E5_EMBEDDING_DIMENSION,
        embedQuery: async () => { throw new Error('ECONNREFUSED local E5 offline'); },
      },
      clock: NOW,
    });

    // Accentless Vietnamese query with abbreviation
    const result = await retriever.retrieve(SALES, { query: 'chinh sach hoan hoc phi tieng nhat' });
    expect(result.status).toBe('GROUNDED');
    expect(result.retrievalMode).toBe('lexical_vietnamese_fallback');
    expect(result.rerankerUsed).toBe(false);
    expect(result.citations[0].documentId).toBe('doc-vn');
  });

  it('enforces workspace, RBAC, draft/archived/revoked, tombstone, and excludeFromAiRetrieval BEFORE scoring', async () => {
    const rerankSpy = vi.fn(async (_q: string, cands: readonly { documentId: string }[]) => cands.map(() => 0.9));
    const chunks: GovernedRagChunkRecord[] = [
      { chunkId: 'c-ok', documentId: 'doc-ok', version: 1, workspaceId: 'ws-1', title: 'Chính sách bảo hành', content: 'Bảo hành 12 tháng chính hãng.', approvalStatus: 'approved' },
      { chunkId: 'c-draft', documentId: 'doc-draft', version: 1, workspaceId: 'ws-1', title: 'Chính sách bảo hành nháp', content: 'Bảo hành 99 tháng.', approvalStatus: 'draft' },
      { chunkId: 'c-arch', documentId: 'doc-arch', version: 1, workspaceId: 'ws-1', title: 'Chính sách bảo hành cũ', content: 'Bảo hành 6 tháng.', approvalStatus: 'archived' },
      { chunkId: 'c-rev', documentId: 'doc-rev', version: 1, workspaceId: 'ws-1', title: 'Chính sách bảo hành thu hồi', content: 'Bảo hành thu hồi.', approvalStatus: 'revoked' },
      { chunkId: 'c-tomb', documentId: 'doc-tomb', version: 1, workspaceId: 'ws-1', title: 'Chính sách bảo hành xóa', content: 'Đã gỡ bỏ.', approvalStatus: 'approved', isRemoved: true },
      { chunkId: 'c-excl', documentId: 'doc-excl', version: 1, workspaceId: 'ws-1', title: 'Chính sách bảo hành nội bộ', content: 'Không cho AI.', approvalStatus: 'approved', excludeFromAiRetrieval: true },
      { chunkId: 'c-rbac', documentId: 'doc-admin-only', version: 1, workspaceId: 'ws-1', title: 'Chính sách bảo hành Admin', content: 'Chỉ Admin xem.', approvalStatus: 'approved', allowedRoles: ['admin'] },
      { chunkId: 'c-ws', documentId: 'doc-other-ws', version: 1, workspaceId: 'ws-leaked-in-index', title: 'Chính sách bảo hành WS2', content: 'Tenant khác.', approvalStatus: 'approved' },
    ];
    const retriever = new GovernedRagRetriever({
      source: makeSource(chunks),
      reranker: { modelId: MMARCO_RERANKER_MODEL_ID, score: rerankSpy },
      clock: NOW,
    });

    const salesRes = await retriever.retrieve(SALES, { query: 'Chính sách bảo hành' });
    expect(salesRes.status).toBe('GROUNDED');
    expect(salesRes.filteredOutCount).toBe(7);
    expect(salesRes.citations.map((c) => c.documentId)).toEqual(['doc-ok']);
    expect(rerankSpy.mock.calls[0][1].map((c: { documentId: string }) => c.documentId)).toEqual(['doc-ok']);

    // Admin sees admin-only doc too
    const adminRes = await retriever.retrieve(ADMIN, { query: 'Chính sách bảo hành' });
    expect(adminRes.citations.map((c) => c.documentId)).toContain('doc-admin-only');
  });

  it('re-checks document authorization on fetch so revoked documents disappear immediately and across restarts', async () => {
    const chunks: GovernedRagChunkRecord[] = [
      { chunkId: 'c-1', documentId: 'doc-live', version: 4, workspaceId: 'ws-1', title: 'Bảng giá gói Enterprise', content: 'Giá gói Enterprise là 25.000.000 VND.', approvalStatus: 'approved' },
    ];
    const authState = new Map<string, RagDocumentAuthorizationState | null>([
      ['ws-1:doc-live', { documentId: 'doc-live', workspaceId: 'ws-1', version: 4, approvalStatus: 'approved', documentStatus: 'active', isRemoved: false, excludeFromAiRetrieval: false }],
    ]);
    const source = makeSource(chunks, authState);
    const retriever1 = new GovernedRagRetriever({ source, clock: NOW });
    expect((await retriever1.retrieve(SALES, { query: 'Bảng giá gói Enterprise' })).status).toBe('GROUNDED');

    // Revoke document in authoritative store while index still holds stale chunk
    authState.set('ws-1:doc-live', { documentId: 'doc-live', workspaceId: 'ws-1', version: 4, approvalStatus: 'revoked', documentStatus: 'revoked', isRemoved: false, excludeFromAiRetrieval: false });

    const nextQuery = await retriever1.retrieve(SALES, { query: 'Bảng giá gói Enterprise' });
    expect(nextQuery.status).toBe('ABSTAIN_INSUFFICIENT_EVIDENCE');
    expect(nextQuery.recheckedDroppedCount).toBe(1);
    expect(nextQuery.citations).toEqual([]);

    // Simulated restart (fresh retriever instance over same durable source)
    const retrieverAfterRestart = new GovernedRagRetriever({ source, clock: NOW });
    const afterRestart = await retrieverAfterRestart.retrieve(SALES, { query: 'Bảng giá gói Enterprise' });
    expect(afterRestart.status).toBe('ABSTAIN_INSUFFICIENT_EVIDENCE');
    expect(afterRestart.citations).toEqual([]);
  });

  it('abstains truthfully on insufficient evidence or unresolved conflicting versions', async () => {
    const conflictChunks: GovernedRagChunkRecord[] = [
      { chunkId: 'c-v1', documentId: 'doc-refund', version: 1, workspaceId: 'ws-1', title: 'Chính sách hoàn tiền', content: 'Hoàn học phí 50% trong 7 ngày đầu.', approvalStatus: 'approved' },
      { chunkId: 'c-v2', documentId: 'doc-refund', version: 2, workspaceId: 'ws-1', title: 'Chính sách hoàn tiền', content: 'Hoàn học phí 100% trong 7 ngày đầu.', approvalStatus: 'approved' },
    ];
    const conflictRetriever = new GovernedRagRetriever({ source: makeSource(conflictChunks), clock: NOW });
    const conflictRes = await conflictRetriever.retrieve(SALES, { query: 'Chính sách hoàn tiền' });
    expect(conflictRes.status).toBe('ABSTAIN_INSUFFICIENT_EVIDENCE');
    expect(conflictRes.abstentionReason).toBe('CONFLICTING_VERSIONS_UNRESOLVED');
    expect(conflictRes.conflicts).toHaveLength(1);
    expect(conflictRes.citations).toEqual([]);

    const unrelatedRetriever = new GovernedRagRetriever({
      source: makeSource([conflictChunks[0]]),
      minScoreThreshold: 0.4,
      clock: NOW,
    });
    const lowScoreRes = await unrelatedRetriever.retrieve(SALES, { query: 'Lịch bảo trì máy chủ AWS Tokyo' });
    expect(lowScoreRes.status).toBe('ABSTAIN_INSUFFICIENT_EVIDENCE');
    expect(lowScoreRes.abstentionReason).toBe('NO_AUTHORIZED_EVIDENCE_ABOVE_THRESHOLD');
  });
});
