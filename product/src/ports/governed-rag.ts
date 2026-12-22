/**
 * Governed RAG Ports & Constants (I-03 / I-09 / §9).
 *
 * Architecture rule: ports may import ONLY `domain/*` and sibling `ports/*`.
 * Shared cleanly between `application/assist/governed-rag-retriever.ts` and
 * `infra/assist/durable-rag-index.store.ts`.
 */

import type { AuthRole } from './auth';

export const E5_EMBEDDING_MODEL_ID = 'intfloat/multilingual-e5-small';
export const E5_EMBEDDING_DIMENSION = 384;
export const MMARCO_RERANKER_MODEL_ID = 'cross-encoder/mmarco-mMiniLMv2-L12-H384-v1';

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

export interface RagCandidateQueryOptions {
  readonly query?: string;
  readonly actorRole?: AuthRole;
  readonly limit?: number;
  readonly includeEmbeddings?: boolean;
}

export interface RagEmbeddingWriteEntry {
  readonly chunkId: string;
  readonly documentId: string;
  readonly modelId: string;
  readonly embedding: readonly number[];
}

export interface GovernedRagSource {
  listCandidateChunks(workspaceId: string, options?: RagCandidateQueryOptions): Promise<readonly GovernedRagChunkRecord[]>;
  getDocumentAuthorization(workspaceId: string, documentId: string): Promise<RagDocumentAuthorizationState | null>;
  getDocumentAuthorizationsBatch?(
    workspaceId: string,
    documentIds: readonly string[],
  ): Promise<ReadonlyMap<string, RagDocumentAuthorizationState>>;
  upsertChunkEmbeddings?(workspaceId: string, entries: readonly RagEmbeddingWriteEntry[]): Promise<void>;
}

export interface RagEmbeddingProvider {
  readonly modelId: string;
  readonly dimension: number;
  embedQuery(text: string): Promise<readonly number[]>;
  embedPassages?(texts: readonly string[]): Promise<readonly (readonly number[])[]>;
}

export interface RagRerankCandidate {
  readonly chunkId: string;
  readonly documentId: string;
  readonly text: string;
}

export interface RagCrossEncoderReranker {
  readonly modelId: string;
  score(query: string, candidates: readonly RagRerankCandidate[]): Promise<readonly number[]>;
}

export const GOVERNED_RAG_SOURCE = Symbol('GOVERNED_RAG_SOURCE');
