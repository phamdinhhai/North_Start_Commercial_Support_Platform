import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import { PostgresService } from '../postgres/postgres.service';
import { Migrator, loadMigrations } from '../postgres/migrator';
import { PgMembershipStore } from '../membership/pg-membership.store';
import { PgCredentialBroker } from '../integration/pg-credential-broker';
import { PgAdaptiveGovernanceStore } from './pg-adaptive-governance.store';
import { PgAdaptiveAcquisitionStore } from './pg-adaptive-acquisition.store';
import { PgCrossRouteReconcilerStore } from './pg-cross-route-reconciler.store';
import { PgSourceIntegrationStore } from '../source-integration/pg-source-integration.store';
import { PgNativeCrmStore } from '../crm/pg-native-crm.store';
import { AdaptiveConnectorDispatcherService } from '../../application/integration/adaptive-connector-dispatcher.service';
import { AdaptiveAcquisitionController } from '../../api/adaptive-acquisition.controller';
import {
  mapPancakeMessagesResponseContext,
  redactPiiRecursive,
} from '../../application/integration/pancake-native-customer-context';
import {
  evaluatePancakeCurrentCountProbe,
  executeServerPancakeCalibrationProbe,
  loadVerifiedPancakeCalibrationMode,
} from '../../application/integration/pancake-calibration.service';
import { createPgPancakeCanonicalCustomerProjector } from '../crm/pg-pancake-canonical-customer-projector';
import { executePancakeDurableCustomerDirectoryJob } from '../../application/integration/pancake-durable-customer-directory.service';
import {
  acquirePancakeExtendedStreamNative,
  formatPancakeIctDateRange,
} from '../../application/integration/pancake-extended-native-acquisition';
import { ingestPancakeStatisticsStream } from '../../application/integration/pancake-extended-streams';

const DB_URL = process.env.TEST_DATABASE_URL;
const describePg = DB_URL ? describe : describe.skip;

