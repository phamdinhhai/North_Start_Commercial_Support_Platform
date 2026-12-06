import { describe, expect, it, vi } from 'vitest';
import type { SyncCheckpointStore, SyncFailure, SyncLease, SyncPage, SyncPageResult, SyncStream } from '../../ports/durable-sync';
import { SourceIntegrationError } from '../../ports/source-observation';
import {
  createGoogleAdsRecurringPageRequest,
  runGoogleAdsRecurringSync,
  type GoogleAdsRecurringPage,
  type GoogleAdsRecurringReader,
  type GoogleAdsRecurringSyncObservation,
  type GoogleAdsRecurringSyncTarget,
} from './google-ads-recurring-sync';

const TARGET: GoogleAdsRecurringSyncTarget = {
  workspaceId: 'ws-ads-1',
  connectionId: '00000000-0000-4000-8000-000000000010',
  streamId: '00000000-0000-4000-8000-000000000020',
  advertiserScope: '1234567890',
  periodStart: '2026-12-01',
  periodEnd: '2026-12-01',
  accountTimezone: 'UTC',
  queryShape: 'campaign.metrics.v25',
  credentialVersion: 3,
  credentialId: '00000000-0000-4000-8000-000000000030',
};

const BASE_OPTIONS = {
  maxPages: 3,
  maxItems: 10,
  requestTimeoutMs: 50,
  leaseMs: 1000,
  maxElapsedMs: 1000,
  maxFailures: 3,
};

function createFakeCheckpointStore(initial?: Partial<SyncStream>) {
  let state: SyncStream = {
    id: TARGET.streamId,
    workspaceId: TARGET.workspaceId,
    connectionId: TARGET.connectionId,
    provider: 'google-ads',
    accountId: TARGET.advertiserScope,
    capability: 'ads-reporting',
    mode: 'offline-synthetic',
    status: 'active',
    cursor: null,
    completed: false,
    cursorVersion: 0,
    schemaVersion: 1,
    lastAttemptedAt: null,
    lastCommittedAt: null,
    retryCount: 0,
    pageCount: 0,
    nextRetryAt: null,
    failureCode: null,
    gapStatus: 'UNKNOWN',
    leaseOwner: null,
    leaseUntil: null,
    ...initial,
  };
  let leaseCounter = 0;
  let activeToken: string | null = null;
  const committedPages: Array<{ page: SyncPage<GoogleAdsRecurringSyncObservation>; rescan?: boolean; credentialFence?: unknown }> = [];
  const failures: Array<{ failure: SyncFailure; nextRetryAt: string | null }> = [];
  const releasedTokens: string[] = [];

  const store: SyncCheckpointStore<GoogleAdsRecurringSyncObservation> = {
    createStream: vi.fn(async () => state),
    getStream: vi.fn(async () => state),
    claimLease: vi.fn(async (_w, _id, owner, _ttlMs, _minIntervalMs, rescan): Promise<SyncLease | null> => {
      if (state.status !== 'active' && state.status !== 'degraded') return null;
      if (state.completed && !rescan) return null;
      activeToken = `lease-token-${++leaseCounter}`;
      state = { ...state, leaseOwner: owner, leaseUntil: new Date(Date.now() + 60_000).toISOString() };
      return { stream: state, token: activeToken, owner };
    }),
    releaseLease: vi.fn(async (_w, _id, token) => {
      releasedTokens.push(token);
      if (activeToken === token) {
        activeToken = null;
        state = { ...state, leaseOwner: null, leaseUntil: null };
      }
    }),
    commitPage: vi.fn(async (_w, _id, token, page, rescan, credentialFence): Promise<SyncPageResult> => {
      if (token !== activeToken) throw new SourceIntegrationError('SYNC_LEASE_LOST', 409);
      if (page.expectedVersion !== state.cursorVersion || page.expectedCursor !== state.cursor) {
        throw new SourceIntegrationError('SYNC_CURSOR_CONFLICT', 409);
      }
      const nextVersion = state.cursorVersion + 1;
      committedPages.push({ page, rescan, credentialFence });
      activeToken = null;
      state = {
        ...state,
        cursor: page.nextCursor,
        cursorVersion: nextVersion,
        completed: page.completed,
        pageCount: state.pageCount + 1,
        status: 'active',
        retryCount: 0,
        nextRetryAt: null,
        failureCode: null,
        leaseOwner: null,
        leaseUntil: null,
      };
      return {
        accepted: page.observations.length,
        duplicates: 0,
        cursor: state.cursor,
        version: state.cursorVersion,
        replay: false,
        receipts: [],
      };
    }),
    recordFailure: vi.fn(async (_w, _id, token, failure, nextRetryAt) => {
      if (token !== activeToken) return;
      failures.push({ failure, nextRetryAt });
      state = {
        ...state,
        status: failure === 'AUTH_REVOKED' ? 'revoked'
          : failure === 'SCHEMA_INVALID' || failure === 'GAP_DETECTED' || failure === 'RETRY_EXHAUSTED' ? 'blocked'
          : 'degraded',
        retryCount: state.retryCount + 1,
        failureCode: failure,
        nextRetryAt,
      };
    }),
    control: vi.fn(async () => {}),
  };

  return {
    store,
    getState: () => state,
    committedPages,
    failures,
    releasedTokens,
  };
}

