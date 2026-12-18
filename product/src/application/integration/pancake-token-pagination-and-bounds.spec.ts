import { randomBytes } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import type { SourceConnection, SourceObservation, SourceReceipt } from '../../ports/source-observation';
import { SourceIntegrationService } from '../source-integration/source-integration.service';
import { AesGcmCredentialBroker } from './aes-gcm-credential-broker';
import { PancakeTokenSyncHandler } from './connector-sync-dispatcher';
import {
  PANCAKE_PAGE_TOKEN_CONNECTOR_ID,
  PancakeTokenConnectorService,
  type PancakeHttpFetcher,
} from './pancake-token-connector.service';
import { PROVIDER_READ_PILOT_ALLOWLIST_ENV } from './provider-scoped-activation';

const CONNECTION_ID = '44444444-4444-4444-8444-444444444441';
const SECRET_TOKEN = 'pk_bounds_secret_token_0123456789';
const SYNTHETIC_BASE = 'http://127.0.0.1:49177';
const FIXED_DATE = new Date('2026-12-14T08:00:00.000Z');
const adminCtx: AuthContext = { workspaceId: 'ws-pancake-bounds', userId: 'u-admin', role: 'admin', isDemo: false };

function makeSource() {
  const connections = new Map<string, SourceConnection>();
  const observations: SourceObservation[] = [];
  const receipts = new Set<string>();
  const service = new SourceIntegrationService(
    {
      async createConnection(ctx, input) {
        const conn: SourceConnection = {
          id: CONNECTION_ID,
          workspaceId: ctx.workspaceId,
          provider: input.provider,
          route: input.route,
          pageId: input.pageId,
          status: 'active',
          health: input.route === 'pancake-page-api' ? 'LIVE_READ_ONLY' : 'SYNTHETIC_ONLY',
        };
        connections.set(conn.id, conn);
        return conn;
      },
      async revokeConnection(ctx, id) {
        const c = connections.get(id)!;
        const revoked = { ...c, status: 'revoked' as const };
        connections.set(id, revoked);
        return revoked;
      },
      async listConnections(ws) { return [...connections.values()].filter((c) => c.workspaceId === ws); },
      async getConnection(ws, id) { const c = connections.get(id); return c && c.workspaceId === ws ? c : null; },
      async intake(_ctx, connectionId, obs) {
        const dup = receipts.has(obs.receiptId);
        receipts.add(obs.receiptId);
        if (!dup) observations.push(obs);
        const receipt: SourceReceipt = {
          receiptId: obs.receiptId,
          connectionId,
          leadId: 'lead-bounds-1',
          envelopeId: `env-${observations.length}`,
          disposition: dup ? 'receipt_duplicate' : 'stored',
          quarantineReason: null,
          verification: 'UNVERIFIED',
          completeness: 'UNKNOWN',
        };
        return receipt;
      },
      async evidence() { return []; },
    },
    async () => ({}),
    true,
  );
  return { service, connections, observations };
}

