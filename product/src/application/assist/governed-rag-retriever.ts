import type { AuthContext, AuthRole } from '../../ports/auth';
import { DurableAgentRuntimeError } from '../../ports/durable-agent-runtime';
import { expandVietnameseCommercialQuery, extractCommercialEntities, foldVietnameseForHybrid } from '../knowledge/hybrid-retrieval-ranker';

export const E5_EMBEDDING_MODEL_ID = 'intfloat/multilingual-e5-small';
export const E5_EMBEDDING_DIMENSION = 384;
export const MMARCO_RERANKER_MODEL_ID = 'cross-encoder/mmarco-mMiniLMv2-L12-H384-v1';

const LOOPBACK_HTTP_RE = /^http:\/\/(?:127\.0\.0\.1|localhost):\d{1,5}(?:\/|$)/;
const CONFLICT_TOPICS = ['hoan', 'giam', 'chiet', 'khau', 'sla', 'bao', 'hoc phi', 'tuition', 'refund', 'gia'] as const;
const STOPWORDS = new Set([
  'anh', 'ban', 'cac', 'can', 'chi', 'cho', 'co', 'cua', 'da', 'dang', 'de', 'den', 'duoc', 'em', 'gi',
  'khong', 'khi', 'la', 'ma', 'minh', 'mot', 'muon', 'nay', 'nao', 'nen', 'nhung', 'sao', 'se', 'tai',
  'theo', 'thi', 'trong', 'tu', 'va', 've', 'voi', 'xin', 'the', 'and', 'for',
]);

export type GovernedApprovalStatus = 'approved' | 'draft' | 'archived' | 'revoked';
export type GovernedDocumentStatus = 'active' | 'tombstoned' | 'archived' | 'revoked';

export interface GovernedRagChunkRecord {
  readonly chunkId: string;
  readonly documentId: string;
  readonly version: number;
  readonly workspaceId: string;
  readonly title: string;
  readonly content: string;
  readonly approvalStatus: GovernedApprovalStatus;
  readonly documentStatus?: GovernedDocumentStatus;
  readonly isRemoved?: boolean;
  readonly excludeFromAiRetrieval?: boolean;
  readonly allowedRoles?: readonly AuthRole[];
  readonly effectiveFrom?: string | null;
  readonly effectiveUntil?: string | null;
  readonly embedding?: readonly number[];
  readonly topicKey?: string;
}

export interface RagDocumentAuthorizationState {
  readonly documentId: string;
  readonly workspaceId: string;
  readonly version: number;
  readonly approvalStatus: GovernedApprovalStatus;
  readonly documentStatus: GovernedDocumentStatus;
  readonly isRemoved: boolean;
  readonly excludeFromAiRetrieval: boolean;
  readonly allowedRoles?: readonly AuthRole[];
  readonly effectiveFrom?: string | null;
  readonly effectiveUntil?: string | null;
}

