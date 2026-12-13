import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AdsConnectorDestinationBridge } from '../../application/integration/ads-connector-destination.bridge';
import { UniversalMcpSyncHandler, UniversalRemoteMcpService } from '../../application/integration/universal-remote-mcp.service';
import type { AuthContext } from '../../ports/auth';
import type { SystemUserTokenBundle } from '../../ports/connector-credential-bundle';
import { PgAdsMcpAuthority } from '../mcp/pg-ads-mcp-authority';
import { PgMembershipStore } from '../membership/pg-membership.store';
import { Migrator, loadMigrations } from '../postgres/migrator';
import { PostgresService } from '../postgres/postgres.service';
import { PgSourceIntegrationStore } from '../source-integration/pg-source-integration.store';
import { PgCredentialBroker } from './pg-credential-broker';
import { PgLiveAdsAuthority } from './pg-live-ads-authority';
import { PgLiveAdsReportingAdapter } from './pg-live-ads-reporting.adapter';
import { PgAdsReportingStore } from '../postgres/pg-ads-reporting.store';
import { PgConnectorCheckpointStore } from '../sync/pg-connector-checkpoint.store';

const suite = process.env.TEST_DATABASE_URL ? describe : describe.skip;

suite('PgLiveAdsAuthority PostgreSQL integration (migration 043)', () => {
  const workspaceId = `live-ads-int-${randomUUID()}`;
  const key = randomBytes(32);
  let db: PostgresService;
  let broker: PgCredentialBroker;
  let source: PgSourceIntegrationStore;
  let authority: PgLiveAdsAuthority;
  let mcpAuthority: PgAdsMcpAuthority;
  let adminCtx: AuthContext;

  beforeAll(async () => {
    db = new PostgresService({ connectionString: process.env.TEST_DATABASE_URL });
    await new Migrator(db, loadMigrations()).up();
    await db.query('INSERT INTO workspace (id, name) VALUES ($1, $1)', [workspaceId]);
    const members = new PgMembershipStore(db);
    const admin = await members.grant({
      workspaceId,
      issuer: 'https://fixture.invalid',
      subject: 'live-ads-admin',
      baseRole: 'admin',
    });
    adminCtx = { workspaceId, userId: admin.userId, role: 'admin', isDemo: false };
    source = new PgSourceIntegrationStore(db);
    broker = new PgCredentialBroker(db, key);
    authority = new PgLiveAdsAuthority(db);
    mcpAuthority = new PgAdsMcpAuthority(db);
  });

  afterAll(async () => {
    await db?.onModuleDestroy();
  });

  it('admits a bounded Meta MCP campaign report, deduplicates replay and fences an invalid report', async () => {
    const accountId = 'act_77029';
    const checkpoints = new PgConnectorCheckpointStore(db);
    const reports = new PgLiveAdsReportingAdapter(db);
    const destination = new AdsConnectorDestinationBridge(reports, checkpoints);
    const now = () => Date.parse('2026-12-10T18:00:00Z');
    let accountOnReport = accountId;
    let amount = '31.42';
    let cursor: string | undefined;
    const mcpCalls: string[] = [];
    const service = new UniversalRemoteMcpService({
      source: {
        createConnection: (ctx, input) => source.createConnection(ctx, input),
        connection: async (ctx, id) => {
          const found = await source.getConnection(ctx.workspaceId, id);
          if (!found) throw new Error('Fixture connection unavailable');
          return found;
        },
        revokeConnection: (ctx, id) => source.revokeConnection(ctx, id),
      },
      broker, now, adsDestination: destination,
      adsBindingRecorder: {
        bindReportingAccount: (ctx, input) => authority.bindReportingAccount(db, ctx, input),
        revokeBinding: (ctx, id) => authority.revokeBinding(ctx, id),
      },
      resolveRuntime: () => ({ deploymentMode: 'test', providerExecutionMode: 'synthetic', liveProvidersAuthorized: false }),
      mcpCaller: async ({ method, params }) => {
        if (method === 'tools/list') return { tools: [{ name: 'ads_get_ad_accounts' }, { name: 'ads_get_ad_entities' }] };
        const name = String(params.name);
        mcpCalls.push(name);
        if (name === 'ads_get_ad_accounts') return { structuredContent: { ad_accounts: [{
          id: accountId, name: 'Test account', currency: 'USD', timezone_name: 'Asia/Ho_Chi_Minh', is_queryable: true,
        }] } };
        expect(name).toBe('ads_get_ad_entities');
        expect(params.arguments).toMatchObject({
          ad_account_id: accountId, level: 'campaign', time_increment: '1',
          time_range: JSON.stringify({ since: '2026-12-10', until: '2026-12-10' }),
        });
        return { structuredContent: {
          ad_entities: JSON.stringify([{
            id: '991', name: 'Synthetic campaign', account_id: accountOnReport, date_start: '2026-12-10',
            date_stop: '2026-12-10', amount_spent: { value: amount, unit: 'USD' }, impressions: 7, clicks: 0,
          }]),
          ...(cursor ? { next_cursor: cursor } : {}),
        } };
      },
    });
    const setup = { endpointUrl: 'http://127.0.0.1:3899/mcp', token: 'meta-fixture-token-197', resourceId: accountId };
    await expect(service.connect(adminCtx, 'meta-ads-mcp', { ...setup, resourceId: 'act_77030' }))
      .rejects.toMatchObject({ code: 'OAUTH_RESOURCE_NOT_AUTHORIZED' });
    const connected = await service.connect(adminCtx, 'meta-ads-mcp', setup);
    const connection = await source.getConnection(adminCtx.workspaceId, connected.connectionId);
    expect(connection).not.toBeNull();
    const handler = new UniversalMcpSyncHandler('meta-ads-mcp', service, broker);
    await expect(handler.execute(adminCtx, connection!)).resolves.toMatchObject({
      state: 'COMPLETED', counts: { recordsAcquired: 1, recordsPersisted: 1, newlyAdmitted: 1, duplicates: 0 },
    });
    await expect(handler.execute(adminCtx, connection!)).resolves.toMatchObject({
      state: 'COMPLETED', counts: { recordsPersisted: 1, newlyAdmitted: 0, duplicates: 1 },
    });
    amount = '32.75';
    await expect(handler.execute(adminCtx, connection!)).resolves.toMatchObject({ state: 'COMPLETED' });
    const readStore = new PgAdsReportingStore(db);
    expect(await readStore.list(workspaceId, { provider: 'meta-ads' })).toMatchObject([{
      connectionId: connection!.id, periodStart: '2026-12-10', currency: 'USD', revision: 1,
      latestMetrics: { spend: 32.75, impressions: 7, clicks: 0 },
    }]);
    const checkpoint = { workspaceId, connectionId: connection!.id, connectorId: 'meta-ads-mcp', resourceScope: accountId };
    const before = await checkpoints.getCheckpoint(checkpoint);
    accountOnReport = 'act_77030';
    await expect(handler.execute(adminCtx, connection!)).rejects.toMatchObject({ code: 'SYNC_UNAVAILABLE' });
    accountOnReport = accountId;
    cursor = 'repeat-campaign';
    await expect(handler.execute(adminCtx, connection!)).rejects.toMatchObject({ code: 'SYNC_UNAVAILABLE' });
    expect((await checkpoints.getCheckpoint(checkpoint))?.cursorWatermark).toBe(before?.cursorWatermark);
    const callsBeforeRevoke = mcpCalls.length;
    await broker.revoke(adminCtx, connected.connectionId);
    await expect(handler.execute(adminCtx, connection!)).rejects.toMatchObject({ code: 'REAUTHORIZATION_REQUIRED' });
    expect(mcpCalls.length).toBe(callsBeforeRevoke);
  });

  it('binds live Meta Ads account via connector_credential, enforces version fence, resolves via PgAdsMcpAuthority, and revokes cleanly', async () => {
    const conn = await source.createConnection(adminCtx, {
      provider: 'meta-ads',
      route: 'meta-ads-live',
      pageId: 'act_5550001',
    });
    const secretV1 = 'EAA_pg_live_ads_secret_v1_0123456789';
    const secretV2 = 'EAA_pg_live_ads_secret_v2_9876543210';
    const bundleV1: SystemUserTokenBundle = {
      strategy: 'system-user-token',
      systemUserToken: secretV1,
      businessId: 'biz-555',
      scopes: ['ads_read'],
    };

    const stored = await broker.store(adminCtx, {
      workspaceId,
      connectionId: conn.id,
      connectorId: 'meta-system-user-token',
      resourceId: 'act_5550001',
      bundle: bundleV1,
      allowedCapabilities: ['read', 'validate', 'sync'],
      allowedExecutionModes: ['live'],
    });
    expect(stored.credentialVersion).toBe(1);

    const bound = await authority.bindReportingAccount(db, adminCtx, {
      connectionId: conn.id,
      provider: 'meta-ads',
      connectorId: 'meta-system-user-token',
      accountScope: 'act_5550001',
      credentialVersion: 1,
      executionMode: 'live',
    });
    expect(bound.status).toBe('active');
    expect(bound.credentialVersion).toBe(1);

    // Live secrets never enter synthetic_provider_credential
    const synthCreds = await db.query(
      'SELECT 1 FROM synthetic_provider_credential WHERE workspace_id = $1 AND connection_id = $2::uuid',
      [workspaceId, conn.id],
    );
    expect(synthCreds.rowCount).toBe(0);

    // Both PgLiveAdsAuthority and PgAdsMcpAuthority resolve the live binding
    expect(await authority.resolveReportingBinding(workspaceId, conn.id)).toEqual({
      provider: 'meta-ads',
      connectorId: 'meta-system-user-token',
      accountId: 'act_5550001',
      credentialVersion: 1,
      executionMode: 'live',
      purpose: 'acquisition-reporting',
    });
    expect(await mcpAuthority.binding(workspaceId, conn.id)).toEqual({
      provider: 'meta-ads',
      accountId: 'act_5550001',
      credentialVersion: 1,
    });

    // Rotating connector_credential fences out stale v1 binding until updated to v2
    const rotated = await broker.rotate(adminCtx, conn.id, { ...bundleV1, systemUserToken: secretV2 }, 1);
    expect(rotated.credentialVersion).toBe(2);
    expect(await authority.resolveReportingBinding(workspaceId, conn.id)).toBeNull();
    expect(await mcpAuthority.binding(workspaceId, conn.id)).toBeNull();

    await authority.bindReportingAccount(db, adminCtx, {
      connectionId: conn.id,
      provider: 'meta-ads',
      connectorId: 'meta-system-user-token',
      accountScope: 'act_5550001',
      credentialVersion: 2,
      executionMode: 'live',
    });
    expect((await mcpAuthority.binding(workspaceId, conn.id))?.credentialVersion).toBe(2);

    // Revoking binding fails closed and audits without leaking secrets
    const revoked = await authority.revokeBinding(adminCtx, conn.id);
    expect(revoked.status).toBe('revoked');
    expect(await authority.resolveReportingBinding(workspaceId, conn.id)).toBeNull();
    expect(await mcpAuthority.binding(workspaceId, conn.id)).toBeNull();

    const audits = await db.query<{ event_type: string; new_value: unknown }>(
      `SELECT event_type, new_value FROM audit_record
        WHERE entity_type = 'live-ads-provider-binding' AND entity_id = $1 AND workspace_id = $2
        ORDER BY timestamp ASC`,
      [conn.id, workspaceId],
    );
    expect(audits.rows.map((r) => r.event_type)).toEqual([
      'ads.live_binding.active',
      'ads.live_binding.active',
      'ads.live_binding.revoked',
    ]);
    expect(JSON.stringify(audits.rows)).not.toContain(secretV1);
    expect(JSON.stringify(audits.rows)).not.toContain(secretV2);
  });

  it('admits hubspot and pancake-pos-api routes under migration 043 constraints', async () => {
    const hsConn = await source.createConnection(adminCtx, {
      provider: 'hubspot',
      route: 'hubspot-private-app',
      pageId: 'portal-45678901',
    });
    const posConn = await source.createConnection(adminCtx, {
      provider: 'pancake',
      route: 'pancake-pos-api',
      pageId: 'shop-1001',
    });
    expect(hsConn.provider).toBe('hubspot');
    expect(hsConn.route).toBe('hubspot-private-app');
    expect(posConn.provider).toBe('pancake');
    expect(posConn.route).toBe('pancake-pos-api');
  });
});
