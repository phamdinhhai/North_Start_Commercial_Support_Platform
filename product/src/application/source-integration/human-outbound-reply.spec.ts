import { describe, expect, it, vi } from 'vitest';
import { PancakeOutboundSenderAdapter } from '../../adapters/pancake/pancake-outbound-sender.adapter';
import { hasEffectiveCapability, resolveEffectivePermissions } from '../../domain/governance/enterprise-permission-bundles';
import { resolveRequiredRouteCapability } from '../../domain/governance/route-capability-policy';
import {
  HumanOutboundReplyService,
  resolveHumanOutboundRuntimePolicy,
} from './human-outbound-reply.service';
import type { AuthContext } from '../../ports/auth';
import {
  CredentialBrokerError,
  type CredentialBrokerPort,
  type PageAccessTokenBundle,
} from '../../ports/connector-credential-bundle';
import {
  HumanOutboundReplyError,
  type OutboundDispatchStorePort,
  type OutboundMessageDispatchRecord,
  type PancakeOutboundSenderPort,
  type ReserveOutboundDispatchInput,
} from '../../ports/human-outbound-reply';
import { SourceIntegrationError } from '../../ports/source-observation';

const WS = 'ws-losa247-unit';
const CONN = '11111111-1111-4111-8111-111111111111';
const PAGE = '1029384756';
const CONV = 'conv-unit-001';
const KEY = 'ns-reply-unit-0001';

const adminCtx: AuthContext = { userId: 'u-admin', role: 'admin', workspaceId: WS, isDemo: false };
const salesCtx: AuthContext = { userId: 'u-sales', role: 'sales', workspaceId: WS, isDemo: false };
const viewerCtx: AuthContext = { userId: 'u-viewer', role: 'viewer', workspaceId: WS, isDemo: false };
const demoCtx: AuthContext = { userId: 'u-demo', role: 'admin', workspaceId: WS, isDemo: true };

function createMemoryStore(options: { killSwitch?: boolean; writeEnabled?: boolean | null } = {}) {
  const records = new Map<string, OutboundMessageDispatchRecord>();
  let seq = 0;
  const store: OutboundDispatchStorePort = {
    async reserve(input: ReserveOutboundDispatchInput) {
      const k = `${input.workspaceId}:${input.connectionId}:${input.idempotencyKey}`;
      const existing = records.get(k);
      if (existing) {
        if (existing.payloadSha256 !== input.payloadSha256 || existing.conversationId !== input.conversationId) {
          return { status: 'CONFLICT_PAYLOAD_MISMATCH', record: existing };
        }
        if (existing.state === 'CONFIRMED') return { status: 'REPLAY_CONFIRMED', record: existing };
        if (existing.state === 'FAILED') return { status: 'REPLAY_FAILED', record: existing };
        return { status: 'CONFLICT_IN_FLIGHT_OR_AMBIGUOUS', record: existing };
      }
      const now = new Date().toISOString();
      const record: OutboundMessageDispatchRecord = {
        id: `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`,
        workspaceId: input.workspaceId,
        connectionId: input.connectionId,
        provider: 'pancake',
        pageId: input.pageId,
        conversationId: input.conversationId,
        idempotencyKey: input.idempotencyKey,
        actorUserId: input.actorUserId,
        actorRole: input.actorRole,
        origin: 'human_operator',
        actionType: 'reply_inbox',
        messageText: input.messageText,
        replyToMessageId: input.replyToMessageId,
        payloadSha256: input.payloadSha256,
        state: 'RESERVED',
        providerMessageId: null,
        httpStatus: null,
        errorCode: null,
        errorMessage: null,
        createdAt: now,
        dispatchedAt: null,
        completedAt: null,
        updatedAt: now,
      };
      records.set(k, record);
      return { status: 'RESERVED', record };
    },
    async markDispatchStarted(workspaceId, dispatchId) {
      for (const [k, r] of records.entries()) {
        if (r.workspaceId === workspaceId && r.id === dispatchId) {
          const next = { ...r, state: 'DISPATCH_STARTED' as const, dispatchedAt: new Date().toISOString() };
          records.set(k, next);
          return next;
        }
      }
      throw new HumanOutboundReplyError('SEND_IN_FLIGHT_OR_AMBIGUOUS', 409);
    },
    async recordOutcome(workspaceId, dispatchId, _actorUserId, outcome) {
      for (const [k, r] of records.entries()) {
        if (r.workspaceId === workspaceId && r.id === dispatchId) {
          const next: OutboundMessageDispatchRecord = {
            ...r,
            state: outcome.state,
            providerMessageId: outcome.providerMessageId ?? null,
            httpStatus: outcome.httpStatus ?? null,
            errorCode: outcome.errorCode ?? null,
            errorMessage: outcome.errorMessage ?? null,
            completedAt: new Date().toISOString(),
          };
          records.set(k, next);
          return next;
        }
      }
      throw new HumanOutboundReplyError('SEND_IN_FLIGHT_OR_AMBIGUOUS', 409);
    },
    async listForConversation(workspaceId, connectionId, conversationId) {
      return [...records.values()].filter(
        (r) => r.workspaceId === workspaceId && r.connectionId === connectionId && r.conversationId === conversationId,
      );
    },
    async isWorkspaceKillSwitchActive() {
      return options.killSwitch === true;
    },
    async isConnectionWriteEnabled() {
      return options.writeEnabled === undefined ? true : options.writeEnabled;
    },
  };
  return { store, records };
}

