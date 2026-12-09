import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { zaloOaSyntheticReplyRequest, ZaloOaReadConnector } from './zalo-oa-reader';

const config = {
  accountId: '9007199254740993',
  accessToken: 'zalo-fixture-oa',
};
const oa = { oa_id: config.accountId, name: 'Fixture OA', is_verified: true };

describe('Zalo Official Account read fixture', () => {
  it('builds the pinned customer-service reply payload for a fabricated draft only', () => {
    const env = { DEPLOYMENT_MODE: 'test', NODE_ENV: 'test', ZALO_OA_REPLY_FIXTURE_ENABLED: 'true' };
    expect(zaloOaSyntheticReplyRequest('9007199254740994', 'fixture-follow up', env)).toEqual({
      method: 'POST', path: '/v3.0/oa/message/cs',
      body: { recipient: { user_id: '9007199254740994' }, message: { text: 'fixture-follow up' } },
    });
    expect(() => zaloOaSyntheticReplyRequest('9007199254740994', 'fixture-follow up', { ...env, APP_MODE: 'prod' }))
      .toThrow('ZALO_OA_REPLY_FIXTURE_UNAVAILABLE');
  });
  let server: Server | undefined;
  const requests: { url?: string; method?: string; token?: string | string[] }[] = [];

  async function emulate(value: unknown, status = 200, location?: string) {
    const fixture = createServer((request, response) => {
      requests.push({ url: request.url, method: request.method, token: request.headers.access_token });
      response.writeHead(status, { 'content-type': 'application/json', ...(location ? { location } : {}) });
      response.end(JSON.stringify(value));
    });
    server = fixture;
    await new Promise<void>(resolve => fixture.listen(0, '127.0.0.1', resolve));
    return 'http://127.0.0.1:' + (fixture.address() as AddressInfo).port;
  }

  afterEach(async () => {
    const fixture = server;
    server = undefined;
    requests.length = 0;
    if (!fixture) return;
    fixture.closeAllConnections();
    await new Promise<void>((resolve, reject) => fixture.close(error => error ? reject(error) : resolve()));
  });

  it('executes the pinned donor operation over HTTP, with a strict identity check and an allowlisted result', async () => {
    const baseUrl = await emulate({ error: 0, message: 'Success', data: { ...oa, linked_ZCA: 'fixture-private-value' } });
    const connector = new ZaloOaReadConnector({ ...config, baseUrl });
    await expect(connector.readInfo()).resolves.toEqual({
      accountId: config.accountId, name: oa.name, isVerified: true, completeness: 'UNKNOWN',
    });
    expect(requests).toEqual([{ url: '/v2.0/oa/getoa', method: 'GET', token: config.accessToken }]);
  });

  it('adapts the pinned profile and follower request group with bounded, minimized output', async () => {
    const baseUrl = await emulate({ error: 0, data: { oa_id: config.accountId, user_id: '9007199254740994' } });
    const connector = new ZaloOaReadConnector({ ...config, baseUrl });
    await expect(connector.readProfile('9007199254740994')).resolves.toMatchObject({ observed: true, completeness: 'UNKNOWN' });
    expect(requests[0].url).toContain('/v3.0/oa/user/detail?data=%7B%22user_id%22%3A%229007199254740994%22%7D');
  });

  it('bounds follower page requests and returns only the count', async () => {
    const baseUrl = await emulate({ error: 0, data: { oa_id: config.accountId, users: [{ user_id: '9007199254740994', name: 'private' }] } });
    const connector = new ZaloOaReadConnector({ ...config, baseUrl });
    await expect(connector.readFollowerPage(0, 50)).resolves.toEqual({ observedCount: 1, completeness: 'UNKNOWN' });
    expect(requests[0].url).toContain('/v3.0/oa/user/getlist?data=%7B%22offset%22%3A0%2C%22count%22%3A50%7D');
    expect(JSON.stringify(await connector.readFollowerPage(0, 1).catch(error => ({ message: error.message })))).not.toContain('private');
  });

  it('preserves unknown verification when the OA field is absent', async () => {
    const baseUrl = await emulate({ error: 0, data: { oa_id: oa.oa_id, name: oa.name } });
    await expect(new ZaloOaReadConnector({ ...config, baseUrl }).readInfo()).resolves.toMatchObject({ isVerified: null });
  });

  it.each([
    { value: { error: 0, data: { ...oa, oa_id: '123' } }, code: 'ZALO_OA_SCOPE_MISMATCH' },
    { value: { error: 0, data: { ...oa, is_verified: 'true' } }, code: 'ZALO_OA_SCHEMA_INVALID' },
    { value: { data: oa }, code: 'ZALO_OA_SCHEMA_INVALID' },
    { value: { error: -216, message: 'provider-secret' }, code: 'AUTH_EXPIRED' },
    { value: { error: -32, message: 'provider-secret' }, code: 'RATE_LIMITED' },
    { value: { error: -9, message: 'provider-secret' }, code: 'ZALO_OA_PROVIDER_REJECTED' },
  ])('fails closed on $code without exposing provider bodies', async ({ value, code }) => {
    const baseUrl = await emulate(value);
    await expect(new ZaloOaReadConnector({ ...config, baseUrl }).readInfo()).rejects.toMatchObject({ message: code });
  });

  it('rejects non-loopback and non-fixture credentials before sending a request', async () => {
    const baseUrl = await emulate({});
    expect(() => new ZaloOaReadConnector({ ...config, baseUrl: 'https://openapi.zalo.me' }))
      .toThrow('PROVIDER_BASE_NOT_ALLOWLISTED');
    expect(() => new ZaloOaReadConnector({ ...config, baseUrl, accessToken: 'unknown-token' }))
      .toThrow('FABRICATED_FIXTURE_TOKEN_REQUIRED');
    expect(requests).toHaveLength(0);
  });

  it('rejects redirects without following the location', async () => {
    const baseUrl = await emulate({}, 302, '/other');
    await expect(new ZaloOaReadConnector({ ...config, baseUrl }).readInfo()).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE' });
    expect(requests).toHaveLength(1);
  });

  it('reports HTTP rate limiting without an adapter retry', async () => {
    const baseUrl = await emulate({ error: -1 }, 429);
    await expect(new ZaloOaReadConnector({ ...config, baseUrl }).readInfo()).rejects.toMatchObject({ code: 'RATE_LIMITED', status: 429 });
    expect(requests).toHaveLength(1);
  });

  it('rejects an oversized successful response before parsing', async () => {
    const baseUrl = await emulate({ error: 0, data: { ...oa, extra: 'x'.repeat(64 * 1024) } });
    await expect(new ZaloOaReadConnector({ ...config, baseUrl }).readInfo()).rejects.toThrow('ZALO_OA_RESPONSE_TOO_LARGE');
  });
});
