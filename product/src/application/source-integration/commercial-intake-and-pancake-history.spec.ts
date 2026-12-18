import { describe, expect, it } from 'vitest';
import { evaluateCommercialIntakePolicy } from './commercial-intake-policy';
import {
  runPancakeResumableHistoryBatch,
  type PancakeHistoricalBatchCursor,
  type PancakeHistoricalPageSource,
} from '../integration/pancake-resumable-history';

describe('§7 Explicit Commercial Intake Semantics Policy', () => {
  const base = {
    workspaceId: 'ws-intake-1',
    nativeSystem: 'pancake',
    pageId: 'page-1',
    conversationId: 'conv-1',
    messageId: 'msg-1',
    interactionCategory: 'unknown' as const,
    hasExplicitCommercialTrigger: false,
    existingOpenLeadId: null,
    existingClosedLeadIds: [] as readonly string[],
    existingCustomerId: null,
    hasAmbiguousDuplicateCandidates: false,
  };

  it('quarantines missing conversationId or native identity without creating any Lead', () => {
    const decision = evaluateCommercialIntakePolicy({ ...base, conversationId: null });
    expect(decision.action).toBe('quarantine_missing_identity');
    expect(decision.createsNewLead).toBe(false);
    expect(decision.targetLeadId).toBeNull();
  });

  it('retains customer service / support / order follow-up interactions WITHOUT creating a commercial Lead', () => {
    const anonSupport = evaluateCommercialIntakePolicy({ ...base, interactionCategory: 'customer_service' });
    expect(anonSupport.action).toBe('retain_conversation_only');
    expect(anonSupport.createsNewLead).toBe(false);

    const existingCustSupport = evaluateCommercialIntakePolicy({
      ...base,
      interactionCategory: 'order_follow_up',
      existingCustomerId: 'cust-10',
    });
    expect(existingCustSupport.action).toBe('attach_customer_timeline_only');
    expect(existingCustSupport.targetCustomerId).toBe('cust-10');
    expect(existingCustSupport.createsNewLead).toBe(false);
  });

  it('attaches existing customer interactions without commercial trigger to Customer timeline only (I-01)', () => {
    const decision = evaluateCommercialIntakePolicy({ ...base, existingCustomerId: 'cust-42' });
    expect(decision.action).toBe('attach_customer_timeline_only');
    expect(decision.createsNewLead).toBe(false);
    expect(decision.targetCustomerId).toBe('cust-42');
  });

  it('aligns messages in an active open opportunity to the existing Lead without duplicating', () => {
    const decision = evaluateCommercialIntakePolicy({
      ...base,
      interactionCategory: 'sales_inquiry',
      hasExplicitCommercialTrigger: true,
      existingOpenLeadId: 'lead-open-9',
      existingCustomerId: 'cust-9',
    });
    expect(decision.action).toBe('align_existing_lead');
    expect(decision.targetLeadId).toBe('lead-open-9');
    expect(decision.createsNewLead).toBe(false);
  });

  it('holds ambiguous duplicate candidates for human review instead of auto-merging or auto-seeding (I-06)', () => {
    const decision = evaluateCommercialIntakePolicy({ ...base, hasAmbiguousDuplicateCandidates: true });
    expect(decision.action).toBe('hold_for_manual_review');
    expect(decision.createsNewLead).toBe(false);
  });

  it('does NOT auto-create Leads on raw message arrival alone, but creates a new Lead on explicit trigger or post-close re-inquiry', () => {
    const rawMsg = evaluateCommercialIntakePolicy(base);
    expect(rawMsg.action).toBe('retain_conversation_only');
    expect(rawMsg.createsNewLead).toBe(false);

    const freshInquiry = evaluateCommercialIntakePolicy({
      ...base,
      interactionCategory: 'sales_inquiry',
      hasExplicitCommercialTrigger: true,
    });
    expect(freshInquiry.action).toBe('create_new_lead');
    expect(freshInquiry.createsNewLead).toBe(true);

    const postCloseRepeat = evaluateCommercialIntakePolicy({
      ...base,
      interactionCategory: 'sales_inquiry',
      hasExplicitCommercialTrigger: true,
      existingCustomerId: 'cust-88',
      existingClosedLeadIds: ['lead-won-2025'],
    });
    expect(postCloseRepeat.action).toBe('create_new_lead');
    expect(postCloseRepeat.createsNewLead).toBe(true);
    expect(postCloseRepeat.reason).toContain('Previous opportunity closed');
  });
});

