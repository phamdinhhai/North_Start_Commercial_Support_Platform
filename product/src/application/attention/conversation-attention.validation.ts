/**
 * R4.16.4 Native Conversation Attention — Input Validation & Canonical Payload Helpers.
 */

import {
  ConversationAttentionError,
  type ArchiveOrReopenAttentionInput,
  type AttentionObligationPageOptions,
  type CloseAttentionWithHumanReplyInput,
  type ObserveAttentionReceiptInput,
  type ResolveAttentionReconciliationInput,
} from '../../ports/conversation-attention';
import {
  ATTENTION_LIFECYCLE_STATES,
  DEADLINE_STATUSES,
  RECONCILIATION_DISPOSITIONS,
  assertNoCe1CommercialStateMutation,
  isCalendarValidIsoInstant,
  type ReconciliationDisposition,
} from '../../domain/attention/attention-obligation';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isPrintableToken(v: unknown, maxLen: number): v is string {
  return (
    typeof v === 'string' &&
    v.trim().length > 0 &&
    v.length <= maxLen &&
    !/[\x00-\x1f\x7f]/.test(v)
  );
}

export function isUuid(v: unknown): v is string {
  return typeof v === 'string' && UUID_RE.test(v);
}

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(',')}]`;
  const rec = value as Record<string, unknown>;
  const keys = Object.keys(rec)
    .filter((k) => rec[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(rec[k])}`).join(',')}}`;
}

export function assertExactKeys(obj: unknown, expectedSortedKeys: string): Record<string, unknown> {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    throw new ConversationAttentionError('INPUT_INVALID', 400);
  }
  const record = obj as Record<string, unknown>;
  if (Object.keys(record).sort().join(',') !== expectedSortedKeys) {
    throw new ConversationAttentionError('INPUT_INVALID', 400);
  }
  return record;
}

export function assertAllowedKeys(
  obj: unknown,
  requiredKeys: readonly string[],
  optionalKeys: readonly string[] = [],
): Record<string, unknown> {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    throw new ConversationAttentionError('INPUT_INVALID', 400);
  }
  const record = obj as Record<string, unknown>;
  const allowed = new Set<string>([...requiredKeys, ...optionalKeys]);
  const actualKeys = Object.keys(record);
  for (const key of actualKeys) {
    if (!allowed.has(key)) {
      throw new ConversationAttentionError('INPUT_INVALID', 400);
    }
  }
  for (const key of requiredKeys) {
    if (!Object.prototype.hasOwnProperty.call(record, key)) {
      throw new ConversationAttentionError('INPUT_INVALID', 400);
    }
  }
  return record;
}

export function validateListObligationsOptions(options: AttentionObligationPageOptions): void {
  if (
    options.state !== undefined &&
    !(ATTENTION_LIFECYCLE_STATES as readonly string[]).includes(options.state)
  ) {
    throw new ConversationAttentionError('INPUT_INVALID', 400);
  }
  if (
    options.deadlineStatus !== undefined &&
    !(DEADLINE_STATUSES as readonly string[]).includes(options.deadlineStatus)
  ) {
    throw new ConversationAttentionError('INPUT_INVALID', 400);
  }
  if (
    options.classification !== undefined &&
    !['real', 'synthetic', 'all'].includes(options.classification)
  ) {
    throw new ConversationAttentionError('INPUT_INVALID', 400);
  }
  if (
    options.limit !== undefined &&
    (!Number.isInteger(options.limit) || options.limit < 1 || options.limit > 100)
  ) {
    throw new ConversationAttentionError('INPUT_INVALID', 400);
  }
  if (options.cursor !== undefined && !isPrintableToken(options.cursor, 512)) {
    throw new ConversationAttentionError('INPUT_INVALID', 400);
  }
  if (options.conversationId !== undefined && !isPrintableToken(options.conversationId, 256)) {
    throw new ConversationAttentionError('INPUT_INVALID', 400);
  }
  if (options.pageId !== undefined && !isPrintableToken(options.pageId, 256)) {
    throw new ConversationAttentionError('INPUT_INVALID', 400);
  }
  if (
    options.asOfIso !== undefined &&
    (typeof options.asOfIso !== 'string' || !isCalendarValidIsoInstant(options.asOfIso))
  ) {
    throw new ConversationAttentionError('INPUT_INVALID', 400);
  }
}

export function parseObserveReceiptInput(rawInput: unknown): ObserveAttentionReceiptInput {
  const v = assertExactKeys(rawInput, 'connectionId,envelopeId,idempotencyKey,receiptId');
  if (
    !isUuid(v.connectionId) ||
    !isUuid(v.envelopeId) ||
    !isPrintableToken(v.receiptId, 256) ||
    !isPrintableToken(v.idempotencyKey, 128)
  ) {
    throw new ConversationAttentionError('INPUT_INVALID', 400);
  }
  return {
    connectionId: v.connectionId,
    receiptId: v.receiptId,
    envelopeId: v.envelopeId,
    idempotencyKey: v.idempotencyKey,
  };
}

export function parseCloseWithHumanReplyInput(
  obligationId: string,
  rawInput: unknown,
): CloseAttentionWithHumanReplyInput {
  if (!isUuid(obligationId)) {
    throw new ConversationAttentionError('INPUT_INVALID', 400);
  }
  const v = assertExactKeys(
    rawInput,
    'connectionId,envelopeId,expectedRevision,idempotencyKey,reason,receiptId',
  );
  // Explicit fail-closed guard against any CE-1 commercial status bridging.
  assertNoCe1CommercialStateMutation(v.leadStatus);

  if (
    !isUuid(v.connectionId) ||
    !isUuid(v.envelopeId) ||
    !isPrintableToken(v.receiptId, 256) ||
    !Number.isSafeInteger(v.expectedRevision) ||
    (v.expectedRevision as number) < 1 ||
    !isPrintableToken(v.idempotencyKey, 128) ||
    !isPrintableToken(v.reason, 2000)
  ) {
    throw new ConversationAttentionError('INPUT_INVALID', 400);
  }
  return {
    obligationId,
    connectionId: v.connectionId,
    receiptId: v.receiptId,
    envelopeId: v.envelopeId,
    expectedRevision: v.expectedRevision as number,
    idempotencyKey: v.idempotencyKey,
    reason: v.reason,
  };
}

export function parseArchiveOrReopenInput(
  obligationId: string,
  rawInput: unknown,
): ArchiveOrReopenAttentionInput {
  if (!isUuid(obligationId)) {
    throw new ConversationAttentionError('INPUT_INVALID', 400);
  }
  const v = assertExactKeys(rawInput, 'expectedRevision,idempotencyKey,reason');
  if (
    !Number.isSafeInteger(v.expectedRevision) ||
    (v.expectedRevision as number) < 1 ||
    !isPrintableToken(v.idempotencyKey, 128) ||
    !isPrintableToken(v.reason, 2000)
  ) {
    throw new ConversationAttentionError('INPUT_INVALID', 400);
  }
  return {
    obligationId,
    expectedRevision: v.expectedRevision as number,
    idempotencyKey: v.idempotencyKey,
    reason: v.reason,
  };
}

export function parseResolveReconciliationInput(
  obligationId: string,
  rawInput: unknown,
): ResolveAttentionReconciliationInput {
  if (!isUuid(obligationId)) {
    throw new ConversationAttentionError('INPUT_INVALID', 400);
  }
  const v = assertExactKeys(
    rawInput,
    'disposition,expectedRevision,idempotencyKey,reason,reconciliationEventId',
  );
  // Explicit fail-closed guard against any CE-1 commercial status bridging.
  assertNoCe1CommercialStateMutation(v.leadStatus);

  if (
    typeof v.disposition !== 'string' ||
    !(RECONCILIATION_DISPOSITIONS as readonly string[]).includes(v.disposition) ||
    !isUuid(v.reconciliationEventId) ||
    !Number.isSafeInteger(v.expectedRevision) ||
    (v.expectedRevision as number) < 1 ||
    !isPrintableToken(v.idempotencyKey, 128) ||
    !isPrintableToken(v.reason, 2000)
  ) {
    throw new ConversationAttentionError('INPUT_INVALID', 400);
  }
  return {
    obligationId,
    disposition: v.disposition as ReconciliationDisposition,
    reconciliationEventId: v.reconciliationEventId,
    expectedRevision: v.expectedRevision as number,
    idempotencyKey: v.idempotencyKey,
    reason: v.reason,
  };
}
