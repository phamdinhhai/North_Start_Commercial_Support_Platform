import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import {
  DISABLED_MODEL_PROVIDER,
  MODEL_BUDGET_HONESTY_DISCLOSURE,
  type ModelGenerateStructuredRequest,
} from '../../ports/model-provider';
import { loadMigrations, Migrator } from '../postgres/migrator';
import { PostgresService } from '../postgres/postgres.service';
import {
  HttpModelProvider,
  ModelCircuitBreaker,
  createConfiguredModelProvider,
} from './http-model-provider';
import { PgModelBudgetLedger } from './pg-model-budget-ledger';

const suite = process.env.TEST_DATABASE_URL ? describe : describe.skip;

interface SimpleDraft {
  readonly replyDraft: string;
}

function makeRequest(
  auth: AuthContext,
  correlationId: string,
  timeoutMs = 2_000,
): ModelGenerateStructuredRequest<SimpleDraft> {
  return {
    context: {
      auth,
      workspaceId: auth.workspaceId,
      correlationId,
      purpose: 'reply_draft',
      timeoutMs,
      maxOutputTokens: 128,
      maxCostMicroUsd: 50_000,
      requireEvidenceCitations: true,
      draftOnly: true,
    },
    systemPrompt: 'Return JSON replyDraft and citations.',
    userPrompt: 'Customer asks about tuition.',
    evidence: [
      {
        sourceId: 'kb:doc-1:r1',
        sourceKind: 'knowledge_document',
        revisionNumber: 1,
        excerpt: 'Official pricing document',
      },
    ],
    outputContract: {
      schemaId: 'test_draft',
      schemaVersion: '1.0',
      parse: (raw) => {
        const obj = raw as Record<string, unknown>;
        if (typeof obj.replyDraft !== 'string' || !obj.replyDraft.trim()) {
          throw new Error('invalid');
        }
        return { replyDraft: obj.replyDraft.trim() };
      },
    },
  };
}

