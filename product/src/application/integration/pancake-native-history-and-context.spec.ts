import { describe, expect, it, vi } from 'vitest';
import {
  PANCAKE_V1_MESSAGES_FIXED_PAGE_SIZE,
  PANCAKE_V2_CONVERSATIONS_FIXED_PAGE_SIZE,
  PancakePageRateLimiter,
  runPancakeResumableHistoryBatch,
  type PancakeHistoricalBatchCursor,
  type PancakeHistoricalPageSource,
} from './pancake-resumable-history';
import {
  fetchPancakeCustomerDirectory,
  mapPancakeMessagesResponseContext,
} from './pancake-native-customer-context';
import { resolvePancakeAvatar } from './pancake-avatar-media.service';

function makeMessage(pageId: string, convId: string, idx: number, baseMs: number) {
  // idx 0 = newest, higher idx = older (newest-to-oldest order per pinned Pancake v1 spec)
  const ts = new Date(baseMs - idx * 60_000).toISOString().replace(/\.000Z$/, '');
  return {
    id: `${convId}-m-${idx}`,
    page_id: pageId,
    conversation_id: convId,
    message: `Message ${idx} in ${convId}`,
    inserted_at: ts,
    from: { id: idx % 2 === 0 ? `cust-${convId}` : pageId, name: idx % 2 === 0 ? 'Khach' : 'Page' },
    is_removed: false,
  };
}

function makeNativeEmulator(pageId: string, convCounts: readonly number[], opts?: {
  readonly injectMidBackfillNewOnConv?: { readonly convId: string; readonly count: number; readonly afterCalls: number };
  readonly fail429Count?: number;
}) {
  const baseMs = Date.parse('2026-12-17T12:00:00Z');
  const convIds = convCounts.map((_, i) => `conv-${String(i + 1).padStart(3, '0')}`);
  const threads = new Map<string, Record<string, unknown>[]>();
  convCounts.forEach((cnt, i) => {
    const cid = convIds[i]!;
    threads.set(cid, Array.from({ length: cnt }, (_, m) => makeMessage(pageId, cid, m, baseMs)));
  });
  let msgCalls = 0;
  let remaining429 = opts?.fail429Count ?? 0;
  const seenDirCursors: Array<string | null> = [];
  const seenMsgCounts: Array<{ convId: string; currentCount: number }> = [];

  const source: PancakeHistoricalPageSource = {
    paginationMode: 'pancake_native_v1',
    fetchConversationDirectory: async (_offset, limit, lastConversationId) => {
      seenDirCursors.push(lastConversationId ?? null);
      const start = lastConversationId ? convIds.indexOf(lastConversationId) + 1 : 0;
      return convIds.slice(start, start + Math.min(limit, PANCAKE_V2_CONVERSATIONS_FIXED_PAGE_SIZE)).map((id) => ({
        id,
        page_id: pageId,
        message_count: threads.get(id)!.length,
        customers: [{ id: `cust-${id}`, name: `Customer ${id}` }],
      }));
    },
    fetchConversationMessages: async (convId, currentCount) => {
      msgCalls += 1;
      if (remaining429 > 0) {
        remaining429 -= 1;
        const err = new Error('HTTP 429') as Error & { status?: number };
        err.status = 429;
        throw err;
      }
      if (opts?.injectMidBackfillNewOnConv && opts.injectMidBackfillNewOnConv.convId === convId && msgCalls === opts.injectMidBackfillNewOnConv.afterCalls) {
        const list = threads.get(convId)!;
        for (let k = 0; k < opts.injectMidBackfillNewOnConv.count; k += 1) {
          list.unshift({
            id: `${convId}-live-new-${k}`,
            page_id: pageId,
            conversation_id: convId,
            message: `Live new ${k}`,
            inserted_at: '2026-12-17T12:05:00',
            from: { id: `cust-${convId}`, name: 'Khach' },
          });
        }
      }
      seenMsgCounts.push({ convId, currentCount });
      const list = threads.get(convId) ?? [];
      const slice = list.slice(currentCount, currentCount + PANCAKE_V1_MESSAGES_FIXED_PAGE_SIZE);
      return {
        messages: slice,
        hasMore: currentCount + slice.length < list.length,
        pageId,
        conversationId: convId,
        messageCount: list.length,
      };
    },
  };
  return { source, seenDirCursors, seenMsgCounts };
}

