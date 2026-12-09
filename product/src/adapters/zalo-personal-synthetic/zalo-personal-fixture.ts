import type { SourceObservation } from '../../ports/source-observation';

/**
 * Every value is fabricated. The incoming text event shape is modeled after
 * Zalo Personal incoming message metadata without importing zca-js or any
 * personal session/QR/cookie/outbound/friend/bulk capability (ADR-005/007/009).
 */
export const ZALO_PERSONAL_SYNTHETIC_FIXTURE = Object.freeze({
  schemaVersion: 1,
  synthetic: true,
  receiptId: 'synthetic-zalo-personal-receipt-1',
  displayName: 'Fabricated Zalo Personal contact',
  observedAt: '2026-12-06T00:00:00.000Z',
  payload: {
    eventType: 'incoming_message',
    accountId: 'synthetic-zalo-personal-account-1',
    threadId: 'synthetic-zalo-thread-1',
    threadType: 'direct',
    message: {
      msgId: 'synthetic-zalo-msg-1',
      cliMsgId: 'synthetic-zalo-cli-msg-1',
      senderId: 'synthetic-zalo-sender-1',
      recipientId: 'synthetic-zalo-personal-account-1',
      sentAtMs: 1796515200000,
      text: 'Fabricated Zalo Personal enquiry',
    },
  },
});

export class ZaloPersonalFixtureError extends Error {
  constructor(readonly code: 'INVALID_FIXTURE' | 'ACCOUNT_MISMATCH') {
    super(code);
  }
}

const invalid = (): never => {
  throw new ZaloPersonalFixtureError('INVALID_FIXTURE');
};

function record(value: unknown, allowedKeys: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return invalid();
  const result = value as Record<string, unknown>;
  if (Object.keys(result).some(key => !allowedKeys.includes(key))) return invalid();
  return result;
}

function text(value: unknown, max = 256): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max || /[\u0000-\u001f\u007f]/u.test(value)) {
    return invalid();
  }
  return value;
}

function milliseconds(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value > 8640000000000000) {
    return invalid();
  }
  return value;
}

function isoTimestamp(value: unknown): string {
  const result = text(value, 64);
  if (
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z$/u.test(result) ||
    !Number.isFinite(Date.parse(result)) ||
    new Date(result).toISOString().slice(0, 19) !== result.slice(0, 19)
  ) {
    return invalid();
  }
  return result;
}

/**
 * ADR-005/007/009: strict offline fixture decoder for one bounded incoming
 * Zalo Personal text observation. Refuses credentials, cookies, IMEI, QR/session
 * tokens, outbound/echo messages, friend/contact bulk collections, and extra fields.
 */
export function decodeZaloPersonalSynthetic(input: unknown, expectedAccountId?: string): SourceObservation {
  const fixture = record(input, ['schemaVersion', 'synthetic', 'receiptId', 'displayName', 'observedAt', 'payload']);
  if (fixture.schemaVersion !== 1 || fixture.synthetic !== true) return invalid();
  const receiptId = text(fixture.receiptId);
  const displayName = text(fixture.displayName);
  const observedAt = isoTimestamp(fixture.observedAt);

  const payload = record(fixture.payload, ['eventType', 'accountId', 'threadId', 'threadType', 'message']);
  if (payload.eventType !== 'incoming_message') return invalid();
  if (payload.threadType !== 'direct') return invalid();

  const accountId = text(payload.accountId);
  const threadId = payload.threadId === null || payload.threadId === undefined ? null : text(payload.threadId);
  const message = record(payload.message, ['msgId', 'cliMsgId', 'senderId', 'recipientId', 'sentAtMs', 'text', 'eventId', 'revision']);

  const messageId = message.msgId === null || message.msgId === undefined ? null : text(message.msgId);
  if (message.cliMsgId !== undefined && message.cliMsgId !== null) text(message.cliMsgId);
  const senderId = text(message.senderId);
  const recipientId = text(message.recipientId);

  if (
    (expectedAccountId !== undefined && accountId !== text(expectedAccountId)) ||
    recipientId !== accountId ||
    senderId === accountId
  ) {
    throw new ZaloPersonalFixtureError('ACCOUNT_MISMATCH');
  }

  const occurredAt =
    message.sentAtMs === undefined || message.sentAtMs === null
      ? null
      : new Date(milliseconds(message.sentAtMs)).toISOString();
  const eventId = message.eventId === undefined || message.eventId === null ? null : text(message.eventId);
  const revision = message.revision === undefined || message.revision === null ? null : text(message.revision);
  if (revision !== null && eventId === null) return invalid();
  const utterance = text(message.text, 10000);

  return {
    schemaVersion: 1,
    provider: 'zalo-personal',
    route: 'zalo-personal-synthetic',
    accountId,
    synthetic: true,
    sourceAuthority: 'synthetic_fixture',
    completeness: 'UNKNOWN',
    verification: 'UNVERIFIED',
    receiptId,
    native: {
      system: 'zalo-personal',
      pageId: accountId,
      conversationId: threadId,
      messageId,
      eventId,
      revision,
    },
    observedAt,
    occurredAt,
    lifecycle: 'upsert-observed',
    displayName,
    // Accepted fabricated raw is detached from caller mutations; no content digest (ADR-009).
    rawPayload: {
      utterance,
      speaker: 'customer',
      original: structuredClone(fixture),
    },
  };
}
