/**
 * KB-01 Native Knowledge Domain — Types, Normalization, Deterministic Chunking, and Lexical Retrieval.
 *
 * Framework-independent domain core (no NestJS, no pg, no paid model/embedding services).
 *
 * Guardrails:
 * - Workspace-scoped only; never mutates Customer, Lead, Handoff, Outcome, or CE-1 state (I-01, I-03, I-07).
 * - Revisions are immutable and append-only; superseding a document appends a new revision (I-05).
 * - Source provenance is explicit on every revision; synthetic flag is explicit and immutable (I-12).
 * - Retention/deletion policy boundary: retention planning/expiry and soft-tombstone deactivation are
 *   allowed ONLY for synthetic knowledge fixtures with explicit audit; immutable revision history is
 *   never overwritten or physically deleted while under immutable-history policy (I-05, ADR-009,
 *   RFC-DATA-LIFECYCLE).
 */

export const KNOWLEDGE_CHUNKER_VERSION = 'lexical-v1' as const;
export const KNOWLEDGE_RETRIEVAL_MODE = 'deterministic-lexical-v1' as const;

export const KNOWLEDGE_SOURCE_KINDS = [
  'synthetic_fixture',
  'manual_upload',
  'playbook',
  'faq',
  'policy_doc',
  'workspace_authored',
  'approved_manual',
] as const;

export type KnowledgeSourceKind = (typeof KNOWLEDGE_SOURCE_KINDS)[number];

export const KNOWLEDGE_CATEGORIES = [
  'course_catalog',
  'tuition_policy',
  'faq',
  'sales_playbook',
  'sop',
  'general',
] as const;

export type KnowledgeCategory = (typeof KNOWLEDGE_CATEGORIES)[number];

export const KNOWLEDGE_APPROVAL_STATUSES = ['draft', 'approved'] as const;
export type KnowledgeApprovalStatus = (typeof KNOWLEDGE_APPROVAL_STATUSES)[number];

export const KNOWLEDGE_DOCUMENT_STATUSES = ['active', 'tombstoned'] as const;
export type KnowledgeDocumentStatus = (typeof KNOWLEDGE_DOCUMENT_STATUSES)[number];

export const KNOWLEDGE_RETENTION_MODES = ['retain_indefinitely', 'synthetic_ttl_tombstone'] as const;
export type KnowledgeRetentionMode = (typeof KNOWLEDGE_RETENTION_MODES)[number];

export interface KnowledgeSourceProvenance {
  readonly sourceKind: KnowledgeSourceKind;
  readonly sourceSystem: string;
  readonly sourceRef: string;
  readonly sourceUri?: string;
  readonly capturedAt: string;
  readonly author?: string;
}

export interface KnowledgeRetentionPolicy {
  readonly mode: KnowledgeRetentionMode;
  /** Required when mode === 'synthetic_ttl_tombstone'; bounded to 1..604800 seconds (<= 7d, ADR-009). */
  readonly ttlSeconds?: number;
  readonly expiresAt?: string;
}

export interface KnowledgeChunkDraft {
  readonly chunkIndex: number;
  readonly startOffset: number;
  readonly endOffset: number;
  readonly content: string;
  readonly normalizedTokens: readonly string[];
  readonly tokenCount: number;
}

export interface KnowledgeChunkRecord extends KnowledgeChunkDraft {
  readonly chunkId: string;
  readonly documentId: string;
  readonly revisionId: string;
  readonly revisionNumber: number;
  readonly workspaceId: string;
}

export interface KnowledgeRevisionSummary {
  readonly revisionId: string;
  readonly documentId: string;
  readonly workspaceId: string;
  readonly revisionNumber: number;
  readonly supersedesRevisionId: string | null;
  readonly title: string;
  readonly contentDigest: {
    readonly alg: 'HMAC-SHA256';
    readonly kid: string;
    readonly value: string;
  };
  readonly chunkerVersion: typeof KNOWLEDGE_CHUNKER_VERSION;
  readonly chunkCount: number;
  readonly isSynthetic: boolean;
  readonly category: KnowledgeCategory;
  readonly approvalStatus: KnowledgeApprovalStatus;
  readonly approvedBy: string | null;
  readonly approvedAt: string | null;
  readonly effectiveFrom: string | null;
  readonly effectiveUntil: string | null;
  readonly provenance: KnowledgeSourceProvenance;
  readonly retention: KnowledgeRetentionPolicy;
  readonly createdBy: string;
  readonly createdAt: string;
}

