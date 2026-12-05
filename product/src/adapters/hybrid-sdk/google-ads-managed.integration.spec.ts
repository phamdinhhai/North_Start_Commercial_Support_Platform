import { createServer, type Server } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { ConfiguredHybridFixtureReader } from './fixture-reader';
import type { IntegrationScope } from '../../ports/integration';

const servers: Server[] = [];
async function fixture() {
  const server = createServer((req, res) => {
    expect(req.method).toBe('POST');
    expect(req.headers.authorization).toBe('Bearer google-fixture-token');
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ results: [{ customer: { id: '1234567890', currencyCode: 'USD' }, campaign: { id: '42' }, metrics: { impressions: '7', clicks: '2', costMicros: '1200' } }] }));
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
});
