import { createHmac, randomBytes } from 'node:crypto';
import { createServer, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MetaLeadAdsConnector } from './meta-lead-ads-connector';
import { META_J02_EMAIL_FIXTURE, META_J02_FIXTURE_EMAIL } from '../../ports/meta-lead-ads-fixture';

const pageId = '1234567890123456';
const formId = '2345678901234567';
const leadId = '3456789012345678';
const accessToken = 'meta-fixture-lead-ads';
const appSecret = randomBytes(32);
const change = { field: 'leadgen', value: { leadgen_id: leadId, page_id: pageId, form_id: formId } };
const providerResult = {
  id: leadId, form_id: formId, created_time: '2026-11-03T10:30:00+0700',
  field_data: [{ name: 'email', values: ['fixture@example.com'] }],
};

function body(changes: unknown[] = [change], entryId = pageId): Buffer {
  return Buffer.from(JSON.stringify({ object: 'page', entry: [{ id: entryId, changes }] }, null, 2));
}

function signature(rawBody: Uint8Array): string {
  return `sha256=${createHmac('sha256', appSecret).update(rawBody).digest('hex')}`;
}

function reply(response: ServerResponse, value: unknown, status = 200): void {
  response.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(value));
}

describe('Meta Lead Ads signed fixture retrieval', () => {
  let server: Server;
  let baseUrl: string;
  let connector: MetaLeadAdsConnector;
  let respond: (response: ServerResponse) => void;
  let requests: { method?: string; url: URL; authorization?: string }[];

  beforeEach(async () => {
    requests = [];
    respond = response => reply(response, providerResult);
    server = createServer((request, response) => {
      requests.push({
        method: request.method,
        url: new URL(request.url ?? '/', baseUrl),
        authorization: request.headers.authorization,
      });
      respond(response);
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    connector = new MetaLeadAdsConnector({ baseUrl, accessToken, appSecret, pageId, formId });
  });

  afterEach(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  });

  it('verifies the raw bytes, fetches each scoped ID once and returns only allowlisted metadata', async () => {
    const payload = body([change, change, { field: 'feed', value: {} }]);
    const observations = await connector.readSignedWebhook(payload, signature(payload));
    expect(observations).toEqual([{ leadId, pageId, formId, createdAt: '2026-11-03T03:30:00.000Z' }]);
    expect(requests).toHaveLength(1);
    expect(requests[0].method).toBe('GET');
    expect(requests[0].url.pathname).toBe(`/v27.0/${leadId}`);
    expect(Object.fromEntries(requests[0].url.searchParams)).toEqual({ fields: 'id,created_time,form_id' });
    expect(requests[0].authorization).toBe(`Bearer ${accessToken}`);
  });

  it('supports the explicitly enabled synthetic contact-field probe without retaining values', async () => {
    connector = new MetaLeadAdsConnector({ baseUrl, accessToken, appSecret, pageId, formId, syntheticContactFields: true });
    respond = response => reply(response, { ...providerResult, field_data: [
      { name: 'email', values: ['learner@example.invalid'] }, { name: 'phone_number', values: [' '] },
      { name: 'custom-fixture-answer', values: ['fixture-private-answer'] },
    ] });
    const payload = body();
    const observations = await connector.readSignedWebhook(payload, signature(payload));
    expect(observations[0].submittedContactFields).toEqual({ email: 'PRESENT', phone_number: 'EMPTY' });
    expect(observations[0].syntheticEmailFixture).toBeUndefined();
    expect(requests[0].url.searchParams.get('fields')).toContain('field_data');
    expect(JSON.stringify(observations)).not.toMatch(/learner@example.invalid|custom-fixture-answer|fixture-private-answer/u);
    respond = response => reply(response, { ...providerResult,
      field_data: [{ name: 'email', values: [META_J02_FIXTURE_EMAIL] }],
    });
    const [fixture] = await connector.readSignedWebhook(payload, signature(payload));
    expect(fixture.syntheticEmailFixture).toBe(META_J02_EMAIL_FIXTURE);
    expect(JSON.stringify(fixture)).not.toContain(META_J02_FIXTURE_EMAIL);
    respond = response => reply(response, { ...providerResult, field_data: undefined });
    expect((await connector.readSignedWebhook(payload, signature(payload)))[0].submittedContactFields).toEqual({});
  });

  it('fails closed before retrieval for tampered bytes, invalid envelopes and mixed scopes', async () => {
    const payload = body();
    await expect(connector.readSignedWebhook(Buffer.concat([payload, Buffer.from(' ')]), signature(payload)))
      .rejects.toMatchObject({ code: 'INVALID_SIGNATURE' });
    const malformed = Buffer.from('{"object":"page","entry":null}');
    await expect(connector.readSignedWebhook(malformed, signature(malformed)))
      .rejects.toMatchObject({ code: 'INVALID_WEBHOOK' });
    const invalidId = body([{ ...change, value: { ...change.value, leadgen_id: '../bad' } }]);
    await expect(connector.readSignedWebhook(invalidId, signature(invalidId)))
      .rejects.toMatchObject({ code: 'INVALID_WEBHOOK' });
    const otherForm = body([change, { ...change, value: { ...change.value, form_id: '9' } }]);
    await expect(connector.readSignedWebhook(otherForm, signature(otherForm)))
      .rejects.toMatchObject({ code: 'SCOPE_MISMATCH' });
    const otherPage = body([change], '8');
    await expect(connector.readSignedWebhook(otherPage, signature(otherPage)))
      .rejects.toMatchObject({ code: 'SCOPE_MISMATCH' });
    expect(requests).toHaveLength(0);
  });

  it('rejects malformed or foreign lead lookups and reports rate limits without leaking provider details', async () => {
    const payload = body();
    const send = () => connector.readSignedWebhook(payload, signature(payload));
    respond = response => reply(response, { ...providerResult, id: '8' });
    await expect(send()).rejects.toMatchObject({ code: 'SCOPE_MISMATCH' });
    respond = response => reply(response, { ...providerResult, form_id: '8' });
    await expect(send()).rejects.toMatchObject({ code: 'SCOPE_MISMATCH' });
    respond = response => reply(response, { ...providerResult, created_time: '2026-11-31T10:30:00Z' });
    await expect(send()).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
    respond = response => reply(response, { error: { message: accessToken } }, 429);
    await expect(send()).rejects.toMatchObject({ code: 'RATE_LIMITED', message: 'RATE_LIMITED' });
    expect(requests).toHaveLength(4);
  });

  it('rejects live config and does not follow a redirect from the local provider', async () => {
    expect(() => new MetaLeadAdsConnector({
      baseUrl: 'https://graph.facebook.com', accessToken, pageId, formId, appSecret,
    })).toThrow('INVALID_CONFIG');
    expect(() => new MetaLeadAdsConnector({
      baseUrl, accessToken: 'ordinary-token', pageId, formId, appSecret,
    })).toThrow('INVALID_CONFIG');
    respond = response => response.writeHead(302, { Location: `${baseUrl}/redirect-target` }).end();
    const payload = body();
    await expect(connector.readSignedWebhook(payload, signature(payload)))
      .rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE' });
    expect(requests).toHaveLength(1);
  });
});
