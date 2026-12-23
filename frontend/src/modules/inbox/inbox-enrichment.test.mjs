import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  validateProtectedConversationContext,
} from './protected-conversation-context.ts';
import {
  formatAttachmentBadge,
  formatDaySeparatorLabel,
  formatMessageTimestamp,
  formatQueueTimestamp,
  getCustomerInitials,
  hasResolvedDisplayName,
  inferIntakeSourceChannel,
  nativePlatformLabel,
  normalizeAssetState,
  normalizeAttachmentKind,
  resolveConversationDisplayTitle,
  resolveMessageSpeakerLabel,
  threadTypeLabel,
} from './inbox-display-helpers.ts';

const here = dirname(fileURLToPath(import.meta.url));
const read = (file) => readFileSync(resolve(here, file), 'utf8');

test('validateProtectedConversationContext supports enriched fields and truthful provenance while failing closed on relabeling', () => {
  const connId = '00000000-0000-4000-8000-000000000010';
  const enrichedPayload = {
    item: {
      canonicalId: `["ws","${connId}","pancake","page-tt","conv-tt-1"]`,
      conversationId: 'conv-tt-1',
      connectionId: connId,
      pageId: 'page-tt',
      pageName: 'IELTS Studio Official',
      pagePlatform: 'tiktok_business_messaging',
      pageAvatarUrl: 'https://cdn.example.com/page.png',
      threadType: 'INBOX',
      provider: 'pancake',
      displayName: 'Nguyễn Minh Anh',
      customerAvatarUrl: 'https://cdn.example.com/avatar.png',
      lastActivityAt: '2026-12-19T02:30:00.000Z',
      lastActivityTimeSource: 'source_message_time',
      seen: false,
      messageCount: 12,
      hasPhone: true,
      tagsDetailed: [{ id: 't1', text: 'Quan tâm IELTS', color: '#2457D6' }],
      currentAssignUsers: [{ id: 'u1', name: 'Trần Lan', email: 'lan@example.com' }],
      crmCustomerId: 'cust-001',
      customerProfile: {
        psid: 'psid-998877',
        phoneNumbers: ['0901234567'],
        orderCount: 2,
        purchasedAmount: 12500000,
      },
      messages: [
        {
          messageId: 'm1',
          receiptId: 'r1',
          observedAt: '2026-12-19T02:30:00.000Z',
          occurredAt: '2026-12-19T02:29:00.000Z',
          timeSource: 'source_message_time',
          speaker: 'customer',
          senderName: 'Nguyễn Minh Anh',
          utterance: 'Mình muốn hỏi khóa IELTS buổi tối',
          completeness: 'PARTIAL',
          verification: 'SOURCE_AUTHENTICATED',
        },
      ],
      completeness: 'PARTIAL',
      verification: 'SOURCE_AUTHENTICATED',
    },
    completeness: 'PARTIAL',
    verification: 'SOURCE_AUTHENTICATED',
  };

  const parsed = validateProtectedConversationContext(enrichedPayload, {
    conversationId: 'conv-tt-1',
    connectionId: connId,
  });
  assert.equal(parsed.item.pageName, 'IELTS Studio Official');
  assert.equal(parsed.item.pagePlatform, 'tiktok_business_messaging');
  assert.equal(parsed.item.crmCustomerId, 'cust-001');
  assert.equal(parsed.completeness, 'PARTIAL');
  assert.equal(parsed.verification, 'SOURCE_AUTHENTICATED');

  // Fail-closed: invalid provenance string rejected
  assert.throws(
    () => validateProtectedConversationContext({ ...enrichedPayload, verification: 'TRUSTED' }),
    /UNTRUSTED_CONTEXT_PROVENANCE/,
  );
  assert.throws(
    () => validateProtectedConversationContext({ ...enrichedPayload, completeness: 'ALL' }),
    /UNTRUSTED_CONTEXT_PROVENANCE/,
  );

  // Fail-closed: never allow envelope to silently relabel item provenance
  assert.throws(
    () =>
      validateProtectedConversationContext({
        ...enrichedPayload,
        verification: 'VERIFIED',
        item: { ...enrichedPayload.item, verification: 'UNVERIFIED' },
      }),
    /UNTRUSTED_CONTEXT_PROVENANCE/,
  );
});