export interface GovernedRagSource {
  listCandidateChunks(workspaceId: string, options?: { readonly query?: string; readonly actorRole?: AuthRole; readonly limit?: number; readonly includeEmbeddings?: boolean }): Promise<readonly GovernedRagChunkRecord[]>;
  getDocumentAuthorization(workspaceId: string, documentId: string): Promise<RagDocumentAuthorizationState | null>;
  getDocumentAuthorizationsBatch?(workspaceId: string, documentIds: readonly string[]): Promise<ReadonlyMap<string, RagDocumentAuthorizationState>>;
  upsertChunkEmbeddings?(
    workspaceId: string,
    entries: readonly { readonly chunkId: string; readonly documentId: string; readonly modelId: string; readonly embedding: readonly number[] }[],
  ): Promise<void>;
}
export interface RagEmbeddingProvider {
  readonly modelId: string;
  readonly dimension: number;
  embedQuery(text: string): Promise<readonly number[]>;
  embedPassages?(texts: readonly string[]): Promise<readonly (readonly number[])[]>;
}
export interface RagRerankCandidate { readonly chunkId: string; readonly documentId: string; readonly text: string; }
export interface RagCrossEncoderReranker {
  readonly modelId: string;
  score(query: string, candidates: readonly RagRerankCandidate[]): Promise<readonly number[]>;
}
export interface GovernedRagCitation {
  readonly documentId: string;
  readonly version: number;
  readonly chunkId: string;
  readonly title: string;
  readonly excerpt: string;
  readonly score: number;
  readonly rerankerUsed: boolean;
}
export interface GovernedRagConflict {
  readonly documentIdA: string; readonly versionA: number;
  readonly documentIdB: string; readonly versionB: number;
  readonly reason: string;
}
export interface GovernedRagQueryResult {
  readonly status: 'GROUNDED' | 'ABSTAIN_INSUFFICIENT_EVIDENCE';
  readonly abstentionReason: 'NO_AUTHORIZED_EVIDENCE_ABOVE_THRESHOLD' | 'CONFLICTING_VERSIONS_UNRESOLVED' | null;
  readonly retrievalMode: 'hybrid_e5_semantic' | 'lexical_vietnamese_fallback';
  readonly rerankerUsed: boolean;
  readonly citations: readonly GovernedRagCitation[];
  readonly conflicts: readonly GovernedRagConflict[];
  readonly filteredOutCount: number;
  readonly recheckedDroppedCount: number;
  readonly autoSendForbidden: true;
  readonly commercialStateMutated: false;
}
export interface GovernedRagDeps {
  readonly source: GovernedRagSource;
  readonly embeddingProvider?: RagEmbeddingProvider;
  readonly reranker?: RagCrossEncoderReranker;
  readonly minScoreThreshold?: number;
  readonly topK?: number;
  readonly clock?: () => Date;
}

function requireActor(actor: AuthContext | null): AuthContext {
  if (!actor?.workspaceId?.trim() || !actor.userId?.trim()) throw new DurableAgentRuntimeError('UNAUTHORIZED', 401, 'Authenticated session required');
  if (actor.isDemo) throw new DurableAgentRuntimeError('FORBIDDEN', 403, 'Demo actor cannot access Governed RAG');
  return actor;
}

function isAuthorizedState(
  state: Pick<GovernedRagChunkRecord, 'workspaceId' | 'approvalStatus' | 'documentStatus' | 'isRemoved' | 'excludeFromAiRetrieval' | 'allowedRoles' | 'effectiveFrom' | 'effectiveUntil'>,
  auth: AuthContext,
  nowMs: number,
): boolean {
  if (state.workspaceId !== auth.workspaceId || state.approvalStatus !== 'approved') return false;
  if (state.documentStatus !== undefined && state.documentStatus !== 'active') return false;
  if (state.isRemoved === true || state.excludeFromAiRetrieval === true) return false;
  if (state.allowedRoles && state.allowedRoles.length > 0 && !state.allowedRoles.includes(auth.role)) return false;
  if (state.effectiveFrom && !(Date.parse(state.effectiveFrom) <= nowMs)) return false;
  if (state.effectiveUntil && !(Date.parse(state.effectiveUntil) > nowMs)) return false;
  return true;
}

export const isValidEmbeddingVector = (vec: unknown, dimension = E5_EMBEDDING_DIMENSION): vec is readonly number[] =>
  Array.isArray(vec) && vec.length === dimension && vec.every((n) => typeof n === 'number' && Number.isFinite(n));

export function cosineSimilarityDense(a: readonly number[], b: readonly number[]): number {
  if (a.length !== b.length || a.length === 0) return 0;
  let dot = 0, normA = 0, normB = 0;
  for (let i = 0; i < a.length; i += 1) { dot += a[i] * b[i]; normA += a[i] * a[i]; normB += b[i] * b[i]; }
  return normA === 0 || normB === 0 ? 0 : Math.max(0, dot / (Math.sqrt(normA) * Math.sqrt(normB)));
}

const tokenizeVietnamese = (raw: string): string[] =>
  (foldVietnameseForHybrid(expandVietnameseCommercialQuery(raw)).match(/[a-z0-9]{2,32}/g) ?? []).filter((t) => !STOPWORDS.has(t));

