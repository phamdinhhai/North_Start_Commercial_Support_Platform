import {
  E5_EMBEDDING_DIMENSION,
  E5_EMBEDDING_MODEL_ID,
  MMARCO_RERANKER_MODEL_ID,
  type RagCrossEncoderReranker,
  type RagEmbeddingProvider,
  type RagRerankCandidate,
} from '../../ports/governed-rag';

const ALLOWED_SIDECAR_URL_RE = /^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\]|semantic-sidecar|ns-[a-z0-9-]+-semantic):\d{1,5}(?:\/)?$/i;

export interface HttpSemanticSidecarOptions {
  readonly baseUrl: string;
  readonly timeoutMs?: number;
  readonly fetchImpl?: typeof fetch;
}

/**
 * Internal HTTP Semantic Retrieval Sidecar Bridge (Wave I / Section 8).
 *
 * Connects the lean Node Alpine API container to the isolated Python semantic sidecar
 * (`intfloat/multilingual-e5-small` + `cross-encoder/mmarco-mMiniLMv2-L12-H384-v1`)
 * without bundling PyTorch into the API image. Strictly restricts target URLs to
 * loopback or internal Compose sidecar hostnames (zero public internet egress).
 */
export class HttpSemanticInferenceBridge implements RagEmbeddingProvider, RagCrossEncoderReranker {
  readonly modelId = E5_EMBEDDING_MODEL_ID;
  readonly rerankerModelId = MMARCO_RERANKER_MODEL_ID;
  readonly dimension = E5_EMBEDDING_DIMENSION;

  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(options: HttpSemanticSidecarOptions) {
    const trimmed = options.baseUrl.trim().replace(/\/+$/, '');
    if (!ALLOWED_SIDECAR_URL_RE.test(`${trimmed}/`)) {
      throw new Error('SEMANTIC_SIDECAR_URL_FORBIDDEN: only loopback or internal semantic-sidecar hostnames allowed');
    }
    this.baseUrl = trimmed;
    this.timeoutMs = Math.max(500, Math.min(30_000, Math.floor(options.timeoutMs ?? 15_000)));
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  asReranker(): RagCrossEncoderReranker {
    return {
      modelId: this.rerankerModelId,
      score: (query, candidates) => this.score(query, candidates),
    };
  }

  async checkHealth(): Promise<{ readonly ready: boolean; readonly status: string; readonly error?: string | null }> {
    const res = await this.fetchImpl(`${this.baseUrl}/health`, {
      method: 'GET',
      redirect: 'error',
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!res.ok) return { ready: false, status: `http_${res.status}` };
    const body = (await res.json()) as { status?: string; error?: string | null };
    return {
      ready: body.status === 'ready',
      status: String(body.status ?? 'unknown'),
      error: body.error ?? null,
    };
  }

  async embedQuery(text: string): Promise<readonly number[]> {
    const clean = text.replace(/^query:\s*/i, '').slice(0, 1000);
    const res = await this.fetchImpl(`${this.baseUrl}/embed`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(this.timeoutMs),
      body: JSON.stringify({ kind: 'query', texts: [clean] }),
    });
    if (!res.ok) throw new Error(`SEMANTIC_SIDECAR_EMBED_HTTP_${res.status}`);
    const body = (await res.json()) as { values?: number[][] };
    return Object.freeze(body.values?.[0] ?? []);
  }

  async embedPassages(texts: readonly string[]): Promise<readonly (readonly number[])[]> {
    if (texts.length === 0) return Object.freeze([]);
    const out: Array<readonly number[]> = [];
    for (let i = 0; i < texts.length; i += 32) {
      const batch = texts.slice(i, i + 32).map((t) => t.replace(/^passage:\s*/i, '').slice(0, 1000));
      const res = await this.fetchImpl(`${this.baseUrl}/embed`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        redirect: 'error',
        signal: AbortSignal.timeout(this.timeoutMs),
        body: JSON.stringify({ kind: 'passage', texts: batch }),
      });
      if (!res.ok) throw new Error(`SEMANTIC_SIDECAR_EMBED_HTTP_${res.status}`);
      const body = (await res.json()) as { values?: number[][] };
      for (const vec of body.values ?? []) out.push(Object.freeze(vec));
    }
    return Object.freeze(out);
  }

  async score(query: string, candidates: readonly RagRerankCandidate[]): Promise<readonly number[]> {
    if (candidates.length === 0) return Object.freeze([]);
    const docs = candidates.slice(0, 50).map((c) => c.text.slice(0, 1000));
    const res = await this.fetchImpl(`${this.baseUrl}/rerank`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(this.timeoutMs),
      body: JSON.stringify({ query: query.slice(0, 1000), documents: docs }),
    });
    if (!res.ok) throw new Error(`SEMANTIC_SIDECAR_RERANK_HTTP_${res.status}`);
    const body = (await res.json()) as { scores?: number[] };
    if (!Array.isArray(body.scores) || body.scores.length !== docs.length) {
      throw new Error('SEMANTIC_SIDECAR_INVALID_SCORES');
    }
    return Object.freeze(body.scores.map((n) => Number(n)));
  }
}