describe('Google Ads recurring sync adapter over runDurableOfflineSync', () => {
  it('paginates across opaque cursors, advances durable checkpoints, and preserves credential fence', async () => {
    const fake = createFakeCheckpointStore();
    const pages: Record<string, GoogleAdsRecurringPage> = {
      initial: {
        records: [{
          customerId: '1234567890',
          campaignId: '42',
          campaignName: 'Brand Search',
          currencyCode: 'USD',
          impressions: '120',
          clicks: '9',
          costMicros: '450000',
        }],
        nextCursor: 'cursor-page-2',
        completeness: 'UNKNOWN',
        credentialFence: { credentialId: TARGET.credentialId!, version: 4 },
      },
      'cursor-page-2': {
        records: [{
          customerId: '1234567890',
          campaignId: '43',
          currencyCode: 'USD',
          impressions: '80',
          clicks: null,
          costMicros: '150000',
        }],
        nextCursor: null,
        completeness: 'UNKNOWN',
        credentialFence: { credentialId: TARGET.credentialId!, version: 4 },
      },
    };
    const reader: GoogleAdsRecurringReader = {
      readPage: vi.fn(async ({ pageToken }) => pages[pageToken ?? 'initial']),
    };

    const result = await runGoogleAdsRecurringSync(TARGET, 'ads-worker-1', BASE_OPTIONS, {
      reader,
      store: fake.store,
      authorizeFetch: async () => {},
    });

    expect(result).toEqual({ status: 'complete', cursor: null, pages: 2, items: 2 });
    expect(reader.readPage).toHaveBeenCalledTimes(2);
    expect(reader.readPage).toHaveBeenNthCalledWith(1, expect.objectContaining({ signal: expect.any(AbortSignal) }));
    expect(reader.readPage).toHaveBeenNthCalledWith(2, expect.objectContaining({ pageToken: 'cursor-page-2' }));

    expect(fake.committedPages).toHaveLength(2);
    expect(fake.committedPages[0]).toMatchObject({
      credentialFence: { credentialId: TARGET.credentialId, version: 4 },
      page: {
        expectedCursor: null,
        expectedVersion: 0,
        nextCursor: 'cursor-page-2',
        completed: false,
      },
    });
    expect(fake.committedPages[0].page.observations[0]).toMatchObject({
      observation: {
        provider: 'google-ads',
        credentialVersion: 4,
        nativeResourceId: 'customers/1234567890/campaigns/42',
        currency: 'USD',
        units: 'micros',
        completeness: 'unknown',
        dimensions: { customerId: '1234567890', campaignId: '42', campaignName: 'Brand Search' },
        metrics: { impressions: '120', clicks: '9', costMicros: '450000' },
      },
    });
    expect(fake.committedPages[1].page).toMatchObject({
      expectedCursor: 'cursor-page-2',
      expectedVersion: 1,
      nextCursor: null,
      completed: true,
    });
    expect(fake.getState()).toMatchObject({
      status: 'active',
      cursor: null,
      cursorVersion: 2,
      completed: true,
      pageCount: 2,
      leaseOwner: null,
    });
  });

  it('bounds multi-page runs to maxPages and resumes cleanly from the durable checkpoint on the next tick', async () => {
    const fake = createFakeCheckpointStore();
    const reader: GoogleAdsRecurringReader = {
      readPage: vi.fn(async ({ pageToken }): Promise<GoogleAdsRecurringPage> => {
        if (!pageToken) {
          return {
            records: [{ customerId: '1234567890', campaignId: '101', currencyCode: 'USD', impressions: '10', clicks: '1', costMicros: '100' }],
            nextCursor: 'opaque-cursor-2',
            completeness: 'UNKNOWN',
          };
        }
        return {
          records: [{ customerId: '1234567890', campaignId: '102', currencyCode: 'USD', impressions: '20', clicks: '2', costMicros: '200' }],
          nextCursor: null,
          completeness: 'UNKNOWN',
        };
      }),
    };

    const first = await runGoogleAdsRecurringSync(TARGET, 'ads-worker-1', { ...BASE_OPTIONS, maxPages: 1 }, {
      reader,
      store: fake.store,
      authorizeFetch: async () => {},
    });
    expect(first).toEqual({ status: 'bounded', cursor: 'opaque-cursor-2', pages: 1, items: 1 });
    expect(fake.getState()).toMatchObject({ cursor: 'opaque-cursor-2', cursorVersion: 1, completed: false });

    const second = await runGoogleAdsRecurringSync(TARGET, 'ads-worker-1', { ...BASE_OPTIONS, maxPages: 1 }, {
      reader,
      store: fake.store,
      authorizeFetch: async () => {},
    });
    expect(second).toEqual({ status: 'complete', cursor: null, pages: 1, items: 1 });
    expect(fake.getState()).toMatchObject({ cursor: null, cursorVersion: 2, completed: true, pageCount: 2 });
  });

  it('supports recurring rescanCompleted on completed streams with distinct rescan page keys', async () => {
    const fake = createFakeCheckpointStore({ completed: true, cursor: null, cursorVersion: 2, pageCount: 2 });
    const reader: GoogleAdsRecurringReader = {
      readPage: vi.fn(async (): Promise<GoogleAdsRecurringPage> => ({
        records: [{ customerId: '1234567890', campaignId: '42', currencyCode: 'USD', impressions: '150', clicks: '11', costMicros: '500000' }],
        nextCursor: null,
        completeness: 'UNKNOWN',
      })),
    };

    const rescan = await runGoogleAdsRecurringSync(
      TARGET,
      'ads-worker-1',
      { ...BASE_OPTIONS, maxPages: 1, minIntervalMs: 60_000, rescanCompleted: true },
      { reader, store: fake.store, authorizeFetch: async () => {} },
    );

    expect(rescan).toEqual({ status: 'complete', cursor: null, pages: 1, items: 1 });
    expect(fake.committedPages[0].rescan).toBe(true);
    expect(fake.committedPages[0].page.pageKey).toMatch(/:rescan-3$/u);
    expect(fake.getState().cursorVersion).toBe(3);
  });

  it('records RATE_LIMITED with bounded Retry-After and escalates to RETRY_EXHAUSTED without advancing checkpoint', async () => {
    const fake = createFakeCheckpointStore({ cursor: 'resume-cursor', cursorVersion: 1, retryCount: 0 });
    const rateLimitError = Object.assign(new Error('RATE_LIMITED'), { code: 'RATE_LIMITED', status: 429, retryAfter: '30' });
    const reader: GoogleAdsRecurringReader = {
      readPage: vi.fn(async () => { throw rateLimitError; }),
    };

    const before = Date.now();
    const first = await runGoogleAdsRecurringSync(TARGET, 'ads-worker-1', { ...BASE_OPTIONS, maxFailures: 2 }, {
      reader,
      store: fake.store,
      authorizeFetch: async () => {},
    });
    expect(first).toEqual({ status: 'rate-limited', cursor: 'resume-cursor', pages: 0, items: 0 });
    expect(fake.committedPages).toHaveLength(0);
    expect(fake.failures[0].failure).toBe('RATE_LIMITED');
    const retryMs = Date.parse(fake.failures[0].nextRetryAt!) - before;
    expect(retryMs).toBeGreaterThanOrEqual(29_000);
    expect(retryMs).toBeLessThan(31_000);
    expect(fake.getState()).toMatchObject({ status: 'degraded', cursor: 'resume-cursor', cursorVersion: 1, retryCount: 1 });

    const second = await runGoogleAdsRecurringSync(TARGET, 'ads-worker-1', { ...BASE_OPTIONS, maxFailures: 2 }, {
      reader,
      store: fake.store,
      authorizeFetch: async () => {},
    });
    expect(second).toEqual({ status: 'retry-exhausted', cursor: 'resume-cursor', pages: 0, items: 0 });
    expect(fake.failures[1]).toEqual({ failure: 'RETRY_EXHAUSTED', nextRetryAt: null });
    expect(fake.getState()).toMatchObject({ status: 'blocked', failureCode: 'RETRY_EXHAUSTED', cursor: 'resume-cursor', cursorVersion: 1 });
  });

  it('aborts hung Google Ads reads on deadline and records TIMEOUT without advancing checkpoint', async () => {
    const fake = createFakeCheckpointStore({ cursor: 'cursor-1', cursorVersion: 1 });
    let observedSignal: AbortSignal | undefined;
    const reader: GoogleAdsRecurringReader = {
      readPage: vi.fn(async ({ signal }) => {
        observedSignal = signal;
        return new Promise<GoogleAdsRecurringPage>(() => {});
      }),
    };

    const outcome = await runGoogleAdsRecurringSync(
      TARGET,
      'ads-worker-1',
      { ...BASE_OPTIONS, requestTimeoutMs: 10 },
      { reader, store: fake.store, authorizeFetch: async () => {} },
    );

    expect(outcome).toEqual({ status: 'timeout', cursor: 'cursor-1', pages: 0, items: 0 });
    expect(observedSignal?.aborted).toBe(true);
    expect(fake.failures[0].failure).toBe('TIMEOUT');
    expect(fake.committedPages).toHaveLength(0);
    expect(fake.releasedTokens).toHaveLength(1);
  });

  it('halts immediately on pre-fetch revocation without calling the Google Ads reader', async () => {
    const fake = createFakeCheckpointStore({ cursor: 'cursor-1', cursorVersion: 1 });
    const reader: GoogleAdsRecurringReader = { readPage: vi.fn() };
    const authorizeFetch = vi.fn(async () => { throw new Error('credential revoked'); });

    const outcome = await runGoogleAdsRecurringSync(TARGET, 'ads-worker-1', BASE_OPTIONS, {
      reader,
      store: fake.store,
      authorizeFetch,
    });

    expect(outcome).toEqual({ status: 'auth-revoked', cursor: 'cursor-1', pages: 0, items: 0 });
    expect(reader.readPage).not.toHaveBeenCalled();
    expect(fake.failures).toEqual([{ failure: 'AUTH_REVOKED', nextRetryAt: null }]);
    expect(fake.getState()).toMatchObject({ status: 'revoked', failureCode: 'AUTH_REVOKED', leaseOwner: null });
  });

  it('classifies provider 401/403 as AUTH_REVOKED and mid-sync rotation as credential-changed', async () => {
    const revokedStore = createFakeCheckpointStore();
    const authReader: GoogleAdsRecurringReader = {
      readPage: vi.fn(async () => {
        throw Object.assign(new Error('AUTH_EXPIRED'), { code: 'AUTH_EXPIRED', status: 401 });
      }),
    };
    const revoked = await runGoogleAdsRecurringSync(TARGET, 'ads-worker-1', BASE_OPTIONS, {
      reader: authReader,
      store: revokedStore.store,
      authorizeFetch: async () => {},
    });
    expect(revoked).toEqual({ status: 'auth-revoked', cursor: null, pages: 0, items: 0 });
    expect(revokedStore.failures).toEqual([{ failure: 'AUTH_REVOKED', nextRetryAt: null }]);
    expect(revokedStore.getState().status).toBe('revoked');

    const rotatedStore = createFakeCheckpointStore();
    const rotatedReader: GoogleAdsRecurringReader = {
      readPage: vi.fn(async () => {
        throw Object.assign(new Error('CREDENTIAL_VERSION_CONFLICT'), { code: 'CREDENTIAL_VERSION_CONFLICT', status: 409 });
      }),
    };
    const rotated = await runGoogleAdsRecurringSync(TARGET, 'ads-worker-1', BASE_OPTIONS, {
      reader: rotatedReader,
      store: rotatedStore.store,
      authorizeFetch: async () => {},
    });
    expect(rotated).toEqual({ status: 'credential-changed', cursor: null, pages: 0, items: 0 });
    expect(rotatedStore.failures).toHaveLength(0);
    expect(rotatedStore.getState().status).toBe('active');
  });

  it('fails closed as schema-poison when provider rows violate customer scope or repeat the cursor', async () => {
    const scopeStore = createFakeCheckpointStore({ cursor: 'c-1', cursorVersion: 1 });
    const mismatchedReader: GoogleAdsRecurringReader = {
      readPage: vi.fn(async (): Promise<GoogleAdsRecurringPage> => ({
        records: [{ customerId: '9999999999', campaignId: '42', currencyCode: 'USD', impressions: '1', clicks: '1', costMicros: '10' }],
        nextCursor: null,
        completeness: 'UNKNOWN',
      })),
    };
    const scopeResult = await runGoogleAdsRecurringSync(TARGET, 'ads-worker-1', BASE_OPTIONS, {
      reader: mismatchedReader,
      store: scopeStore.store,
      authorizeFetch: async () => {},
    });
    expect(scopeResult).toEqual({ status: 'schema-poison', cursor: 'c-1', pages: 0, items: 0 });
    expect(scopeStore.committedPages).toHaveLength(0);
    expect(scopeStore.failures[0].failure).toBe('SCHEMA_INVALID');

    const loopStore = createFakeCheckpointStore({ cursor: 'same-cursor', cursorVersion: 1 });
    const loopingReader: GoogleAdsRecurringReader = {
      readPage: vi.fn(async (): Promise<GoogleAdsRecurringPage> => ({
        records: [],
        nextCursor: 'same-cursor',
        completeness: 'UNKNOWN',
      })),
    };
    const loopResult = await runGoogleAdsRecurringSync(TARGET, 'ads-worker-1', BASE_OPTIONS, {
      reader: loopingReader,
      store: loopStore.store,
      authorizeFetch: async () => {},
    });
    expect(loopResult).toEqual({ status: 'schema-poison', cursor: 'same-cursor', pages: 0, items: 0 });
    expect(loopStore.committedPages).toHaveLength(0);
  });

  it('rejects invalid advertiser scope or date window before claiming any lease', async () => {
    const fake = createFakeCheckpointStore();
    const reader: GoogleAdsRecurringReader = { readPage: vi.fn() };

    expect(() => createGoogleAdsRecurringPageRequest({ ...TARGET, advertiserScope: 'invalid' }, reader))
      .toThrow(SourceIntegrationError);
    await expect(runGoogleAdsRecurringSync(
      { ...TARGET, periodStart: '2026-12-10', periodEnd: '2026-12-01' },
      'ads-worker-1',
      BASE_OPTIONS,
      { reader, store: fake.store, authorizeFetch: async () => {} },
    )).rejects.toMatchObject({ code: 'INPUT_INVALID', status: 400 });
    expect(fake.store.claimLease).not.toHaveBeenCalled();
  });
});
