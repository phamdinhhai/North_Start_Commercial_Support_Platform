const assert = require('node:assert/strict');
const { Test } = require('@nestjs/testing');
const { FastifyAdapter } = require('@nestjs/platform-fastify');
const { AdsMcpController } = require('../../dist/api/ads-mcp.controller.js');
const { AdsMcpApplicationService } = require('../../dist/application/mcp/ads-mcp-application.service.js');
const { googleAdsDonorAdapter, GOOGLE_MCP_REPORT_TOOL } = require('../../dist/adapters/mcp-sdk/google-ads-donor.adapter.js');
const { composeAdsMcp } = require('../../dist/app.module.js');
const { validateLoopbackEndpoint } = require('../../dist/application/mcp/mcp-policy.js');
const { AUTH_CONTEXT_RESOLVER } = require('../../dist/ports/auth.js');

async function run() {
  const endpoint = process.env.NORTHSTAR_DONOR_GOOGLE_MCP_URL;
  const accountId = process.env.NORTHSTAR_DONOR_GOOGLE_ACCOUNT;
  const secret = process.env.NORTHSTAR_DONOR_GOOGLE_TOKEN;
  assert(endpoint && accountId && secret, 'Start the isolated Google donor fixture and set the shared fixture configuration');
  assert.equal(process.env.DEPLOYMENT_MODE, 'test');
  const connectionId = '01800000-0000-4000-8000-000000000042';
  const actor = { userId: 'operator', workspaceId: 'ws-mcp-synthetic', role: 'admin', isDemo: false };
  const provider = 'google-ads';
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
      { provide: AdsMcpApplicationService, useValue: composeAdsMcp(db, membership, oauth, [googleAdsDonorAdapter(validateLoopbackEndpoint(endpoint))]) },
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
    assert.deepEqual(tools.json().tools, [GOOGLE_MCP_REPORT_TOOL]);
    const invoke = (payload, auth = headers) => http.inject({ method: 'POST', url: `${base}/invoke`, payload, headers: auth });
    assert.equal((await invoke({ tool: GOOGLE_MCP_REPORT_TOOL }, {})).statusCode, 403);
    assert.equal((await invoke({ tool: GOOGLE_MCP_REPORT_TOOL, customer_id: '0000000000' })).statusCode, 400);
    const result = await invoke({ tool: GOOGLE_MCP_REPORT_TOOL });
    assert.equal(result.statusCode, 201, result.body);
    assert.deepEqual(result.json().data, {
      customerId: accountId, campaignId: '42', campaignName: 'Donor Campaign', impressions: '0', costMicros: '9007199254740993',
    });
    assert.equal(result.json().completeness, 'UNKNOWN');
    assert.equal(result.json().provenanceId, provenance.find(event => event.action === 'invoke').id);
    active = false;
    assert.equal((await invoke({ tool: GOOGLE_MCP_REPORT_TOOL })).statusCode, 403);
    console.info('Google Ads donor: Nest tool discovery 200; invocation 201; scope injection 400; unauthenticated/revoked 403');
  } finally {
    await app.close();
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
