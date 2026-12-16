import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { AppModule } from '../src/app.module';
import { IntegrationIntake } from '../src/application/integration/intake';
import { BrowserSessionService } from '../src/infra/auth/browser-session.service';
import { JwksKeyStore } from '../src/infra/auth/jwks-key-store';
import { OIDC_AUTHENTICATOR } from '../src/infra/auth/oidc-auth.module';
import { OidcAuthenticator } from '../src/infra/auth/oidc-authenticator';
import { createTestKey, mintToken, testConfig } from '../src/infra/auth/oidc-test-kit';
import { OidcTokenVerifier } from '../src/infra/auth/oidc-token-verifier';
import { Migrator, loadMigrations } from '../src/infra/postgres/migrator';
import { PostgresService } from '../src/infra/postgres/postgres.service';
import { MEMBERSHIP_STORE, type MembershipStore } from '../src/ports/auth';
import { BROWSER_SESSION } from '../src/ports/browser-session';
import { verifyJ02Downstream, type JourneyActor } from './j02-a-downstream';
import { META_J02_FIXTURE_EMAIL } from '../src/ports/meta-lead-ads-fixture';

type Check = { status: 'verified' | 'blocked'; detail: string };

export type J02ARuntimeReport = {
  runtime: 'started' | 'blocked';
  postgres: Check;
  oidc: Check;
  csrf: Check;
  prerequisites: readonly string[];
};

const ENV_KEYS = [
  'DEPLOYMENT_MODE', 'NODE_ENV', 'APP_MODE', 'PILOT_STORE_MODE', 'DATABASE_URL',
  'AUTH_MODE', 'OIDC_ISSUER', 'OIDC_AUDIENCE', 'OIDC_JWKS_URI', 'OIDC_BROWSER_ENABLED',
  'OIDC_BROWSER_ORIGIN', 'OIDC_AUTHORIZATION_ENDPOINT', 'OIDC_TOKEN_ENDPOINT', 'OIDC_CLIENT_ID',
  'AUTH_DEV_UNSIGNED_TOKENS', 'DEMO_WORKSPACES', 'BOOTSTRAP_TOKEN',
  'AIL_RESEARCH_ENABLED', 'AIL_ISSUER_SECRET_ENABLED', 'AIL_ISSUER_SECRET',
  'AIL_SIGNING_SECRET', 'AIL_SIGNING_KEYS', 'AIL_WORKSPACE_ID', 'AIL_CONNECTION_ID',
  'AIL_ACCOUNT_ID', 'AIL_PAGE_ID', 'AIL_SCOPE_ALLOWLIST', 'HYBRID_FIXTURE_ENABLED',
  'META_LEAD_ADS_FIXTURES_JSON', 'NS_J02_META_REVIEW_TOKEN', 'NS_J02_META_FORM_ID',
  'SOURCE_INTEGRATION_SYNTHETIC_ENABLED', 'DISTRIBUTION_ENABLED', 'DISTRIBUTION_ALLOWED_WORKSPACES',
] as const;

const SESSION_ORIGIN = 'http://127.0.0.1:3100';

export const J02_A_HOSTED_PREREQUISITES = Object.freeze([
  'TEST_DATABASE_URL pointing to a reachable PostgreSQL 16 database with the current migration registry applied (or creatable by Migrator)',
  'AUTH_MODE=oidc with signed asymmetric JWT verification (OidcTokenVerifier + JWKS) and server-side MembershipStore',
  'BrowserSessionService enabled with Origin + X-CSRF-Token enforcement on mutating /v1/pilot/* routes',
  'Synthetic Meta Lead Ads fixture opt-in (DEPLOYMENT_MODE=test, NODE_ENV=test, AIL_RESEARCH_ENABLED=true, HYBRID_FIXTURE_ENABLED=true)',
]);

const snapshotEnv = () => Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
const restoreEnv = (snapshot: Record<string, string | undefined>) => {
  for (const k of ENV_KEYS) if (snapshot[k] === undefined) delete process.env[k]; else process.env[k] = snapshot[k];
};
const clearManagedEnv = () => { for (const k of ENV_KEYS) delete process.env[k]; };
const browserSessionConfig = (clientId: string) => ({
  oidc: testConfig(), origin: SESSION_ORIGIN, authorizationEndpoint: 'http://127.0.0.1:3200/authorize',
  tokenEndpoint: 'http://127.0.0.1:3200/token', clientId, redirectUri: `${SESSION_ORIGIN}/v1/auth/callback`, secure: false,
});

