import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomBytes, randomUUID } from 'node:crypto';
import { PostgresService } from '../postgres/postgres.service';
import { Migrator, loadMigrations } from '../postgres/migrator';
import { PgSourceIntegrationStore } from '../source-integration/pg-source-integration.store';
import { PgAdaptiveAcquisitionStore } from '../acquisition/pg-adaptive-acquisition.store';
import { PgAdaptiveGovernanceStore } from '../acquisition/pg-adaptive-governance.store';
import { PgMediaAssetStore } from '../media/pg-media-asset.store';
import { createPgPancakeCanonicalCustomerProjector } from '../crm/pg-pancake-canonical-customer-projector';
import { PgPancakeWebhookAdmissionStore } from './pg-pancake-webhook-admission.store';
import { createPgAdaptiveQueuedJobDrainer, createPgMediaReferenceRegistrar } from './adaptive-worker-drainer';
import {
  admitNativePancakeChatWebhook,
  PANCAKE_CHAT_OFFICIAL_SOURCE_IP,
} from '../../api/pancake-webhook.controller';
import { PancakeWebhookAdminController } from '../../api/pancake-webhook-admin.controller';
import { CompositeConnectorSyncDispatcher, PancakeTokenSyncHandler } from '../../application/integration/connector-sync-dispatcher';
import { PgConnectorCheckpointStore } from '../sync/pg-connector-checkpoint.store';
import { backfillUnprojectedPancakeCustomersFromReceipts } from '../crm/pg-pancake-customer-backfill';
import {
  AesGcmCredentialBroker,
  PancakeTokenConnectorService,
  type PancakeHttpFetcher,
} from '../../application/integration/pancake-token-connector.service';
import { SourceIntegrationService } from '../../application/source-integration/source-integration.service';
import type { AuthContext } from '../../ports/auth';
import type { ConnectorSyncDispatcherPort } from '../../ports/integration-sync';

const suite = process.env.TEST_DATABASE_URL ? describe : describe.skip;

