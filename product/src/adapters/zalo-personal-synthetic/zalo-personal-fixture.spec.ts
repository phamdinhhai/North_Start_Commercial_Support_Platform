import { describe, expect, it } from 'vitest';
import {
  decodeZaloPersonalSynthetic,
  ZALO_PERSONAL_SYNTHETIC_FIXTURE,
} from './zalo-personal-fixture';

function fixture() {
  return {
    schemaVersion: 1,
    synthetic: true,
    receiptId: 'zalo-receipt-1',
    displayName: 'Fabricated Zalo contact',
    observedAt: '2026-12-06T01:00:00.000Z',
    payload: {
      eventType: 'incoming_message',
      accountId: 'zalo-acct-1',
      threadId: 'zalo-thread-1',
      threadType: 'direct',
      message: {
        msgId: 'zalo-msg-1',
        cliMsgId: 'zalo-cli-1',
        senderId: 'zalo-sender-1',
        recipientId: 'zalo-acct-1',
        sentAtMs: 1796518800000,
        text: 'Fabricated Zalo Personal inquiry',
      },
    },
  };
}

describe('Zalo Personal synthetic fixture boundary', () => {
  it('decodes the exported operator preset with distinct provider and native identity', () => {
    const result = decodeZaloPersonalSynthetic(ZALO_PERSONAL_SYNTHETIC_FIXTURE);
    expect(result).toMatchObject({
      schemaVersion: 1,
      provider: 'zalo-personal',
      route: 'zalo-personal-synthetic',
      accountId: 'synthetic-zalo-personal-account-1',
      synthetic: true,
      sourceAuthority: 'synthetic_fixture',
      verification: 'UNVERIFIED',
      completeness: 'UNKNOWN',
      lifecycle: 'upsert-observed',
      occurredAt: '2026-12-06T00:00:00.000Z',
      native: {
        system: 'zalo-personal',
        pageId: 'synthetic-zalo-personal-account-1',
        conversationId: 'synthetic-zalo-thread-1',
        messageId: 'synthetic-zalo-msg-1',
        eventId: null,
        revision: null,
      },
      rawPayload: {
        utterance: 'Fabricated Zalo Personal enquiry',
        speaker: 'customer',
      },
    });
  });

  it('detaches accepted raw fixture from caller mutations and keeps missing thread/message/time explicit', () => {
    const raw = fixture();
    const decoded = decodeZaloPersonalSynthetic(raw, 'zalo-acct-1');
    expect(decoded.rawPayload.original).toEqual(raw);
    raw.payload.message.text = 'mutated-after-decode';
    expect(decoded.rawPayload.utterance).toBe('Fabricated Zalo Personal inquiry');
    expect(decoded.rawPayload.original).not.toEqual(raw);

    const unknownIds = fixture() as Record<string, any>;
    unknownIds.payload.threadId = null;
    unknownIds.payload.message.msgId = null;
    unknownIds.payload.message.sentAtMs = null;
    const partial = decodeZaloPersonalSynthetic(unknownIds, 'zalo-acct-1');
    expect(partial.native.conversationId).toBeNull();
    expect(partial.native.messageId).toBeNull();
    expect(partial.occurredAt).toBeNull();
  });

  it('preserves explicit eventId/revision and refuses revision without eventId', () => {
    const withEvent = fixture() as Record<string, any>;
    withEvent.payload.message.eventId = 'evt-1';
    withEvent.payload.message.revision = 'rev-1';
    expect(decodeZaloPersonalSynthetic(withEvent, 'zalo-acct-1').native).toMatchObject({
      eventId: 'evt-1',
      revision: 'rev-1',
    });

    const badRevision = fixture() as Record<string, any>;
    badRevision.payload.message.revision = 'rev-only';
    expect(() => decodeZaloPersonalSynthetic(badRevision, 'zalo-acct-1')).toThrow('INVALID_FIXTURE');
  });

  it('rejects account scope mismatch, recipient mismatch, and self/outbound messages', () => {
    expect(() => decodeZaloPersonalSynthetic(fixture(), 'other-zalo-acct')).toThrow('ACCOUNT_MISMATCH');

    const wrongRecipient = fixture();
    wrongRecipient.payload.message.recipientId = 'other-zalo-acct';
    expect(() => decodeZaloPersonalSynthetic(wrongRecipient, 'zalo-acct-1')).toThrow('ACCOUNT_MISMATCH');

    const outboundEcho = fixture();
    outboundEcho.payload.message.senderId = 'zalo-acct-1';
    expect(() => decodeZaloPersonalSynthetic(outboundEcho, 'zalo-acct-1')).toThrow('ACCOUNT_MISMATCH');
  });

  it.each([
    'cookie',
    'cookies',
    'imei',
    'userAgent',
    'qrToken',
    'session',
    'access_token',
    'token',
    'workspaceId',
    'leadId',
    '__proto__',
  ])('rejects session/credential/forged boundary field %s at root or payload', key => {
    const atRoot = JSON.parse(JSON.stringify(fixture())) as Record<string, unknown>;
    Object.defineProperty(atRoot, key, { value: 'forbidden-value', enumerable: true });
    expect(() => decodeZaloPersonalSynthetic(atRoot, 'zalo-acct-1')).toThrow('INVALID_FIXTURE');

    const atPayload = JSON.parse(JSON.stringify(fixture())) as { payload: Record<string, unknown> };
    Object.defineProperty(atPayload.payload, key, { value: 'forbidden-value', enumerable: true });
    expect(() => decodeZaloPersonalSynthetic(atPayload, 'zalo-acct-1')).toThrow('INVALID_FIXTURE');
  });

  it('rejects outbound events, friend requests, bulk collection, group threads, and non-synthetic payloads', () => {
    for (const eventType of ['outbound_message', 'send_message', 'friend_request', 'contacts_dump', 'bulk_history']) {
      const value = fixture() as Record<string, any>;
      value.payload.eventType = eventType;
      expect(() => decodeZaloPersonalSynthetic(value, 'zalo-acct-1')).toThrow('INVALID_FIXTURE');
    }

    const groupThread = fixture() as Record<string, any>;
    groupThread.payload.threadType = 'group';
    expect(() => decodeZaloPersonalSynthetic(groupThread, 'zalo-acct-1')).toThrow('INVALID_FIXTURE');

    const nonSynthetic = fixture() as Record<string, any>;
    nonSynthetic.synthetic = false;
    expect(() => decodeZaloPersonalSynthetic(nonSynthetic, 'zalo-acct-1')).toThrow('INVALID_FIXTURE');

    const oversize = fixture();
    oversize.payload.message.text = 'x'.repeat(10001);
    expect(() => decodeZaloPersonalSynthetic(oversize, 'zalo-acct-1')).toThrow('INVALID_FIXTURE');
  });

  it.each([NaN, Infinity, -1, 1.5, 8640000000000001, '2026-12-06T00:00:00Z'])(
    'rejects invalid sentAtMs %s',
    sentAtMs => {
      const value = fixture() as Record<string, any>;
      value.payload.message.sentAtMs = sentAtMs;
      expect(() => decodeZaloPersonalSynthetic(value, 'zalo-acct-1')).toThrow('INVALID_FIXTURE');
    },
  );
});
