import { randomBytes } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import { InMemoryConnectorCheckpointStore } from '../../ports/connector-destination';
import type { SourceConnection, SourceObservation, SourceReceipt } from '../../ports/source-observation';
import { SourceIntegrationService } from '../source-integration/source-integration.service';
import { AesGcmCredentialBroker } from './aes-gcm-credential-broker';
import type { MetaGraphHttpFetcher } from './meta-system-user-connector.service';
import { OAuthAuthorizationFlowService } from './oauth-authorization-flow';
import {
  META_LEAD_ADS_CONNECTOR_ID,
  META_LEAD_ADS_REQUIRED_SCOPES,
  META_MESSENGER_EXCLUDED_SCOPE,
  MetaLeadAdsConnectorService,
  MetaLeadAdsSyncHandler,
  resolveAllowedMetaLeadAdsBaseUrl,
} from './meta-lead-ads-connector.service';

const CONNECTION_ID = '99999999-9999-4999-8999-999999999991';
const PAGE_TOKEN_V1 = 'EAA_meta_page_tok_v1_0123456789';
const PAGE_TOKEN_V2 = 'EAA_meta_page_tok_v2_9876543210';
const SYNTHETIC_URL = 'http://127.0.0.1:49166';
const adminCtx: AuthContext = { workspaceId: 'ws-meta-page', userId: 'u-admin', role: 'admin', isDemo: false };

function makeSource() {
  const connections = new Map<string, SourceConnection>();
  const observations: SourceObservation[] = [];
  const receipts = new Set<string>();
  const service = new SourceIntegrationService(
    {
      async createConnection(ctx, input) {
        const conn: SourceConnection = {
          id: CONNECTION_ID,
          workspaceId: ctx.workspaceId,
          provider: input.provider,
          route: input.route,
          pageId: input.pageId,
          status: 'active',
          health: input.route === 'meta-page-api' ? 'LIVE_READ_ONLY' : 'SYNTHETIC_ONLY',
        };
        connections.set(conn.id, conn);
        return conn;
      },
      async revokeConnection(ctx, id) {
        const c = connections.get(id)!;
        const revoked = { ...c, status: 'revoked' as const };
        connections.set(id, revoked);
        return revoked;
      },
      async listConnections(ws) { return [...connections.values()].filter((c) => c.workspaceId === ws); },
      async getConnection(ws, id) { const c = connections.get(id); return c && c.workspaceId === ws ? c : null; },
      async intake(_ctx, connectionId, obs) {
        const dup = receipts.has(obs.receiptId);
        receipts.add(obs.receiptId);
        if (!dup) observations.push(obs);
        const receipt: SourceReceipt = {
          receiptId: obs.receiptId,
          connectionId,
          leadId: 'lead-meta-1',
          envelopeId: `env-${observations.length}`,
          disposition: dup ? 'receipt_duplicate' : 'stored',
          quarantineReason: null,
          verification: 'UNVERIFIED',
          completeness: 'UNKNOWN',
        };
        return receipt;
      },
      async evidence() { return []; },
    },
    async () => ({}),
    true,
  );
  return { service, connections, observations };
}

