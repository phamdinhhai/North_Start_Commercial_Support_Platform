import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import type { CommercialToolRegistry } from '../../ports/commercial-tool-registry';
import type { ModelProvider } from '../../ports/model-provider';
import { CoreBrainService } from '../../application/assist/core-brain.service';
import { CORE_BRAIN_AGENT_ID } from '../../application/assist/core-brain.helpers';
import { MarketingIntelligenceAgentService } from '../../application/assist/marketing-intelligence-agent.service';
import { DurableAgentRuntimeService } from '../../application/assist/durable-agent-runtime.service';
import { CommercialIntelligenceAgentsService } from '../../application/assist/commercial-intelligence-agents.service';
import { PgDurableAgentRuntimeStore } from './pg-durable-agent-runtime.store';
import { PgCredentialBroker } from '../integration/pg-credential-broker';
import { PgLiveAdsAuthority } from '../integration/pg-live-ads-authority';
import { PgLiveAdsReportingAdapter } from '../integration/pg-live-ads-reporting.adapter';
import { persistCanonicalRow } from '../../application/integration/adaptive-ads-native-helpers';
import { PgSourceIntegrationStore } from '../source-integration/pg-source-integration.store';
import { PgMembershipStore } from '../membership/pg-membership.store';
import { Migrator, loadMigrations } from '../postgres/migrator';
import { PostgresService } from '../postgres/postgres.service';

const suite = process.env.TEST_DATABASE_URL ? describe : describe.skip;

const stubTelemetry = () => Object.freeze({
  providerId: 'w07-test', modelId: 'm1', promptTokens: 5, completionTokens: 5, totalTokens: 10,
  applicationEstimatedBudgetMicroUsd: 1, postCallObservedCostMicroUsd: 1, configuredMaxCostMicroUsd: 100,
  estimatedCostMicroUsd: 1, vendorBillingCapEnforced: false as const, budgetDisclosure: 'test',
  latencyMs: 1, timedOut: false,
});

