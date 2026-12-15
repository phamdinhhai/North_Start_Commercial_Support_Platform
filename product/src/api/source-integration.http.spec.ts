import { afterEach, describe, expect, it, vi } from 'vitest';
import { Test } from '@nestjs/testing';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { SourceIntegrationController } from './source-integration.controller';
import { SourceIntegrationService } from '../application/source-integration/source-integration.service';
import { SourceFixtureIntake } from '../application/source-integration/fixture-intake';
import { AUTH_CONTEXT_RESOLVER, type AuthContext } from '../ports/auth';
import { CREDENTIAL_BROKER } from '../ports/connector-credential-bundle';
import { SOURCE_OPERATIONAL_MODE, SOURCE_SYNTHETIC_MODE } from '../ports/source-fixture-decoder';
import { SourceIntegrationError, type SourceConnection, type SourceIntegrationStore } from '../ports/source-observation';

describe('source HTTP authorization and errors', () => {
  let app: NestFastifyApplication;
  const id = '00000000-0000-4000-8000-000000000001';
  const admin: AuthContext = { workspaceId: 'local-a', userId: 'admin', role: 'admin', isDemo: false };
  const connection: SourceConnection = { id, workspaceId: 'local-a', provider: 'pancake', route: 'pancake-synthetic', pageId: 'p', status: 'active', health: 'SYNTHETIC_ONLY' };
  async function setup(ctx: AuthContext | null = admin, enabled = true, operationalEnabled?: boolean, env?: NodeJS.ProcessEnv) {
    const operational = operationalEnabled ?? enabled;
    const store = { listConnections: vi.fn().mockResolvedValue([connection]), createConnection: vi.fn().mockResolvedValue(connection),
      revokeConnection: vi.fn().mockResolvedValue({ ...connection, status: 'revoked' }), intake: vi.fn(), evidence: vi.fn().mockResolvedValue([]),
      conversationPage: vi.fn().mockResolvedValue({items:[],nextCursor:null}) } satisfies SourceIntegrationStore;
    const broker = { revoke: vi.fn().mockResolvedValue({ state: 'revoked' }) };
    const authorize = vi.fn().mockRejectedValue(new SourceIntegrationError('LEAD_NOT_FOUND', 404));
    const service = new SourceIntegrationService(store, authorize, operational, { synthetic: enabled, live: operational && !enabled }, env);
    const decoder = { decode: vi.fn(() => { throw new Error('private token raw details'); }), example: () => ({ synthetic: true }) };
    const fixture = new SourceFixtureIntake(service, decoder);
    const module = await Test.createTestingModule({ controllers: [SourceIntegrationController], providers: [
      { provide: AUTH_CONTEXT_RESOLVER, useValue: { resolve: () => ctx } }, { provide: SourceIntegrationService, useValue: service },
      { provide: SourceFixtureIntake, useValue: fixture }, { provide: SOURCE_SYNTHETIC_MODE, useValue: enabled },
      { provide: CREDENTIAL_BROKER, useValue: broker },
      ...(operationalEnabled !== undefined ? [{ provide: SOURCE_OPERATIONAL_MODE, useValue: operationalEnabled }] : []),
    ] }).compile();
    app = module.createNestApplication<NestFastifyApplication>(new FastifyAdapter(), { logger: false });
    app.setGlobalPrefix('v1'); await app.init(); await app.getHttpAdapter().getInstance().ready();
    return { store, decoder, authorize, broker };
  }
  afterEach(async () => { await app?.close(); });
  it('keeps governed draft creation disabled without an explicitly injected provider', async () => {
    const { store, decoder } = await setup();
    const result = await app.inject({
      method: 'POST',
      url: '/v1/source-integrations/connections/' + id + '/governed-tag-proposals',
      payload: { fixture: {}, requestKey: 'synthetic-replay', rationale: 'Fixture only', tagRef: 'tag' },
    });
    expect(result.statusCode).toBe(404);
    expect(result.json()).toEqual({ code: 'SOURCE_GOVERNED_PROPOSAL_DISABLED' });
    expect(decoder.decode).not.toHaveBeenCalled();
    expect(store.intake).not.toHaveBeenCalled();
  });
  it.each([{ ctx: null, enabled: true, status: 401 }, { ctx: admin, enabled: false, status: 404 },
    ...(['sales', 'viewer', 'manager'] as const).map(role => ({ ctx: { ...admin, role }, enabled: true, status: 403 }))])('denies before decoder/storage %j', async ({ ctx, enabled, status }) => {
      const { store, decoder } = await setup(ctx, enabled);
      const res = await app.inject({ method: 'POST', url: '/v1/source-integrations/connections/' + id + '/observations', payload: { fixture: {}, claimResponsibility: false } });
      expect(res.statusCode).toBe(status); expect(decoder.decode).not.toHaveBeenCalled(); expect(store.intake).not.toHaveBeenCalled();
    });
  it('returns scoped bounded list, sanitized schema errors and no-store', async () => {
    const { store } = await setup();
    const list = await app.inject({ method: 'GET', url: '/v1/source-integrations/connections' });
    expect(list.statusCode).toBe(200); expect(list.headers['cache-control']).toBe('no-store'); expect(list.json()).toMatchObject({ items: [{ health: 'SYNTHETIC_ONLY' }], completeness: 'UNKNOWN' });
    const bad = await app.inject({ method: 'POST', url: '/v1/source-integrations/connections/' + id + '/observations', payload: { fixture: {}, claimResponsibility: false } });
    expect(bad.statusCode).toBe(400); expect(bad.json()).toMatchObject({ code: 'SOURCE_SCHEMA_INVALID' }); expect(bad.body).not.toContain('private'); expect(store.intake).not.toHaveBeenCalled();
  });
  it('denies foreign connection and lead before exposing fixture or evidence', async () => {
    const { decoder, store } = await setup();
    const foreign = await app.inject({ method: 'GET', url: '/v1/source-integrations/connections/00000000-0000-4000-8000-000000000002/example' });
    expect(foreign.statusCode).toBe(404); expect(decoder.decode).not.toHaveBeenCalled();
    const lead = await app.inject({ method: 'GET', url: '/v1/source-integrations/leads/' + id + '/evidence' });
    expect(lead.statusCode).toBe(404); expect(store.evidence).not.toHaveBeenCalled();
  });
  it('never creates a live connection through the generic fixture endpoint', async () => {
    const { store } = await setup(admin, true, true);
    for (const [provider, route] of [['pancake', 'pancake-page-api'], ['google-ads', 'google-ads-live']]) {
      const response = await app.inject({ method: 'POST', url: '/v1/source-integrations/connections', payload: { provider, route, pageId: 'test-resource' } });
      expect(response.statusCode).toBe(403);
      expect(response.json()).toEqual({ code: 'SOURCE_SCOPE_MISMATCH' });
    }
    expect(store.createConnection).not.toHaveBeenCalled();
  });
  it('blocks fixture example and decoding before touching a live connection', async () => {
    const { store, decoder } = await setup(admin, true, true);
    store.listConnections.mockResolvedValue([{ ...connection, route: 'pancake-page-api', health: 'LIVE_READ_ONLY' }] satisfies SourceConnection[]);
    const url = `/v1/source-integrations/connections/${id}`;
    const example = await app.inject({ method: 'GET', url: `${url}/example` });
    const intake = await app.inject({ method: 'POST', url: `${url}/observations`, payload: { fixture: {}, claimResponsibility: false } });
    for (const response of [example, intake]) {
      expect(response.statusCode).toBe(403);
      expect(response.json()).toEqual({ code: 'SOURCE_SCOPE_MISMATCH' });
    }
    expect(decoder.decode).not.toHaveBeenCalled();
    expect(store.intake).not.toHaveBeenCalled();
  });
  it('refuses forged workspace and unexpected request fields', async () => {
    const { store } = await setup();
    const res = await app.inject({ method: 'POST', url: '/v1/source-integrations/connections', payload: { provider: 'pancake', route: 'pancake-synthetic', pageId: 'p', workspaceId: 'foreign' } });
    expect(res.statusCode).toBe(400); expect(store.createConnection).not.toHaveBeenCalled();
  });
  it('returns bounded conversation projection with no-store and query scope', async () => {
    const { store } = await setup();
    const res = await app.inject({ method: 'GET', url: '/v1/source-integrations/conversations?limit=2&pageId=p' });
    expect(res.statusCode).toBe(200); expect(res.headers['cache-control']).toBe('no-store'); expect(store.conversationPage).toHaveBeenCalledWith('local-a','admin',{limit:2,pageId:'p',actorRole:'admin'});
  });
  it.each([
    { workspaceId: 'local-a', identityMode: 'oidc', operation: 'read', status: 200 },
    { workspaceId: 'other-workspace', identityMode: 'oidc', operation: 'read', status: 404 },
    { workspaceId: 'local-a', identityMode: 'oidc', operation: 'sync', status: 404 },
    { workspaceId: 'local-a', identityMode: 'legacy', operation: 'read', status: 404 },
  ])('limits native conversation reads under disabled mode to the trusted scoped grant %j', async ({ workspaceId, identityMode, operation, status }) => {
    const actor = { ...admin, workspaceId, role: 'sales' as const };
    const { store } = await setup(actor, false, false, {
      DEPLOYMENT_MODE: 'local',
      AUTH_MODE: identityMode,
      OIDC_ISSUER: 'http://127.0.0.1:8081/realms/north-start',
      PROVIDER_EXECUTION_MODE: 'disabled',
      PROVIDER_READ_PILOT_ALLOWLIST_JSON: JSON.stringify([{
        workspaceId: admin.workspaceId, connectorIds: ['pancake-page-token-api'], operations: [operation], expiresAt: '2099-01-01T00:00:00.000Z',
      }]),
    });
    const res = await app.inject({ method: 'GET', url: '/v1/source-integrations/conversations?limit=1' });
    expect(res.statusCode).toBe(status);
    if (status === 200) {
      expect(store.conversationPage).toHaveBeenCalledExactlyOnceWith(workspaceId, actor.userId, {
        limit: 1, actorRole: 'sales', scopedPancakeConnectors: ['pancake-page-token-api'],
      });
    } else {
      expect(store.conversationPage).not.toHaveBeenCalled();
    }
  });
  it('denies native conversation reads without an authenticated workspace context', async () => {
    const { store } = await setup(null);
    const res = await app.inject({ method: 'GET', url: '/v1/source-integrations/conversations?limit=2' });
    expect(res.statusCode).toBe(401);
    expect(store.conversationPage).not.toHaveBeenCalled();
  });

  it.each([
    { role: 'admin', workspaceId: 'local-a', status: 201 },
    { role: 'admin', workspaceId: 'other-workspace', status: 404 },
    { role: 'manager', workspaceId: 'local-a', status: 403 },
  ] as const)('allows internal revoke of a scoped live connection after grant expiry %j', async ({ role, workspaceId, status }) => {
    const actor = { ...admin, role, workspaceId };
    const { store, broker } = await setup(actor, false, false, {
      DEPLOYMENT_MODE: 'local', AUTH_MODE: 'oidc', OIDC_ISSUER: 'http://127.0.0.1:8081/realms/fixture',
      PROVIDER_EXECUTION_MODE: 'disabled',
    });
    Object.assign(store, {
      getConnection: vi.fn().mockResolvedValue({ ...connection, route: 'pancake-page-api', health: 'LIVE_READ_ONLY' }),
    });
    const res = await app.inject({ method: 'POST', url: '/v1/source-integrations/connections/' + id + '/revoke', payload: {} });
    expect(res.statusCode).toBe(status);
    if (status === 201) {
      expect(broker.revoke).toHaveBeenCalledExactlyOnceWith(actor, id);
      expect(store.revokeConnection).toHaveBeenCalledExactlyOnceWith(actor, id);
    } else {
      expect(broker.revoke).not.toHaveBeenCalled();
      expect(store.revokeConnection).not.toHaveBeenCalled();
    }
  });

  it('opens operational endpoints in live operational mode while keeping synthetic fixture endpoints gated closed (404)', async () => {
    const { store, decoder, authorize } = await setup(admin, false, true);
    authorize.mockResolvedValueOnce(undefined);

    const listRes = await app.inject({ method: 'GET', url: '/v1/source-integrations/connections' });
    expect(listRes.statusCode).toBe(200);

    const revokeRes = await app.inject({ method: 'POST', url: `/v1/source-integrations/connections/${id}/revoke`, payload: {} });
    expect(revokeRes.statusCode).toBe(201);
    expect(store.revokeConnection).toHaveBeenCalledWith(admin, id);

    const evidenceRes = await app.inject({ method: 'GET', url: `/v1/source-integrations/leads/${id}/evidence` });
    expect(evidenceRes.statusCode).toBe(200);

    const convRes = await app.inject({ method: 'GET', url: '/v1/source-integrations/conversations?provider=zalo-oa&limit=5' });
    expect(convRes.statusCode).toBe(200);
    expect(store.conversationPage).toHaveBeenCalledWith('local-a', 'admin', { limit: 5, provider: 'zalo-oa', actorRole: 'admin' });

    // Synthetic-only fixture endpoints must stay closed (404) when synthetic mode is off
    for (const req of [
      { method: 'POST' as const, url: '/v1/source-integrations/connections', payload: { provider: 'pancake', route: 'pancake-synthetic', pageId: 'p' } },
      { method: 'GET' as const, url: `/v1/source-integrations/connections/${id}/example` },
      { method: 'POST' as const, url: `/v1/source-integrations/connections/${id}/observations`, payload: { fixture: {}, claimResponsibility: false } },
      { method: 'POST' as const, url: `/v1/source-integrations/connections/${id}/governed-tag-proposals`, payload: { fixture: {}, requestKey: 'k', rationale: 'r', tagRef: 't' } },
    ]) {
      const blocked = await app.inject(req);
      expect(blocked.statusCode).toBe(404);
      expect(blocked.json()).toEqual({ code: 'SOURCE_INTEGRATION_DISABLED' });
    }
    expect(store.createConnection).not.toHaveBeenCalled();
    expect(decoder.decode).not.toHaveBeenCalled();
    expect(store.intake).not.toHaveBeenCalled();
  });

  it('fails closed on Pancake post-revoke, expired pilot grant, foreign workspace, expired session, and unauthorized Sales Lead RBAC (GR02-E-02)', async () => {
    const expiredGrantEnv: NodeJS.ProcessEnv = {
      DEPLOYMENT_MODE: 'pilot',
      AUTH_MODE: 'oidc',
      OIDC_ISSUER_URL: 'https://idp.example.test/realms/ns',
      OIDC_CLIENT_ID: 'ns-web',
      OIDC_AUDIENCE: 'ns-api',
      PROVIDER_EXECUTION_MODE: 'disabled',
      PROVIDER_READ_PILOT_ALLOWLIST_JSON: JSON.stringify([{
        workspaceId: 'local-a',
        connectorIds: ['pancake-page-token-api'],
        operations: ['read', 'sync'],
        expiresAt: '2020-01-01T00:00:00.000Z',
      }]),
    };

    // 1. Expired scoped grant + foreign workspace (no retained Pancake history) -> 404 SOURCE_INTEGRATION_DISABLED
    const foreignSales: AuthContext = { workspaceId: 'ws-foreign', userId: 'sales-foreign', role: 'sales', isDemo: false };
    const foreignSetup = await setup(foreignSales, false, false, expiredGrantEnv);
    Object.assign(foreignSetup.store, {
      hasRetainedPancakeInbox: vi.fn(async (ws: string) => ws === 'local-a'),
    });
    const foreignConv = await app.inject({ method: 'GET', url: '/v1/source-integrations/conversations?limit=5' });
    expect(foreignConv.statusCode).toBe(404);
    expect(foreignConv.json()).toEqual({ code: 'SOURCE_INTEGRATION_DISABLED' });
    expect(foreignSetup.store.conversationPage).not.toHaveBeenCalled();
    await app.close();

    // 2. Expired / unauthenticated session fails closed (404 when disabled, 401 when operational) with zero store calls
    const unauthDisabled = await setup(null, false, false, expiredGrantEnv);
    for (const req of [
      { method: 'GET' as const, url: '/v1/source-integrations/conversations?limit=5' },
      { method: 'GET' as const, url: '/v1/source-integrations/conversations/conv-1/context' },
      { method: 'POST' as const, url: `/v1/source-integrations/connections/${id}/revoke`, payload: {} },
      { method: 'GET' as const, url: `/v1/source-integrations/leads/${id}/evidence` },
    ]) {
      const denied = await app.inject(req);
      expect(denied.statusCode).toBe(404);
      expect(denied.json()).toEqual({ code: 'SOURCE_INTEGRATION_DISABLED' });
    }
    expect(unauthDisabled.store.conversationPage).not.toHaveBeenCalled();
    await app.close();

    const unauthLive = await setup(null, false, true);
    for (const req of [
      { method: 'GET' as const, url: '/v1/source-integrations/conversations?limit=5' },
      { method: 'GET' as const, url: '/v1/source-integrations/conversations/conv-1/context' },
      { method: 'POST' as const, url: `/v1/source-integrations/connections/${id}/revoke`, payload: {} },
      { method: 'GET' as const, url: `/v1/source-integrations/leads/${id}/evidence` },
    ]) {
      const denied = await app.inject(req);
      expect(denied.statusCode).toBe(401);
    }
    expect(unauthLive.store.conversationPage).not.toHaveBeenCalled();
    await app.close();

    // 3. Unauthorized Sales role in same workspace post-revoke / expired grant:
    //    - cannot revoke connection (403)
    //    - cannot read unassigned Lead evidence (404 from authorizeLead)
    //    - cannot read unassigned retained conversation context (404 CONVERSATION_NOT_FOUND, zero context audit)
    const unassignedSales: AuthContext = { workspaceId: 'local-a', userId: 'sales-unassigned', role: 'sales', isDemo: false };
    const salesSetup = await setup(unassignedSales, false, false, expiredGrantEnv);
    const recordAccess = vi.fn();
    Object.assign(salesSetup.store, {
      hasRetainedPancakeInbox: vi.fn(async (ws: string) => ws === 'local-a'),
      recordConversationContextAccess: recordAccess,
      conversationPage: vi.fn(async (_ws: string, _actorId: string, opts?: { actorRole?: string }) => {
        expect(opts?.actorRole).toBe('sales');
        return { items: [], nextCursor: null };
      }),
    });
    const revokeAttempt = await app.inject({ method: 'POST', url: `/v1/source-integrations/connections/${id}/revoke`, payload: {} });
    expect(revokeAttempt.statusCode).toBe(403);
    expect(salesSetup.store.revokeConnection).not.toHaveBeenCalled();

    const contextAttempt = await app.inject({ method: 'GET', url: '/v1/source-integrations/conversations/conv-revoked/context' });
    expect(contextAttempt.statusCode).toBe(404);
    expect(contextAttempt.json()).toEqual({ code: 'CONVERSATION_NOT_FOUND' });
    expect(recordAccess).not.toHaveBeenCalled();
    await app.close();

    // 4. Unauthorized Sales role on enabled mode attempting Lead evidence for unassigned Lead -> 404, zero store.evidence read
    const leadRbacSetup = await setup(unassignedSales, false, true);
    const evidenceAttempt = await app.inject({ method: 'GET', url: `/v1/source-integrations/leads/${id}/evidence` });
    expect(evidenceAttempt.statusCode).toBe(404);
    expect(leadRbacSetup.store.evidence).not.toHaveBeenCalled();
  });
});