describePg('W01/W02 Native Parity, Privacy, Calibration, Canonical CRM Projection & Extended Streams (PG16)', () => {
  let db: PostgresService;
  let dbRestart: PostgresService;
  let server: http.Server;
  let loopbackBase = '';
  const seenRequests: Array<{ readonly path: string; readonly query: Record<string, string> }> = [];
  let retryAttemptCount = 0;

  async function seedWorkspace(tag: string): Promise<{ readonly ws: string; readonly admin: AuthContext; readonly reviewer: AuthContext }> {
    const ws = `${tag}-${randomUUID()}`;
    await db.query('INSERT INTO workspace(id,name) VALUES($1,$1)', [ws]);
    const membership = new PgMembershipStore(db);
    const a = await membership.grant({ workspaceId: ws, issuer: 'https://fixture.invalid', subject: `adm-${randomUUID()}`, baseRole: 'admin' });
    const r = await membership.grant({ workspaceId: ws, issuer: 'https://fixture.invalid', subject: `rev-${randomUUID()}`, baseRole: 'admin' });
    return {
      ws,
      admin: { workspaceId: ws, userId: a.userId, role: 'admin', isDemo: false },
      reviewer: { workspaceId: ws, userId: r.userId, role: 'admin', isDemo: false },
    };
  }

  beforeAll(async () => {
    db = new PostgresService({ connectionString: DB_URL!, max: 6 });
    dbRestart = new PostgresService({ connectionString: DB_URL!, max: 4 });
    await new Migrator(db, loadMigrations()).up();

    server = http.createServer((req, res) => {
      const u = new URL(req.url ?? '/', 'http://127.0.0.1');
      const query: Record<string, string> = {};
      u.searchParams.forEach((v, k) => { query[k] = v; });
      seenRequests.push({ path: u.pathname, query });

      if (u.pathname.endsWith('/statistics/pages')) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({
          data: [
            { date: '2026-12-15', new_conversations: 14, messages_count: null, phone_number_count: 3, caller: '0901234567' },
            { new_conversations: 99 }, // missing date -> must quarantine!
          ],
        }));
        return;
      }
      if (u.pathname.endsWith('/statistics/tags')) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ data: [{ id: 'tag-hot', name: 'Hot Lead', count: 7 }, { name: 'MissingId' }] }));
        return;
      }
      if (u.pathname.endsWith('/statistics/users')) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ data: [{ user_id: 'staff-1', name: 'Sale Hoa', replied_conversations: 18 }] }));
        return;
      }
      if (u.pathname.endsWith('/posts')) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ posts: [{ id: 'post-901', type: 'photo', message: 'Call 0987654321 https://cdn.pages.fm/p.jpg?sig=secret123', inserted_at: '2026-12-15T04:00:00Z' }] }));
        return;
      }
      if (u.pathname.endsWith('/sip_call_logs')) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({
          data: [
            { call_id: 'call-7701', direction: 'outbound', status: 'answered', duration: 95, caller: '0901112222', callee: '0903334444', start_time: '2026-12-15T05:10:00Z', recording_url: 'https://sip.pages.fm/rec.mp3?token=abc' },
            { call_id: 'call-missing-time', duration: 10 }, // missing start_time -> quarantine!
          ],
        }));
        return;
      }
      if (u.pathname.includes('/conversations') && u.pathname.endsWith('/conversations')) {
        retryAttemptCount += 1;
        if (retryAttemptCount === 1) {
          res.writeHead(429, { 'content-type': 'application/json', 'retry-after': '0' });
          res.end(JSON.stringify({ message: 'Rate limited' }));
          return;
        }
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ conversations: [] }));
        return;
      }
      res.writeHead(404).end();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    loopbackBase = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }, 30_000);

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await Promise.allSettled([dbRestart?.onModuleDestroy(), db?.onModuleDestroy()]);
  });

  it('W01-06: fails closed at depth > 8, masks Vietnamese/English aliases & numeric PII, scrubs signed URLs, and preserves native numeric IDs', () => {
    const deep = { l1: { l2: { l3: { l4: { l5: { l6: { l7: { l8: { l9: { secret_phone: '0909888777' } } } } } } } } } };
    const payload = {
      page_id: '100998877665544',
      conversation_id: '987654321012345',
      fb_id: '102030405060708',
      call_id: '88776655443322',
      sdt: 901234567,
      cccd: 123456789012,
      diachi: '123 Nguyen Hue, Q1',
      caller: '+84909123456',
      note_text: 'Lien he a@corp.vn hoac https://cdn.pages.fm/a.png?sig=topsecret&exp=999',
      deep,
    };
    const maskedPaths: string[] = [];
    const scrubbed = redactPiiRecursive(payload, maskedPaths, 'root');
    expect(scrubbed.page_id).toBe('100998877665544');
    expect(scrubbed.conversation_id).toBe('987654321012345');
    expect(scrubbed.fb_id).toBe('102030405060708');
    expect(scrubbed.call_id).toBe('88776655443322');
    expect(scrubbed.sdt).toBe('[REDACTED_PII]');
    expect(scrubbed.cccd).toBe('[REDACTED_PII]');
    expect(scrubbed.diachi).toBe('[REDACTED_PII]');
    expect(scrubbed.caller).toBe('[REDACTED_PII]');
    expect(scrubbed.note_text).toContain('[REDACTED_PII]');
    expect(scrubbed.note_text).toContain('https://cdn.pages.fm/a.png?[REDACTED_QUERY]');
    expect(scrubbed.note_text).not.toContain('topsecret');
    expect(JSON.stringify(scrubbed)).toContain('[REDACTED_DEPTH_EXCEEDED]');
    expect(JSON.stringify(scrubbed)).not.toContain('0909888777');
    expect(maskedPaths.length).toBeGreaterThanOrEqual(6);

    // Regression for QA blocking finding #1: mapPancakeMessagesResponseContext scrubs ad_clicks, referral, current_assign_users, assignee_histories, read_watermarks, tag_histories & camelCase PII
    const ctx = mapPancakeMessagesResponseContext({
      workspaceId: 'ws-mask', accountId: 'pg-1', pageId: 'pg-1', conversationId: 'c-1', allowContactPii: false,
      messagesResponse: {
        ad_clicks: [{ ad_id: '123456789012', url: 'https://fb.me/ad?fbclid=secret_click&phone=0901234567' }],
        read_watermarks: [{ email: 'staff@corp.vn' }],
      },
      conversation: {
        referral: { source_url: 'https://l.facebook.com/l.php?u=https://x.vn&token=topsecret' },
        current_assign_users: [{ id: 'u1', email: 'sale@corp.vn', phoneNumber: '0908889999' }],
        assignee_histories: [{ email: 'mgr@corp.vn', shippingAddress: '45 Le Loi' }],
        tag_histories: [{ note: 'Call 0907776666' }],
      },
    });
    const ctxJson = JSON.stringify(ctx);
    expect(ctxJson).not.toContain('secret_click');
    expect(ctxJson).not.toContain('topsecret');
    expect(ctxJson).not.toContain('sale@corp.vn');
    expect(ctxJson).not.toContain('0908889999');
    expect(ctxJson).not.toContain('mgr@corp.vn');
    expect(ctxJson).not.toContain('45 Le Loi');
    expect(ctxJson).not.toContain('0907776666');
    expect(ctxJson).toContain('123456789012');
  });

  it('W02-17: rejects total=60, null timestamps, one-sided & drifting probes; executes server metered <=3 GET probe and enforces expiration in PG16', async () => {
    const { admin } = await seedWorkspace('ws-w0217');
    const pageId = 'pg-cal-strict-1';
    const makeIds = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => `${prefix}-${i}`);

    // Indistinguishable total === 60 rejected
    expect(evaluatePancakeCurrentCountProbe({
      probeMessageCount: 60,
      page0: { messageIds: makeIds('p0', 30), newestTimestampMs: 2000, oldestTimestampMs: 1000 },
      probeAtOffset30: { messageIds: makeIds('p1', 30), newestTimestampMs: 900, oldestTimestampMs: 500 },
      probeAtTotalMinus30: { messageIds: makeIds('p1', 30), newestTimestampMs: 900, oldestTimestampMs: 500 },
    })).toMatchObject({ mode: 'uncalibrated_single_page', reason: 'INDISTINGUISHABLE_PROBE_TOTAL_60' });

    // Null timestamps rejected
    expect(evaluatePancakeCurrentCountProbe({
      probeMessageCount: 45,
      page0: { messageIds: makeIds('p0', 30), newestTimestampMs: null, oldestTimestampMs: null },
      probeAtOffset30: { messageIds: makeIds('p1', 15), newestTimestampMs: 900, oldestTimestampMs: 500 },
      probeAtTotalMinus30: { messageIds: makeIds('p0', 30), newestTimestampMs: 2000, oldestTimestampMs: 1000 },
    })).toMatchObject({ mode: 'uncalibrated_single_page', reason: 'INVALID_OR_NULL_PAGE0_TIMESTAMPS' });

    // One-sided probe rejected
    expect(evaluatePancakeCurrentCountProbe({
      probeMessageCount: 45,
      page0: { messageIds: makeIds('p0', 30), newestTimestampMs: 2000, oldestTimestampMs: 1000 },
      probeAtOffset30: { messageIds: makeIds('p1', 15), newestTimestampMs: 900, oldestTimestampMs: 500 },
    })).toMatchObject({ mode: 'uncalibrated_single_page', reason: 'BOTH_CANDIDATE_PROBES_REQUIRED' });

    // Concurrent message_count drift rejected
    expect(evaluatePancakeCurrentCountProbe({
      probeMessageCount: 45,
      page0: { messageIds: makeIds('p0', 30), newestTimestampMs: 2000, oldestTimestampMs: 1000, reportedMessageCount: 45 },
      probeAtOffset30: { messageIds: makeIds('p1', 15), newestTimestampMs: 900, oldestTimestampMs: 500, reportedMessageCount: 46 },
      probeAtTotalMinus30: { messageIds: makeIds('p0', 30), newestTimestampMs: 2000, oldestTimestampMs: 1000, reportedMessageCount: 45 },
    })).toMatchObject({ mode: 'uncalibrated_single_page', reason: 'CONCURRENT_MESSAGE_COUNT_DRIFT' });

    // Regression for QA blocking finding #2: one probe having null or inverted timestamps MUST fail closed (never collapse disjoint to 0 and approve the other probe!)
    expect(evaluatePancakeCurrentCountProbe({
      probeMessageCount: 45,
      page0: { messageIds: makeIds('p0', 30), newestTimestampMs: 2000, oldestTimestampMs: 1000 },
      probeAtOffset30: { messageIds: makeIds('p1', 15), newestTimestampMs: 900, oldestTimestampMs: 500 },
      probeAtTotalMinus30: { messageIds: makeIds('p2', 15), newestTimestampMs: 400, oldestTimestampMs: 800 }, // inverted!
    })).toMatchObject({ mode: 'uncalibrated_single_page', reason: 'INVALID_OR_NULL_PROBE_TIMESTAMPS' });

    // Server-side metered <=3 GET probe succeeds, persists to PG16, survives restart, and respects TTL expiry
    const rec = new PgCrossRouteReconcilerStore(db);
    const all45 = Array.from({ length: 45 }, (_, i) => ({
      id: `m-${i + 1}`,
      inserted_at: `2026-12-10T01:${String(i).padStart(2, '0')}:00Z`,
    }));
    const calls: number[] = [];
    const probeRes = await executeServerPancakeCalibrationProbe({
      actor: admin, reconciler: rec, routeId: 'r-cal-1', pageId, conversationId: 'conv-45',
      reportedMessageCount: 45, grantId: 'grant-cal-1',
      now: () => new Date('2026-12-18T00:00:00.000Z'),
      ttlMs: 3_600_000,
      fetchMessagesPage: async (cc) => {
        calls.push(cc);
        if (cc === 0) return { messages: all45.slice(15, 45), messageCount: 45, receiptId: 'rcpt-0' };
        if (cc === 30) return { messages: all45.slice(0, 15), messageCount: 45, receiptId: 'rcpt-30' };
        return { messages: all45.slice(15, 45), messageCount: 45, receiptId: `rcpt-${cc}` };
      },
    });
    expect(calls).toEqual([0, 30, 15]);
    expect(probeRes.mode).toBe('offset_from_newest');
    expect(probeRes.evidence?.grantId).toBe('grant-cal-1');
    expect(probeRes.evidence?.probeReceiptIds).toEqual(['rcpt-0', 'rcpt-30', 'rcpt-15']);

    const recRestart = new PgCrossRouteReconcilerStore(dbRestart);
    expect(await loadVerifiedPancakeCalibrationMode(recRestart, admin, pageId, Date.parse('2026-12-18T00:30:00.000Z'))).toBe('offset_from_newest');
    expect(await loadVerifiedPancakeCalibrationMode(recRestart, admin, pageId, Date.parse('2026-12-18T02:00:00.000Z'))).toBeNull();

    // Regression for QA blocking finding #3: missing/malformed expiresAt or missing protocolVersion MUST fail closed (return null)
    const malformedRec = {
      ingest: async () => { throw new Error('unused'); },
      getRecord: async () => ({
        canonicalKey: 'k', provider: 'pancake', objectType: 'conversation_message',
        resolvedFields: { verifiedMode: 'offset_from_newest', probeDisjointCount: 15, protocolVersion: 'pancake_public_api_v1', expiresAt: 'not-a-date' },
        conflicts: [], hasVisibleConflict: false,
      }),
    };
    expect(await loadVerifiedPancakeCalibrationMode(malformedRec, admin, pageId)).toBeNull();
    const missingProtoRec = {
      ingest: async () => { throw new Error('unused'); },
      getRecord: async () => ({
        canonicalKey: 'k', provider: 'pancake', objectType: 'conversation_message',
        resolvedFields: { verifiedMode: 'offset_from_newest', probeDisjointCount: 15, expiresAt: '2099-01-01T00:00:00.000Z' },
        conflicts: [], hasVisibleConflict: false,
      }),
    };
    expect(await loadVerifiedPancakeCalibrationMode(missingProtoRec, admin, pageId)).toBeNull();
  });

  it('W02-02: projects Pancake Customer Directory into canonical PG16 crm_customer without auto-merge (I-06) or Leads (I-01) and detects provider drift', async () => {
    const { ws, admin } = await seedWorkspace('ws-w0202');
    const gov = new PgAdaptiveGovernanceStore(db);
    const acq = new PgAdaptiveAcquisitionStore(db, () => new Date(), 8, gov);
    const rec = new PgCrossRouteReconcilerStore(db);
    const crm = new PgNativeCrmStore(db);
    const projector = createPgPancakeCanonicalCustomerProjector(db);

    const route = await acq.upsertRoute(admin, {
      routeId: 'pk-cust-proj-route', provider: 'pancake', accountOrResource: 'pg-crm-1',
      objectType: 'customer_profile', routeFamily: 'official_rest_sdk_mcp', acquisitionModes: ['backfill'],
      authorityPrecedence: 100, fieldCoverage: ['id', 'name'], allowedScope: ['customers.read'],
      credentialId: null, retentionPolicy: 'immutable', costEstimate: 'low_api_quota',
      rateLimitBehavior: 'backoff', replaySupport: 'cursor', contentPrivacyBoundary: 'full_authorized_content',
      lastSuccessAt: null, lastFailureReason: null, qualificationState: 'QUALIFIED_OFFLINE',
      freshnessTargetMinutes: 30, unavailableReason: null, connectionId: null, authorizationGrantRef: null,
    });

    // Two distinct pageCustomerIds with identical name + shared phone MUST NOT auto-merge (I-06) and create 0 Leads (I-01)
    const run1 = await executePancakeDurableCustomerDirectoryJob({
      actor: admin, route, workerId: 'w-cust-1', executionMode: 'offline_fixture', grantScope: null,
      partitionStart: '2026-12-01', partitionEnd: '2026-12-18', pageSize: 2, maxPagesPerRun: 5,
      stats: { requests: 0, bytes: 0 }, acquisition: acq, reconciler: rec, projectCanonicalCustomer: projector,
      fetchPage: async ({ pageNumber }) => pageNumber === 1
        ? { total: 2, customers: [
            { id: 'pc-1', fb_id: 'psid-1', name: 'Nguyen Minh', phone_numbers: ['0901234567'] },
            { id: 'pc-2', fb_id: 'psid-2', name: 'Nguyen Minh', phone_numbers: ['0901234567'], updated_at: '2026-12-15T10:00:00Z' },
          ] }
        : { total: 2, customers: [] },
    });
    expect(run1.historyCompleteness).toBe('COMPLETED');
    expect(run1.leadsCreated).toBe(0);
    const customers = await crm.listCustomers(ws, { limit: 20 });
    expect(customers).toHaveLength(2);
    const leadsCount = await db.query<{ c: string }>('SELECT count(*)::text AS c FROM lead WHERE workspace_id = $1', [ws]);
    expect(Number(leadsCount.rows[0].c)).toBe(0);

    // Provider drift (changing total mid-crawl) MUST report PARTIAL_PROVIDER_DRIFT (never COMPLETED)
    const driftRun = await executePancakeDurableCustomerDirectoryJob({
      actor: admin, route, workerId: 'w-cust-drift', executionMode: 'offline_fixture', grantScope: null,
      partitionStart: '2026-12-01', partitionEnd: '2026-12-18', pageSize: 1, maxPagesPerRun: 5,
      idempotencySalt: 'drift-test', stats: { requests: 0, bytes: 0 }, acquisition: acq, reconciler: rec,
      fetchPage: async ({ pageNumber }) => pageNumber === 1
        ? { total: 3, customers: [{ id: 'pc-d1', name: 'A' }] }
        : { total: 5, customers: [] },
    });
    expect(driftRun.historyCompleteness).toBe('PARTIAL_PROVIDER_DRIFT');
  });

  it('W02-08/10/11/12: acquires native stats, ICT /statistics/users, posts, and sip_call_logs with null preservation, quarantine, PII masking & 0 message count inflation', async () => {
    const { ws, admin } = await seedWorkspace('ws-w02ext');
    const rec = new PgCrossRouteReconcilerStore(db);
    const pageId = 'pg-ext-1';
    const sinceSec = 1765756800; // 2025-12-15T00:00:00Z -> 15/12/2025 07:00:00 ICT
    const untilSec = 1765843199; // 2025-12-15T23:59:59Z -> 16/12/2025 06:59:59 ICT
    expect(formatPancakeIctDateRange(sinceSec, untilSec)).toBe('15/12/2025 07:00:00 - 16/12/2025 06:59:59');

    const fetcher = async <T>(url: string): Promise<T> => {
      const r = await fetch(url);
      return (await r.json()) as T;
    };
    const baseReq = {
      actor: admin, reconciler: rec, routeId: 'r-ext-1', pageId, baseOrigin: loopbackBase,
      pageAccessToken: 'tok-safe-test', sinceSec, untilSec, partitionDay: '2026-12-15',
      allowContactPii: false, meteredGetJson: fetcher,
    };

    const stats = await acquirePancakeExtendedStreamNative('statistics', baseReq);
    expect(stats.persistedCount).toBe(2);
    expect(stats.quarantinedCount).toBe(2); // 1 missing date + 1 missing tag id
    expect(stats.canonicalMessagesInflated).toBe(0);

    const staff = await acquirePancakeExtendedStreamNative('staff_performance', baseReq);
    expect(staff.persistedCount).toBe(1);
    const staffReq = seenRequests.find((r) => r.path.endsWith('/statistics/users'));
    expect(staffReq?.query.date_range).toBe('15/12/2025 07:00:00 - 16/12/2025 06:59:59');

    const posts = await acquirePancakeExtendedStreamNative('posts', baseReq);
    expect(posts.persistedCount).toBe(1);
    expect(posts.maskedPiiPathsCount).toBeGreaterThan(0);

    const calls = await acquirePancakeExtendedStreamNative('call_logs', { ...baseReq, sipPackageId: 'sip-pkg-99' });
    expect(calls.persistedCount).toBe(1);
    expect(calls.quarantinedCount).toBe(1);
    expect(calls.maskedPiiPathsCount).toBeGreaterThan(0);

    // Verify null preservation (messagesCount & avgResponseSeconds stay null, NEVER 0 or -1!)
    const statRec = await rec.getRecord(admin, `pancake|ads_reporting_observation|${pageId}|stats:page:2026-12-15`);
    expect(statRec?.resolvedFields.messagesCount).toBeNull();
    const staffRec = await rec.getRecord(admin, `pancake|ads_reporting_observation|${pageId}|staff-perf:2026-12-15:staff-1`);
    expect(staffRec?.resolvedFields.avgResponseSeconds).toBeNull();
    const callRec = await rec.getRecord(admin, `pancake|customer_profile|${pageId}|call:sip-pkg-99:call-7701`);
    expect(callRec?.resolvedFields.callerMasked).toBe('[REDACTED_PII]');
    expect(callRec?.resolvedFields.audioDownloadAuthorized).toBe(false);

    // Zero inflation of canonical `conversation_message` rows!
    const msgRows = await db.query<{ c: string }>(
      "SELECT count(*)::text AS c FROM adaptive_reconciled_record WHERE workspace_id = $1 AND object_type = 'conversation_message'",
      [ws],
    );
    expect(Number(msgRows.rows[0].c)).toBe(0);
  });

  it('W01-03 & W01-08: meters HTTP 429 retries against adaptive_acquisition_grant and separates REPAIR_PROPOSAL_COMPLETED from DATA_GAP_RESOLVED', async () => {
    const { admin, reviewer } = await seedWorkspace('ws-w0103');
    const gov = new PgAdaptiveGovernanceStore(db);
    const acq = new PgAdaptiveAcquisitionStore(db, () => new Date(), 8, gov);
    const rec = new PgCrossRouteReconcilerStore(db);
    const src = new PgSourceIntegrationStore(db);
    const conn = await src.createConnection(admin, { provider: 'pancake', route: 'pancake-synthetic', pageId: 'pg-retry-1' });
    const broker = new PgCredentialBroker(db, randomBytes(32));
    await broker.store(admin, {
      workspaceId: admin.workspaceId, connectionId: conn.id, connectorId: 'pancake-page-token-api', resourceId: 'pg-retry-1',
      bundle: { strategy: 'page-access-token', pageAccessToken: 'tok-retry-test', pageId: 'pg-retry-1', baseUrl: 'https://pages.fm' },
      allowedCapabilities: ['read', 'sync'], allowedExecutionModes: ['live'],
    });
    const grant = await gov.createGrant(admin, {
      provider: 'pancake', accountOrResource: 'pg-retry-1', grantKind: 'bounded_live_qualification',
      allowedOperations: ['backfill'], allowedDataCategories: ['conversation_metadata'],
      dateWindowStart: '2026-12-01', dateWindowEnd: '2026-12-18',
      maxRequests: 5, maxBytes: 1_000_000, startsAt: '2026-12-01T00:00:00Z', expiresAt: '2026-12-31T23:59:59Z',
    });
    const route = await acq.upsertRoute(admin, {
      routeId: 'r-retry-1', provider: 'pancake', accountOrResource: 'pg-retry-1',
      objectType: 'conversation_message', routeFamily: 'official_rest_sdk_mcp', acquisitionModes: ['backfill', 'reconciliation'],
      authorityPrecedence: 100, fieldCoverage: ['id'], allowedScope: ['messages.read'],
      credentialId: null, retentionPolicy: 'immutable', costEstimate: 'low_api_quota',
      rateLimitBehavior: 'backoff', replaySupport: 'cursor', contentPrivacyBoundary: 'full_authorized_content',
      lastSuccessAt: null, lastFailureReason: null, qualificationState: 'QUALIFIED_LIVE',
      freshnessTargetMinutes: 15, unavailableReason: null, connectionId: conn.id, authorizationGrantRef: grant.grantId,
    });

    retryAttemptCount = 0;
    const dispatcher = new AdaptiveConnectorDispatcherService(acq, gov, rec, src, {
      maxRateLimitRetries: 2,
      retryBaseDelayMs: 1,
    });
    const res = await dispatcher.dispatchConnectorJob(admin, {
      routeId: route.routeId, connectionId: conn.id, workerId: 'w-retry',
      baseUrl: loopbackBase, executionMode: 'offline_fixture', enforceGrantMetering: true,
    });
    expect(res.outboundRequestsCount).toBe(2); // Attempt 1 (429) + Attempt 2 (200) BOTH metered!
    const grantAfter = await gov.getGrant(admin, grant.grantId);
    expect(grantAfter?.requestsUsed).toBe(2);

    // W01-08: Gap proposal completion !== DATA_GAP_RESOLVED until missing record actually reconciles via real recovery job
    const controller = new AdaptiveAcquisitionController(
      { resolve: ({ headers }) => (headers['x-actor'] === 'reviewer' ? reviewer : admin) },
      acq, gov, rec, dispatcher,
    );
    const expectedKey = 'pancake|ads_reporting_observation|pg-retry-1|stats:page:2026-12-15';
    const prop = await controller.createProposal({ 'x-actor': 'admin' }, {
      routeId: route.routeId, provider: 'pancake', objectType: 'ads_reporting_observation',
      requestedScope: {
        accountOrResource: 'pg-retry-1',
        partitionStart: '2026-12-15',
        partitionEnd: '2026-12-15',
        missingCanonicalKeys: [expectedKey],
      },
      evidenceSummary: 'Missing daily stats for 2026-12-15',
    });
    await controller.approveProposal({ 'x-actor': 'reviewer' }, prop.proposalId);
    const dispatched = await controller.dispatchSyntheticProposal({ 'x-actor': 'admin' }, prop.proposalId);
    expect(dispatched.gapStatus).toBe('REPAIR_PROPOSAL_COMPLETED_AWAITING_MISSING_RECORDS');
    expect(dispatched.dataGapResolved).toBe(false);

    // Synthetic control-plane dispatch alone MUST fail closed (409)
    await expect(
      controller.verifyGapResolution({ 'x-actor': 'admin' }, prop.proposalId, { expectedCanonicalKeys: [expectedKey] }),
    ).rejects.toMatchObject({ status: 409 });

    // Real completed recovery job without the missing record still returns AWAITING_MISSING_RECORDS
    const recJob = await acq.enqueueJob(admin, {
      routeId: route.routeId, mode: 'reconciliation', requiredScopes: ['messages.read'], executionMode: 'offline_fixture',
      requestedBy: 'human_operator', partitionStart: '2026-12-15', partitionEnd: '2026-12-15', idempotencySalt: 'w01-08-rec',
    });
    const recLease = await acq.claimLease(admin, recJob.job.jobId, 'w-rec-stats');
    await acq.advanceCheckpoint(admin, {
      jobId: recLease.jobId, workerId: 'w-rec-stats', fencingToken: recLease.fencingToken,
      cursor: 'done', nextStatus: 'completed', executionReceipt: { recordsAcquired: 1, recordsPersisted: 1 },
    });

    const beforeFill = await controller.verifyGapResolution({ 'x-actor': 'admin' }, prop.proposalId, {
      expectedCanonicalKeys: [expectedKey],
      recoveryJobId: recLease.jobId,
    });
    expect(beforeFill.dataGapResolved).toBe(false);

    await ingestPancakeStatisticsStream({
      actor: admin, reconciler: rec, routeId: route.routeId, pageId: 'pg-retry-1', partitionDay: '2026-12-15',
      pageStatsRows: [{ date: '2026-12-15', new_conversations: 5 }],
    });
    const afterFill = await controller.verifyGapResolution({ 'x-actor': 'admin' }, prop.proposalId, {
      expectedCanonicalKeys: [expectedKey],
      recoveryJobId: recLease.jobId,
    });
    expect(afterFill.gapStatus).toBe('DATA_GAP_RESOLVED');
    expect(afterFill.dataGapResolved).toBe(true);
  });
});
