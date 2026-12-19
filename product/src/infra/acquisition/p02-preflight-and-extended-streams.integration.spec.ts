import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { PostgresService } from '../postgres/postgres.service';
import { Migrator, loadMigrations } from '../postgres/migrator';
import { PgMembershipStore } from '../membership/pg-membership.store';
import { PgSourceIntegrationStore } from '../source-integration/pg-source-integration.store';
import { PgCredentialBroker } from '../integration/pg-credential-broker';
import { PgAdaptiveGovernanceStore } from './pg-adaptive-governance.store';
import { PgAdaptiveAcquisitionStore } from './pg-adaptive-acquisition.store';
import { PgCrossRouteReconcilerStore } from './pg-cross-route-reconciler.store';
import { AdaptiveConnectorDispatcherService } from '../../application/integration/adaptive-connector-dispatcher.service';
import {
  evaluatePancakeCurrentCountProbe,
  recordPancakeCalibrationEvidence,
} from '../../application/integration/pancake-calibration.service';
import {
  ingestPancakeCustomerNotesStream,
  ingestPancakeLegacyCrmCustomersStream,
  ingestPancakePostsStream,
  ingestPancakeStaffPerformanceStream,
  ingestPancakeStatisticsStream,
} from '../../application/integration/pancake-extended-streams';
import type { AuthContext } from '../../ports/auth';

const suite = process.env.TEST_DATABASE_URL ? describe : describe.skip;

