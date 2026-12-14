import { createHmac, randomBytes } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MetaLeadAdsConnector } from '../adapters/meta-lead-ads/meta-lead-ads-connector';
import { IntegrationIntake } from '../application/integration/intake';
import { sign } from '../application/integration/token';
import type { HybridFixtureReader } from '../ports/hybrid-fixture-reader';
import { IntegrationError, type IntegrationScope } from '../ports/integration';
import { META_LEAD_ADS_FIXTURE_FACTORY, type MetaLeadAdsScope } from '../ports/meta-lead-ads-fixture';
import { MetaLeadAdsFixtureController } from './meta-lead-ads-fixture.controller';

const pageId = '1234567890123456';
const formId = '2345678901234567';
const leadId = '3456789012345678';
const active = { kid: 'fixture', state: 'active' as const, secret: randomBytes(32).toString('hex') };
const scope = {
  workspaceId: 'fixture-workspace',
  connectionId: 'fixture-meta-lead',
  accountId: '9876543210123456',
  providerSurface: 'meta-lead-ads',
  pageId,
  target: { leadId: `fixture-${leadId}` },
} as unknown as IntegrationScope;
const { mockedScopes, mockedActive } = vi.hoisted(() => ({
  mockedScopes: [] as IntegrationScope[],
  mockedActive: [] as { kid: string; secret: string; state: 'active' }[],
}));

// The owner adds the common surface registry. Exercise real signed grants
// using the configured scope while keeping this controller test isolated.
vi.mock('../application/integration/config', async importOriginal => ({
  ...await importOriginal<typeof import('../application/integration/config')>(),
  loadConfig: () => ({ issuer: null, keys: mockedActive, active: mockedActive[0], scopes: mockedScopes }),
}));

const event = { field: 'leadgen', value: { page_id: pageId, form_id: formId, leadgen_id: leadId } };
const appSecret = 'meta-lead-webhook-fixture-' + randomBytes(32).toString('hex');
function rawWebhook(changes: unknown[] = [event]): Buffer {
  return Buffer.from(JSON.stringify({ object: 'page', entry: [{ id: pageId, changes }] }, null, 2));
}
function signed(raw: Uint8Array): string {
  return 'sha256=' + createHmac('sha256', appSecret).update(raw).digest('hex');
}