test('inbox-display-helpers formats Asia/Ho_Chi_Minh timestamps, day separators, native platforms, and intake channels', () => {
  const now = new Date('2026-12-19T08:00:00.000Z'); // 15:00 GMT+7 on 19/12/2026
  // 02:30 UTC == 09:30 GMT+7 (same day)
  assert.equal(formatQueueTimestamp('2026-12-19T02:30:00.000Z', now), '09:30');
  // Yesterday in GMT+7
  assert.equal(formatDaySeparatorLabel('2026-12-19T02:30:00.000Z', now), 'Hôm nay');
  assert.equal(formatDaySeparatorLabel('2026-12-18T10:00:00.000Z', now), 'Hôm qua');
  assert.equal(formatDaySeparatorLabel('2026-12-15T10:00:00.000Z', now), '15/12/2026');

  // Message timestamp prefers occurredAt over observedAt and preserves (giờ nguồn)
  assert.equal(
    formatMessageTimestamp(
      {
        messageId: 'm1',
        receiptId: 'r1',
        observedAt: '2026-12-19T07:00:00.000Z',
        occurredAt: '2026-12-19T02:30:00.000Z',
        timeSource: 'source_message_time',
        utterance: 'Hi',
        speaker: 'customer',
        completeness: 'UNKNOWN',
        verification: 'UNVERIFIED',
      },
      now,
    ),
    '09:30 (giờ nguồn)',
  );

  assert.equal(nativePlatformLabel('tiktok_business_messaging', 'pancake'), 'TikTok');
  assert.equal(nativePlatformLabel('facebook', 'pancake'), 'Facebook');
  assert.equal(nativePlatformLabel('instagram', 'pancake'), 'Instagram');
  assert.equal(nativePlatformLabel('zalo_oa', 'pancake'), 'Zalo OA');
  assert.equal(nativePlatformLabel('personal_zalo', 'pancake'), 'Zalo');
  assert.equal(nativePlatformLabel('whatsapp_official', 'pancake'), 'WhatsApp');

  assert.equal(threadTypeLabel('INBOX'), 'Tin nhắn');
  assert.equal(threadTypeLabel('COMMENT'), 'Bình luận');
  assert.equal(threadTypeLabel('LIVESTREAM'), 'Livestream');

  // Intake channel inference never hardcodes facebook_messenger for TikTok/Instagram/Zalo
  assert.equal(inferIntakeSourceChannel('tiktok_business_messaging', 'pancake'), 'tiktok');
  assert.equal(inferIntakeSourceChannel('instagram', 'pancake'), 'instagram');
  assert.equal(inferIntakeSourceChannel('zalo_oa', 'pancake'), 'zalo');
  assert.equal(inferIntakeSourceChannel('personal_zalo', 'pancake'), 'zalo');
  assert.equal(inferIntakeSourceChannel('facebook', 'pancake'), 'facebook_messenger');

  // Customer initials & speaker resolution never emit raw UNKNOWN
  assert.equal(getCustomerInitials('Nguyễn Minh Anh'), 'NA');
  assert.equal(getCustomerInitials('Khách hàng chưa rõ tên'), 'KH');
  assert.equal(
    resolveMessageSpeakerLabel(
      {
        messageId: 'm2',
        receiptId: 'r2',
        observedAt: '2026-12-19T02:30:00.000Z',
        utterance: 'Dạ chào chị',
        speaker: 'agent',
        adminName: 'Trần Lan',
        completeness: 'UNKNOWN',
        verification: 'UNVERIFIED',
      },
      true,
    ),
    'Trần Lan',
  );
  assert.equal(
    resolveMessageSpeakerLabel(
      {
        messageId: 'm3',
        receiptId: 'r3',
        observedAt: '2026-12-19T02:30:00.000Z',
        utterance: 'Alo',
        speaker: 'UNKNOWN',
        senderName: 'UNKNOWN',
        completeness: 'UNKNOWN',
        verification: 'UNVERIFIED',
      },
      false,
    ),
    'Khách hàng',
  );

  // Attachment type/kind and assetState normalization
  assert.equal(normalizeAttachmentKind({ type: 'photo' }), 'image');
  assert.equal(normalizeAttachmentKind({ type: 'template' }), 'template');
  assert.equal(normalizeAttachmentKind({ type: 'system_message' }), 'system_message');
  assert.equal(normalizeAssetState('EXPIRED'), 'expired');
  assert.equal(normalizeAssetState('AVAILABLE'), 'available');
  assert.equal(formatAttachmentBadge({ type: 'template', title: 'Lịch khai giảng' }), 'Thẻ: Lịch khai giảng');

  // Display title fallback avoids raw conversationId
  const unnamed = {
    canonicalId: 'c1',
    conversationId: 't_1000234567890123456',
    connectionId: 'conn',
    pageId: 'p1',
    provider: 'pancake',
    messages: [],
    completeness: 'UNKNOWN',
    verification: 'UNVERIFIED',
  };
  assert.equal(hasResolvedDisplayName(unnamed), false);
  assert.equal(resolveConversationDisplayTitle(unnamed), 'Khách hàng chưa rõ tên');
});

