import { createHash } from 'node:crypto';
import { foldVietnameseForHybrid as fold } from './hybrid-retrieval-ranker';

export interface SemanticIndexDocument {
  readonly documentId: string;
  readonly revisionNumber: number;
  readonly workspaceId: string;
  readonly title: string;
  readonly content: string;
  readonly approvalStatus: string;
  readonly status: string;
  readonly isSynthetic: boolean;
  readonly effectiveFrom?: string | null;
  readonly effectiveUntil?: string | null;
}

export interface DenseEmbeddingProvider {
  readonly modelId: string;
  readonly modelVersion: string;
  readonly dimensions: number;
  embedBatch(texts: readonly string[], role: 'query' | 'passage'): Promise<readonly (readonly number[])[]>;
}

export interface NeuralRerankerProvider {
  readonly modelId: string;
  readonly modelVersion: string;
  scorePairs(query: string, passages: readonly string[]): Promise<readonly number[]>;
}

export type SemanticSearchMode = 'lexical' | 'dense' | 'hybrid_sparse_dense' | 'hybrid_reranked';

export interface SemanticIndexEntry {
  readonly key: string;
  readonly doc: SemanticIndexDocument;
  readonly contentSha256: string;
  readonly embeddingModelId: string;
  readonly embeddingModelVersion: string;
  readonly vector: readonly number[];
  readonly indexedAtUtc: string;
}

export interface SemanticSearchHit {
  readonly doc: SemanticIndexDocument;
  readonly score: number;
  readonly lexicalScore: number;
  readonly denseCosine: number;
  readonly rerankerScore: number | null;
}

export interface SemanticSearchResult {
  readonly mode: SemanticSearchMode;
  readonly indexSchemaVersion: string;
  readonly embeddingModelId: string;
  readonly embeddingModelVersion: string;
  readonly rerankerModelId: string | null;
  readonly eligibleCount: number;
  readonly filteredOutCount: number;
  readonly hits: readonly SemanticSearchHit[];
  readonly latencyMs: number;
}

export const SEMANTIC_INDEX_SCHEMA_VERSION = 'north-start-semantic-index/v1';

function tokenize(text: string): string[] {
  return fold(text).match(/[a-z0-9]{2,32}|[0-9]/g) ?? [];
}

function l2Normalize(vec: readonly number[]): readonly number[] {
  let normSq = 0;
  for (const v of vec) normSq += v * v;
  if (normSq <= 0) return vec.map(() => 0);
  const inv = 1 / Math.sqrt(normSq);
  return vec.map((v) => v * inv);
}

function dotProduct(a: readonly number[], b: readonly number[]): number {
  const len = Math.min(a.length, b.length);
  let sum = 0;
  for (let i = 0; i < len; i += 1) sum += a[i] * b[i];
  return sum;
}

function documentContentHash(doc: SemanticIndexDocument): string {
  return createHash('sha256')
    .update(`${doc.workspaceId}|${doc.documentId}|${doc.revisionNumber}|${doc.title}|${doc.content}`, 'utf8')
    .digest('hex');
}

function isGovernanceEligible(
  doc: SemanticIndexDocument,
  workspaceId: string,
  expectedSynthetic: boolean,
  nowMs: number,
): boolean {
  if (doc.workspaceId !== workspaceId) return false;
  if (doc.approvalStatus !== 'approved' || doc.status !== 'active') return false;
  if (doc.isSynthetic !== expectedSynthetic) return false;
  if (doc.effectiveFrom) {
    const fromMs = Date.parse(doc.effectiveFrom);
    if (Number.isFinite(fromMs) && nowMs < fromMs) return false;
  }
  if (doc.effectiveUntil) {
    const untilMs = Date.parse(doc.effectiveUntil);
    if (Number.isFinite(untilMs) && nowMs > untilMs) return false;
  }
  return true;
}

