import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { createInterface, type Interface } from 'node:readline';
import type { AuthRole } from '../../ports/auth';
import {
  E5_EMBEDDING_DIMENSION,
  E5_EMBEDDING_MODEL_ID,
  MMARCO_RERANKER_MODEL_ID,
  type GovernedApprovalStatus,
  type GovernedDocumentStatus,
  type GovernedRagChunkRecord,
  type GovernedRagSource,
  type RagCandidateQueryOptions,
  type RagCrossEncoderReranker,
  type RagDocumentAuthorizationState,
  type RagEmbeddingProvider,
  type RagEmbeddingWriteEntry,
  type RagRerankCandidate,
} from '../../ports/governed-rag';
import type { PostgresService } from '../postgres/postgres.service';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface PgRagChunkRow {
  readonly chunk_id: string;
  readonly document_id: string;
  readonly version: number;
  readonly workspace_id: string;
  readonly title: string;
  readonly content: string;
  readonly approval_status: string;
  readonly document_status: string;
  readonly effective_from: Date | string | null;
  readonly effective_until: Date | string | null;
  readonly expires_at: Date | string | null;
  readonly category: string;
  readonly allowed_roles?: readonly AuthRole[] | null;
  readonly exclude_from_ai_retrieval?: boolean | null;
  readonly persisted_embedding?: readonly number[] | null;
}

interface PgDocAuthRow {
  readonly document_id: string;
  readonly workspace_id: string;
  readonly version: number;
  readonly approval_status: string;
  readonly document_status: string;
  readonly effective_from: Date | string | null;
  readonly effective_until: Date | string | null;
  readonly expires_at: Date | string | null;
  readonly allowed_roles?: readonly AuthRole[] | null;
  readonly exclude_from_ai_retrieval?: boolean | null;
}

const isoOrNull = (value: Date | string | null | undefined): string | null =>
  value === null || value === undefined ? null : (value instanceof Date ? value.toISOString() : new Date(value).toISOString());

function mapApproval(status: string): GovernedApprovalStatus {
  if (status === 'approved') return 'approved';
  if (status === 'revoked') return 'revoked';
  if (status === 'archived') return 'archived';
  return 'draft';
}

function mapDocStatus(status: string, expiresAt: string | null, nowMs: number): GovernedDocumentStatus {
  if (status === 'tombstoned') return 'tombstoned';
  if (status === 'revoked') return 'revoked';
  if (status === 'archived') return 'archived';
  if (status !== 'active') return 'archived';
  if (expiresAt !== null && Date.parse(expiresAt) <= nowMs) return 'archived';
  return 'active';
}

/**
 * §9 Durable PostgreSQL Governed RAG Index Store.
 *
 * Reads ONLY from canonical `knowledge_document` / `knowledge_revision` / `knowledge_chunk`
 * (zero competing tables, zero in-memory document copies). Enforces workspace isolation (I-09),
 * active + approved filtering, effective-window + expiry checks, and live DB fetch-time
 * revocation re-verification surviving process restarts.
 */
