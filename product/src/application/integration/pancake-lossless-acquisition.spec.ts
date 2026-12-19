import { randomBytes } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import type { SourceConnection, SourceObservation, SourceReceipt } from '../../ports/source-observation';
import { InMemoryConnectorCheckpointStore } from '../../ports/connector-destination';
import { SourceIntegrationService } from '../source-integration/source-integration.service';
import { AesGcmCredentialBroker } from './aes-gcm-credential-broker';
import { PancakeTokenSyncHandler } from './connector-sync-dispatcher';
import {
  PANCAKE_PAGE_TOKEN_CONNECTOR_ID,
  PancakeTokenConnectorService,
  type PancakeHttpFetcher,
} from './pancake-token-connector.service';

const CONNECTION_ID = '55555555-5555-4555-8555-555555555501';
const SECRET_TOKEN = 'pk_lossless_secret_token_0123456789';
const JWT_TOKEN = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ0ZXN0In0.signature_part_0123456789';
const SYNTHETIC_BASE = 'http://127.0.0.1:49188';
const FIXED_DATE = new Date('2026-12-20T01:00:00.000Z');
const adminCtx: AuthContext = { workspaceId: 'ws-pancake-lossless', userId: 'u-admin', role: 'admin', isDemo: false };

function makeSource(rejectMessageIds?: ReadonlySet<string>) {
  const connections = new Map<string, SourceConnection>();
  const observations: SourceObservation[] = [];
  const receipts = new Set<string>();
  const service = new SourceIntegrationService(
    {
      async createConnection(ctx, input) {
        const conn: SourceConnection = {
          id: CONNECTION_ID, workspaceId: ctx.workspaceId, provider: input.provider,
          route: input.route, pageId: input.pageId, status: 'active',
          health: input.route === 'pancake-page-api' ? 'LIVE_READ_ONLY' : 'SYNTHETIC_ONLY',
        };
        connections.set(conn.id, conn);
        return conn;
      },
      async revokeConnection(_ctx, id) {
        const c = connections.get(id)!;
        const revoked = { ...c, status: 'revoked' as const };
        connections.set(id, revoked);
        return revoked;
      },
      async listConnections(ws) { return [...connections.values()].filter((c) => c.workspaceId === ws); },
      async getConnection(ws, id) { const c = connections.get(id); return c && c.workspaceId === ws ? c : null; },
      async intake(_ctx, connectionId, obs) {
        if (obs.native.messageId && rejectMessageIds?.has(obs.native.messageId)) {
          throw new (await import('../../ports/source-observation')).SourceIntegrationError('INPUT_INVALID', 400);
        }
        const dup = receipts.has(obs.receiptId);
        receipts.add(obs.receiptId);
        if (!dup) observations.push(obs);
        return {
          receiptId: obs.receiptId, connectionId, leadId: null, envelopeId: `env-${observations.length}`,
          disposition: dup ? 'receipt_duplicate' : obs.native.messageId ? 'conversation_only' : 'unknown',
          quarantineReason: obs.native.messageId ? null : 'UNKNOWN_NATIVE_ID',
          verification: 'UNVERIFIED', completeness: 'UNKNOWN',
        } satisfies SourceReceipt;
      },
      async evidence() { return []; },
    },
    async () => ({}),
    true,
  );
  return { service, observations };
}