function scoreLexicalBm25(query: string, chunks: readonly GovernedRagChunkRecord[]): Map<string, number> {
  const queryTokens = [...new Set(tokenizeVietnamese(query))];
  const scores = new Map<string, number>();
  if (queryTokens.length === 0 || chunks.length === 0) return scores;
  const docs = chunks.map((chunk) => {
    const titleSet = new Set(tokenizeVietnamese(chunk.title));
    const bodyTokens = tokenizeVietnamese(chunk.content);
    const tf = new Map<string, number>();
    for (const t of bodyTokens) tf.set(t, (tf.get(t) ?? 0) + 1);
    return { chunk, titleSet, tf, len: Math.max(1, bodyTokens.length) };
  });
  const avgLen = docs.reduce((acc, d) => acc + d.len, 0) / docs.length;
  const df = new Map<string, number>();
  for (const qt of queryTokens) df.set(qt, docs.filter((d) => (d.tf.get(qt) ?? 0) > 0 || d.titleSet.has(qt)).length);
  const queryEntities = extractCommercialEntities(query);
  for (const d of docs) {
    let bm25 = 0;
    let matchedTokens = 0;
    for (const qt of queryTokens) {
      const freq = d.tf.get(qt) ?? 0;
      const inTitle = d.titleSet.has(qt);
      if (freq === 0 && !inTitle) continue;
      matchedTokens += 1;
      const docFreq = df.get(qt) ?? 1;
      const idf = Math.log(1 + (docs.length - docFreq + 0.5) / (docFreq + 0.5)) + 0.5;
      if (freq > 0) bm25 += idf * ((freq * 2.2) / (freq + 1.2 * (0.25 + (0.75 * d.len) / avgLen)));
      if (inTitle) bm25 += idf * 0.9;
    }
    let norm = Math.min(1, bm25 / (queryTokens.length * 1.35));
    const docEntities = extractCommercialEntities(`${d.chunk.title} ${d.chunk.content}`);
    const hasJlptMatch = queryEntities.jlptLevels.some((l) => docEntities.jlptLevels.includes(l));
    const hasProductMatch = queryEntities.productCodes.some((c) => docEntities.productCodes.includes(c));
    if (hasJlptMatch) norm = Math.min(1, norm + 0.15);
    if (hasProductMatch) norm = Math.min(1, norm + 0.1);
    if (
      !hasJlptMatch &&
      !hasProductMatch &&
      ((queryTokens.length >= 3 && matchedTokens <= 1) ||
        (queryTokens.length >= 5 && matchedTokens / queryTokens.length < 0.4))
    ) {
      norm = Math.min(norm, 0.18);
    }
    scores.set(d.chunk.chunkId, Number(norm.toFixed(6)));
  }
  return scores;
}

function hasDistinctSubEntity(titleA: string, titleB: string): boolean {
  const a = foldVietnameseForHybrid(titleA);
  const b = foldVietnameseForHybrid(titleB);
  const lvA: readonly string[] = a.match(/\b(?:n[1-5]|ielts|toeic|kaiwa|tokutei)\b/g) ?? [];
  const lvB: readonly string[] = b.match(/\b(?:n[1-5]|ielts|toeic|kaiwa|tokutei)\b/g) ?? [];
  if (lvA.length > 0 && lvB.length > 0 && !lvA.some((x) => lvB.includes(x))) return true;
  const regA: readonly string[] = a.match(/\b(?:ha noi|tp\.?hcm|binh duong|cau giay|quan 3)\b/g) ?? [];
  const regB: readonly string[] = b.match(/\b(?:ha noi|tp\.?hcm|binh duong|cau giay|quan 3)\b/g) ?? [];
  if (regA.length > 0 && regB.length > 0 && !regA.some((x) => regB.includes(x))) return true;
  return false;
}