describe('§3 Pancake Native History Correctness (0/1/29/30/31/60/61/250/1000+ msgs, 61+ convs, drift, boundary, 429)', () => {
  it('handles exact boundary message counts (0, 1, 29, 30, 31, 60, 61, 250, 1005) and 65 conversations across multi-batch checkpoints without dropping lastConversationId', async () => {
    const boundaryCounts = [0, 1, 29, 30, 31, 60, 61, 250, 1005];
    const emu = makeNativeEmulator('pg-native-1', boundaryCounts);
    let cursor: PancakeHistoricalBatchCursor | null = null;
    const byConv = new Map<string, Set<string>>();
    let safety = 0;
    while (safety < 40) {
      safety += 1;
      const out = await runPancakeResumableHistoryBatch({
        pageId: 'pg-native-1',
        source: emu.source,
        cursor,
        maxMessagesPerBatch: 90,
      });
      for (const c of out.conversations) {
        const set = byConv.get(c.conversationId) ?? new Set<string>();
        for (const m of c.messages) set.add(m.messageId);
        byConv.set(c.conversationId, set);
      }
      cursor = out.nextCursor;
      if (!cursor) break;
    }
    expect(cursor).toBeNull();
    boundaryCounts.forEach((expected, i) => {
      const cid = `conv-${String(i + 1).padStart(3, '0')}`;
      expect(byConv.get(cid)?.size ?? 0).toBe(expected);
    });

    // 65 conversations (> 60 fixed v2 page size) with mid-page pause preserves lastConversationId!
    const emu65 = makeNativeEmulator('pg-native-65', Array.from({ length: 65 }, () => 2));
    let cur65: PancakeHistoricalBatchCursor | null = null;
    const seen65 = new Set<string>();
    let total65 = 0;
    for (let i = 0; i < 10; i += 1) {
      const out = await runPancakeResumableHistoryBatch({
        pageId: 'pg-native-65',
        source: emu65.source,
        cursor: cur65,
        maxMessagesPerBatch: 50,
      });
      for (const c of out.conversations) {
        seen65.add(c.conversationId);
        total65 += c.messages.length;
      }
      cur65 = out.nextCursor;
      if (!cur65) break;
    }
    expect(cur65).toBeNull();
    expect(seen65.size).toBe(65);
    expect(total65).toBe(130);
    // Mid-page pause preserves lastConversationId across every continuation batch (never resets to null!)
    expect(emu65.seenDirCursors).toEqual([null, 'conv-025', 'conv-050']);
  });

  it('handles mid-backfill shifting-index drift + overlap dedup, 429 retries, rate limit cap, invalid-ID quarantine, boundary overfetch filtering, and cumulative budget caps', async () => {
    const emu = makeNativeEmulator('pg-drift', [70], {
      injectMidBackfillNewOnConv: { convId: 'conv-001', count: 5, afterCalls: 2 },
      fail429Count: 2,
    });
    const sleeps: number[] = [];
    let clock = 1_700_000_000_000;
    const limiter = new PancakePageRateLimiter(3, () => clock, async (ms) => { sleeps.push(ms); clock += ms; });
    let cursor: PancakeHistoricalBatchCursor | null = null;
    const collected = new Set<string>();
    for (let i = 0; i < 6; i += 1) {
      const out = await runPancakeResumableHistoryBatch({
        pageId: 'pg-drift',
        source: emu.source,
        cursor,
        maxMessagesPerBatch: 30,
        rateLimiter: limiter,
        maxRetries429: 3,
        retryBaseDelayMs: 5,
        sleep: async (ms) => { sleeps.push(ms); clock += ms; },
      });
      out.conversations.forEach((c) => c.messages.forEach((m) => collected.add(m.messageId)));
      cursor = out.nextCursor;
      if (!cursor) break;
    }
    expect(collected.size).toBeGreaterThanOrEqual(70);
    expect(sleeps.length).toBeGreaterThanOrEqual(2);

    // Boundary overfetch filtering + invalid ID quarantine + cumulative budget cap
    const windowSource: PancakeHistoricalPageSource = {
      paginationMode: 'pancake_native_v1',
      fetchConversationDirectory: async () => [
        { id: '', page_id: 'pg-win' }, // invalid conv id -> quarantined
        { id: 'c-foreign', page_id: 'pg-other' }, // wrong page -> quarantined
        { id: 'c-ok', page_id: 'pg-win', message_count: 5 },
      ],
      fetchConversationMessages: async () => ({
        pageId: 'pg-win',
        conversationId: 'c-ok',
        hasMore: true,
        messages: [
          { id: '', page_id: 'pg-win', conversation_id: 'c-ok', message: 'bad', inserted_at: '2026-12-15T10:00:00' }, // quarantined
          { id: 'm-future', page_id: 'pg-win', conversation_id: 'c-ok', message: 'after window', inserted_at: '2026-12-18T10:00:00' }, // discarded
          { id: 'm-in-1', page_id: 'pg-win', conversation_id: 'c-ok', message: 'in window', inserted_at: '2026-12-15T10:00:00' }, // accepted
          { id: 'm-old', page_id: 'pg-win', conversation_id: 'c-ok', message: 'before window', inserted_at: '2026-12-01T10:00:00' }, // cutoff!
        ],
      }),
    };
    const winRes = await runPancakeResumableHistoryBatch({
      pageId: 'pg-win',
      source: windowSource,
      cursor: null,
      maxMessagesPerBatch: 30,
      grantWindowStart: '2026-12-04T00:00:00Z',
      grantWindowEnd: '2026-12-17T23:59:59Z',
    });
    expect(winRes.acceptedMessages).toBe(1);
    expect(winRes.quarantinedRecords).toBe(3);
    expect(winRes.outOfWindowDiscardedCount).toBe(2);
    expect(winRes.stoppedByChronologyCutoff).toBe(true);
    expect(winRes.conversations[0]?.messages.map((m) => m.messageId)).toEqual(['m-in-1']);

    // Cumulative maxMessages across resumes stops cleanly with reachedCumulativeBudgetLimit
    const capEmu = makeNativeEmulator('pg-cap', [40]);
    const b1 = await runPancakeResumableHistoryBatch({ pageId: 'pg-cap', source: capEmu.source, cursor: null, maxMessagesPerBatch: 15, maxMessages: 25 });
    expect(b1.cumulativeMessages).toBe(15);
    expect(b1.nextCursor).not.toBeNull();
    const b2 = await runPancakeResumableHistoryBatch({ pageId: 'pg-cap', source: capEmu.source, cursor: b1.nextCursor, maxMessagesPerBatch: 15, maxMessages: 25 });
    expect(b2.cumulativeMessages).toBe(25);
    expect(b2.reachedCumulativeBudgetLimit).toBe(true);
    expect(b2.historyCompleteness).toBe('PARTIAL_BATCH_RESUMABLE');
  });
});

