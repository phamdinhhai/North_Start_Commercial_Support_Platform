import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { j02BrowserMeta, signJ02BrowserDelivery, startJ02BrowserFixture } from './j02-browser-fixture.mjs';

const require = createRequire(import.meta.url);
const { resolveMetaLeadAdsFixture } = require('../../dist/api/meta-lead-ads-fixture.config.js');
const { MetaLeadAdsConnector } = require('../../dist/adapters/meta-lead-ads/meta-lead-ads-connector.js');
const { META_J02_FIXTURE_EMAIL } = require('../../dist/ports/meta-lead-ads-fixture.js');

test('browser Meta fixture passes production scope parsing and both real connector operations', async () => {
  const secret = 'meta-lead-webhook-fixture-' + randomBytes(32).toString('hex');
  Object.assign(process.env, { NODE_ENV: 'test', DEPLOYMENT_MODE: 'test' });
  const fixture = await startJ02BrowserFixture(secret, META_J02_FIXTURE_EMAIL);
  try {
    const records = JSON.parse(process.env.AIL_SCOPE_ALLOWLIST);
    assert.equal(records.length, 2);
    const [leadScope, formScope] = records;
    const config = process.env.META_LEAD_ADS_FIXTURES_JSON;
    const lead = new MetaLeadAdsConnector(resolveMetaLeadAdsFixture(config, leadScope));
    const form = new MetaLeadAdsConnector(resolveMetaLeadAdsFixture(config, formScope));
    const { payloadBase64, signature } = signJ02BrowserDelivery(secret);
    const delivered = await lead.prepareSingleLead(Buffer.from(payloadBase64, 'base64'), signature, j02BrowserMeta.providerLeadId)();
    assert.equal(delivered.leadId, j02BrowserMeta.providerLeadId);
    assert.equal(delivered.submittedContactFields?.email, 'PRESENT');
    let pagesChecked = 0;
    const discovered = await form.discoverFormLeads(
      Date.parse('2026-11-02T00:00:00.000Z'), Date.parse('2026-11-05T00:00:00.000Z'),
      async () => { pagesChecked++; },
    );
    assert.equal(pagesChecked, 1);
    assert.deepEqual(discovered.leads.map(item => item.leadId), [j02BrowserMeta.providerLeadId]);
  } finally {
    await fixture.close();
  }
});