suite('CP-UAT-01/02/04 Multi-Route Pancake Coexistence, Durable Webhook, CRM & Media Projection (PG16)', () => {
  let db: PostgresService;
  let dbRestart: PostgresService;
  const workspaceId = `cp-uat-multi-${randomUUID()}`;
  const admin: AuthContext = { workspaceId, userId: 'sync-worker:uat-admin', role: 'admin', isDemo: false };
  const custodyKey = Buffer.alloc(32, 0x42);

  beforeAll(async () => {
    db = new PostgresService({ connectionString: process.env.TEST_DATABASE_URL, max: 6 });
    dbRestart = new PostgresService({ connectionString: process.env.TEST_DATABASE_URL, max: 4 });
    await new Migrator(db, loadMigrations()).up();
    await db.query('INSERT INTO workspace(id,name) VALUES($1,$1)', [workspaceId]);
  });

  afterAll(async () => {
    await Promise.allSettled([db?.onModuleDestroy(), dbRestart?.onModuleDestroy()]);
  });

  it('coexists REST backfill + durable PG webhook + adaptive drainer on one page without duplicate customers or data loss on route revoke', async () => {
    const sourceStore = new PgSourceIntegrationStore(db);
    const sourceService = new SourceIntegrationService(sourceStore, async () => null, true);
    const broker = new AesGcmCredentialBroker(custodyKey);
    const mediaStore = new PgMediaAssetStore(db);
    const gov = new PgAdaptiveGovernanceStore(db);
    const acq = new PgAdaptiveAcquisitionStore(db, () => new Date(), 8, gov);

    const fbPageId = 'fb_page_1001';
    const ttPageId = 'ttm_page_2002';

    const fetcher: PancakeHttpFetcher = async (rawUrl) => {
      const u = new URL(rawUrl);
      if (u.pathname.endsWith('/conversations')) {
        const pid = u.pathname.includes(fbPageId) ? fbPageId : ttPageId;
        const convId = pid === fbPageId ? 'conv-fb-1' : 'conv-tt-1';
        return {
          status: 200,
          ok: true,
          json: async () => ({
            conversations: [{
              id: convId,
              type: 'INBOX',
              page_id: pid,
              updated_at: '2026-12-18T10:00:00.000Z',
              customers: [{ id: `pc-${pid}-shared`, psid: `psid-${pid}-1`, name: 'Nguyễn Minh Anh' }],
              from: { id: `psid-${pid}-1`, name: 'Nguyễn Minh Anh' },
              snippet: 'Cho mình hỏi học phí khóa IELTS',
              ad_ids: ['ad_999'],
            }],
          }),
        };
      }
      if (u.pathname.includes('/messages')) {
        const pid = u.pathname.includes(fbPageId) ? fbPageId : ttPageId;
        const convId = pid === fbPageId ? 'conv-fb-1' : 'conv-tt-1';
        return {
          status: 200,
          ok: true,
          json: async () => ({
            page_id: pid,
            conversation_id: convId,
            message_count: 2,
            customers: [{ id: `pc-${pid}-shared`, psid: `psid-${pid}-1`, name: 'Nguyễn Minh Anh', avatar: 'https://cdn.pages.fm/avatar-1.jpg?token=secret123' }],
            page_customer: {
              id: `pc-${pid}-shared`,
              psid: `psid-${pid}-1`,
              name: 'Nguyễn Minh Anh',
              avatar: 'https://cdn.pages.fm/avatar-1.jpg?token=secret123',
              gender: 'female',
            },
            ad_clicks: { 'ad_999': { ad_id: 'ad_999', post_id: 'post_77' } },
            recent_orders: [{ id: 'ord-1', total_price: 2500000 }],
            messages: [
              {
                id: `msg-${pid}-1`,
                inserted_at: '2026-12-18T09:55:00.000Z',
                from: { id: `psid-${pid}-1`, name: 'Nguyễn Minh Anh' },
                message: 'Cho mình hỏi học phí khóa IELTS',
                attachments: [
                  { type: 'video', video_data: { url: 'https://cdn.pages.fm/clip.mp4?sig=abc' }, mime_type: 'video/mp4' },
                  { type: 'template', title: 'Bảng học phí 2026' },
                ],
              },
              {
                id: `msg-${pid}-2`,
                inserted_at: '2026-12-18T09:56:00.000Z',
                from: { id: pid, name: 'Tư vấn viên' },
                admin_id: 'staff-1',
                message: 'Chào bạn, học phí hiện tại là 4.5 triệu ạ',
              },
            ],
          }),
        };
      }
      return { status: 200, ok: true, json: async () => ({ conversations: [] }) };
    };

    const connector = new PancakeTokenConnectorService(
      sourceService,
      broker,
      fetcher,
      () => ({ deploymentMode: 'staging', providerExecutionMode: 'synthetic', liveProvidersAuthorized: false }),
      () => new Date('2026-12-18T12:00:00.000Z'),
      {},
      createPgPancakeCanonicalCustomerProjector(db),
      createPgMediaReferenceRegistrar(db, mediaStore),
    );

    // 1. Connect two multi-channel pages with persisted page metadata
    const fbConn = await connector.validateAndConnect(admin, {
      pageId: fbPageId,
      pageAccessToken: 'tok_fb_synthetic_123456',
      baseUrl: 'http://127.0.0.1:49999',
      pageName: 'Anh Ngữ Bắc Đẩu',
      pagePlatform: 'facebook',
      pageAvatarUrl: 'https://cdn.pages.fm/page-fb.png',
    });
    const ttConn = await connector.validateAndConnect(admin, {
      pageId: ttPageId,
      pageAccessToken: 'tok_tt_synthetic_123456',
      baseUrl: 'http://127.0.0.1:49999',
      pageName: 'TikTok Shop Bắc Đẩu',
      pagePlatform: 'tiktok_business_messaging',
      pageAvatarUrl: 'https://cdn.pages.fm/page-tt.png',
    });

    // 2. Sync both pages (default sync without explicit selectedDatasets still projects CRM + media refs!)
    const fbSync1 = await connector.syncConversations(admin, fbConn.connectionId, { limit: 10 });
    const fbSync2 = await connector.syncConversations(admin, fbConn.connectionId, { limit: 10 });
    const ttSync = await connector.syncConversations(admin, ttConn.connectionId, { limit: 10 });

    expect(fbSync1.acquiredReceipts).toBe(2);
    expect(fbSync2.duplicateReceipts).toBe(2);
    expect(ttSync.acquiredReceipts).toBe(2);

    // Verify I-01 (zero auto-Lead) & I-06 (same name across 2 pages -> 2 distinct crm_customer rows, never auto-merged)
    const custRows = (await db.query<{ id: string; display_name: string }>(`SELECT id, display_name FROM crm_customer WHERE workspace_id=$1`, [workspaceId])).rows;
    const leadRows = (await db.query<{ id: string }>(`SELECT id FROM lead WHERE workspace_id=$1`, [workspaceId])).rows;
    expect(custRows).toHaveLength(2);
    expect(leadRows).toHaveLength(0);

    // Verify metadata-only media references stored cleanly, deduplicated across re-sync, query tokens redacted, zero binary fetched
    const mediaRows = (await db.query<{ domain: string; storage_mode: string; redacted_source_url: string; cached_content_b64: string | null }>(
      `SELECT domain, storage_mode, redacted_source_url, cached_content_b64 FROM media_asset_record WHERE workspace_id=$1 ORDER BY domain, source_object_ref`,
      [workspaceId],
    )).rows;
    expect(mediaRows.length).toBe(4); // 2 avatars + 2 video attachments, zero duplicates from fbSync2!
    for (const m of mediaRows) {
      expect(m.storage_mode).toBe('reference_only');
      expect(m.cached_content_b64).toBeNull();
      expect(m.redacted_source_url).not.toContain('token=');
      expect(m.redacted_source_url).not.toContain('sig=');
      if (m.domain === 'conversation_attachment') {
        expect(m.redacted_source_url).toContain('?[REDACTED]');
      } else {
        expect(m.redacted_source_url).toContain('https://pages.fm/api/v1/pages/');
      }
    }

    // Verify Inbox read model exposes native page metadata & distinct channels (never 'Pancake · INBOX')
    const convPage = await sourceService.conversations(admin, { limit: 10 });
    expect(convPage.items).toHaveLength(2);
    const fbConv = convPage.items.find((c) => c.pageId === fbPageId)!;
    const ttConv = convPage.items.find((c) => c.pageId === ttPageId)!;
    expect(fbConv.pageName).toBe('Anh Ngữ Bắc Đẩu');
    expect(fbConv.pagePlatform).toBe('facebook');
    expect(ttConv.pageName).toBe('TikTok Shop Bắc Đẩu');
    expect(ttConv.pagePlatform).toBe('tiktok_business_messaging');

    // 3. Coexisting durable PG webhook route on fbConn surviving restart + negative security checks
    const webhookStore = new PgPancakeWebhookAdmissionStore(db);
    const webhookSecret = randomBytes(32).toString('hex');
    await webhookStore.upsertDurableBinding({
      workspaceId,
      connectionId: fbConn.connectionId,
      pageId: fbPageId,
      callbackPathSecret: webhookSecret,
      allowedSourceIps: [PANCAKE_CHAT_OFFICIAL_SOURCE_IP],
      createdBy: admin.userId,
    });

    // Fresh store instance on separate PG pool proves restart survival
    const restartedWebhookStore = new PgPancakeWebhookAdmissionStore(dbRestart);
    await expect(
      admitNativePancakeChatWebhook({
        store: restartedWebhookStore,
        connectionId: fbConn.connectionId,
        callbackSecret: 'x'.repeat(64),
        sourceIp: PANCAKE_CHAT_OFFICIAL_SOURCE_IP,
        payload: { type: 'messaging', page_id: fbPageId, request_id: 'bad-sec' },
      }),
    ).rejects.toMatchObject({ code: 'INVALID_WEBHOOK_SECRET', status: 401 });

    await expect(
      admitNativePancakeChatWebhook({
        store: restartedWebhookStore,
        connectionId: fbConn.connectionId,
        callbackSecret: webhookSecret,
        sourceIp: PANCAKE_CHAT_OFFICIAL_SOURCE_IP,
        payload: { type: 'messaging', page_id: ttPageId, request_id: 'wrong-page' },
      }),
    ).rejects.toMatchObject({ code: 'WEBHOOK_PAGE_BINDING_MISMATCH', status: 403 });

    const admitted = await admitNativePancakeChatWebhook({
      store: restartedWebhookStore,
      connectionId: fbConn.connectionId,
      callbackSecret: webhookSecret,
      sourceIp: PANCAKE_CHAT_OFFICIAL_SOURCE_IP,
      payload: { type: 'conversation', page_id: fbPageId, id: 'conv-fb-1', version: 3, request_id: 'req-coexist-1' },
    });
    expect(admitted.accepted).toBe(true);
    expect(admitted.disposition).toBe('admitted');
    expect(admitted.queuedJobId).toBeTruthy();

    // 4. Adaptive worker drainer claims and completes the webhook-enqueued job via dispatcher
    let dispatchedCount = 0;
    const fakeDispatcher: ConnectorSyncDispatcherPort = {
      dispatch: async () => {
        dispatchedCount += 1;
        return {
          connectorId: 'pancake-page-token-api',
          state: 'COMPLETED',
          recordsAcquired: 1,
          nextAction: 'No further action required',
          errorCode: null,
        };
      },
    };
    const drainer = createPgAdaptiveQueuedJobDrainer(db, acq, fakeDispatcher, sourceService, workspaceId);
    const drained = await drainer.drainQueuedJobs('worker-test-1', 5);
    expect(drained).toBe(1);
    expect(dispatchedCount).toBe(1);

    const jobRow = (await db.query<{ status: string }>(
      `SELECT status FROM adaptive_acquisition_job WHERE workspace_id=$1 AND job_id=$2`,
      [workspaceId, admitted.queuedJobId],
    )).rows[0]!;
    expect(jobRow.status).toBe('completed');

    // 5. Revoking webhook route preserves REST connection, canonical receipts & customers
    await restartedWebhookStore.updateBindingStatus(workspaceId, fbConn.connectionId, 'revoked');
    const remainingReceipts = (await db.query<{ c: string }>(`SELECT COUNT(*)::text AS c FROM source_receipt WHERE workspace_id=$1`, [workspaceId])).rows[0]!;
    const remainingCustomers = (await db.query<{ c: string }>(`SELECT COUNT(*)::text AS c FROM crm_customer WHERE workspace_id=$1`, [workspaceId])).rows[0]!;
    expect(Number(remainingReceipts.c)).toBe(4);
    expect(Number(remainingCustomers.c)).toBe(2);
    expect((await sourceService.connection(admin, fbConn.connectionId)).status).toBe('active');
  });

  it('verifies actual register/rotate/pause/resume/revoke webhook lifecycle and real CompositeConnectorSyncDispatcher + PancakeTokenConnectorService + PG16 checkpoint advancement (§7)', async () => {
    const sourceStore = new PgSourceIntegrationStore(db);
    const sourceService = new SourceIntegrationService(sourceStore, async () => null, true);
    const broker = new AesGcmCredentialBroker(custodyKey);
    const mediaStore = new PgMediaAssetStore(db);
    const checkpoints = new PgConnectorCheckpointStore(db);
    const gov = new PgAdaptiveGovernanceStore(db);
    const acq = new PgAdaptiveAcquisitionStore(db, () => new Date(), 8, gov);
    const webhookStore = new PgPancakeWebhookAdmissionStore(db);
    const webhookCtrl = new PancakeWebhookAdminController({ resolve: () => admin } as any, webhookStore, sourceService);

    const realPageId = 'ttm_real_dispatch_9001';
    let providerCalls = 0;
    const realFetcher: PancakeHttpFetcher = async (rawUrl) => {
      const u = new URL(rawUrl);
      if (u.pathname.endsWith('/conversations')) {
        providerCalls += 1;
        return {
          status: 200, ok: true,
          json: async () => ({
            success: true,
            conversations: [{
              id: 'conv-real-wh-1', type: 'INBOX', page_id: realPageId, updated_at: '2026-12-20T00:00:00.000Z',
              customers: [{ id: 'pc-real-1', psid: 'psid-real-1', name: 'Tran Real Dispatcher' }],
              from: { id: 'psid-real-1', name: 'Tran Real Dispatcher' },
            }],
          }),
        };
      }
      if (u.pathname.includes('/messages')) {
        return {
          status: 200, ok: true,
          json: async () => ({
            success: true, page_id: realPageId, conversation_id: 'conv-real-wh-1',
            page_customer: { id: 'pc-real-1', psid: 'psid-real-1', name: 'Tran Real Dispatcher' },
            messages: [
              { id: 'msg-real-1', inserted_at: '2026-12-20T00:00:00.000Z', from: { id: 'psid-real-1', name: 'Tran Real Dispatcher' }, message: 'Tin nhan qua real dispatcher' },
            ],
          }),
        };
      }
      return { status: 200, ok: true, json: async () => ({ success: true, conversations: [] }) };
    };

    const connector = new PancakeTokenConnectorService(
      sourceService, broker, realFetcher,
      () => ({ deploymentMode: 'staging', providerExecutionMode: 'synthetic', liveProvidersAuthorized: false }),
      () => new Date('2026-12-20T00:05:00.000Z'), {},
      createPgPancakeCanonicalCustomerProjector(db),
      createPgMediaReferenceRegistrar(db, mediaStore),
      checkpoints,
    );
    const conn = await connector.validateAndConnect(admin, {
      pageId: realPageId, pageAccessToken: 'tok_real_dispatch_0123456789',
      baseUrl: 'http://127.0.0.1:49999', pageName: 'Real Dispatch Page', pagePlatform: 'tiktok_business_messaging',
    });

    // 1. Register -> Rotate -> Pause -> Resume -> Revoke via actual PancakeWebhookAdminController
    const reg = await webhookCtrl.registerBinding({}, conn.connectionId, { pageId: realPageId });
    expect(reg.binding.status).toBe('active');
    const rot = await webhookCtrl.rotateBinding({}, conn.connectionId, { pageId: realPageId });
    expect(rot.callbackPathSecret).not.toBe(reg.callbackPathSecret);
    // Old secret rejected after rotation
    await expect(admitNativePancakeChatWebhook({
      store: webhookStore, connectionId: conn.connectionId, callbackSecret: reg.callbackPathSecret,
      sourceIp: PANCAKE_CHAT_OFFICIAL_SOURCE_IP,
      payload: { type: 'conversation', page_id: realPageId, id: 'conv-real-wh-1', version: 1, request_id: 'req-old-sec' },
    })).rejects.toMatchObject({ code: 'INVALID_WEBHOOK_SECRET', status: 401 });

    // Pause -> Resume
    const paused = await webhookCtrl.pauseBinding({}, conn.connectionId);
    expect(paused.binding.status).toBe('paused');
    const resumed = await webhookCtrl.resumeBinding({}, conn.connectionId);
    expect(resumed.binding.status).toBe('active');

    // Admit webhook with rotated active secret
    const admitted = await admitNativePancakeChatWebhook({
      store: webhookStore, connectionId: conn.connectionId, callbackSecret: rot.callbackPathSecret,
      sourceIp: PANCAKE_CHAT_OFFICIAL_SOURCE_IP,
      payload: { type: 'conversation', page_id: realPageId, id: 'conv-real-wh-1', version: 2, request_id: 'req-real-disp-1' },
    });
    expect(admitted.accepted).toBe(true);
    expect(admitted.queuedJobId).toBeTruthy();

    // 2. Drain using REAL CompositeConnectorSyncDispatcher + REAL PancakeTokenSyncHandler + REAL PancakeTokenConnectorService!
    const realDispatcher = new CompositeConnectorSyncDispatcher([new PancakeTokenSyncHandler(connector, broker)]);
    const drainer = createPgAdaptiveQueuedJobDrainer(db, acq, realDispatcher, sourceService, workspaceId);
    const drained = await drainer.drainQueuedJobs('real-worker-1', 5);
    expect(drained).toBe(1);
    expect(providerCalls).toBeGreaterThanOrEqual(1);

    // Verify durable job completed, durable checkpoint advanced, canonical message & customer persisted!
    const jobRow = (await db.query<{ status: string }>(`SELECT status FROM adaptive_acquisition_job WHERE workspace_id=$1 AND job_id=$2`, [workspaceId, admitted.queuedJobId])).rows[0]!;
    expect(jobRow.status).toBe('completed');
    const cp = await checkpoints.getCheckpoint({
      workspaceId, connectionId: conn.connectionId, connectorId: 'pancake-page-token-api', resourceScope: realPageId,
    });
    expect(cp).not.toBeNull();
    expect(cp!.recordsPersistedTotal).toBe(1);

    // 3. Revoke -> both pause and resume must fail closed with 409 WEBHOOK_REVOKED_REQUIRES_REGISTER (no revoked->paused->active bypass)
    const revoked = await webhookCtrl.revokeBinding({}, conn.connectionId);
    expect(revoked.binding.status).toBe('revoked');
    await expect(webhookCtrl.pauseBinding({}, conn.connectionId)).rejects.toMatchObject({ status: 409 });
    await expect(webhookCtrl.resumeBinding({}, conn.connectionId)).rejects.toMatchObject({ status: 409 });
    expect(await webhookStore.updateBindingStatus(workspaceId, conn.connectionId, 'paused')).toBeNull();

    // 4. Local idempotent backfill creates 0 duplicates when customers already projected
    const bf = await backfillUnprojectedPancakeCustomersFromReceipts(db, admin);
    expect(bf.projectedCreated).toBe(0);
    expect(bf.leadsCreated).toBe(0);
  });
});