export class PgDurableRagIndexStore implements GovernedRagSource {
  constructor(
    private readonly db: PostgresService,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  async listCandidateChunks(workspaceId: string, options?: RagCandidateQueryOptions): Promise<readonly GovernedRagChunkRecord[]> {
    const nowIso = this.clock().toISOString();
    const nowMs = Date.parse(nowIso);
    const cleanQuery = (options?.query ?? '').trim();
    const actorRole = options?.actorRole ?? null;
    const maxCandidates = Math.min(Math.max(Math.trunc(options?.limit ?? 400), 20), 1000);
    const codeTokens = cleanQuery.match(/[A-Za-z0-9_-]{3,}/g)?.slice(0, 4) ?? [];
    const likePattern = codeTokens.length > 0 ? `%${codeTokens[0]}%` : (cleanQuery ? `%${cleanQuery.slice(0, 64)}%` : null);

    const includeEmbeddings = options?.includeEmbeddings !== false;
    // GR-A03 / BD-J66: Query-aware full-corpus search with DB ACL & exclusion filtering BEFORE ranking (zero recency-only 250 drop!)
    const res = await this.db.query<PgRagChunkRow>(
      `SELECT kc.id::text AS chunk_id,
              kd.id::text AS document_id,
              kc.revision_number AS version,
              kd.workspace_id,
              kr.title,
              kc.content,
              kd.approval_status,
              kd.status AS document_status,
              kd.effective_from,
              kd.effective_until,
              kd.expires_at,
              kd.category,
              kd.allowed_roles,
              kd.exclude_from_ai_retrieval,
              ${includeEmbeddings ? 'kci.embedding' : 'NULL::double precision[]'} AS persisted_embedding
         FROM knowledge_document kd
         JOIN knowledge_revision kr
           ON kr.workspace_id = kd.workspace_id
          AND kr.document_id = kd.id
          AND kr.id = kd.current_revision_id
         JOIN knowledge_chunk kc
           ON kc.workspace_id = kd.workspace_id
          AND kc.document_id = kd.id
          AND kc.revision_id = kd.current_revision_id
         LEFT JOIN knowledge_chunk_index kci
           ON kci.chunk_id = kc.id AND kci.workspace_id = kc.workspace_id
          AND (kci.model_id IS NULL OR kci.model_id = 'intfloat/multilingual-e5-small')
        WHERE kd.workspace_id = $1
          AND kd.status = 'active'
          AND kd.approval_status = 'approved'
          AND COALESCE(kd.exclude_from_ai_retrieval, FALSE) = FALSE
          AND ($3::text IS NULL OR kd.allowed_roles IS NULL OR $3::text = ANY(kd.allowed_roles))
          AND (kd.expires_at IS NULL OR kd.expires_at > $2::timestamptz)
          AND (kd.effective_from IS NULL OR kd.effective_from <= $2::timestamptz)
          AND (kd.effective_until IS NULL OR kd.effective_until > $2::timestamptz)
        ORDER BY
          CASE WHEN $4::text <> '' THEN (
            ts_rank_cd(
              COALESCE(kci.search_tsv, to_tsvector('simple', COALESCE(kr.title, '') || ' ' || COALESCE(kc.content, ''))),
              websearch_to_tsquery('simple', $4::text)
            )
            + CASE WHEN $5::text IS NOT NULL AND (kr.title ILIKE $5 OR kc.content ILIKE $5) THEN 1.5 ELSE 0 END
          ) ELSE 0 END DESC,
          kd.updated_at DESC,
          kc.chunk_index ASC
        LIMIT $6`,
      [workspaceId, nowIso, actorRole, cleanQuery, likePattern, maxCandidates],
    );
    return Object.freeze(res.rows.map((r) => {
      const expiresAt = isoOrNull(r.expires_at);
      return Object.freeze({
        chunkId: r.chunk_id,
        documentId: r.document_id,
        version: Number(r.version),
        workspaceId: r.workspace_id,
        title: r.title,
        content: r.content,
        approvalStatus: mapApproval(r.approval_status),
        documentStatus: mapDocStatus(r.document_status, expiresAt, nowMs),
        isRemoved: r.document_status === 'tombstoned',
        excludeFromAiRetrieval: Boolean(r.exclude_from_ai_retrieval),
        ...(Array.isArray(r.allowed_roles) && r.allowed_roles.length > 0 ? { allowedRoles: Object.freeze([...r.allowed_roles]) } : {}),
        ...(Array.isArray(r.persisted_embedding) && r.persisted_embedding.length > 0 ? { embedding: Object.freeze([...r.persisted_embedding]) } : {}),
        effectiveFrom: isoOrNull(r.effective_from),
        effectiveUntil: isoOrNull(r.effective_until),
        topicKey: r.category,
      });
    }));
  }

  async getDocumentAuthorization(workspaceId: string, documentId: string): Promise<RagDocumentAuthorizationState | null> {
    if (!UUID_RE.test(documentId)) return null;
    const batch = await this.getDocumentAuthorizationsBatch(workspaceId, [documentId]);
    return batch.get(documentId) ?? null;
  }

  async getDocumentAuthorizationsBatch(
    workspaceId: string,
    documentIds: readonly string[],
  ): Promise<ReadonlyMap<string, RagDocumentAuthorizationState>> {
    const validIds = [...new Set(documentIds.filter((id) => UUID_RE.test(id)))];
    const out = new Map<string, RagDocumentAuthorizationState>();
    if (validIds.length === 0) return out;
    const nowMs = this.clock().getTime();
    const res = await this.db.query<PgDocAuthRow>(
      `SELECT id::text AS document_id,
              workspace_id,
              current_revision_number AS version,
              approval_status,
              status AS document_status,
              effective_from,
              effective_until,
              expires_at,
              allowed_roles,
              exclude_from_ai_retrieval
         FROM knowledge_document
        WHERE workspace_id = $1 AND id = ANY($2::uuid[])`,
      [workspaceId, validIds],
    );
    for (const row of res.rows) {
      const expiresAt = isoOrNull(row.expires_at);
      const docStatus = mapDocStatus(row.document_status, expiresAt, nowMs);
      out.set(row.document_id, Object.freeze({
        documentId: row.document_id,
        workspaceId: row.workspace_id,
        version: Number(row.version),
        approvalStatus: mapApproval(row.approval_status),
        documentStatus: docStatus,
        isRemoved: row.document_status === 'tombstoned',
        excludeFromAiRetrieval: Boolean(row.exclude_from_ai_retrieval) || docStatus !== 'active',
        ...(Array.isArray(row.allowed_roles) && row.allowed_roles.length > 0 ? { allowedRoles: Object.freeze([...row.allowed_roles]) } : {}),
        effectiveFrom: isoOrNull(row.effective_from),
        effectiveUntil: isoOrNull(row.effective_until),
      }));
    }
    return out;
  }

  /**
   * Write-through embedding persistence into `knowledge_chunk_index` (Wave H / P08).
   * Allows subsequent queries to reuse persisted E5 vectors directly from PostgreSQL.
   */
  async upsertChunkEmbeddings(workspaceId: string, entries: readonly RagEmbeddingWriteEntry[]): Promise<void> {
    for (const entry of entries) {
      if (!UUID_RE.test(entry.chunkId) || !Array.isArray(entry.embedding) || entry.embedding.length === 0) continue;
      await this.db.query(
        `INSERT INTO knowledge_chunk_index (workspace_id, chunk_id, document_id, revision_id, model_id, embedding, search_tsv, updated_at)
         SELECT kc.workspace_id, kc.id, kc.document_id, kc.revision_id, $3, $4::double precision[],
                to_tsvector('simple', COALESCE(kr.title, '') || ' ' || kc.content), now()
           FROM knowledge_chunk kc
           JOIN knowledge_revision kr ON kr.id = kc.revision_id
          WHERE kc.workspace_id = $1 AND kc.id = $2::uuid
         ON CONFLICT (chunk_id) DO UPDATE SET
           model_id = EXCLUDED.model_id,
           embedding = EXCLUDED.embedding,
           search_tsv = EXCLUDED.search_tsv,
           updated_at = now()`,
        [workspaceId, entry.chunkId, entry.modelId.slice(0, 128), entry.embedding],
      );
    }
  }
}

export interface LocalPythonSemanticBridgeOptions {
  readonly pythonBin?: string;
  readonly scriptPath?: string;
  readonly timeoutMs?: number;
  readonly semanticCacheDir?: string;
}

/**
 * §9 Offline Local Python E5-small + mMARCO Cross-Encoder Bridge.
 *
 * Executes the pinned offline `scripts/local-semantic-inference.py` worker
 * (`HF_HUB_OFFLINE=1`, `TRANSFORMERS_OFFLINE=1`, zero network egress).
 * If local model weights or Python deps are unavailable, calls fail closed so
 * `GovernedRagRetriever` cleanly records lexical fallback without silent lying.
 */
export class LocalPythonSemanticBridge implements RagEmbeddingProvider, RagCrossEncoderReranker {
  readonly modelId = E5_EMBEDDING_MODEL_ID;
  readonly rerankerModelId = MMARCO_RERANKER_MODEL_ID;
  readonly dimension = E5_EMBEDDING_DIMENSION;

