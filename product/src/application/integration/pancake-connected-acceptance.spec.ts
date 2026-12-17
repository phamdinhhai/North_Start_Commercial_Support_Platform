import { randomBytes } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import type { SourceConnection, SourceObservation, SourceReceipt } from '../../ports/source-observation';
import { SourceIntegrationService } from '../source-integration/source-integration.service';
import { AesGcmCredentialBroker } from './aes-gcm-credential-broker';
import {
  PancakeTokenConnectorService,
  type PancakeHttpFetcher,
} from './pancake-token-connector.service';
import { sanitizePancakeHtmlContent } from './pancake-content-sanitizer';

const CONNECTION_A = '55555555-5555-4555-8555-555555555501';
const CONNECTION_B = '55555555-5555-4555-8555-555555555502';
const TOKEN = 'pk_accept_secret_token_9876543210';
const BASE_URL = 'http://127.0.0.1:49201';
const FIXED_NOW = new Date('2026-12-18T00:00:00.000Z');
const adminCtx: AuthContext = {
  workspaceId: 'ws-pancake-accept',
  userId: 'u-admin',
  role: 'admin',
  isDemo: false,
};

function createConversationScopedMemorySource() {
  const connections = new Map<string, SourceConnection>();
  const observations: SourceObservation[] = [];
  const receipts = new Map<string, SourceReceipt>();
  const conversationLeads = new Map<string, string>();
  let connCounter = 0;
  let leadCounter = 0;

  const service = new SourceIntegrationService(
    {
      async createConnection(ctx, input) {
        connCounter += 1;
        const id = connCounter === 1 ? CONNECTION_A : CONNECTION_B;
        const conn: SourceConnection = {
          id,
          workspaceId: ctx.workspaceId,
          provider: input.provider,
          route: input.route,
          pageId: input.pageId,
          status: 'active',
          health: input.route === 'pancake-page-api' ? 'LIVE_READ_ONLY' : 'SYNTHETIC_ONLY',
        };
        connections.set(id, conn);
        return conn;
      },
      async revokeConnection(_ctx, id) {
        const cur = connections.get(id)!;
        const rev = { ...cur, status: 'revoked' as const };
        connections.set(id, rev);
        return rev;
      },
      async listConnections(ws) {
        return [...connections.values()].filter((c) => c.workspaceId === ws);
      },
      async getConnection(ws, id) {
        const c = connections.get(id);
        return c && c.workspaceId === ws ? c : null;
      },
      async intake(ctx, connectionId, obs) {
        const existing = receipts.get(obs.receiptId);
        if (existing) {
          return { ...existing, disposition: 'receipt_duplicate' };
        }
        const convKey = `${ctx.workspaceId}|${obs.native.system}|${obs.native.pageId}|${obs.native.conversationId}`;
        let leadId = conversationLeads.get(convKey);
        const reused = Boolean(leadId);
        if (!leadId) {
          leadCounter += 1;
          leadId = `lead-conv-${leadCounter}`;
          conversationLeads.set(convKey, leadId);
        }
        observations.push(obs);
        const receipt: SourceReceipt = {
          receiptId: obs.receiptId,
          connectionId,
          leadId,
          envelopeId: `env-${observations.length}`,
          disposition: reused ? 'object_aligned' : 'stored',
          quarantineReason: null,
          verification: 'UNVERIFIED',
          completeness: 'UNKNOWN',
        };
        receipts.set(obs.receiptId, receipt);
        return receipt;
      },
      async evidence() {
        return [];
      },
    },
    async () => ({}),
    true,
  );

  return { service, observations, conversationLeads };
}

