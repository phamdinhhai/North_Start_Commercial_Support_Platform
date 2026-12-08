import { randomBytes } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import { InMemoryConnectorCheckpointStore } from '../../ports/connector-destination';
import type { SourceConnection, SourceObservation, SourceReceipt } from '../../ports/source-observation';
import { SourceIntegrationService } from '../source-integration/source-integration.service';
import { AesGcmCredentialBroker } from './aes-gcm-credential-broker';
import type { MetaGraphHttpFetcher } from './meta-system-user-connector.service';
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
      'https://graph.facebook.com/v21.0/109876543210987/leadgen_forms?fields=id%2Cname%2Cstatus&limit=1',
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
});