  private readonly pythonBin: string;
  private readonly scriptPath: string;
  private readonly timeoutMs: number;
  private readonly semanticCacheDir?: string;
  private proc: ChildProcessWithoutNullStreams | null = null;
  private rl: Interface | null = null;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(options: LocalPythonSemanticBridgeOptions = {}) {
    this.pythonBin = options.pythonBin ?? process.env.NORTH_START_SEMANTIC_PYTHON ?? 'python';
    this.scriptPath = options.scriptPath ?? resolve(__dirname, '../../../scripts/local-semantic-inference.py');
    this.timeoutMs = Math.max(1_000, Math.min(90_000, Math.floor(options.timeoutMs ?? 45_000)));
    this.semanticCacheDir = options.semanticCacheDir ?? process.env.NORTH_START_SEMANTIC_CACHE;
  }

  asReranker(): RagCrossEncoderReranker {
    return {
      modelId: this.rerankerModelId,
      score: (query, candidates) => this.score(query, candidates),
    };
  }

  private ensureWorker(): { proc: ChildProcessWithoutNullStreams; rl: Interface } {
    if (this.proc && !this.proc.killed && this.rl) return { proc: this.proc, rl: this.rl };
    if (!existsSync(this.scriptPath)) {
      throw new Error(`LOCAL_SEMANTIC_SCRIPT_NOT_FOUND:${this.scriptPath}`);
    }
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      HF_HUB_OFFLINE: '1',
      TRANSFORMERS_OFFLINE: '1',
      HF_HUB_DISABLE_TELEMETRY: '1',
      TOKENIZERS_PARALLELISM: 'false',
      ...(this.semanticCacheDir ? { NORTH_START_SEMANTIC_CACHE: this.semanticCacheDir } : {}),
    };
    const proc = spawn(this.pythonBin, [this.scriptPath], { stdio: ['pipe', 'pipe', 'pipe'], env });
    const rl = createInterface({ input: proc.stdout });
    proc.on('exit', () => { this.proc = null; this.rl = null; });
    this.proc = proc;
    this.rl = rl;
    return { proc, rl };
  }