test('Inbox upgraded components enforce <500 lines, I-08 truncation guard, authenticated media streaming, and customer-first UI', () => {
  const files = [
    'protected-conversation-context.ts',
    'inbox-display-helpers.ts',
    'conversation-history-loader.ts',
    'InboxCustomerAvatar.tsx',
    'InboxConversationQueue.tsx',
    'InboxMediaAttachmentView.tsx',
    'InboxCustomer360Pane.tsx',
    'InboxMessageThreadView.tsx',
    'InboxLeadIntakeDrawer.tsx',
    'NativeConversationPanel.tsx',
    'InboxPage.tsx',
  ];
  for (const file of files) {
    const content = read(file);
    const lines = content.split(/\r?\n/).length;
    assert.ok(lines < 500, `${file} must be <500 lines, got ${lines}`);
    assert.doesNotMatch(content, /\b(localStorage|sessionStorage)\b/, `${file} must not use browser storage`);
  }

  const queue = read('InboxConversationQueue.tsx');
  assert.match(queue, /completeness vẫn UNKNOWN/, 'Queue must preserve I-08 truncation substring');
  assert.match(queue, /same-name-disambiguation-/, 'Queue must preserve same-name cross-page disambiguation badge');
  assert.match(queue, /CustomerAvatar/, 'Queue must render CustomerAvatar');
  assert.match(queue, /\{pageLabel\} · \{threadLabel\}/, 'Queue subline must show pageName/platform and threadTypeLabel');
  assert.doesNotMatch(queue, /observedAt\?\.slice\(11, 16\)/, 'Queue must not use raw UTC slice(11, 16)');

  const thread = read('InboxMessageThreadView.tsx');
  assert.match(thread, /inbox-load-older-messages-btn/, 'Thread must provide load-older-messages action when history is truncated');
  assert.match(thread, /inbox-day-separator/, 'Thread must render day separators');
  assert.match(thread, /inbox-ad-referral-banner/, 'Thread must render ad referral banner');
  assert.match(thread, /inbox-removed-message/, 'Thread must render tombstone for removed messages');
  assert.doesNotMatch(thread, /\{m\.completeness\}/, 'Chat bubbles must not stamp raw UNKNOWN completeness');

  const media = read('InboxMediaAttachmentView.tsx');
  assert.match(media, /credentials:\s*'same-origin'/);
  assert.match(media, /URL\.createObjectURL/);
  assert.match(media, /URL\.revokeObjectURL/);
  assert.match(media, /poster=/);
  assert.match(media, /media-template-card-/);
  assert.match(media, /media-system-card-/);

  const c360 = read('InboxCustomer360Pane.tsx');
  assert.match(c360, /\/customers\?customerId=/);
  assert.match(c360, /inbox-c360-attribution/);
  assert.match(c360, /inbox-right-tab-ai/);

  const drawer = read('InboxLeadIntakeDrawer.tsx');
  assert.match(drawer, /inferIntakeSourceChannel\(conversation\.pagePlatform, conversation\.provider\)/);
  assert.match(drawer, /value="tiktok"/);
  assert.match(drawer, /value="instagram"/);
});