describe('Meta Lead Ads fixture HTTP route', () => {
  let app: NestFastifyApplication;
  let vendor: Server;
  let requests: string[];
  let token: string;
  let invoke: ReturnType<typeof vi.fn<(
    auth: unknown,
    request: { enrollmentId: string; captureId: string; sequence: number },
    reader: HybridFixtureReader,
  ) => Promise<Record<string, unknown>>>>;

  beforeEach(async () => {
    mockedScopes.splice(0, mockedScopes.length, scope);
    mockedActive.splice(0, mockedActive.length, active);
    requests = [];
    vendor = createServer((req, res) => {
      requests.push(req.url ?? '');
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({
        id: leadId, form_id: formId, created_time: '2026-11-03T10:30:00+0000',
        field_data: [{ name: 'email', values: ['fixture@example.com'] }],
      }));
    });
    await new Promise<void>(resolve => vendor.listen(0, '127.0.0.1', resolve));
    vi.stubEnv('HYBRID_FIXTURE_ENABLED', 'true');
    vi.stubEnv('META_LEAD_ADS_FIXTURES_JSON', JSON.stringify([{
      workspaceId: scope.workspaceId, connectionId: scope.connectionId, accountId: scope.accountId, pageId, formId,
      baseUrl: `http://127.0.0.1:${(vendor.address() as AddressInfo).port}`,
      accessToken: 'meta-fixture-lead-read', appSecret, expiresAt: new Date(Date.now() + 60_000).toISOString(),
    }]));
    token = sign({ id: 'fixture-grant', scope, expiresAt: new Date(Date.now() + 60_000).toISOString() }, active);
    invoke = vi.fn(async (_auth, _request, reader) => ({
      receiptId: 'fixture-receipt', disposition: 'stored', observation: await reader.read(scope),
    }));
    const module = await Test.createTestingModule({
      controllers: [MetaLeadAdsFixtureController],
      providers: [
        { provide: IntegrationIntake, useValue: { appendHybridProvider: invoke } },
        { provide: META_LEAD_ADS_FIXTURE_FACTORY, useValue: (scope: MetaLeadAdsScope) => new MetaLeadAdsConnector(scope) },
      ],
    }).compile();
    app = module.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    await app.close();
    vendor.closeAllConnections();
    await new Promise<void>((resolve, reject) => vendor.close(error => error ? reject(error) : resolve()));
  });

  function submit(raw = rawWebhook(), signature = signed(raw), bearer = token) {
    return app.inject({
      method: 'POST', url: '/hybrid/meta-lead-ads/fixture',
      headers: { authorization: 'Bearer ' + bearer, 'x-hub-signature-256': signature },
      payload: { enrollmentId: 'fixture-grant', captureId: 'fixture-capture', sequence: 1, payloadBase64: raw.toString('base64') },
    });
  }

  it('passes a minimized scoped observation to intake after signed transport verification', async () => {
    const response = await submit();
    expect(response.statusCode).toBe(201);
    expect(invoke).toHaveBeenCalledWith('Bearer ' + token, {
      enrollmentId: 'fixture-grant', captureId: 'fixture-capture', sequence: 1,
    }, expect.any(Object), formId);
    expect(response.json()).toEqual({
      receiptId: 'fixture-receipt', completeness: 'UNKNOWN', disposition: 'stored',
      observation: {
        native: { accountId: scope.accountId, leadId: `fixture-${leadId}` },
        facts: { providerResourceId: leadId, formId, createdAt: '2026-11-03T10:30:00.000Z', deliverySource: 'SIGNED_WEBHOOK' },
      },
    });
    expect(requests).toHaveLength(1);
    const limited = await submit();
    expect(limited.statusCode).toBe(429);
    expect(requests).toHaveLength(1);
  });

  it('checks signature and exact event scope before intake replay lookup or vendor traffic', async () => {
    const payload = rawWebhook();
    const tampered = await submit(Buffer.concat([payload, Buffer.from(' ')]), signed(payload));
    expect(tampered.json()).toEqual({ code: 'INVALID_SIGNATURE' });
    const wrongLead = await submit(rawWebhook([{ ...event, value: { ...event.value, leadgen_id: '42' } }]));
    expect(wrongLead.statusCode).toBe(403);
    const batch = await submit(rawWebhook([event, event]));
    expect(batch.json()).toEqual({ code: 'INVALID_WEBHOOK' });
    const wrongGrant = await submit(payload, signed(payload), 'invalid-grant');
    expect(wrongGrant.statusCode).toBe(401);
    expect(invoke).not.toHaveBeenCalled();
    expect(requests).toHaveLength(0);
  });

  it('limits the contact-field probe to opted-in synthetic test deployments', async () => {
    const [binding] = JSON.parse(process.env.META_LEAD_ADS_FIXTURES_JSON!);
    vi.stubEnv('META_LEAD_ADS_FIXTURES_JSON', JSON.stringify([{ ...binding, syntheticContactFields: true }]));
    vi.stubEnv('DEPLOYMENT_MODE', 'test');
    vi.stubEnv('APP_MODE', 'pilot');
    expect((await submit()).statusCode).toBe(503);
    expect(requests).toHaveLength(0);
    vi.stubEnv('APP_MODE', 'test');
    const response = await submit();
    expect(response.statusCode).toBe(201);
    expect(response.json().observation.facts.submittedContactFields).toEqual({ email: 'PRESENT' });
    expect(response.body).not.toContain('fixture@example.com');
  });

  it('lets intake deny inactive principals or replay a receipt without starting the reader', async () => {
    invoke.mockRejectedValueOnce(new IntegrationError('ENROLLMENT_PRINCIPAL_INACTIVE', 401));
    expect((await submit()).json()).toEqual({ code: 'ENROLLMENT_PRINCIPAL_INACTIVE' });
    invoke.mockResolvedValueOnce({ receiptId: 'fixture-receipt', disposition: 'duplicate' });
    expect((await submit()).json()).toEqual({
      receiptId: 'fixture-receipt', disposition: 'duplicate', completeness: 'UNKNOWN',
    });
    expect(requests).toHaveLength(0);
  });

  it('fails closed with 404 HYBRID_DISABLED in pilot, staging, or production modes even when HYBRID_FIXTURE_ENABLED=true (GR02-H-07)', async () => {
    const blockedEnvs: Array<Record<string, string>> = [
      { DEPLOYMENT_MODE: 'pilot' },
      { DEPLOYMENT_MODE: 'PILOT' },
      { DEPLOYMENT_MODE: 'staging' },
      { DEPLOYMENT_MODE: 'production' },
      { NODE_ENV: 'production' },
    ];
    for (const overrides of blockedEnvs) {
      vi.unstubAllEnvs();
      vi.stubEnv('HYBRID_FIXTURE_ENABLED', 'true');
      vi.stubEnv('META_LEAD_ADS_FIXTURES_JSON', JSON.stringify([{
        workspaceId: scope.workspaceId, connectionId: scope.connectionId, accountId: scope.accountId, pageId, formId,
        baseUrl: `http://127.0.0.1:${(vendor.address() as AddressInfo).port}`,
        accessToken: 'meta-fixture-lead-read', appSecret, expiresAt: new Date(Date.now() + 60_000).toISOString(),
      }]));
      for (const [k, v] of Object.entries(overrides)) vi.stubEnv(k, v);

      const postRead = await submit();
      expect(postRead.statusCode).toBe(404);
      expect(postRead.json()).toEqual({ code: 'HYBRID_DISABLED' });

      const getOne = await app.inject({
        method: 'GET', url: `/hybrid/meta-lead-ads/fixture/observations/${leadId}`,
        headers: { authorization: 'Bearer ' + token },
      });
      expect(getOne.statusCode).toBe(404);
      expect(getOne.json()).toEqual({ code: 'HYBRID_DISABLED' });

      const getList = await app.inject({
        method: 'GET', url: '/hybrid/meta-lead-ads/fixture/observations',
        headers: { authorization: 'Bearer ' + token },
      });
      expect(getList.statusCode).toBe(404);
      expect(getList.json()).toEqual({ code: 'HYBRID_DISABLED' });

      const postRecover = await app.inject({
        method: 'POST', url: '/hybrid/meta-lead-ads/fixture/recover',
        headers: { authorization: 'Bearer ' + token },
        payload: {},
      });
      expect(postRecover.statusCode).toBe(404);
      expect(postRecover.json()).toEqual({ code: 'HYBRID_DISABLED' });

      const postDiscover = await app.inject({
        method: 'POST', url: '/hybrid/meta-lead-ads/fixture/discover',
        headers: { authorization: 'Bearer ' + token },
        payload: {},
      });
      expect(postDiscover.statusCode).toBe(404);
      expect(postDiscover.json()).toEqual({ code: 'HYBRID_DISABLED' });
    }
    expect(invoke).not.toHaveBeenCalled();
    expect(requests).toHaveLength(0);
  });
});