export interface KnowledgeDocumentView {
  readonly documentId: string;
  readonly workspaceId: string;
  readonly externalKey: string;
  readonly status: KnowledgeDocumentStatus;
  readonly currentRevisionId: string;
  readonly currentRevisionNumber: number;
  readonly isSynthetic: boolean;
  readonly category: KnowledgeCategory;
  readonly approvalStatus: KnowledgeApprovalStatus;
  readonly approvedBy: string | null;
  readonly approvedAt: string | null;
  readonly effectiveFrom: string | null;
  readonly effectiveUntil: string | null;
  readonly allowedRoles?: readonly string[] | null;
  readonly excludeFromAiRetrieval?: boolean;
  readonly title: string;
  readonly provenance: KnowledgeSourceProvenance;
  readonly retention: KnowledgeRetentionPolicy;
  readonly tombstonedAt: string | null;
  readonly tombstonedBy: string | null;
  readonly tombstoneReason: string | null;
  readonly createdBy: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface KnowledgeSearchHit {
  readonly documentId: string;
  readonly externalKey: string;
  readonly title: string;
  readonly revisionId: string;
  readonly revisionNumber: number;
  readonly chunkId: string;
  readonly chunkIndex: number;
  readonly snippet: string;
  readonly matchedTerms: readonly string[];
  readonly score: number;
  readonly isSynthetic: boolean;
  readonly provenance: KnowledgeSourceProvenance;
}

export interface LexicalCandidateChunk {
  readonly documentId: string;
  readonly externalKey: string;
  readonly title: string;
  readonly revisionId: string;
  readonly revisionNumber: number;
  readonly chunkId: string;
  readonly chunkIndex: number;
  readonly content: string;
  readonly normalizedTokens: readonly string[];
  readonly isSynthetic: boolean;
  readonly provenance: KnowledgeSourceProvenance;
}

export const MAX_KNOWLEDGE_TITLE_LEN = 200;
export const MAX_KNOWLEDGE_CONTENT_BYTES = 65_536;
export const MAX_KNOWLEDGE_EXTERNAL_KEY_LEN = 128;
export const MAX_KNOWLEDGE_QUERY_LEN = 256;
export const MAX_KNOWLEDGE_SYNTHETIC_TTL_SECONDS = 604_800; // 7 days (ADR-009 upper bound for disposable fixtures)
export const DEFAULT_CHUNK_MAX_CHARS = 480;
export const DEFAULT_CHUNK_OVERLAP_CHARS = 80;

/**
 * Deterministic Unicode-aware lexical tokenizer.
 * Normalizes NFKC + diacritic folding + lowercase so Vietnamese and ASCII queries match
 * deterministically without external NLP/embedding services.
 */
export function tokenizeLexical(text: string): string[] {
  if (typeof text !== 'string' || text.length === 0) return [];
  const folded = text
    .normalize('NFKD')
    .replace(/\p{Diacritic}+/gu, '')
    .replace(/đ/gi, 'd')
    .toLowerCase();
  const matches = folded.match(/[\p{L}\p{N}]+/gu);
  if (!matches) return [];
  return matches.filter((token) => token.length >= 2 || /^\d+$/.test(token));
}

export function uniqueQueryTerms(query: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const token of tokenizeLexical(query)) {
    if (!seen.has(token)) {
      seen.add(token);
      out.push(token);
    }
  }
  return out;
}

/**
 * Deterministic paragraph/window chunker.
 * Splits normalized content into bounded chunks with stable offsets and token lists.
 */
export function chunkKnowledgeText(
  rawContent: string,
  options?: { readonly maxChars?: number; readonly overlapChars?: number },
): KnowledgeChunkDraft[] {
  const maxChars = options?.maxChars ?? DEFAULT_CHUNK_MAX_CHARS;
  const overlapChars = options?.overlapChars ?? DEFAULT_CHUNK_OVERLAP_CHARS;
  if (!Number.isInteger(maxChars) || maxChars < 40 || maxChars > 4096) {
    throw new Error('INVALID_CHUNKER_OPTIONS');
  }
  if (!Number.isInteger(overlapChars) || overlapChars < 0 || overlapChars >= maxChars) {
    throw new Error('INVALID_CHUNKER_OPTIONS');
  }
  const normalized = rawContent.replace(/\r\n?/g, '\n').trim();
  if (normalized.length === 0) return [];

  const chunks: KnowledgeChunkDraft[] = [];
  let cursor = 0;
  let chunkIndex = 0;

  while (cursor < normalized.length) {
    let end = Math.min(cursor + maxChars, normalized.length);
    if (end < normalized.length) {
      const windowSlice = normalized.slice(cursor, end);
      const paragraphBreak = windowSlice.lastIndexOf('\n\n');
      const lineBreak = windowSlice.lastIndexOf('\n');
      const spaceBreak = windowSlice.lastIndexOf(' ');
      const minBreak = Math.floor(maxChars * 0.5);
      if (paragraphBreak >= minBreak) {
        end = cursor + paragraphBreak;
      } else if (lineBreak >= minBreak) {
        end = cursor + lineBreak;
      } else if (spaceBreak >= minBreak) {
        end = cursor + spaceBreak;
      }
    }

    const slice = normalized.slice(cursor, end).trim();
    if (slice.length > 0) {
      const startOffset = normalized.indexOf(slice, cursor);
      const endOffset = startOffset + slice.length;
      const normalizedTokens = tokenizeLexical(slice);
      chunks.push({
        chunkIndex,
        startOffset,
        endOffset,
        content: slice,
        normalizedTokens,
        tokenCount: normalizedTokens.length,
      });
      chunkIndex += 1;
    }

    if (end >= normalized.length) break;
    const nextCursor = Math.max(end - overlapChars, cursor + 1);
    cursor = nextCursor;
    while (cursor < normalized.length && /\s/.test(normalized[cursor])) {
      cursor += 1;
    }
  }

  return chunks;
}

