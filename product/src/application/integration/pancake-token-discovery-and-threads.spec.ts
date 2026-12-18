import { randomBytes } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import type { SourceConnection, SourceObservation, SourceReceipt } from '../../ports/source-observation';
import { SourceIntegrationService } from '../source-integration/source-integration.service';
import {
  AesGcmCredentialBroker,
  PancakeTokenConnectorService,
  type PancakeHttpFetcher,
} from './pancake-token-connector.service';

const CONNECTION_ID = '33333333-3333-4333-8333-333333333333';
const SYNTHETIC_BASE = 'http://127.0.0.1:49161';
const ACCOUNT_JWT = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ1c2VyLTEifQ.c2lnbmF0dXJlMTIzNDU2';
const NON_JWT_TOKEN = 'pk_non_jwt_token_abcdef123456';
const adminCtx: AuthContext = { workspaceId: 'ws-pancake', userId: 'u-admin', role: 'admin', isDemo: false };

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
          leadId: 'lead-1',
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
  return { service, observations };
}

const makeRuntime = (mode: 'synthetic' | 'live') => () => ({
  deploymentMode: mode === 'live' ? ('pilot' as const) : ('test' as const),
  providerExecutionMode: mode,
  liveProvidersAuthorized: mode === 'live',
});

describe('PancakeTokenConnectorService page discovery, dual-token, and bounded thread messages', () => {
  it('discovers pages from categorized.activated and pages array without echoing token', async () => {
    const { service: source } = makeSource();
    const fetcher = vi.fn<PancakeHttpFetcher>().mockResolvedValueOnce({
      status: 200,
      ok: true,
      json: async () => ({
        categorized: {
          activated: [
            { id: 'tt_1001', name: 'TikTok Shop VN', platform: 'tiktok', connected: true, is_activated: true, shop_id: 9001 },
            { page_id: 'fb_2002', page_name: 'Facebook Main', platform: 'facebook', is_connected: false, shopId: null },
          ],
        },
      }),
    });
    const connector = new PancakeTokenConnectorService(
      source,
      new AesGcmCredentialBroker(randomBytes(32)),
      fetcher,
      makeRuntime('live'),
    );

    const discovered = await connector.discoverPages(adminCtx, { accessToken: ACCOUNT_JWT });
    expect(fetcher).toHaveBeenCalledWith(
      `https://pages.fm/api/v1/pages?access_token=${encodeURIComponent(ACCOUNT_JWT)}`,
      expect.objectContaining({ method: 'GET', redirect: 'error' }),
    );
    expect(discovered).toEqual({
      pages: [
        {
          pageId: 'tt_1001', name: 'TikTok Shop VN', platform: 'tiktok', connected: true, isActivated: true, shopId: '9001',
          isQueryable: true, unavailableReason: null, capabilities: ['pages', 'conversations', 'messages', 'customers', 'tags'],
        },
        {
          pageId: 'fb_2002', name: 'Facebook Main', platform: 'facebook', connected: false, isActivated: true, shopId: null,
          isQueryable: true, unavailableReason: null, capabilities: ['pages', 'conversations', 'messages', 'customers', 'tags'],
        },
      ],
    });
    expect(JSON.stringify(discovered)).not.toContain(ACCOUNT_JWT);
  });

  it('prefers /api/v1/pages for JWT tokens and fetches bounded thread messages with base64 TikTok IDs and snippet fallback', async () => {
    const { service: source, observations } = makeSource();
    const tiktokConvId = 'ttbm_YWJjZGVmMTIz==';
    const failConvId = 'ttbm_ZmFpbF90aHJlYWQ==';
    let convCall = 0;
    const fetcher = vi.fn<PancakeHttpFetcher>(async (url) => {
      const parsed = new URL(url);
      if (parsed.pathname.endsWith('/conversations')) {
        convCall += 1;
        const offset = Number(parsed.searchParams.get('current_count') ?? '0');
        if (convCall === 1 || offset > 0) {
          return { status: 200, ok: true, json: async () => ({ success: true, conversations: [] }) };
        }
        return {
          status: 200,
          ok: true,
          json: async () => ({
            success: true,
            conversations: [
              {
                id: tiktokConvId,
                page_id: 'tt_page_1',
                snippet: 'Snippet fallback text',
                updated_at: '2026-12-08T01:00:00Z',
                customers: [{ id: 'cust-tt-1', name: 'Le Minh C' }],
              },
              {
                id: failConvId,
                page_id: 'tt_page_1',
                snippet: 'Graceful snippet when thread fetch fails',
                updated_at: '2026-12-08T01:05:00Z',
                customers: [{ id: 'cust-tt-2', name: 'Pham Thi D' }],
              },
            ],
          }),
        };
      }
      if (parsed.pathname.includes(encodeURIComponent(tiktokConvId))) {
        expect(parsed.searchParams.get('customer_id')).toBe('cust-tt-1');
        expect(parsed.searchParams.get('current_count')).toBe('0');
        return {
          status: 200,
          ok: true,
          json: async () => ({
            success: true,
            messages: [
              { id: 'tt-m1', message: 'San pham nay con hang khong shop?', from: { id: 'cust-tt-1' }, inserted_at: '2026-12-08T00:58:00Z' },
              { id: 'tt-m2', message: 'Da con san a!', from: { id: 'tt_page_1' }, inserted_at: '2026-12-08T00:59:00Z' },
            ],
          }),
        };
      }
      return { status: 500, ok: false, json: async () => ({ success: false }) };
    });

    const connector = new PancakeTokenConnectorService(
      source,
      new AesGcmCredentialBroker(randomBytes(32)),
      fetcher,
      makeRuntime('live'),
      () => new Date('2026-12-08T01:10:00.000Z'),
    );

    await connector.validateAndConnect(adminCtx, { pageId: 'tt_page_1', pageAccessToken: ACCOUNT_JWT });
    expect(fetcher.mock.calls[0][0]).toContain('/api/v1/pages/tt_page_1/conversations?access_token=');

    const synced = await connector.syncConversations(adminCtx, CONNECTION_ID, { limit: 10 });
    expect(synced.fetchedConversations).toBe(2);
    // PAN01: failed thread fetch MUST NOT fabricate canonical message receipts from conversation snippet previews.
    expect(synced.acquiredReceipts).toBe(2);
    expect(observations).toHaveLength(2);
    expect(observations[0]).toMatchObject({
      displayName: 'Le Minh C',
      native: { conversationId: tiktokConvId, messageId: 'tt-m1' },
      rawPayload: { utterance: 'San pham nay con hang khong shop?', speaker: 'customer' },
    });
    expect(observations[1]).toMatchObject({
      displayName: 'Le Minh C',
      native: { conversationId: tiktokConvId, messageId: 'tt-m2' },
      rawPayload: { utterance: 'Da con san a!', speaker: 'staff' },
    });
    expect(observations.some((o) => o.native.messageId === `conv-head:${failConvId}`)).toBe(false);
  });

  it('falls back from /api/public_api/v2 -> /api/public_api/v1 -> /api/v1/pages for non-JWT token on 401', async () => {
    const { service: source } = makeSource();
    const calls: string[] = [];
    const fetcher = vi.fn<PancakeHttpFetcher>(async (url) => {
      calls.push(url);
      if (url.includes('/api/public_api/')) {
        return { status: 401, ok: false, json: async () => ({ success: false }) };
      }
      return { status: 200, ok: true, json: async () => ({ success: true, conversations: [] }) };
    });

    const connector = new PancakeTokenConnectorService(
      source,
      new AesGcmCredentialBroker(randomBytes(32)),
      fetcher,
      makeRuntime('synthetic'),
    );
    await connector.validateAndConnect(adminCtx, {
      pageId: 'page-fallback-1',
      pageAccessToken: NON_JWT_TOKEN,
      baseUrl: SYNTHETIC_BASE,
    });
    expect(calls).toHaveLength(3);
    expect(calls[0]).toContain('/api/public_api/v2/pages/page-fallback-1/conversations');
    expect(calls[1]).toContain('/api/public_api/v1/pages/page-fallback-1/conversations');
    expect(calls[2]).toContain('/api/v1/pages/page-fallback-1/conversations');
  });

  it('caps thread message fetches to top 10 conversations in a batch', async () => {
    const { service: source } = makeSource();
    let threadCalls = 0;
    let convCalls = 0;
    const fetcher = vi.fn<PancakeHttpFetcher>(async (url) => {
      const parsed = new URL(url);
      if (parsed.pathname.endsWith('/messages')) {
        threadCalls += 1;
        return {
          status: 200,
          ok: true,
          json: async () => ({ success: true, messages: [{ id: `m-${threadCalls}`, message: 'hello' }] }),
        };
      }
      convCalls += 1;
      const offset = Number(parsed.searchParams.get('current_count') ?? '0');
      if (convCalls === 1 || offset > 0) {
        return { status: 200, ok: true, json: async () => ({ success: true, conversations: [] }) };
      }
      const conversations = Array.from({ length: 15 }, (_, i) => ({
        id: `conv-${i}`,
        page_id: 'page-cap',
        snippet: `snippet-${i}`,
        customers: [{ id: `cust-${i}`, name: `Customer ${i}` }],
      }));
      return { status: 200, ok: true, json: async () => ({ success: true, conversations }) };
    });

    const connector = new PancakeTokenConnectorService(
      source,
      new AesGcmCredentialBroker(randomBytes(32)),
      fetcher,
      makeRuntime('synthetic'),
    );
    await connector.validateAndConnect(adminCtx, {
      pageId: 'page-cap',
      pageAccessToken: ACCOUNT_JWT,
      baseUrl: SYNTHETIC_BASE,
    });
    const synced = await connector.syncConversations(adminCtx, CONNECTION_ID, { limit: 15 });
    expect(synced.fetchedConversations).toBe(15);
    expect(threadCalls).toBe(10);
    // PAN01: only threads whose dedicated /messages history was actually fetched produce canonical receipts (no fabricated snippet fallbacks).
    expect(synced.acquiredReceipts).toBe(10);
  });
});
