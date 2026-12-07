import { ZaloPersonalFixtureError, decodeZaloPersonalSynthetic } from './zalo-personal-fixture';

interface SyntheticCapture {
  readonly synthetic: true;
  readonly accountId: string;
  readonly receiptId: string;
  readonly displayName: string;
  readonly observedAt: string;
}

const malformed = (): never => { throw new ZaloPersonalFixtureError('INVALID_FIXTURE'); };
const toRecord = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return malformed();
  return value as Record<string, unknown>;
};

/**
 * Project the offline zca-js 2.4.0 UserMessage result to North Star's fixture
 * boundary. Only controlled synthetic captures may call this adapter. Reuse
 * the fixture decoder for account validation and bounded field admission.
 */
export function projectSyntheticZcaMessage(event: unknown, capture: SyntheticCapture): unknown {
  if (capture.synthetic !== true) return malformed();
  const value = toRecord(event);
  const data = toRecord(value.data);
  // ThreadType.User = 0. Refuse own messages, attachments and unrecognized events.
  if (
    value.type !== 0 || value.isSelf !== false || data.msgType !== 'webchat' ||
    typeof data.uidFrom !== 'string' || data.uidFrom === '0' || value.threadId !== data.uidFrom ||
    typeof data.msgId !== 'string' || typeof data.ts !== 'string' ||
    !/^\d{13}$/u.test(data.ts) || typeof data.content !== 'string' || data.quote != null
  ) return malformed();
  const fixture = {
    schemaVersion: 1,
    synthetic: true,
    receiptId: capture.receiptId,
    displayName: capture.displayName,
    observedAt: capture.observedAt,
    payload: {
      eventType: 'incoming_message', threadType: 'direct',
      accountId: capture.accountId, threadId: value.threadId,
      message: {
        msgId: data.msgId, cliMsgId: data.cliMsgId,
        senderId: data.uidFrom, recipientId: data.idTo, sentAtMs: Number(data.ts), text: data.content,
      },
    },
  };
  decodeZaloPersonalSynthetic(fixture, capture.accountId);
  return fixture;
}
