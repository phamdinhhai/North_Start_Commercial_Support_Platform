/**
 * Internal pure helpers for `attention-obligation.ts`.
 */

import {
  AttentionDomainError,
  parseStrictIsoInstantMs,
  serializeConversationRef,
  type AttentionDomainEvent,
  type AttentionObligation,
  type VerifiedReceiptEvidence,
} from './attention-types';

export function compareSequence(a: string | null, b: string | null): number | null {
  if (a === null || b === null || a === b) return null;
  if (/^\d+$/.test(a) && /^\d+$/.test(b)) {
    const ai = BigInt(a);
    const bi = BigInt(b);
    return ai > bi ? 1 : ai < bi ? -1 : 0;
  }
  return a > b ? 1 : -1;
}

export function assertEvidenceScopeMatch(
  obligation: AttentionObligation,
  evidence: VerifiedReceiptEvidence,
): void {
  const refKey = serializeConversationRef(evidence.conversationRef);
  if (
    evidence.conversationRef.workspaceId !== obligation.workspaceId ||
    refKey !== obligation.conversationRefKey ||
    evidence.leadScope.key !== obligation.leadScope.key
  ) {
    throw new AttentionDomainError(
      'EVIDENCE_UNTRUSTED',
      'Receipt evidence does not match obligation workspace, ConversationRef, and LeadScope',
    );
  }
}

export function maxIsoInstant(a: string | null, b: string | null): string | null {
  if (a === null) return b;
  if (b === null) return a;
  return parseStrictIsoInstantMs(a)! >= parseStrictIsoInstantMs(b)! ? a : b;
}

export function minIsoInstant(a: string | null, b: string | null): string | null {
  if (a === null) return b;
  if (b === null) return a;
  return parseStrictIsoInstantMs(a)! <= parseStrictIsoInstantMs(b)! ? a : b;
}

export function buildReceiptEvent(
  eventKind: AttentionDomainEvent['eventKind'],
  obligation: AttentionObligation,
  evidence: VerifiedReceiptEvidence,
  actorAuthority: AttentionDomainEvent['actorAuthority'],
  actorId: string | null,
  reasonCode: string | null,
  staleRelativeToWatermark: boolean,
): AttentionDomainEvent {
  return {
    eventKind,
    obligationId: obligation.obligationId,
    workspaceId: obligation.workspaceId,
    cycleId: obligation.cycleId,
    connectionId: evidence.conversationRef.connectionId,
    receiptId: evidence.receiptId,
    envelopeId: evidence.envelopeId,
    occurredAt: evidence.occurredAt,
    sourceSequence: evidence.sourceSequence,
    actorAuthority,
    actorId,
    reasonCode,
    staleRelativeToWatermark,
  };
}
