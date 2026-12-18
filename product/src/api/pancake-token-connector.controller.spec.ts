import { randomBytes } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { HttpException } from '@nestjs/common';
import type { AuthContextResolver } from '../ports/auth';
import type { SourceConnection, SourceReceipt } from '../ports/source-observation';
import {
  AesGcmCredentialBroker,
  PancakeTokenConnectorService,
  type PancakeHttpFetcher,
  type PancakeTokenConnectorSourcePort,
} from '../application/integration/pancake-token-connector.service';
import { PancakeTokenConnectorController } from './pancake-token-connector.controller';

const CONNECTION_ID = '22222222-2222-4222-8222-222222222222';
const TOKEN_V1 = 'pk_ctrl_secret_token_v1_abcdef12';
const TOKEN_V2 = 'pk_ctrl_secret_token_v2_98765432';
const SYNTHETIC_BASE = 'http://127.0.0.1:49160';

function makeController(
  mode: 'disabled' | 'synthetic' | 'live' = 'synthetic',
  authResolver: AuthContextResolver = {
    resolve: () => ({ workspaceId: 'ws-prod', userId: 'u-admin', role: 'admin', isDemo: false }),
  },
) {
  let conn: SourceConnection | null = null;
  const receipts = new Set<string>();

  const source: PancakeTokenConnectorSourcePort = {
    createConnection: vi.fn(async (ctx, input) => {
      conn = {
        id: CONNECTION_ID,
        workspaceId: ctx.workspaceId,
        provider: input.provider,
        route: input.route,
        pageId: input.pageId,
        status: 'active',
        health: 'SYNTHETIC_ONLY',
      };
      return conn;
    }),
    connection: vi.fn(async () => {
      if (!conn) throw new Error('missing');
      return conn;
    }),
    revokeConnection: vi.fn(async () => {
      if (!conn) throw new Error('missing');
      conn = { ...conn, status: 'revoked' };
      return conn;
    }),
    intake: vi.fn(async (_ctx, connectionId, value): Promise<SourceReceipt> => {
      const obs = value as { receiptId: string };
      const dup = receipts.has(obs.receiptId);
      receipts.add(obs.receiptId);
      return {
        receiptId: obs.receiptId,
        connectionId,
        leadId: 'lead-ctrl-1',
        envelopeId: 'env-ctrl-1',
        disposition: dup ? 'receipt_duplicate' : 'stored',
        quarantineReason: null,
        verification: 'UNVERIFIED',
        completeness: 'UNKNOWN',
      };
    }),
  };

  let callCount = 0;
  const fetcher = vi.fn<PancakeHttpFetcher>(async (url) => {
    const parsed = new URL(url);
    const msgMatch = parsed.pathname.match(/\/conversations\/([^/]+)\/messages$/);
    if (msgMatch) {
      const convId = decodeURIComponent(msgMatch[1]!);
      return {
        status: 200,
        ok: true,
        json: async () => ({
          success: true,
          messages: [
            { id: `msg-${convId}`, page_id: 'page-ctrl-1', conversation_id: convId, message: 'Xin chao', inserted_at: '2026-12-07T09:00:00' },
          ],
        }),
      };
    }
    callCount += 1;
    const offset = Number(parsed.searchParams.get('current_count') ?? '0');
    if (callCount <= 2 || offset > 0) {
      return { status: 200, ok: true, json: async () => ({ success: true, conversations: [] }) };
    }
    return {
      status: 200,
      ok: true,
      json: async () => ({
        success: true,
        conversations: [
          { id: 'conv-ctrl-1', page_id: 'page-ctrl-1', customer_name: 'Tran B', snippet: 'Xin chao' },
        ],
      }),
    };
  });

  const service = new PancakeTokenConnectorService(
    source,
    new AesGcmCredentialBroker(randomBytes(32), () => new Date('2026-12-07T03:00:00.000Z')),
    fetcher,
    () => ({
      deploymentMode: mode === 'live' ? 'pilot' : 'test',
      providerExecutionMode: mode,
      liveProvidersAuthorized: mode === 'live',
    }),
    () => new Date('2026-12-07T03:00:00.000Z'),
  );

  return { controller: new PancakeTokenConnectorController(authResolver, service), service, fetcher };
}