describe('MetaLeadAdsConnectorService (§13 / W8-E)', () => {
  it('enforces Meta Graph SSRF allowlist and keeps leads_retrieval distinct from pages_messaging', () => {
    expect(resolveAllowedMetaLeadAdsBaseUrl('live')).toBe('https://graph.facebook.com');
    expect(resolveAllowedMetaLeadAdsBaseUrl('synthetic', SYNTHETIC_URL)).toBe(SYNTHETIC_URL);
    expect(() => resolveAllowedMetaLeadAdsBaseUrl('live', 'https://evil.invalid')).toThrowError();
    expect(() => resolveAllowedMetaLeadAdsBaseUrl('synthetic')).toThrowError();

    expect(META_LEAD_ADS_REQUIRED_SCOPES).toContain('leads_retrieval');
    expect(META_LEAD_ADS_REQUIRED_SCOPES).not.toContain(META_MESSENGER_EXCLUDED_SCOPE);
  });

  it('connects via /{pageId}/leadgen_forms, syncs /{formId}/leads (never /conversations), deduplicates, advances checkpoint, rotates, and revokes', async () => {
    const { service: source, connections, observations } = makeSource();
    const broker = new AesGcmCredentialBroker(randomBytes(32), () => new Date('2026-12-08T01:00:00.000Z'));
    const checkpoints = new InMemoryConnectorCheckpointStore();
    const fetcher = vi.fn<MetaGraphHttpFetcher>(async (url) => {
      expect(url).not.toContain('/conversations');
      const parsed = new URL(url);
      if (parsed.pathname.endsWith('/leadgen_forms')) {
        if (parsed.searchParams.get('limit') === '1') {
          return { status: 200, ok: true, json: async () => ({ data: [{ id: 'form-1', name: 'IELTS Trial', status: 'ACTIVE' }] }) };
        }
        return {
          status: 200,
          ok: true,
          json: async () => ({
            data: [{ id: 'form-1', name: 'IELTS Trial', status: 'ACTIVE', leads_count: 2 }],
          }),
        };
      }
      if (parsed.pathname.endsWith('/form-1/leads')) {
        return {
          status: 200,
          ok: true,
          json: async () => ({
            data: [
              {
                id: 'leadgen-101',
                created_time: '2026-12-08T00:29:00Z',
                ad_id: 'ad-11',
                campaign_id: 'cmp-22',
                field_data: [
                  { name: 'full_name', values: ['Nguyen Lead'] },
                  { name: 'phone_number', values: ['+84901234567'] },
                ],
              },
              {
                id: 'leadgen-102',
                created_time: '2026-12-08T00:35:00Z',
                ad_id: 'ad-11',
                campaign_id: 'cmp-22',
                field_data: [{ name: 'full_name', values: ['Tran Lead'] }],
              },
            ],
          }),
        };
      }
      return { status: 404, ok: false, json: async () => ({}) };
    });

    const service = new MetaLeadAdsConnectorService(
      source,
      broker,
      fetcher,
      () => ({ deploymentMode: 'pilot', providerExecutionMode: 'live', liveProvidersAuthorized: true }),
      () => new Date('2026-12-08T01:00:00.000Z'),
      checkpoints,
    );
    const handler = new MetaLeadAdsSyncHandler(service, broker);

    const connected = await service.validateAndConnect(adminCtx, {
      pageId: '109876543210987',
      pageAccessToken: PAGE_TOKEN_V1,
    });
    expect(fetcher.mock.calls[0][0]).toBe(
      'https://graph.facebook.com/v22.0/109876543210987/leadgen_forms?fields=id%2Cname%2Cstatus&limit=1',
    );
    expect(connected).toMatchObject({
      connectionId: CONNECTION_ID,
      provider: 'meta-page',
      connectorId: META_LEAD_ADS_CONNECTOR_ID,
      authStrategy: 'page-access-token',
      pageId: '109876543210987',
      credentialVersion: 1,
      status: 'active',
      executionMode: 'live',
      requiredScopes: ['leads_retrieval', 'pages_read_engagement'],
    });
    expect(connections.get(CONNECTION_ID)?.route).toBe('meta-page-api');
    expect(JSON.stringify(connected)).not.toContain(PAGE_TOKEN_V1);

    const synced = await service.syncLeadgenForms(adminCtx, CONNECTION_ID, { limit: 10 });
    expect(synced.fetchedForms).toBe(1);
    expect(synced.fetchedLeads).toBe(2);
    expect(synced.acquiredReceipts).toBe(2);
    expect(synced.duplicateReceipts).toBe(0);
    expect(synced.syncOutcome).toBe('persisted_new_records');
    expect(synced.cursorWatermark).toBe('2026-12-08T00:35:00.000Z');
    expect(synced.excludedScopes).toEqual(['pages_messaging']);
    expect(observations[0]).toMatchObject({
      provider: 'meta-page',
      route: 'meta-page-api',
      synthetic: false,
      sourceAuthority: 'authorized_live_api',
      displayName: 'Nguyen Lead',
      native: {
        system: 'meta',
        pageId: '109876543210987',
        conversationId: 'leadgen_form:form-1',
        messageId: 'leadgen:leadgen-101',
      },
      rawPayload: {
        speaker: 'customer',
        original: expect.objectContaining({
          scopeBoundary: 'leads_retrieval',
          excludedScopes: ['pages_messaging'],
          objectType: 'meta_leadgen_submission',
          formId: 'form-1',
          leadId: 'leadgen-101',
        }),
      },
    });

    const cp = await checkpoints.getCheckpoint({
      workspaceId: adminCtx.workspaceId,
      connectionId: CONNECTION_ID,
      connectorId: META_LEAD_ADS_CONNECTOR_ID,
      resourceScope: '109876543210987',
    });
    expect(cp?.cursorWatermark).toBe('2026-12-08T00:35:00.000Z');

    const conn = connections.get(CONNECTION_ID)!;
    expect(await handler.canHandle(adminCtx, conn)).toBe(true);
    const secondOutcome = await handler.execute(adminCtx, conn);
    expect(secondOutcome).toMatchObject({
      connectorId: META_LEAD_ADS_CONNECTOR_ID,
      state: 'COMPLETED',
      syncOutcome: 'replayed_no_new_records',
      counts: expect.objectContaining({ newlyAdmitted: 0, duplicates: 2 }),
      completeness: 'UNKNOWN',
    });

    const rotated = await service.rotateToken(adminCtx, CONNECTION_ID, { pageAccessToken: PAGE_TOKEN_V2, expectedVersion: 1 });
    expect(rotated.credentialVersion).toBe(2);

    const revoked = await service.revoke(adminCtx, CONNECTION_ID);
    expect(revoked.status).toBe('revoked');
  });

  it('syncs cleanly with an OAuth-issued oauth2-bundle from OAuthAuthorizationFlowService (GR02-E-05)', async () => {
    const { service: source, connections, observations } = makeSource();
    const fixedDate = new Date('2026-12-14T02:00:00.000Z');
    const broker = new AesGcmCredentialBroker(randomBytes(32), () => fixedDate);
    const checkpoints = new InMemoryConnectorCheckpointStore();
    const oauthUserToken = 'EAA_meta_oauth_user_token_0123456789';
    const oauthPageToken = 'EAA_meta_oauth_page_token_9876543210';

    const oauthFetcher = vi.fn(async (url: string) => {
      if (url.includes('/oauth/access_token')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ access_token: oauthUserToken, token_type: 'bearer', expires_in: 5184000 }),
        };
      }
      if (url.includes('/me/accounts')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: [{ id: '209876543210111', name: 'North Start Edu Page', access_token: oauthPageToken }],
          }),
        };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    });

    const oauthFlow = new OAuthAuthorizationFlowService({
      env: {
        DEPLOYMENT_MODE: 'pilot',
        PUBLIC_BASE_URL: 'https://pilot.northstart.example',
        OAUTH_META_CLIENT_ID: 'meta-app-id-1',
        OAUTH_META_CLIENT_SECRET: 'meta-app-secret-1',
      },
      fetcher: oauthFetcher,
      now: () => fixedDate.getTime(),
      sourceIntegration: source,
      credentialBroker: broker,
      resolveRuntime: () => ({ deploymentMode: 'pilot', providerExecutionMode: 'live', liveProvidersAuthorized: true }),
    });

    const started = oauthFlow.startAuthorization('meta-lead-ads-oauth', adminCtx);
    const oauthState = new URL(started.authorizeUrl).searchParams.get('state')!;
    const pending = await oauthFlow.handleCallback({
      connectorId: 'meta-lead-ads-oauth',
      code: 'oauth-code-meta-lead',
      state: oauthState,
      actor: adminCtx,
    });
    const discovered = await oauthFlow.discoverGrantResources(adminCtx, pending.grantId);
    expect(discovered.resources).toHaveLength(1);
    const activated = await oauthFlow.activateGrant(adminCtx, pending.grantId, { resourceId: '209876543210111' });
    expect(activated.connectorId).toBe(META_LEAD_ADS_CONNECTOR_ID);

    const inspected = await broker.inspect(adminCtx, activated.connectionId);
    expect(inspected?.authStrategy).toBe('oauth2-bundle');

    const graphFetcher = vi.fn<MetaGraphHttpFetcher>(async (url, init) => {
      expect(init.headers.authorization).toBe(`Bearer ${oauthPageToken}`);
      const parsed = new URL(url);
      if (parsed.pathname.endsWith('/209876543210111/leadgen_forms')) {
        return {
          status: 200,
          ok: true,
          json: async () => ({ data: [{ id: 'form-oauth-1', name: 'OAuth Lead Form', status: 'ACTIVE' }] }),
        };
      }
      if (parsed.pathname.endsWith('/form-oauth-1/leads')) {
        return {
          status: 200,
          ok: true,
          json: async () => ({
            data: [
              {
                id: 'leadgen-oauth-201',
                created_time: '2026-12-14T01:45:00Z',
                field_data: [{ name: 'full_name', values: ['Le OAuth Lead'] }],
              },
            ],
          }),
        };
      }
      return { status: 404, ok: false, json: async () => ({}) };
    });

    const service = new MetaLeadAdsConnectorService(
      source,
      broker,
      graphFetcher,
      () => ({ deploymentMode: 'pilot', providerExecutionMode: 'live', liveProvidersAuthorized: true }),
      () => fixedDate,
      checkpoints,
    );
    const handler = new MetaLeadAdsSyncHandler(service, broker);
    const conn = connections.get(activated.connectionId)!;

    expect(await handler.canHandle(adminCtx, conn)).toBe(true);
    const outcome = await handler.execute(adminCtx, conn);
    expect(outcome).toMatchObject({
      connectorId: META_LEAD_ADS_CONNECTOR_ID,
      state: 'COMPLETED',
      recordsAcquired: 1,
      syncOutcome: 'persisted_new_records',
      cursorWatermark: '2026-12-14T01:45:00.000Z',
      counts: expect.objectContaining({ pagesProcessed: 1, newlyAdmitted: 1, duplicates: 0 }),
    });
    expect(observations).toHaveLength(1);
    expect(observations[0].displayName).toBe('Le OAuth Lead');
    expect(JSON.stringify(outcome)).not.toContain(oauthPageToken);
    expect(JSON.stringify(outcome)).not.toContain(oauthUserToken);
  });

  it('rejects non-Meta-Lead-Ads credential strategies in MetaLeadAdsSyncHandler.canHandle (fail-closed)', async () => {
    const { service: source } = makeSource();
    const broker = new AesGcmCredentialBroker(randomBytes(32));
    const conn = await source.createConnection(adminCtx, {
      provider: 'meta-page',
      route: 'meta-page-synthetic',
      pageId: 'page-other',
    });
    await broker.store(adminCtx, {
      workspaceId: adminCtx.workspaceId,
      connectionId: conn.id,
      connectorId: META_LEAD_ADS_CONNECTOR_ID,
      resourceId: 'page-other',
      bundle: { strategy: 'api-key', apiKey: 'unexpected_api_key_value' },
      allowedCapabilities: ['read', 'validate', 'sync'],
      allowedExecutionModes: ['synthetic'],
    });
    const service = new MetaLeadAdsConnectorService(
      source,
      broker,
      vi.fn<MetaGraphHttpFetcher>(),
      () => ({ deploymentMode: 'test', providerExecutionMode: 'synthetic', liveProvidersAuthorized: false }),
    );
    const handler = new MetaLeadAdsSyncHandler(service, broker);
    expect(await handler.canHandle(adminCtx, conn)).toBe(false);
    await expect(service.syncLeadgenForms(adminCtx, conn.id)).rejects.toMatchObject({
      code: 'TOKEN_VALIDATION_FAILED',
      status: 401,
    });
  });
});
