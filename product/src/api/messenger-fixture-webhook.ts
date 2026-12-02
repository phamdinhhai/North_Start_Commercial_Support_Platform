import { IntegrationError } from '../ports/integration';
import { messengerMessageId, type MessengerEvent } from '../ports/messenger-observation';

const object = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
const rejectMessenger = (): never => { throw new IntegrationError('WEBHOOK_REJECTED', 400); };
function eventTime(value: unknown): string {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value > 253402300799999) return rejectMessenger();
  return new Date(value).toISOString();
}

/** Field mapping adapted from the pinned community parser. See CHATWOOT-MESSENGER-LICENSE.txt. */
export function decodeMessengerFixture(value: unknown, scope: { pageId: string; participantId: string }): MessengerEvent {
  const payload = object(value);
  if (payload?.object !== 'page' || !Array.isArray(payload.entry) || payload.entry.length !== 1) return rejectMessenger();
  const entry = object(payload.entry[0]);
  if (!entry || (entry.messaging === undefined) === (entry.standby === undefined)) return rejectMessenger();
  if (entry.id !== scope.pageId) throw new IntegrationError('TARGET_SCOPE_MISMATCH', 403);
  const events = entry.messaging ?? entry.standby;
  if (!Array.isArray(events) || events.length !== 1) return rejectMessenger();
  const event = object(events[0]);
  if (!event || ['message', 'delivery', 'read', 'postback'].filter(key => Object.hasOwn(event, key)).length !== 1) return rejectMessenger();
  const { message, delivery, read } = event;
  const feed = entry.messaging === undefined ? 'STANDBY' : 'MESSAGING';
  const eventAt = eventTime(event.timestamp);
  const echo = object(message)?.is_echo === true;
  const expectedSender = echo ? scope.pageId : scope.participantId;
  const expectedRecipient = echo ? scope.participantId : scope.pageId;
  if (object(event.sender)?.id !== expectedSender || object(event.recipient)?.id !== expectedRecipient) {
    throw new IntegrationError('TARGET_SCOPE_MISMATCH', 403);
  }
  if (message !== undefined) {
    const inner = object(message);
    if (!inner || !messengerMessageId(inner.mid) ||
        (Object.hasOwn(inner, 'is_echo') && typeof inner.is_echo !== 'boolean')) return rejectMessenger();
    const reply = object(inner.reply_to)?.mid;
    if (inner.reply_to !== undefined && !messengerMessageId(reply)) return rejectMessenger();
    return { kind: echo ? 'MESSAGE_ECHO' : 'INBOUND_MESSAGE', eventAt, feed, messageId: inner.mid,
      ...(messengerMessageId(reply) ? { replyToMessageId: reply } : {}) };
  }
  const marker = object(delivery ?? read);
  if (!marker) return rejectMessenger();
  const ids: unknown = delivery === undefined ? [] : marker.mids ?? [];
  if (!Array.isArray(ids) || ids.length > 20 || !ids.every(messengerMessageId) || new Set(ids).size !== ids.length) return rejectMessenger();
  return { kind: delivery === undefined ? 'READ_WATERMARK' : 'DELIVERY_WATERMARK', eventAt, feed,
    watermark: eventTime(marker.watermark), messageIds: [...ids].sort() };
}
