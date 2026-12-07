import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { Client } from 'pg';

const providers = {
  google: {
    script: './google_ads_donor_fixture.py', marker: 'NORTHSTAR_GOOGLE_DONOR_TOOL_EXECUTED',
    provider: 'google-ads', account: /^\d{10}$/u, env: 'NORTHSTAR_DONOR_GOOGLE',
    tool: 'read_google_campaign_report', accountArg: 'customer_id',
    report: accountId => ({ customerId: accountId, campaignId: '42', campaignName: 'Donor Campaign', impressions: '0',
      costMicros: '9007199254740993' }),
  },
  meta: {
    script: './meta_tiktok_donor_fixture.py', marker: 'NORTHSTAR_META_DONOR_TOOL_EXECUTED',
    provider: 'meta-ads', account: /^act_[1-9]\d{0,19}$/u, env: 'NORTHSTAR_DONOR_ADS',
    tool: 'read_meta_campaign_report', accountArg: 'account_id',
    report: accountId => ({ accountId, campaignId: '61', reportDate: '2026-01-02', impressions: '0', spend: null, currency: 'USD' }),
  },
  tiktok: {
    script: './meta_tiktok_donor_fixture.py', marker: 'NORTHSTAR_TIKTOK_DONOR_TOOL_EXECUTED',
    provider: 'tiktok-ads', account: /^\d{1,24}$/u, env: 'NORTHSTAR_DONOR_ADS',
    tool: 'read_tiktok_campaign_report', accountArg: 'account_id',
    report: accountId => ({ accountId, campaignId: '62', reportDate: '2026-01-02', impressions: null, spend: '12.340001', currency: null }),
  },
};

export const startGoogleAdsDonor = input => startAdsDonor(providers.google, input);
export const startMetaAdsDonor = input => {
  assert.ok(input.checkout, 'The durable Meta MCP acceptance lane requires the pinned donor checkout');
  return startAdsDonor(providers.meta, input);
};
export const startTikTokAdsDonor = input => {
  assert.ok(input.checkout, 'The durable TikTok MCP acceptance lane requires the pinned donor checkout');
  return startAdsDonor(providers.tiktok, input);
};

/** Own one loopback donor subprocess. Uvicorn selects the port; no race to reserve and rebind it. */
async function startAdsDonor(config, { python, accountId, token, cwd, checkout }) {
  assert.ok(python, 'The durable MCP acceptance lane requires a configured Python executable');
  assert.match(accountId, config.account);
  assert.match(token, /^oauth-fixture-[A-Za-z0-9_-]{32,256}$/u);
  const processEnv = Object.fromEntries(Object.entries(process.env)
    .filter(([key]) => /^(SystemRoot|Path|Temp|Tmp|Lang|LC_ALL)$/iu.test(key)));
  const script = fileURLToPath(new URL(config.script, import.meta.url));
  const child = spawn(python, ['-I', '-u', script, ...(checkout ? [config.provider, checkout] : [])], {
    cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...processEnv, [config.env + '_ACCOUNT']: accountId,
      [config.env + '_TOKEN']: token, [config.env + '_PORT']: '0' },
  });
  const lines = [createInterface({ input: child.stdout }), createInterface({ input: child.stderr })];
  let dispatched = 0;
  let log = '';
  let closeChild;
  const exited = new Promise(resolve => child.once('close', resolve));
  const close = () => {
    if (!closeChild) {
      child.kill();
      closeChild = exited.then(() => lines.forEach(reader => reader.close()));
    }
    return closeChild;
  };
  try {
    const endpointUrl = await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error(config.provider + ' MCP donor startup timed out: ' + log)), 30_000);
      const finish = callback => value => { clearTimeout(timeout); callback(value); };
      const ok = finish(resolve);
      const fail = finish(reject);
      child.once('error', fail);
      child.once('close', code => fail(new Error(`${config.provider} MCP donor exited (${code}): ${log}`)));
      for (const reader of lines) {
        reader.on('line', line => {
          if (line === config.marker) dispatched++;
          log = (log + line.split(token).join('[redacted]') + '\n').slice(-4000);
          const ready = /Uvicorn running on http:\/\/127\.0\.0\.1:(\d+)/u.exec(line);
          if (ready) ok(`http://127.0.0.1:${ready[1]}/mcp`);
        });
      }
    });
    return { endpointUrl, close, dispatchCount: () => dispatched };
  } catch (error) {
    await close();
    throw error;
  }
}

async function donorRequest(config, page, { connectionId, mode, bypassCsrf = false, overriddenAccount = false }) {
  return page.evaluate(async ({ connectionId, mode, bypassCsrf, overriddenAccount, tool, accountArg }) => {
    const session = await (await fetch('/v1/auth/session')).json();
    const response = await fetch('/v1/ads/mcp/' + connectionId + '/' + mode, mode === 'tools' ? {} : {
      method: 'POST', credentials: 'same-origin',
      headers: { 'content-type': 'application/json', ...(!bypassCsrf && { 'X-CSRF-Token': session.csrfToken }) },
      body: JSON.stringify({ tool, ...(overriddenAccount && { [accountArg]: 'unauthorized' }) }),
    });
    return { status: response.status, body: await response.json() };
  }, { connectionId, mode, bypassCsrf, overriddenAccount, tool: config.tool, accountArg: config.accountArg });
}