function detectUnresolvedConflicts(candidates: readonly GovernedRagChunkRecord[]): GovernedRagConflict[] {
  const conflicts: GovernedRagConflict[] = [];
  const top = candidates.slice(0, 4);
  for (let i = 0; i < top.length; i += 1) {
    for (let j = i + 1; j < top.length; j += 1) {
      const a = top[i], b = top[j];
      const sameDocDiffVer = a.documentId === b.documentId && a.version !== b.version;
      const specificTopicKey = Boolean(
        a.topicKey && b.topicKey && a.topicKey !== 'general' && a.topicKey === b.topicKey
          && (a.documentId !== b.documentId || a.version !== b.version),
      );
      const sharedTopic = CONFLICT_TOPICS.find((kw) => foldVietnameseForHybrid(a.title).includes(kw) && foldVietnameseForHybrid(b.title).includes(kw));
      if (!sameDocDiffVer && !specificTopicKey && !sharedTopic) continue;
      if (!sameDocDiffVer && hasDistinctSubEntity(a.title, b.title)) continue;
      const textA = `${a.title} ${a.content}`, textB = `${b.title} ${b.content}`;
      const entA = extractCommercialEntities(textA), entB = extractCommercialEntities(textB);
      const daysA = [...new Set((foldVietnameseForHybrid(textA).match(/\b\d{1,3}\s*ngay\b/g) ?? []).map((m) => m.replace(/\s+/g, '')))];
      const daysB = [...new Set((foldVietnameseForHybrid(textB).match(/\b\d{1,3}\s*ngay\b/g) ?? []).map((m) => m.replace(/\s+/g, '')))];
      if ((entA.prices.length === 1 && entB.prices.length === 1 && entA.prices[0] !== entB.prices[0]) ||
          (entA.percentages.length === 1 && entB.percentages.length === 1 && entA.percentages[0] !== entB.percentages[0]) ||
          (daysA.length === 1 && daysB.length === 1 && daysA[0] !== daysB[0])) {
        conflicts.push(Object.freeze({
          documentIdA: a.documentId, versionA: a.version, documentIdB: b.documentId, versionB: b.version,
          reason: sameDocDiffVer
            ? `Conflicting claims across document ${a.documentId} v${a.version} and v${b.version}`
            : `Conflicting policy claims between ${a.documentId}@v${a.version} and ${b.documentId}@v${b.version}`,
        }));
      }
    }
  }
  return conflicts;
}

export function decomposeCompoundQuery(query: string): readonly string[] {
  const parts = query
    .split(/\s+(?:và\s+cho\s+biết|và|cũng\s+như|đồng\s+thời|and|plus)\s+|[;?\n]+/i)
    .map((p) => p.trim())
    .filter((p) => p.length >= 4);
  const unique = [...new Set(parts)];
  return unique.length > 1 ? Object.freeze(unique.slice(0, 3)) : Object.freeze([query]);
}

export class GovernedRagRetriever {
  private readonly minScoreThreshold: number;
  private readonly topK: number;
  private readonly clock: () => Date;

  constructor(private readonly deps: GovernedRagDeps) {
    this.minScoreThreshold = deps.minScoreThreshold ?? 0.25;
    this.topK = Math.max(1, Math.min(20, Math.floor(deps.topK ?? 5)));
    this.clock = deps.clock ?? (() => new Date());
  }

  private abstain(
    reason: 'NO_AUTHORIZED_EVIDENCE_ABOVE_THRESHOLD' | 'CONFLICTING_VERSIONS_UNRESOLVED',
    retrievalMode: 'hybrid_e5_semantic' | 'lexical_vietnamese_fallback',
    rerankerUsed: boolean, filteredOutCount: number, recheckedDroppedCount: number,
    conflicts: readonly GovernedRagConflict[] = [],
  ): GovernedRagQueryResult {
    return Object.freeze({
      status: 'ABSTAIN_INSUFFICIENT_EVIDENCE' as const, abstentionReason: reason, retrievalMode, rerankerUsed,
      citations: Object.freeze([]), conflicts: Object.freeze(conflicts), filteredOutCount, recheckedDroppedCount,
      autoSendForbidden: true as const, commercialStateMutated: false as const,
    });
  }