function createDeps(overrides: {
  env?: NodeJS.ProcessEnv;
  killSwitch?: boolean;
  writeCapability?: boolean;
  sender?: PancakeOutboundSenderPort;
  protectedConvError?: Error;
} = {}) {
  const { store } = createMemoryStore({
    killSwitch: overrides.killSwitch,
    writeEnabled: overrides.writeCapability ?? true,
  });
  const sourceIntegration = {
    protectedConversation: vi.fn(async () => {
      if (overrides.protectedConvError) throw overrides.protectedConvError;
      return {
        item: {
          canonicalId: `["${WS}","${CONN}","pancake","${PAGE}","${CONV}"]`,
          conversationId: CONV,
          connectionId: CONN,
          pageId: PAGE,
          provider: 'pancake' as const,
          messages: [],
          associatedLeads: [],
          associationState: 'none' as const,
          completeness: 'UNKNOWN' as const,
          verification: 'UNVERIFIED' as const,
        },
        completeness: 'UNKNOWN' as const,
        verification: 'UNVERIFIED' as const,
      };
    }),
  };
  const bundle: PageAccessTokenBundle = {
    strategy: 'page-access-token',
    pageId: PAGE,
    pageAccessToken: 'secret-page-token-12345678',
    baseUrl: 'https://pages.fm',
  };
  const broker = {
    resolve: vi.fn(async () => {
      if (overrides.writeCapability === false) {
        throw new CredentialBrokerError('CREDENTIAL_CAPABILITY_DENIED', 403, 'write denied');
      }
      return {
        metadata: {
          workspaceId: WS,
          connectionId: CONN,
          connectorId: 'pancake-page-token-api',
          authStrategy: 'page-access-token' as const,
          resourceId: PAGE,
          credentialVersion: 1,
          state: 'active' as const,
          allowedCapabilities: ['read', 'sync', 'write'] as const,
          allowedExecutionModes: ['live'] as const,
          createdAt: new Date().toISOString(),
          rotatedAt: new Date().toISOString(),
          revokedAt: null,
          expiresAt: null,
        },
        bundle,
      };
    }),
    inspect: vi.fn(async () => null),
  } as unknown as CredentialBrokerPort;

  const sender: PancakeOutboundSenderPort = overrides.sender ?? {
    sendReply: vi.fn(async () => ({
      outcome: 'CONFIRMED' as const,
      httpStatus: 200,
      providerMessageId: 'm_pancake_001',
      endpointStrategy: 'page-token-v1' as const,
    })),
  };

  const service = new HumanOutboundReplyService(
    store,
    sourceIntegration,
    broker,
    sender,
    overrides.env ?? { NORTH_START_PANCAKE_HUMAN_SEND_ENABLED: 'true' },
    () => ({ providerExecutionMode: 'live' }),
  );
  return { service, sender, broker, sourceIntegration };
}

