import { createServer, type Server } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { ConfiguredHybridFixtureReader } from './fixture-reader';
import { managedFixtureReadRule, type IntegrationScope } from '../../ports/integration';

const servers: Server[] = [];
async function fixture(
  results: unknown[] = [{ customer: { id: '1234567890', currencyCode: 'USD' }, campaign: { id: '42' }, metrics: { impressions: '7', clicks: '2', costMicros: '1200' } }],
  expectedToken = 'google-fixture-token',
  queries?: string[],
) {
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { query?: string };
    if (queries && typeof parsed.query === 'string') queries.push(parsed.query);
    expect(req.method).toBe('POST');
    expect(req.headers.authorization).toBe(`Bearer ${expectedToken}`);
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ results }));
  });
  servers.push(server);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  return `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
}

afterEach(async () => { for (const server of servers.splice(0)) await new Promise<void>(resolve => server.close(() => resolve())); });

describe('credential-bound Google Ads Nest composition', () => {
  it('dispatches only with the managed synthetic credential and returns a fence', async () => {
    const baseUrl = await fixture();
    const scope: IntegrationScope = { workspaceId: 'ws', connectionId: 'conn', accountId: '1234567890', providerSurface: 'google-ads', pageId: '1234567890', target: { campaignId: 'fixture-42' } };
    let verified = 0;
    const reader = new ConfiguredHybridFixtureReader(undefined, {
      endpoint: () => baseUrl,
      owns: value => value.connectionId === 'conn',
      supports: () => true,
      status: async () => ({ state: 'READY', credentialId: 'cred-1', version: 3, expiresAt: '2099-01-01T00:00:00Z', scopes: ['ads.read'] }),
      resolve: async () => ({ workspaceId: 'ws', connectionId: 'conn', provider: 'google-ads', accountId: '1234567890', scopes: ['ads.read'], credentialId: 'cred-1', version: 3, secret: 'google-fixture-token', expiresAt: '2099-01-01T00:00:00Z' }),
      verify: async () => { verified++; },
    });
    await expect(reader.read(scope)).resolves.toEqual(expect.objectContaining({ native: { accountId: '1234567890', campaignId: '42' }, credentialFence: { credentialId: 'cred-1', version: 3 } }));
    expect(verified).toBe(1);
  });

  it('filters managed google-ads-ad-groups by requested native adGroupId and enforces exact scope/target', async () => {
    const managedToken = 'oauth-fixture-' + 'g'.repeat(40);
    const queries: string[] = [];
    const baseUrl = await fixture([
      { customer: { id: '1234567890', currencyCode: 'USD' }, campaign: { id: '42' }, adGroup: { id: '9001', status: 'ENABLED' }, metrics: { impressions: '12', clicks: '3', costMicros: '500' } },
    ], managedToken, queries);
    const managed = {
      endpoint: () => baseUrl,
      owns: (value: { connectionId: string }) => value.connectionId === 'conn',
      supports: () => true,
      status: async () => ({ state: 'READY' as const, credentialId: 'cred-1', version: 3, expiresAt: '2099-01-01T00:00:00Z', scopes: ['ads.reporting.read'] }),
      resolve: async () => ({ workspaceId: 'ws', connectionId: 'conn', provider: 'google-ads' as const, accountId: '1234567890', scopes: ['ads.reporting.read'], credentialId: 'cred-1', version: 3, secret: managedToken, expiresAt: '2099-01-01T00:00:00Z' }),
      verify: async () => {},
    };
    const reader = new ConfiguredHybridFixtureReader(undefined, managed);
    const result = await reader.read({
      workspaceId: 'ws', connectionId: 'conn', accountId: '1234567890', pageId: '1234567890',
      providerSurface: 'google-ads-ad-groups', target: { campaignId: 'fixture-42', adGroupId: 'fixture-9001' },
    });
    expect(result).toMatchObject({
      native: { accountId: '1234567890', campaignId: '42', adGroupId: '9001' },
      facts: { adGroupId: '9001', currency: 'USD', impressions: '12' },
    });
    expect(queries[0]).toMatch(/WHERE campaign\.id = 42 AND ad_group\.id = 9001$/u);

    // Rejects extra target keys, mismatched pageId, or non-10-digit customerId in both rule and reader.
    const invalidScopes: IntegrationScope[] = [
      { workspaceId: 'ws', connectionId: 'conn', accountId: '1234567890', pageId: '9999999999', providerSurface: 'google-ads', target: { campaignId: 'fixture-42' } },
      { workspaceId: 'ws', connectionId: 'conn', accountId: '1234567890', pageId: '1234567890', providerSurface: 'google-ads', target: { campaignId: 'fixture-42', extra: 'fixture-1' } },
      { workspaceId: 'ws', connectionId: 'conn', accountId: '123456789', pageId: '123456789', providerSurface: 'google-ads', target: { campaignId: 'fixture-42' } },
      { workspaceId: 'ws', connectionId: 'conn', accountId: '1234567890', pageId: '1234567890', providerSurface: 'google-ads-ad-groups', target: { campaignId: 'fixture-42' } },
      { workspaceId: 'ws', connectionId: 'conn', accountId: '1234567890', pageId: '1234567890', providerSurface: 'google-ads-ad-groups', target: { campaignId: 'fixture-42', adGroupId: 'fixture-9001', extra: 'fixture-1' } },
    ];
    for (const invalid of invalidScopes) {
      expect(managedFixtureReadRule(invalid)).toBeUndefined();
      const freshReader = new ConfiguredHybridFixtureReader(undefined, managed);
      await expect(freshReader.read(invalid)).rejects.toMatchObject({ code: 'PROVIDER_OPERATION_SCOPE_MISMATCH', status: 403 });
    }
  });
});