function okModelResponse(replyDraft: string, promptTokens = 100, completionTokens = 40): Response {
  return new Response(
    JSON.stringify({
      model: 'test-double-v1',
      choices: [
        {
          message: {
            content: JSON.stringify({
              replyDraft,
              citations: [{ sourceId: 'kb:doc-1:r1', quote: 'Official pricing document' }],
            }),
          },
        },
      ],
      usage: { prompt_tokens: promptTokens, completion_tokens: completionTokens },
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  );
}

suite('AIA-02 / AIP-02 Durable PostgreSQL AI Model Budget Ledger, Concurrency Race & Egress Guards (067)', () => {
  let db: PostgresService;
  let ledger: PgModelBudgetLedger;
  const wsAlpha = `ai-budget-a-${randomUUID()}`;
  const wsBeta = `ai-budget-b-${randomUUID()}`;
  const authA: AuthContext = { workspaceId: wsAlpha, userId: 'sales-a', role: 'sales', isDemo: false };
  const authB: AuthContext = { workspaceId: wsBeta, userId: 'sales-b', role: 'sales', isDemo: false };

  beforeAll(async () => {
    db = new PostgresService({ connectionString: process.env.TEST_DATABASE_URL });
    await new Migrator(db, loadMigrations()).up();
    await db.query('INSERT INTO workspace(id, name) VALUES ($1, $1), ($2, $2)', [wsAlpha, wsBeta]);
    ledger = new PgModelBudgetLedger(db);
  });

  afterAll(async () => {
    await db?.onModuleDestroy();
  });

  it('serializes two concurrent workers racing the final workspace daily budget (zero oversubscription, zero extra dispatch)', async () => {
    const fixedClock = () => new Date('2026-12-14T10:00:00.000Z');
    const fetchSpy = vi.fn(async () => {
      await new Promise((r) => setTimeout(r, 30));
      return okModelResponse('Xin chào anh/chị, bảng giá chính thức như sau.');
    });

    // Each call pre-reserves ~107 micro-USD; cap=150 allows EXACTLY ONE of two concurrent workers!
    const worker1 = new HttpModelProvider({
      mode: 'test_double',
      baseUrl: 'http://127.0.0.1:18999',
      modelId: 'test-double-v1',
      dailyBudgetCapMicroUsd: 150,
      maxConcurrentRequests: 4,
      budgetLedger: ledger,
      clock: fixedClock,
      fetchImpl: fetchSpy as unknown as typeof fetch,
    });
    const worker2 = new HttpModelProvider({
      mode: 'test_double',
      baseUrl: 'http://127.0.0.1:18999',
      modelId: 'test-double-v1',
      dailyBudgetCapMicroUsd: 150,
      maxConcurrentRequests: 4,
      budgetLedger: ledger,
      clock: fixedClock,
      fetchImpl: fetchSpy as unknown as typeof fetch,
    });

    const [r1, r2] = await Promise.allSettled([
      worker1.generateStructured(makeRequest(authA, `corr-race-1-${randomUUID()}`)),
      worker2.generateStructured(makeRequest(authA, `corr-race-2-${randomUUID()}`)),
    ]);

    const fulfilled = [r1, r2].filter((r) => r.status === 'fulfilled');
    const rejected = [r1, r2].filter((r) => r.status === 'rejected') as PromiseRejectedResult[];
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason).toMatchObject({ code: 'BUDGET_EXCEEDED', status: 429 });
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    const settled = (fulfilled[0] as PromiseFulfilledResult<Awaited<ReturnType<HttpModelProvider['generateStructured']>>>).value;
    expect(settled.telemetry.vendorBillingCapEnforced).toBe(false);
    expect(settled.telemetry.budgetDisclosure).toBe(MODEL_BUDGET_HONESTY_DISCLOSURE);

    // Workspace B remains isolated with zero spend
    const summaryB = await ledger.getWorkspaceSummary(wsBeta, fixedClock().toISOString());
    expect(summaryB.settledMicroUsd).toBe(0);
    expect(summaryB.activeInFlightCount).toBe(0);

    // Append-only guard blocks DELETE and TRUNCATE (I-05)
    await expect(
      db.query('DELETE FROM ai_model_budget_reservation WHERE workspace_id = $1', [wsAlpha]),
    ).rejects.toMatchObject({ code: '23001' });
    await expect(
      db.query('TRUNCATE TABLE ai_model_budget_reservation'),
    ).rejects.toMatchObject({ code: '23001' });
  });

  it('releases reservation on 5xx, retains ambiguous spend on timeout, trips circuit breaker, blocks DNS private IP, and keeps disabled mode zero-egress', async () => {
    const nowMs = Date.parse('2026-12-14T11:00:00.000Z');
    const clock = () => new Date(nowMs);

    // 1) Transport 502 releases reservation cleanly & opens circuit breaker after 2 failures
    const breaker = new ModelCircuitBreaker(2, 60_000, () => nowMs);
    const failFetch = vi.fn(async () => new Response('upstream error', { status: 502 }));
    const failingProvider = new HttpModelProvider({
      mode: 'test_double',
      baseUrl: 'http://127.0.0.1:18999',
      modelId: 'test-double-v1',
      dailyBudgetCapMicroUsd: 500,
      budgetLedger: ledger,
      circuitBreaker: breaker,
      clock,
      fetchImpl: failFetch as unknown as typeof fetch,
    });

    await expect(failingProvider.generateStructured(makeRequest(authB, `corr-502-1-${randomUUID()}`)))
      .rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE', status: 502 });
    await expect(failingProvider.generateStructured(makeRequest(authB, `corr-502-2-${randomUUID()}`)))
      .rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE', status: 502 });
    expect(breaker.isOpen()).toBe(true);
    // 3rd call blocked by open circuit breaker BEFORE fetch
    await expect(failingProvider.generateStructured(makeRequest(authB, `corr-502-3-${randomUUID()}`)))
      .rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE', status: 503 });
    expect(failFetch).toHaveBeenCalledTimes(2);

    // Released reservations contribute 0 micro-USD to wsBeta daily usage
    const afterRelease = await ledger.getWorkspaceSummary(wsBeta, clock().toISOString());
    expect(afterRelease.settledMicroUsd).toBe(0);
    expect(afterRelease.activeReservedMicroUsd).toBe(0);
    expect(afterRelease.ambiguousMicroUsd).toBe(0);

    // 2) Timeout marks reservation 'ambiguous' (conservatively retains reserved spend)
    const hangFetch = vi.fn(
      (_url: string | URL | Request, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            const err = new Error('aborted');
            err.name = 'AbortError';
            reject(err);
          });
        }),
    );
    const timeoutProvider = new HttpModelProvider({
      mode: 'test_double',
      baseUrl: 'http://127.0.0.1:18999',
      modelId: 'test-double-v1',
      timeoutMs: 120,
      dailyBudgetCapMicroUsd: 500,
      budgetLedger: ledger,
      clock,
      fetchImpl: hangFetch as unknown as typeof fetch,
    });
    await expect(timeoutProvider.generateStructured(makeRequest(authB, `corr-timeout-${randomUUID()}`, 120)))
      .rejects.toMatchObject({ code: 'MODEL_TIMEOUT', status: 504 });
    const afterTimeout = await ledger.getWorkspaceSummary(wsBeta, clock().toISOString());
    expect(afterTimeout.ambiguousMicroUsd).toBeGreaterThan(0);
    expect(afterTimeout.activeInFlightCount).toBe(0);

    // 3) DNS-rebinding private / cloud metadata IP blocked BEFORE fetch in openai_compatible mode
    const egressSpy = vi.fn();
    const rebindProvider = new HttpModelProvider({
      mode: 'openai_compatible',
      baseUrl: 'https://api.allowed-model.example',
      modelId: 'gpt-4o-mini',
      apiKey: 'dummy-test-key',
      allowedHttpsHosts: ['api.allowed-model.example'],
      dnsLookup: async () => [{ address: '169.254.169.254', family: 4 }],
      budgetLedger: ledger,
      clock,
      fetchImpl: egressSpy as unknown as typeof fetch,
    });
    await expect(rebindProvider.generateStructured(makeRequest(authB, `corr-ssrf-${randomUUID()}`)))
      .rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });
    expect(egressSpy).not.toHaveBeenCalled();

    // 4) Default disabled mode performs ZERO egress
    const defaultProvider = createConfiguredModelProvider({}, ledger);
    expect(defaultProvider).toBe(DISABLED_MODEL_PROVIDER);
    expect(defaultProvider.isEnabled()).toBe(false);
    await expect(defaultProvider.generateStructured(makeRequest(authB, `corr-disabled-${randomUUID()}`)))
      .rejects.toMatchObject({ code: 'MODEL_DISABLED', status: 503 });
  });
});
