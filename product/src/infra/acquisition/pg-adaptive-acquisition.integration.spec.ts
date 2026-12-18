import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomBytes, randomUUID } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import { Migrator, loadMigrations } from '../postgres/migrator';
import { PostgresService } from '../postgres/postgres.service';
import { PgCredentialBroker } from '../integration/pg-credential-broker';
import { PgMembershipStore } from '../membership/pg-membership.store';
import { PgSourceIntegrationStore } from '../source-integration/pg-source-integration.store';
import { PgAdaptiveAcquisitionStore } from './pg-adaptive-acquisition.store';
import { PgCrossRouteReconcilerStore } from './pg-cross-route-reconciler.store';

const suite = process.env.TEST_DATABASE_URL ? describe : describe.skip;

suite('Durable PostgreSQL Adaptive Acquisition Runtime & Revision-Aware Reconciliation (§2/§3/§4)', () => {
  let dbA: PostgresService;
  let dbB: PostgresService;
  let ctx: AuthContext = {
    workspaceId: `adapt-pg-${randomUUID()}`,
    userId: 'adapt-pg-admin',
    role: 'admin',
    isDemo: false,
  };

  beforeAll(async () => {
    dbA = new PostgresService({ connectionString: process.env.TEST_DATABASE_URL });
    dbB = new PostgresService({ connectionString: process.env.TEST_DATABASE_URL });
    await new Migrator(dbA, loadMigrations()).up();
    await dbA.query('INSERT INTO workspace(id,name) VALUES($1,$1)', [ctx.workspaceId]);
    const member = await new PgMembershipStore(dbA).grant({
      workspaceId: ctx.workspaceId,
      issuer: 'https://fixture.invalid',
      subject: 'adapt-pg-admin',
      baseRole: 'admin',
    });
    ctx = { ...ctx, userId: member.userId };
  });

  afterAll(async () => {
    await dbA?.onModuleDestroy();
    await dbB?.onModuleDestroy();
  });

  it('proves fencing tokens, multi-pool lease race, full restart recovery, dispatch-time credential revalidation, backpressure recovery, cancellation & terminal immutability (§3)', async () => {
    let clockMs = Date.parse('2026-12-18T02:00:00.000Z');
    const now = () => new Date(clockMs);

    const sourceStore = new PgSourceIntegrationStore(dbA);
    const broker = new PgCredentialBroker(dbA, randomBytes(32));
    const conn = await sourceStore.createConnection(ctx, { provider: 'pancake', route: 'pancake-synthetic', pageId: 'pg-durable-1' });
    await broker.store(ctx, {
      workspaceId: ctx.workspaceId,
      connectionId: conn.id,
      connectorId: 'pancake-page-token-api',
      resourceId: 'pg-durable-1',
      bundle: { strategy: 'page-access-token', pageId: 'pg-durable-1', pageAccessToken: 'tok_secret_123456', baseUrl: 'http://127.0.0.1:49999' },
      allowedCapabilities: ['read', 'sync'],
      allowedExecutionModes: ['synthetic'],
    });

    const storeA = new PgAdaptiveAcquisitionStore(dbA, now, 1); // max 1 active job -> exercises backpressure!
    const storeB = new PgAdaptiveAcquisitionStore(dbB, now, 1); // independent second pool/worker process!

    await storeA.upsertRoute(ctx, {
      routeId: 'pk-rest:pg-durable-1',
      connectionId: conn.id,
      provider: 'pancake',
      accountOrResource: 'pg-durable-1',
      objectType: 'conversation_message',
      routeFamily: 'official_rest_sdk_mcp',
      acquisitionModes: ['backfill', 'reconciliation'],
      fieldCoverage: ['conversationId', 'messageId', 'occurredAt', 'utterance'],
      allowedScope: ['messages.read'],
      authorizationGrantRef: null,
      credentialId: conn.id,
      qualificationState: 'QUALIFIED_OFFLINE',
      freshnessTargetMinutes: 15,
      retentionPolicy: 'immutable_365d',
      costEstimate: 'low_api_quota',
      rateLimitBehavior: 'backoff',
      replaySupport: 'cursor',
      authorityPrecedence: 1,
      contentPrivacyBoundary: 'full_authorized_content',
      lastSuccessAt: null,
      lastFailureReason: null,
      unavailableReason: null,
    });

    // Live execution MUST fail closed on QUALIFIED_OFFLINE route (route alone never grants live auth!)
    await expect(
      storeA.enqueueJob(ctx, {
        routeId: 'pk-rest:pg-durable-1',
        mode: 'backfill',
        requiredScopes: ['messages.read'],
        executionMode: 'live_authorized',
        requestedBy: 'ai_agent_proposal',
      }),
    ).rejects.toMatchObject({ code: 'CREDENTIAL_LIVE_MODE_DENIED', status: 403 });

    // Enqueue job1 (queued) and job2 (backpressure_deferred because maxActive=1!)
    const e1 = await storeA.enqueueJob(ctx, {
      routeId: 'pk-rest:pg-durable-1',
      mode: 'backfill',
      requiredScopes: ['messages.read'],
      executionMode: 'offline_fixture',
      requestedBy: 'human_operator',
      partitionStart: '2026-12-10',
      partitionEnd: '2026-12-11',
    });
    expect(e1.job.status).toBe('queued');
    const e2 = await storeA.enqueueJob(ctx, {
      routeId: 'pk-rest:pg-durable-1',
      mode: 'reconciliation',
      requiredScopes: ['messages.read'],
      executionMode: 'offline_fixture',
      requestedBy: 'ai_agent_proposal',
      partitionStart: '2026-12-12',
      partitionEnd: '2026-12-12',
    });
    expect(e2.job.status).toBe('backpressure_deferred');

    // Concurrent multi-pool lease race on job1 -> EXACTLY 1 worker wins fencing_token = 1!
    const race = await Promise.allSettled([
      storeA.claimLease(ctx, e1.job.jobId, 'worker-A', { ttlSeconds: 30 }),
      storeB.claimLease(ctx, e1.job.jobId, 'worker-B', { ttlSeconds: 30 }),
    ]);
    const winner = race.find((r) => r.status === 'fulfilled') as PromiseFulfilledResult<Awaited<ReturnType<typeof storeA.claimLease>>>;
    const loser = race.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect(winner.value.fencingToken).toBe(1);
    expect(loser.reason).toMatchObject({ code: 'LEASE_HELD', status: 409 });

    // Winner advances checkpoint to batch-1 cursor
    const cp1 = await storeA.advanceCheckpoint(ctx, {
      jobId: e1.job.jobId,
      workerId: winner.value.leaseOwner!,
      fencingToken: 1,
      cursor: 'page:1:offset:50',
      nextStatus: 'running',
    });
    expect(cp1.checkpointCursor).toBe('page:1:offset:50');

    // Simulate process crash & full restart with a BRAND NEW PostgresService instance after lease expires!
    clockMs += 35_000;
    const restartedDb = new PostgresService({ connectionString: process.env.TEST_DATABASE_URL });
    try {
      const restartedStore = new PgAdaptiveAcquisitionStore(restartedDb, now, 1);

      // Stale worker attempting to advance checkpoint after lease expiry MUST fail with LEASE_EXPIRED
      await expect(
        restartedStore.advanceCheckpoint(ctx, {
          jobId: e1.job.jobId,
          workerId: winner.value.leaseOwner!,
          fencingToken: 1,
          cursor: 'page:2:stale',
          nextStatus: 'completed',
        }),
      ).rejects.toMatchObject({ code: 'LEASE_EXPIRED', status: 409 });

      // Crash recovery re-queues job preserving exact checkpoint cursor!
      const recovered = await restartedStore.recoverExpiredLeases(ctx);
      expect(recovered).toHaveLength(1);
      expect(recovered[0]?.status).toBe('queued');
      expect(recovered[0]?.checkpointCursor).toBe('page:1:offset:50');

      // New worker claims lease -> monotonic fencingToken increments to 2
      const reclaimed = await restartedStore.claimLease(ctx, e1.job.jobId, 'worker-restarted', { ttlSeconds: 60 });
      expect(reclaimed.fencingToken).toBe(2);
      expect(reclaimed.attemptCount).toBe(2);

      // Old worker with stale fencingToken=1 is rejected even while lease is active
      await expect(
        restartedStore.advanceCheckpoint(ctx, {
          jobId: e1.job.jobId,
          workerId: winner.value.leaseOwner!,
          fencingToken: 1,
          cursor: 'bad',
          nextStatus: 'completed',
        }),
      ).rejects.toMatchObject({ code: 'STALE_FENCING_TOKEN', status: 409 });

      // New worker completes job with durable connector execution receipt
      const done = await restartedStore.advanceCheckpoint(ctx, {
        jobId: e1.job.jobId,
        workerId: 'worker-restarted',
        fencingToken: 2,
        cursor: 'page:2:offset:100',
        nextStatus: 'completed',
        executionReceipt: { connector: 'pancake-page-token-api', pagesProcessed: 2, receiptsAdmitted: 100 },
      });
      expect(done.status).toBe('completed');
      expect(done.executionReceipt).toMatchObject({ pagesProcessed: 2, receiptsAdmitted: 100 });

      // Terminal-state protection: completed job CANNOT be cancelled or leased again
      await expect(restartedStore.cancelJob(ctx, e1.job.jobId)).rejects.toMatchObject({ code: 'JOB_TERMINAL', status: 409 });
      await expect(restartedStore.claimLease(ctx, e1.job.jobId, 'worker-x')).rejects.toMatchObject({ code: 'JOB_TERMINAL', status: 409 });

      // Backpressure recovery promotes deferred job2 -> queued!
      const promoted = await restartedStore.promoteBackpressureDeferred(ctx);
      expect(promoted.map((j) => j.jobId)).toEqual([e2.job.jobId]);
      expect(promoted[0]?.status).toBe('queued');

      // Dispatch-time credential revocation check: revoking credential denies job2 at claimLease!
      await broker.revoke(ctx, conn.id);
      await expect(restartedStore.claimLease(ctx, e2.job.jobId, 'worker-restarted')).rejects.toMatchObject({
        code: 'CREDENTIAL_REVOKED',
        status: 403,
      });
      expect((await restartedStore.getJob(ctx, e2.job.jobId)).status).toBe('denied');
    } finally {
      await restartedDb.onModuleDestroy();
    }
  });

  it('proves all 8 §4 revision-aware cross-route cases on PostgreSQL including equal-precedence Ads revisions, late older deliveries, deletions, explicit nulls & append-only receipts', async () => {
    const recA = new PgCrossRouteReconcilerStore(dbA, () => new Date('2026-12-18T03:00:00.000Z'));
    const recB = new PgCrossRouteReconcilerStore(dbB, () => new Date('2026-12-18T03:00:00.000Z'));

    // 1. Initial Meta Ads observation (day 2026-12-15, snapshot T1: spend=100000, conversions=2, campaignStatus=ACTIVE)
    const r1 = await recA.ingest(ctx, {
      routeId: 'meta-rest:act_1', routeFamily: 'official_rest_sdk_mcp', authorityPrecedence: 1,
      provider: 'meta-ads', accountOrResource: 'act_1', objectType: 'ads_reporting_observation',
      nativeKey: 'act_1/campaigns/cmp-rev:2026-12-15:VND', partitionDay: '2026-12-15',
      occurredAt: '2026-12-15T00:00:00.000Z', effectiveAt: '2026-12-16T01:00:00.000Z', sourceVersion: '1',
      fields: { spend: 100000, conversions: 2, campaignStatus: 'ACTIVE', note: 'initial' },
    });
    expect(r1.disposition).toBe('admitted');

    // 2. Concurrent exact duplicate across two pools -> exact_duplicate, zero corruption
    const dupRace = await Promise.all([
      recA.ingest(ctx, {
        routeId: 'meta-rest:act_1', routeFamily: 'official_rest_sdk_mcp', authorityPrecedence: 1,
        provider: 'meta-ads', accountOrResource: 'act_1', objectType: 'ads_reporting_observation',
        nativeKey: 'act_1/campaigns/cmp-rev:2026-12-15:VND', partitionDay: '2026-12-15',
        occurredAt: '2026-12-15T00:00:00.000Z', effectiveAt: '2026-12-16T01:00:00.000Z', sourceVersion: '1',
        fields: { spend: 100000, conversions: 2, campaignStatus: 'ACTIVE' },
      }),
      recB.ingest(ctx, {
        routeId: 'meta-csv:act_1', routeFamily: 'native_bulk_scheduled_export', authorityPrecedence: 2,
        provider: 'meta-ads', accountOrResource: 'act_1', objectType: 'ads_reporting_observation',
        nativeKey: 'act_1/campaigns/cmp-rev:2026-12-15:VND', partitionDay: '2026-12-15',
        occurredAt: '2026-12-15T00:00:00.000Z', effectiveAt: '2026-12-16T01:00:00.000Z', sourceVersion: '1',
        fields: { spend: 100000, campaignName: 'IELTS Spring' }, // complementary campaignName!
      }),
    ]);
    expect(dupRace.map((x) => x.disposition).sort()).toEqual(['complementary_enriched', 'exact_duplicate']);

    // 3. NEW authoritative revision at EQUAL precedence (sourceVersion='2', later effectiveAt):
    //    revised Ads spend (125000), revised conversions (5), campaignStatus -> PAUSED, explicit null on note, __UNKNOWN__ ignored!
    const rRev = await recA.ingest(ctx, {
      routeId: 'meta-rest:act_1', routeFamily: 'official_rest_sdk_mcp', authorityPrecedence: 1,
      provider: 'meta-ads', accountOrResource: 'act_1', objectType: 'ads_reporting_observation',
      nativeKey: 'act_1/campaigns/cmp-rev:2026-12-15:VND', partitionDay: '2026-12-15',
      occurredAt: '2026-12-15T00:00:00.000Z', effectiveAt: '2026-12-17T06:00:00.000Z', sourceVersion: '2',
      fields: { spend: 125000, conversions: 5, campaignStatus: 'PAUSED', note: null, campaignName: '__UNKNOWN__' },
    });
    expect(rRev.disposition).toBe('authoritative_revision');
    expect(rRev.record.resolvedFields).toMatchObject({
      spend: 125000,
      conversions: 5,
      campaignStatus: 'PAUSED',
      note: null,
      campaignName: 'IELTS Spring', // __UNKNOWN__ never wiped known campaignName!
    });
    expect(rRev.record.fieldProvenance.note?.isExplicitNull).toBe(true);

    // 4. Late older observation (sourceVersion='1') MUST NOT regress spend back to 100000!
    const rLate = await recB.ingest(ctx, {
      routeId: 'meta-rest:act_1', routeFamily: 'official_rest_sdk_mcp', authorityPrecedence: 1,
      provider: 'meta-ads', accountOrResource: 'act_1', objectType: 'ads_reporting_observation',
      nativeKey: 'act_1/campaigns/cmp-rev:2026-12-15:VND', partitionDay: '2026-12-15',
      occurredAt: '2026-12-15T00:00:00.000Z', effectiveAt: '2026-12-16T01:00:00.000Z', sourceVersion: '1',
      fields: { spend: 100000 },
    });
    expect(rLate.disposition).toBe('late_older_ignored');
    expect(rLate.record.resolvedFields.spend).toBe(125000);

    // 5. Genuine conflict at SAME snapshot version ('2') from CSV export (precedence 2 disagrees: spend=130000) -> CONFLICT_VISIBLE!
    const rConflict = await recB.ingest(ctx, {
      routeId: 'meta-csv:act_1', routeFamily: 'native_bulk_scheduled_export', authorityPrecedence: 2,
      provider: 'meta-ads', accountOrResource: 'act_1', objectType: 'ads_reporting_observation',
      nativeKey: 'act_1/campaigns/cmp-rev:2026-12-15:VND', partitionDay: '2026-12-15',
      occurredAt: '2026-12-15T00:00:00.000Z', effectiveAt: '2026-12-17T06:00:00.000Z', sourceVersion: '2',
      fields: { spend: 130000 },
    });
    expect(rConflict.disposition).toBe('conflict_visible');
    expect(rConflict.record.hasVisibleConflict).toBe(true);
    expect(rConflict.record.resolvedFields.spend).toBe(125000);
    expect(rConflict.record.conflicts[0]).toMatchObject({ field: 'spend', conflictingValue: 130000, status: 'CONFLICT_VISIBLE' });

    // 6. Pancake conversation tag update + deleted message lifecycle event
    await recA.ingest(ctx, {
      routeId: 'pancake-rest:pg-1', routeFamily: 'official_rest_sdk_mcp', authorityPrecedence: 1,
      provider: 'pancake', accountOrResource: 'pg-1', objectType: 'conversation_message',
      nativeKey: 'conv-1:msg-9', partitionDay: '2026-12-17',
      occurredAt: '2026-12-17T10:00:00.000Z', effectiveAt: '2026-12-17T10:00:00.000Z', sourceVersion: '1',
      fields: { utterance: 'Tin gốc', tags: 'Quan tâm' },
    });
    const rTagUpd = await recA.ingest(ctx, {
      routeId: 'pancake-rest:pg-1', routeFamily: 'official_rest_sdk_mcp', authorityPrecedence: 1,
      provider: 'pancake', accountOrResource: 'pg-1', objectType: 'conversation_message',
      nativeKey: 'conv-1:msg-9', partitionDay: '2026-12-17',
      occurredAt: '2026-12-17T10:00:00.000Z', effectiveAt: '2026-12-17T10:05:00.000Z', sourceVersion: '2',
      fields: { tags: 'Quan tâm,Đã báo giá' },
    });
    expect(rTagUpd.disposition).toBe('authoritative_revision');
    expect(rTagUpd.record.resolvedFields.tags).toBe('Quan tâm,Đã báo giá');

    const rDel = await recA.ingest(ctx, {
      routeId: 'pancake-webhook:pg-1', routeFamily: 'provider_webhook_push', authorityPrecedence: 2,
      provider: 'pancake', accountOrResource: 'pg-1', objectType: 'conversation_message',
      nativeKey: 'conv-1:msg-9', partitionDay: '2026-12-17',
      occurredAt: '2026-12-17T10:00:00.000Z', effectiveAt: '2026-12-17T10:10:00.000Z', sourceVersion: '3',
      lifecycleAction: 'delete',
      fields: {},
    });
    expect(rDel.disposition).toBe('deleted_or_revoked');
    expect(rDel.record.lifecycleState).toBe('deleted');
    expect(await recA.countReceipts(ctx, rDel.record.canonicalKey)).toBe(3);

    // 7. Append-only DB trigger prevents UPDATE or DELETE on adaptive_route_receipt (I-05 / I-12)
    await expect(dbA.query('DELETE FROM adaptive_route_receipt WHERE workspace_id=$1', [ctx.workspaceId])).rejects.toThrow(/append-only/);
  });
});
