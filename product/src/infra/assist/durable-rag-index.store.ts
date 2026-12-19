import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { createInterface, type Interface } from 'node:readline';
import {
  E5_EMBEDDING_DIMENSION,
  E5_EMBEDDING_MODEL_ID,
  MMARCO_RERANKER_MODEL_ID,
  type GovernedApprovalStatus,
  type GovernedDocumentStatus,
  type GovernedRagChunkRecord,
  type GovernedRagSource,
  type RagCrossEncoderReranker,
  type RagDocumentAuthorizationState,
  type RagEmbeddingProvider,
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

  async listCandidateChunks(workspaceId: string): Promise<readonly GovernedRagChunkRecord[]> {
    const nowIso = this.clock().toISOString();
    const nowMs = Date.parse(nowIso);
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
              kd.category
         FROM knowledge_document kd
         JOIN knowledge_revision kr
           ON kr.workspace_id = kd.workspace_id
          AND kr.document_id = kd.id
          AND kr.id = kd.current_revision_id
         JOIN knowledge_chunk kc
           ON kc.workspace_id = kd.workspace_id
          AND kc.document_id = kd.id
          AND kc.revision_id = kd.current_revision_id
        WHERE kd.workspace_id = $1
          AND kd.status = 'active'
          AND kd.approval_status = 'approved'
          AND (kd.expires_at IS NULL OR kd.expires_at > $2::timestamptz)
          AND (kd.effective_from IS NULL OR kd.effective_from <= $2::timestamptz)
          AND (kd.effective_until IS NULL OR kd.effective_until > $2::timestamptz)
        ORDER BY kd.updated_at DESC, kc.chunk_index ASC
        LIMIT 250`,
      [workspaceId, nowIso],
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
        excludeFromAiRetrieval: false,
        effectiveFrom: isoOrNull(r.effective_from),
        effectiveUntil: isoOrNull(r.effective_until),
        topicKey: r.category,
      });
    }));
  }

  async getDocumentAuthorization(workspaceId: string, documentId: string): Promise<RagDocumentAuthorizationState | null> {
    if (!UUID_RE.test(documentId)) return null;
    const nowMs = this.clock().getTime();
    const row = (await this.db.query<PgDocAuthRow>(
      `SELECT id::text AS document_id,
              workspace_id,
              current_revision_number AS version,
              approval_status,
              status AS document_status,
              effective_from,
              effective_until,
              expires_at
         FROM knowledge_document
        WHERE workspace_id = $1 AND id = $2::uuid
        LIMIT 1`,
      [workspaceId, documentId],
    )).rows[0];
    if (!row) return null;
    const expiresAt = isoOrNull(row.expires_at);
    const docStatus = mapDocStatus(row.document_status, expiresAt, nowMs);
    return Object.freeze({
      documentId: row.document_id,
      workspaceId: row.workspace_id,
      version: Number(row.version),
      approvalStatus: mapApproval(row.approval_status),
      documentStatus: docStatus,
      isRemoved: row.document_status === 'tombstoned',
      excludeFromAiRetrieval: docStatus !== 'active',
      effectiveFrom: isoOrNull(row.effective_from),
      effectiveUntil: isoOrNull(row.effective_until),
    });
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
    const bounded = texts.slice(0, 50).map((t) => t.replace(/^passage:\s*/i, '').slice(0, 1000));
    const res = await this.callWorker<{ values: number[][] }>({ kind: 'passage', texts: bounded });
    return Object.freeze(res.values.map((v) => Object.freeze(v)));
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
