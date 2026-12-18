import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomBytes, randomUUID } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import { PostgresService } from '../postgres/postgres.service';
import { Migrator, loadMigrations } from '../postgres/migrator';
import { PgMembershipStore } from '../membership/pg-membership.store';
import { PgSourceIntegrationStore } from '../source-integration/pg-source-integration.store';
import { PgCredentialBroker } from '../integration/pg-credential-broker';
import { PgAdaptiveGovernanceStore } from './pg-adaptive-governance.store';
import { PgAdaptiveAcquisitionStore } from './pg-adaptive-acquisition.store';
import { PgCrossRouteReconcilerStore } from './pg-cross-route-reconciler.store';
import { AdaptiveConnectorDispatcherService } from '../../application/integration/adaptive-connector-dispatcher.service';
import { runPancakeResumableHistoryBatch } from '../../application/integration/pancake-resumable-history';
import { fetchPancakeCustomerDirectory } from '../../application/integration/pancake-native-customer-context';
import { localDaysToHalfOpenUtc } from '../../application/integration/adaptive-grant-scope';

const suite = process.env.TEST_DATABASE_URL ? describe : describe.skip;

suite('§1-§3 Pancake Executable Parity: Independent Oracle, Immutable Grant Scope, Customer Pagination & MessagesResponse Context (PG16)', () => {
  let db: PostgresService;
  const wsId = `pk-exec-parity-${randomUUID()}`;
  let admin: AuthContext;

  beforeAll(async () => {
    db = new PostgresService({ connectionString: process.env.TEST_DATABASE_URL, max: 6 });
    await new Migrator(db, loadMigrations()).up();
    await db.query('INSERT INTO workspace(id,name) VALUES($1,$1)', [wsId]);
    const granted = await new PgMembershipStore(db).grant({
      workspaceId: wsId, issuer: 'https://fixture.invalid', subject: `pk-exec-admin-${randomUUID()}`, baseRole: 'admin',
    });
    admin = { workspaceId: wsId, userId: granted.userId, role: 'admin', isDemo: false };
  });

  afterAll(async () => {
    await db?.onModuleDestroy();
  });

  it('§1 independent spec oracle: backward_index_from_total exact 95-msg ID-set parity, uncalibrated_single_page fail-safe, missing anchor / repeated page NEVER complete, newest-first max chronology', async () => {
    // Ground-truth chronological thread: index 0 (oldest) .. 94 (newest)
    const oracleMsgs = Array.from({ length: 95 }, (_, idx) => ({
      id: `ora-m-${String(idx).padStart(3, '0')}`,
      conversation_id: 'conv-ora-95',
      page_id: 'pg-ora-1',
      from: { id: 'cust-ora-1', name: 'Customer Oracle' },
      inserted_at: new Date(Date.UTC(2026, 11, 10, 0, idx, 0)).toISOString().replace('Z', ''),
      message: `Msg #${idx}`,
    }));
    const seenRequestedIndices: Array<number | null> = [];

    // Independent OpenAPI spec oracle: "Returns 30 messages prior to this index" (newest-first slice)
    const backwardOracleSource = {
      paginationMode: 'pancake_native_v1' as const,
      fetchConversationDirectory: async () => [{ id: 'conv-ora-95', page_id: 'pg-ora-1', message_count: 95, customers: [{ id: 'cust-ora-1', name: 'Customer Oracle' }] }],
      fetchConversationMessages: async (_cid: string, currentCount: number) => {
        seenRequestedIndices.push(currentCount === 0 ? null : currentCount);
        const endExclusive = currentCount === 0 ? oracleMsgs.length : Math.min(currentCount, oracleMsgs.length);
        const start = Math.max(0, endExclusive - 30);
        const pageNewestFirst = oracleMsgs.slice(start, endExclusive).reverse();
        return { messages: pageNewestFirst, hasMore: start > 0, pageId: 'pg-ora-1', conversationId: 'conv-ora-95', messageCount: 95 };
      },
    };

    const resBackward = await runPancakeResumableHistoryBatch({
      pageId: 'pg-ora-1', source: backwardOracleSource, cursor: null,
      maxMessagesPerBatch: 150, currentCountMode: 'backward_index_from_total',
    });
    expect(seenRequestedIndices).toEqual([null, 65, 35, 5]);
    const collectedIds = new Set(resBackward.conversations[0]!.messages.map((m) => m.messageId));
    expect(collectedIds.size).toBe(95);
    expect([...collectedIds].sort()).toEqual(oracleMsgs.map((m) => m.id).sort());
    // Max verified chronology MUST equal newest message (idx=94), NEVER oldest (idx=0)!
    expect(resBackward.conversations[0]!.latestActivityAt).toBe('2026-12-10T01:34:00.000Z');

    // Uncalibrated mode MUST NOT invent page 2 current_count on a >30 msg thread!
    const resUncal = await runPancakeResumableHistoryBatch({
      pageId: 'pg-ora-1', source: backwardOracleSource, cursor: null,
      maxMessagesPerBatch: 150, currentCountMode: 'uncalibrated_single_page',
    });
    expect(resUncal.historyCompleteness).toBe('PARTIAL_UNCALIBRATED');
    expect(resUncal.conversations[0]!.historyCompleteForConversation).toBe(false);
    expect(resUncal.conversations[0]!.messages).toHaveLength(30);

    // Repeated page MUST NOT silently become complete -> PARTIAL_GAP_UNRESOLVED + recoverable cursor!
    const repeatedSource = {
      paginationMode: 'pancake_native_v1' as const,
      fetchConversationDirectory: async () => [{ id: 'conv-rep', page_id: 'pg-ora-1' }],
      fetchConversationMessages: async () => ({
        messages: oracleMsgs.slice(65, 95).reverse(), hasMore: true, pageId: 'pg-ora-1', conversationId: 'conv-rep',
      }),
    };
    const resRep = await runPancakeResumableHistoryBatch({
      pageId: 'pg-ora-1', source: repeatedSource, cursor: null, maxMessagesPerBatch: 100, currentCountMode: 'offset_from_newest',
    });
    expect(resRep.historyCompleteness).toBe('PARTIAL_GAP_UNRESOLVED');
    expect(resRep.unresolvedGapReason).toContain('REPEATED_MESSAGE_PAGE');
    expect(resRep.nextCursor).not.toBeNull();

    // Missing active conversation on resume MUST NOT silently become complete!
    const resMissing = await runPancakeResumableHistoryBatch({
      pageId: 'pg-ora-1',
      source: {
        paginationMode: 'pancake_native_v1',
        fetchConversationDirectory: async () => [{ id: 'conv-other', page_id: 'pg-ora-1' }],
        fetchConversationMessages: async () => ({ messages: [], hasMore: false }),
      },
      cursor: {
        conversationOffset: 0, activeConversationId: 'conv-vanished', activeMessageOffset: 30,
        batchesCompleted: 1, lastConversationId: null, directoryExhausted: false,
      },
      maxMessagesPerBatch: 100,
    });
    expect(resMissing.historyCompleteness).toBe('PARTIAL_GAP_UNRESOLVED');
    expect(resMissing.unresolvedGapReason).toContain('MISSING_ACTIVE_CONVERSATION_ON_RESUME');
    expect(resMissing.nextCursor?.activeConversationId).toBe('conv-vanished');
  });

  it('§3 fetchPancakeCustomerDirectory: fixes off-by-one continuation across maxPages=1 for pages 1/2/3 with 100% distinct ID-set parity', async () => {
    const pages = [
      [{ id: 'pc-1', psid: 'ps-1', customer_id: 'g-1', name: 'A' }, { id: 'pc-2', psid: 'ps-2', name: 'B' }],
      [{ id: 'pc-3', psid: 'ps-3', name: 'C' }, { id: 'pc-4', psid: 'ps-4', name: 'D' }],
      [{ id: 'pc-5', psid: 'ps-5', name: 'E' }],
    ];
    const requestedPages: number[] = [];
    const fetchPage = async ({ pageNumber }: { readonly pageNumber: number }) => {
      requestedPages.push(pageNumber);
      return { customers: pages[pageNumber - 1] ?? [], total: 5 };
    };
    const p1 = await fetchPancakeCustomerDirectory({ workspaceId: wsId, accountId: 'pg-1', pageId: 'pg-1', sinceSec: 1700000000, untilSec: 1700086400, pageSize: 2, startPage: 1, maxPages: 1, fetchPage });
    expect(p1.exhausted).toBe(false);
    expect(p1.nextPageNumber).toBe(2);
    const p2 = await fetchPancakeCustomerDirectory({ workspaceId: wsId, accountId: 'pg-1', pageId: 'pg-1', sinceSec: 1700000000, untilSec: 1700086400, pageSize: 2, startPage: p1.nextPageNumber!, maxPages: 1, fetchPage });
    expect(p2.exhausted).toBe(false);
    expect(p2.nextPageNumber).toBe(3);
    const p3 = await fetchPancakeCustomerDirectory({ workspaceId: wsId, accountId: 'pg-1', pageId: 'pg-1', sinceSec: 1700000000, untilSec: 1700086400, pageSize: 2, startPage: p2.nextPageNumber!, maxPages: 1, fetchPage });
    expect(p3.exhausted).toBe(true);
    expect(p3.nextPageNumber).toBeNull();
    expect(requestedPages).toEqual([1, 2, 3]);
    const allIds = [...p1.records, ...p2.records, ...p3.records].map((r) => r.identity.pageCustomerId).sort();
    expect(allIds).toEqual(['pc-1', 'pc-2', 'pc-3', 'pc-4', 'pc-5']);
  });

  it('§2+§3 real dispatcher -> immutable grant -> native transport -> PG16: enforces ICT half-open window, rejects widening, discards overfetch, wires multi-page page_customers + full MessagesResponse context + zero-msg threads', async () => {
    const source = new PgSourceIntegrationStore(db);
    const broker = new PgCredentialBroker(db, randomBytes(32));
    const gov = new PgAdaptiveGovernanceStore(db);
    const acq = new PgAdaptiveAcquisitionStore(db, () => new Date(), 8, gov);
    const rec = new PgCrossRouteReconcilerStore(db);

    const pageId = 'ttm_exec_parity_01';
    const token = 'pk-exec-secret-' + randomBytes(12).toString('hex');
    const conn = await source.createConnection(admin, { provider: 'pancake', route: 'pancake-page-api', pageId });
    await broker.store(admin, {
      workspaceId: wsId, connectionId: conn.id, connectorId: 'pancake-page-token-api', resourceId: pageId,
      bundle: { strategy: 'page-access-token', pageId, pageAccessToken: token, baseUrl: 'https://pages.fm' },
      allowedCapabilities: ['read', 'sync'], allowedExecutionModes: ['live'],
    });
    const grant = await gov.createGrant(admin, {
      provider: 'pancake', accountOrResource: pageId, grantKind: 'bounded_live_qualification',
      allowedOperations: ['backfill', 'read'],
      allowedDataCategories: ['conversation_metadata', 'customer_directory'],
      dateWindowStart: '2026-12-04', dateWindowEnd: '2026-12-17',
      maxRequests: 40, maxBytes: 10 * 1024 * 1024,
      startsAt: '2026-12-01T00:00:00Z', expiresAt: '2026-12-31T23:59:59Z',
    });
    await acq.upsertRoute(admin, {
      routeId: 'pk-exec-grant-route', connectionId: conn.id, provider: 'pancake',
      accountOrResource: pageId, objectType: 'conversation_message', routeFamily: 'official_rest_sdk_mcp',
      acquisitionModes: ['backfill'], fieldCoverage: ['id'], allowedScope: ['messages.read'],
      authorizationGrantRef: grant.grantId, credentialId: conn.id, qualificationState: 'QUALIFIED_OFFLINE',
      freshnessTargetMinutes: 60, retentionPolicy: '90d', costEstimate: 'low_api_quota',
      rateLimitBehavior: 'backoff', replaySupport: 'full', authorityPrecedence: 100,
      contentPrivacyBoundary: 'full_authorized_content', unavailableReason: null, lastSuccessAt: null, lastFailureReason: null,
    });

    const expectedWindow = localDaysToHalfOpenUtc('2026-12-04', '2026-12-17');
    const seenUrls: URL[] = [];
    const controlledFetcher: typeof fetch = async (input) => {
      const u = new URL(String(input));
      seenUrls.push(u);
      expect(u.origin).toBe('https://pages.fm');
      if (u.pathname === `/api/public_api/v2/pages/${pageId}/conversations`) {
        return new Response(JSON.stringify({
          success: true,
          conversations: [
            { id: 'conv-win-1', page_id: pageId, updated_at: '2026-12-17T10:00:00', customers: [{ id: 'pc-win-1', fb_id: 'psid-win-1', name: 'Lan' }], type: 'INBOX' },
            { id: 'conv-zero-1', page_id: pageId, updated_at: '2026-12-15T09:00:00', customers: [{ id: 'pc-win-2', name: 'Zero Thread' }], type: 'INBOX' },
          ],
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      if (u.pathname === `/api/public_api/v1/pages/${pageId}/page_customers`) {
        const pn = Number(u.searchParams.get('page_number') ?? '1');
        return new Response(JSON.stringify({
          success: true, total: 2,
          customers: pn === 1 ? [{ id: 'pc-win-1', fb_id: 'psid-win-1', customer_id: 'glob-1', name: 'Lan Full', updated_at: '2026-12-16T08:00:00' }, { id: 'pc-win-2', name: 'Zero Thread', updated_at: '2026-12-15T08:00:00' }] : [],
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      if (u.pathname === `/api/public_api/v1/pages/${pageId}/conversations/conv-win-1/messages`) {
        return new Response(JSON.stringify({
          success: true, page_id: pageId, conversation_id: 'conv-win-1', message_count: 3,
          allow_use_data_for_training_ai: true,
          customers: [{ id: 'pc-win-1', fb_id: 'psid-win-1', customer_id: 'glob-1' }],
          notes: [{ id: 'n-1', message: 'VIP inquiry' }],
          ad_clicks: [{ ad_id: 'meta_ad_99' }],
          recent_phone_numbers: ['0909123456'],
          messages: [
            // Out-of-window ABOVE (2026-12-18 00:00:00 ICT = 2026-12-17T17:00:00Z -> MUST be discarded!)
            { id: 'm-over-hi', conversation_id: 'conv-win-1', page_id: pageId, from: { id: 'pc-win-1' }, inserted_at: '2026-12-17T17:00:00', message: 'After window' },
            // In-window (2026-12-17T10:00:00Z -> MUST be persisted!)
            { id: 'm-in-ok', conversation_id: 'conv-win-1', page_id: pageId, from: { id: 'pc-win-1' }, inserted_at: '2026-12-17T10:00:00', message: 'Inside window' },
            // Out-of-window BELOW (2026-12-03 23:59:59 ICT = 2026-12-03T16:59:59Z -> MUST be discarded!)
            { id: 'm-over-lo', conversation_id: 'conv-win-1', page_id: pageId, from: { id: 'pc-win-1' }, inserted_at: '2026-12-03T16:59:59', message: 'Before window' },
          ],
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      if (u.pathname === `/api/public_api/v1/pages/${pageId}/conversations/conv-zero-1/messages`) {
        return new Response(JSON.stringify({
          success: true, page_id: pageId, conversation_id: 'conv-zero-1', message_count: 0,
          notes: [{ id: 'n-zero', message: 'Empty thread note' }], messages: [],
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return new Response('{}', { status: 404 });
    };

    const dispatcher = new AdaptiveConnectorDispatcherService(acq, gov, rec, source, {
      credentialBroker: broker, fetcher: controlledFetcher,
    });

    // Negative test: caller trying to WIDEN date window or maxConversations > 25 fails closed BEFORE any HTTP call!
    await expect(dispatcher.dispatchConnectorJob(admin, {
      routeId: 'pk-exec-grant-route', connectionId: conn.id, workerId: 'w-bad',
      baseUrl: 'https://pages.fm', executionMode: 'live_authorized',
      partitionStart: '2026-12-01', partitionEnd: '2026-12-17',
    })).rejects.toMatchObject({ code: 'GRANT_DATE_WINDOW_EXCEEDED', status: 403 });
    await expect(dispatcher.dispatchConnectorJob(admin, {
      routeId: 'pk-exec-grant-route', connectionId: conn.id, workerId: 'w-bad2',
      baseUrl: 'https://pages.fm', executionMode: 'live_authorized', maxConversations: 50,
    })).rejects.toMatchObject({ code: 'GRANT_SCOPE_WIDENING_DENIED', status: 403 });
    expect(seenUrls).toHaveLength(0);

    // Valid grant-derived live dispatch!
    const res = await dispatcher.dispatchConnectorJob(admin, {
      routeId: 'pk-exec-grant-route', connectionId: conn.id, workerId: 'w-ok',
      baseUrl: 'https://pages.fm', executionMode: 'live_authorized', idempotencySalt: 'win-1',
    });
    expect(res.recordsAcquired).toBe(1); // ONLY m-in-ok inside window!
    expect(res.recordsPersisted).toBe(2); // m-in-ok + zero-message thread conv-zero-1!
    expect(res.leadsCreated).toBe(0);

    // Verify ACTUAL outbound URLs carried exact grant-derived ICT half-open since/until on BOTH conversations & page_customers!
    const convUrl = seenUrls.find((u) => u.pathname.endsWith('/conversations'))!;
    const custUrl = seenUrls.find((u) => u.pathname.endsWith('/page_customers'))!;
    expect(convUrl.searchParams.get('since')).toBe(String(expectedWindow.sinceSec));
    expect(convUrl.searchParams.get('until')).toBe(String(expectedWindow.untilSec));
    expect(custUrl.searchParams.get('since')).toBe(String(expectedWindow.sinceSec));
    expect(custUrl.searchParams.get('until')).toBe(String(expectedWindow.untilSec));

    // Verify PG16 persisted ONLY in-window msg + zero-msg thread, with mapped MessagesResponse context & masked PII (no customer_pii category in grant!)
    const receipts = await db.query<{ receipt_id: string; message_id: string; observation: Record<string, unknown> }>(
      `SELECT receipt_id, message_id, observation FROM source_receipt WHERE workspace_id=$1 ORDER BY receipt_id`,
      [wsId],
    );
    expect(receipts.rows.map((r) => r.message_id).sort()).toEqual(['conv-meta:conv-zero-1', 'm-in-ok']);
    const reconciled = await db.query<{ canonical_key: string; resolved_fields: Record<string, string | number | boolean | null> }>(
      `SELECT canonical_key, resolved_fields FROM adaptive_reconciled_record WHERE workspace_id=$1`,
      [wsId],
    );
    const winRec = reconciled.rows.find((r) => r.canonical_key.includes('conv-win-1'))!;
    expect(winRec.resolved_fields.contextNotesCount).toBe(1);
    expect(winRec.resolved_fields.contextAdClicksCount).toBe(1);
    expect(winRec.resolved_fields.aiTrainingAuthorized).toBe(false);
    expect(JSON.stringify(receipts.rows)).not.toContain('0909123456'); // PII masked!
  });
});