async function durableRead(dbTarget, query) {
  const target = new URL(dbTarget);
  assert.ok(target.hostname === '127.0.0.1' && /^\/qa_browser_[a-z0-9_]+$/u.test(target.pathname), 'Disposable browser database required');
  const db = new Client({ connectionString: target.href });
  try {
    await db.connect();
    return await query(db);
  } finally {
    await db.end();
  }
}

export const verifyGoogleAdsDonor = input => verifyAdsDonor(providers.google, input);
export const verifyMetaAdsDonor = input => verifyAdsDonor(providers.meta, input);
export const verifyTikTokAdsDonor = input => verifyAdsDonor(providers.tiktok, input);

async function verifyAdsDonor(config, { page, connectionId, accountId, dbTarget, donor }) {
  const { provider, tool } = config;
  const tools = await donorRequest(config, page, { connectionId, mode: 'tools' });
  assert.deepEqual(tools, { status: 200, body: { provider, connectionId, tools: [tool] } });
  const maliciousScope = await donorRequest(config, page, { connectionId, mode: 'invoke', overriddenAccount: true });
  assert.equal(maliciousScope.status, 400);
  const noCsrf = await donorRequest(config, page, { connectionId, mode: 'invoke', bypassCsrf: true });
  assert.equal(noCsrf.status, 403);
  assert.equal(noCsrf.body.code, 'CSRF_REQUIRED');
  const result = await donorRequest(config, page, { connectionId, mode: 'invoke' });
  assert.equal(result.status, 201, JSON.stringify(result.body));
  const { provenanceId, ...publicResult } = result.body;
  assert.match(provenanceId, /^[0-9a-f-]{36}$/u);
  assert.deepEqual(publicResult, {
    provider, connectionId, tool, authority: 'SYNTHETIC_MCP_READ', completeness: 'UNKNOWN',
    data: config.report(accountId),
  });
  assert.equal(donor.dispatchCount(), 1, 'Exactly one authorized donor tool invocation must have executed');
  await durableRead(dbTarget, async db => {
    const result = await db.query(`SELECT e.workspace_id, e.payload, b.advertiser_scope, b.credential_version, c.version
      FROM product_event e
      JOIN ads_provider_binding b ON b.workspace_id=e.workspace_id AND b.connection_id::text=e.payload->>'connectionId'
      JOIN synthetic_provider_credential c ON c.workspace_id=b.workspace_id AND c.connection_id=b.connection_id
        AND c.provider=b.provider AND c.account_id=b.advertiser_scope
      WHERE e.event_type='mcp_execution' AND e.payload->>'id'=$1 AND b.provider=$2
        AND b.purpose='acquisition-reporting' AND c.revoked_at IS NULL AND c.ciphertext IS NOT NULL`, [provenanceId, provider]);
    assert.equal(result.rowCount, 1);
    const row = result.rows[0];
    assert.equal(row.workspace_id, 'qa-browser-a');
    assert.equal(row.advertiser_scope, accountId);
    assert.equal(row.credential_version, row.version);
    assert.match(row.payload.actorId, /^[0-9a-f-]{36}$/u);
    assert.deepEqual(row.payload, {
      id: provenanceId, bindingId: connectionId, providerId: provider, connectionId,
      actorId: row.payload.actorId, actorRole: 'admin', action: 'invoke', outcome: 'allowed', toolName: tool, completeness: 'UNKNOWN',
    });
  });
  return provenanceId;
}

export const verifyGoogleAdsDonorDenied = input => verifyAdsDonorDenied(providers.google, input);
export const verifyMetaAdsDonorDenied = input => verifyAdsDonorDenied(providers.meta, input);
export const verifyTikTokAdsDonorDenied = input => verifyAdsDonorDenied(providers.tiktok, input);

async function verifyAdsDonorDenied(config, { page, foreign, connectionId, dbTarget, provenanceId, donor, revoke }) {
  assert.equal((await donorRequest(config, foreign, { connectionId, mode: 'invoke' })).status, 403);
  if (revoke) assert.equal((await revoke()).state, 'REVOKED');
  const revoked = await donorRequest(config, page, { connectionId, mode: 'invoke' });
  assert.deepEqual(revoked, { status: 403, body: { code: 'MCP_FORBIDDEN' } });
  assert.equal(donor.dispatchCount(), 1, 'Foreign and revoked requests must not dispatch');
  await durableRead(dbTarget, async db => {
    const { rows } = await db.query(`SELECT payload->>'id' AS provenance
      FROM product_event WHERE event_type='mcp_execution' AND payload->>'connectionId'=$1
        AND payload->>'action'='invoke' AND payload->>'outcome'='allowed'`, [connectionId]);
    assert.deepEqual(rows, [{ provenance: provenanceId }]);
  });
  return { provenanceId, dispatches: donor.dispatchCount(), foreignWorkspaceDenied: true, revokedCredentialDenied: true };
}