describe('HumanOutboundReplyService — fail-closed, I-03, I-09, SendLedger idempotency', () => {
  it('enables human outbound by default while honoring explicit false kill-switch and strict I-03 AI lock', () => {
    expect(resolveHumanOutboundRuntimePolicy({}).runtimeEnabled).toBe(true);
    expect(resolveHumanOutboundRuntimePolicy({ NORTH_START_PANCAKE_HUMAN_SEND_ENABLED: 'true' }).runtimeEnabled).toBe(true);
    expect(resolveHumanOutboundRuntimePolicy({ NORTH_START_PANCAKE_HUMAN_SEND_ENABLED: 'false' }).runtimeEnabled).toBe(false);
    expect(resolveHumanOutboundRuntimePolicy({ NORTH_START_PANCAKE_HUMAN_SEND_ENABLED: '0' }).runtimeEnabled).toBe(false);
  });

  it('blocks outbound sends when NORTH_START_PANCAKE_HUMAN_SEND_ENABLED is not true', async () => {
    const { service, sender } = createDeps({ env: { NORTH_START_PANCAKE_HUMAN_SEND_ENABLED: 'false' } });
    const caps = await service.getCapabilities(adminCtx, { connectionId: CONN, conversationId: CONV });
    expect(caps.enabled).toBe(false);
    expect(caps.reasonCode).toBe('RUNTIME_GATE_DISABLED');
    expect(caps.aiAutoSendForbidden).toBe(true);

    await expect(
      service.sendReply(adminCtx, { connectionId: CONN, conversationId: CONV, messageText: 'Xin chào', idempotencyKey: KEY }),
    ).rejects.toMatchObject({ code: 'OUTBOUND_SEND_DISABLED', status: 403 });
    expect(sender.sendReply).not.toHaveBeenCalled();
  });

  it('enforces workspace and single-conversation test allowlists', async () => {
    const { service, sender } = createDeps({
      env: {
        NORTH_START_PANCAKE_HUMAN_SEND_ENABLED: 'true',
        NORTH_START_PANCAKE_HUMAN_SEND_WORKSPACES: WS,
        NORTH_START_PANCAKE_HUMAN_SEND_CONVERSATIONS: 'conv-only-test',
      },
    });
    await expect(
      service.sendReply(adminCtx, { connectionId: CONN, conversationId: CONV, messageText: 'Hi', idempotencyKey: KEY }),
    ).rejects.toMatchObject({ code: 'OUTBOUND_CONVERSATION_NOT_ALLOWED', status: 403 });
    expect(sender.sendReply).not.toHaveBeenCalled();
  });

  it('enforces RBAC, demo restriction, I-03 human-only origin, and I-09 conversation scope', async () => {
    const { service, sender } = createDeps();
    await expect(
      service.sendReply(null, { connectionId: CONN, conversationId: CONV, messageText: 'Hi', idempotencyKey: KEY }),
    ).rejects.toMatchObject({ code: 'UNAUTHORIZED', status: 401 });
    await expect(
      service.sendReply(viewerCtx, { connectionId: CONN, conversationId: CONV, messageText: 'Hi', idempotencyKey: KEY }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });
    await expect(
      service.sendReply(demoCtx, { connectionId: CONN, conversationId: CONV, messageText: 'Hi', idempotencyKey: KEY }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });
    await expect(
      service.sendReply(adminCtx, {
        connectionId: CONN,
        conversationId: CONV,
        messageText: 'Hi',
        idempotencyKey: KEY,
        origin: 'ai_agent' as never,
      }),
    ).rejects.toMatchObject({ code: 'AI_ORIGIN_FORBIDDEN', status: 403 });
    await expect(
      service.sendReply({ userId: 'AI:copilot', role: 'admin', workspaceId: WS, isDemo: false }, {
        connectionId: CONN,
        conversationId: CONV,
        messageText: 'Hi',
        idempotencyKey: KEY,
      }),
    ).rejects.toMatchObject({ code: 'AI_ORIGIN_FORBIDDEN', status: 403 });

    // P2-1: getCapabilities fails closed on missing credential (null), omitted conversationId under allowlist, or disabled provider mode.
    const nullCredStore = createMemoryStore({ writeEnabled: null }).store;
    const nullCredSvc = new HumanOutboundReplyService(
      nullCredStore,
      createDeps().sourceIntegration,
      createDeps().broker,
      createDeps().sender,
      { NORTH_START_PANCAKE_HUMAN_SEND_ENABLED: 'true', NORTH_START_PANCAKE_HUMAN_SEND_CONVERSATIONS: CONV },
      () => ({ providerExecutionMode: 'live' }),
    );
    expect((await nullCredSvc.getCapabilities(adminCtx, { connectionId: CONN, conversationId: CONV })).enabled).toBe(false);
    expect((await nullCredSvc.getCapabilities(adminCtx, { connectionId: CONN })).reasonCode).toBe('CONVERSATION_NOT_ALLOWLISTED');
    const disabledExecSvc = new HumanOutboundReplyService(
      createMemoryStore({ writeEnabled: true }).store,
      createDeps().sourceIntegration,
      createDeps().broker,
      createDeps().sender,
      { NORTH_START_PANCAKE_HUMAN_SEND_ENABLED: 'true' },
      () => ({ providerExecutionMode: 'disabled' }),
    );
    expect((await disabledExecSvc.getCapabilities(adminCtx, { connectionId: CONN, conversationId: CONV })).reasonCode).toBe('RUNTIME_GATE_DISABLED');

    // P2-5: Route capability policy enforces least-privilege across functional bundles.
    const replyCap = resolveRequiredRouteCapability('POST', '/v1/inbox/outbound/reply');
    const policyCap = resolveRequiredRouteCapability('POST', `/v1/inbox/outbound/connections/${CONN}/policy`);
    expect(replyCap).toBe('inbox:read_assigned');
    expect(policyCap).toBe('workspace:admin');
    expect(hasEffectiveCapability(resolveEffectivePermissions({ baseRole: 'sales', activeBundles: ['cskh_agent'] }), replyCap!)).toBe(true);
    expect(hasEffectiveCapability(resolveEffectivePermissions({ baseRole: 'viewer', activeBundles: [] }), replyCap!)).toBe(false);
    expect(hasEffectiveCapability(resolveEffectivePermissions({ baseRole: 'manager', activeBundles: ['marketing_manager'] }), replyCap!)).toBe(false);
    expect(hasEffectiveCapability(resolveEffectivePermissions({ baseRole: 'admin', activeBundles: ['finance_reviewer'] }), replyCap!)).toBe(false);
    expect(hasEffectiveCapability(resolveEffectivePermissions({ baseRole: 'admin', activeBundles: ['finance_reviewer'] }), policyCap!)).toBe(false);
    expect(hasEffectiveCapability(resolveEffectivePermissions({ baseRole: 'admin', activeBundles: ['workspace_admin'] }), policyCap!)).toBe(true);

    const scoped = createDeps({ protectedConvError: new SourceIntegrationError('FORBIDDEN', 403) });
    await expect(
      scoped.service.sendReply(salesCtx, { connectionId: CONN, conversationId: CONV, messageText: 'Hi', idempotencyKey: KEY }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });
    expect(sender.sendReply).not.toHaveBeenCalled();
  });

  it('blocks send when kill-switch is active or connection credential lacks write capability', async () => {
    const ks = createDeps({ killSwitch: true });
    await expect(
      ks.service.sendReply(adminCtx, { connectionId: CONN, conversationId: CONV, messageText: 'Hi', idempotencyKey: KEY }),
    ).rejects.toMatchObject({ code: 'KILL_SWITCH_ACTIVE', status: 409 });
    expect(ks.sender.sendReply).not.toHaveBeenCalled();

    const ro = createDeps({ writeCapability: false });
    await expect(
      ro.service.sendReply(adminCtx, { connectionId: CONN, conversationId: CONV, messageText: 'Hi', idempotencyKey: KEY }),
    ).rejects.toMatchObject({ code: 'OUTBOUND_CONNECTION_WRITE_DISABLED', status: 403 });
    expect(ro.sender.sendReply).not.toHaveBeenCalled();
  });

  it('confirms send once and replays idempotently without duplicate provider POSTs', async () => {
    const { service, sender } = createDeps();
    const first = await service.sendReply(salesCtx, {
      connectionId: CONN,
      conversationId: CONV,
      messageText: 'Chào anh/chị ạ',
      idempotencyKey: KEY,
    });
    expect(first.replayed).toBe(false);
    expect(first.dispatch.state).toBe('CONFIRMED');
    expect(first.dispatch.providerMessageId).toBe('m_pancake_001');
    expect(sender.sendReply).toHaveBeenCalledTimes(1);

    const second = await service.sendReply(salesCtx, {
      connectionId: CONN,
      conversationId: CONV,
      messageText: 'Chào anh/chị ạ',
      idempotencyKey: KEY,
    });
    expect(second.replayed).toBe(true);
    expect(second.dispatch.id).toBe(first.dispatch.id);
    expect(sender.sendReply).toHaveBeenCalledTimes(1);

    await expect(
      service.sendReply(salesCtx, {
        connectionId: CONN,
        conversationId: CONV,
        messageText: 'Nội dung khác cùng key',
        idempotencyKey: KEY,
      }),
    ).rejects.toMatchObject({ code: 'IDEMPOTENCY_PAYLOAD_MISMATCH', status: 409 });
  });

  it('never auto-retries AMBIGUOUS sends and blocks duplicate submissions with same key', async () => {
    const sender: PancakeOutboundSenderPort = {
      sendReply: vi.fn(async () => ({
        outcome: 'AMBIGUOUS' as const,
        httpStatus: 504,
        errorCode: 'PROVIDER_HTTP_504',
        errorMessage: 'Gateway timeout',
        endpointStrategy: 'page-token-v1' as const,
      })),
    };
    const { service } = createDeps({ sender });
    await expect(
      service.sendReply(adminCtx, { connectionId: CONN, conversationId: CONV, messageText: 'Test', idempotencyKey: KEY }),
    ).rejects.toMatchObject({ code: 'PROVIDER_AMBIGUOUS', status: 502 });
    expect(sender.sendReply).toHaveBeenCalledTimes(1);

    await expect(
      service.sendReply(adminCtx, { connectionId: CONN, conversationId: CONV, messageText: 'Test', idempotencyKey: KEY }),
    ).rejects.toMatchObject({ code: 'SEND_IN_FLIGHT_OR_AMBIGUOUS', status: 409 });
    expect(sender.sendReply).toHaveBeenCalledTimes(1);
  });
});

