const assert = require('node:assert/strict');
const { Test } = require('@nestjs/testing');
const { FastifyAdapter } = require('@nestjs/platform-fastify');
const { AdsMcpController } = require('../../dist/api/ads-mcp.controller.js');
const { AdsMcpApplicationService } = require('../../dist/application/mcp/ads-mcp-application.service.js');
const { googleAdsDonorAdapter } = require('../../dist/adapters/mcp-sdk/google-ads-donor.adapter.js');
const { metaTikTokDonorAdapter } = require('../../dist/adapters/mcp-sdk/meta-tiktok-donor.adapter.js');
const { composeAdsMcp } = require('../../dist/app.module.js');
const { validateLoopbackEndpoint } = require('../../dist/application/mcp/mcp-policy.js');
const { AUTH_CONTEXT_RESOLVER } = require('../../dist/ports/auth.js');

async function run() {
  const provider = process.argv[2] ?? 'google-ads';
  assert(['google-ads', 'meta-ads', 'tiktok-ads'].includes(provider), 'Select google-ads, meta-ads or tiktok-ads');
  const google = provider === 'google-ads';
  const endpoint = process.env[`NORTHSTAR_DONOR_${provider.split('-')[0].toUpperCase()}_MCP_URL`];
  const accountId = process.env[google ? 'NORTHSTAR_DONOR_GOOGLE_ACCOUNT' : 'NORTHSTAR_DONOR_ADS_ACCOUNT'];
  const secret = process.env[google ? 'NORTHSTAR_DONOR_GOOGLE_TOKEN' : 'NORTHSTAR_DONOR_ADS_TOKEN'];
  assert(endpoint && accountId && secret, 'Start the isolated donor fixture and set the shared fixture configuration');
  const url = validateLoopbackEndpoint(endpoint);
  const adapter = google ? googleAdsDonorAdapter(url) : metaTikTokDonorAdapter(provider, url);
  assert.equal(process.env.DEPLOYMENT_MODE, 'test');
  const connectionId = '01800000-0000-4000-8000-000000000042';
  const actor = { userId: 'operator', workspaceId: 'ws-mcp-synthetic', role: 'admin', isDemo: false };
  const credentialVersion = 1;
  let active = true;
  const provenance = [];
  const db = { query(sql, params) {
    if (sql.includes('INSERT INTO product_event')) {
      provenance.push(JSON.parse(params[1]));
      return { rows: [] };
    }
    assert(sql.includes('ads_provider_binding'));
    assert.deepEqual(params, [actor.workspaceId, connectionId]);
    return { rows: active ? [{ provider, credentialVersion, accountId }] : [] };
  } };
  const membership = { listActive: async userId => userId === actor.userId ?
    [{ workspaceId: actor.workspaceId, baseRole: actor.role, status: 'active' }] : [] };
  const oauth = { managedReader: {
    supports: () => true,
    resolve: async (scope, check) => {
      assert.equal((await check()).workspaceId, actor.workspaceId);
      assert.equal(scope.accountId, accountId);
      return { workspaceId: actor.workspaceId, connectionId, provider, accountId, version: credentialVersion, secret };
    },
  } };
  const module = await Test.createTestingModule({
    controllers: [AdsMcpController],
    providers: [
      { provide: AdsMcpApplicationService, useValue: composeAdsMcp(db, membership, oauth, [adapter]) },
      { provide: AUTH_CONTEXT_RESOLVER, useValue: { resolve: ({ headers }) => headers.authorization === 'Fixture operator' ? actor : null } },
    ],
  }).compile();
  const app = module.createNestApplication(new FastifyAdapter(), { logger: false });
  app.setGlobalPrefix('v1');
  try {
    await app.init();
    const http = app.getHttpAdapter().getInstance();
    await http.ready();
    const base = `/v1/ads/mcp/${connectionId}`;
    const headers = { authorization: 'Fixture operator' };
    const tools = await http.inject({ method: 'GET', url: `${base}/tools`, headers });
    assert.equal(tools.statusCode, 200, tools.body);
    assert.deepEqual(tools.json().tools, [adapter.tool]);
    const invoke = (payload, auth = headers) => http.inject({ method: 'POST', url: `${base}/invoke`, payload, headers: auth });
    assert.equal((await invoke({ tool: adapter.tool }, {})).statusCode, 403);
    assert.equal((await invoke({ tool: adapter.tool, account_id: '0000000000' })).statusCode, 400);
    const result = await invoke({ tool: adapter.tool });
    assert.equal(result.statusCode, 201, result.body);
    const expected = {
      'google-ads': { customerId: accountId, campaignId: '42', campaignName: 'Donor Campaign', impressions: '0', costMicros: '9007199254740993' },
      'meta-ads': { accountId, campaignId: '61', reportDate: '2026-01-02', impressions: '0', spend: null, currency: 'USD' },
      'tiktok-ads': { accountId, campaignId: '62', reportDate: '2026-01-02', impressions: null, spend: '12.340001', currency: null },
    };
    assert.deepEqual(result.json().data, expected[provider]);
    assert.equal(result.json().completeness, 'UNKNOWN');
    assert.equal(result.json().provenanceId, provenance.find(event => event.action === 'invoke').id);
    active = false;
    assert.equal((await invoke({ tool: adapter.tool })).statusCode, 403);
    console.info(`${provider} donor: Nest tool discovery 200; invocation 201; scope injection 400; unauthenticated/revoked 403`);
  } finally {
    await app.close();
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