describe('PancakeTokenConnectorController', () => {
  it('enforces 401 unauthenticated, 403 non-admin, and 403 demo callers on all endpoints', async () => {
    const unauth = makeController('synthetic', { resolve: () => null }).controller;
    const sales = makeController('synthetic', {
      resolve: () => ({ workspaceId: 'ws-prod', userId: 'u-sales', role: 'sales', isDemo: false }),
    }).controller;
    const demo = makeController('synthetic', {
      resolve: () => ({ workspaceId: 'demo:1', userId: 'u-demo', role: 'admin', isDemo: true }),
    }).controller;

    await expect(unauth.connect({}, { pageId: 'p1', pageAccessToken: TOKEN_V1 })).rejects.toMatchObject({ status: 401 });
    await expect(sales.connect({}, { pageId: 'p1', pageAccessToken: TOKEN_V1 })).rejects.toMatchObject({ status: 403 });
    await expect(demo.connect({}, { pageId: 'p1', pageAccessToken: TOKEN_V1 })).rejects.toMatchObject({ status: 403 });
    await expect(sales.rotate({}, CONNECTION_ID, { pageAccessToken: TOKEN_V2 })).rejects.toMatchObject({ status: 403 });
    await expect(demo.sync({}, CONNECTION_ID, {})).rejects.toMatchObject({ status: 403 });
  });

  it('rejects unexpected body keys, non-object bodies, and invalid field types with 400 INPUT_INVALID', async () => {
    const { controller } = makeController('synthetic');

    await expect(
      controller.connect({}, { pageId: 'page-1', pageAccessToken: TOKEN_V1, extra: 'bad' }),
    ).rejects.toMatchObject({ status: 400, response: expect.objectContaining({ code: 'INPUT_INVALID' }) });

    await expect(controller.connect({}, ['invalid'])).rejects.toMatchObject({ status: 400 });

    await expect(
      controller.rotate({}, CONNECTION_ID, { pageAccessToken: TOKEN_V2, expectedVersion: 0 }),
    ).rejects.toMatchObject({ status: 400 });

    await expect(
      controller.sync({}, CONNECTION_ID, { limit: -5 }),
    ).rejects.toMatchObject({ status: 400 });

    await expect(
      controller.sync({}, CONNECTION_ID, { limit: 10, unexpected: true }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('fails closed with 403 PROVIDER_EXECUTION_DISABLED and never echoes secrets in errors', async () => {
    const { controller } = makeController('disabled');
    const error = await controller
      .connect({}, { pageId: 'page-ctrl-1', pageAccessToken: TOKEN_V1, baseUrl: SYNTHETIC_BASE })
      .catch((e) => e);

    expect(error).toBeInstanceOf(HttpException);
    expect(error.getStatus()).toBe(403);
    expect(JSON.stringify(error.getResponse())).toContain('PROVIDER_EXECUTION_DISABLED');
    expect(JSON.stringify(error.getResponse())).not.toContain(TOKEN_V1);
  });

  it('connects, rotates, and syncs through the HTTP controller with secret-free responses', async () => {
    const { controller } = makeController('synthetic');

    const connected = await controller.connect(
      { authorization: 'Bearer admin' },
      { pageId: 'page-ctrl-1', pageAccessToken: TOKEN_V1, baseUrl: SYNTHETIC_BASE },
    );
    expect(connected).toMatchObject({
      connectionId: CONNECTION_ID,
      provider: 'pancake',
      authStrategy: 'page-access-token',
      pageId: 'page-ctrl-1',
      credentialVersion: 1,
      status: 'active',
    });
    expect(JSON.stringify(connected)).not.toContain(TOKEN_V1);

    const rotated = await controller.rotate(
      { authorization: 'Bearer admin' },
      CONNECTION_ID,
      { pageAccessToken: TOKEN_V2, expectedVersion: 1 },
    );
    expect(rotated.credentialVersion).toBe(2);
    expect(JSON.stringify(rotated)).not.toContain(TOKEN_V2);

    const synced = await controller.sync(
      { authorization: 'Bearer admin' },
      CONNECTION_ID,
      { limit: 10 },
    );
    expect(synced.fetchedConversations).toBe(1);
    expect(synced.acquiredReceipts).toBe(1);
    expect(synced.duplicateReceipts).toBe(0);
    expect(synced.completeness).toBe('UNKNOWN');
    expect(JSON.stringify(synced)).not.toContain(TOKEN_V2);
  });

  it('discovers pages via POST discover-pages with admin auth, strict key validation, and secret-free output', async () => {
    const { controller, fetcher } = makeController('synthetic');
    fetcher.mockResolvedValueOnce({
      status: 200,
      ok: true,
      json: async () => ({
        pages: [{ id: 'p-10', name: 'Shop A', platform: 'facebook', connected: true, is_activated: true, shop_id: 's-1' }],
      }),
    });

    const res = await controller.discoverPages(
      { authorization: 'Bearer admin' },
      { accessToken: TOKEN_V1, baseUrl: SYNTHETIC_BASE },
    );
    expect(res).toEqual({
      pages: [{
        pageId: 'p-10', name: 'Shop A', platform: 'facebook', connected: true, isActivated: true, shopId: 's-1',
        isQueryable: true, unavailableReason: null, capabilities: ['pages', 'conversations', 'messages', 'customers', 'tags'],
      }],
    });
    expect(JSON.stringify(res)).not.toContain(TOKEN_V1);

    await expect(
      controller.discoverPages({}, { accessToken: TOKEN_V1, extra: true }),
    ).rejects.toMatchObject({ status: 400 });

    const salesCtrl = makeController('synthetic', {
      resolve: () => ({ workspaceId: 'ws-prod', userId: 'u-sales', role: 'sales', isDemo: false }),
    }).controller;
    await expect(
      salesCtrl.discoverPages({}, { accessToken: TOKEN_V1, baseUrl: SYNTHETIC_BASE }),
    ).rejects.toMatchObject({ status: 403 });
  });
});