function computeBm25Scores(query: string, entries: readonly SemanticIndexEntry[]): readonly number[] {
  const qTerms = [...new Set(tokenize(query))];
  if (qTerms.length === 0 || entries.length === 0) return entries.map(() => 0);
  const n = entries.length;
  const df = new Map<string, number>();
  const docTokens = entries.map((entry) => {
    const titleSet = new Set(tokenize(entry.doc.title));
    const body = tokenize(entry.doc.content);
    const freq = new Map<string, number>();
    for (const t of body) freq.set(t, (freq.get(t) ?? 0) + 1);
    const unique = new Set([...titleSet, ...body]);
    for (const t of unique) df.set(t, (df.get(t) ?? 0) + 1);
    return { titleSet, freq, length: Math.max(body.length, 1) };
  });
  const avgLen = docTokens.reduce((s, d) => s + d.length, 0) / n;
  const k1 = 1.5;
  const b = 0.75;
  return docTokens.map(({ titleSet, freq, length }) => {
    let score = 0;
    for (const term of qTerms) {
      const count = df.get(term) ?? 0;
      if (count === 0) continue;
      const idf = Math.log(1 + (n - count + 0.5) / (count + 0.5));
      const tf = (freq.get(term) ?? 0) + (titleSet.has(term) ? 2.0 : 0);
      if (tf > 0) score += idf * ((tf * (k1 + 1)) / (tf + k1 * (1 - b + b * (length / avgLen))));
    }
    return score;
  });
}

/**
 * Versioned semantic embedding index with strict workspace/approval/effective-window pre-filtering,
 * automatic model/content staleness invalidation, sparse+dense RRF fusion, and optional neural reranking.
 */
export class VersionedSemanticIndex {
  private readonly entries = new Map<string, SemanticIndexEntry>();

