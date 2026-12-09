import { createServer, type Server } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { ConfiguredHybridFixtureReader } from './fixture-reader';
import { managedFixtureReadRule, type IntegrationScope } from '../../ports/integration';

const servers: Server[] = [];
const managedToken = 'oauth-fixture-tiktok-managed-0123456789abcdef012345';

async function fixture() {
  const calls: string[] = [];
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    calls.push(url.pathname);
    expect(req.method).toBe('GET');
    expect(req.headers['access-token']).toBe(managedToken);
    res.setHeader('content-type', 'application/json');
    if (url.pathname === '/open_api/v1.3/advertiser/info/') {
      res.end(JSON.stringify({ code: 0, data: { list: [{ advertiser_id: '456', currency: 'USD', timezone: 'Asia/Ho_Chi_Minh' }] } }));
      return;
    }
    if (url.pathname === '/open_api/v1.3/report/integrated/get/') {
      res.end(JSON.stringify({
        code: 0,
        data: {
          list: [{ dimensions: { campaign_id: '123', stat_time_day: '2026-12-01 00:00:00' }, metrics: { impressions: '42', clicks: '4', spend: '19.75' } }],
          page_info: { page: 1, page_size: 100, total_page: 1 },
        },
      }));
      return;
    }
    res.writeHead(404).end();
  });
  servers.push(server);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  return { baseUrl: `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`, calls };
}

afterEach(async () => {
  for (const server of servers.splice(0)) {
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});

describe('credential-bound TikTok Ads managed fixture composition', () => {
  it('admits tiktok-ads managed read rule and dispatches with credential fence', async () => {
    const { baseUrl, calls } = await fixture();
    const scope: IntegrationScope = {
      workspaceId: 'ws', connectionId: 'conn', accountId: '456', providerSurface: 'tiktok-marketing', pageId: '456',
      target: { campaignId: 'fixture-123', reportDate: '2026-12-01' },
    };
    expect(managedFixtureReadRule(scope)).toEqual({ provider: 'tiktok-ads', permission: 'ads.reporting.read' });

    let verified = 0;
    const reader = new ConfiguredHybridFixtureReader(undefined, {
      endpoint: () => baseUrl,
      owns: value => value.connectionId === 'conn',
      supports: () => true,
      status: async () => ({ state: 'READY', credentialId: 'cred-1', version: 2, expiresAt: '2099-01-01T00:00:00Z', scopes: ['ads.reporting.read'] }),
      resolve: async () => ({
        workspaceId: 'ws', connectionId: 'conn', provider: 'tiktok-ads', accountId: '456',
        scopes: ['ads.reporting.read'], credentialId: 'cred-1', version: 2, secret: managedToken, expiresAt: '2099-01-01T00:00:00Z',
      }),
      verify: async () => { verified++; },
    });

    await expect(reader.read(scope)).resolves.toEqual(expect.objectContaining({
      native: { accountId: '456', campaignId: '123' },
      facts: expect.objectContaining({
        reportDate: '2026-12-01', impressions: '42', clicks: '4', spend: '19.75',
        currency: 'USD', timezone: 'Asia/Ho_Chi_Minh', completeness: 'UNKNOWN',
      }),
      credentialFence: { credentialId: 'cred-1', version: 2 },
    }));
    expect(verified).toBe(2);
    expect(calls).toEqual(['/open_api/v1.3/advertiser/info/', '/open_api/v1.3/report/integrated/get/']);
  });

  it('rejects foreign pageId, invalid calendar date, and unexpected target keys in managed read rule', () => {
    expect(managedFixtureReadRule({
      workspaceId: 'ws', connectionId: 'conn', accountId: '456', providerSurface: 'tiktok-marketing', pageId: '999',
      target: { campaignId: 'fixture-123', reportDate: '2026-12-01' },
    })).toBeUndefined();
    expect(managedFixtureReadRule({
      workspaceId: 'ws', connectionId: 'conn', accountId: '456', providerSurface: 'tiktok-marketing', pageId: '456',
      target: { campaignId: 'fixture-123', reportDate: '2026-02-30' },
    })).toBeUndefined();
    expect(managedFixtureReadRule({
      workspaceId: 'ws', connectionId: 'conn', accountId: '456', providerSurface: 'tiktok-marketing', pageId: '456',
      target: { campaignId: 'fixture-123', reportDate: '2026-12-01', extra: '1' },
    })).toBeUndefined();
  });
});
