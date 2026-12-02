export const MESSENGER_WEBHOOK_OBSERVATION = 'messenger:webhook-v1';
export const MESSENGER_RECEIPT_LIMIT = 50;

export interface MessengerReceipt {
  readonly receiptId: string;
  readonly captureId: string;
  readonly recordedAt: string;
  readonly observedAt: string;
  readonly facts: unknown;
  readonly delivery: 'webhook' | 'history';
}

export type MessengerEvent =
  | { kind: 'INBOUND_MESSAGE' | 'MESSAGE_ECHO'; eventAt: string; feed: 'MESSAGING' | 'STANDBY';
      messageId: string; replyToMessageId?: string }
  | { kind: 'DELIVERY_WATERMARK' | 'READ_WATERMARK'; eventAt: string; feed: 'MESSAGING' | 'STANDBY';
      watermark: string; messageIds: readonly string[] };

export const messengerMessageId = (id: unknown): id is string =>
  typeof id === 'string' && /^m_[A-Za-z0-9_-]{1,100}$/u.test(id);
