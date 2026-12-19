import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import { PostgresService } from '../postgres/postgres.service';
import { Migrator, loadMigrations } from '../postgres/migrator';
import { PgMembershipStore } from '../membership/pg-membership.store';
import { PgSourceIntegrationStore } from '../source-integration/pg-source-integration.store';
import { PgCredentialBroker } from '../integration/pg-credential-broker';
import { PgLiveAdsAuthority } from '../integration/pg-live-ads-authority';
import { PgLiveAdsReportingAdapter } from '../integration/pg-live-ads-reporting.adapter';
import { PgAdsReportingStore } from '../postgres/pg-ads-reporting.store';
import { PgNativeCrmStore } from '../crm/pg-native-crm.store';
import { PgAdaptiveGovernanceStore } from './pg-adaptive-governance.store';
import { PgAdaptiveAcquisitionStore } from './pg-adaptive-acquisition.store';
import { PgCrossRouteReconcilerStore } from './pg-cross-route-reconciler.store';
import { createPgPancakeCanonicalCustomerProjector } from '../crm/pg-pancake-canonical-customer-projector';
import { AdaptiveConnectorDispatcherService } from '../../application/integration/adaptive-connector-dispatcher.service';
import { AdaptiveRuntimeExtensionsService } from '../../application/integration/adaptive-runtime-extensions.service';
import { AdaptiveAcquisitionController } from '../../api/adaptive-acquisition.controller';
import { parseDecimalToScaledInt } from '../../application/integration/native-export-reconciler';
import { mapPancakeMessagesResponseContext } from '../../application/integration/pancake-native-customer-context';
import { loadVerifiedPancakeCalibrationMode } from '../../application/integration/pancake-calibration.service';

const DB_URL = process.env.TEST_DATABASE_URL;
const describePg = DB_URL ? describe : describe.skip;