  private callWorker<T>(payload: Record<string, unknown>): Promise<T> {
    const run = async (): Promise<T> => {
      const { proc, rl } = this.ensureWorker();
      return new Promise<T>((resolvePromise, rejectPromise) => {
        const timer = setTimeout(() => {
          cleanup();
          this.close();
          rejectPromise(new Error('LOCAL_SEMANTIC_INFERENCE_TIMEOUT'));
        }, this.timeoutMs);
        const onLine = (line: string) => {
          cleanup();
          try {
            const parsed = JSON.parse(line) as Record<string, unknown>;
            if (typeof parsed.error === 'string') {
              rejectPromise(new Error(parsed.error));
              return;
            }
            resolvePromise(parsed as T);
          } catch {
            rejectPromise(new Error('LOCAL_SEMANTIC_INVALID_JSON'));
          }
        };
        const onClose = () => { cleanup(); rejectPromise(new Error('LOCAL_SEMANTIC_WORKER_CLOSED')); };
        const cleanup = () => {
          clearTimeout(timer);
          rl.off('line', onLine);
          proc.off('close', onClose);
        };
        rl.once('line', onLine);
        proc.once('close', onClose);
        proc.stdin.write(`${JSON.stringify(payload)}\n`);
      });
    };
    const next = this.queue.then(run, run);
    this.queue = next.catch(() => undefined);
    return next;
  }

  async embedQuery(text: string): Promise<readonly number[]> {
    const clean = text.replace(/^query:\s*/i, '').slice(0, 1000);
    const res = await this.callWorker<{ values: number[][] }>({ kind: 'query', texts: [clean] });
    return Object.freeze(res.values[0] ?? []);
  }

  async embedPassages(texts: readonly string[]): Promise<readonly (readonly number[])[]> {
    if (texts.length === 0) return Object.freeze([]);
    // GR-A03: Batch in chunks of 50 instead of truncating .slice(0, 50) so dense retrieval works over full corpus
    const allVectors: Array<readonly number[]> = [];
    for (let i = 0; i < texts.length; i += 50) {
      const batch = texts.slice(i, i + 50).map((t) => t.replace(/^passage:\s*/i, '').slice(0, 1000));
      const res = await this.callWorker<{ values: number[][] }>({ kind: 'passage', texts: batch });
      for (const v of res.values) allVectors.push(Object.freeze(v));
    }
    return Object.freeze(allVectors);
  }

  async score(query: string, candidates: readonly RagRerankCandidate[]): Promise<readonly number[]> {
    if (candidates.length === 0) return Object.freeze([]);
    const bounded = candidates.slice(0, 50).map((c) => c.text.slice(0, 1000));
    const res = await this.callWorker<{ values: number[] }>({ kind: 'score', query: query.slice(0, 1000), texts: bounded });
    // mMARCO cross-encoder outputs raw unbounded logits; map monotonically via sigmoid into (0, 1)
    // so GovernedRagRetriever's [0, 1] score normalization never collapses distinct positive logits to 1.0!
    const probs = res.values.map((logit) => {
      const n = Number(logit);
      if (!Number.isFinite(n)) return 0;
      return 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, n))));
    });
    return Object.freeze(probs);
  }

  close(): void {
    try { this.rl?.close(); } catch { /* ignore */ }
    try { this.proc?.kill(); } catch { /* ignore */ }
    this.rl = null;
    this.proc = null;
  }

  onModuleDestroy(): void {
    this.close();
  }
}
