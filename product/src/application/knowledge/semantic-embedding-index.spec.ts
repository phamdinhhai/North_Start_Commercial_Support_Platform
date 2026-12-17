import { describe, expect, it } from 'vitest';
import {
  SEMANTIC_INDEX_SCHEMA_VERSION,
  VersionedSemanticIndex,
  type DenseEmbeddingProvider,
  type NeuralRerankerProvider,
  type SemanticIndexDocument,
} from './semantic-embedding-index';

function makeStubEmbedder(modelVersion = 'v1'): DenseEmbeddingProvider {
  // Deterministic 4-D semantic space: [tuition, schedule, warranty, delivery]
  const encode = (text: string): readonly number[] => {
    const t = text.toLowerCase();
    return [
      /hoc phi|học phí|tuition|price|gia/.test(t) ? 1 : 0.05,
      /lich hoc|lịch học|schedule|tuesday|thu ba/.test(t) ? 1 : 0.05,
      /bao hanh|bảo hành|warranty|sla/.test(t) ? 1 : 0.05,
      /giao hang|delivery|ship|onboarding/.test(t) ? 1 : 0.05,
    ];
  };
  return {
    modelId: 'stub-multilingual-dense',
    modelVersion,
    dimensions: 4,
    async embedBatch(texts) {
      return texts.map(encode);
    },
  };
}

const DOCS: readonly SemanticIndexDocument[] = [
  {
    documentId: 'doc-edu-tuition',
    revisionNumber: 1,
    workspaceId: 'ws-a',
    title: 'IELTS Academic 6.5 — Học phí chính thức',
    content: 'Học phí khóa IELTS Academic 6.5 là 14,500,000 VND trọn khóa.',
    approvalStatus: 'approved',
    status: 'active',
    isSynthetic: true,
    effectiveFrom: '2026-01-01T00:00:00Z',
    effectiveUntil: '2027-01-01T00:00:00Z',
  },
  {
    documentId: 'doc-edu-draft',
    revisionNumber: 1,
    workspaceId: 'ws-a',
    title: 'IELTS Academic 6.5 — Bản nháp giảm 50%',
    content: 'Nội bộ nháp chưa duyệt: học phí giảm 50%.',
    approvalStatus: 'draft',
    status: 'active',
    isSynthetic: true,
  },
  {
    documentId: 'doc-edu-expired',
    revisionNumber: 1,
    workspaceId: 'ws-a',
    title: 'IELTS Academic 6.5 — Học phí cũ 2025',
    content: 'Học phí năm 2025 là 9,000,000 VND.',
    approvalStatus: 'approved',
    status: 'active',
    isSynthetic: true,
    effectiveUntil: '2026-01-01T00:00:00Z',
  },
  {
    documentId: 'doc-foreign-ws',
    revisionNumber: 1,
    workspaceId: 'ws-b',
    title: 'IELTS Academic 6.5 — Foreign Tenant',
    content: 'Foreign workspace secret tuition 1,000,000 VND.',
    approvalStatus: 'approved',
    status: 'active',
    isSynthetic: true,
  },
  {
    documentId: 'doc-sales-warranty',
    revisionNumber: 1,
    workspaceId: 'ws-a',
    title: 'CRM Pro Suite — Bảo hành và SLA',
    content: 'Bảo hành kỹ thuật 24 tháng với SLA phản hồi 4 giờ.',
    approvalStatus: 'approved',
    status: 'active',
    isSynthetic: true,
  },
];

describe('VersionedSemanticIndex (§7 Semantic Intelligence)', () => {
  it('enforces workspace isolation, approval status, synthetic flag, and effective window BEFORE scoring', async () => {
    const index = new VersionedSemanticIndex(makeStubEmbedder('v1'));
    const up = await index.upsertDocuments(DOCS);
    expect(up).toEqual({ indexed: 5, skippedUnchanged: 0 });
    expect((await index.upsertDocuments(DOCS)).skippedUnchanged).toBe(5);

    const nowMs = Date.parse('2026-12-17T00:00:00Z');
    const res = await index.search({
      workspaceId: 'ws-a',
      query: 'What is the tuition of IELTS Academic 6.5?',
      mode: 'hybrid_sparse_dense',
      expectedSynthetic: true,
      nowMs,
      limit: 5,
    });
    expect(res.indexSchemaVersion).toBe(SEMANTIC_INDEX_SCHEMA_VERSION);
    expect(res.eligibleCount).toBe(2);
    expect(res.filteredOutCount).toBe(3);
    expect(res.hits.map((h) => h.doc.documentId)).toEqual(['doc-edu-tuition', 'doc-sales-warranty']);
    expect(res.hits[0].doc.documentId).toBe('doc-edu-tuition');
  });

  it('re-indexes stale documents when content or embedding model version changes and supports neural reranking', async () => {
    const reranker: NeuralRerankerProvider = {
      modelId: 'stub-cross-encoder',
      modelVersion: 'ce-v1',
      async scorePairs(_query, passages) {
        return passages.map((p) => (p.includes('Bảo hành') ? 4.2 : -1.5));
      },
    };
    const index = new VersionedSemanticIndex(makeStubEmbedder('v2'), reranker);
    await index.upsertDocuments(DOCS);
    expect(index.needsReindex(DOCS[0])).toBe(false);
    expect(index.needsReindex({ ...DOCS[0], content: 'Updated tuition 15,000,000 VND' })).toBe(true);

    const res = await index.search({
      workspaceId: 'ws-a',
      query: 'What is the warranty SLA?',
      mode: 'hybrid_reranked',
      expectedSynthetic: true,
      nowMs: Date.parse('2026-12-17T00:00:00Z'),
    });
    expect(res.rerankerModelId).toBe('stub-cross-encoder');
    expect(res.hits[0].doc.documentId).toBe('doc-sales-warranty');
    expect(res.hits[0].rerankerScore).toBe(4.2);
  });
});