  async retrieve(
    actor: AuthContext | null,
    input: { readonly query: string; readonly limit?: number; readonly minScoreThreshold?: number; readonly asOfIso?: string; readonly enableDecompositionRetry?: boolean },
  ): Promise<GovernedRagQueryResult> {
    const primary = await this.retrieveSingle(actor, input);
    if (
      primary.status === 'GROUNDED' ||
      primary.abstentionReason === 'CONFLICTING_VERSIONS_UNRESOLVED' ||
      input.enableDecompositionRetry === false
    ) {
      return primary;
    }
    const subQueries = decomposeCompoundQuery(input.query);
    if (subQueries.length <= 1) return primary;
    const mergedByChunk = new Map<string, GovernedRagCitation>();
    let anySemantic = primary.retrievalMode === 'hybrid_e5_semantic';
    let anyReranked = primary.rerankerUsed;
    let totalFiltered = primary.filteredOutCount;
    let totalDropped = primary.recheckedDroppedCount;
    for (const sub of subQueries) {
      const subRes = await this.retrieveSingle(actor, { query: sub, limit: input.limit, minScoreThreshold: input.minScoreThreshold, asOfIso: input.asOfIso });
      if (subRes.abstentionReason === 'CONFLICTING_VERSIONS_UNRESOLVED') return subRes;
      if (subRes.retrievalMode === 'hybrid_e5_semantic') anySemantic = true;
      if (subRes.rerankerUsed) anyReranked = true;
      totalFiltered += subRes.filteredOutCount;
      totalDropped += subRes.recheckedDroppedCount;
      for (const c of subRes.citations) {
        const prev = mergedByChunk.get(c.chunkId);
        if (!prev || c.score > prev.score) mergedByChunk.set(c.chunkId, c);
      }
    }
    if (mergedByChunk.size === 0) return primary;
    const limit = Math.max(1, Math.min(20, Math.floor(input.limit ?? this.topK)));
    return Object.freeze({
      status: 'GROUNDED' as const, abstentionReason: null,
      retrievalMode: anySemantic ? 'hybrid_e5_semantic' : 'lexical_vietnamese_fallback',
      rerankerUsed: anyReranked,
      citations: Object.freeze([...mergedByChunk.values()].sort((a, b) => b.score - a.score || a.documentId.localeCompare(b.documentId)).slice(0, limit)),
      conflicts: Object.freeze([]), filteredOutCount: totalFiltered, recheckedDroppedCount: totalDropped,
      autoSendForbidden: true as const, commercialStateMutated: false as const,
    });
  }

  private async retrieveSingle(
    actor: AuthContext | null,
    input: { readonly query: string; readonly limit?: number; readonly minScoreThreshold?: number; readonly asOfIso?: string },
  ): Promise<GovernedRagQueryResult> {
    const auth = requireActor(actor);
    if (!input || typeof input.query !== 'string' || input.query.trim().length < 2 || input.query.length > 600) {
      throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'RAG query must be 2..600 characters');
    }
    const query = input.query.trim();
    const limit = Math.max(1, Math.min(20, Math.floor(input.limit ?? this.topK)));
    const threshold = input.minScoreThreshold ?? this.minScoreThreshold;
    const parsedAsOf = input.asOfIso ? Date.parse(input.asOfIso) : Number.NaN;
    const nowMs = Number.isFinite(parsedAsOf) ? parsedAsOf : this.clock().getTime();

    const rawChunks = await this.deps.source.listCandidateChunks(auth.workspaceId, {
      query,
      actorRole: auth.role,
      limit: Math.max(250, limit * 40),
      includeEmbeddings: Boolean(this.deps.embeddingProvider),
    });
    const eligible: GovernedRagChunkRecord[] = [];
    let filteredOutCount = 0;
    for (const chunk of rawChunks) {
      if (isAuthorizedState(chunk, auth, nowMs)) eligible.push(chunk);
      else filteredOutCount += 1;
    }
    if (eligible.length === 0) return this.abstain('NO_AUTHORIZED_EVIDENCE_ABOVE_THRESHOLD', 'lexical_vietnamese_fallback', false, filteredOutCount, 0);

    const lexicalScores = scoreLexicalBm25(query, eligible);
    let queryEmbedding: readonly number[] | null = null;
    let retrievalMode: 'hybrid_e5_semantic' | 'lexical_vietnamese_fallback' = 'lexical_vietnamese_fallback';