describe('§6 Resumable Multi-Batch Pancake Historical Acquisition Beyond 100-Message Cap', () => {
  it('resumes cleanly across 3 bounded 100-message batches to acquire all 250 messages with rich metadata, media & explicit 5-state field coverage', async () => {
    // 2 conversations: conv-A has 220 messages, conv-B has 30 messages = 250 total messages
    const makeMessages = (convId: string, count: number): Record<string, unknown>[] =>
      Array.from({ length: count }, (_, idx) => {
        const n = idx + 1;
        const baseMsg: Record<string, unknown> = {
          id: `${convId}-m-${String(n).padStart(3, '0')}`,
          from: n % 2 === 1 ? { id: 'cust-100', name: 'Le Thu Ha' } : { id: 'page-99', name: 'Tu Van Vien' },
          is_from_page: n % 2 === 0,
          inserted_at: new Date(Date.UTC(2026, 11, 1, 8, 0, n)).toISOString(),
          message: `<div>Tin nhắn thứ ${n} từ ${convId}</div>`,
        };
        if (n === 2) {
          baseMsg.parent_id = `${convId}-m-001`;
          baseMsg.replied_message = { id: `${convId}-m-001`, message: 'Tin nhắn thứ 1' };
        }
        if (n === 3) {
          baseMsg.attachments = [
            { type: 'image', url: 'https://content.pancake.vn/img/course-brochure.jpg', mime_type: 'image/jpeg', name: 'brochure.jpg' },
            { type: 'video', url: 'https://content.pancake.vn/vid/demo.mp4', mime_type: 'video/mp4' },
            { type: 'audio', url: 'https://content.pancake.vn/aud/voice.ogg', mime_type: 'audio/ogg' },
            { type: 'file', url: 'https://content.pancake.vn/doc/syllabus.pdf', mime_type: 'application/pdf', name: 'syllabus.pdf' },
            { type: 'sticker', url: 'https://content.pancake.vn/stk/wave.webp' },
          ];
        }
        if (n === 4) {
          baseMsg.is_removed = true;
        }
        return baseMsg;
      });

    const convDirectory: Record<string, unknown>[] = [
      {
        id: 'conv-A',
        channel: 'messenger',
        customers: [{ id: 'cust-100', name: 'Le Thu Ha' }],
        tags: [{ text: 'VIP' }, { text: 'IELTS' }],
        assignee: { id: 'staff-7', name: 'Nguyen Lan' },
        ad_ids: ['ad_9001'],
        status: 'open',
      },
      {
        id: 'conv-B',
        channel: 'zalo',
        customers: [{ id: 'cust-200', name: 'Pham Quoc Bao' }],
        tags: [{ text: 'Support' }],
        assignee_ids: ['staff-8'],
        assignee_name: 'Tran Minh',
        status: 'resolved',
      },
    ];

    const messagesByConv: Record<string, Record<string, unknown>[]> = {
      'conv-A': makeMessages('conv-A', 220),
      'conv-B': makeMessages('conv-B', 30),
    };

    const source: PancakeHistoricalPageSource = {
      fetchConversationDirectory: async (offset, limit) => convDirectory.slice(offset, offset + limit),
      fetchConversationMessages: async (convId, offset, limit) => {
        const all = messagesByConv[convId] ?? [];
        const slice = all.slice(offset, offset + limit);
        return { messages: slice, hasMore: offset + slice.length < all.length };
      },
      fetchCustomerProfile: async (custId) => ({
        id: custId,
        name: custId === 'cust-100' ? 'Le Thu Ha' : 'Pham Quoc Bao',
        avatar_url: `https://content.pancake.vn/avatars/${custId}.jpg`,
      }),
    };

    let cursor: PancakeHistoricalBatchCursor | null = null;
    const allMessageIds = new Set<string>();
    const batches = [];
    let guard = 0;

    do {
      guard += 1;
      const out = await runPancakeResumableHistoryBatch({
        pageId: 'page-99',
        pageAvatarUrl: 'https://content.pancake.vn/avatars/page-99.png',
        source,
        cursor,
        maxMessagesPerBatch: 100,
        conversationBatchSize: 10,
      });
      batches.push(out);
      for (const conv of out.conversations) {
        for (const msg of conv.messages) {
          expect(allMessageIds.has(msg.messageId)).toBe(false); // zero duplicates across resumes!
          allMessageIds.add(msg.messageId);
        }
      }
      cursor = out.nextCursor;
    } while (cursor !== null && guard < 10);

    expect(batches.length).toBe(3); // 100 + 100 + 50 = 250!
    expect(allMessageIds.size).toBe(250);
    expect(batches[0]!.historyCompleteness).toBe('PARTIAL_BATCH_RESUMABLE');
    expect(batches[2]!.historyCompleteness).toBe('EXHAUSTED_RETURNED_PAGES_DENOMINATOR_UNKNOWN');

    // Verify rich fields preserved in batch 1
    const convA = batches[0]!.conversations[0]!;
    expect(convA.customerName).toBe('Le Thu Ha');
    expect(convA.customerAvatarUrl).toBe('https://content.pancake.vn/avatars/cust-100.jpg');
    expect(convA.pageAvatarUrl).toBe('https://content.pancake.vn/avatars/page-99.png');
    expect(convA.tags).toEqual(['VIP', 'IELTS']);
    expect(convA.assigneeStaffName).toBe('Nguyen Lan');
    expect(convA.referral?.adId).toBe('ad_9001');
    expect(convA.messages[1]!.replyToMessageId).toBe('conv-A-m-001');
    expect(convA.messages[1]!.quotedText).toBe('Tin nhắn thứ 1');
    expect(convA.messages[2]!.attachments.map((a) => a.kind)).toEqual(['image', 'video', 'audio', 'file', 'sticker']);
    expect(convA.messages[3]!.lifecycle).toBe('deleted');
    expect(batches[0]!.fieldCoverage).toMatchObject({
      customerProfile: 'present',
      customerAvatar: 'present',
      pageAvatar: 'present',
      senderIdentity: 'present',
      replyToAndQuotes: 'present',
      mediaAttachments: 'present',
      tags: 'present',
      staffAssignee: 'present',
      referralEvidence: 'present',
      sourceEventChronology: 'present',
    });

    // Verify unauthorized_scope reporting when media retrieval is not authorized
    const restricted = await runPancakeResumableHistoryBatch({
      pageId: 'page-99',
      source,
      cursor: null,
      maxMessagesPerBatch: 10,
      mediaRetrievalAuthorized: false,
    });
    expect(restricted.fieldCoverage.mediaAttachments).toBe('unauthorized_scope');
  });
});
