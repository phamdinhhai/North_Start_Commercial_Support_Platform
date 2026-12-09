/**
 * NCB-PROV-03 — Consequential Outbound Send Safety Gate.
 *
 * Pure domain policy (ADR-007 §§2–5, ADR-010, I-03, I-05).
 * Enforces all five mandatory safety preconditions before any consequential
 * outbound message/action may leave North Start toward an external provider:
 *   1. I-03: AI actors (`ai`) are unconditionally forbidden from executing sends.
 *   2. Global or workspace kill-switch immediately halts all outbound sends.
 *   3. An approved provider-rights evidence artifact must be explicitly bound.
 *   4. A verifiable human approval record is required for every outbound send.
 *   5. An idempotency key checked against the send-ledger suppresses duplicates.
 */

export type OutboundActorRole = 'admin' | 'manager' | 'sales' | 'viewer' | 'ai';

export type ProviderRightsStatus = 'UNKNOWN' | 'PENDING_REVIEW' | 'APPROVED' | 'REVOKED';

export type OutboundSendReasonCode =
  | 'OUTBOUND_PERMITTED'
  | 'OUTBOUND_AI_FORBIDDEN'
  | 'OUTBOUND_KILL_SWITCH_ACTIVE'
  | 'OUTBOUND_PROVIDER_RIGHTS_UNVERIFIED'
  | 'OUTBOUND_HUMAN_APPROVAL_REQUIRED'
  | 'OUTBOUND_IDEMPOTENCY_KEY_MISSING'
  | 'OUTBOUND_DUPLICATE_SUPPRESSED'
  | 'OUTBOUND_ACTOR_ROLE_FORBIDDEN';

export interface OutboundHumanApproval {
  readonly humanApprovalId: string;
  readonly approvedByUserId: string;
  readonly approvedAt: string;
}

export interface OutboundSendPolicyInput {
  readonly workspaceId: string;
  readonly provider: string;
  readonly capabilityId: string;
  readonly actorRole: OutboundActorRole;
  readonly actorId: string;
  readonly globalKillSwitchActive: boolean;
  readonly workspaceKillSwitchActive: boolean;
  readonly providerRightsStatus: ProviderRightsStatus;
  readonly providerRightsArtifactRef: string | null | undefined;
  readonly humanApproval: OutboundHumanApproval | null | undefined;
  readonly idempotencyKey: string | null | undefined;
  readonly alreadySentKeys: ReadonlySet<string>;
  readonly evaluatedAt: string;
}

export interface OutboundSendAuditRecord {
  readonly workspaceId: string;
  readonly provider: string;
  readonly capabilityId: string;
  readonly actorRole: OutboundActorRole;
  readonly actorId: string;
  readonly allowed: boolean;
  readonly reasonCode: OutboundSendReasonCode;
  readonly idempotencyKey: string | null;
  readonly providerRightsArtifactRef: string | null;
  readonly humanApprovalId: string | null;
  readonly evaluatedAt: string;
}

export type OutboundSendDecision =
  | { readonly allowed: true; readonly reasonCode: 'OUTBOUND_PERMITTED'; readonly auditRecord: OutboundSendAuditRecord }
  | {
      readonly allowed: false;
      readonly reasonCode: Exclude<OutboundSendReasonCode, 'OUTBOUND_PERMITTED'>;
      readonly auditRecord: OutboundSendAuditRecord;
    };

const EXECUTABLE_ROLES: ReadonlySet<OutboundActorRole> = new Set(['admin', 'manager', 'sales']);

function nonEmpty(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function buildDecision(
  input: OutboundSendPolicyInput,
  allowed: boolean,
  reasonCode: OutboundSendReasonCode,
): OutboundSendDecision {
  const auditRecord: OutboundSendAuditRecord = {
    workspaceId: input.workspaceId,
    provider: input.provider,
    capabilityId: input.capabilityId,
    actorRole: input.actorRole,
    actorId: input.actorId,
    allowed,
    reasonCode,
    idempotencyKey: nonEmpty(input.idempotencyKey),
    providerRightsArtifactRef: nonEmpty(input.providerRightsArtifactRef),
    humanApprovalId: nonEmpty(input.humanApproval?.humanApprovalId),
    evaluatedAt: input.evaluatedAt,
  };
  if (allowed && reasonCode === 'OUTBOUND_PERMITTED') {
    return { allowed: true, reasonCode: 'OUTBOUND_PERMITTED', auditRecord };
  }
  return {
    allowed: false,
    reasonCode: reasonCode as Exclude<OutboundSendReasonCode, 'OUTBOUND_PERMITTED'>,
    auditRecord,
  };
}

export function evaluateOutboundSendPolicy(input: OutboundSendPolicyInput): OutboundSendDecision {
  // 1. I-03: AI is strictly draft-only and may never execute consequential outbound sends.
  if (input.actorRole === 'ai') {
    return buildDecision(input, false, 'OUTBOUND_AI_FORBIDDEN');
  }

  // 2. Role boundary (ADR-006): viewers cannot execute consequential outbound actions.
  if (!EXECUTABLE_ROLES.has(input.actorRole)) {
    return buildDecision(input, false, 'OUTBOUND_ACTOR_ROLE_FORBIDDEN');
  }

  // 3. Global or workspace kill-switch overrides all grants immediately.
  if (input.globalKillSwitchActive || input.workspaceKillSwitchActive) {
    return buildDecision(input, false, 'OUTBOUND_KILL_SWITCH_ACTIVE');
  }

  // 4. ADR-007 §§2-5 / NCB-PROV-03: explicit approved provider-rights artifact required.
  const artifactRef = nonEmpty(input.providerRightsArtifactRef);
  if (input.providerRightsStatus !== 'APPROVED' || !artifactRef) {
    return buildDecision(input, false, 'OUTBOUND_PROVIDER_RIGHTS_UNVERIFIED');
  }

  // 5. Explicit human approval record required before send execution.
  const approval = input.humanApproval;
  if (
    !approval ||
    !nonEmpty(approval.humanApprovalId) ||
    !nonEmpty(approval.approvedByUserId) ||
    !nonEmpty(approval.approvedAt)
  ) {
    return buildDecision(input, false, 'OUTBOUND_HUMAN_APPROVAL_REQUIRED');
  }

  // 6. Send-ledger idempotency key mandatory to prevent duplicate external sends.
  const idempotencyKey = nonEmpty(input.idempotencyKey);
  if (!idempotencyKey) {
    return buildDecision(input, false, 'OUTBOUND_IDEMPOTENCY_KEY_MISSING');
  }
  if (input.alreadySentKeys.has(idempotencyKey)) {
    return buildDecision(input, false, 'OUTBOUND_DUPLICATE_SUPPRESSED');
  }

  return buildDecision(input, true, 'OUTBOUND_PERMITTED');
}