describe('§4 Pancake Customer Directory, Full MessagesResponse Context & Separate Avatars', () => {
  it('paginates page_customers with mandatory since/until/page_number/page_size<=100 and preserves distinct provider IDs without auto-merge', async () => {
    const res = await fetchPancakeCustomerDirectory({
      workspaceId: 'ws-p04',
      accountId: 'acc-1',
      pageId: 'pg-1',
      sinceSec: 1764806400,
      untilSec: 1766015999,
      pageSize: 2,
      fetchPage: async ({ pageNumber }) => {
        if (pageNumber === 1) {
          return {
            total: 3,
            customers: [
              { id: 'pc-1', fb_id: 'psid-1', customer_id: 'glob-1', thread_id: 'th-1', name: 'A', allow_use_data_for_training_ai: true, matched_wa_fb_customers: [{ wa_id: 'wa-1' }] },
              { id: 'pc-2', fb_id: 'psid-2', name: 'B', phone_numbers: ['0901234567'] },
            ],
          };
        }
        return { total: 3, customers: [{ id: 'pc-3', fb_id: 'psid-3', name: 'C' }] };
      },
    });
    expect(res.pagesFetched).toBe(2);
    expect(res.reportedTotal).toBe(3);
    expect(res.exhausted).toBe(true);
    expect(res.records).toHaveLength(3);
    expect(res.records[0]?.identity).toMatchObject({
      pageCustomerId: 'pc-1',
      psid: 'psid-1',
      globalCustomerId: 'glob-1',
      globalCustomerScopeVerification: 'UNVERIFIED_DOCUMENTED_GLOBAL_ID',
      threadId: 'th-1',
      mergeAuthority: 'EVIDENCE_ONLY_NO_AUTO_MERGE',
    });
    expect(res.records[0]?.allowUseDataForTrainingAi).toBe(true);
    expect(res.records[0]?.aiTrainingAuthorized).toBe(false);
  });

  it('maps full MessagesResponse context with 7-state field coverage matrix and PII masking', () => {
    const ctx = mapPancakeMessagesResponseContext({
      workspaceId: 'ws-p04',
      accountId: 'acc-1',
      pageId: 'pg-1',
      conversationId: 'conv-1',
      allowContactPii: false,
      messagesResponse: {
        conv_from: { id: 'psid-1', name: 'Khach' },
        customers: [{ id: 'pc-1', fb_id: 'psid-1', customer_id: 'glob-1' }],
        conv_customers: [{ id: 'pc-1' }],
        profile_updated_at: '2026-12-16T08:00:00',
        can_inbox: true,
        read_watermarks: [{ user_id: 'u1' }],
        notes: [{ message: 'VIP' }],
        recent_orders: [{ id: 'ord-1' }],
        ad_clicks: [{ ad_id: 'ad-99' }],
        post: null,
        activities: [{ type: 'tag' }],
        recent_emails: ['hidden@example.com'],
        recent_phone_numbers: ['0909999999'],
        conv_phone_numbers: ['0909999999'],
        conv_recent_phone_numbers: ['0909999999'],
        matched_wa_fb_customers: [{ id: 'wa-1' }],
        allow_use_data_for_training_ai: true,
      },
      conversation: {
        page_customer: { id: 'pc-1' },
        tag_histories: [{ action: 'add', tag: 'IELTS' }],
        assignee_histories: [{ user_id: 'staff-1' }],
        current_assign_users: [{ id: 'staff-1', name: 'Lan' }],
        message_count: 42,
        referral: { ad_id: 'ad-99', source: 'ADS' },
      },
    });
    expect(ctx.aiTrainingAuthorized).toBe(false);
    expect(ctx.allowUseDataForTrainingAi).toBe(true);
    expect(ctx.recentPhoneNumbers).toEqual([]);
    expect(ctx.maskedPiiFields).toContain('recent_phone_numbers');
    expect(ctx.fieldMatrix.conv_from).toBe('present');
    expect(ctx.fieldMatrix.post).toBe('null');
    expect(ctx.fieldMatrix.recent_phone_numbers).toBe('unauthorized');
    expect(ctx.fieldMatrix['page_customers.get_by_id']).toBe('unsupported');
    expect(ctx.conversationContext.messageCount).toBe(42);
    expect(ctx.conversationContext.currentAssignUsers).toHaveLength(1);
  });

  it('resolves Page avatar and Customer avatar separately, enforces CDN allowlist, redacts tokens, and never marks reference_only as downloaded', async () => {
    const secret = 'pk-user-secret-token-xyz-9999';
    const fetcher = vi.fn<typeof fetch>(async (url) => {
      const s = String(url);
      if (s.includes('/avatar/')) {
        return new Response(null, { status: 301, headers: { location: `https://cdn.pages.fm/avatars/a1.png?access_token=${secret}` } });
      }
      return new Response(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]), {
        status: 200,
        headers: { 'content-type': 'image/png' },
      });
    });

    const pageRef = await resolvePancakeAvatar({
      workspaceId: 'ws-1', pageId: 'pg-1', subjectId: 'pg-1', subjectKind: 'page_avatar',
      accessToken: secret, binaryDownloadAuthorized: false, fetcher,
    });
    expect(pageRef.subjectKind).toBe('page_avatar');
    expect(pageRef.assetState).toBe('reference_only');
    expect(pageRef.binaryDownloaded).toBe(false);
    expect(pageRef.resolvedCdnUrl).not.toContain(secret);
    expect(fetcher).toHaveBeenCalledTimes(1);

    const custDl = await resolvePancakeAvatar({
      workspaceId: 'ws-1', pageId: 'pg-1', subjectId: 'psid-77', subjectKind: 'customer_avatar',
      accessToken: secret, binaryDownloadAuthorized: true, fetcher,
    });
    expect(custDl.subjectKind).toBe('customer_avatar');
    expect(custDl.assetState).toBe('binary_downloaded');
    expect(custDl.binaryDownloaded).toBe(true);
    expect(custDl.byteSize).toBe(8);

    // Non-allowlisted redirect MUST fail closed 403
    const evilFetcher = vi.fn<typeof fetch>(async () => new Response(null, { status: 302, headers: { location: 'https://evil.invalid/steal.png' } }));
    await expect(resolvePancakeAvatar({
      workspaceId: 'ws-1', pageId: 'pg-1', subjectId: 'psid-77', subjectKind: 'customer_avatar',
      binaryDownloadAuthorized: false, fetcher: evilFetcher,
    })).rejects.toMatchObject({ code: 'AVATAR_CDN_REDIRECT_BLOCKED', status: 403 });
  });
});
