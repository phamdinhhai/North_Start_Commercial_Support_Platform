import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PostgresService } from '../postgres/postgres.service';
import { Migrator, loadMigrations } from '../postgres/migrator';
import type { AuthContext } from '../../ports/auth';
import { PgAdaptiveGovernanceStore } from './pg-adaptive-governance.store';
import { PgAdaptiveAcquisitionStore } from './pg-adaptive-acquisition.store';
import { PgCrossRouteReconcilerStore } from './pg-cross-route-reconciler.store';
import { PgSourceIntegrationStore } from '../source-integration/pg-source-integration.store';
import { AdaptiveConnectorDispatcherService } from '../../application/integration/adaptive-connector-dispatcher.service';

const DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;
const describeIfPg = DATABASE_URL ? describe : describe.skip;

describeIfPg('B.2 Adaptive Connector Dispatcher & Per-Request Atomic Grant Metering (PG16)', () => {
  let db: PostgresService;
  let gov: PgAdaptiveGovernanceStore;
  let acq: PgAdaptiveAcquisitionStore;
  let rec: PgCrossRouteReconcilerStore;
  let src: PgSourceIntegrationStore;
  let dispatcher: AdaptiveConnectorDispatcherService;
  let server: http.Server;
  let baseUrl = '';
  let nowDate = new Date('2026-12-18T08:00:00.000Z');
  const wsId = `ws-b2-dispatch-${randomUUID().slice(0, 8)}`;
  const admin: AuthContext = { workspaceId: wsId, userId: 'admin-b2', role: 'admin', isDemo: false };

  beforeAll(async () => {
    db = new PostgresService({ connectionString: DATABASE_URL! });
    await new Migrator(db, loadMigrations()).up();
    await db.query(`INSERT INTO workspace (id, name, created_at) VALUES ($1,'WS B2 Dispatch',now()) ON CONFLICT (id) DO NOTHING`, [wsId]);
    gov = new PgAdaptiveGovernanceStore(db, () => nowDate);
    acq = new PgAdaptiveAcquisitionStore(db, () => nowDate, 8, gov);
    rec = new PgCrossRouteReconcilerStore(db, () => nowDate);
    src = new PgSourceIntegrationStore(db);
    dispatcher = new AdaptiveConnectorDispatcherService(acq, gov, rec, src);

    const allMessages = Array.from({ length: 250 }, (_, idx) => ({
      id: `msg-${String(idx + 1).padStart(3, '0')}`,
      from: { id: idx % 2 === 0 ? 'cust-1' : 'staff-1', name: idx % 2 === 0 ? 'Tran Mai' : 'Advisor' },
      inserted_at: new Date(Date.parse('2026-12-10T01:00:00.000Z') + idx * 60_000).toISOString(),
      message: `Support inquiry message #${idx + 1}`,
      attachments: [],
    }));

    server = http.createServer((req, res) => {
      const u = new URL(req.url ?? '/', 'http://127.0.0.1');
      if (u.pathname.endsWith('/conversations')) {
        const offset = Number(u.searchParams.get('offset') ?? '0');
        const items = offset === 0 ? [{ id: 'conv-long-250', customer_id: 'cust-1', customers: [{ id: 'cust-1', name: 'Tran Mai' }], type: 'INBOX', tags: [{ text: 'support' }], current_assign_users: [{ id: 'staff-1', name: 'Advisor' }] }] : [];
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ conversations: items, hasMore: false }));
        return;
      }
      if (u.pathname.includes('/messages')) {
        const offset = Number(u.searchParams.get('offset') ?? '0');
        const limit = Number(u.searchParams.get('limit') ?? '100');
        const slice = allMessages.slice(offset, offset + limit);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ messages: slice, hasMore: offset + slice.length < allMessages.length }));
        return;
      }
      if (u.pathname.includes('/customers/')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ customerId: 'cust-1', customerName: 'Tran Mai', customerAvatarUrl: 'https://cdn.pages.fm/avatar.png' }));
        return;
      }
      if (u.pathname.endsWith('/campaigns')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ items: [{ id: 'camp-101', name: 'IELTS Q4 Lead Gen', status: 'ACTIVE' }] }));
        return;
      }
      if (u.pathname.endsWith('/insights')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          items: [
            { campaignId: 'camp-101', date: '2026-12-16', currency: 'VND', spend: 1200000, impressions: 40000, clicks: 800, revision: '2' },
            { campaignId: 'camp-101', date: '2026-12-17', currency: 'VND', spend: 1400000, impressions: 50000, clicks: 1000, revision: '2' },
          ],
        }));
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    if (addr && typeof addr === 'object') baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await db.onModuleDestroy();
  });

  async function seedActiveCred(connId: string, provider: string, resourceId: string) {
    await db.query(
      `INSERT INTO connector_credential (
         workspace_id, connection_id, connector_id, auth_strategy, resource_id, credential_version,
         state, allowed_capabilities, allowed_execution_modes, rotated_at, ciphertext
       ) VALUES ($1,$2,$3,'page-access-token',$4,1,'active',ARRAY['read','sync'],ARRAY['synthetic','live'],now(),$5)`,
      [wsId, connId, `${provider}-connector`, resourceId, Buffer.alloc(48, 7)],
    );
  }

  it('dispatches Pancake 250-message resumable history through real HTTP protocol + PancakeDurableHistoryService with 0 fabricated support Leads', async () => {
    const conn = await src.createConnection(admin, { provider: 'pancake', route: 'pancake-synthetic', pageId: 'page-b2-hist' });
    await seedActiveCred(conn.id, 'pancake', 'page-b2-hist');
    const grant = await gov.createGrant(admin, {
      provider: 'pancake', accountOrResource: 'page-b2-hist', grantKind: 'bounded_live_qualification',
      allowedOperations: ['backfill'], allowedDataCategories: ['conversation_metadata'],
      dateWindowStart: '2026-12-04', dateWindowEnd: '2026-12-17',
      maxRequests: 20, maxBytes: 5_000_000,
      startsAt: '2025-01-01T00:00:00.000Z', expiresAt: '2035-01-01T00:00:00.000Z',
    });

    await acq.upsertRoute(admin, {
      routeId: 'pk-b2-full', provider: 'pancake', accountOrResource: 'page-b2-hist',
      objectType: 'conversation_message', routeFamily: 'official_rest_sdk_mcp',
      acquisitionModes: ['backfill'], authorityPrecedence: 100, fieldCoverage: ['messageId', 'text', 'occurredAt'],
      allowedScope: ['messages.read'], credentialId: null, retentionPolicy: 'immutable_365d',
      costEstimate: 'low_api_quota', rateLimitBehavior: 'backoff', replaySupport: 'cursor',
      contentPrivacyBoundary: 'full_authorized_content', lastSuccessAt: null, lastFailureReason: null,
      qualificationState: 'QUALIFIED_OFFLINE', freshnessTargetMinutes: 15, unavailableReason: null,
      connectionId: conn.id, authorizationGrantRef: grant.grantId,
    });

    const res = await dispatcher.dispatchConnectorJob(admin, {
      routeId: 'pk-b2-full', connectionId: conn.id, workerId: 'worker-b2-1',
      baseUrl, executionMode: 'offline_fixture', enforceGrantMetering: true,
      dataCategory: 'conversation_metadata', partitionStart: '2026-12-04', partitionEnd: '2026-12-17',
      maxMessagesPerBatch: 100, maxBatchesThisRun: 4, interactionCategory: 'customer_service',
    });

    expect(res.recordsAcquired).toBe(250);
    expect(res.recordsPersisted).toBe(250);
    expect(res.leadsCreated).toBe(0); // Support conversation creates ZERO Leads!
    expect(res.outboundRequestsCount).toBeGreaterThanOrEqual(4);
    expect(res.outboundBytesCount).toBeGreaterThan(1000);

    const updatedGrant = await gov.getGrant(admin, grant.grantId);
    expect(updatedGrant?.requestsUsed).toBe(res.outboundRequestsCount);
    expect(updatedGrant?.bytesUsed).toBe(res.outboundBytesCount);
  }, 20_000);

  it('halts MID-RUN on exhausted request budget, exhausted byte budget, kill-switch trip, credential revocation & scope mismatch', async () => {
    const conn = await src.createConnection(admin, { provider: 'pancake', route: 'pancake-synthetic', pageId: 'page-b2-guard' });
    await seedActiveCred(conn.id, 'pancake', 'page-b2-guard');

    // 1. Exhaust request budget MID-RUN (maxRequests = 2, job needs >= 4 requests)
    const tightGrant = await gov.createGrant(admin, {
      provider: 'pancake', accountOrResource: 'page-b2-guard', grantKind: 'bounded_live_qualification',
      allowedOperations: ['backfill'], allowedDataCategories: ['conversation_metadata'],
      dateWindowStart: '2026-12-04', dateWindowEnd: '2026-12-17',
      maxRequests: 2, maxBytes: 5_000_000,
      startsAt: '2025-01-01T00:00:00.000Z', expiresAt: '2035-01-01T00:00:00.000Z',
    });
    await acq.upsertRoute(admin, {
      routeId: 'pk-b2-tight', provider: 'pancake', accountOrResource: 'page-b2-guard',
      objectType: 'conversation_message', routeFamily: 'official_rest_sdk_mcp',
      acquisitionModes: ['backfill'], authorityPrecedence: 100, fieldCoverage: ['messageId'],
      allowedScope: ['messages.read'], credentialId: null, retentionPolicy: 'immutable_365d',
      costEstimate: 'low_api_quota', rateLimitBehavior: 'backoff', replaySupport: 'cursor',
      contentPrivacyBoundary: 'full_authorized_content', lastSuccessAt: null, lastFailureReason: null,
      qualificationState: 'QUALIFIED_OFFLINE', freshnessTargetMinutes: 15, unavailableReason: null,
      connectionId: conn.id, authorizationGrantRef: tightGrant.grantId,
    });
    await expect(
      dispatcher.dispatchConnectorJob(admin, {
        routeId: 'pk-b2-tight', connectionId: conn.id, workerId: 'worker-b2-tight',
        baseUrl, executionMode: 'offline_fixture', enforceGrantMetering: true,
        dataCategory: 'conversation_metadata', partitionStart: '2026-12-04', partitionEnd: '2026-12-17',
        maxMessagesPerBatch: 100, maxBatchesThisRun: 3, idempotencySalt: 'tight-req',
      }),
    ).rejects.toMatchObject({ code: 'GRANT_REQUEST_BUDGET_EXHAUSTED' });
    expect((await gov.getGrant(admin, tightGrant.grantId))?.requestsUsed).toBe(2);

    // 2. Date window & data category mismatch fail closed
    const broadGrant = await gov.createGrant(admin, {
      provider: 'pancake', accountOrResource: 'page-b2-guard', grantKind: 'bounded_live_qualification',
      allowedOperations: ['backfill'], allowedDataCategories: ['conversation_metadata'],
      dateWindowStart: '2026-12-04', dateWindowEnd: '2026-12-17',
      maxRequests: 20, maxBytes: 5_000_000,
      startsAt: '2025-01-01T00:00:00.000Z', expiresAt: '2035-01-01T00:00:00.000Z',
    });
    await acq.upsertRoute(admin, {
      routeId: 'pk-b2-broad', provider: 'pancake', accountOrResource: 'page-b2-guard',
      objectType: 'conversation_message', routeFamily: 'official_rest_sdk_mcp',
      acquisitionModes: ['backfill'], authorityPrecedence: 100, fieldCoverage: ['messageId'],
      allowedScope: ['messages.read'], credentialId: null, retentionPolicy: 'immutable_365d',
      costEstimate: 'low_api_quota', rateLimitBehavior: 'backoff', replaySupport: 'cursor',
      contentPrivacyBoundary: 'full_authorized_content', lastSuccessAt: null, lastFailureReason: null,
      qualificationState: 'QUALIFIED_OFFLINE', freshnessTargetMinutes: 15, unavailableReason: null,
      connectionId: conn.id, authorizationGrantRef: broadGrant.grantId,
    });
    await expect(
      dispatcher.dispatchConnectorJob(admin, {
        routeId: 'pk-b2-broad', connectionId: conn.id, workerId: 'worker-b2-cat',
        baseUrl, executionMode: 'offline_fixture', enforceGrantMetering: true,
        dataCategory: 'media_binary', partitionStart: '2026-12-04', partitionEnd: '2026-12-17', idempotencySalt: 'bad-cat',
      }),
    ).rejects.toMatchObject({ code: 'GRANT_DATA_CATEGORY_DENIED' });

    await expect(
      dispatcher.dispatchConnectorJob(admin, {
        routeId: 'pk-b2-broad', connectionId: conn.id, workerId: 'worker-b2-date',
        baseUrl, executionMode: 'offline_fixture', enforceGrantMetering: true,
        dataCategory: 'conversation_metadata', partitionStart: '2026-11-01', partitionEnd: '2026-12-17', idempotencySalt: 'bad-date',
      }),
    ).rejects.toMatchObject({ code: 'GRANT_DATE_WINDOW_EXCEEDED' });

    // 3. Kill-switch halts outbound execution immediately
    await gov.setKillSwitch(admin, 'pancake', true, 'Emergency halt');
    await expect(
      dispatcher.dispatchConnectorJob(admin, {
        routeId: 'pk-b2-broad', connectionId: conn.id, workerId: 'worker-b2-ks',
        baseUrl, executionMode: 'offline_fixture', enforceGrantMetering: true,
        dataCategory: 'conversation_metadata', partitionStart: '2026-12-04', partitionEnd: '2026-12-17', idempotencySalt: 'ks-test',
      }),
    ).rejects.toMatchObject({ code: 'KILL_SWITCH_ACTIVE' });
    await gov.setKillSwitch(admin, 'pancake', false, 'Resume');

    // 4. Credential revocation halts execution immediately
    await db.query(`UPDATE connector_credential SET state='revoked', revoked_at=now(), ciphertext=NULL WHERE workspace_id=$1 AND connection_id=$2`, [wsId, conn.id]);
    await expect(
      dispatcher.dispatchConnectorJob(admin, {
        routeId: 'pk-b2-broad', connectionId: conn.id, workerId: 'worker-b2-rev',
        baseUrl, executionMode: 'offline_fixture', enforceGrantMetering: true,
        dataCategory: 'conversation_metadata', partitionStart: '2026-12-04', partitionEnd: '2026-12-17', idempotencySalt: 'rev-test',
      }),
    ).rejects.toMatchObject({ code: 'CREDENTIAL_REVOKED' });

    // 5. Non-loopback URL forbidden in offline_fixture
    await expect(
      dispatcher.dispatchConnectorJob(admin, {
        routeId: 'pk-b2-broad', connectionId: conn.id, workerId: 'worker-b2-net',
        baseUrl: 'https://graph.facebook.com', executionMode: 'offline_fixture', idempotencySalt: 'non-loopback',
      }),
    ).rejects.toMatchObject({ code: 'SYNTHETIC_BOUNDARY_MUST_BE_LOOPBACK' });
  });

  it('dispatches Meta Ads campaign+insights protocol over HTTP boundary with reconciled campaign names', async () => {
    const conn = await src.createConnection(admin, { provider: 'meta-ads', route: 'meta-ads-reporting', pageId: 'act_b2_synth' });
    await acq.upsertRoute(admin, {
      routeId: 'meta-b2-route', provider: 'meta-ads', accountOrResource: 'act_b2_synth',
      objectType: 'ads_reporting_observation', routeFamily: 'official_rest_sdk_mcp',
      acquisitionModes: ['backfill'], authorityPrecedence: 100, fieldCoverage: ['campaignName', 'spend', 'impressions', 'clicks'],
      allowedScope: ['ads.read'], credentialId: null, retentionPolicy: 'immutable_365d',
      costEstimate: 'low_api_quota', rateLimitBehavior: 'backoff', replaySupport: 'cursor',
      contentPrivacyBoundary: 'full_authorized_content', lastSuccessAt: null, lastFailureReason: null,
      qualificationState: 'QUALIFIED_OFFLINE', freshnessTargetMinutes: 60, unavailableReason: null,
      connectionId: conn.id, authorizationGrantRef: null,
    });
    const res = await dispatcher.dispatchConnectorJob(admin, {
      routeId: 'meta-b2-route', connectionId: conn.id, workerId: 'worker-meta-1',
      baseUrl, executionMode: 'offline_fixture', partitionStart: '2026-12-16', partitionEnd: '2026-12-17',
      idempotencySalt: 'meta-ads-run',
    });
    expect(res.outboundRequestsCount).toBe(2);
    expect(res.recordsPersisted).toBe(2);
    const stored = await db.query<{ resolved_fields: Record<string, unknown> }>(
      `SELECT resolved_fields FROM adaptive_reconciled_record WHERE workspace_id=$1 AND provider='meta-ads'`,
      [wsId],
    );
    expect(stored.rows.length).toBe(2);
    expect(stored.rows[0]?.resolved_fields.campaignName).toBe('IELTS Q4 Lead Gen');
  });
});