/**
 * Deterministic BM25-inspired lexical scoring over pre-authorized workspace chunks.
 * Tie-breaking is strictly deterministic: score DESC, matchedTermCount DESC,
 * title boost, documentId ASC, revisionNumber DESC, chunkIndex ASC.
 */
export function rankLexicalChunks(
  query: string,
  candidates: readonly LexicalCandidateChunk[],
  limit: number,
): KnowledgeSearchHit[] {
  const terms = uniqueQueryTerms(query);
  if (terms.length === 0 || candidates.length === 0 || limit <= 0) return [];

  const docCount = candidates.length;
  const totalTokens = candidates.reduce((sum, c) => sum + Math.max(c.normalizedTokens.length, 1), 0);
  const avgDocLen = totalTokens / docCount;

  const df = new Map<string, number>();
  for (const term of terms) df.set(term, 0);

  const chunkTermFreqs = candidates.map((candidate) => {
    const tf = new Map<string, number>();
    const titleTokens = new Set(tokenizeLexical(candidate.title));
    for (const token of candidate.normalizedTokens) {
      tf.set(token, (tf.get(token) ?? 0) + 1);
    }
    for (const term of terms) {
      if ((tf.get(term) ?? 0) > 0 || titleTokens.has(term)) {
        df.set(term, (df.get(term) ?? 0) + 1);
      }
    }
    return { candidate, tf, titleTokens };
  });

  const k1 = 1.2;
  const b = 0.75;
  const scored: KnowledgeSearchHit[] = [];

  for (const { candidate, tf, titleTokens } of chunkTermFreqs) {
    const docLen = Math.max(candidate.normalizedTokens.length, 1);
    let score = 0;
    const matchedTerms: string[] = [];

    for (const term of terms) {
      const freq = tf.get(term) ?? 0;
      const inTitle = titleTokens.has(term);
      if (freq === 0 && !inTitle) continue;
      matchedTerms.push(term);
      const docFreq = df.get(term) ?? 1;
      const idf = Math.log(1 + (docCount - docFreq + 0.5) / (docFreq + 0.5));
      if (freq > 0) {
        const tfNorm = (freq * (k1 + 1)) / (freq + k1 * (1 - b + (b * docLen) / avgDocLen));
        score += idf * tfNorm;
      }
      if (inTitle) {
        score += idf * 0.75;
      }
    }

    if (matchedTerms.length === 0) continue;

    // Coverage bonus rewards chunks matching a larger fraction of distinct query terms.
    const coverage = matchedTerms.length / terms.length;
    const finalScore = Number((score * (1 + 0.25 * coverage)).toFixed(6));

    scored.push({
      documentId: candidate.documentId,
      externalKey: candidate.externalKey,
      title: candidate.title,
      revisionId: candidate.revisionId,
      revisionNumber: candidate.revisionNumber,
      chunkId: candidate.chunkId,
      chunkIndex: candidate.chunkIndex,
      snippet: candidate.content.length > 280 ? `${candidate.content.slice(0, 277)}...` : candidate.content,
      matchedTerms,
      score: finalScore,
      isSynthetic: candidate.isSynthetic,
      provenance: candidate.provenance,
    });
  }

  scored.sort((a, bHit) => {
    if (bHit.score !== a.score) return bHit.score - a.score;
    if (bHit.matchedTerms.length !== a.matchedTerms.length) {
      return bHit.matchedTerms.length - a.matchedTerms.length;
    }
    const docCmp = a.documentId.localeCompare(bHit.documentId);
    if (docCmp !== 0) return docCmp;
    if (bHit.revisionNumber !== a.revisionNumber) return bHit.revisionNumber - a.revisionNumber;
    return a.chunkIndex - bHit.chunkIndex;
  });

  return scored.slice(0, limit);
}
