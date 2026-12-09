import { createServer, type Server } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { ConfiguredHybridFixtureReader } from './fixture-reader';
import { SyntheticProviderOAuthService } from '../../application/provider-credentials/synthetic-provider-oauth.service';
import { TestOnlyProviderCredentialStore } from '../../application/provider-credentials/test-only-credential-store';
import { managedFixtureReadRule, type IntegrationScope } from '../../ports/integration';
import type { FixtureCredentialEntry, FixtureCredentialPersistence, ProviderCredentialMetadata } from '../../ports/provider-credentials';

const servers: Server[] = [];
async function metaEmulator(handler: (req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse) => void) {
  const server = createServer(handler);
  servers.push(server);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  return `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
}

class MemoryCredentialPersistence implements FixtureCredentialPersistence {
  private readonly rows = new Map<string, FixtureCredentialEntry>();
  private readonly active = new Set<string>();
  activate(workspaceId: string, connectionId: string, provider: string, accountId: string) {
    this.active.add(JSON.stringify([workspaceId, connectionId, provider, accountId]));
  }
  async assertActiveConnection(binding: { workspaceId: string; connectionId: string; provider: string; accountId: string }) {
    if (!this.active.has(JSON.stringify([binding.workspaceId, binding.connectionId, binding.provider, binding.accountId]))) {
      throw new Error('CREDENTIAL_SCOPE_MISMATCH');
    }
  }
  async byConnection(workspaceId: string, connectionId: string) {
    return this.rows.get(JSON.stringify([workspaceId, connectionId]));
  }
  async byId(workspaceId: string, credentialId: string) {
    return [...this.rows.values()].find(row => row.workspaceId === workspaceId && row.credentialId === credentialId);
  }
  async save(_actor: unknown, next: FixtureCredentialEntry) {
    this.rows.set(JSON.stringify([next.workspaceId, next.connectionId]), { ...next, scopes: [...next.scopes] });
  }
  async reserveRefresh() { return true; }
  async releaseRefresh() {}
  async revoke(_actor: unknown, credentialId: string): Promise<ProviderCredentialMetadata> {
    const entry = [...this.rows.values()].find(row => row.credentialId === credentialId);
    if (!entry) throw new Error('CREDENTIAL_NOT_FOUND');
    const updated: FixtureCredentialEntry = { ...entry, state: 'REVOKED', revokedAt: new Date().toISOString(), secret: '' };
    this.rows.set(JSON.stringify([entry.workspaceId, entry.connectionId]), updated);
    const { secret: _s, refreshSecret: _r, ...meta } = updated;
    return meta;
  }
}

afterEach(async () => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});

describe('credential-bound Meta Ads managed dispatch and permission separation', () => {
  it('dispatches through managed synthetic OAuth bearer with credentialFence and requested date window', async () => {
    const accessToken = 'oauth-fixture-' + 'm'.repeat(43);
    const seen: Array<{ url: string; auth?: string }> = [];
    const baseUrl = await metaEmulator((req, res) => {
      seen.push({ url: req.url ?? '', auth: req.headers.authorization });
      expect(req.method).toBe('GET');
      expect(req.headers.authorization).toBe(`Bearer ${accessToken}`);
      expect(req.url).not.toContain('access_token=');
      const parsed = new URL(req.url ?? '/', baseUrl);
      expect(parsed.pathname).toBe('/v27.0/act_12345/insights');
      expect(parsed.searchParams.get('time_range')).toBe(JSON.stringify({ since: '2026-12-01', until: '2026-12-05' }));
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({
        data: [{
          account_id: '12345', account_currency: 'USD', campaign_id: 'fixture-42',
          campaign_name: 'Meta Brand Q4', date_start: '2026-12-01', date_stop: '2026-12-05',
          impressions: '120', spend: '34.50',
        }],
      }));
    });

    const scope: IntegrationScope = {
      workspaceId: 'ws', connectionId: 'meta-ads-conn', accountId: 'act_12345',
      providerSurface: 'meta-ads', pageId: 'act_12345', target: { campaignId: 'fixture-42' },
    };
    let verified = 0;
    const reader = new ConfiguredHybridFixtureReader(undefined, {
      endpoint: () => baseUrl,
      owns: value => value.connectionId === 'meta-ads-conn',
      supports: () => true,
      status: async () => ({ state: 'READY', credentialId: 'meta-cred-1', version: 2, expiresAt: '2099-01-01T00:00:00Z', scopes: ['ads_read'] }),
      resolve: async () => ({
        workspaceId: 'ws', connectionId: 'meta-ads-conn', provider: 'meta-ads', accountId: 'act_12345',
        scopes: ['ads_read'], credentialId: 'meta-cred-1', version: 2, secret: accessToken, expiresAt: '2099-01-01T00:00:00Z',
      }),
      verify: async () => { verified++; },
    });

    const result = await reader.read(scope, undefined, {
      periodStart: '2026-12-01', periodEnd: '2026-12-05', accountTimezone: 'Asia/Ho_Chi_Minh', currency: 'USD',
    });
    expect(verified).toBe(1);
    expect(seen).toHaveLength(1);
    expect(result).toMatchObject({
      native: { accountId: 'act_12345', campaignId: 'fixture-42' },
      facts: {
        campaignName: 'Meta Brand Q4',
        dateStart: '2026-12-01',
        dateStop: '2026-12-05',
        impressions: 120,
        spend: '34.50',
        currency: 'USD',
        timezone: 'Asia/Ho_Chi_Minh',
        completeness: 'UNKNOWN',
      },
      credentialFence: { credentialId: 'meta-cred-1', version: 2 },
    });
  });

  it('strictly separates Meta Page, Lead Ads, Messaging, and Meta Ads account permissions', async () => {
    const baseUrl = await metaEmulator((_req, res) => { res.writeHead(200).end('{}'); });
    const admin = { workspaceId: 'ws', userId: 'admin-1', role: 'admin' as const, isDemo: false };
    const token = 'oauth-fixture-' + 'a'.repeat(43);
    const persistence = new MemoryCredentialPersistence();
    const custody = new TestOnlyProviderCredentialStore('test', true, persistence);
    const oauth = new SyntheticProviderOAuthService({
      authorizeUrl: baseUrl + '/authorize',
      redirectUri: baseUrl + '/callback',
      tokenUrl: baseUrl + '/token',
      clientId: 'oauth-fixture-meta-sep',
      metaPageReadBaseUrl: baseUrl + '/',
      metaAdsReadBaseUrl: baseUrl + '/',
      connections: [
        { workspaceId: 'ws', connectionId: 'conn-ads-only', provider: 'meta-ads', accountId: 'act_12345', scopes: ['ads_read'] },
        { workspaceId: 'ws', connectionId: 'conn-ads-bundled', provider: 'meta-ads', accountId: 'act_12345', scopes: ['ads_read', 'pages_messaging'] },
        { workspaceId: 'ws', connectionId: 'conn-messaging', provider: 'meta-page', accountId: '789', scopes: ['pages_messaging'] },
        { workspaceId: 'ws', connectionId: 'conn-lead-form', provider: 'meta-page', accountId: '789', scopes: ['leadads.form:900.read'] },
      ],
    }, custody, {
      exchange: async () => ({ accountId: 'act_12345', scopes: ['ads_read'], accessToken: token, expiresIn: 600 }),
      refresh: async () => ({ accountId: 'act_12345', scopes: ['ads_read'], accessToken: token, expiresIn: 600 }),
    }, { EXTERNAL_OAUTH_FIXTURE_ENABLED: 'true', DEPLOYMENT_MODE: 'test' });

    const adsScope: IntegrationScope = {
      workspaceId: 'ws', connectionId: 'conn-ads-only', accountId: 'act_12345', pageId: 'act_12345',
      providerSurface: 'meta-ads', target: { campaignId: 'fixture-42' },
    };
    const messagingScopeWithAdsConn: IntegrationScope = {
      workspaceId: 'ws', connectionId: 'conn-ads-only', accountId: 'act_12345', pageId: 'act_12345',
      providerSurface: 'meta-page-message-history', target: { conversationId: 'fixture-t_1' },
    };
    const leadFormScopeWithAdsConn: IntegrationScope = {
      workspaceId: 'ws', connectionId: 'conn-ads-only', accountId: '789', pageId: '789',
      providerSurface: 'meta-lead-forms', target: { formId: 'fixture-900' },
    };
    const adsScopeWithMessagingConn: IntegrationScope = {
      workspaceId: 'ws', connectionId: 'conn-messaging', accountId: '789', pageId: '789',
      providerSurface: 'meta-ads', target: { campaignId: 'fixture-42' },
    };
    const adsScopeWithLeadFormConn: IntegrationScope = {
      workspaceId: 'ws', connectionId: 'conn-lead-form', accountId: '789', pageId: '789',
      providerSurface: 'meta-ads', target: { campaignId: 'fixture-42' },
    };
    const adsScopeWithBundledConn: IntegrationScope = {
      workspaceId: 'ws', connectionId: 'conn-ads-bundled', accountId: 'act_12345', pageId: 'act_12345',
      providerSurface: 'meta-ads', target: { campaignId: 'fixture-42' },
    };

    expect(managedFixtureReadRule(adsScope)).toEqual({ provider: 'meta-ads', permission: 'ads_read' });
    expect(managedFixtureReadRule(adsScopeWithMessagingConn)).toBeUndefined();
    expect(managedFixtureReadRule({ ...adsScope, target: { campaignId: 'fixture-42', extra: 'fixture-1' } })).toBeUndefined();
    expect(managedFixtureReadRule({ ...adsScope, pageId: 'act_99999' })).toBeUndefined();
    expect(oauth.managedReader!.supports(adsScope)).toBe(true);
    // Bundled Meta Ads + Page/Messaging scope is refused.
    expect(oauth.managedReader!.supports(adsScopeWithBundledConn)).toBe(false);
    // Meta Ads credential cannot read Messaging or Lead Ads surfaces.
    expect(oauth.managedReader!.supports(messagingScopeWithAdsConn)).toBe(false);
    expect(oauth.managedReader!.supports(leadFormScopeWithAdsConn)).toBe(false);
    // Meta Page Messaging / Lead Form credentials cannot read Meta Ads Insights.
    expect(oauth.managedReader!.supports(adsScopeWithMessagingConn)).toBe(false);
    expect(oauth.managedReader!.supports(adsScopeWithLeadFormConn)).toBe(false);

    persistence.activate('ws', 'conn-ads-only', 'meta-ads', 'act_12345');
    await custody.configure(admin, {
      workspaceId: 'ws', connectionId: 'conn-ads-only', provider: 'meta-ads',
      accountId: 'act_12345', scopes: ['ads_read'], expiresAt: '2099-01-01T00:00:00Z',
    }, token);
    const reader1 = new ConfiguredHybridFixtureReader(undefined, oauth.managedReader);
    await expect(reader1.read(messagingScopeWithAdsConn, async () => admin)).rejects.toThrow('CREDENTIAL_SCOPE_MISMATCH');
    const reader2 = new ConfiguredHybridFixtureReader(undefined, oauth.managedReader);
    await expect(reader2.read(leadFormScopeWithAdsConn, async () => admin)).rejects.toThrow('CREDENTIAL_SCOPE_MISMATCH');
    const reader3 = new ConfiguredHybridFixtureReader(undefined, oauth.managedReader);
    await expect(reader3.read(adsScopeWithBundledConn, async () => admin, {
      periodStart: '2026-12-01', periodEnd: '2026-12-01', accountTimezone: 'UTC', currency: 'USD',
    })).rejects.toThrow('CREDENTIAL_SCOPE_MISMATCH');
  });
});