/**
 * Probes actual runtime behavior from the running Nest + Fastify process.
 * Never trusts environment self-attestation flags for OIDC or CSRF, and never
 * fabricates Meta acquisition, admission, or qualification outcomes.
 */
async function probeJ02ARuntime(
  app: NestFastifyApplication,
  probes: { signedBearer: string; unsignedDevToken: string; sessionCookie: string; csrfToken: string },
): Promise<J02ARuntimeReport> {
  const server = app.getHttpAdapter().getInstance();

  const readiness = await server.inject({ method: 'GET', url: '/health/readiness' });
  let postgres: Check;
  try {
    const body = readiness.json() as {
      status?: string;
      checks?: { store?: { mode?: string; durable?: boolean }; database?: { status?: string } };
    };
    postgres =
      readiness.statusCode === 200 &&
      body.status === 'ok' &&
      body.checks?.store?.mode === 'postgres' &&
      body.checks.store.durable === true &&
      body.checks.database?.status === 'ok'
        ? { status: 'verified', detail: 'PostgreSQL-backed readiness is healthy and durable' }
        : {
            status: 'blocked',
            detail: `PostgreSQL durable readiness unavailable (HTTP ${readiness.statusCode}, mode=${body.checks?.store?.mode ?? 'unknown'}, durable=${String(body.checks?.store?.durable ?? false)})`,
          };
  } catch {
    postgres = { status: 'blocked', detail: `Readiness returned non-JSON response (HTTP ${readiness.statusCode})` };
  }

  const unsignedAttempt = await server.inject({
    method: 'GET',
    url: '/v1/pilot/queue',
    headers: { authorization: `Bearer ${probes.unsignedDevToken}` },
  });
  const signedAttempt = await server.inject({
    method: 'GET',
    url: '/v1/pilot/queue',
    headers: { authorization: `Bearer ${probes.signedBearer}` },
  });
  const oidc: Check =
    unsignedAttempt.statusCode === 401 && signedAttempt.statusCode === 200
      ? { status: 'verified', detail: 'OIDC JWT verifier rejected unsigned token (401) and authorized signed membership (200)' }
      : {
          status: 'blocked',
          detail: `OIDC verification failed runtime probe (unsigned=${unsignedAttempt.statusCode}, signed=${signedAttempt.statusCode})`,
        };

  const missingCsrf = await server.inject({
    method: 'POST',
    url: '/v1/pilot/meta-observation-admissions',
    headers: { cookie: probes.sessionCookie },
    payload: {},
  });
  const wrongOrigin = await server.inject({
    method: 'POST',
    url: '/v1/pilot/meta-observation-admissions',
    headers: { cookie: probes.sessionCookie, origin: 'https://evil.invalid', 'x-csrf-token': probes.csrfToken },
    payload: {},
  });
  const codeOf = (res: { json: () => unknown }) => {
    try { return (res.json() as { code?: string }).code; } catch { return undefined; }
  };
  const missingCode = codeOf(missingCsrf);
  const wrongOriginCode = codeOf(wrongOrigin);
  const csrf: Check =
    missingCsrf.statusCode === 403 && missingCode === 'CSRF_REQUIRED' &&
    wrongOrigin.statusCode === 403 && wrongOriginCode === 'CSRF_REQUIRED'
      ? { status: 'verified', detail: 'BrowserSessionService enforced Origin + X-CSRF-Token (403 CSRF_REQUIRED)' }
      : {
          status: 'blocked',
          detail: `CSRF hook probe failed (missing=${missingCsrf.statusCode}/${missingCode ?? 'none'}, wrongOrigin=${wrongOrigin.statusCode}/${wrongOriginCode ?? 'none'})`,
        };

  return {
    runtime: postgres.status === 'verified' && oidc.status === 'verified' && csrf.status === 'verified' ? 'started' : 'blocked',
    postgres,
    oidc,
    csrf,
    prerequisites: J02_A_HOSTED_PREREQUISITES,
  };
}