describePg('W01-W04 Composed Runtime Extensions: Calibration, Resumable Extended/Comment Streams, Async Ads, CSV Reconciler & Gap Verification (PG16)', () => {
  let db: PostgresService;
  let server: http.Server;
  let loopbackBase = '';
  let metaCreatePosts = 0;
  let metaPolls = 0;

  beforeAll(async () => {
    db = new PostgresService({ connectionString: DB_URL!, max: 8 });
    await new Migrator(db, loadMigrations()).up();

    const all45 = Array.from({ length: 45 }, (_, i) => ({
      id: `cal-m-${i + 1}`,
      inserted_at: `2026-12-10T01:${String(i).padStart(2, '0')}:00Z`,
    }));

    server = http.createServer((req, res) => {
      const u = new URL(req.url ?? '/', 'http://127.0.0.1');

      if (u.pathname === '/api/public_api/v1/pages/pg-rt-1/conversations/conv-45/messages') {
        const cc = Number(u.searchParams.get('current_count') ?? '0');
        const msgs = cc === 0 ? all45.slice(15, 45) : cc === 30 ? all45.slice(0, 15) : all45.slice(15, 45);
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ messages: msgs, message_count: 45 }));
        return;
      }
      if (u.pathname === '/api/public_api/v1/pages/pg-rt-1/posts') {
        const pg = Number(u.searchParams.get('page_number') ?? '1');
        res.writeHead(200, { 'content-type': 'application/json' });
        if (pg === 1) {
          res.end(JSON.stringify({ posts: [{ id: 'p-1', type: 'photo', message: 'Post 1', inserted_at: '2026-12-15T01:00:00Z' }, { id: 'p-2', type: 'photo', message: 'Post 2', inserted_at: '2026-12-15T02:00:00Z' }] }));
        } else {
          res.end(JSON.stringify({ posts: [{ id: 'p-3', type: 'video', message: 'Post 3', inserted_at: '2026-12-15T03:00:00Z' }] }));
        }
        return;
      }
      if (u.pathname === '/api/public_api/v2/pages/pg-rt-1/conversations' && u.searchParams.get('type') === 'COMMENT') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ conversations: [{ id: 'cmt-conv-1', post_id: 'p-1', type: 'COMMENT' }] }));
        return;
      }
      if (u.pathname === '/api/public_api/v1/pages/pg-rt-1/conversations/cmt-conv-1/messages') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ messages: [{ id: 'cmt-1', message: 'Gia khoa IELTS bao nhieu? 0901234567', inserted_at: '2026-12-15T04:00:00Z' }] }));
        return;
      }
      if (req.method === 'POST' && u.pathname === '/v25.0/act_9099/insights') {
        metaCreatePosts += 1;
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ report_run_id: 'meta-run-resume-1' }));
        return;
      }
      if (req.method === 'GET' && u.pathname === '/v25.0/meta-run-resume-1') {
        metaPolls += 1;
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ async_status: metaPolls >= 2 ? 'Job Completed' : 'Job Running' }));
        return;
      }
      if (req.method === 'GET' && u.pathname === '/v25.0/meta-run-resume-1/insights') {
        const after = u.searchParams.get('after');
        res.writeHead(200, { 'content-type': 'application/json' });
        if (!after) {
          res.end(JSON.stringify({
            data: [{ campaign_id: 'cmp-a1', date_start: '2026-12-15', account_currency: 'VND', spend: '1000000.123456789', impressions: '10000', clicks: '200', conversions: '4' }],
            paging: { cursors: { after: 'next-p2' } },
          }));
        } else {
          res.end(JSON.stringify({
            data: [{ campaign_id: 'cmp-a2', date_start: '2026-12-15', account_currency: 'VND', spend: '500000.5', impressions: '5000', clicks: '100', conversions: '2' }],
          }));
        }
        return;
      }
      res.writeHead(404).end();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    loopbackBase = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }, 30_000);

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await db?.onModuleDestroy();
  });

  async function setupStack(tag: string) {
    const ws = `${tag}-${randomUUID()}`;
    await db.query('INSERT INTO workspace(id,name) VALUES($1,$1)', [ws]);
    const membership = new PgMembershipStore(db);
    const a = await membership.grant({ workspaceId: ws, issuer: 'https://fixture.invalid', subject: `adm-${randomUUID()}`, baseRole: 'admin' });
    const r = await membership.grant({ workspaceId: ws, issuer: 'https://fixture.invalid', subject: `rev-${randomUUID()}`, baseRole: 'admin' });
    const admin: AuthContext = { workspaceId: ws, userId: a.userId, role: 'admin', isDemo: false };
    const reviewer: AuthContext = { workspaceId: ws, userId: r.userId, role: 'admin', isDemo: false };
    const gov = new PgAdaptiveGovernanceStore(db);
    const acq = new PgAdaptiveAcquisitionStore(db, () => new Date(), 8, gov);
    const rec = new PgCrossRouteReconcilerStore(db);
    const src = new PgSourceIntegrationStore(db);
    const broker = new PgCredentialBroker(db, randomBytes(32));
    const liveAdsAuthority = new PgLiveAdsAuthority(db);
    const liveAdsReporting = new PgLiveAdsReportingAdapter(db);
    const adsStore = new PgAdsReportingStore(db);
    const disp = new AdaptiveConnectorDispatcherService(acq, gov, rec, src, { credentialBroker: broker, adsReportingStore: liveAdsReporting });
    const ext = new AdaptiveRuntimeExtensionsService(acq, gov, rec, { credentialBroker: broker, adsReportingStore: liveAdsReporting });
    const ctrl = new AdaptiveAcquisitionController(
      { resolve: ({ headers }) => (headers['x-actor'] === 'reviewer' ? reviewer : admin) },
      acq, gov, rec, disp, ext,
    );
    return { ws, admin, reviewer, gov, acq, rec, src, broker, liveAdsAuthority, adsStore, ctrl };
  }

  it('W02-17, W02-10, W02-02 & W01-06: runs Pancake calibration, resumable multi-page posts + comment bodies via HTTP controller, prevents concurrent CRM duplicates, and enforces fail-closed allowContactPii default', async () => {
    const { ws, admin, acq, rec, ctrl } = await setupStack('ws-ext-pk');
    await acq.upsertRoute(admin, {
      routeId: 'pk-rt-1', provider: 'pancake', accountOrResource: 'pg-rt-1',
      objectType: 'ads_creative', routeFamily: 'official_rest_sdk_mcp', acquisitionModes: ['backfill', 'reconciliation'],
      authorityPrecedence: 100, fieldCoverage: ['id'], allowedScope: ['messages.read'],
      credentialId: null, retentionPolicy: 'immutable', costEstimate: 'low_api_quota',
      rateLimitBehavior: 'backoff', replaySupport: 'cursor', contentPrivacyBoundary: 'full_authorized_content',
      lastSuccessAt: null, lastFailureReason: null, qualificationState: 'QUALIFIED_OFFLINE',
      freshnessTargetMinutes: 15, unavailableReason: null, connectionId: null, authorizationGrantRef: null,
    });

    // 1. Server-side calibration via HTTP controller (offline_fixture) -> NEVER accepted as live calibration (B-04 / W02-17 AC2)!
    const cal = await ctrl.calibratePancake({ 'x-actor': 'admin' }, {
      routeId: 'pk-rt-1', baseUrl: loopbackBase, executionMode: 'offline_fixture',
      conversationId: 'conv-45', reportedMessageCount: 45,
    });
    expect(cal.mode).toBe('offset_from_newest');
    expect(cal.outboundRequestsCount).toBe(3);
    expect(await loadVerifiedPancakeCalibrationMode(rec, admin, 'pg-rt-1')).toBeNull();

    // 2. Resumable multi-page posts via HTTP controller (pageSize=2, maxPages=1 -> partial -> resume -> completed)
    const p1 = await ctrl.runPancakeExtended({ 'x-actor': 'admin' }, {
      routeId: 'pk-rt-1', kind: 'posts', baseUrl: loopbackBase, executionMode: 'offline_fixture',
      partitionDay: '2026-12-15', pageSize: 2, maxPages: 1, workerId: 'w-posts-1',
    });
    expect(p1.exhausted).toBe(false);
    expect(p1.nextPageNumber).toBe(2);
    expect(p1.persistedCount).toBe(2);
    const p2 = await ctrl.runPancakeExtended({ 'x-actor': 'admin' }, {
      routeId: 'pk-rt-1', kind: 'posts', baseUrl: loopbackBase, executionMode: 'offline_fixture',
      partitionDay: '2026-12-15', pageSize: 2, maxPages: 1, existingJobId: p1.jobId, workerId: 'w-posts-2',
    });
    expect(p2.exhausted).toBe(true);
    expect(p2.persistedCount).toBe(1);

    // 3. Actual comment bodies via type=COMMENT conversations + PII masked (0 message count inflation)
    const cmts = await ctrl.runPancakeExtended({ 'x-actor': 'admin' }, {
      routeId: 'pk-rt-1', kind: 'comment_conversations', baseUrl: loopbackBase, executionMode: 'offline_fixture',
      partitionDay: '2026-12-15', allowContactPii: false, idempotencySalt: 'cmt-run',
    });
    expect(cmts.persistedCount).toBe(1);
    expect(cmts.canonicalMessagesInflated).toBe(0);
    const cmtRec = await rec.getRecord(admin, 'pancake|ads_creative|pg-rt-1|comment:cmt-conv-1:cmt-1');
    expect(String(cmtRec?.resolvedFields.commentText)).toContain('[REDACTED_PII]');
    expect(String(cmtRec?.resolvedFields.commentText)).not.toContain('0901234567');

    // 4. Fail-closed allowContactPii default when omitted
    const maskedDefault = mapPancakeMessagesResponseContext({
      workspaceId: ws, accountId: 'pg-rt-1', pageId: 'pg-rt-1', conversationId: 'c1',
      messagesResponse: { recent_phone_numbers: ['0901234567'], notes: [{ message: 'Call 0901234567' }] },
    });
    expect(maskedDefault.recentPhoneNumbers).toEqual([]);
    expect(JSON.stringify(maskedDefault.notes)).not.toContain('0901234567');

    // 5. Concurrent canonical CRM customer projection with pg_advisory_xact_lock creates EXACTLY 1 row
    const projector = createPgPancakeCanonicalCustomerProjector(db);
    const sampleRec = {
      identity: { pageId: 'pg-rt-1', pageCustomerId: 'race-cust-1', psid: 'psid-race', globalCustomerId: null, globalCustomerScopeVerification: 'NOT_PRESENT' as const },
      name: 'Concurrent Customer', phoneNumbers: [], emails: [], tags: [], allowUseDataForTrainingAi: null,
    };
    const [projA, projB] = await Promise.all([projector(admin, sampleRec), projector(admin, sampleRec)]);
    expect(projA.customerId).toBe(projB.customerId);
    expect([projA.created, projB.created].sort()).toEqual([false, true]);
    const crm = new PgNativeCrmStore(db);
    expect(await crm.listCustomers(ws, { limit: 10 })).toHaveLength(1);
  });

  it('W03-08, W01-09 & W01-08: runs resumable Meta Async Insights into canonical PgAdsReportingStore, reconciles duplicate-key CSV with 9-decimal BigInt precision, and enforces hardened gap-repair scope checks', async () => {
    const { ws, admin, gov, acq, rec, src, broker, liveAdsAuthority, adsStore, ctrl } = await setupStack('ws-ext-ads');
    const conn = await src.createConnection(admin, { provider: 'meta-ads', route: 'meta-ads-live', pageId: 'act_9099' });
    const storedCred = await broker.store(admin, {
      workspaceId: ws, connectionId: conn.id, connectorId: 'meta-system-user-token', resourceId: 'act_9099',
      bundle: { strategy: 'system-user-token', businessId: 'biz_9099', systemUserToken: 'tok-meta-test', scopes: ['ads_read'] },
      allowedCapabilities: ['read', 'sync'], allowedExecutionModes: ['live'],
    });
    await liveAdsAuthority.bindReportingAccount(null, admin, {
      connectionId: conn.id, provider: 'meta-ads', connectorId: 'meta-system-user-token',
      accountScope: 'act_9099', credentialVersion: storedCred.credentialVersion, executionMode: 'live',
    });
    const grant = await gov.createGrant(admin, {
      provider: 'meta-ads', accountOrResource: 'act_9099', grantKind: 'bounded_live_qualification',
      allowedOperations: ['get_read_only', 'async_report_task'], allowedDataCategories: ['ads_insights'],
      dateWindowStart: '2026-12-01', dateWindowEnd: '2026-12-31',
      maxRequests: 20, maxBytes: 5_000_000, startsAt: '2026-12-01T00:00:00Z', expiresAt: '2026-12-31T23:59:59Z',
    });
    await acq.upsertRoute(admin, {
      routeId: 'meta-async-rt', provider: 'meta-ads', accountOrResource: 'act_9099',
      objectType: 'ads_reporting_observation', routeFamily: 'native_bulk_scheduled_export', acquisitionModes: ['backfill', 'reconciliation'],
      authorityPrecedence: 95, fieldCoverage: ['spend', 'impressions', 'clicks'], allowedScope: ['ads.read'],
      credentialId: null, retentionPolicy: 'immutable', costEstimate: 'low_api_quota',
      rateLimitBehavior: 'backoff', replaySupport: 'cursor', contentPrivacyBoundary: 'full_authorized_content',
      lastSuccessAt: null, lastFailureReason: null, qualificationState: 'QUALIFIED_LIVE',
      freshnessTargetMinutes: 60, unavailableReason: null, connectionId: conn.id, authorizationGrantRef: grant.grantId,
    });

    // 0. W03/W04 negative checks: missing date, timezone, or grain MUST fail closed with 400 (no silent defaults!)
    await expect(ctrl.runAdsAsync({ 'x-actor': 'admin' }, {
      routeId: 'meta-async-rt', connectionId: conn.id, baseUrl: loopbackBase, executionMode: 'offline_fixture',
      partitionStart: '2026-12-15', partitionEnd: '2026-12-15', reportGrain: 'campaign',
    })).rejects.toMatchObject({ status: 400 });
    await expect(ctrl.runAdsAsync({ 'x-actor': 'admin' }, {
      routeId: 'meta-async-rt', connectionId: conn.id, baseUrl: loopbackBase, executionMode: 'offline_fixture',
      partitionStart: '2026-12-15', partitionEnd: '2026-12-15', accountTimezone: 'Asia/Ho_Chi_Minh',
    })).rejects.toMatchObject({ status: 400 });

    // 1. Step 1 (maxPolls=1) -> PARTIAL_POLL_BOUNDED, saves report_run_id in PG16 checkpoint
    metaCreatePosts = 0; metaPolls = 0;
    const step1 = await ctrl.runAdsAsync({ 'x-actor': 'admin' }, {
      routeId: 'meta-async-rt', connectionId: conn.id, baseUrl: loopbackBase, executionMode: 'offline_fixture',
      partitionStart: '2026-12-15', partitionEnd: '2026-12-15', accountTimezone: 'Asia/Ho_Chi_Minh', reportGrain: 'campaign',
      maxPolls: 1, maxPages: 1, workerId: 'w-ads-1',
    });
    expect(step1.status).toBe('PARTIAL_POLL_BOUNDED');
    expect(metaCreatePosts).toBe(1);

    // 2. Step 2 resumes same jobId -> ZERO new POST, completes poll, fetches page 1 -> PARTIAL_PAGE_BOUNDED
    const step2 = await ctrl.runAdsAsync({ 'x-actor': 'admin' }, {
      routeId: 'meta-async-rt', connectionId: conn.id, baseUrl: loopbackBase, executionMode: 'offline_fixture',
      partitionStart: '2026-12-15', partitionEnd: '2026-12-15', accountTimezone: 'Asia/Ho_Chi_Minh', reportGrain: 'campaign',
      existingJobId: step1.jobId, maxPolls: 2, maxPages: 1, workerId: 'w-ads-2',
    });
    expect(step2.status).toBe('PARTIAL_PAGE_BOUNDED');
    expect(step2.resumedExistingTask).toBe(true);
    expect(metaCreatePosts).toBe(1);

    // 3. Step 3 resumes page 2 -> COMPLETED & BOTH rows projected to canonical PgAdsReportingStore with exact timezone & grain!
    const step3 = await ctrl.runAdsAsync({ 'x-actor': 'admin' }, {
      routeId: 'meta-async-rt', connectionId: conn.id, baseUrl: loopbackBase, executionMode: 'offline_fixture',
      partitionStart: '2026-12-15', partitionEnd: '2026-12-15', accountTimezone: 'Asia/Ho_Chi_Minh', reportGrain: 'campaign',
      existingJobId: step1.jobId, maxPolls: 2, maxPages: 2, workerId: 'w-ads-3',
    });
    expect(step3.status).toBe('COMPLETED');
    expect(metaCreatePosts).toBe(1);
    const canonicalObs = await adsStore.list(ws, { provider: 'meta-ads' });
    expect(canonicalObs.length).toBe(2);
    expect(canonicalObs.every((o) => o.accountTimezone === 'Asia/Ho_Chi_Minh' && o.queryShape === 'meta-ads.async_report.campaign')).toBe(true);

    // 4. PG16-backed CSV Reconciliation merges duplicate composite keys cleanly, NEVER double-counts sync + async (B-03), & rejects >9 decimals fail-closed
    await rec.ingest(admin, {
      routeId: 'meta-sync-rt', routeFamily: 'official_rest_sdk_mcp', authorityPrecedence: 90,
      provider: 'meta-ads', accountOrResource: 'act_9099', objectType: 'ads_reporting_observation',
      nativeKey: 'sync:cmp-a1:2026-12-15', partitionDay: '2026-12-15',
      occurredAt: '2026-12-15T00:00:00.000Z', effectiveAt: '2026-12-15T01:00:00.000Z',
      sourceVersion: 'sync-v1', lifecycleAction: 'upsert',
      fields: { entityId: 'cmp-a1', campaignId: 'cmp-a1', currency: 'VND', spend: '1000000.123456789', impressions: '10000', clicks: '200', conversions: '4' },
      rawPayload: {},
    });
    const csvWithDupes = [
      'date,campaign_id,currency,spend,impressions,clicks,conversions',
      '2026-12-15,cmp-a1,VND,600000.123456789,6000,120,2',
      '2026-12-15,cmp-a1,VND,400000,4000,80,2',
      '2026-12-15,cmp-a2,VND,500000.5,5000,100,2',
    ].join('\n');
    const csvReport = await ctrl.reconcileCsv({ 'x-actor': 'admin' }, {
      provider: 'meta-ads', accountOrResource: 'act_9099', partitionStart: '2026-12-15', partitionEnd: '2026-12-15', csvText: csvWithDupes,
    });
    expect(csvReport.reconciledExact).toBe(true);
    expect(csvReport.duplicateNativeKeysMerged).toBe(1);
    expect((csvReport.spendDeltaByCurrency as Record<string, string>).VND).toBe('0');
    expect(() => parseDecimalToScaledInt('1.1234567891')).toThrow(/DECIMAL_PRECISION_EXCEEDED/);

    // 5. Hardened W01-08 verifyGapResolution: immutable missing-record evidence, approved resource/partition,
    //    actual non-synthetic recovery execution, and rejection of pre-existing records!
    const preExistingKey = 'meta-ads|ads_reporting_observation|act_9099|async:campaign:cmp-a1:2026-12-15:2026-12-15';
    const gapKey1 = 'meta-ads|ads_reporting_observation|act_9099|async:campaign:cmp-gap-1:2026-12-16:2026-12-16';

    // 5a. Proposal without immutable missingCanonicalKeys MUST fail closed (400 GAP_EVIDENCE_REQUIRED)
    const propNoEvidence = await ctrl.createProposal({ 'x-actor': 'admin' }, {
      routeId: 'meta-async-rt', provider: 'meta-ads', objectType: 'ads_reporting_observation',
      requestedScope: { partitionStart: '2026-12-15', partitionEnd: '2026-12-15' },
      evidenceSummary: 'Missing immutable keys should fail closed',
    });
    await ctrl.approveProposal({ 'x-actor': 'reviewer' }, propNoEvidence.proposalId);
    await ctrl.dispatchSyntheticProposal({ 'x-actor': 'admin' }, propNoEvidence.proposalId);
    await expect(ctrl.verifyGapResolution({ 'x-actor': 'admin' }, propNoEvidence.proposalId, {
      expectedCanonicalKeys: [preExistingKey],
    })).rejects.toMatchObject({ status: 400 });

    // 5b. Proposal with immutable pre-existing key:
    //     - 409 before dispatch
    //     - 409 if only synthetic control-plane dispatch job is supplied
    //     - 409 if a stale pre-proposal job (step1.jobId) is supplied
    //     - REJECTED (`PREEXISTING_RECORD_BEFORE_RECOVERY`) if a new job completes WITHOUT re-ingesting that key!
    await new Promise((r) => setTimeout(r, 25));
    const propPreExisting = await ctrl.createProposal({ 'x-actor': 'admin' }, {
      routeId: 'meta-async-rt', provider: 'meta-ads', objectType: 'ads_reporting_observation',
      requestedScope: {
        accountOrResource: 'act_9099',
        partitionStart: '2026-12-15',
        partitionEnd: '2026-12-15',
        missingCanonicalKeys: [preExistingKey],
      },
      evidenceSummary: 'Verify pre-existing record cannot satisfy gap resolution',
    });
    await expect(ctrl.verifyGapResolution({ 'x-actor': 'admin' }, propPreExisting.proposalId, {})).rejects.toMatchObject({ status: 409 });
    await ctrl.approveProposal({ 'x-actor': 'reviewer' }, propPreExisting.proposalId);
    await ctrl.dispatchSyntheticProposal({ 'x-actor': 'admin' }, propPreExisting.proposalId);
    await expect(ctrl.verifyGapResolution({ 'x-actor': 'admin' }, propPreExisting.proposalId, {})).rejects.toMatchObject({ status: 409 });
    await expect(ctrl.verifyGapResolution({ 'x-actor': 'admin' }, propPreExisting.proposalId, {
      recoveryJobId: String(step1.jobId),
    })).rejects.toMatchObject({ status: 409 });

    // Enqueue & complete a post-proposal recovery job that does NOT re-ingest preExistingKey -> MUST reject PREEXISTING_RECORD_BEFORE_RECOVERY!
    const emptyRecovery = await acq.enqueueJob(admin, {
      routeId: 'meta-async-rt', mode: 'reconciliation', requiredScopes: ['ads.read'], executionMode: 'offline_fixture',
      requestedBy: 'human_operator', partitionStart: '2026-12-15', partitionEnd: '2026-12-15', idempotencySalt: 'empty-rec-1',
    });
    const emptyLeased = await acq.claimLease(admin, emptyRecovery.job.jobId, 'w-rec-empty');
    await acq.advanceCheckpoint(admin, {
      jobId: emptyLeased.jobId, workerId: 'w-rec-empty', fencingToken: emptyLeased.fencingToken,
      cursor: 'done', nextStatus: 'completed', executionReceipt: { recordsAcquired: 0, recordsPersisted: 0 },
    });
    const rejectedPre = await ctrl.verifyGapResolution({ 'x-actor': 'admin' }, propPreExisting.proposalId, {
      recoveryJobId: emptyLeased.jobId,
    });
    expect(rejectedPre.dataGapResolved).toBe(false);
    expect(rejectedPre.gapStatus).toBe('REPAIR_PROPOSAL_COMPLETED_AWAITING_MISSING_RECORDS');
    expect(rejectedPre.rejectedReasons[preExistingKey]).toBe('PREEXISTING_RECORD_BEFORE_RECOVERY');

    // 5c. Genuine recovery: proposal records immutable gapKey1 for 2026-12-16 -> post-proposal recovery job ingests gapKey1 -> DATA_GAP_RESOLVED!
    const propReal = await ctrl.createProposal({ 'x-actor': 'admin' }, {
      routeId: 'meta-async-rt', provider: 'meta-ads', objectType: 'ads_reporting_observation',
      requestedScope: {
        accountOrResource: 'act_9099',
        partitionStart: '2026-12-16',
        partitionEnd: '2026-12-16',
        missingCanonicalKeys: [gapKey1],
      },
      evidenceSummary: 'Recover missing campaign gapKey1 for 2026-12-16',
    });
    await ctrl.approveProposal({ 'x-actor': 'reviewer' }, propReal.proposalId);
    await ctrl.dispatchSyntheticProposal({ 'x-actor': 'admin' }, propReal.proposalId);

    // Caller trying to substitute wrong key MUST fail closed (400 IMMUTABLE_GAP_EVIDENCE_MISMATCH)
    await expect(ctrl.verifyGapResolution({ 'x-actor': 'admin' }, propReal.proposalId, {
      expectedCanonicalKeys: ['pancake|ads_reporting_observation|other|key'],
      recoveryJobId: emptyLeased.jobId,
    })).rejects.toMatchObject({ status: 400 });

    const realRecovery = await acq.enqueueJob(admin, {
      routeId: 'meta-async-rt', mode: 'reconciliation', requiredScopes: ['ads.read'], executionMode: 'offline_fixture',
      requestedBy: 'human_operator', partitionStart: '2026-12-16', partitionEnd: '2026-12-16', idempotencySalt: 'real-rec-1',
    });
    const realLeased = await acq.claimLease(admin, realRecovery.job.jobId, 'w-rec-real');
    await rec.ingest(admin, {
      routeId: 'meta-async-rt', routeFamily: 'native_bulk_scheduled_export', authorityPrecedence: 95,
      provider: 'meta-ads', accountOrResource: 'act_9099', objectType: 'ads_reporting_observation',
      nativeKey: 'async:campaign:cmp-gap-1:2026-12-16:2026-12-16', partitionDay: '2026-12-16',
      occurredAt: '2026-12-16T00:00:00.000Z', effectiveAt: new Date().toISOString(),
      sourceVersion: 'rec-v1', lifecycleAction: 'upsert',
      fields: { reportGrain: 'campaign', accountTimezone: 'Asia/Ho_Chi_Minh', entityId: 'cmp-gap-1', currency: 'VND', spend: '300000' },
      rawPayload: { recoveryJobId: realLeased.jobId },
    });
    await acq.advanceCheckpoint(admin, {
      jobId: realLeased.jobId, workerId: 'w-rec-real', fencingToken: realLeased.fencingToken,
      cursor: 'done', nextStatus: 'completed', executionReceipt: { recordsAcquired: 1, recordsPersisted: 1 },
    });

    const verified = await ctrl.verifyGapResolution({ 'x-actor': 'admin' }, propReal.proposalId, {
      expectedCanonicalKeys: [gapKey1, gapKey1], // duplicate deduped, matches immutable set!
      recoveryJobId: realLeased.jobId,
    });
    expect(verified.gapStatus).toBe('DATA_GAP_RESOLVED');
    expect(verified.dataGapResolved).toBe(true);
    expect(verified.verifiedCount).toBe(1);
    expect(verified.provenanceReceiptCount).toBeGreaterThanOrEqual(1);
    const updatedProps = await gov.listRepairProposals(admin);
    expect(updatedProps.find((p) => p.proposalId === propReal.proposalId)?.status).toBe('completed');

    // 6. Negative B-01/B-02 QA residual assertions: GRANT_DATE_WINDOW_EXCEEDED, GRANT_DATA_CATEGORY_MISMATCH, FAILED async lease release
    await expect(ctrl.runAdsAsync({ 'x-actor': 'admin' }, {
      routeId: 'meta-async-rt', connectionId: conn.id, baseUrl: loopbackBase, executionMode: 'offline_fixture',
      enforceGrantMetering: true, partitionStart: '2025-01-01', partitionEnd: '2025-01-02',
      accountTimezone: 'Asia/Ho_Chi_Minh', reportGrain: 'campaign', workerId: 'w-neg-date',
    })).rejects.toMatchObject({ status: 403, response: { code: 'GRANT_DATE_WINDOW_EXCEEDED' } });

    await acq.upsertRoute(admin, {
      routeId: 'tt-neg-rt', provider: 'tiktok-ads', accountOrResource: 'act_9099',
      objectType: 'ads_reporting_observation', routeFamily: 'native_bulk_scheduled_export', acquisitionModes: ['backfill'],
      authorityPrecedence: 95, fieldCoverage: ['spend'], allowedScope: ['ads.read'],
      credentialId: null, retentionPolicy: 'immutable', costEstimate: 'low_api_quota',
      rateLimitBehavior: 'backoff', replaySupport: 'cursor', contentPrivacyBoundary: 'full_authorized_content',
      lastSuccessAt: null, lastFailureReason: null, qualificationState: 'QUALIFIED_LIVE',
      freshnessTargetMinutes: 60, unavailableReason: null, connectionId: conn.id, authorizationGrantRef: grant.grantId,
    });
    await expect(ctrl.runAdsAsync({ 'x-actor': 'admin' }, {
      routeId: 'tt-neg-rt', connectionId: conn.id, baseUrl: loopbackBase, executionMode: 'offline_fixture',
      enforceGrantMetering: true, taskKind: 'lead_task', pageId: 'tt-page-1', workerId: 'w-neg-cat',
    })).rejects.toMatchObject({ status: 403, response: { code: 'GRANT_DATA_CATEGORY_MISMATCH' } });

    // B-02: FAILED async report sets job status='failed' and releases lease (never completed!)
    const failServer = http.createServer((req, res) => {
      if (req.method === 'POST') { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ report_run_id: 'meta-fail-1' })); return; }
      res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ async_status: 'Job Failed' }));
    });
    await new Promise<void>((r) => failServer.listen(0, '127.0.0.1', r));
    const failBase = `http://127.0.0.1:${(failServer.address() as AddressInfo).port}`;
    try {
      const failedRun = await ctrl.runAdsAsync({ 'x-actor': 'admin' }, {
        routeId: 'meta-async-rt', connectionId: conn.id, baseUrl: failBase, executionMode: 'offline_fixture',
        partitionStart: '2026-12-16', partitionEnd: '2026-12-16', accountTimezone: 'Asia/Ho_Chi_Minh', reportGrain: 'campaign',
        idempotencySalt: 'meta-fail-b02', workerId: 'w-fail-b02',
      });
      expect(failedRun.status).toBe('FAILED');
      const jobsAfter = await acq.listJobs(admin, 20);
      const failedJob = jobsAfter.find((j) => j.jobId === failedRun.jobId);
      expect(failedJob?.status).toBe('failed');
      expect(failedJob?.leaseOwner).toBeNull();
      expect(failedJob?.lastError).toBe('ASYNC_REPORT_FAILED');
    } finally {
      await new Promise<void>((r) => failServer.close(() => r()));
    }
  });
});