    if (this.deps.embeddingProvider) {
      try {
        const vec = await this.deps.embeddingProvider.embedQuery(`query: ${query}`);
        if (isValidEmbeddingVector(vec, this.deps.embeddingProvider.dimension || E5_EMBEDDING_DIMENSION)) queryEmbedding = vec;
      } catch { queryEmbedding = null; }
    }

    const chunkVectors = new Map<string, readonly number[]>();
    if (queryEmbedding) {
      const missing: GovernedRagChunkRecord[] = [];
      for (const c of eligible) {
        if (isValidEmbeddingVector(c.embedding, queryEmbedding.length)) chunkVectors.set(c.chunkId, c.embedding);
        else missing.push(c);
      }
      if (missing.length > 0 && this.deps.embeddingProvider?.embedPassages) {
        try {
          const embedded = await this.deps.embeddingProvider.embedPassages(missing.map((c) => `passage: ${c.title}. ${c.content}`));
          if (embedded.length === missing.length) {
            const toPersist: Array<{ readonly chunkId: string; readonly documentId: string; readonly modelId: string; readonly embedding: readonly number[] }> = [];
            missing.forEach((c, idx) => {
              if (isValidEmbeddingVector(embedded[idx], queryEmbedding!.length)) {
                chunkVectors.set(c.chunkId, embedded[idx]);
                toPersist.push({
                  chunkId: c.chunkId,
                  documentId: c.documentId,
                  modelId: this.deps.embeddingProvider!.modelId,
                  embedding: embedded[idx],
                });
              }
            });
            if (toPersist.length > 0 && this.deps.source.upsertChunkEmbeddings) {
              await this.deps.source.upsertChunkEmbeddings(auth.workspaceId, toPersist).catch(() => undefined);
            }
          }
        } catch { /* fallback to lexical */ }
      }
      if (chunkVectors.size > 0) retrievalMode = 'hybrid_e5_semantic';
    }

    let scored = eligible.map((chunk) => {
      const lex = lexicalScores.get(chunk.chunkId) ?? 0;
      const vec = chunkVectors.get(chunk.chunkId);
      const semRaw = queryEmbedding && vec ? cosineSimilarityDense(queryEmbedding, vec) : 0;
      // Calibrate multilingual-e5 cosine floor (~0.78 noise baseline -> 0.0, 0.92 strong match -> 1.0)
      const semCal = queryEmbedding && vec ? Math.max(0, Math.min(1, (semRaw - 0.78) / 0.14)) : 0;
      return {
        chunk,
        score: retrievalMode === 'hybrid_e5_semantic' && vec ? Number((0.60 * semCal + 0.40 * lex).toFixed(6)) : lex,
        rawSem: semRaw,
      };
    });
    scored.sort((a, b) => b.score - a.score || b.rawSem - a.rawSem || a.chunk.documentId.localeCompare(b.chunk.documentId));

    let rerankerUsed = false;
    const shortlist = scored.slice(0, Math.max(limit * 3, 12));
    if (this.deps.reranker && shortlist.length > 0) {
      try {
        const rerankScores = await this.deps.reranker.score(query, shortlist.map((s) => ({ chunkId: s.chunk.chunkId, documentId: s.chunk.documentId, text: `${s.chunk.title}\n${s.chunk.content}` })));
        if (rerankScores.length === shortlist.length && rerankScores.every((n) => typeof n === 'number' && Number.isFinite(n))) {
          rerankerUsed = true;
          scored = shortlist.map((item, idx) => ({ chunk: item.chunk, score: Number(Math.max(0, Math.min(1, rerankScores[idx])).toFixed(6)), rawSem: item.rawSem }));
          scored.sort((a, b) => b.score - a.score || a.chunk.documentId.localeCompare(b.chunk.documentId));
        }
      } catch { rerankerUsed = false; }
    }

