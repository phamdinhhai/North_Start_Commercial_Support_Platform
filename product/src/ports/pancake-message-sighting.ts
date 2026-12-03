export const PANCAKE_TECHNICAL_HISTORY = 'pancake:technical-history-v1';

export type PancakeMessageMetadata = {
  readonly channel?: 'INBOX' | 'COMMENT';
  readonly phoneDetection?: 'DETECTED' | 'NOT_DETECTED';
  readonly attachmentPresence?: 'PRESENT' | 'ABSENT';
  readonly originalTextAvailability?: 'PRESENT' | 'EMPTY';
  readonly parentCommentId?: string;
};

const commentId = /^(?:fixture|synthetic)-[\w-]{1,128}$/u;

export function pancakeMessageMetadata(message: Record<string, unknown>): PancakeMessageMetadata {
  return {
    ...(message.type === 'INBOX' || message.type === 'COMMENT' ? { channel: message.type } : {}),
    ...(typeof message.has_phone === 'boolean' ? { phoneDetection: message.has_phone ? 'DETECTED' : 'NOT_DETECTED' } : {}),
    ...(Array.isArray(message.attachments) ? { attachmentPresence: message.attachments.length > 0 ? 'PRESENT' : 'ABSENT' } : {}),
    ...(typeof message.original_message === 'string'
      ? { originalTextAvailability: message.original_message.trim() ? 'PRESENT' : 'EMPTY' } : {}),
    ...(message.type === 'COMMENT' && typeof message.parent_id === 'string' && message.parent_id !== message.id &&
      commentId.test(message.parent_id) ? { parentCommentId: message.parent_id } : {}),
  };
}

/** Project only known, safe facts at a durable boundary, including older receipts. */
export function readPancakeMessageMetadata(value: unknown, messageId: string): PancakeMessageMetadata {
  const facts = value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
  return {
    ...(facts.channel === 'INBOX' || facts.channel === 'COMMENT' ? { channel: facts.channel } : {}),
    ...(facts.phoneDetection === 'DETECTED' || facts.phoneDetection === 'NOT_DETECTED' ? { phoneDetection: facts.phoneDetection } : {}),
    ...(facts.attachmentPresence === 'PRESENT' || facts.attachmentPresence === 'ABSENT' ? { attachmentPresence: facts.attachmentPresence } : {}),
    ...(facts.originalTextAvailability === 'PRESENT' || facts.originalTextAvailability === 'EMPTY'
      ? { originalTextAvailability: facts.originalTextAvailability } : {}),
    ...(facts.channel === 'COMMENT' && typeof facts.parentCommentId === 'string' && facts.parentCommentId !== messageId &&
      commentId.test(facts.parentCommentId) ? { parentCommentId: facts.parentCommentId } : {}),
  };
}

export interface PancakeHistoryFacts {
  readonly messages: Readonly<Record<string, {
    readonly observedAt: string;
    readonly occurredAt?: string;
    readonly lifecycle: PancakeMessageSighting['lifecycle'];
  } & PancakeMessageMetadata>>;
  readonly continuation: 'PRESENT' | 'UNKNOWN';
}

export function pancakeHistoryFacts(value: Record<string, unknown>, native: { pageId: string; conversationId: string },
  observedAt = new Date().toISOString()): PancakeHistoryFacts {
  const { messages, next_cursor: next } = value;
  if (!Array.isArray(messages) || messages.length > 100 ||
      (next !== undefined && next !== null && (typeof next !== 'string' || !/^[\w.=-]{1,1024}$/u.test(next)))) {
    throw new Error('PANCAKE_HISTORY_INVALID');
  }
  const facts = new Map<string, PancakeHistoryFacts['messages'][string]>();
  for (const item of messages as unknown[]) {
    const message = item as Record<string, unknown>;
    if (!message || typeof message !== 'object' || Array.isArray(message) || typeof message.id !== 'string' ||
        !/^fixture-[\w-]{1,128}$/u.test(message.id) || message.page_id !== native.pageId ||
        message.conversation_id !== native.conversationId ||
        (message.is_removed !== undefined && typeof message.is_removed !== 'boolean') || facts.has(message.id)) {
      throw new Error('PANCAKE_HISTORY_INVALID');
    }
    const occurredAt = normalizePancakeOccurredAt(message.inserted_at);
    facts.set(message.id, { observedAt, ...(occurredAt ? { occurredAt } : {}),
      lifecycle: message.is_removed === true ? 'deletion-labelled' : 'upsert-observed',
      ...(message.is_removed !== true ? pancakeMessageMetadata(message) : {}) });
  }
  return { messages:Object.fromEntries(facts), continuation:typeof next === 'string' ? 'PRESENT' : 'UNKNOWN' };
}