async function bootOidcSessionApp(options: { workspaceId: string; subject: string; kid: string; clientId: string }) {
  const config = browserSessionConfig(options.clientId);
  const key = await createTestKey(options.kid);
  const signedBearer = await mintToken(key, { sub: options.subject });
  const exchange = new Map([[options.subject, signedBearer]]);
  const unsignedDevToken = Buffer.from(
    JSON.stringify({ workspaceId: options.workspaceId, userId: 'forged', role: 'admin' }),
  ).toString('base64');

  const keys = new JwksKeyStore(async () => ({ keys: [key.publicJwk] }), {
    cacheMaxAgeMs: 600_000,
    refetchCooldownMs: 30_000,
  });
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(OIDC_AUTHENTICATOR)
    .useFactory({
      inject: [MEMBERSHIP_STORE],
      factory: (members: MembershipStore) => new OidcAuthenticator(new OidcTokenVerifier(config.oidc, keys), members),
    })
    .overrideProvider(BROWSER_SESSION)
    .useFactory({
      inject: [OIDC_AUTHENTICATOR],
      factory: (auth: OidcAuthenticator) =>
        new BrowserSessionService(config, auth, async (code) => {
          const accessToken = exchange.get(code);
          if (!accessToken) throw new Error('unknown synthetic authorization code');
          exchange.delete(code);
          return { accessToken, subject: code, expiresAt: Date.now() + 300_000 };
        }),
    })
    .compile();

  const granted = await moduleRef.get<MembershipStore>(MEMBERSHIP_STORE).grant({
    workspaceId: options.workspaceId,
    issuer: config.oidc.issuer,
    subject: options.subject,
    baseRole: 'admin',
  });

  const app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter(), { logger: false });
  app.setGlobalPrefix('v1', { exclude: ['health', 'health/readiness', 'v1/health', 'v1/health/readiness'] });
  await app.init();
  await app.getHttpAdapter().getInstance().ready();

  async function signIn(subject: string, baseRole: 'admin' | 'manager' | 'sales', grant?: { userId: string }): Promise<JourneyActor> {
    const membership = grant ?? await moduleRef.get<MembershipStore>(MEMBERSHIP_STORE).grant({
      workspaceId: options.workspaceId, issuer: config.oidc.issuer, subject, baseRole,
    });
    if (!exchange.has(subject)) exchange.set(subject, await mintToken(key, { sub: subject }));
    const start = await app.inject({ method: 'GET', url: '/v1/auth/login' });
    expect(start.statusCode).toBe(302);
    const redirect = new URL(String(start.headers.location));
    const loginCookie = start.cookies.find((c) => c.name === 'north_login')!;
    const callback = await app.inject({
      method: 'GET',
      url: '/v1/auth/callback?' + new URLSearchParams({ state: redirect.searchParams.get('state')!, code: subject }),
      headers: { cookie: `north_login=${loginCookie.value}` },
    });
    expect(callback.statusCode).toBe(302);
    const sessionCookie = `north_session=${callback.cookies.find((c) => c.name === 'north_session')!.value}`;
    const view = await app.inject({ method: 'GET', url: '/v1/auth/session', headers: { cookie: sessionCookie } });
    expect(view.statusCode).toBe(200);
    const sessionBody = view.json();
    expect(sessionBody).toMatchObject({ authenticated: true, context: { workspaceId: options.workspaceId, userId: membership.userId, role: baseRole } });
    expect(sessionBody.csrfToken).toEqual(expect.any(String));
    return { userId: membership.userId, sessionCookie, csrfToken: sessionBody.csrfToken };
  }
  const operator = await signIn(options.subject, 'admin', granted);
  return { app, actorUserId: operator.userId, ...operator, signedBearer, unsignedDevToken, signIn };
}

