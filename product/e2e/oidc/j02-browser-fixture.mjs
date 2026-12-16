import { createServer } from 'node:http';
import { createHmac, randomBytes } from 'node:crypto';

export const j02BrowserMeta = Object.freeze({
  workspaceId: 'qa-browser-a',
  pageId: '1234567890123456',
  formId: '2345678901234567',
  providerLeadId: '3456789012345678',
  leadConnectionId: 'fixture-j02-browser-lead',
  formConnectionId: 'fixture-j02-browser-form',
  accountId: '4567890123456789',
  createdAt: '2026-11-03T10:30:00+0000',
});

export function signJ02BrowserDelivery(appSecret) {
  const { pageId, formId, providerLeadId } = j02BrowserMeta;
  const raw = Buffer.from(JSON.stringify({ object: 'page', entry: [{ id: pageId, changes: [
    { field: 'leadgen', value: { leadgen_id: providerLeadId, page_id: pageId, form_id: formId } },
  ] }] }));
  return { payloadBase64: raw.toString('base64'), signature: 'sha256=' + createHmac('sha256', appSecret).update(raw).digest('hex') };
}

export async function startJ02BrowserFixture(appSecret, contactEmail) {
  if (!/^meta-lead-webhook-fixture-[a-f0-9]{64}$/u.test(appSecret ?? '')) throw new Error('J02 browser signing fixture unavailable');
  const { workspaceId, pageId, formId, providerLeadId, leadConnectionId, formConnectionId, accountId, createdAt } = j02BrowserMeta;
  const lead = { id: providerLeadId, form_id: formId, created_time: createdAt };
  const accessToken = 'meta-fixture-' + randomBytes(32).toString('hex');
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    const token = url.searchParams.get('access_token') ?? request.headers.authorization?.replace(/^Bearer /u, '');
    if (request.method !== 'GET' || token !== accessToken) return response.writeHead(403).end();
    const fields = (url.searchParams.get('fields') ?? '').split(',');
    const send = (body) => response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(body));
    if (url.pathname === '/v27.0/' + formId + '/leads' && !fields.includes('field_data')) return send({ data: [lead] });
    if (url.pathname === '/v27.0/' + providerLeadId) {
      return send({ ...lead, ...(fields.includes('field_data') ? { field_data: [{ name: 'email', values: [contactEmail] }] } : {}) });
    }
    return response.writeHead(404).end();
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = 'http://127.0.0.1:' + server.address().port;
  const bindings = [
    { workspaceId, pageId, connectionId: leadConnectionId, accountId, providerSurface: 'meta-lead-ads', target: { leadId: 'fixture-' + providerLeadId } },
    { workspaceId, pageId, connectionId: formConnectionId, accountId: pageId, providerSurface: 'meta-lead-forms', target: { formId: 'fixture-' + formId } },
  ];
  Object.assign(process.env, {
    APP_MODE: 'test', AIL_RESEARCH_ENABLED: 'true', HYBRID_FIXTURE_ENABLED: 'true', DISTRIBUTION_ENABLED: 'true', DISTRIBUTION_ALLOWED_WORKSPACES: workspaceId,
    AIL_SIGNING_SECRET: randomBytes(32).toString('hex'), AIL_SCOPE_ALLOWLIST: JSON.stringify(bindings),
    META_LEAD_ADS_FIXTURES_JSON: JSON.stringify(bindings.map(({ connectionId, accountId: bindingAccount }) => ({
      workspaceId, pageId, connectionId, accountId: bindingAccount, formId, baseUrl, accessToken, appSecret, expiresAt: '2099-01-01T00:00:00Z',
      ...(connectionId === leadConnectionId ? { syntheticContactFields: true } : {}),
    }))),
  });
  return { close: () => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }) };
}