export interface PancakeTechnicalReceiptReference {
  readonly receiptId: string;
  readonly messageId: string;
}

export interface PancakeTechnicalReceipt extends PancakeMessageSighting {
  readonly receiptStore: 'integration_receipt';
  readonly originalEnrollmentId: string;
  readonly payloadDigest: string;
  readonly contactFixture?: 'SYNTHETIC_EMAIL_PROVIDED' | 'SYNTHETIC_EVENING_CLASS_INQUIRY' | null;
}

/** Explicit J01 fixture body. The technical receipt stores only its availability fact. */
export const PANCAKE_J01_CONTACT_MESSAGE = 'For the fabricated J01 inquiry, my contact email is learner@example.invalid.';
export const PANCAKE_J01_CONVERSATION_FIXTURE = {
  message: 'For the fabricated J01 inquiry, please send evening English class details to j01-learner@example.invalid.',
  contact: { kind: 'email', value: 'j01-learner@example.invalid' },
  requirement: 'Evening English classes',
} as const;

/** J01 facts from a single committed delivery. An unretained fact stays UNKNOWN. */
export interface PancakeMessageQualificationFacts {
  readonly senderRole: 'UNKNOWN';
  readonly direction: 'UNKNOWN';
  readonly echo: 'UNKNOWN';
  readonly textPresence: 'PRESENT' | 'ABSENT' | 'UNKNOWN';
  readonly originalTextAvailability: 'PRESENT' | 'EMPTY' | 'UNKNOWN';
  readonly contactPresence: 'PRESENT' | 'UNKNOWN';
  readonly contactOrigin: 'UNKNOWN';
  readonly replyToMessageId: 'UNKNOWN';
  readonly channel: 'INBOX' | 'COMMENT' | 'UNKNOWN';
  readonly parentCommentId: string | null;
  readonly phoneDetection: 'DETECTED' | 'NOT_DETECTED' | 'UNKNOWN';
  readonly attachmentMetadata: 'PRESENT' | 'ABSENT' | 'UNKNOWN';
  readonly provenance: {
    readonly receiptId: string;
    readonly delivery: PancakeMessageSighting['delivery'];
    readonly textPresence: 'WEBHOOK_HAS_TEXT' | 'UNKNOWN';
    readonly contactPresence: 'SIGNED_J01_EMAIL_FIXTURE' | 'SIGNED_J01_CONVERSATION_FIXTURE' | 'UNKNOWN';
    readonly historyMetadata?: 'HISTORY_MESSAGE_FIELDS';
    readonly webhookMetadata?: 'WEBHOOK_MESSAGE_FIELDS';
    readonly acquisition?: PancakeMessageSighting['acquisition'];
  };
}

/** Presence of text does not establish contact, sender, or evidence eligibility. */
export function pancakeQualificationFacts(receipt: Pick<PancakeTechnicalReceipt,
  'receiptId' | 'delivery' | 'hasText' | 'contactFixture' | 'lifecycle' | 'acquisition' | keyof PancakeMessageMetadata>): PancakeMessageQualificationFacts {
  const hasText = receipt.delivery === 'webhook' ? receipt.hasText : null;
  const textPresence = hasText === 'yes' ? 'PRESENT' : hasText === 'no' ? 'ABSENT' : 'UNKNOWN';
  const hasFixtureContact = receipt.delivery === 'webhook' && receipt.lifecycle === 'upsert-observed' &&
    textPresence === 'PRESENT' && (receipt.contactFixture === 'SYNTHETIC_EMAIL_PROVIDED' ||
      receipt.contactFixture === 'SYNTHETIC_EVENING_CLASS_INQUIRY');
  const facts = receipt.lifecycle === 'upsert-observed' ? receipt : undefined;
  const hasMetadata = Boolean(facts && (facts.channel || facts.parentCommentId || facts.phoneDetection ||
    facts.attachmentPresence || facts.originalTextAvailability));
  return {
    senderRole: 'UNKNOWN', direction: 'UNKNOWN', echo: 'UNKNOWN', textPresence,
    originalTextAvailability: facts?.originalTextAvailability ?? 'UNKNOWN',
    contactPresence: hasFixtureContact ? 'PRESENT' : 'UNKNOWN', contactOrigin: 'UNKNOWN',
    replyToMessageId: 'UNKNOWN', channel: facts?.channel ?? 'UNKNOWN',
    parentCommentId: facts?.parentCommentId ?? null, phoneDetection: facts?.phoneDetection ?? 'UNKNOWN',
    attachmentMetadata: facts?.attachmentPresence ?? 'UNKNOWN',
    provenance: { receiptId: receipt.receiptId, delivery: receipt.delivery,
      textPresence: textPresence === 'UNKNOWN' ? 'UNKNOWN' : 'WEBHOOK_HAS_TEXT',
      contactPresence: hasFixtureContact ? (receipt.contactFixture === 'SYNTHETIC_EVENING_CLASS_INQUIRY'
        ? 'SIGNED_J01_CONVERSATION_FIXTURE' : 'SIGNED_J01_EMAIL_FIXTURE') : 'UNKNOWN',
      ...(receipt.acquisition ? { acquisition: receipt.acquisition } : {}),
      ...(hasMetadata && (receipt.delivery === 'history'
        ? { historyMetadata: 'HISTORY_MESSAGE_FIELDS' } : { webhookMetadata: 'WEBHOOK_MESSAGE_FIELDS' })) },
  };
}