describe('Pancake lossless acquisition, continuation, restart recovery & quarantine (§3/§4)', () => {
  it('consumes partial provider pages losslessly without skipping records under offset pagination', async () => {
    const { service: source, observations } = makeSource();
    const totalConvs = Array.from({ length: 12 }, (_, i) => ({
      id: `conv-${String(i + 1).padStart(2, '0')}`,
      page_id: 'pg-partial',
      snippet: `msg-${i + 1}`,
    }));
    let probed = false;
    const fetcher = vi.fn<PancakeHttpFetcher>(async (url) => {
      const parsed = new URL(url);
      const m = parsed.pathname.match(/\/conversations\/([^/]+)\/messages$/);
      if (m) {
        const cid = decodeURIComponent(m[1]!);
        return {
          status: 200, ok: true,
          json: async () => ({ success: true, messages: [{ id: `m-${cid}`, page_id: 'pg-partial', conversation_id: cid, message: `hi ${cid}`, inserted_at: '2026-12-19T10:00:00Z' }] }),
        };
      }
      if (!probed) {
        probed = true;
        return { status: 200, ok: true, json: async () => ({ success: true, conversations: [] }) };
      }
      const offset = Number.parseInt(parsed.searchParams.get('current_count') ?? '0', 10);
      // Provider returns 6 conversations per page
      return { status: 200, ok: true, json: async () => ({ success: true, conversations: totalConvs.slice(offset, offset + 6) }) };
    });

    const broker = new AesGcmCredentialBroker(randomBytes(32), () => FIXED_DATE);
    const checkpoints = new InMemoryConnectorCheckpointStore();
    const connector = new PancakeTokenConnectorService(
      source, broker, fetcher,
      () => ({ deploymentMode: 'test', providerExecutionMode: 'synthetic', liveProvidersAuthorized: false }),
      () => FIXED_DATE, {}, null, null, checkpoints,
    );
    await connector.validateAndConnect(adminCtx, { pageId: 'pg-partial', pageAccessToken: JWT_TOKEN, baseUrl: SYNTHETIC_BASE });

    // Batch 1 asks for limit=4 out of a 6-item provider page -> must advance offset to 4, NOT 6!
    const b1 = await connector.syncConversations(adminCtx, CONNECTION_ID, { limit: 4 });
    expect(b1.fetchedConversations).toBe(4);
    expect(b1.truncated).toBe(true);
    expect(b1.continuationCursor).toBe('offset:4');

    // Simulate process restart: brand new PancakeTokenConnectorService using same durable checkpoint store!
    const restarted = new PancakeTokenConnectorService(
      source, broker, fetcher,
      () => ({ deploymentMode: 'test', providerExecutionMode: 'synthetic', liveProvidersAuthorized: false }),
      () => FIXED_DATE, {}, null, null, checkpoints,
    );
    const b2 = await restarted.syncConversations(adminCtx, CONNECTION_ID, { limit: 4, resumeFromCheckpoint: true });
    expect(b2.fetchedConversations).toBe(4);
    expect(b2.continuationCursor).toBe('offset:8');

    const b3 = await restarted.syncConversations(adminCtx, CONNECTION_ID, { limit: 10, resumeFromCheckpoint: true });
    expect(b3.fetchedConversations).toBe(4);
    expect(b3.truncated).toBe(false);

    const distinctConvs = new Set(observations.map((o) => o.native.conversationId));
    expect(distinctConvs.size).toBe(12);
    expect([...distinctConvs].sort()).toEqual(totalConvs.map((c) => c.id));
  });

  it('acquires >1,000-message threads losslessly via exact-conversation current_count continuation', async () => {
    const { service: source, observations } = makeSource();
    const TOTAL_MSGS = 1050;
    const allMsgs = Array.from({ length: TOTAL_MSGS }, (_, i) => ({
      id: `big-msg-${String(i + 1).padStart(4, '0')}`,
      page_id: 'pg-big',
      conversation_id: 'conv-huge-1050',
      message: `line ${i + 1}`,
      inserted_at: new Date(Date.parse('2026-12-01T00:00:00.000Z') + i * 60_000).toISOString(),
    }));
    let probed = false;
    const fetcher = vi.fn<PancakeHttpFetcher>(async (url) => {
      const parsed = new URL(url);
      if (!probed) {
        probed = true;
        return { status: 200, ok: true, json: async () => ({ success: true, conversations: [] }) };
      }
      const offset = Number.parseInt(parsed.searchParams.get('current_count') ?? '0', 10);
      return {
        status: 200, ok: true,
        json: async () => ({ success: true, page_id: 'pg-big', conversation_id: 'conv-huge-1050', messages: allMsgs.slice(offset, offset + 30) }),
      };
    });

    const connector = new PancakeTokenConnectorService(
      source, new AesGcmCredentialBroker(randomBytes(32), () => FIXED_DATE), fetcher,
      () => ({ deploymentMode: 'test', providerExecutionMode: 'synthetic', liveProvidersAuthorized: false }),
      () => FIXED_DATE, {},
    );
    await connector.validateAndConnect(adminCtx, { pageId: 'pg-big', pageAccessToken: SECRET_TOKEN, baseUrl: SYNTHETIC_BASE });

    // Step through 3 batches (400 + 400 + 400) covering >100, >500, and >1000 messages!
    const r1 = await connector.syncConversations(adminCtx, CONNECTION_ID, { conversationId: 'conv-huge-1050', maxMessages: 400 });
    expect(r1.acquiredReceipts).toBe(400);
    expect(r1.truncated).toBe(true);
    expect(r1.continuationCursor).toBe('current_count:400');

    const r2 = await connector.syncConversations(adminCtx, CONNECTION_ID, { conversationId: 'conv-huge-1050', maxMessages: 400, continuationCursor: r1.continuationCursor });
    expect(r2.acquiredReceipts).toBe(400);
    expect(r2.truncated).toBe(true);
    expect(r2.continuationCursor).toBe('current_count:800');

    const r3 = await connector.syncConversations(adminCtx, CONNECTION_ID, { conversationId: 'conv-huge-1050', maxMessages: 400, continuationCursor: r2.continuationCursor });
    expect(r3.acquiredReceipts).toBe(250);
    expect(r3.truncated).toBe(false);
    expect(r3.continuationCursor).toBeNull();

    const distinctMsgIds = new Set(observations.map((o) => o.native.messageId));
    expect(distinctMsgIds.size).toBe(TOTAL_MSGS);
  });

  it('honors dataset-specific acquisition, retries HTTP 429, surfaces thread failures, and quarantines rejected records', async () => {
    const { service: source, observations } = makeSource(new Set(['msg-bad-1']));
    const projectedCustomers: string[] = [];
    let probed = false;
    let convCalls = 0;
    let rateLimitedOnce = false;
    const fetcher = vi.fn<PancakeHttpFetcher>(async (url) => {
      const parsed = new URL(url);
      if (!probed) {
        probed = true;
        return { status: 200, ok: true, json: async () => ({ success: true, conversations: [] }) };
      }
      if (parsed.pathname.endsWith('/page_customers')) {
        return {
          status: 200, ok: true,
          json: async () => ({ success: true, customers: [{ id: 'pc-1', fb_id: 'psid-1', name: 'Customer One' }] }),
        };
      }
      if (parsed.pathname.endsWith('/conversations')) {
        convCalls += 1;
        // Assert native Unix since/until bounds forwarded
        expect(parsed.searchParams.get('since')).toBeTruthy();
        if (!rateLimitedOnce) {
          rateLimitedOnce = true;
          return { status: 429, ok: false, json: async () => ({ success: false }) };
        }
        return {
          status: 200, ok: true,
          json: async () => ({
            success: true,
            conversations: [
              { id: 'c-ok', page_id: 'pg-ds' },
              { id: 'c-err', page_id: 'pg-ds' },
            ],
          }),
        };
      }
      if (parsed.pathname.includes('/c-err/messages')) {
        return { status: 500, ok: false, json: async () => ({ success: false }) };
      }
      return {
        status: 200, ok: true,
        json: async () => ({
          success: true,
          messages: [
            { id: 'msg-good-1', page_id: 'pg-ds', conversation_id: 'c-ok', message: 'valid', inserted_at: '2026-12-19T10:00:00Z' },
            { id: 'msg-bad-1', page_id: 'pg-ds', conversation_id: 'c-ok', message: 'malformed', inserted_at: '2026-12-19T10:01:00Z' },
          ],
        }),
      };
    });

    const broker = new AesGcmCredentialBroker(randomBytes(32), () => FIXED_DATE);
    const connector = new PancakeTokenConnectorService(
      source, broker, fetcher,
      () => ({ deploymentMode: 'test', providerExecutionMode: 'synthetic', liveProvidersAuthorized: false }),
      () => FIXED_DATE, {},
      async (_actor, rec) => { projectedCustomers.push(rec.identity.pageCustomerId ?? rec.identity.psid ?? 'x'); return { customerId: 'cust-1', created: true }; },
    );
    await connector.validateAndConnect(adminCtx, { pageId: 'pg-ds', pageAccessToken: SECRET_TOKEN, baseUrl: SYNTHETIC_BASE });

    // 1. Customers-only dataset skips conversations endpoint completely
    const custOnly = await connector.syncConversations(adminCtx, CONNECTION_ID, { selectedDatasets: ['customers'] });
    expect(convCalls).toBe(0);
    expect(custOnly.fetchedConversations).toBe(0);
    expect(custOnly.customersProjected).toBe(1);
    expect(projectedCustomers).toEqual(['pc-1']);

    // 2. Conversations sync retries 429, records failed thread + durable quarantine, and reports PARTIAL via handler
    const handler = new PancakeTokenSyncHandler(connector, broker);
    const conn = await source.connection(adminCtx, CONNECTION_ID);
    const outcome = await handler.execute(adminCtx, conn, {
      mode: 'manual', executionMode: 'synthetic', syncWindowDays: 30, selectedDatasets: ['conversations'],
    });
    expect(outcome.state).toBe('PARTIAL');
    expect(outcome.completeness).toBe('PARTIAL');
    expect(outcome.counts?.failedRecords).toBe(2); // 1 quarantined message + 1 failed conversation
    // Durable quarantine receipt recorded in source observations
    expect(observations.some((o) => o.receiptId.startsWith('quarantine:pg-ds:c-ok:msg-bad-1'))).toBe(true);
  });
});