  constructor(
    private readonly embedder: DenseEmbeddingProvider,
    private readonly reranker?: NeuralRerankerProvider,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  private entryKey(doc: Pick<SemanticIndexDocument, 'workspaceId' | 'documentId' | 'revisionNumber'>): string {
    return `${doc.workspaceId}::${doc.documentId}::r${doc.revisionNumber}`;
  }

  needsReindex(doc: SemanticIndexDocument): boolean {
    const existing = this.entries.get(this.entryKey(doc));
    if (!existing) return true;
    return (
      existing.contentSha256 !== documentContentHash(doc) ||
      existing.embeddingModelId !== this.embedder.modelId ||
      existing.embeddingModelVersion !== this.embedder.modelVersion ||
      existing.vector.length !== this.embedder.dimensions
    );
  }

  async upsertDocuments(docs: readonly SemanticIndexDocument[]): Promise<{ indexed: number; skippedUnchanged: number }> {
    const toIndex = docs.filter((d) => this.needsReindex(d));
    const skippedUnchanged = docs.length - toIndex.length;
    if (toIndex.length === 0) return { indexed: 0, skippedUnchanged };

    const texts = toIndex.map((d) => `${d.title}\n${d.content}`);
    const vectors = await this.embedder.embedBatch(texts, 'passage');
    if (vectors.length !== toIndex.length) {
      throw new Error(`EMBEDDING_COUNT_MISMATCH: expected ${toIndex.length}, got ${vectors.length}`);
    }
    const nowIso = this.clock().toISOString();
    for (let i = 0; i < toIndex.length; i += 1) {
      const doc = toIndex[i];
      const vec = l2Normalize(vectors[i]);
      if (vec.length !== this.embedder.dimensions) {
        throw new Error(`EMBEDDING_DIM_MISMATCH: expected ${this.embedder.dimensions}, got ${vec.length}`);
      }
      const key = this.entryKey(doc);
      this.entries.set(key, Object.freeze({
        key,
        doc,
        contentSha256: documentContentHash(doc),
        embeddingModelId: this.embedder.modelId,
        embeddingModelVersion: this.embedder.modelVersion,
        vector: Object.freeze(vec),
        indexedAtUtc: nowIso,
      }));
    }
    return { indexed: toIndex.length, skippedUnchanged };
  }

  removeDocument(workspaceId: string, documentId: string): number {
    let removed = 0;
    const prefix = `${workspaceId}::${documentId}::`;
    for (const key of [...this.entries.keys()]) {
      if (key.startsWith(prefix)) {
        this.entries.delete(key);
        removed += 1;
      }
    }
    return removed;
  }

  snapshotMetadata(): {
    readonly schemaVersion: string;
    readonly embeddingModelId: string;
    readonly embeddingModelVersion: string;
    readonly dimensions: number;
    readonly rerankerModelId: string | null;
    readonly totalEntries: number;
  } {
    return Object.freeze({
      schemaVersion: SEMANTIC_INDEX_SCHEMA_VERSION,
      embeddingModelId: this.embedder.modelId,
      embeddingModelVersion: this.embedder.modelVersion,
      dimensions: this.embedder.dimensions,
      rerankerModelId: this.reranker?.modelId ?? null,
      totalEntries: this.entries.size,
    });
  }

  async search(input: {
    readonly workspaceId: string;
    readonly query: string;
    readonly mode: SemanticSearchMode;
    readonly expectedSynthetic: boolean;
    readonly nowMs?: number;
    readonly limit?: number;
    readonly rerankTopK?: number;
  }): Promise<SemanticSearchResult> {
    const t0 = performance.now();
    const nowMs = input.nowMs ?? this.clock().getTime();
    const limit = Math.max(1, Math.min(input.limit ?? 5, 50));
    const allEntries = [...this.entries.values()];

    // Strict fail-closed governance pre-filter BEFORE any lexical/dense/reranker scoring
    const eligible = allEntries.filter((e) =>
      e.embeddingModelId === this.embedder.modelId &&
      e.embeddingModelVersion === this.embedder.modelVersion &&
      isGovernanceEligible(e.doc, input.workspaceId, input.expectedSynthetic, nowMs),
    );
    const filteredOutCount = allEntries.length - eligible.length;

    if (eligible.length === 0) {
      return Object.freeze({
        mode: input.mode,
        indexSchemaVersion: SEMANTIC_INDEX_SCHEMA_VERSION,
        embeddingModelId: this.embedder.modelId,
        embeddingModelVersion: this.embedder.modelVersion,
        rerankerModelId: input.mode === 'hybrid_reranked' ? (this.reranker?.modelId ?? null) : null,
        eligibleCount: 0,
        filteredOutCount,
        hits: Object.freeze([]),
        latencyMs: Number((performance.now() - t0).toFixed(3)),
      });
    }

    const bm25Scores = computeBm25Scores(input.query, eligible);
    let denseScores = eligible.map(() => 0);
    if (input.mode !== 'lexical') {
      const [qVecRaw] = await this.embedder.embedBatch([input.query], 'query');
      const qVec = l2Normalize(qVecRaw);
      denseScores = eligible.map((e) => dotProduct(qVec, e.vector));
    }

    // Compute RRF ranks for sparse + dense fusion
    const lexOrder = eligible.map((_, idx) => idx).sort((a, b) => bm25Scores[b] - bm25Scores[a]);
    const denseOrder = eligible.map((_, idx) => idx).sort((a, b) => denseScores[b] - denseScores[a]);
    const lexRank = new Map<number, number>();
    const denseRank = new Map<number, number>();
    lexOrder.forEach((idx, r) => lexRank.set(idx, r + 1));
    denseOrder.forEach((idx, r) => denseRank.set(idx, r + 1));
    const maxBm25 = Math.max(...bm25Scores, 1e-6);

    const kRrf = 30;
    const scored = eligible.map((entry, idx) => {
      const lexicalScore = bm25Scores[idx];
      const denseCosine = denseScores[idx];
      let score = lexicalScore;
      if (input.mode === 'dense') {
        score = denseCosine;
      } else if (input.mode === 'hybrid_sparse_dense' || input.mode === 'hybrid_reranked') {
        const rrf = (lexicalScore > 0 ? 1 / (kRrf + (lexRank.get(idx) ?? 100)) : 0) + 1.25 / (kRrf + (denseRank.get(idx) ?? 100));
        score = 0.55 * rrf + 0.30 * Math.max(denseCosine, 0) + 0.15 * (lexicalScore / maxBm25);
      }
      return { doc: entry.doc, score, lexicalScore, denseCosine, rerankerScore: null as number | null };
    });

    scored.sort((a, b) => b.score - a.score || a.doc.documentId.localeCompare(b.doc.documentId));

    let finalHits = scored;
    if (input.mode === 'hybrid_reranked' && this.reranker) {
      const topK = Math.min(input.rerankTopK ?? Math.max(limit * 3, 10), scored.length);
      const shortlist = scored.slice(0, topK);
      const passages = shortlist.map((h) => `${h.doc.title}. ${h.doc.content}`);
      const rerankScores = await this.reranker.scorePairs(input.query, passages);
      finalHits = shortlist
        .map((h, i) => ({
          ...h,
          rerankerScore: rerankScores[i] ?? 0,
          score: rerankScores[i] ?? 0,
        }))
        .sort((a, b) => b.score - a.score || a.doc.documentId.localeCompare(b.doc.documentId));
    }

    return Object.freeze({
      mode: input.mode,
      indexSchemaVersion: SEMANTIC_INDEX_SCHEMA_VERSION,
      embeddingModelId: this.embedder.modelId,
      embeddingModelVersion: this.embedder.modelVersion,
      rerankerModelId: input.mode === 'hybrid_reranked' ? (this.reranker?.modelId ?? null) : null,
      eligibleCount: eligible.length,
      filteredOutCount,
      hits: Object.freeze(finalHits.slice(0, limit)),
      latencyMs: Number((performance.now() - t0).toFixed(3)),
    });
  }
}