describe('J02-A HTTP runtime probe (Nest + OIDC + CSRF without PostgreSQL)', () => {
  const saved = snapshotEnv();
  let runtime: Awaited<ReturnType<typeof bootOidcSessionApp>>;

  beforeAll(async () => {
    clearManagedEnv();
    const oidc = testConfig();
    Object.assign(process.env, {
      DEPLOYMENT_MODE: 'test',
      NODE_ENV: 'test',
      PILOT_STORE_MODE: 'memory',
      AUTH_MODE: 'oidc',
      OIDC_ISSUER: oidc.issuer,
      OIDC_AUDIENCE: oidc.audiences.join(','),
      OIDC_JWKS_URI: oidc.jwksUri,
      // Deliberately enabled to verify OIDC mode ignores legacy dev tokens.
      AUTH_DEV_UNSIGNED_TOKENS: 'true',
    });
    runtime = await bootOidcSessionApp({
      workspaceId: 'ws-j02-probe',
      subject: 'j02-operator',
      kid: 'j02-probe-kid',
      clientId: 'north-j02-probe',
    });
  });

  afterAll(async () => {
    try { await runtime?.app?.close(); } finally { restoreEnv(saved); }
  });

  it('verifies live OIDC and CSRF hooks while reporting PostgreSQL as blocked without claiming a J02 pass', async () => {
    const report = await probeJ02ARuntime(runtime.app, runtime);
    expect(report.oidc.status).toBe('verified');
    expect(report.csrf.status).toBe('verified');
    expect(report.postgres.status).toBe('blocked');
    expect(report.runtime).toBe('blocked');
    expect(report.prerequisites).toEqual(J02_A_HOSTED_PREREQUISITES);
  });
});

// Hosted-ready PostgreSQL suite: executes when TEST_DATABASE_URL is supplied; never claims pass without PG.
const pgSuite = process.env.TEST_DATABASE_URL ? describe : describe.skip;

