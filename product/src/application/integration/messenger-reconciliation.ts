import { isObject } from './config';
import { MESSENGER_RECEIPT_LIMIT, messengerMessageId, type MessengerEvent, type MessengerReceipt } from '../../ports/messenger-observation';

type ReceiptReference = Omit<MessengerReceipt, 'facts'>;
type MessageFact = Extract<MessengerEvent, { messageId: string }>;
type WatermarkFact = Extract<MessengerEvent, { watermark: string }>;

export function reconcileMessengerReceipts(receipts: readonly MessengerReceipt[]) {
  const byMessage = new Map<string, {
    history: ReceiptReference[];
    webhook: { receipt: ReceiptReference; fact: MessageFact }[];
  }>();
  const markers: { receipt: ReceiptReference; fact: WatermarkFact }[] = [];
  const get = (messageId: string) => {
    const group = byMessage.get(messageId) ?? { history: [], webhook: [] };
    byMessage.set(messageId, group);
    return group;
  };
  const inspected = receipts.slice(0, MESSENGER_RECEIPT_LIMIT);
  let providerContinuation: 'PRESENT' | 'UNKNOWN' = 'UNKNOWN';
  for (const { facts, ...receipt } of inspected) {
    if (!isObject(facts)) continue;
    if (receipt.delivery === 'history') {
      if (facts.morePages === 'true') providerContinuation = 'PRESENT';
      if (isObject(facts.messages)) {
        for (const [id, status] of Object.entries(facts.messages)) {
          if (messengerMessageId(id) && status === 'observed') get(id).history.push(receipt);
        }
      }
    } else if (messengerMessageId(facts.messageId) && (facts.kind === 'INBOUND_MESSAGE' || facts.kind === 'MESSAGE_ECHO')) {
      get(facts.messageId).webhook.push({ receipt, fact: facts as MessageFact });
    } else if (facts.kind === 'DELIVERY_WATERMARK' || facts.kind === 'READ_WATERMARK') {
      markers.push({ receipt, fact: facts as WatermarkFact });
    }
  }
  const messages = Array.from(byMessage, ([messageId, { history, webhook }]) => {
    const facts = new Set(webhook.map(({ fact }) => JSON.stringify([fact.kind, fact.eventAt, fact.replyToMessageId ?? null])));
    return { messageId, presence: history.length ? (webhook.length ? 'matched' : 'history_only') : 'webhook_only',
      conflict: facts.size > 1, history, webhook, deliveryState: 'UNKNOWN' as const };
  });
  return {
    authority: 'SYNTHETIC_PROVIDER_OBSERVATION' as const,
    verification: 'UNVERIFIED' as const,
    completeness: 'UNKNOWN' as const,
    coverage: { basis: 'COMMITTED_DELIVERIES' as const, inspected: inspected.length,
      limit: MESSENGER_RECEIPT_LIMIT, truncated: receipts.length > inspected.length, providerContinuation },
    messages,
    markers,
  };
}