describe('PancakeOutboundSenderAdapter — host allowlist & secret redaction', () => {
  it('blocks non-allowlisted hosts and loopback when allowLoopbackForTest is false', async () => {
    const fetcher = vi.fn();
    const adapter = new PancakeOutboundSenderAdapter({ fetcher, allowLoopbackForTest: false });
    await expect(
      adapter.sendReply({
        baseUrl: 'http://127.0.0.1:9999',
        pageId: PAGE,
        conversationId: CONV,
        accessToken: 'tok-secret-12345',
        messageText: 'Hi',
      }),
    ).rejects.toThrow('DISALLOWED_PANCAKE_BASE_URL');
    await expect(
      adapter.sendReply({
        baseUrl: 'https://evil.example.com',
        pageId: PAGE,
        conversationId: CONV,
        accessToken: 'tok-secret-12345',
        messageText: 'Hi',
      }),
    ).rejects.toThrow('DISALLOWED_PANCAKE_BASE_URL');
    await expect(
      adapter.sendReply({
        baseUrl: 'https://pages.fm:8443',
        pageId: PAGE,
        conversationId: CONV,
        accessToken: 'tok-secret-12345',
        messageText: 'Hi',
      }),
    ).rejects.toThrow('DISALLOWED_PANCAKE_BASE_URL');
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('redacts token echoes from provider error messages and routes JWT vs page token correctly', async () => {
    const token = 'secret_page_tok_987654321';
    const capturedUrls: string[] = [];
    const adapter = new PancakeOutboundSenderAdapter({
      fetcher: async (url) => {
        capturedUrls.push(url);
        return {
          ok: false,
          status: 400,
          json: async () => ({ success: false, message: `Invalid token ${token} in query?page_access_token=${token}` }),
        };
      },
    });
    const res = await adapter.sendReply({
      baseUrl: 'https://pages.fm',
      pageId: PAGE,
      conversationId: CONV,
      accessToken: token,
      messageText: 'Xin chào',
    });
    expect(res.outcome).toBe('FAILED');
    if (res.outcome === 'FAILED') {
      expect(res.errorMessage).not.toContain(token);
      expect(res.errorMessage).toContain('[REDACTED]');
    }
    expect(capturedUrls[0]).toContain('/api/public_api/v1/pages/1029384756/conversations/conv-unit-001/messages?page_access_token=');
  });

  it('tries the public route first for an account JWT and only falls back on an explicit token rejection', async () => {
    const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1c2VyIn0.c2lnbmF0dXJlLXNpZ25hdHVyZS1zaWc';
    const urls: string[] = [];
    const adapter = new PancakeOutboundSenderAdapter({
      fetcher: async (url) => {
        urls.push(url);
        return url.includes('/api/public_api/')
          ? { ok: true, status: 200, json: async () => ({ success: false, message: 'Invalid access_token' }) }
          : { ok: true, status: 200, json: async () => ({ success: true, id: 'm_fallback' }) };
      },
    });
    const res = await adapter.sendReply({ baseUrl: 'https://pages.fm', pageId: PAGE, conversationId: CONV, accessToken: jwt, messageText: 'Hi' });
    expect(res.outcome).toBe('CONFIRMED');
    expect(urls).toHaveLength(2);
    expect(urls[0]).toContain('/api/public_api/v1/');
    expect(urls[1]).toContain('/api/v1/pages/');

    // A confirmed public send must never trigger a second POST.
    const confirmedUrls: string[] = [];
    const ok = new PancakeOutboundSenderAdapter({
      fetcher: async (url) => { confirmedUrls.push(url); return { ok: true, status: 200, json: async () => ({ success: true, id: 'm1' }) }; },
    });
    expect((await ok.sendReply({ baseUrl: 'https://pages.fm', pageId: PAGE, conversationId: CONV, accessToken: jwt, messageText: 'Hi' })).outcome).toBe('CONFIRMED');
    expect(confirmedUrls).toHaveLength(1);
  });
});
