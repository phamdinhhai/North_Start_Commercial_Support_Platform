export const PANCAKE_TECHNICAL_HISTORY = 'pancake:technical-history-v1';

export interface PancakeTechnicalReceiptReference {
  readonly receiptId: string;
  readonly messageId: string;
}

export interface PancakeTechnicalReceipt extends PancakeMessageSighting {
  readonly receiptStore: 'integration_receipt';
  readonly originalEnrollmentId: string;
  readonly payloadDigest: string;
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
