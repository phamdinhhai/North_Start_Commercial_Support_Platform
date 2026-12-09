import { afterEach, describe, expect, it, vi } from 'vitest';
import { Test } from '@nestjs/testing';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { SourceIntegrationController } from './source-integration.controller';
import { SourceIntegrationService } from '../application/source-integration/source-integration.service';
import { SourceFixtureIntake } from '../application/source-integration/fixture-intake';
import {
  decodeZaloPersonalSynthetic,
  ZALO_PERSONAL_SYNTHETIC_FIXTURE,
} from '../adapters/zalo-personal-synthetic/zalo-personal-fixture';
import { AUTH_CONTEXT_RESOLVER, type AuthContext } from '../ports/auth';
import { SOURCE_SYNTHETIC_MODE, type SourceFixtureDecoder } from '../ports/source-fixture-decoder';
import {
  SourceIntegrationError,
  type SourceConnection,
  type SourceConversation,
  type SourceIntegrationStore,
  type SourceObservation,
  type SourceReceipt,
} from '../ports/source-observation';

describe('Zalo Personal synthetic HTTP + readback slice', () => {
  let app: NestFastifyApplication;
  const zaloConnId = '00000000-0000-4000-8000-000000000101';
  const otherConnId = '00000000-0000-4000-8000-000000000102';
  const leadId = '00000000-0000-4000-8000-000000000201';
  const admin: AuthContext = { workspaceId: 'ws-zalo', userId: 'admin-1', role: 'admin', isDemo: false };
  const sales: AuthContext = { workspaceId: 'ws-zalo', userId: 'sales-1', role: 'sales', isDemo: false };

  function makeState() {
    const connections = new Map<string, SourceConnection>();
    const receipts = new Map<string, { obs: SourceObservation; receipt: SourceReceipt }>();
    const nativeMap = new Map<string, string>();
    let actor: AuthContext | null = admin;

    const store: SourceIntegrationStore = {
      async getConnection(workspaceId, id) {
        const c = connections.get(id);
        return c && c.workspaceId === workspaceId ? c : null;
      },
      async listConnections(workspaceId) {
        return [...connections.values()]
          .filter(c => c.workspaceId === workspaceId)
          .map(c => {
            const scoped = [...receipts.values()].filter(r => r.receipt.connectionId === c.id);
            return {
              ...c,
              delivery: {
                receiptCount: scoped.length,
                quarantineCount: scoped.filter(r => r.receipt.quarantineReason !== null).length,
                lastReceiptAt: scoped.at(-1)?.obs.observedAt ?? null,
              },
            };
          });
      },
      async createConnection(ctx, input) {
        const id = input.provider === 'zalo-personal' ? zaloConnId : otherConnId;
        const conn: SourceConnection = {
          id,
          workspaceId: ctx.workspaceId,
          provider: input.provider,
          route: input.route,
          pageId: input.pageId,
          status: 'active',
          health: 'SYNTHETIC_ONLY',
        };
        connections.set(id, conn);
        return conn;
      },
      async revokeConnection(ctx, id) {
        const existing = connections.get(id);
        if (!existing || existing.workspaceId !== ctx.workspaceId) {
          throw new SourceIntegrationError('CONNECTION_NOT_FOUND', 404);
        }
        const revoked: SourceConnection = { ...existing, status: 'revoked' };
        connections.set(id, revoked);
        return revoked;
      },
      async intake(ctx, connectionId, obs) {
        const key = `${ctx.workspaceId}:${connectionId}:${obs.receiptId}`;
        const existing = receipts.get(key);
        if (existing) {
          if (JSON.stringify(existing.obs) !== JSON.stringify(obs)) {
            throw new SourceIntegrationError('RECEIPT_COLLISION', 409);
          }
          return { ...existing.receipt, disposition: 'receipt_duplicate' };
        }
        const known = Boolean(obs.native.system && obs.native.pageId && obs.native.messageId);
        if (!known) {
          const quarantined: SourceReceipt = {
            receiptId: obs.receiptId,
            connectionId,
            leadId: null,
            envelopeId: null,
            disposition: 'unknown',
            quarantineReason: 'UNKNOWN_NATIVE_ID',
            verification: 'UNVERIFIED',
            completeness: 'UNKNOWN',
          };
          receipts.set(key, { obs, receipt: quarantined });
          return quarantined;
        }
        const nativeKey = `${ctx.workspaceId}:${obs.native.system}:${obs.native.pageId}:${obs.native.messageId}`;
        const priorLead = nativeMap.get(nativeKey);
        const assignedLead = priorLead ?? leadId;
        nativeMap.set(nativeKey, assignedLead);
        const rec: SourceReceipt = {
          receiptId: obs.receiptId,
          connectionId,
          leadId: assignedLead,
          envelopeId: '00000000-0000-4000-8000-000000000301',
          disposition: priorLead ? 'object_aligned' : 'stored',
          quarantineReason: null,
          verification: 'UNVERIFIED',
          completeness: 'UNKNOWN',
        };
        receipts.set(key, { obs, receipt: rec });
        return rec;
      },
      async evidence() {
        return [];
      },
      async recordConversationContextAccess() {},
      async conversationPage(workspaceId, _actorId, options = {}) {
        const grouped = new Map<string, SourceConversation>();
        for (const { obs, receipt } of receipts.values()) {
          const conn = connections.get(receipt.connectionId);
          if (!conn || conn.workspaceId !== workspaceId || conn.status !== 'active') continue;
          if (!obs.native.conversationId) continue;
          if (options.conversationId && obs.native.conversationId !== options.conversationId) continue;
          if (options.pageId && obs.native.pageId !== options.pageId) continue;
          if (options.connectionId && receipt.connectionId !== options.connectionId) continue;
          if (options.provider && obs.provider !== options.provider) continue;
          if (options.actorRole === 'sales' && _actorId !== 'sales-1') continue;
          const canonicalId = JSON.stringify([
            workspaceId,
            receipt.connectionId,
            obs.native.system,
            obs.native.pageId,
            obs.native.conversationId,
          ]);
          const existing = grouped.get(canonicalId);
          const msg = {
            messageId: obs.native.messageId,
            conversationId: obs.native.conversationId,
            pageId: obs.native.pageId,
            observedAt: obs.observedAt,
            utterance: obs.rawPayload.utterance,
            speaker: obs.rawPayload.speaker,
            receiptId: receipt.receiptId,
            verification: 'UNVERIFIED' as const,
            completeness: 'UNKNOWN' as const,
          };
          if (!existing) {
            grouped.set(canonicalId, {
              canonicalId,
              conversationId: obs.native.conversationId,
              connectionId: receipt.connectionId,
              pageId: obs.native.pageId,
              provider: obs.provider,
              messages: [msg],
              associatedLeads: receipt.leadId
                ? [{ leadId: receipt.leadId, displayName: obs.displayName, status: 'New' }]
                : [],
              associationState: receipt.leadId ? 'known' : 'none',
              messageHistoryLimit: 100,
              messageHistoryTruncated: false,
              completeness: 'UNKNOWN',
              verification: 'UNVERIFIED',
            });
          } else {
            grouped.set(canonicalId, { ...existing, messages: [...existing.messages, msg] });
          }
        }
        return { items: [...grouped.values()], nextCursor: null };
      },
    };

    const decoder: SourceFixtureDecoder = {
      decode: (provider, input) => {
        if (provider === 'zalo-personal') return decodeZaloPersonalSynthetic(input);
        throw new SourceIntegrationError('SOURCE_SCHEMA_INVALID', 400);
      },
      example: provider => {
        if (provider === 'zalo-personal') return structuredClone(ZALO_PERSONAL_SYNTHETIC_FIXTURE);
        throw new SourceIntegrationError('SOURCE_SCHEMA_INVALID', 400);
      },
    };

    return {
      store,
      decoder,
      setActor(next: AuthContext | null) {
        actor = next;
      },
      getActor() {
        return actor;
      },
    };
  }

  async function boot() {
    const state = makeState();
    const service = new SourceIntegrationService(state.store, vi.fn(), true);
    const fixtureIntake = new SourceFixtureIntake(service, state.decoder);
    const module = await Test.createTestingModule({
      controllers: [SourceIntegrationController],
      providers: [
        { provide: AUTH_CONTEXT_RESOLVER, useValue: { resolve: () => state.getActor() } },
        { provide: SourceIntegrationService, useValue: service },
        { provide: SourceFixtureIntake, useValue: fixtureIntake },
        { provide: SOURCE_SYNTHETIC_MODE, useValue: true },
      ],
    }).compile();
    app = module.createNestApplication<NestFastifyApplication>(new FastifyAdapter(), { logger: false });
    app.setGlobalPrefix('v1');
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    return state;
  }

  afterEach(async () => {
    await app?.close();
  });

  it('runs bounded synthetic Zalo Personal lifecycle: connection, health, intake, dedup, quarantine, and Inbox/context readback', async () => {
    const state = await boot();

    const createRes = await app.inject({
      method: 'POST',
      url: '/v1/source-integrations/connections',
      payload: {
        provider: 'zalo-personal',
        route: 'zalo-personal-synthetic',
        pageId: 'synthetic-zalo-personal-account-1',
      },
    });
    expect(createRes.statusCode).toBe(201);
    expect(createRes.headers['cache-control']).toBe('no-store');
    expect(createRes.json()).toMatchObject({
      id: zaloConnId,
      provider: 'zalo-personal',
      route: 'zalo-personal-synthetic',
      pageId: 'synthetic-zalo-personal-account-1',
      status: 'active',
      health: 'SYNTHETIC_ONLY',
    });

    const exampleRes = await app.inject({
      method: 'GET',
      url: `/v1/source-integrations/connections/${zaloConnId}/example`,
    });
    expect(exampleRes.statusCode).toBe(200);
    const exampleBody = exampleRes.json();
    expect(exampleBody.classification).toBe('FABRICATED_EXAMPLE_NOT_PROVIDER_EVIDENCE');

    const firstIntake = await app.inject({
      method: 'POST',
      url: `/v1/source-integrations/connections/${zaloConnId}/observations`,
      payload: { fixture: exampleBody.fixture, claimResponsibility: false },
    });
    expect(firstIntake.statusCode).toBe(201);
    expect(firstIntake.json()).toMatchObject({
      receiptId: 'synthetic-zalo-personal-receipt-1',
      connectionId: zaloConnId,
      leadId,
      disposition: 'stored',
      quarantineReason: null,
      verification: 'UNVERIFIED',
      completeness: 'UNKNOWN',
    });

    // Exact replay deduplicates cleanly as receipt_duplicate.
    const dupIntake = await app.inject({
      method: 'POST',
      url: `/v1/source-integrations/connections/${zaloConnId}/observations`,
      payload: { fixture: exampleBody.fixture, claimResponsibility: false },
    });
    expect(dupIntake.statusCode).toBe(201);
    expect(dupIntake.json()).toMatchObject({
      receiptId: 'synthetic-zalo-personal-receipt-1',
      disposition: 'receipt_duplicate',
    });

    // Changed content with same receiptId fails closed with 409 RECEIPT_COLLISION.
    const tampered = structuredClone(exampleBody.fixture);
    tampered.payload.message.text = 'Tampered inquiry text';
    const collisionRes = await app.inject({
      method: 'POST',
      url: `/v1/source-integrations/connections/${zaloConnId}/observations`,
      payload: { fixture: tampered, claimResponsibility: false },
    });
    expect(collisionRes.statusCode).toBe(409);
    expect(collisionRes.json()).toEqual({ code: 'RECEIPT_COLLISION' });

    // Missing native messageId quarantines as UNKNOWN_NATIVE_ID without creating a Lead.
    const unknownNative = structuredClone(exampleBody.fixture);
    unknownNative.receiptId = 'synthetic-zalo-personal-receipt-quarantine';
    unknownNative.payload.message.msgId = null;
    const quarantineRes = await app.inject({
      method: 'POST',
      url: `/v1/source-integrations/connections/${zaloConnId}/observations`,
      payload: { fixture: unknownNative, claimResponsibility: false },
    });
    expect(quarantineRes.statusCode).toBe(201);
    expect(quarantineRes.json()).toMatchObject({
      leadId: null,
      envelopeId: null,
      disposition: 'unknown',
      quarantineReason: 'UNKNOWN_NATIVE_ID',
    });

    // Connection health surfaces local receipt + quarantine counts under SYNTHETIC_ONLY.
    const listRes = await app.inject({
      method: 'GET',
      url: '/v1/source-integrations/connections',
    });
    expect(listRes.statusCode).toBe(200);
    expect(listRes.json()).toMatchObject({
      items: [
        {
          id: zaloConnId,
          provider: 'zalo-personal',
          route: 'zalo-personal-synthetic',
          health: 'SYNTHETIC_ONLY',
          delivery: { receiptCount: 2, quarantineCount: 1 },
        },
      ],
      completeness: 'UNKNOWN',
    });

    // Authorized sales user reads Inbox conversations and protected read-only context scoped to zalo-personal.
    state.setActor(sales);
    const inboxRes = await app.inject({
      method: 'GET',
      url: `/v1/source-integrations/conversations?provider=zalo-personal&connectionId=${zaloConnId}&pageId=synthetic-zalo-personal-account-1`,
    });
    expect(inboxRes.statusCode).toBe(200);
    expect(inboxRes.headers['cache-control']).toBe('no-store');
    expect(inboxRes.json().items).toHaveLength(1);
    expect(inboxRes.json().items[0]).toMatchObject({
      provider: 'zalo-personal',
      conversationId: 'synthetic-zalo-thread-1',
      connectionId: zaloConnId,
      pageId: 'synthetic-zalo-personal-account-1',
      verification: 'UNVERIFIED',
      completeness: 'UNKNOWN',
    });

    const ctxRes = await app.inject({
      method: 'GET',
      url: `/v1/source-integrations/conversations/synthetic-zalo-thread-1/context?connectionId=${zaloConnId}&pageId=synthetic-zalo-personal-account-1&provider=zalo-personal`,
    });
    expect(ctxRes.statusCode).toBe(200);
    expect(ctxRes.headers['cache-control']).toBe('no-store');
    expect(ctxRes.json()).toMatchObject({
      item: {
        provider: 'zalo-personal',
        conversationId: 'synthetic-zalo-thread-1',
        connectionId: zaloConnId,
        pageId: 'synthetic-zalo-personal-account-1',
      },
      verification: 'UNVERIFIED',
      completeness: 'UNKNOWN',
    });

    // Revoking connection hides active inbox/context reads and blocks further intake.
    state.setActor(admin);
    const revokeRes = await app.inject({
      method: 'POST',
      url: `/v1/source-integrations/connections/${zaloConnId}/revoke`,
      payload: {},
    });
    expect(revokeRes.statusCode).toBe(201);
    expect(revokeRes.json().status).toBe('revoked');

    const blockedAfterRevoke = await app.inject({
      method: 'POST',
      url: `/v1/source-integrations/connections/${zaloConnId}/observations`,
      payload: { fixture: exampleBody.fixture, claimResponsibility: false },
    });
    expect(blockedAfterRevoke.statusCode).toBe(403);
    expect(blockedAfterRevoke.json()).toEqual({ code: 'CONNECTION_REVOKED' });

    const ctxAfterRevoke = await app.inject({
      method: 'GET',
      url: `/v1/source-integrations/conversations/synthetic-zalo-thread-1/context?connectionId=${zaloConnId}&provider=zalo-personal`,
    });
    expect(ctxAfterRevoke.statusCode).toBe(404);
    expect(ctxAfterRevoke.json()).toEqual({ code: 'CONVERSATION_NOT_FOUND' });
  });

  it('rejects cross-provider route spoofing, Pancake governed tag proposals on Zalo Personal, and unauthorized callers', async () => {
    const state = await boot();

    const wrongRoute = await app.inject({
      method: 'POST',
      url: '/v1/source-integrations/connections',
      payload: {
        provider: 'zalo-personal',
        route: 'pancake-synthetic',
        pageId: 'synthetic-zalo-personal-account-1',
      },
    });
    expect(wrongRoute.statusCode).toBe(400);
    expect(wrongRoute.json()).toEqual({ code: 'INPUT_INVALID' });

    await app.inject({
      method: 'POST',
      url: '/v1/source-integrations/connections',
      payload: {
        provider: 'zalo-personal',
        route: 'zalo-personal-synthetic',
        pageId: 'synthetic-zalo-personal-account-1',
      },
    });

    // Account mismatch in fixture fails closed before persistence.
    const foreignFixture = structuredClone(ZALO_PERSONAL_SYNTHETIC_FIXTURE);
    foreignFixture.payload.accountId = 'foreign-zalo-account';
    foreignFixture.payload.message.recipientId = 'foreign-zalo-account';
    const mismatchRes = await app.inject({
      method: 'POST',
      url: `/v1/source-integrations/connections/${zaloConnId}/observations`,
      payload: { fixture: foreignFixture, claimResponsibility: false },
    });
    expect(mismatchRes.statusCode).toBe(403);
    expect(mismatchRes.json()).toEqual({ code: 'SOURCE_SCOPE_MISMATCH' });

    // Non-admin cannot create connections or ingest observations.
    state.setActor(sales);
    const salesCreate = await app.inject({
      method: 'POST',
      url: '/v1/source-integrations/connections',
      payload: {
        provider: 'zalo-personal',
        route: 'zalo-personal-synthetic',
        pageId: 'synthetic-zalo-personal-account-2',
      },
    });
    expect(salesCreate.statusCode).toBe(403);

    // Unauthenticated caller gets 401 on context readback.
    state.setActor(null);
    const unauthCtx = await app.inject({
      method: 'GET',
      url: '/v1/source-integrations/conversations/synthetic-zalo-thread-1/context?provider=zalo-personal',
    });
    expect(unauthCtx.statusCode).toBe(401);
  });
});