/** Narrow technical evidence. For scheduled acquisition, the source receipt is
 * the original durable reference and a distinct capture ID may be unavailable. */
export interface PancakeMessageSighting extends PancakeMessageMetadata {
  readonly messageId: string;
  readonly occurredAt: string | null;
  readonly lifecycle: 'upsert-observed' | 'deletion-labelled';
  readonly receiptId: string;
  readonly captureId: string | null;
  readonly observedAt: string;
  readonly recordedAt?: string;
  readonly hasText?: 'yes' | 'no' | null;
  readonly receiptStore?: 'integration_receipt' | 'source_receipt';
  readonly delivery: 'webhook' | 'history';
  readonly acquisition?: 'SIGNED_WEBHOOK' | 'ON_DEMAND_HISTORY' | 'MANAGED_RECURRING_HISTORY';
}

export const PANCAKE_MESSAGE_DELIVERY_LIMIT = 100;

export interface BoundedPancakeMessageSightings {
  readonly deliveries: readonly PancakeMessageSighting[];
  readonly truncated: boolean;
  readonly providerContinuation?: 'PRESENT' | 'UNKNOWN';
}

type PancakeMessagePresence = 'matched' | 'webhook_only' | 'history_only';
type PancakeComparedFact = 'occurredAt' | 'lifecycle';
type MetadataAgreement<Value> =
  | { readonly status: 'UNKNOWN' | 'DISAGREEMENT' }
  | { readonly status: 'OBSERVED'; readonly value: Value };
export type PancakeMetadataAgreement = {
  readonly [Key in keyof PancakeMessageMetadata]-?: MetadataAgreement<NonNullable<PancakeMessageMetadata[Key]>>;
};

export interface PancakeMessageReconciliation {
  readonly workspaceId: string;
  readonly connectionId: string;
  readonly readerEnrollmentId: string;
  readonly providerSurface: 'pancake-conversations';
  readonly authority: 'SYNTHETIC_PROVIDER_OBSERVATION';
  readonly schemaVersion: 1;
  readonly contentEligibility: 'METADATA_ONLY';
  readonly coverage: {
    readonly basis: 'COMMITTED_DELIVERIES';
    readonly inspected: number;
    readonly limit: typeof PANCAKE_MESSAGE_DELIVERY_LIMIT;
    readonly truncated: boolean;
    readonly providerContinuation?: 'PRESENT' | 'UNKNOWN';
  };
  readonly completeness: 'UNKNOWN';
  readonly verification: 'UNVERIFIED';
  readonly items: readonly {
    readonly identity: { readonly pageId: string; readonly conversationId: string; readonly messageId: string };
    readonly presence: PancakeMessagePresence;
    readonly status: PancakeMessagePresence | 'conflict';
    readonly occurredAt: string | null;
    readonly lifecycle: PancakeMessageSighting['lifecycle'] | null;
    readonly conflictingFacts: readonly PancakeComparedFact[];
    readonly unknownFacts: readonly PancakeComparedFact[];
    readonly deliveries: readonly PancakeMessageSighting[];
    readonly metadataAgreement?: PancakeMetadataAgreement;
  }[];
}

export function normalizePancakeOccurredAt(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  const parts = typeof value === 'string' && /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,6}))?Z$/u.exec(value);
  if (!parts || typeof value !== 'string' || !Number.isFinite(Date.parse(value)) ||
      new Date(value).toISOString().slice(0, 19) !== parts[1]) throw new Error('PANCAKE_MESSAGE_TIME_INVALID');
  return `${parts[1]}.${(parts[2] ?? '').padEnd(6, '0')}Z`;
}
