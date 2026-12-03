import { describe, expect, it } from 'vitest';
import { reconcilePancakeMessages } from './pancake-message-reconciliation';
import { pancakeHistoryFacts, pancakeQualificationFacts, type PancakeMessageSighting } from '../../ports/pancake-message-sighting';

const target = { pageId: 'fixture-page', conversationId: 'fixture-conversation' };
const webhook: PancakeMessageSighting = {
  messageId: 'fixture-message', occurredAt: '2026-12-02T00:00:00Z', lifecycle: 'upsert-observed',
  receiptId: 'webhook-receipt', captureId: 'webhook-capture', observedAt: '2026-12-02T00:02:00Z', delivery: 'webhook',
};
const history: PancakeMessageSighting = {
  ...webhook, occurredAt: '2026-12-02T00:00:00.000000Z',
  receiptId: 'history-receipt', captureId: 'history-capture', observedAt: '2026-12-02T00:01:00Z', delivery: 'history',
};

describe('Pancake technical message reconciliation', () => {
  it('reduces documented history fields to narrow J01 metadata', () => {
    const observed = pancakeHistoryFacts({ messages: [{ id: 'fixture-comment', page_id: target.pageId,
      conversation_id: target.conversationId, type: 'COMMENT', parent_id: 'fixture-parent-comment',
      has_phone: true, phone_info: [{ phone_number: 'private-fixture-number' }],
      attachments: [{ url: 'fixture-private-url' }], from: { name: 'private-fixture-name' },
    }] }, target, history.observedAt);
    expect(observed.messages['fixture-comment']).toEqual({ observedAt: history.observedAt, lifecycle: 'upsert-observed',
      channel: 'COMMENT', parentCommentId: 'fixture-parent-comment', phoneDetection: 'DETECTED', attachmentPresence: 'PRESENT' });
    expect(pancakeQualificationFacts({ ...history, ...observed.messages['fixture-comment'] })).toMatchObject({
      senderRole: 'UNKNOWN', direction: 'UNKNOWN', echo: 'UNKNOWN', replyToMessageId: 'UNKNOWN',
      contactPresence: 'UNKNOWN', phoneDetection: 'DETECTED', attachmentMetadata: 'PRESENT',
      provenance: { historyMetadata: 'HISTORY_MESSAGE_FIELDS' },
    });
  });
  it('does not treat text presence or missing history metadata as a contact fact', () => {
    const original = { receiptStore: 'integration_receipt', originalEnrollmentId: 'fixture-enrollment',
      payloadDigest: 'fixture-digest' } as const;
    expect(pancakeQualificationFacts({ ...original, ...webhook, hasText: 'yes' })).toMatchObject({
      textPresence: 'PRESENT', contactPresence: 'UNKNOWN',
      provenance: { receiptId: webhook.receiptId, textPresence: 'WEBHOOK_HAS_TEXT' },
    });
    expect(pancakeQualificationFacts({ ...original, ...webhook, hasText: 'no' })).toMatchObject({
      textPresence: 'ABSENT', contactPresence: 'UNKNOWN',
    });
    expect(pancakeQualificationFacts({ ...original, ...history })).toMatchObject({
      textPresence: 'UNKNOWN', contactPresence: 'UNKNOWN',
      provenance: { receiptId: history.receiptId, textPresence: 'UNKNOWN' },
    });
    const fixture = { ...webhook, hasText: 'yes', contactFixture: 'SYNTHETIC_EMAIL_PROVIDED' } as const;
    expect(pancakeQualificationFacts(fixture)).toMatchObject({ contactPresence: 'PRESENT',
      provenance: { contactPresence: 'SIGNED_J01_EMAIL_FIXTURE' } });
    expect(pancakeQualificationFacts({ ...fixture, lifecycle: 'deletion-labelled' }).contactPresence).toBe('UNKNOWN');
  });

  it('collapses out-of-order and repeated sightings while preserving original delivery provenance', () => {
    const repeated = { ...webhook, receiptId: 'another-receipt' };
    const result = reconcilePancakeMessages(target, [history, webhook, repeated]);
    expect(result).toEqual({ completeness: 'UNKNOWN', verification: 'UNVERIFIED', items: [{
      identity: { ...target, messageId: webhook.messageId }, status: 'matched', presence: 'matched', occurredAt: history.occurredAt,
      lifecycle: webhook.lifecycle, conflictingFacts: [], unknownFacts: [], deliveries: [history, webhook, repeated],
    }] });
  });

  it('keeps a history-only message and does not infer known facts from missing fields', () => {
    const earlier = { ...history, messageId: 'fixture-missed', occurredAt: '2026-12-01T22:00:00Z' };
    const result = reconcilePancakeMessages(target, [history, { ...webhook, occurredAt: null }, earlier]);
    expect(result.items.map(item => item.status)).toEqual(['history_only', 'matched']);
    expect(result.items[1].occurredAt).toBe(history.occurredAt);
    expect(reconcilePancakeMessages(target, [{ ...webhook, occurredAt: null }]).items[0]).toMatchObject({
      presence: 'webhook_only', occurredAt: null, unknownFacts: ['occurredAt'], conflictingFacts: [],
    });
  });

  it('keeps mixed acquisition deliveries and distinguishes disagreement from missing facts', () => {
    const recurring = { ...history, acquisition: 'MANAGED_RECURRING_HISTORY' as const, phoneDetection: 'DETECTED' as const };
    const onDemand = { ...history, acquisition: 'ON_DEMAND_HISTORY' as const, receiptId: 'receipt-on-demand',
      channel: 'INBOX' as const, phoneDetection: 'NOT_DETECTED' as const };
    const signed = { ...webhook, acquisition: 'SIGNED_WEBHOOK' as const, channel: 'INBOX' as const };
    expect(reconcilePancakeMessages(target, [signed, onDemand, recurring]).items[0]).toMatchObject({
      status: 'matched', metadataAgreement: { channel: { status: 'OBSERVED', value: 'INBOX' },
        phoneDetection: { status: 'DISAGREEMENT' }, attachmentPresence: { status: 'UNKNOWN' } },
      deliveries: [signed, onDemand, recurring],
    });
  });

  it('distinguishes an empty original text from an omitted original while dropping deleted content facts', () => {
    const message = { id: 'fixture-original', page_id: target.pageId, conversation_id: target.conversationId };
    const facts = pancakeHistoryFacts({ messages: [
      { ...message, original_message: '   ' },
      { ...message, id: 'fixture-omitted', message: 'rendered text' },
      { ...message, id: 'fixture-deleted', is_removed: true, original_message: 'private fixture text' },
    ] }, target, history.observedAt);
    expect(facts.messages['fixture-original'].originalTextAvailability).toBe('EMPTY');
    expect(facts.messages['fixture-omitted'].originalTextAvailability).toBeUndefined();
    expect(facts.messages['fixture-deleted'].originalTextAvailability).toBeUndefined();
    expect(JSON.stringify(facts)).not.toMatch(/private fixture text|rendered text/u);
  });

  it('reports conflicting provider facts even without a history sighting', () => {
    const result = reconcilePancakeMessages(target, [webhook, { ...webhook, lifecycle: 'deletion-labelled',
      receiptId: 'revision-conflict', occurredAt: '2026-12-02T00:00:00.000001Z' }]);
    expect(result.items[0]).toMatchObject({ status: 'conflict', presence: 'webhook_only',
      lifecycle: null, occurredAt: null, conflictingFacts: ['occurredAt', 'lifecycle'], unknownFacts: [] });
  });
});
