export const PANCAKE_TECHNICAL_HISTORY = 'pancake:technical-history-v1';

type PancakeHistoryMetadata = {
  readonly channel?: 'INBOX' | 'COMMENT';
  readonly phoneDetection?: 'DETECTED' | 'NOT_DETECTED';
  readonly attachmentPresence?: 'PRESENT' | 'ABSENT';
  readonly parentCommentId?: string;
};

export interface PancakeHistoryFacts {
  readonly messages: Readonly<Record<string, {
    readonly observedAt: string;
    readonly occurredAt?: string;
    readonly lifecycle: PancakeMessageSighting['lifecycle'];
  } & PancakeHistoryMetadata>>;
  readonly continuation: 'PRESENT' | 'UNKNOWN';
}

export function pancakeHistoryFacts(value: Record<string, unknown>, native: { pageId: string; conversationId: string },
  observedAt = new Date().toISOString(), includeQualificationMetadata = false): PancakeHistoryFacts {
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
      ...(includeQualificationMetadata && message.is_removed !== true ? historyMetadata(message) : {}) });
  }
  return { messages:Object.fromEntries(facts), continuation:typeof next === 'string' ? 'PRESENT' : 'UNKNOWN' };
}

function historyMetadata(message: Record<string, unknown>): PancakeHistoryMetadata {
  return {
    ...(message.type === 'INBOX' || message.type === 'COMMENT' ? { channel: message.type } : {}),
    ...(typeof message.has_phone === 'boolean' ? { phoneDetection: message.has_phone ? 'DETECTED' : 'NOT_DETECTED' } : {}),
    ...(Array.isArray(message.attachments) ? { attachmentPresence: message.attachments.length > 0 ? 'PRESENT' : 'ABSENT' } : {}),
    ...(message.type === 'COMMENT' && typeof message.parent_id === 'string' && message.parent_id !== message.id &&
      /^fixture-[\w-]{1,128}$/u.test(message.parent_id) ? { parentCommentId: message.parent_id } : {}),
  };
}

export interface PancakeTechnicalReceiptReference {
  readonly receiptId: string;
  readonly messageId: string;
}

export interface PancakeTechnicalReceipt extends PancakeMessageSighting, PancakeHistoryMetadata {
  readonly receiptStore: 'integration_receipt';
  readonly originalEnrollmentId: string;
  readonly payloadDigest: string;
  readonly contactFixture?: 'SYNTHETIC_EMAIL_PROVIDED' | null;
}

/** Explicit J01 fixture body. The technical receipt stores only its availability fact. */
export const PANCAKE_J01_CONTACT_MESSAGE = 'For the fabricated J01 inquiry, my contact email is learner@example.invalid.';

/** J01 facts from a single committed delivery. An unretained fact stays UNKNOWN. */
export interface PancakeMessageQualificationFacts {
  readonly senderRole: 'UNKNOWN';
  readonly direction: 'UNKNOWN';
  readonly echo: 'UNKNOWN';
  readonly textPresence: 'PRESENT' | 'ABSENT' | 'UNKNOWN';
  readonly contactPresence: 'PRESENT' | 'UNKNOWN';
  readonly replyToMessageId: 'UNKNOWN';
  readonly channel: 'INBOX' | 'COMMENT' | 'UNKNOWN';
  readonly parentCommentId: string | null;
  readonly phoneDetection: 'DETECTED' | 'NOT_DETECTED' | 'UNKNOWN';
  readonly attachmentMetadata: 'PRESENT' | 'ABSENT' | 'UNKNOWN';
  readonly provenance: {
    readonly receiptId: string;
    readonly delivery: PancakeMessageSighting['delivery'];
    readonly textPresence: 'WEBHOOK_HAS_TEXT' | 'UNKNOWN';
    readonly contactPresence: 'SIGNED_J01_EMAIL_FIXTURE' | 'UNKNOWN';
    readonly historyMetadata?: 'HISTORY_MESSAGE_FIELDS';
  };
}

/** Presence of text does not establish contact, sender, or evidence eligibility. */
export function pancakeQualificationFacts(receipt: Pick<PancakeTechnicalReceipt,
  'receiptId' | 'delivery' | 'hasText' | 'contactFixture' | 'lifecycle' | keyof PancakeHistoryMetadata>): PancakeMessageQualificationFacts {
  const hasText = receipt.delivery === 'webhook' ? receipt.hasText : null;
  const textPresence = hasText === 'yes' ? 'PRESENT' : hasText === 'no' ? 'ABSENT' : 'UNKNOWN';
  const hasFixtureContact = receipt.delivery === 'webhook' && receipt.lifecycle === 'upsert-observed' &&
    textPresence === 'PRESENT' && receipt.contactFixture === 'SYNTHETIC_EMAIL_PROVIDED';
  const history = receipt.delivery === 'history' && receipt.lifecycle === 'upsert-observed' ? receipt : undefined;
  return {
    senderRole: 'UNKNOWN', direction: 'UNKNOWN', echo: 'UNKNOWN', textPresence,
    contactPresence: hasFixtureContact ? 'PRESENT' : 'UNKNOWN',
    replyToMessageId: 'UNKNOWN', channel: history?.channel ?? 'UNKNOWN',
    parentCommentId: history?.parentCommentId ?? null, phoneDetection: history?.phoneDetection ?? 'UNKNOWN',
    attachmentMetadata: history?.attachmentPresence ?? 'UNKNOWN',
    provenance: { receiptId: receipt.receiptId, delivery: receipt.delivery,
      textPresence: textPresence === 'UNKNOWN' ? 'UNKNOWN' : 'WEBHOOK_HAS_TEXT',
      contactPresence: hasFixtureContact ? 'SIGNED_J01_EMAIL_FIXTURE' : 'UNKNOWN',
      ...(history && (history.channel || history.parentCommentId || history.phoneDetection || history.attachmentPresence)
        ? { historyMetadata: 'HISTORY_MESSAGE_FIELDS' } : {}) },
  };
}

/** Narrow technical evidence. For scheduled acquisition, the source receipt is
 * the original durable reference and a distinct capture ID may be unavailable. */
export interface PancakeMessageSighting {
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
}

export const PANCAKE_MESSAGE_DELIVERY_LIMIT = 100;

export interface BoundedPancakeMessageSightings {
  readonly deliveries: readonly PancakeMessageSighting[];
  readonly truncated: boolean;
  readonly providerContinuation?: 'PRESENT' | 'UNKNOWN';
}

type PancakeMessagePresence = 'matched' | 'webhook_only' | 'history_only';
type PancakeComparedFact = 'occurredAt' | 'lifecycle';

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
  }[];
}

export function normalizePancakeOccurredAt(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  const parts = typeof value === 'string' && /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,6}))?Z$/u.exec(value);
  if (!parts || typeof value !== 'string' || !Number.isFinite(Date.parse(value)) ||
      new Date(value).toISOString().slice(0, 19) !== parts[1]) throw new Error('PANCAKE_MESSAGE_TIME_INVALID');
  return `${parts[1]}.${(parts[2] ?? '').padEnd(6, '0')}Z`;
}