suite('W07-03 Core Brain Scope Revalidation & W08-03/W08-04 Marketing Intelligence Agent AG-05 + Recovery (PG16)', () => {
  let db: PostgresService;
  const ws = `w07w08-${randomUUID()}`;
  const manager: AuthContext = { workspaceId: ws, userId: 'mgr-1', role: 'manager', isDemo: false };
  const sales: AuthContext = { workspaceId: ws, userId: 'sales-1', role: 'sales', isDemo: false };

  beforeAll(async () => {
    db = new PostgresService({ connectionString: process.env.TEST_DATABASE_URL, max: 6 });
    await new Migrator(db, loadMigrations()).up();
    await db.query('INSERT INTO workspace(id,name) VALUES($1,$1)', [ws]);
  });

  afterAll(async () => {
    await db?.onModuleDestroy();
  });

  it('W07-03: aborts mid-run when actor scope is revoked before tool execution and recovers orphaned PG16 runs', async () => {
    const store = new PgDurableAgentRuntimeStore(db);
    let actorStillAuthorized = true;
    const fakeTools: CommercialToolRegistry = {
      listAuthorizedTools: () => [
        {
          toolId: 'kb.search_approved', version: '1.0', effectClass: 'R0_READ',
          allowedRoles: ['admin', 'manager', 'sales'], description: 'kb',
          maxOutputBytes: 16_384, timeoutMs: 5_000, draftOnly: true, requiresHumanReviewForEffect: true,
        },
      ],
      executeTool: async () => {
        throw new Error('TOOL_MUST_NOT_RUN_AFTER_SCOPE_REVOKE');
      },
    };
    const provider: ModelProvider = {
      providerId: 'w07-test-double',
      isEnabled: () => true,
      generateStructured: async (req) => {
        actorStillAuthorized = false; // Simulate mid-run role/membership revocation right after planning!
        return Object.freeze({
          generationMode: 'MODEL_ASSISTED_TEST_DOUBLE' as const,
          output: req.outputContract.parse({
            goal: 'Search approved KB',
            toolId: 'kb.search_approved',
            toolInput: { query: 'IELTS' },
            completionCriteria: ['Return KB result'],
          }),
          citations: Object.freeze([]),
          telemetry: stubTelemetry(),
          review: 'REQUIRES_HUMAN_REVIEW' as const,
          autoSendForbidden: true as const,
          draftOnly: true as const,
        });
      },
    };

    const brain = new CoreBrainService({
      tools: fakeTools,
      fallbackProvider: provider,
      durableRuntimeStore: store,
      revalidateActorScope: async () => actorStillAuthorized,
    });

    await expect(brain.ask(manager, { question: 'Cho toi xem chinh sach IELTS', maxToolSteps: 1 })).rejects.toThrow(/Actor scope revoked/i);
    const runs = await brain.listRuns(manager, { limit: 10 });
    expect(runs[0]?.status).toBe('failed');
    expect(runs[0]?.errorCode).toBe('FORBIDDEN');

    // Seed an orphaned running Core Brain run and verify recoverInterruptedRuns transitions it cleanly!
    const orphan = await store.createRun({
      workspaceId: ws, agentId: CORE_BRAIN_AGENT_ID, agentVersion: '1.0', triggerKind: 'manual',
      generationMode: 'DETERMINISTIC_RULES', actorUserId: manager.userId, actorRole: manager.role,
      inputSummary: { requestId: 'orphan-1', question: 'Stuck run' }, budgetTokensMax: 0, timeoutMs: 15_000,
    });
    await expect(brain.recoverInterruptedRuns(sales, { staleAfterMs: 0 })).rejects.toThrow();
    const rec = await brain.recoverInterruptedRuns(manager, { staleAfterMs: 0 });
    expect(rec.recoveredRunIds).toContain(orphan.id);
    const after = await store.getRun(ws, orphan.id);
    expect(after?.run.status).toBe('failed');
    expect(after?.run.errorCode).toBe('INTERRUPTED_RUN_RECOVERED');
  });

  it('W08-03/W08-04: runs AG-05 Marketing Intelligence over real PG16 Ads rows with per-currency separation, idempotent proposals, RBAC & stale-run recovery', async () => {
    const grantedAdmin = await new PgMembershipStore(db).grant({
      workspaceId: ws, issuer: 'https://fixture.invalid', subject: `adm-${randomUUID()}`, baseRole: 'admin',
    });
    const admin: AuthContext = { workspaceId: ws, userId: grantedAdmin.userId, role: 'admin', isDemo: false };
    const runtimeStore = new PgDurableAgentRuntimeStore(db);
    const liveAuth = new PgLiveAdsAuthority(db);
    const adsStore = new PgLiveAdsReportingAdapter(db);
    const broker = new PgCredentialBroker(db, randomBytes(32));
    const sourceStore = new PgSourceIntegrationStore(db);
    const metaConn = await sourceStore.createConnection(admin, { provider: 'meta-ads', route: 'meta-ads-live', pageId: 'act_9001' });
    const ttConn = await sourceStore.createConnection(admin, { provider: 'tiktok-ads', route: 'tiktok-ads-live', pageId: 'tt_2002' });
    const metaCred = await broker.store(admin, {
      workspaceId: ws, connectionId: metaConn.id, connectorId: 'meta-system-user-token', resourceId: 'act_9001',
      bundle: { strategy: 'system-user-token', businessId: 'biz_9001', systemUserToken: 'tok-m', scopes: ['ads_read'] },
      allowedCapabilities: ['read', 'sync'], allowedExecutionModes: ['live'],
    });
    const ttCred = await broker.store(admin, {
      workspaceId: ws, connectionId: ttConn.id, connectorId: 'tiktok-ads-oauth', resourceId: 'tt_2002',
      bundle: { strategy: 'oauth2-bundle', accessToken: 'tok-t', tokenType: 'Bearer', expiresAt: '2027-01-01T00:00:00Z', scopes: ['ads.read'] },
      allowedCapabilities: ['read', 'sync'], allowedExecutionModes: ['live'],
    });
    await liveAuth.bindReportingAccount(null, admin, {
      connectionId: metaConn.id, provider: 'meta-ads', connectorId: 'meta-system-user-token',
      accountScope: 'act_9001', credentialVersion: metaCred.credentialVersion, executionMode: 'live',
    });
    await liveAuth.bindReportingAccount(null, admin, {
      connectionId: ttConn.id, provider: 'tiktok-ads', connectorId: 'tiktok-ads-oauth',
      accountScope: 'tt_2002', credentialVersion: ttCred.credentialVersion, executionMode: 'live',
    });

    await persistCanonicalRow(
      adsStore,
      {
        workspaceId: ws, connectionId: metaConn.id, provider: 'meta-ads', advertiserScope: 'act_9001',
        credentialVersion: metaCred.credentialVersion, nativeResourceId: 'act_9001/campaigns/cmp-fatigue-vnd',
        periodStart: '2026-12-01', periodEnd: '2026-12-18', accountTimezone: 'Asia/Ho_Chi_Minh', currency: 'VND',
        units: 'currency_major', queryShape: 'campaign-daily',
        dimensions: { campaignId: 'cmp-fatigue-vnd', campaignName: 'IELTS Fatigue VND' },
        metrics: { spend: 5_000_000, impressions: 25_000, clicks: 100 },
        contextDigest: { source: 'test' }, completeness: 'complete',
      },
      `del-meta-${randomUUID()}`,
      { via: 'test' },
    );
    await persistCanonicalRow(
      adsStore,
      {
        workspaceId: ws, connectionId: ttConn.id, provider: 'tiktok-ads', advertiserScope: 'tt_2002',
        credentialVersion: ttCred.credentialVersion, nativeResourceId: 'tt_2002/campaigns/cmp-partial-usd',
        periodStart: '2026-12-01', periodEnd: '2026-12-18', accountTimezone: 'UTC', currency: 'USD',
        units: 'currency_major', queryShape: 'campaign-daily',
        dimensions: { campaignId: 'cmp-partial-usd', campaignName: 'TikTok Partial USD' },
        metrics: { spend: 420.5, impressions: 12_000, clicks: 240 },
        contextDigest: { source: 'test' }, completeness: 'partial',
      },
      `del-tt-${randomUUID()}`,
      { via: 'test' },
    );

    const marketingAgent = new MarketingIntelligenceAgentService({
      store: runtimeStore,
      adsReader: {
        listRecentObservations: async (workspaceId, limit = 100) => {
          const res = await db.query<any>(
            `SELECT provider, advertiser_scope, native_resource_id, currency, completeness, period_start, period_end, dimensions, metrics
               FROM ads_reporting_observation WHERE workspace_id = $1 ORDER BY period_end DESC, id DESC LIMIT $2`,
            [workspaceId, limit],
          );
          return res.rows.map((r) => ({
            provider: r.provider, accountId: r.advertiser_scope, entityId: r.native_resource_id,
            entityName: typeof r.dimensions?.campaignName === 'string' ? r.dimensions.campaignName : null,
            currency: r.currency, completeness: r.completeness,
            periodStart: r.period_start instanceof Date ? r.period_start.toISOString().slice(0, 10) : String(r.period_start).slice(0, 10),
            periodEnd: r.period_end instanceof Date ? r.period_end.toISOString().slice(0, 10) : String(r.period_end).slice(0, 10),
            spend: Number(r.metrics?.spend ?? 0), impressions: Number(r.metrics?.impressions ?? 0), clicks: Number(r.metrics?.clicks ?? 0), leads: null,
          }));
        },
      },
    });

    // Sales actor MUST be denied (403 FORBIDDEN)
    await expect(marketingAgent.runMarketingIntelligence(sales)).rejects.toThrow(/admin or manager/i);

    // Manager runs AG-05: separates VND & USD strictly, emits 2 non-mutating proposals
    const res1 = await marketingAgent.runMarketingIntelligence(manager, { triggerKey: 'daily-ads-check' });
    expect(res1.run.agentId).toBe('AG-05_MARKETING_INTELLIGENCE');
    expect(res1.run.status).toBe('completed');
    expect(res1.externalPlatformMutated).toBe(false);
    expect(res1.causalAttributionClaimed).toBe(false);
    expect(res1.bucketsByProviderCurrency).toHaveLength(2);
    expect(res1.bucketsByProviderCurrency.find((b) => b.currency === 'VND')?.totalSpend).toBe(5_000_000);
    expect(res1.bucketsByProviderCurrency.find((b) => b.currency === 'USD')?.totalSpend).toBe(420.5);
    expect(res1.proposals).toHaveLength(2);

    // Re-running AG-05 dedups proposals by idempotencyKey without creating duplicate rows!
    await marketingAgent.runMarketingIntelligence(manager, { triggerKey: 'daily-ads-check' });
    const allProposals = await runtimeStore.listProposals(ws, { limit: 50 });
    expect(allProposals.filter((p) => p.agentId === 'AG-05_MARKETING_INTELLIGENCE')).toHaveLength(2);

    // Provider-scoped AG-05 run filters strictly to requested provider!
    const metaOnly = await marketingAgent.runMarketingIntelligence(manager, { triggerKey: 'meta-scoped-check', provider: 'meta-ads' });
    expect(metaOnly.bucketsByProviderCurrency).toHaveLength(1);
    expect(metaOnly.bucketsByProviderCurrency[0]?.provider).toBe('meta-ads');
    expect(metaOnly.bucketsByProviderCurrency[0]?.currency).toBe('VND');

    // W08-04: Recover stale AG-05 run stuck in `running` & verify AgentOps metrics surface AG-05!
    const stuck = await runtimeStore.createRun({
      workspaceId: ws, agentId: 'AG-05_MARKETING_INTELLIGENCE', agentVersion: '1.0', triggerKind: 'scheduled_preview',
      generationMode: 'DETERMINISTIC_RULES', actorUserId: manager.userId, actorRole: manager.role,
      inputSummary: { test: 'stuck' }, budgetTokensMax: 0, timeoutMs: 15_000,
    });
    const recovered = await marketingAgent.recoverInterruptedAgentRuns(manager, { staleAfterMs: 0 });
    expect(recovered.recoveredRunIds).toContain(stuck.id);

    const runtimeSvc = new DurableAgentRuntimeService({
      store: runtimeStore,
      agents: {} as unknown as CommercialIntelligenceAgentsService,
      pilotStore: { leads: async () => ({ items: [], nextCursor: undefined }), load: async () => undefined, save: async () => ({} as never) },
      leadAccessPolicy: { canAccessLead: () => true } as never,
    });
    const catalog = runtimeSvc.listAgentCatalog(manager);
    expect(catalog.some((a) => a.agentId === 'AG-05_MARKETING_INTELLIGENCE')).toBe(true);
    // RBAC & no-fallthrough guard on generic runAgent for AG-05_MARKETING_INTELLIGENCE
    await expect(runtimeSvc.runAgent(sales, 'AG-05_MARKETING_INTELLIGENCE')).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });
    await expect(runtimeSvc.runAgent(manager, 'AG-05_MARKETING_INTELLIGENCE')).rejects.toMatchObject({ code: 'INPUT_INVALID', status: 400 });
    const metrics = await runtimeSvc.getAgentOpsMetrics(manager);
    expect(metrics.totalRuns).toBeGreaterThanOrEqual(3);
    expect(metrics.proposalsByStatus.pending_review).toBe(2);

    // I-08 regression: null-only Ads metric bucket MUST preserve null (UNKNOWN), never coerce to 0!
    const nullOnlyAgent = new MarketingIntelligenceAgentService({
      store: runtimeStore,
      adsReader: {
        listRecentObservations: async () => [{
          provider: 'meta-ads', accountId: 'act_null_only', entityLevel: 'campaign',
          entityId: 'cmp_null', entityName: 'Null Metrics Campaign', currency: 'VND', completeness: 'partial',
          periodStart: '2026-12-15', periodEnd: '2026-12-15',
          spend: null, impressions: null, clicks: null, leads: null,
        }],
      },
    });
    const nullRes = await nullOnlyAgent.runMarketingIntelligence(manager, { triggerKey: 'null-only-i08' });
    expect(nullRes.bucketsByProviderCurrency).toHaveLength(1);
    expect(nullRes.bucketsByProviderCurrency[0]).toMatchObject({
      provider: 'meta-ads', currency: 'VND', totalSpend: null, totalImpressions: null, totalClicks: null, weightedCtrPct: null,
    });
  });
});
