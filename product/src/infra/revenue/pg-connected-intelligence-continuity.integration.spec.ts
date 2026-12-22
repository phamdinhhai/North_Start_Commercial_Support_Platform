import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import { buildConnectedDataQualitySummary } from '../../ports/connected-data-quality';
import { parseNativeAdsExportCsv } from '../../application/integration/native-export-reconciler';
import { ConversationQualificationProposalService } from '../../application/assist/conversation-qualification-proposal.service';
import { PgMarketingAttributionContinuityReader } from './pg-marketing-attribution-continuity.reader';
import { PgConnectedDataQualityReader } from '../integration/pg-connected-data-quality.reader';
import { PgIntegrationSyncJobStore } from '../sync/pg-integration-sync-job.store';
import { PgSourceIntegrationStore } from '../source-integration/pg-source-integration.store';
import { PgMembershipStore } from '../membership/pg-membership.store';
import { Migrator, loadMigrations } from '../postgres/migrator';
import { PostgresService } from '../postgres/postgres.service';

const suite = process.env.TEST_DATABASE_URL ? describe : describe.skip;

suite('PG16 Connected Intelligence Continuity — Data Quality, Cursor Resume, AI Qualification & Attribution (Migration 105)', () => {
  const ws = `ws-ci-cont-${randomUUID().slice(0, 8)}`;
  let db: PostgresService;
  let adminCtx: AuthContext;
  let salesCtx: AuthContext;
  let otherSalesCtx: AuthContext;

  beforeAll(async () => {
    db = new PostgresService({ connectionString: process.env.TEST_DATABASE_URL, max: 6 });
    await new Migrator(db, loadMigrations()).up();
    await db.query(`INSERT INTO workspace (id, name) VALUES ($1, 'Connected Intel Test') ON CONFLICT DO NOTHING`, [ws]);
    const members = new PgMembershipStore(db);
    const admin = await members.grant({ workspaceId: ws, issuer: 'https://idp.ci.test', subject: `${ws}:admin`, baseRole: 'admin' });
    const sales = await members.grant({ workspaceId: ws, issuer: 'https://idp.ci.test', subject: `${ws}:sales1`, baseRole: 'sales' });
    const other = await members.grant({ workspaceId: ws, issuer: 'https://idp.ci.test', subject: `${ws}:sales2`, baseRole: 'sales' });
    adminCtx = { workspaceId: ws, userId: admin.userId, role: 'admin', isDemo: false };
    salesCtx = { workspaceId: ws, userId: sales.userId, role: 'sales', isDemo: false };
    otherSalesCtx = { workspaceId: ws, userId: other.userId, role: 'sales', isDemo: false };
  }, 60_000);

  afterAll(async () => {
    await db?.onModuleDestroy();
  });

  it('persists continuationCursor, truncationReason and dateCoverage on PARTIAL sync jobs and classifies connected data quality honestly', async () => {
    const source = new PgSourceIntegrationStore(db);
    const conn = await source.createConnection(adminCtx, {
      provider: 'pancake',
      route: 'pancake-page-api',
      pageId: `ttm_cur_${randomUUID().slice(0, 8)}`,
    });
    const jobStore = new PgIntegrationSyncJobStore(db);
    const created = await jobStore.createOrReplayJob({
      workspaceId: ws,
      connectionId: conn.id,
      provider: 'pancake',
      connectorId: 'pancake-page-token-api',
      mode: 'manual',
      executionMode: 'synthetic',
      idempotencyKey: `cur-${randomUUID().slice(0, 8)}`,
      requestFingerprint: 'fp-cur-1',
      requestedBy: adminCtx.userId,
    });
    const lease = await jobStore.claimLease(ws, created.job.syncJobId, 'worker-cur', 30_000);
    expect(lease).not.toBeNull();
    const partial = await jobStore.completeJob(ws, created.job.syncJobId, lease!.leaseToken, {
      state: 'PARTIAL',
      connectorId: 'pancake-page-token-api',
      counts: { pagesProcessed: 3, recordsAcquired: 150, recordsPersisted: 150, newlyAdmitted: 150, duplicates: 0, failedRecords: 0 },
      completeness: 'PARTIAL',
      continuationCursor: 'conv_cursor_page_3_last',
      truncationReason: 'ACQUISITION_CAP',
      dateCoverage: {
        historyMode: 'preset_90d',
        requestedSince: '2026-09-23',
        requestedUntil: '2026-12-22',
        effectiveSince: '2026-09-23',
        effectiveUntil: '2026-12-22',
        effectiveWindowDays: 90,
        boundedByProviderLimit: false,
      },
      nextAction: 'Còn thêm hội thoại; bấm Tiếp tục để đọc từ cursor.',
    });
    expect(partial.continuationCursor).toBe('conv_cursor_page_3_last');
    expect(partial.truncationReason).toBe('ACQUISITION_CAP');
    expect(partial.dateCoverage?.historyMode).toBe('preset_90d');

    const reloaded = await jobStore.getJob(ws, created.job.syncJobId);
    expect(reloaded?.continuationCursor).toBe('conv_cursor_page_3_last');
    expect(reloaded?.truncationReason).toBe('ACQUISITION_CAP');

    // Data quality contract distinguishes 0 returned rows (unverified) from confirmed zero activity & partial data
    const zeroUnverified = buildConnectedDataQualitySummary({
      authenticationState: 'active',
      synchronizationState: 'COMPLETED',
      returnedRowCount: 0,
      lastSyncedAt: new Date().toISOString(),
    });
    expect(zeroUnverified.status).toBe('NO_RETURNED_ROWS');
    expect(zeroUnverified.warnings.some((w) => w.includes('không tự kết luận'))).toBe(true);

    const partialQuality = buildConnectedDataQualitySummary({
      authenticationState: 'active',
      synchronizationState: 'PARTIAL',
      continuationCursor: reloaded?.continuationCursor,
      truncationReason: 'ACQUISITION_CAP',
    });
    expect(partialQuality.status).toBe('PARTIAL_DATA');
    expect(partialQuality.truncation.resumable).toBe(true);

    // Mixed entity levels in CSV MUST fail closed to prevent double-counting spend
    expect(() =>
      parseNativeAdsExportCsv(
        'date,entity_level,native_key,currency,spend,impressions,clicks\n2026-12-20,campaign,cmp_1,VND,1000000,1000,20\n2026-12-20,ad,ad_1,VND,1000000,1000,20',
      ),
    ).toThrow(/MIXED_ENTITY_LEVELS_IN_CSV/);
  });

  it('proves governed AI conversation qualification proposal (draft-only I-03, idempotent candidate, RBAC, duplicate Lead detection)', async () => {
    const source = new PgSourceIntegrationStore(db);
    const pageId = `ttm_qual_${randomUUID().slice(0, 6)}`;
    const conn = await source.createConnection(adminCtx, {
      provider: 'pancake',
      route: 'pancake-page-api',
      pageId,
    });
    const convId = `conv_${randomUUID().slice(0, 8)}`;
    const nativeCustId = `pcust_${randomUUID().slice(0, 8)}`;
    const customerId = randomUUID();
    await db.query(
      `INSERT INTO crm_customer (id, workspace_id, display_name, custom_fields, created_by)
       VALUES ($1::uuid, $2, 'Trần Minh Quân', $3::jsonb, $4)`,
      [customerId, ws, JSON.stringify({ pancakePageId: pageId, pancakePageCustomerId: nativeCustId }), adminCtx.userId],
    );
    const envId = randomUUID();
    const receiptId = randomUUID();
    await db.query(
      `INSERT INTO commercial_envelope (
         id, schema_version, connection, external_record_id, external_event_type,
         source_captured_at, ingested_at, raw_payload, raw_payload_hash, mapping_status,
         is_synthetic, workspace_id, acquisition_mode, acquisition_source
       ) VALUES (
         $1::uuid, 1, $2, $3, 'message',
         now(), now(), '{"source":"test"}'::jsonb, $4, 'mapped',
         true, $5, 'automatic_observation', 'system'
       )`,
      [envId, conn.id, `env-${randomUUID().slice(0, 8)}`, `hash-${randomUUID().slice(0, 8)}`, ws],
    );
    await db.query(
      `INSERT INTO source_receipt (
         id, workspace_id, connection_id, receipt_id, envelope_id, native_system, page_id, conversation_id,
         observation, receipt_digest, disposition, created_at
       ) VALUES (
         $1::uuid, $2, $3::uuid, $4, $5::uuid, 'pancake', $6, $7,
         '{"speaker":"customer","text":"Em muốn hỏi học phí khóa JLPT N3 và lịch khai giảng tháng 1 ạ?"}'::jsonb, '{"sha256":"test"}'::jsonb, 'stored', now()
       )`,
      [receiptId, ws, conn.id, `rcpt-${randomUUID().slice(0, 8)}`, envId, pageId, convId],
    );
    // Unassigned leadless conversation MUST fail closed (403 FORBIDDEN) for sales (I-09)
    await db.query(
      `UPDATE conversation_head_projection
          SET display_name = 'Trần Minh Quân',
              pancake_page_customer_id = $4,
              assignee_user_ids = ARRAY[]::text[],
              ad_ids = ARRAY['1883903961420818']
        WHERE workspace_id = $1 AND connection_id = $2::uuid AND conversation_id = $3`,
      [ws, conn.id, convId, nativeCustId],
    );
    const proposer = new ConversationQualificationProposalService(db);
    await expect(
      proposer.proposeFromConversation(salesCtx, { conversationId: convId, connectionId: conn.id }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });

    // Assign conversation to salesCtx; otherSalesCtx MUST still receive 403 FORBIDDEN (I-09)
    await db.query(
      `UPDATE conversation_head_projection
          SET assignee_user_ids = ARRAY[$4]
        WHERE workspace_id = $1 AND connection_id = $2::uuid AND conversation_id = $3`,
      [ws, conn.id, convId, salesCtx.userId],
    );
    await expect(
      proposer.proposeFromConversation(otherSalesCtx, { conversationId: convId, connectionId: conn.id }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });

    // Assigned sales user creates draft-only qualification proposal + idempotent candidate (ZERO Leads auto-created!)
    const first = await proposer.proposeFromConversation(salesCtx, { conversationId: convId, connectionId: conn.id });
    expect(first.draftOnly).toBe(true);
    expect(first.autoSendForbidden).toBe(true);
    expect(first.commercialStateMutated).toBe(false);
    expect(first.createdNewCandidate).toBe(true);
    expect(first.customerId).toBe(customerId);
    expect(first.productInterest).toMatch(/JLPT N3/i);
    expect(first.intentClass).toBe('sales_inquiry');
    expect(first.evidenceRefs.length).toBeGreaterThanOrEqual(1);
    expect(first.recommendedHumanAction).toBe('confirm_new_lead');

    const leadCountBefore = Number((await db.query<{ c: string }>(`SELECT count(*)::text AS c FROM lead WHERE workspace_id = $1`, [ws])).rows[0]!.c);
    expect(leadCountBefore).toBe(0);

    // Second invocation reuses active candidate cleanly (zero duplicate candidates)
    const second = await proposer.proposeFromConversation(salesCtx, { conversationId: convId, connectionId: conn.id });
    expect(second.candidateId).toBe(first.candidateId);
    expect(second.createdNewCandidate).toBe(false);

    // Once a Lead is linked to this conversation, proposal detects duplicate and recommends link_existing_lead
    const leadId = randomUUID();
    const custEntityId = randomUUID();
    await db.query(`INSERT INTO customer (id, workspace_id, display_name) VALUES ($1::uuid, $2, 'Trần Minh Quân')`, [custEntityId, ws]);
    await db.query(
      `INSERT INTO lead (id, workspace_id, customer_id, display_name, status, owner_user_id)
       VALUES ($1::uuid, $2, $3::uuid, 'Trần Minh Quân', 'Accepted', $4)`,
      [leadId, ws, custEntityId, salesCtx.userId],
    );
    await db.query(
      `INSERT INTO crm_lead_extension (lead_id, workspace_id, intake_mode, connection_id, conversation_id, source_channel, created_by)
       VALUES ($1::uuid, $2, 'conversation_link', $3::uuid, $4, 'pancake', $5)`,
      [leadId, ws, conn.id, convId, salesCtx.userId],
    );

    const third = await proposer.proposeFromConversation(salesCtx, { conversationId: convId, connectionId: conn.id });
    expect(third.duplicateLeadIds).toContain(leadId);
    expect(third.recommendedHumanAction).toBe('link_existing_lead');
  });

  it('proves Marketing-to-Customer-to-Revenue attribution continuity with compound TikTok ad_id matching, zero grain double-counting & PARTIAL_DATA honesty', async () => {
    const source = new PgSourceIntegrationStore(db);
    const adsConn = await source.createConnection(adminCtx, {
      provider: 'tiktok-ads',
      route: 'tiktok-ads-live',
      pageId: '6766555977174024198',
    });
    const today = new Date().toISOString().slice(0, 10);

    // Seed BOTH ad-level AND campaign-level rows for the same spend to prove ZERO cross-level double-counting!
    await db.query(
      `INSERT INTO ads_reporting_observation (
         id, workspace_id, connection_id, provider, purpose, credential_version,
         native_resource_id, advertiser_scope, period_start, period_end, account_timezone,
         currency, units, query_shape, dimensions, metrics, context_digest, completeness, data_origin
       ) VALUES
         ($1::uuid, $2, $3::uuid, 'tiktok-ads', 'acquisition-reporting', 1,
          'advertisers/6766555977174024198/ads/1883903961420818', '6766555977174024198', $4, $4, 'Asia/Ho_Chi_Minh',
          'VND', 'minor', 'ad-day-v1', '{"entityLevel":"ad"}'::jsonb, '{"spend":"2500000","impressions":"12000","clicks":"90"}'::jsonb, '{}'::jsonb, 'complete', 'synthetic'),
         ($5::uuid, $2, $3::uuid, 'tiktok-ads', 'acquisition-reporting', 1,
          'advertisers/6766555977174024198/campaigns/999001', '6766555977174024198', $4, $4, 'Asia/Ho_Chi_Minh',
          'VND', 'minor', 'campaign-day-v1', '{"entityLevel":"campaign"}'::jsonb, '{"spend":"2500000","impressions":"12000","clicks":"90"}'::jsonb, '{}'::jsonb, 'complete', 'synthetic')`,
      [randomUUID(), ws, adsConn.id, today, randomUUID()],
    );

    // Link TWO distinct corroborated orders with the EXACT SAME net amount (10,000,000 VND each -> 20,000,000 VND total)
    const leadRow = (await db.query<{ id: string }>(`SELECT id::text FROM lead WHERE workspace_id = $1 LIMIT 1`, [ws])).rows[0]!;
    const custRow = (await db.query<{ id: string }>(`SELECT id::text FROM crm_customer WHERE workspace_id = $1 LIMIT 1`, [ws])).rows[0]!;
    const orderId1 = randomUUID();
    const orderId2 = randomUUID();
    await db.query(
      `INSERT INTO crm_order (id, workspace_id, customer_id, lead_id, external_order_ref, order_status, currency, gross_amount_minor, created_by)
       VALUES
         ($1::uuid, $2, $3::uuid, $4::uuid, 'ORD-CI-001', 'confirmed', 'VND', 14500000, $5),
         ($6::uuid, $2, $3::uuid, $4::uuid, 'ORD-CI-002', 'confirmed', 'VND', 14500000, $5)`,
      [orderId1, ws, custRow.id, leadRow.id, adminCtx.userId, orderId2],
    );
    await db.query(
      `INSERT INTO crm_payment_evidence (
         id, workspace_id, order_id, entry_kind, verification_status, amount_minor, currency, payment_method, evidence_ref, occurred_at, recorded_by, verified_by, verified_at
       ) VALUES
         ($1::uuid, $2, $3::uuid, 'payment', 'corroborated', 10000000, 'VND', 'bank_transfer', 'stmt-ci-001', now(), $4, $4, now()),
         ($5::uuid, $2, $6::uuid, 'payment', 'corroborated', 10000000, 'VND', 'bank_transfer', 'stmt-ci-002', now(), $4, $4, now())`,
      [randomUUID(), ws, orderId1, adminCtx.userId, randomUUID(), orderId2],
    );

    const reader = new PgMarketingAttributionContinuityReader(db);
    const report = await reader.query(ws, 'all');
    expect(report.summary.matchedAdsInObservations).toBe(1);
    expect(report.summary.hasPartialAdsData).toBe(false);
    const bucket = report.buckets.find((b) => b.entityName === '1883903961420818');
    expect(bucket).toBeDefined();
    expect(bucket!.observedReferral.connectedConversations).toBe(1);
    expect(bucket!.observedReferral.qualifiedLeads).toBe(1);
    expect(bucket!.verifiedOutcome.corroboratedOrders).toBe(2);
    expect(bucket!.verifiedOutcome.verifiedRevenueMinor).toBe(20_000_000);
    expect(bucket!.verifiedOutcome.verifiedRevenueStatus).toBe('CORROBORATED');
    expect(bucket!.unitEconomics.costPerConnectedConversationMinor.value).toBe(2_500_000);
    expect(bucket!.unitEconomics.verifiedRoas.value).toBe(8);
    expect(bucket!.unitEconomics.causalAttributionClaimed).toBe(false);

    // When latest ads sync job is RETRY_SCHEDULED (PARTIAL_DATA), unit economics MUST downgrade to UNKNOWN
    await db.query(
      `INSERT INTO integration_sync_job (
         id, workspace_id, connection_id, provider, mode, execution_mode, request_fingerprint, state, error_code, next_action, requested_by
       ) VALUES ($1::uuid, $2, $3::uuid, 'tiktok-ads', 'manual', 'synthetic', 'fp-partial', 'RETRY_SCHEDULED', 'LEASE_EXPIRED', 'retry', $4)`,
      [randomUUID(), ws, adsConn.id, adminCtx.userId],
    );
    const partialReport = await reader.query(ws, 'all');
    expect(partialReport.summary.hasPartialAdsData).toBe(true);
    const partialBucket = partialReport.buckets.find((b) => b.entityName === '1883903961420818');
    expect(partialBucket!.unitEconomics.costPerConnectedConversationMinor.status).toBe('UNKNOWN');
    expect(partialBucket!.unitEconomics.verifiedRoas.status).toBe('UNKNOWN');

    // Multi-touch deduplication check: link same conversation to a 2nd ad -> deduplicatedPortfolio MUST NOT double-count!
    await db.query(
      `UPDATE conversation_head_projection SET ad_ids = ARRAY['1883903961420818', '1883903961429999'] WHERE workspace_id = $1`,
      [ws],
    );
    const multiTouchReport = await reader.query(ws, 'all');
    expect(multiTouchReport.buckets.length).toBe(2);
    expect(multiTouchReport.deduplicatedPortfolio.distinctCorroboratedOrders).toBe(2);
    expect(multiTouchReport.deduplicatedPortfolio.multiTouchOrderCount).toBe(2);
    expect(multiTouchReport.deduplicatedPortfolio.isAdditiveAcrossBuckets).toBe(false);
    expect(multiTouchReport.deduplicatedPortfolio.verifiedRevenueByCurrency.VND).toBe(20_000_000);
    expect(multiTouchReport.disclosures.some((d) => d.includes('đa điểm chạm'))).toBe(true);

    // ConnectedDataQualityReader reflects PARTIAL_DATA honestly across ads & overall
    const dqReader = new PgConnectedDataQualityReader(db);
    const dq = await dqReader.queryWorkspace(ws);
    expect(dq.ads.status).toBe('PARTIAL_DATA');
    expect(dq.totals.partialConnections).toBeGreaterThanOrEqual(1);
  });
});