suite('§1 & §3 Live Preflight Residual Closure, Durable Customer Directory, Multi-Job Restart Budgets & Extended Pancake Streams (PG16)', () => {
  let db: PostgresService;
  let dbRestart: PostgresService;
  const wsId = `p02-preflight-${randomUUID()}`;
  let admin: AuthContext;

  beforeAll(async () => {
    db = new PostgresService({ connectionString: process.env.TEST_DATABASE_URL, max: 6 });
    dbRestart = new PostgresService({ connectionString: process.env.TEST_DATABASE_URL, max: 4 });
    await new Migrator(db, loadMigrations()).up();
    await db.query('INSERT INTO workspace(id,name) VALUES($1,$1)', [wsId]);
    const granted = await new PgMembershipStore(db).grant({
      workspaceId: wsId, issuer: 'https://fixture.invalid', subject: `pf-admin-${randomUUID()}`, baseRole: 'admin',
    });
    admin = { workspaceId: wsId, userId: granted.userId, role: 'admin', isDemo: false };
  });

  afterAll(async () => {
    await Promise.allSettled([db?.onModuleDestroy(), dbRestart?.onModuleDestroy()]);
  });

  it('§1 binds Pancake current_count strictly to server-side PG16 calibration evidence, masks recursive nested PII, eliminates receipt duplication & prevents zero-message count inflation', async () => {
    const source = new PgSourceIntegrationStore(db);
    const broker = new PgCredentialBroker(db, randomBytes(32));
    const gov = new PgAdaptiveGovernanceStore(db);
    const acq = new PgAdaptiveAcquisitionStore(db, () => new Date(), 8, gov);
    const rec = new PgCrossRouteReconcilerStore(db);
    const pageId = 'pg-preflight-cal-1';
    const token = 'pk-cal-secret-' + randomBytes(12).toString('hex');

    const conn = await source.createConnection(admin, { provider: 'pancake', route: 'pancake-page-api', pageId });
    await broker.store(admin, {
      workspaceId: wsId, connectionId: conn.id, connectorId: 'pancake-page-token-api', resourceId: pageId,
      bundle: { strategy: 'page-access-token', pageAccessToken: token, pageId, baseUrl: 'https://pages.fm' },
      allowedCapabilities: ['read', 'sync'], allowedExecutionModes: ['live'],
    });
    const grant = await gov.createGrant(admin, {
      provider: 'pancake', accountOrResource: pageId, grantKind: 'bounded_live_qualification',
      allowedOperations: ['backfill', 'read'], allowedDataCategories: ['conversation_metadata', 'customer_directory'],
      dateWindowStart: '2026-12-04', dateWindowEnd: '2026-12-17', maxRequests: 40, maxBytes: 10 * 1024 * 1024,
      startsAt: '2026-12-01T00:00:00Z', expiresAt: '2026-12-31T23:59:59Z',
    });
    await acq.upsertRoute(admin, {
      routeId: 'pk-cal-route', connectionId: conn.id, provider: 'pancake', accountOrResource: pageId,
      objectType: 'conversation_message', routeFamily: 'official_rest_sdk_mcp', acquisitionModes: ['backfill'],
      fieldCoverage: ['messages'], allowedScope: ['messages.read'], authorizationGrantRef: grant.grantId,
      credentialId: conn.id, qualificationState: 'QUALIFIED_OFFLINE', freshnessTargetMinutes: 60,
      retentionPolicy: '30d', costEstimate: 'low_api_quota', rateLimitBehavior: 'backoff', replaySupport: 'full',
      authorityPrecedence: 100, contentPrivacyBoundary: 'full_authorized_content',
      unavailableReason: null, lastSuccessAt: null, lastFailureReason: null,
    });

    // 45-message thread obeying backward_index_from_total semantics + nested PII inside notes/recent_orders/page_customer + 1 zero-message thread
    const all45 = Array.from({ length: 45 }, (_, idx) => ({
      id: `m-${String(idx + 1).padStart(2, '0')}`, conversation_id: 'conv-45', page_id: pageId,
      from: { id: 'cust-45', name: 'Nguyen Van A' },
      inserted_at: new Date(Date.parse('2026-12-10T01:00:00Z') + idx * 60_000).toISOString().replace('Z', ''),
      message: `Message #${idx + 1}`,
    }));
    const fetcher: typeof fetch = async (input) => {
      const u = new URL(String(input));
      if (u.pathname.endsWith('/page_customers')) {
        return new Response(JSON.stringify({ success: true, total: 1, customers: [{ id: 'cust-45', name: 'Nguyen Van A', phone_numbers: ['0911222333'] }] }), { status: 200 });
      }
      if (u.pathname.endsWith('/conversations')) {
        return new Response(JSON.stringify({
          success: true,
          conversations: [
            { id: 'conv-45', page_id: pageId, message_count: 45, page_customer: { id: 'cust-45', email: 'secret@example.com', phone: '0988777666' } },
            { id: 'conv-zero', page_id: pageId, message_count: 0 },
          ],
        }), { status: 200 });
      }
      if (u.pathname.endsWith('/conversations/conv-45/messages')) {
        const ccRaw = u.searchParams.get('current_count');
        const end = ccRaw === null ? 45 : Math.max(0, Math.min(45, Number(ccRaw)));
        const start = Math.max(0, end - 30);
        return new Response(JSON.stringify({
          success: true, page_id: pageId, conversation_id: 'conv-45', message_count: 45,
          conv_from: { id: 'cust-45', phone_number: '0901112222', email: 'convfrom@example.com' },
          notes: [{ id: 'n1', message: 'Call customer at 0909888777 or lead@hidden.vn urgently' }],
          recent_orders: [{ id: 'ord1', bill_phone_number: '0912345678', shipping_address: '123 Le Loi, Q1', note: 'Email backup@hidden.vn' }],
          matched_wa_fb_customers: [{ id: 'wa1', phone: '+84905556666' }],
          messages: all45.slice(start, end).reverse(),
        }), { status: 200 });
      }
      if (u.pathname.endsWith('/conversations/conv-zero/messages')) {
        return new Response(JSON.stringify({ success: true, page_id: pageId, conversation_id: 'conv-zero', message_count: 0, messages: [] }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    };
    const dispatcher = new AdaptiveConnectorDispatcherService(acq, gov, rec, source, { credentialBroker: broker, fetcher });

    // 1. BEFORE calibration: caller attempting unrestricted currentCountMode='offset_from_newest' FAILS CLOSED!
    await expect(dispatcher.dispatchConnectorJob(admin, {
      routeId: 'pk-cal-route', connectionId: conn.id, workerId: 'w-uncal-bad',
      baseUrl: 'https://pages.fm', executionMode: 'live_authorized', currentCountMode: 'offset_from_newest',
    })).rejects.toMatchObject({ code: 'PANCAKE_CURRENT_COUNT_UNCALIBRATED', status: 403 });

    // 2. BEFORE calibration: default live dispatch runs safely as uncalibrated_single_page -> stops as PARTIAL_UNCALIBRATED on 45-msg thread
    const uncalRes = await dispatcher.dispatchConnectorJob(admin, {
      routeId: 'pk-cal-route', connectionId: conn.id, workerId: 'w-uncal-safe',
      baseUrl: 'https://pages.fm', executionMode: 'live_authorized', idempotencySalt: 'uncal-1',
    });
    expect(uncalRes.historyCompleteness).toBe('PARTIAL_UNCALIBRATED');
    expect(uncalRes.recordsAcquired).toBe(30);

    // 3. Evaluate <=3 GET probe & persist server-side calibration evidence durably in PG16
    const probeEval = evaluatePancakeCurrentCountProbe({
      probeMessageCount: 45,
      page0: { messageIds: all45.slice(15, 45).map((m) => m.id), newestTimestampMs: Date.parse('2026-12-10T01:44:00Z'), oldestTimestampMs: Date.parse('2026-12-10T01:15:00Z') },
      probeAtOffset30: { messageIds: all45.slice(15, 45).map((m) => m.id), newestTimestampMs: Date.parse('2026-12-10T01:44:00Z'), oldestTimestampMs: Date.parse('2026-12-10T01:15:00Z') },
      probeAtTotalMinus30: { messageIds: all45.slice(0, 15).map((m) => m.id), newestTimestampMs: Date.parse('2026-12-10T01:14:00Z'), oldestTimestampMs: Date.parse('2026-12-10T01:00:00Z') },
    });
    expect(probeEval.mode).toBe('backward_index_from_total');
    await recordPancakeCalibrationEvidence(rec, admin, 'pk-cal-route', {
      pageId, verifiedMode: 'backward_index_from_total', probeConversationId: 'conv-45',
      probeMessageCount: 45, probePage0Count: 30, probePage1Count: 15, probeDisjointCount: 15, probeRequestsUsed: 3,
      calibratedAt: '2026-12-18T12:00:00.000Z', evidenceDigest: createHash('sha256').update('probe-45').digest('hex'),
      executionMode: 'live_authorized', grantId: grant.grantId,
    });

    // 4. AFTER restart (fresh DB pool): caller mismatch rejected (`403 PANCAKE_CALIBRATION_MODE_MISMATCH`), valid dispatch uses server-bound mode & retrieves all 45!
    const gov2 = new PgAdaptiveGovernanceStore(dbRestart);
    const acq2 = new PgAdaptiveAcquisitionStore(dbRestart, () => new Date(), 8, gov2);
    const rec2 = new PgCrossRouteReconcilerStore(dbRestart);
    const src2 = new PgSourceIntegrationStore(dbRestart);
    const broker2 = new PgCredentialBroker(dbRestart, randomBytes(32));
    const disp2 = new AdaptiveConnectorDispatcherService(acq2, gov2, rec2, src2, {
      resolveCredential: async () => ({ pancakePageAccessToken: token }),
      fetcher,
    });
    void broker2;
    await expect(disp2.dispatchConnectorJob(admin, {
      routeId: 'pk-cal-route', connectionId: conn.id, workerId: 'w-cal-mismatch',
      baseUrl: 'https://pages.fm', executionMode: 'live_authorized', currentCountMode: 'offset_from_newest',
    })).rejects.toMatchObject({ code: 'PANCAKE_CALIBRATION_MODE_MISMATCH', status: 403 });

    const calRes = await disp2.dispatchConnectorJob(admin, {
      routeId: 'pk-cal-route', connectionId: conn.id, workerId: 'w-cal-ok',
      baseUrl: 'https://pages.fm', executionMode: 'live_authorized', idempotencySalt: 'cal-ok-1',
    });
    expect(calRes.recordsAcquired).toBe(45);
    expect(calRes.leadsCreated).toBe(0);

    // 5. Recursive nested PII masking verified across ALL persisted PG16 receipts & reconciled raw payloads!
    const allReceipts = await dbRestart.query<{ message_id: string; observation: Record<string, unknown> }>(
      `SELECT message_id, observation FROM source_receipt WHERE workspace_id=$1`, [wsId],
    );
    const serializedReceipts = JSON.stringify(allReceipts.rows);
    for (const leaked of ['0911222333', 'secret@example.com', '0988777666', '0901112222', 'convfrom@example.com', '0909888777', 'lead@hidden.vn', '0912345678', '123 Le Loi', 'backup@hidden.vn', '+84905556666']) {
      expect(serializedReceipts).not.toContain(leaked);
    }
    const routeReceipts = await dbRestart.query<{ raw_payload: Record<string, unknown> }>(
      `SELECT raw_payload FROM adaptive_route_receipt WHERE workspace_id=$1 AND canonical_key LIKE '%conv-45%'`, [wsId],
    );
    for (const leaked of ['0909888777', 'lead@hidden.vn', '0912345678', '123 Le Loi', 'backup@hidden.vn', '+84905556666']) {
      expect(JSON.stringify(routeReceipts.rows)).not.toContain(leaked);
    }

    // 6. Zero N* duplication: individual message envelopes carry ONLY lightweight `contextRef` (NOT full `messagesResponseContext`)!
    const msgEnvs = await dbRestart.query<{ message_id: string; raw_payload: Record<string, unknown> }>(
      `SELECT r.message_id, e.raw_payload FROM source_receipt r JOIN commercial_envelope e ON e.id=r.envelope_id AND e.workspace_id=r.workspace_id WHERE r.workspace_id=$1 AND r.message_id='m-01'`, [wsId],
    );
    const msgOrig = (msgEnvs.rows[0]!.raw_payload.original) as Record<string, unknown>;
    expect(msgOrig.messagesResponseContext).toBeUndefined();
    expect(msgOrig.contextRef).toMatchObject({ conversationId: 'conv-45', notesCount: 1, recentOrdersCount: 1 });
    for (const leaked of ['0909888777', 'lead@hidden.vn', '0912345678', '123 Le Loi', 'backup@hidden.vn', '+84905556666']) {
      expect(JSON.stringify(msgEnvs.rows)).not.toContain(leaked);
    }

    // 7. Zero-message conversation metadata NEVER inflates canonical message counts or conversationPage.messages!
    const convPage = await src2.conversationPage(wsId, admin.userId, { actorRole: 'admin', pageId });
    const zeroThread = convPage.items.find((c) => c.conversationId === 'conv-zero')!;
    expect(zeroThread).toBeDefined();
    expect(zeroThread.messages).toHaveLength(0);
    const fullThread = convPage.items.find((c) => c.conversationId === 'conv-45')!;
    expect(fullThread.messages).toHaveLength(45);
    const listedConns = await src2.listConnections(wsId);
    expect(listedConns.find((c) => c.id === conn.id)!.delivery.receiptCount).toBe(45);
  });

  it('§1 & §3 executes durable Customer Directory across restart, enforces cumulative multi-job grant budgets/revocation, enforces Meta Page-specific Lead Forms gate & persists 5 extended Pancake streams', async () => {
    const source = new PgSourceIntegrationStore(db);
    const broker = new PgCredentialBroker(db, randomBytes(32));
    const gov = new PgAdaptiveGovernanceStore(db);
    const acq = new PgAdaptiveAcquisitionStore(db, () => new Date(), 8, gov);
    const rec = new PgCrossRouteReconcilerStore(db);
    const pageId = 'pg-dir-multi-1';
    const tok = 'pk-dir-tok-' + randomBytes(10).toString('hex');

    const conn = await source.createConnection(admin, { provider: 'pancake', route: 'pancake-page-api', pageId });
    await broker.store(admin, {
      workspaceId: wsId, connectionId: conn.id, connectorId: 'pancake-page-token-api', resourceId: pageId,
      bundle: { strategy: 'page-access-token', pageAccessToken: tok, pageId, baseUrl: 'https://pages.fm' },
      allowedCapabilities: ['read', 'sync'], allowedExecutionModes: ['live'],
    });
    // Grant with strict maxRequests = 6 across ALL jobs & restarts (proves cumulative cross-job budget persistence)!
    const dirGrant = await gov.createGrant(admin, {
      provider: 'pancake', accountOrResource: pageId, grantKind: 'bounded_live_qualification',
      allowedOperations: ['backfill', 'read'], allowedDataCategories: ['customer_directory'],
      dateWindowStart: '2026-12-04', dateWindowEnd: '2026-12-17', maxRequests: 6, maxBytes: 1024 * 1024,
      startsAt: '2026-12-01T00:00:00Z', expiresAt: '2026-12-31T23:59:59Z',
    });
    await acq.upsertRoute(admin, {
      routeId: 'pk-cust-dir-route', connectionId: conn.id, provider: 'pancake', accountOrResource: pageId,
      objectType: 'customer_profile', routeFamily: 'official_rest_sdk_mcp', acquisitionModes: ['backfill'],
      fieldCoverage: ['customers'], allowedScope: ['customers.read'], authorizationGrantRef: dirGrant.grantId,
      credentialId: conn.id, qualificationState: 'QUALIFIED_OFFLINE', freshnessTargetMinutes: 60,
      retentionPolicy: '30d', costEstimate: 'low_api_quota', rateLimitBehavior: 'backoff', replaySupport: 'full',
      authorityPrecedence: 100, contentPrivacyBoundary: 'full_authorized_content',
      unavailableReason: null, lastSuccessAt: null, lastFailureReason: null,
    });

    const dirFetcher: typeof fetch = async (input) => {
      const u = new URL(String(input));
      const p = Number(u.searchParams.get('page_number') ?? '1');
      if (p === 1) return new Response(JSON.stringify({ success: true, total: 3, customers: [{ id: 'c1', fb_id: 'ps1', name: 'Cust 1', phone_numbers: ['0901000001'], notes: [{ id: 'n1', message: 'Tel 0901000001' }] }, { id: 'c2', fb_id: 'ps2', name: 'Cust 2' }] }), { status: 200 });
      if (p === 2) return new Response(JSON.stringify({ success: true, total: 3, customers: [{ id: 'c3', fb_id: 'ps3', name: 'Cust 3' }] }), { status: 200 });
      return new Response(JSON.stringify({ success: true, total: 3, customers: [] }), { status: 200 });
    };
    const projectedCustomers: string[] = [];
    const disp1 = new AdaptiveConnectorDispatcherService(acq, gov, rec, source, {
      credentialBroker: broker, fetcher: dirFetcher,
      projectCanonicalCustomer: async (_a, r) => { projectedCustomers.push(r.identity.pageCustomerId ?? 'x'); return { customerId: `canon-${r.identity.pageCustomerId}`, created: true }; },
    });

    // Job 1 Run 1: fetches page 1 ONLY (maxPagesPerRun=1) -> PARTIAL_BUDGET_BOUNDED (1 request metered)
    const run1 = await disp1.dispatchConnectorJob(admin, {
      routeId: 'pk-cust-dir-route', connectionId: conn.id, workerId: 'w-dir-1',
      baseUrl: 'https://pages.fm', executionMode: 'live_authorized', pageSize: 2, maxPagesPerRun: 1, idempotencySalt: 'dir-job-1',
    });
    expect(run1.historyCompleteness).toBe('PARTIAL_BUDGET_BOUNDED');
    expect(run1.recordsPersisted).toBe(2);
    expect(run1.leadsCreated).toBe(0);

    // Simulate process restart on dbRestart -> Job 1 Run 2 resumes page 2 -> COMPLETED (2 cumulative requests metered, 3 canonical customers!)
    const govR = new PgAdaptiveGovernanceStore(dbRestart);
    const acqR = new PgAdaptiveAcquisitionStore(dbRestart, () => new Date(), 8, govR);
    const recR = new PgCrossRouteReconcilerStore(dbRestart);
    const srcR = new PgSourceIntegrationStore(dbRestart);
    const dispR = new AdaptiveConnectorDispatcherService(acqR, govR, recR, srcR, {
      resolveCredential: async () => ({ pancakePageAccessToken: tok }), fetcher: dirFetcher,
      projectCanonicalCustomer: async (_a, r) => { projectedCustomers.push(r.identity.pageCustomerId ?? 'x'); return { customerId: `canon-${r.identity.pageCustomerId}`, created: true }; },
    });
    const run2 = await dispR.dispatchConnectorJob(admin, {
      routeId: 'pk-cust-dir-route', connectionId: conn.id, workerId: 'w-dir-2',
      baseUrl: 'https://pages.fm', executionMode: 'live_authorized', pageSize: 2, maxPagesPerRun: 2, existingJobId: run1.jobId,
    });
    expect(run2.historyCompleteness).toBe('COMPLETED');
    expect(run2.recordsPersisted).toBe(3);
    expect(projectedCustomers.sort()).toEqual(['c1', 'c2', 'c3']);

    // Multi-job cumulative grant budget across restart: read exact persisted requests_used, exhaust remaining budget, then next job FAILS CLOSED!
    const beforeJob2 = (await govR.getGrant(admin, dirGrant.grantId))!;
    expect(beforeJob2.requestsUsed).toBeGreaterThanOrEqual(2);
    expect(beforeJob2.bytesUsed).toBeGreaterThan(0);
    const job2 = await dispR.dispatchConnectorJob(admin, {
      routeId: 'pk-cust-dir-route', connectionId: conn.id, workerId: 'w-dir-3',
      baseUrl: 'https://pages.fm', executionMode: 'live_authorized', pageSize: 2, maxPagesPerRun: 1, idempotencySalt: 'dir-job-2',
    });
    expect(job2.outboundRequestsCount).toBe(1);
    const afterJob2 = (await govR.getGrant(admin, dirGrant.grantId))!;
    expect(afterJob2.requestsUsed).toBeGreaterThan(beforeJob2.requestsUsed);
    // Exhaust any remaining requests up to 5 -> next job MUST fail closed with GRANT_REQUEST_BUDGET_EXHAUSTED!
    let exhaustedCode: string | null = null;
    for (let k = 3; k <= 6; k += 1) {
      try {
        await dispR.dispatchConnectorJob(admin, {
          routeId: 'pk-cust-dir-route', connectionId: conn.id, workerId: `w-dir-${k + 1}`,
          baseUrl: 'https://pages.fm', executionMode: 'live_authorized', pageSize: 2, maxPagesPerRun: 1, idempotencySalt: `dir-job-${k}`,
        });
      } catch (e: unknown) {
        exhaustedCode = (e as { code?: string }).code ?? null;
        break;
      }
    }
    expect(exhaustedCode).toBe('GRANT_REQUEST_BUDGET_EXHAUSTED');

    // Revoking grant fails closed across restart immediately
    const freshGrant = await govR.createGrant(admin, {
      provider: 'pancake', accountOrResource: pageId, grantKind: 'bounded_live_qualification',
      allowedOperations: ['backfill', 'read'], allowedDataCategories: ['customer_directory'],
      dateWindowStart: '2026-12-04', dateWindowEnd: '2026-12-17', maxRequests: 10, maxBytes: 1024 * 1024,
      startsAt: '2026-12-01T00:00:00Z', expiresAt: '2026-12-31T23:59:59Z',
    });
    await acqR.upsertRoute(admin, {
      routeId: 'pk-cust-dir-revoked', connectionId: conn.id, provider: 'pancake', accountOrResource: pageId,
      objectType: 'customer_profile', routeFamily: 'official_rest_sdk_mcp', acquisitionModes: ['backfill'],
      fieldCoverage: ['customers'], allowedScope: ['customers.read'], authorizationGrantRef: freshGrant.grantId,
      credentialId: conn.id, qualificationState: 'QUALIFIED_OFFLINE', freshnessTargetMinutes: 60,
      retentionPolicy: '30d', costEstimate: 'low_api_quota', rateLimitBehavior: 'backoff', replaySupport: 'full',
      authorityPrecedence: 100, contentPrivacyBoundary: 'full_authorized_content',
      unavailableReason: null, lastSuccessAt: null, lastFailureReason: null,
    });
    await gov.revokeGrant(admin, freshGrant.grantId, 'Owner halt');
    await expect(dispR.dispatchConnectorJob(admin, {
      routeId: 'pk-cust-dir-revoked', connectionId: conn.id, workerId: 'w-rev',
      baseUrl: 'https://pages.fm', executionMode: 'live_authorized', idempotencySalt: 'rev-1',
    })).rejects.toMatchObject({ code: 'GRANT_INACTIVE', status: 403 });

    // Meta Lead Forms: EVEN WITH `ads_lead_forms` category on an Ad Account grant `act_...`, fails closed without Page-specific authorization!
    const metaConn = await source.createConnection(admin, { provider: 'meta-ads', route: 'meta-ads-live', pageId: 'act_88112233' });
    const metaNoPageGrant = await gov.createGrant(admin, {
      provider: 'meta-ads', accountOrResource: 'act_88112233', grantKind: 'bounded_live_qualification',
      allowedOperations: ['backfill', 'read'], allowedDataCategories: ['ads_account_metadata', 'ads_hierarchy_metadata', 'ads_insights', 'ads_lead_forms'],
      dateWindowStart: '2026-12-11', dateWindowEnd: '2026-12-17', maxRequests: 20, maxBytes: 2 * 1024 * 1024,
      startsAt: '2026-12-01T00:00:00Z', expiresAt: '2026-12-31T23:59:59Z',
    });
    await acq.upsertRoute(admin, {
      routeId: 'meta-lf-page-gate', connectionId: metaConn.id, provider: 'meta-ads', accountOrResource: 'act_88112233',
      objectType: 'ads_reporting_observation', routeFamily: 'official_rest_sdk_mcp', acquisitionModes: ['backfill'],
      fieldCoverage: ['spend'], allowedScope: ['ads.read'], authorizationGrantRef: metaNoPageGrant.grantId,
      credentialId: metaConn.id, qualificationState: 'QUALIFIED_OFFLINE', freshnessTargetMinutes: 60,
      retentionPolicy: '90d', costEstimate: 'low_api_quota', rateLimitBehavior: 'backoff', replaySupport: 'full',
      authorityPrecedence: 100, contentPrivacyBoundary: 'full_authorized_content',
      unavailableReason: null, lastSuccessAt: null, lastFailureReason: null,
    });
    const metaDisp = new AdaptiveConnectorDispatcherService(acq, gov, rec, source, {
      resolveCredential: async () => ({ metaAccessToken: 'meta-tok-test' }),
      fetcher: async () => new Response('{}', { status: 200 }),
    });
    await expect(metaDisp.dispatchConnectorJob(admin, {
      routeId: 'meta-lf-page-gate', connectionId: metaConn.id, workerId: 'w-meta-lf-gate',
      baseUrl: 'https://graph.facebook.com', executionMode: 'live_authorized',
      includeHierarchyEdges: ['leadgen_forms'], leadFormPageId: '9988776655',
    })).rejects.toMatchObject({ code: 'PAGE_LEAD_FORMS_AUTHORIZATION_REQUIRED', status: 403 });

    // §3 Extended 5 Pancake streams persisted durably in PG16 with recursive PII masking & 0 Leads!
    const s1 = await ingestPancakeStatisticsStream({ actor: admin, reconciler: rec, routeId: 'pk-cust-dir-route', pageId, partitionDay: '2026-12-15', pageStatsRows: [{ date: '2026-12-15', new_conversations: 12, messages_count: 140 }], tagStatsRows: [{ id: 't1', name: 'Hot', count: 5 }] });
    const s2 = await ingestPancakeCustomerNotesStream({ actor: admin, reconciler: rec, routeId: 'pk-cust-dir-route', pageId, customerNativeId: 'c1', notes: [{ id: 'n1', message: 'Call 0909777888 or hi@mask.vn' }], allowContactPii: false });
    const s3 = await ingestPancakePostsStream({ actor: admin, reconciler: rec, routeId: 'pk-cust-dir-route', pageId, posts: [{ id: 'post_1', type: 'photo', comment_count: 8, message: 'IELTS Spring 2026' }] });
    const s4 = await ingestPancakeStaffPerformanceStream({ actor: admin, reconciler: rec, routeId: 'pk-cust-dir-route', pageId, partitionDay: '2026-12-15', staffRows: [{ user_id: 'u1', name: 'Sale A', replied_conversations: 19, avg_response_time: 42 }] });
    const s5 = await ingestPancakeLegacyCrmCustomersStream({ actor: admin, reconciler: rec, routeId: 'pk-cust-dir-route', pageId, rows: [{ crm_customer_id: 'leg-1', name: 'Legacy VIP', phone: '0933444555', email: 'leg@mask.vn' }], allowContactPii: false });
    expect([s1.persistedCount, s2.persistedCount, s3.persistedCount, s4.persistedCount, s5.persistedCount]).toEqual([2, 1, 1, 1, 1]);
    expect(s2.maskedPiiPathsCount).toBeGreaterThan(0);
    expect(s5.maskedPiiPathsCount).toBeGreaterThan(0);
    const extRows = await db.query<{ raw_payload: Record<string, unknown> }>(
      `SELECT raw_payload FROM adaptive_route_receipt WHERE workspace_id=$1 AND (canonical_key LIKE '%note:c1%' OR canonical_key LIKE '%legacy-crm:leg-1%')`, [wsId],
    );
    expect(JSON.stringify(extRows.rows)).not.toContain('0909777888');
    expect(JSON.stringify(extRows.rows)).not.toContain('0933444555');
    expect(JSON.stringify(extRows.rows)).not.toContain('leg@mask.vn');
  });
});