describe('Pancake connected platform contract acceptance (§21.A / PAN-01..05)', () => {
  it('ingests a 100-message multi-page conversation with HTML sanitization, attachments, out-of-order timestamps, duplicate replay, and 1 Lead total', async () => {
    const { service, observations, conversationLeads } = createConversationScopedMemorySource();
    const pageId = 'pg-multi-100';
    const convId = 'conv-100-msgs';

    // Build 100 synthetic messages across 4 pages of 25 (with mixed HTML, scripts, attachments, stickers, out-of-order times)
    const allMessages = Array.from({ length: 100 }, (_, i) => {
      const idx = i + 1;
      // Deliberately reverse timestamps across pages to test event-time preservation
      const ts = new Date(Date.UTC(2026, 11, 1, 10, 0, 0) + (100 - idx) * 60_000).toISOString();
      if (idx === 1) {
        return {
          id: `msg-${idx}`,
          page_id: pageId,
          conversation_id: convId,
          inserted_at: ts,
          message: '<div>Ch&agrave;o shop&nbsp;&amp;&nbsp;tư vấn<br/>gói IELTS<script>alert(1)</script></div>',
          from: { id: 'cust-1', name: 'Nguyễn Minh Anh' },
        };
      }
      if (idx === 2) {
        return {
          id: `msg-${idx}`,
          page_id: pageId,
          conversation_id: convId,
          inserted_at: ts,
          message: '',
          attachments: [
            { id: 'att-img', type: 'image', image_data: { url: 'https://cdn.pages.fm/course-brochure.jpg', width: 1080, height: 720 } },
          ],
          from: { id: 'cust-1', name: 'Nguyễn Minh Anh' },
        };
      }
      if (idx === 3) {
        return {
          id: `msg-${idx}`,
          page_id: pageId,
          conversation_id: convId,
          inserted_at: ts,
          message: '',
          sticker_id: 'stk-wave-01',
          from: { id: pageId, name: 'Tư vấn viên' },
        };
      }
      if (idx === 4) {
        return {
          id: `msg-${idx}`,
          page_id: pageId,
          conversation_id: convId,
          inserted_at: ts,
          message: '',
          attachments: [
            { id: 'att-exp', type: 'file', file_data: { url: 'https://cdn.pages.fm/old.pdf', name: 'hoc-phi.pdf' }, is_expired: true },
          ],
          from: { id: pageId, name: 'Tư vấn viên' },
        };
      }
      return {
        id: `msg-${idx}`,
        page_id: pageId,
        conversation_id: convId,
        inserted_at: ts,
        message: `<p>Tin nhắn số #${idx} &quot;xác nhận&quot;</p>`,
        from: { id: idx % 2 === 0 ? pageId : 'cust-1', name: idx % 2 === 0 ? 'Staff' : 'Nguyễn Minh Anh' },
      };
    });

    let probeDone = false;
    const fetcher = vi.fn<PancakeHttpFetcher>(async (url) => {
      const parsed = new URL(url);
      if (!probeDone) {
        probeDone = true;
        return { status: 200, ok: true, json: async () => ({ success: true, conversations: [] }) };
      }
      const offset = Number(parsed.searchParams.get('current_count') ?? '0');
      const slice = allMessages.slice(offset, offset + 25);
      return {
        status: 200,
        ok: true,
        json: async () => ({ success: true, page_id: pageId, conversation_id: convId, messages: slice }),
      };
    });

    const connector = new PancakeTokenConnectorService(
      service,
      new AesGcmCredentialBroker(randomBytes(32), () => FIXED_NOW),
      fetcher,
      () => ({ deploymentMode: 'test', providerExecutionMode: 'synthetic', liveProvidersAuthorized: false }),
      () => FIXED_NOW,
      {},
    );

    await connector.validateAndConnect(adminCtx, { pageId, pageAccessToken: TOKEN, baseUrl: BASE_URL });

    // 1. Bounded truncation test (maxPages=2 -> 50 of 100 messages -> truncated=true)
    const partial = await connector.syncConversations(adminCtx, CONNECTION_A, {
      limit: 1,
      conversationId: convId,
      maxMessages: 100,
      maxPages: 2,
    });
    expect(partial.pagesProcessed).toBe(2);
    expect(partial.truncated).toBe(true);
    expect(partial.acquiredReceipts).toBe(50);

    // 2. Full 100-message run (replays first 50 as duplicates, acquires remaining 50)
    const full = await connector.syncConversations(adminCtx, CONNECTION_A, {
      limit: 1,
      conversationId: convId,
      maxMessages: 100,
      maxPages: 5,
    });
    expect(full.pagesProcessed).toBe(4);
    expect(full.truncated).toBe(false);
    expect(full.duplicateReceipts).toBe(50);
    expect(full.acquiredReceipts).toBe(50);
    expect(observations).toHaveLength(100);

    // 3. PAN-02: Exactly 1 Lead created for the entire 100-message conversation!
    expect(conversationLeads.size).toBe(1);
    const uniqueLeadIds = new Set(full.receipts.map((r) => r.leadId));
    expect(uniqueLeadIds.size).toBe(1);

    // 4. PAN-01 & PAN-04: Verify sanitization, no raw HTML/script, attachments & fallback preserved
    const m1 = observations.find((o) => o.native.messageId === 'msg-1')!;
    expect(m1.rawPayload.utterance).not.toContain('<script>');
    expect(m1.rawPayload.utterance).not.toContain('<div>');
    expect(m1.rawPayload.utterance).toContain('&');
    expect(m1.rawPayload.utterance).toContain('\n');
    expect(m1.rawPayload.original.hadHtml).toBe(true);

    const m2 = observations.find((o) => o.native.messageId === 'msg-2')!;
    expect(m2.rawPayload.utterance).toBe('[Hình ảnh]');
    expect(m2.rawPayload.original.contentType).toBe('attachment');
    expect(Array.isArray(m2.rawPayload.original.attachments)).toBe(true);

    const m3 = observations.find((o) => o.native.messageId === 'msg-3')!;
    expect(m3.rawPayload.utterance).toBe('[Sticker]');
    expect(m3.rawPayload.original.contentType).toBe('sticker');

    const m4 = observations.find((o) => o.native.messageId === 'msg-4')!;
    expect(m4.rawPayload.utterance).toBe('[Tệp đính kèm: hoc-phi.pdf]');
    const m4Attachments = m4.rawPayload.original.attachments as { assetState: string }[];
    expect(m4Attachments[0]?.assetState).toBe('expired');

    // 5. PAN-03: Event timestamps preserved distinctly from observedAt
    const occurredTimes = observations.map((o) => o.occurredAt);
    expect(new Set(occurredTimes).size).toBe(100);
    expect(occurredTimes.every((t) => t !== null && t !== FIXED_NOW.toISOString())).toBe(true);
  });

  it('keeps distinct conversations and multiple Pages separate even when participants share identical names (I-01 / I-06)', async () => {
    const { service, observations, conversationLeads } = createConversationScopedMemorySource();
    let calls = 0;
    const fetcher = vi.fn<PancakeHttpFetcher>(async (url) => {
      calls += 1;
      const parsed = new URL(url);
      if (calls === 1 || calls === 3) {
        return { status: 200, ok: true, json: async () => ({ success: true, conversations: [] }) };
      }
      if (parsed.pathname.includes('/pg-A/')) {
        return {
          status: 200,
          ok: true,
          json: async () => ({
            success: true,
            conversations: [
              {
                id: 'conv-a1',
                page_id: 'pg-A',
                type: 'INBOX',
                tags: [{ id: 't1', text: 'IELTS' }],
                ad_ids: ['ad_111'],
                customers: [{ id: 'c-1', name: 'Nguyễn Minh Anh', avatar: 'https://cdn.pages.fm/a1.jpg' }],
                messages: [
                  { id: 'ma1', inserted_at: '2026-12-10T01:00:00Z', message: 'Em hỏi lớp tối', from: { id: 'c-1' } },
                  { id: 'ma2', inserted_at: '2026-12-10T01:05:00Z', message: 'Học phí bao nhiêu?', from: { id: 'c-1' } },
                ],
              },
              {
                id: 'conv-a2',
                page_id: 'pg-A',
                type: 'COMMENT',
                customers: [{ id: 'c-2', name: 'Nguyễn Minh Anh' }],
                messages: [
                  { id: 'ma3', inserted_at: '2026-12-10T02:00:00Z', message: 'Ib giúp em nhé', from: { id: 'c-2' } },
                ],
              },
            ],
          }),
        };
      }
      return {
        status: 200,
        ok: true,
        json: async () => ({
          success: true,
          conversations: [
            {
              id: 'conv-b1',
              page_id: 'pg-B',
              type: 'INBOX',
              customers: [{ id: 'c-3', name: 'Nguyễn Minh Anh' }],
              messages: [
                { id: 'mb1', inserted_at: '2026-12-10T03:00:00Z', message: 'Shop có chi nhánh HN không?', from: { id: 'c-3' } },
              ],
            },
          ],
        }),
      };
    });

    const connector = new PancakeTokenConnectorService(
      service,
      new AesGcmCredentialBroker(randomBytes(32), () => FIXED_NOW),
      fetcher,
      () => ({ deploymentMode: 'test', providerExecutionMode: 'synthetic', liveProvidersAuthorized: false }),
      () => FIXED_NOW,
      {},
    );

    await connector.validateAndConnect(adminCtx, { pageId: 'pg-A', pageAccessToken: TOKEN, baseUrl: BASE_URL });
    const resA = await connector.syncConversations(adminCtx, CONNECTION_A, { limit: 10 });
    await connector.validateAndConnect(adminCtx, { pageId: 'pg-B', pageAccessToken: TOKEN, baseUrl: BASE_URL });
    const resB = await connector.syncConversations(adminCtx, CONNECTION_B, { limit: 10 });

    expect(resA.acquiredReceipts).toBe(3);
    expect(resB.acquiredReceipts).toBe(1);
    // 3 distinct conversations -> exactly 3 distinct Leads (never auto-merged by identical name, never amplified per message!)
    expect(conversationLeads.size).toBe(3);
    expect(resA.receipts[0]!.leadId).toBe(resA.receipts[1]!.leadId); // same conversation conv-a1
    expect(resA.receipts[0]!.leadId).not.toBe(resA.receipts[2]!.leadId); // distinct conv-a2
    expect(resA.receipts[0]!.leadId).not.toBe(resB.receipts[0]!.leadId); // distinct page pg-B

    // Metadata preserved on conv-a1
    const firstObs = observations[0]!;
    expect(firstObs.displayName).toBe('Nguyễn Minh Anh');
    expect(firstObs.rawPayload.original.channel).toBe('INBOX');
    expect(firstObs.rawPayload.original.tags).toEqual(['IELTS']);
    expect(firstObs.rawPayload.original.customerAvatarUrl).toBe('https://cdn.pages.fm/a1.jpg');
    expect(firstObs.rawPayload.original.referral).toMatchObject({ adId: 'ad_111' });
    expect(sanitizePancakeHtmlContent('<b>Test</b>').text).toBe('Test');
  });
});
