import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomBytes, randomUUID } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import { Migrator, loadMigrations } from '../postgres/migrator';
import { PostgresService } from '../postgres/postgres.service';
import { PgCredentialBroker } from '../integration/pg-credential-broker';
import { PgMembershipStore } from '../membership/pg-membership.store';
import { PgSourceIntegrationStore } from '../source-integration/pg-source-integration.store';
import { PgAdaptiveAcquisitionStore } from './pg-adaptive-acquisition.store';
import { PgAdaptiveGovernanceStore } from './pg-adaptive-governance.store';

const suite = process.env.TEST_DATABASE_URL ? describe : describe.skip;

suite('AG-04 Fail-Closed Live Qualification Grants & AG-06 Durable Repair Proposals (PG16)', () => {
  let dbA: PostgresService;
  let dbB: PostgresService;
  let ctx: AuthContext = { workspaceId: `ag04-pg-${randomUUID()}`, userId: 'ag04-admin', role: 'admin', isDemo: false };

  beforeAll(async () => {
    dbA = new PostgresService({ connectionString: process.env.TEST_DATABASE_URL });
    dbB = new PostgresService({ connectionString: process.env.TEST_DATABASE_URL });
    await new Migrator(dbA, loadMigrations()).up();
    await dbA.query('INSERT INTO workspace(id,name) VALUES($1,$1)', [ctx.workspaceId]);
    const member = await new PgMembershipStore(dbA).grant({
      workspaceId: ctx.workspaceId, issuer: 'https://fixture.invalid', subject: 'ag04-admin', baseRole: 'admin',
    });
    ctx = { ...ctx, userId: member.userId };
  });

  afterAll(async () => {
    await dbA?.onModuleDestroy();
    await dbB?.onModuleDestroy();
  });

  it('enforces fail-closed live grants, missing credential denial, bounded qualification separation, concurrent budget exhaustion, kill switch & durable repair proposals', async () => {
    let clockMs = Date.parse('2026-12-18T06:00:00.000Z');
    const now = () => new Date(clockMs);

    const sourceStore = new PgSourceIntegrationStore(dbA);
    const broker = new PgCredentialBroker(dbA, randomBytes(32));
    const govA = new PgAdaptiveGovernanceStore(dbA, now);
    const storeA = new PgAdaptiveAcquisitionStore(dbA, now, 8, govA);
    const storeB = new PgAdaptiveAcquisitionStore(dbB, now, 8, new PgAdaptiveGovernanceStore(dbB, now));

    // Create connection WITHOUT credential first -> MUST fail closed on live!
    const connNoCred = await sourceStore.createConnection(ctx, { provider: 'pancake', route: 'pancake-synthetic', pageId: 'page-no-cred' });
    const fakeGrantUuid = randomUUID();
    await storeA.upsertRoute(ctx, {
      routeId: 'live-no-cred', connectionId: connNoCred.id, provider: 'pancake', accountOrResource: 'page-no-cred',
      objectType: 'conversation_message', routeFamily: 'official_rest_sdk_mcp', acquisitionModes: ['backfill'],
      fieldCoverage: ['messageId'], allowedScope: ['messages.read'], authorizationGrantRef: fakeGrantUuid,
      credentialId: null, qualificationState: 'QUALIFIED_OFFLINE', freshnessTargetMinutes: 15,
      retentionPolicy: 'immutable', costEstimate: 'low_api_quota', rateLimitBehavior: 'backoff', replaySupport: 'cursor',
      authorityPrecedence: 100, contentPrivacyBoundary: 'full_authorized_content', lastSuccessAt: null, lastFailureReason: null, unavailableReason: null,
    });
    await expect(
      storeA.enqueueJob(ctx, { routeId: 'live-no-cred', mode: 'backfill', requiredScopes: ['messages.read'], executionMode: 'live_authorized', requestedBy: 'human_operator' }),
    ).rejects.toMatchObject({ code: 'CREDENTIAL_MISSING_FAIL_CLOSED', status: 403 });

    // Store active live-permitted credential on a real connection
    const connLive = await sourceStore.createConnection(ctx, { provider: 'pancake', route: 'pancake-synthetic', pageId: 'page-live-1' });
    await broker.store(ctx, {
      workspaceId: ctx.workspaceId, connectionId: connLive.id, connectorId: 'pancake-page-token-api', resourceId: 'page-live-1',
      bundle: { strategy: 'page-access-token', pageId: 'page-live-1', pageAccessToken: 'tok_live_test_only', baseUrl: 'http://127.0.0.1:49999' },
      allowedCapabilities: ['read', 'sync'], allowedExecutionModes: ['synthetic', 'live'],
    });

    // 1. Fabricated grant UUID must fail closed!
    await storeA.upsertRoute(ctx, {
      routeId: 'live-qual-route', connectionId: connLive.id, provider: 'pancake', accountOrResource: 'page-live-1',
      objectType: 'conversation_message', routeFamily: 'official_rest_sdk_mcp', acquisitionModes: ['backfill', 'reconciliation'],
      fieldCoverage: ['messageId'], allowedScope: ['messages.read'], authorizationGrantRef: fakeGrantUuid,
      credentialId: connLive.id, qualificationState: 'QUALIFIED_OFFLINE', freshnessTargetMinutes: 15,
      retentionPolicy: 'immutable', costEstimate: 'low_api_quota', rateLimitBehavior: 'backoff', replaySupport: 'cursor',
      authorityPrecedence: 100, contentPrivacyBoundary: 'full_authorized_content', lastSuccessAt: null, lastFailureReason: null, unavailableReason: null,
    });
    await expect(
      storeA.enqueueJob(ctx, { routeId: 'live-qual-route', mode: 'backfill', requiredScopes: ['messages.read'], executionMode: 'live_authorized', requestedBy: 'human_operator' }),
    ).rejects.toMatchObject({ code: 'GRANT_NOT_FOUND_FAIL_CLOSED', status: 403 });

    // 2. operational_read grant on QUALIFIED_OFFLINE route MUST be rejected (prevents enabling operational live before qualification!)
    const opGrant = await govA.createGrant(ctx, {
      provider: 'pancake', accountOrResource: 'page-live-1', grantKind: 'operational_read',
      allowedOperations: ['read'], allowedDataCategories: ['metadata'],
      dateWindowStart: '2026-12-01', dateWindowEnd: '2026-12-17', maxRequests: 10, maxBytes: 1024 * 1024,
      startsAt: '2026-12-18T05:00:00.000Z', expiresAt: '2026-12-18T12:00:00.000Z',
    });
    await storeA.upsertRoute(ctx, {
      routeId: 'live-qual-route', connectionId: connLive.id, provider: 'pancake', accountOrResource: 'page-live-1',
      objectType: 'conversation_message', routeFamily: 'official_rest_sdk_mcp', acquisitionModes: ['backfill', 'reconciliation'],
      fieldCoverage: ['messageId'], allowedScope: ['messages.read'], authorizationGrantRef: opGrant.grantId,
      credentialId: connLive.id, qualificationState: 'QUALIFIED_OFFLINE', freshnessTargetMinutes: 15,
      retentionPolicy: 'immutable', costEstimate: 'low_api_quota', rateLimitBehavior: 'backoff', replaySupport: 'cursor',
      authorityPrecedence: 100, contentPrivacyBoundary: 'full_authorized_content', lastSuccessAt: null, lastFailureReason: null, unavailableReason: null,
    });
    await expect(
      storeA.enqueueJob(ctx, { routeId: 'live-qual-route', mode: 'backfill', requiredScopes: ['messages.read'], executionMode: 'live_authorized', requestedBy: 'human_operator' }),
    ).rejects.toMatchObject({ code: 'ROUTE_NOT_QUALIFIED_LIVE_FOR_OPERATIONAL_READ', status: 403 });

    // 3. bounded_live_qualification grant (maxRequests = 1) IS permitted on QUALIFIED_OFFLINE route, and enforces atomic budget across 2 workers!
    const boundedGrant = await govA.createGrant(ctx, {
      provider: 'pancake', accountOrResource: 'page-live-1', grantKind: 'bounded_live_qualification',
      allowedOperations: ['read'], allowedDataCategories: ['metadata'],
      dateWindowStart: '2026-12-01', dateWindowEnd: '2026-12-17', maxRequests: 1, maxBytes: 100_000,
      startsAt: '2026-12-18T05:00:00.000Z', expiresAt: '2026-12-18T07:00:00.000Z',
    });
    await storeA.upsertRoute(ctx, {
      routeId: 'live-qual-route', connectionId: connLive.id, provider: 'pancake', accountOrResource: 'page-live-1',
      objectType: 'conversation_message', routeFamily: 'official_rest_sdk_mcp', acquisitionModes: ['backfill', 'reconciliation'],
      fieldCoverage: ['messageId'], allowedScope: ['messages.read'], authorizationGrantRef: boundedGrant.grantId,
      credentialId: connLive.id, qualificationState: 'QUALIFIED_OFFLINE', freshnessTargetMinutes: 15,
      retentionPolicy: 'immutable', costEstimate: 'low_api_quota', rateLimitBehavior: 'backoff', replaySupport: 'cursor',
      authorityPrecedence: 100, contentPrivacyBoundary: 'full_authorized_content', lastSuccessAt: null, lastFailureReason: null, unavailableReason: null,
    });

    const j1 = (await storeA.enqueueJob(ctx, {
      routeId: 'live-qual-route', mode: 'backfill', requiredScopes: ['messages.read'],
      executionMode: 'live_authorized', requestedBy: 'human_operator', partitionStart: '2026-12-05', partitionEnd: '2026-12-15', idempotencySalt: 'race-1',
    })).job;
    const j2 = (await storeA.enqueueJob(ctx, {
      routeId: 'live-qual-route', mode: 'backfill', requiredScopes: ['messages.read'],
      executionMode: 'live_authorized', requestedBy: 'human_operator', partitionStart: '2026-12-05', partitionEnd: '2026-12-15', idempotencySalt: 'race-2',
    })).job;

    // Concurrent lease claims across 2 independent PG pools -> exactly 1 succeeds, 1 denied by GRANT_REQUEST_BUDGET_EXHAUSTED!
    const [r1, r2] = await Promise.allSettled([
      storeA.claimLease(ctx, j1.jobId, 'worker-A', { executionMode: 'live_authorized', requiredScopes: ['messages.read'], reserveRequests: 1 }),
      storeB.claimLease(ctx, j2.jobId, 'worker-B', { executionMode: 'live_authorized', requiredScopes: ['messages.read'], reserveRequests: 1 }),
    ]);
    const fulfilled = [r1, r2].filter((r) => r.status === 'fulfilled');
    const rejected = [r1, r2].filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(fulfilled.length).toBe(1);
    expect(rejected.length).toBe(1);
    expect((rejected[0]!.reason as { code?: string }).code).toBe('GRANT_REQUEST_BUDGET_EXHAUSTED');

    // 4. Kill switch blocks even synthetic jobs across fresh pools immediately!
    await govA.setKillSwitch(ctx, 'pancake', true, 'Emergency AG-04 kill-switch drill');
    await expect(
      storeB.enqueueJob(ctx, { routeId: 'live-qual-route', mode: 'backfill', requiredScopes: ['messages.read'], executionMode: 'offline_fixture', requestedBy: 'human_operator', idempotencySalt: 'ks-test' }),
    ).rejects.toMatchObject({ code: 'KILL_SWITCH_ACTIVE', status: 403 });
    await govA.setKillSwitch(ctx, 'pancake', false, 'Cleared');

    // 5. AG-06 Durable repair proposal persists across fresh pool reload -> approve -> dispatch!
    const proposal = await govA.createRepairProposal(ctx, {
      routeId: 'live-qual-route', provider: 'pancake', objectType: 'conversation_message',
      requestedScope: { partitionStart: '2026-12-10', partitionEnd: '2026-12-15', mode: 'reconciliation' },
      evidenceSummary: '1 missing daily partition observed in offline reconciliation', riskLevel: 'low',
    });
    const govReloaded = new PgAdaptiveGovernanceStore(dbB, now);
    const listed = await govReloaded.listRepairProposals(ctx);
    expect(listed.some((p) => p.proposalId === proposal.proposalId && p.status === 'proposed')).toBe(true);
    const approved = await govReloaded.approveRepairProposal(ctx, proposal.proposalId);
    expect(approved.status).toBe('approved');
    expect(approved.approvedBy).toBe(ctx.userId);
  });
});