pgSuite('J02-A hosted runtime journey (Nest + PostgreSQL + OIDC + CSRF + Meta admission + qualification)', () => {
  const saved = snapshotEnv();
  const workspaceId = `j02-runtime-${randomUUID()}`;
  const pageId = '1234567890123456';
  const formId = '2345678901234567';
  const providerLeadId = '3456789012345678';
  const appSecret = 'meta-lead-webhook-fixture-' + randomBytes(32).toString('hex');
  const operatorSub = `j02-admin-${randomUUID()}`;

  const leadScope = {
    workspaceId, connectionId: 'fixture-j02-lead', accountId: '4567890123456789',
    providerSurface: 'meta-lead-ads', pageId, target: { leadId: `fixture-${providerLeadId}` },
  };
  const formScope = {
    workspaceId, connectionId: 'fixture-j02-form', accountId: pageId,
    providerSurface: 'meta-lead-forms', pageId, target: { formId: `fixture-${formId}` },
  };

  let db: PostgresService;
  let emulator: Server;
  let runtime: Awaited<ReturnType<typeof bootOidcSessionApp>>;

  beforeAll(async () => {
    clearManagedEnv();
    emulator = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        id: providerLeadId, form_id: formId, created_time: '2026-11-03T10:30:00+0000',
        field_data: [{ name: 'email', values: [META_J02_FIXTURE_EMAIL] }, { name: 'phone_number', values: [] }],
      }));
    });
    await new Promise<void>((resolve) => emulator.listen(0, '127.0.0.1', resolve));
    const emulatorBaseUrl = `http://127.0.0.1:${(emulator.address() as AddressInfo).port}`;

    const oidc = testConfig();
    Object.assign(process.env, {
      DEPLOYMENT_MODE: 'test', NODE_ENV: 'test', APP_MODE: 'test', DISTRIBUTION_ENABLED: 'true', DISTRIBUTION_ALLOWED_WORKSPACES: workspaceId,
      PILOT_STORE_MODE: 'postgres', DATABASE_URL: process.env.TEST_DATABASE_URL,
      AUTH_MODE: 'oidc', OIDC_ISSUER: oidc.issuer, OIDC_AUDIENCE: oidc.audiences.join(','), OIDC_JWKS_URI: oidc.jwksUri,
      AIL_RESEARCH_ENABLED: 'true', HYBRID_FIXTURE_ENABLED: 'true',
      AIL_SIGNING_SECRET: randomBytes(32).toString('hex'),
      AIL_SCOPE_ALLOWLIST: JSON.stringify([leadScope, formScope]),
      META_LEAD_ADS_FIXTURES_JSON: JSON.stringify([leadScope, formScope].map((binding) => ({
        workspaceId, connectionId: binding.connectionId, accountId: binding.accountId,
        pageId, formId, baseUrl: emulatorBaseUrl, accessToken: 'meta-fixture-j02-runtime',
        appSecret, expiresAt: '2099-01-01T00:00:00Z',
        ...(binding === leadScope ? { syntheticContactFields: true } : {}),
      }))),
    });

    db = new PostgresService({ connectionString: process.env.TEST_DATABASE_URL });
    await new Migrator(db, loadMigrations()).up();
    await db.query('INSERT INTO workspace(id,name) VALUES($1,$1)', [workspaceId]);

    runtime = await bootOidcSessionApp({
      workspaceId,
      subject: operatorSub,
      kid: 'j02-hosted-kid',
      clientId: 'north-j02-hosted',
    });
  });

  afterAll(async () => {
    try { await runtime?.app?.close(); } finally {
      emulator?.closeAllConnections();
      if (emulator) await new Promise<void>((resolve) => emulator.close(() => resolve()));
      await db?.onModuleDestroy();
      restoreEnv(saved);
    }
  });

  it('carries admitted Meta evidence through qualification, human handoff, Sales execution and Manager review', async () => {
    const report = await probeJ02ARuntime(runtime.app, runtime);
    expect(report.runtime).toBe('started');
    expect(report.postgres.status).toBe('verified');
    expect(report.oidc.status).toBe('verified');
    expect(report.csrf.status).toBe('verified');

    const http = runtime.app.getHttpAdapter().getInstance();
    const csrfHeaders = { cookie: runtime.sessionCookie, origin: SESSION_ORIGIN, 'x-csrf-token': runtime.csrfToken };

    // 1. Issue real enrollments via authenticated HTTP (OIDC + CSRF).
    const leadGrantRes = await http.inject({
      method: 'POST', url: '/v1/integration/enrollments', headers: csrfHeaders,
      payload: { connectionId: leadScope.connectionId },
    });
    expect(leadGrantRes.statusCode, leadGrantRes.body).toBe(201);
    const leadGrant = leadGrantRes.json() as { enrollmentId: string; token: string };

    const formGrantRes = await http.inject({
      method: 'POST', url: '/v1/integration/enrollments', headers: csrfHeaders,
      payload: { connectionId: formScope.connectionId },
    });
    expect(formGrantRes.statusCode, formGrantRes.body).toBe(201);
    const formGrant = formGrantRes.json() as { enrollmentId: string; token: string };

    // 2. Acquire synthetic Meta Lead Ads observation via signed webhook + SDK fixture route.
    const rawWebhook = Buffer.from(JSON.stringify({
      object: 'page',
      entry: [{ id: pageId, changes: [{ field: 'leadgen', value: { leadgen_id: providerLeadId, page_id: pageId, form_id: formId } }] }],
    }));
    const signature = 'sha256=' + createHmac('sha256', appSecret).update(rawWebhook).digest('hex');
    const acquisitionRes = await http.inject({
      method: 'POST', url: '/v1/hybrid/meta-lead-ads/fixture',
      headers: { authorization: `Bearer ${leadGrant.token}`, 'x-hub-signature-256': signature },
      payload: {
        enrollmentId: leadGrant.enrollmentId, captureId: `j02-runtime-capture-${randomUUID()}`,
        sequence: 1, payloadBase64: rawWebhook.toString('base64'),
      },
    });
    expect(acquisitionRes.statusCode, acquisitionRes.body).toBe(201);
    const acquisition = acquisitionRes.json() as { receiptId: string; disposition: string; completeness: string };
    expect(acquisition).toMatchObject({ disposition: 'stored', completeness: 'UNKNOWN' });
    const receiptRow = await db.query('SELECT metadata FROM integration_receipt WHERE id=$1', [acquisition.receiptId]);
    expect(JSON.stringify(receiptRow.rows[0])).not.toContain(META_J02_FIXTURE_EMAIL);

    // 3. Create existing Lead via real pilot intake HTTP command (no fabricated intermediate outcomes).
    const intakeRes = await http.inject({
      method: 'POST', url: '/v1/pilot/scenarios', headers: csrfHeaders,
      payload: {
        displayName: 'Synthetic J02 runtime parent', utterance: 'Interested in grade 6 English evening class',
        speaker: 'customer', connection: 'manual', externalRecordId: `j02-lead-${randomUUID()}`, isSynthetic: true,
      },
    });
    expect(intakeRes.statusCode, intakeRes.body).toBe(201);
    const { leadId } = intakeRes.json() as { leadId: string };
    const leadBefore = (await http.inject({
      method: 'GET', url: `/v1/pilot/leads/${leadId}`, headers: { cookie: runtime.sessionCookie },
    })).json() as { version: number; sourceEnvelopeId: string; lead: { id: string; status: string; owner: string }; outcomes: unknown[]; workItems: unknown[] };
    expect(leadBefore.lead).toMatchObject({ id: leadId, status: 'New', owner: runtime.actorUserId });
    expect(leadBefore.outcomes).toEqual([]);
    expect(leadBefore.workItems).toEqual([]);

    // 4. Admit acquired Meta observation to the existing Lead via HTTP admission authority.
    process.env.NS_J02_META_REVIEW_TOKEN = formGrant.token;
    process.env.NS_J02_META_FORM_ID = formId;
    const admissionRes = await http.inject({
      method: 'POST', url: '/v1/pilot/meta-observation-admissions', headers: csrfHeaders,
      payload: {
        formId, nativeLeadId: providerLeadId, receiptId: acquisition.receiptId,
        leadId, expectedLeadVersion: leadBefore.version, idempotencyKey: `j02-admit-${acquisition.receiptId}`,
      },
    });
    expect(admissionRes.statusCode, admissionRes.body).toBe(201);
    const admission = admissionRes.json() as {
      record: { admissionId: string; leadId: string; commercialEnvelopeId: string; nativeObservationId: string; providerLeadId: string; receiptId: string };
    };
    expect(admission.record).toMatchObject({ leadId, providerLeadId, receiptId: acquisition.receiptId });
    expect(admission.record.commercialEnvelopeId).not.toBe(leadBefore.sourceEnvelopeId);

    // 5. Resolve protected contact via admitted HTTP route.
    const contactRes = await http.inject({
      method: 'POST', url: '/v1/pilot/meta-observation-admissions/contact', headers: csrfHeaders,
      payload: { formId, nativeLeadId: providerLeadId, leadId, receiptId: acquisition.receiptId },
    });
    expect(contactRes.statusCode, contactRes.body).toBe(201);
    const contact = contactRes.json() as { kind: 'email'; value: string };
    expect(contact).toMatchObject({ kind: 'email', value: META_J02_FIXTURE_EMAIL });

    // 6. Qualification with unrelated sourceEvidenceRef fails closed (422).
    const wrongRefRes = await http.inject({
      method: 'POST', url: `/v1/pilot/leads/${leadId}/qualification`, headers: csrfHeaders,
      payload: {
        nativeObservationId: admission.record.nativeObservationId, providerLeadId,
        sourceEvidenceRef: randomUUID(), contactKind: contact.kind, contactValue: contact.value,
        contactValidity: 'valid', requirements: 'Grade 6 English evening class',
        decision: 'qualified', expectedLeadVersion: leadBefore.version, idempotencyKey: `j02-qual-wrong-${randomUUID()}`,
      },
    });
    expect(wrongRefRes.statusCode, wrongRefRes.body).toBe(422);
    expect(wrongRefRes.json()).toMatchObject({ code: 'EVIDENCE_NOT_RELATED' });

    // 7. Record qualification using the authoritative admitted commercialEnvelopeId, verify replay + conflict.
    const qualPayload = {
      nativeObservationId: admission.record.nativeObservationId, providerLeadId,
      sourceEvidenceRef: admission.record.commercialEnvelopeId, contactKind: contact.kind,
      contactValue: contact.value, contactValidity: 'valid', requirements: 'Grade 6 English evening class',
      decision: 'qualified', expectedLeadVersion: leadBefore.version, idempotencyKey: `j02-qual-${admission.record.admissionId}`,
    };
    const qualRes = await http.inject({
      method: 'POST', url: `/v1/pilot/leads/${leadId}/qualification`, headers: csrfHeaders, payload: qualPayload,
    });
    expect(qualRes.statusCode, qualRes.body).toBe(201);
    expect(qualRes.json()).toMatchObject({
      association: 'EXPLICIT_EXISTING_LEAD', leadVersion: leadBefore.version,
      record: { leadId, sourceEvidenceRef: admission.record.commercialEnvelopeId, nativeObservationId: admission.record.nativeObservationId, providerLeadId, decision: 'qualified' },
    });
    const replayRes = await http.inject({
      method: 'POST', url: `/v1/pilot/leads/${leadId}/qualification`, headers: csrfHeaders, payload: qualPayload,
    });
    expect(replayRes.statusCode, replayRes.body).toBe(201);
    expect(replayRes.json().record).toEqual(qualRes.json().record);
    const conflictRes = await http.inject({
      method: 'POST', url: `/v1/pilot/leads/${leadId}/qualification`, headers: csrfHeaders,
      payload: { ...qualPayload, decision: 'deferred' },
    });
    expect(conflictRes.statusCode, conflictRes.body).toBe(409);
    expect(conflictRes.json()).toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' });

    const latestRes = await http.inject({
      method: 'GET', url: `/v1/pilot/leads/${leadId}/qualification`, headers: { cookie: runtime.sessionCookie },
    });
    expect(latestRes.statusCode).toBe(200);
    expect(latestRes.json()).toEqual({ item: qualRes.json().record, completeness: 'UNKNOWN' });

    const leadAfter = (await http.inject({
      method: 'GET', url: `/v1/pilot/leads/${leadId}`, headers: { cookie: runtime.sessionCookie },
    })).json();
    expect(leadAfter).toMatchObject({ sourceEnvelopeId: leadBefore.sourceEnvelopeId, lead: { id: leadId, status: 'New' }, outcomes: [], workItems: [] });

    // 8. Also verify direct provenance path (original Lead sourceEnvelopeId when no separate admission exists for that Lead).
    const directLeadRes = await http.inject({
      method: 'POST', url: '/v1/pilot/scenarios', headers: csrfHeaders,
      payload: {
        displayName: 'Synthetic J02 direct provenance parent', utterance: 'Direct Meta inquiry',
        speaker: 'customer', connection: 'meta-lead-ads', externalRecordId: `j02-direct-${randomUUID()}`, isSynthetic: true,
      },
    });
    expect(directLeadRes.statusCode, directLeadRes.body).toBe(201);
    const directLeadId = directLeadRes.json().leadId as string;
    const directView = (await http.inject({
      method: 'GET', url: `/v1/pilot/leads/${directLeadId}`, headers: { cookie: runtime.sessionCookie },
    })).json() as { version: number; sourceEnvelopeId: string };
    const directQualRes = await http.inject({
      method: 'POST', url: `/v1/pilot/leads/${directLeadId}/qualification`, headers: csrfHeaders,
      payload: {
        nativeObservationId: admission.record.nativeObservationId, providerLeadId,
        sourceEvidenceRef: directView.sourceEnvelopeId, contactKind: 'unknown', contactValidity: 'unknown',
        requirements: 'Awaiting contact verification', decision: 'deferred',
        expectedLeadVersion: directView.version, idempotencyKey: `j02-direct-qual-${directLeadId}`,
      },
    });
    expect(directQualRes.statusCode, directQualRes.body).toBe(201);
    expect(directQualRes.json()).toMatchObject({
      association: 'EXPLICIT_EXISTING_LEAD',
      record: { leadId: directLeadId, sourceEvidenceRef: directView.sourceEnvelopeId, decision: 'deferred', contactAvailable: false },
    });

    await verifyJ02Downstream({
      app: runtime.app, origin: SESSION_ORIGIN, leadId, leadVersion: leadBefore.version,
      originalEnvelopeId: leadBefore.sourceEnvelopeId, admittedEnvelopeId: admission.record.commercialEnvelopeId,
      contactPayload: { formId, nativeLeadId: providerLeadId, leadId, receiptId: acquisition.receiptId },
      operator: runtime,
      recipient: await runtime.signIn('j02-recipient', 'sales'),
      manager: await runtime.signIn('j02-manager', 'manager'),
      bystander: await runtime.signIn('j02-bystander', 'sales'),
    });

    const intake = runtime.app.get(IntegrationIntake);
    const adminCtx = { workspaceId, userId: runtime.actorUserId, role: 'admin' as const, isDemo: false };
    await intake.revokeAsPrincipal(adminCtx, { enrollmentId: leadGrant.enrollmentId });
    await intake.revokeAsPrincipal(adminCtx, { enrollmentId: formGrant.enrollmentId });
  });
});
