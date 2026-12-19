import { describe, expect, it } from 'vitest';
import {
  buildPancakeSourceObservation,
  type NormalizedPancakeMessage,
} from './pancake-token-normalize';
import {
  mergeConversationMetadataFromRow,
  upsertCanonicalConversationMessage,
  type GroupedConversationRow,
} from '../../infra/source-integration/pg-source-integration.helpers';
import type { SourceConversationMessage } from '../../ports/source-observation';

describe('Pancake receipt, revision, cross-route dedup & 64KB protected evidence integrity (§4)', () => {
  it('assigns distinct revision-qualified receiptIds for recalls/deletions and edits without colliding with original immutable receipt', () => {
    const baseMsg: NormalizedPancakeMessage = {
      pageId: 'pg-rev',
      conversationId: 'conv-rev-1',
      messageId: 'msg-rev-1',
      displayName: 'Khach Hang A',
      speaker: 'customer',
      utterance: 'Toi muon dat goi N3',
      occurredAt: '2026-12-19T08:00:00.000Z',
    };
    const originalObs = buildPancakeSourceObservation({
      connectorId: 'pancake-page-token-api',
      pageId: 'pg-rev',
      route: 'pancake-page-api',
      executionMode: 'live',
      observedAt: '2026-12-19T08:01:00.000Z',
      msg: baseMsg,
    });
    const editedObs = buildPancakeSourceObservation({
      connectorId: 'pancake-page-token-api',
      pageId: 'pg-rev',
      route: 'pancake-page-api',
      executionMode: 'live',
      observedAt: '2026-12-19T08:02:00.000Z',
      msg: { ...baseMsg, utterance: 'Toi muon dat goi N2', revision: 'edit-2026-12-19T08:02:00Z' },
    });
    const recalledObs = buildPancakeSourceObservation({
      connectorId: 'pancake-page-token-api',
      pageId: 'pg-rev',
      route: 'pancake-page-api',
      executionMode: 'live',
      observedAt: '2026-12-19T08:03:00.000Z',
      msg: { ...baseMsg, isRemoved: true, lifecycle: 'deletion-labelled', removedBy: 'customer' },
    });

    expect(originalObs.receiptId).not.toBe(editedObs.receiptId);
    expect(originalObs.receiptId).not.toBe(recalledObs.receiptId);
    expect(editedObs.receiptId).not.toBe(recalledObs.receiptId);
    expect(recalledObs.lifecycle).toBe('deletion-labelled');
    expect(recalledObs.rawPayload.utterance).toBe('');
    expect((recalledObs.rawPayload.original as Record<string, unknown>).excludeFromAiRetrieval).toBe(true);
  });

  it('compacts >52KB observations with SHA-256 protectedEvidenceRef and preserves required fields & all attachments without silent discard', () => {
    const hugeAttachments = Array.from({ length: 12 }, (_, idx) => ({
      id: `att-${idx}`,
      kind: 'image' as const,
      url: `https://content.pancake.vn/1/s/file-${idx}.jpg`,
      previewUrl: `https://content.pancake.vn/1/s/thumb-${idx}.jpg`,
      stickerId: null,
      assetState: 'reference_only' as const,
      mimeType: 'image/jpeg',
      fileName: `photo-${idx}.jpg`,
      sizeBytes: 12_345,
      width: 800,
      height: 600,
      durationSeconds: null,
      title: `Photo ${idx} ${'x'.repeat(300)}`,
    }));
    const oversizedMsg: NormalizedPancakeMessage = {
      pageId: 'pg-big-ev',
      conversationId: 'conv-big-ev',
      messageId: 'msg-big-ev',
      displayName: 'Khach Hang Big',
      speaker: 'customer',
      utterance: 'Gui 12 anh hoa don',
      occurredAt: '2026-12-19T09:00:00.000Z',
      attachments: hugeAttachments,
      protectedEvidencePayload: {
        id: 'msg-big-ev',
        conversation_id: 'conv-big-ev',
        inserted_at: '2026-12-19T09:00:00.000Z',
        from: { id: 'psid-999', name: 'Khach Hang Big' },
        bloatedRawHtml: '<div>' + 'A'.repeat(58_000) + '</div>',
      },
      conversationSummary: {
        conversationInsertedAt: '2026-12-19T08:00:00.000Z',
        conversationUpdatedAt: '2026-12-19T09:00:00.000Z',
        seen: false,
        messageCount: 15,
        hasPhone: true,
        snippet: 'Gui 12 anh hoa don',
        fromPsid: 'psid-999',
        pageCustomerId: 'pc-999',
        globalCustomerId: 'gc-999',
        assigneeIds: ['staff-1'],
        currentAssignUsers: [{ id: 'staff-1', name: 'Sale 01' }],
        lastSentBy: null,
        customerProfileSummary: { psid: 'psid-999', orderCount: 4, purchasedAmount: 3_500_000, allowUseDataForTrainingAi: false },
        allowUseDataForTrainingAi: false,
      },
    };

    const obs = buildPancakeSourceObservation({
      connectorId: 'pancake-page-token-api',
      pageId: 'pg-big-ev',
      route: 'pancake-page-api',
      executionMode: 'live',
      observedAt: '2026-12-19T09:01:00.000Z',
      msg: oversizedMsg,
    });

    const finalBytes = Buffer.byteLength(JSON.stringify(obs), 'utf8');
    expect(finalBytes).toBeLessThanOrEqual(52_000);
    const orig = obs.rawPayload.original as Record<string, unknown>;
    const ref = orig.protectedEvidenceRef as Record<string, unknown>;
    expect(ref).toBeTruthy();
    expect(ref.storageMode).toBe('checksummed_summary_reference');
    expect(typeof ref.originalSha256).toBe('string');
    expect((ref.originalSha256 as string)).toHaveLength(64);
    expect(ref.retentionPolicy).toBe('workspace_authorized_retention');
    expect(ref.privacyClass).toBe('pii_redacted_evidence');
    // Required identity, commercial, privacy, and ALL 12 attachments preserved!
    expect(orig.pageCustomerId).toBe('pc-999');
    expect(orig.fromPsid).toBe('psid-999');
    expect(orig.allowUseDataForTrainingAi).toBe(false);
    expect((orig.protectedEvidencePayload as Record<string, unknown>).from).toEqual({ id: 'psid-999', name: 'Khach Hang Big' });
    expect(Array.isArray(orig.attachments)).toBe(true);
    expect((orig.attachments as unknown[]).length).toBe(12);

    // Also exercise attachment-compaction branch directly (>52KB in attachments alone) -> must preserve kind & assetState!
    const massiveAtts = Array.from({ length: 30 }, (_, idx) => ({
      id: `mass-${idx}`,
      kind: 'image' as const,
      url: `https://content.pancake.vn/1/s/mass-${idx}.jpg`,
      previewUrl: `https://content.pancake.vn/1/s/thumb-${idx}.jpg`,
      stickerId: null,
      assetState: 'reference_only' as const,
      mimeType: 'image/jpeg',
      fileName: `photo-${idx}.jpg`,
      sizeBytes: 99_999,
      width: 1920,
      height: 1080,
      durationSeconds: null,
      title: `Long metadata payload ${idx} ${'Z'.repeat(2200)}`,
    }));
    const attObs = buildPancakeSourceObservation({
      connectorId: 'pancake-page-token-api',
      pageId: 'pg-big-ev',
      route: 'pancake-page-api',
      executionMode: 'live',
      observedAt: '2026-12-19T09:02:00.000Z',
      msg: { ...oversizedMsg, messageId: 'msg-att-compact', protectedEvidencePayload: undefined, attachments: massiveAtts },
    });
    expect(Buffer.byteLength(JSON.stringify(attObs), 'utf8')).toBeLessThanOrEqual(52_000);
    const attOrig = attObs.rawPayload.original as Record<string, unknown>;
    const compactedAtts = attOrig.attachments as Array<Record<string, unknown>>;
    expect(compactedAtts.length).toBe(30);
    expect(compactedAtts[0]).toMatchObject({ id: 'mass-0', kind: 'image', mimeType: 'image/jpeg', assetState: 'reference_only' });
    expect((attOrig.protectedEvidenceRef as Record<string, unknown>).attachmentsTotalCount).toBe(30);
  });

  it('deduplicates canonical messages across REST/MCP/Webhook and applies latest edit/recall & mutable context', () => {
    const messages: SourceConversationMessage[] = [];
    const restMsg: SourceConversationMessage = {
      messageId: 'm-cross-1', conversationId: 'c-1', pageId: 'pg-1',
      observedAt: '2026-12-19T10:00:00.000Z', occurredAt: '2026-12-19T10:00:00.000Z',
      ingestedAt: '2026-12-19T10:00:05.000Z', timeSource: 'source_message_time',
      utterance: 'Gia bao nhieu?', speaker: 'customer', receiptId: 'rec-rest-1',
      verification: 'UNVERIFIED', completeness: 'UNKNOWN',
    };
    const mcpDup: SourceConversationMessage = { ...restMsg, receiptId: 'rec-mcp-1', ingestedAt: '2026-12-19T10:00:10.000Z' };
    const webhookEdit: SourceConversationMessage = {
      ...restMsg, receiptId: 'rec-wh-edit-1', utterance: 'Gia khoa N3 bao nhieu?', ingestedAt: '2026-12-19T10:01:00.000Z',
    };
    const webhookRecall: SourceConversationMessage = {
      ...restMsg, receiptId: 'rec-wh-del-1', utterance: '', isRemoved: true, removedBy: 'customer', ingestedAt: '2026-12-19T10:02:00.000Z',
    };

    upsertCanonicalConversationMessage(messages, restMsg);
    upsertCanonicalConversationMessage(messages, mcpDup);
    expect(messages).toHaveLength(1);

    upsertCanonicalConversationMessage(messages, webhookEdit);
    expect(messages).toHaveLength(1);
    expect(messages[0]?.utterance).toBe('Gia khoa N3 bao nhieu?');

    upsertCanonicalConversationMessage(messages, webhookRecall);
    expect(messages).toHaveLength(1);
    expect(messages[0]?.isRemoved).toBe(true);
    expect(messages[0]?.utterance).toBe('');

    // Verify mutable conversation context (seen, assignees, tags, profile) reflects latest observed state
    const group: GroupedConversationRow = {
      _sortTime: '2026-12-19T10:00:00.000Z', _sortId: '00000000-0000-0000-0000-000000000001',
      canonicalId: 'c-1', conversationId: 'c-1', connectionId: 'conn-1', pageId: 'pg-1',
      pageName: null, pagePlatform: null, pageAvatarUrl: null, threadType: null, provider: 'pancake',
      displayName: null, channel: null, seen: null, messageCount: null, hasPhone: null,
      tags: [], tagsDetailed: [], currentAssignUsers: [], customerAvatarUrl: null,
      customerProfile: null, crmCustomerId: null, referral: null, lastActivityAt: null,
      lastActivityTimeSource: 'ingested_at', messages, _messageHistoryTruncated: false,
    };
    mergeConversationMetadataFromRow(group, {}, { seen: false, currentAssignUsers: [{ id: 's1', name: 'Sale A' }], tags: ['Moi'] });
    mergeConversationMetadataFromRow(group, {}, { seen: true, currentAssignUsers: [{ id: 's2', name: 'Sale B' }], tags: ['Da bao gia'] });
    expect(group.seen).toBe(true);
    expect(group.currentAssignUsers).toEqual([{ id: 's2', name: 'Sale B' }]);
    expect(group.tags).toEqual(['Moi', 'Da bao gia']);
  });
});