describe('PancakeTokenConnectorService pagination & server-side allowlist bounds (GR02-E-03)', () => {
  it('paginates with last_conversation_id cursor on official public_api/v2 and terminates on empty page', async () => {
    const { service: source, observations } = makeSource();
    const seenCursors: (string | null)[] = [];
    const fetchedMessageThreads: string[] = [];
    let isProbe = true;
    const fetcher = vi.fn<PancakeHttpFetcher>(async (url) => {
      const parsed = new URL(url);
      const msgMatch = parsed.pathname.match(/\/conversations\/([^/]+)\/messages$/);
      if (msgMatch) {
        const convId = decodeURIComponent(msgMatch[1]!);
        fetchedMessageThreads.push(convId);
        return {
          status: 200, ok: true,
          json: async () => ({
            success: true,
            messages: [{ id: `msg-${convId}`, page_id: 'pg-ok', conversation_id: convId, message: `body-${convId}`, inserted_at: '2026-12-10T10:00:00' }],
          }),
        };
      }
      const cursor = parsed.searchParams.get('last_conversation_id');
      if (isProbe) {
        isProbe = false;
        expect(cursor).toBeNull();
        return { status: 200, ok: true, json: async () => ({ success: true, conversations: [] }) };
      }
      seenCursors.push(cursor);
      if (cursor === null) {
        return {
          status: 200, ok: true,
          json: async () => ({
            success: true,
            conversations: [
              { id: 'c-1', page_id: 'pg-ok', snippet: 'm1' },
              { id: 'c-2', page_id: 'pg-ok', snippet: 'm2' },
            ],
          }),
        };
      }
      if (cursor === 'c-2') {
        return {
          status: 200, ok: true,
          json: async () => ({
            success: true,
            conversations: [{ id: 'c-3', page_id: 'pg-ok', snippet: 'm3' }],
          }),
        };
      }
      return { status: 200, ok: true, json: async () => ({ success: true, conversations: [] }) };
    });

    const connector = new PancakeTokenConnectorService(
      source,
      new AesGcmCredentialBroker(randomBytes(32), () => FIXED_DATE),
      fetcher,
      () => ({ deploymentMode: 'test', providerExecutionMode: 'synthetic', liveProvidersAuthorized: false }),
      () => FIXED_DATE,
      {},
    );
    await connector.validateAndConnect(adminCtx, { pageId: 'pg-ok', pageAccessToken: SECRET_TOKEN, baseUrl: SYNTHETIC_BASE });
    const res = await connector.syncConversations(adminCtx, CONNECTION_ID, { limit: 10 });
    expect(seenCursors).toEqual([null, 'c-2', 'c-3']);
    expect(fetchedMessageThreads).toEqual(['c-1', 'c-2', 'c-3']);
    expect(res.fetchedConversations).toBe(3);
    expect(res.pagesProcessed).toBe(3);
    expect(observations.map((o) => o.native.conversationId)).toEqual(['c-1', 'c-2', 'c-3']);
  });

  it('stops immediately on non-advancing/duplicate pages (infinite-loop protection)', async () => {
    const { service: source } = makeSource();
    let isProbe = true;
    let syncFetches = 0;
    const fetcher = vi.fn<PancakeHttpFetcher>(async (url) => {
      const parsed = new URL(url);
      if (parsed.pathname.endsWith('/messages')) {
        return { status: 200, ok: true, json: async () => ({ success: true, messages: [] }) };
      }
      if (isProbe) {
        isProbe = false;
        return { status: 200, ok: true, json: async () => ({ success: true, conversations: [] }) };
      }
      syncFetches += 1;
      // Buggy upstream ignores current_count and repeats the same page forever
      return {
        status: 200, ok: true,
        json: async () => ({
          success: true,
          conversations: [{ id: 'conv-stuck-1', page_id: 'pg-loop', snippet: 'repeat' }],
        }),
      };
    });

    const connector = new PancakeTokenConnectorService(
      source,
      new AesGcmCredentialBroker(randomBytes(32), () => FIXED_DATE),
      fetcher,
      () => ({ deploymentMode: 'test', providerExecutionMode: 'synthetic', liveProvidersAuthorized: false }),
      () => FIXED_DATE,
      {},
    );
    await connector.validateAndConnect(adminCtx, { pageId: 'pg-loop', pageAccessToken: SECRET_TOKEN, baseUrl: SYNTHETIC_BASE });
    const res = await connector.syncConversations(adminCtx, CONNECTION_ID, { limit: 50, maxPages: 10 });
    // Page 0 discovers conv-stuck-1; Page 1 returns 0 newly seen -> terminates immediately!
    expect(syncFetches).toBe(2);
    expect(res.fetchedConversations).toBe(1);
    expect(res.pagesProcessed).toBe(2);
  });

  it('enforces max page iterations cap against endless unique upstream pages', async () => {
    const { service: source } = makeSource();
    let isProbe = true;
    let pageCalls = 0;
    const fetcher = vi.fn<PancakeHttpFetcher>(async (url) => {
      const parsed = new URL(url);
      if (parsed.pathname.endsWith('/messages')) {
        return { status: 200, ok: true, json: async () => ({ success: true, messages: [] }) };
      }
      if (isProbe) {
        isProbe = false;
        return { status: 200, ok: true, json: async () => ({ success: true, conversations: [] }) };
      }
      pageCalls += 1;
      return {
        status: 200, ok: true,
        json: async () => ({
          success: true,
          conversations: [{ id: `conv-endless-${pageCalls}`, page_id: 'pg-cap', snippet: `msg-${pageCalls}` }],
        }),
      };
    });

    const connector = new PancakeTokenConnectorService(
      source,
      new AesGcmCredentialBroker(randomBytes(32), () => FIXED_DATE),
      fetcher,
      () => ({ deploymentMode: 'test', providerExecutionMode: 'synthetic', liveProvidersAuthorized: false }),
      () => FIXED_DATE,
      {},
    );
    await connector.validateAndConnect(adminCtx, { pageId: 'pg-cap', pageAccessToken: SECRET_TOKEN, baseUrl: SYNTHETIC_BASE });
    const res = await connector.syncConversations(adminCtx, CONNECTION_ID, { limit: 100, maxPages: 3 });
    expect(pageCalls).toBe(3);
    expect(res.fetchedConversations).toBe(3);
    expect(res.pagesProcessed).toBe(3);
  });

  it('enforces server-side workspace page, conversation, and maxMessages allowlist bounds including through PancakeTokenSyncHandler', async () => {
    const { service: source, connections, observations } = makeSource();
    const broker = new AesGcmCredentialBroker(randomBytes(32), () => FIXED_DATE);
    const allowlistEnv: NodeJS.ProcessEnv = {
      [PROVIDER_READ_PILOT_ALLOWLIST_ENV]: JSON.stringify([
        {
          workspaceId: adminCtx.workspaceId,
          connectorIds: [PANCAKE_PAGE_TOKEN_CONNECTOR_ID],
          operations: ['discover', 'validate', 'read', 'sync'],
          expiresAt: '2026-12-15T00:00:00.000Z',
          allowedPageIds: ['page-approved-1'],
          allowedConversationIds: ['conv-approved-1'],
          maxMessages: 2,
          maxConversations: 1,
        },
      ]),
    };

    const fetcher = vi.fn<PancakeHttpFetcher>(async (url) => {
      const parsed = new URL(url);
      if (parsed.pathname === '/api/v1/pages') {
        return {
          status: 200, ok: true,
          json: async () => ({
            success: true,
            pages: [
              { id: 'page-approved-1', name: 'Approved Page' },
              { id: 'page-unauthorized-2', name: 'Unauthorized Page' },
            ],
          }),
        };
      }
      if (parsed.pathname.endsWith('/conversations/conv-approved-1/messages')) {
        expect(parsed.searchParams.get('current_count')).toBe('0');
        return {
          status: 200, ok: true,
          json: async () => ({
            success: true,
            page_id: 'page-approved-1',
            conversation_id: 'conv-approved-1',
            messages: [
              { id: 'm-1', message: 'first', from: { id: 'cust-1' }, inserted_at: '2026-12-14T07:00:00Z' },
              { id: 'm-2', message: 'second', from: { id: 'cust-1' }, inserted_at: '2026-12-14T07:01:00Z' },
              { id: 'm-3', message: 'third-exceeds-budget', from: { id: 'cust-1' }, inserted_at: '2026-12-14T07:02:00Z' },
            ],
          }),
        };
      }
      return { status: 200, ok: true, json: async () => ({ success: true, conversations: [] }) };
    });

    const connector = new PancakeTokenConnectorService(
      source,
      broker,
      fetcher,
      () => ({ deploymentMode: 'pilot', providerExecutionMode: 'disabled', liveProvidersAuthorized: false }),
      () => FIXED_DATE,
      allowlistEnv,
    );

    // 1. discoverPages filters to allowlisted pages only
    const discovered = await connector.discoverPages(adminCtx, { accessToken: SECRET_TOKEN });
    expect(discovered.pages.map((p) => p.pageId)).toEqual(['page-approved-1']);

    // 2. Unauthorized page rejected fail-closed BEFORE any HTTP egress
    const callsBeforeDenied = fetcher.mock.calls.length;
    await expect(
      connector.validateAndConnect(adminCtx, { pageId: 'page-unauthorized-2', pageAccessToken: SECRET_TOKEN }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });
    expect(fetcher.mock.calls.length).toBe(callsBeforeDenied);

    // 3. Approved page connects cleanly
    await connector.validateAndConnect(adminCtx, { pageId: 'page-approved-1', pageAccessToken: SECRET_TOKEN });

    // 4. Direct sync rejects unauthorized conversationId or excessive maxMessages with zero egress
    const callsBeforeBadSync = fetcher.mock.calls.length;
    await expect(
      connector.syncConversations(adminCtx, CONNECTION_ID, { limit: 1, conversationId: 'conv-unauthorized' }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });
    await expect(
      connector.syncConversations(adminCtx, CONNECTION_ID, { limit: 1, conversationId: 'conv-approved-1', maxMessages: 10 }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });
    expect(fetcher.mock.calls.length).toBe(callsBeforeBadSync);

    // 5. Generic PancakeTokenSyncHandler automatically binds to server-side allowedConversationIds & maxMessages=2!
    const handler = new PancakeTokenSyncHandler(connector, broker);
    const conn = connections.get(CONNECTION_ID)!;
    const outcome = await handler.execute(adminCtx, conn);
    expect(outcome.state).toBe('COMPLETED');
    expect(outcome.counts).toMatchObject({ pagesProcessed: 1, recordsAcquired: 1, newlyAdmitted: 2 });
    expect(observations).toHaveLength(2);
    expect(observations.map((o) => o.native.messageId)).toEqual(['m-1', 'm-2']);
  });
});