    // Filter threshold & bounded top candidates BEFORE fetch-time auth recheck (eliminates N+1 PG auth loop!)
    const candidatesToRecheck = scored.filter((i) => i.score >= threshold).slice(0, Math.max(limit * 3, 12));
    const authCache = new Map<string, RagDocumentAuthorizationState | null>();
    if (candidatesToRecheck.length > 0 && typeof this.deps.source.getDocumentAuthorizationsBatch === 'function') {
      const uniqueDocIds = [...new Set(candidatesToRecheck.map((i) => i.chunk.documentId))];
      const batch = await this.deps.source.getDocumentAuthorizationsBatch(auth.workspaceId, uniqueDocIds);
      for (const id of uniqueDocIds) authCache.set(id, batch.get(id) ?? null);
    }
    // Track documents with multiple distinct approved versions present in candidates (unresolved conflict)
    const docVersionsInCandidates = new Map<string, Set<number>>();
    for (const item of candidatesToRecheck) {
      const set = docVersionsInCandidates.get(item.chunk.documentId) ?? new Set<number>();
      set.add(item.chunk.version);
      docVersionsInCandidates.set(item.chunk.documentId, set);
    }
    const rechecked: Array<{ readonly chunk: GovernedRagChunkRecord; readonly score: number }> = [];
    let recheckedDroppedCount = 0;
    for (const item of candidatesToRecheck) {
      if (!authCache.has(item.chunk.documentId)) {
        authCache.set(item.chunk.documentId, await this.deps.source.getDocumentAuthorization(auth.workspaceId, item.chunk.documentId));
      }
      const fresh = authCache.get(item.chunk.documentId);
      const hasMultiVersionConflict = (docVersionsInCandidates.get(item.chunk.documentId)?.size ?? 0) > 1;
      if (!fresh || !isAuthorizedState(fresh, auth, nowMs) || (!hasMultiVersionConflict && fresh.version !== item.chunk.version)) {
        recheckedDroppedCount += 1;
        continue;
      }
      rechecked.push(item);
    }

    const aboveThreshold = rechecked.slice(0, limit);
    if (aboveThreshold.length === 0) return this.abstain('NO_AUTHORIZED_EVIDENCE_ABOVE_THRESHOLD', retrievalMode, rerankerUsed, filteredOutCount, recheckedDroppedCount);

    const conflicts = detectUnresolvedConflicts(aboveThreshold.map((i) => i.chunk));
    if (conflicts.length > 0) return this.abstain('CONFLICTING_VERSIONS_UNRESOLVED', retrievalMode, rerankerUsed, filteredOutCount, recheckedDroppedCount, conflicts);

    const citations: GovernedRagCitation[] = aboveThreshold.map(({ chunk, score }) => Object.freeze({
      documentId: chunk.documentId, version: chunk.version, chunkId: chunk.chunkId,
      title: chunk.title, excerpt: chunk.content.slice(0, 400), score, rerankerUsed,
    }));
    return Object.freeze({
      status: 'GROUNDED' as const, abstentionReason: null, retrievalMode, rerankerUsed,
      citations: Object.freeze(citations), conflicts: Object.freeze([]), filteredOutCount, recheckedDroppedCount,
      autoSendForbidden: true as const, commercialStateMutated: false as const,
    });
  }
}

export function createLocalHttpCrossEncoderReranker(options: {
  readonly endpointUrl: string; readonly modelId?: string; readonly timeoutMs?: number; readonly fetchImpl?: typeof fetch;
}): RagCrossEncoderReranker {
  if (!LOOPBACK_HTTP_RE.test(options.endpointUrl)) throw new DurableAgentRuntimeError('FORBIDDEN', 403, 'Local cross-encoder reranker requires loopback HTTP endpoint');
  const modelId = options.modelId ?? MMARCO_RERANKER_MODEL_ID;
  const timeoutMs = Math.max(200, Math.min(10_000, Math.floor(options.timeoutMs ?? 2_500)));
  const fetchImpl = options.fetchImpl ?? fetch;
  return {
    modelId,
    async score(query, candidates) {
      const res = await fetchImpl(options.endpointUrl, {
        method: 'POST', headers: { 'content-type': 'application/json' }, redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs), body: JSON.stringify({ model: modelId, query, documents: candidates.map((c) => c.text) }),
      });
      if (!res.ok) throw new Error(`Reranker HTTP ${res.status}`);
      const payload = (await res.json()) as { scores?: unknown };
      if (!Array.isArray(payload.scores) || payload.scores.length !== candidates.length) throw new Error('Invalid reranker score array');
      return payload.scores.map((s) => Number(s));
    },
  };
}
