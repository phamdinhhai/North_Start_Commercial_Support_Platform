import { describe, expect, it } from 'vitest';
import { reconcilePancakeMessages } from './pancake-message-reconciliation';
import type { PancakeMessageSighting } from '../../ports/pancake-message-sighting';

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

  it('reports conflicting provider facts even without a history sighting', () => {
    const result = reconcilePancakeMessages(target, [webhook, { ...webhook, lifecycle: 'deletion-labelled',
      receiptId: 'revision-conflict', occurredAt: '2026-12-02T00:00:00.000001Z' }]);
    expect(result.items[0]).toMatchObject({ status: 'conflict', presence: 'webhook_only',
      lifecycle: null, occurredAt: null, conflictingFacts: ['occurredAt', 'lifecycle'], unknownFacts: [] });
  });
});
