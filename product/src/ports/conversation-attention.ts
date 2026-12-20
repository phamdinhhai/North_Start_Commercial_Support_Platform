/**
 * R4.16.4 Native Conversation Attention — Ports & Error Taxonomy (`T4164-03`).
 *
 * Architecture checker rule: ports may import only `domain/*` and sibling `ports/*`.
 * Reuses `ContentDigester` (`DigestPurpose = "command"`, ADR-009) and `AuthContext` (ADR-006).
 */

import type { AuthContext } from './auth';
import type { ContentDigest, ContentDigester } from './content-digester';
import type {
  AttentionDomainEvent,
  AttentionLifecycleState,
  AttentionObligation,
  ConversationRef,
  DeadlineStatus,
  LeadScope,
  ReconciliationDisposition,
} from '../domain/attention/attention-obligation';
import type {
  AttentionArchivePolicy,
  AttentionClockMode,
  AttentionDstAmbiguityPolicy,
  AttentionNextResponseMode,
  AttentionRevisionStrategy,
  AttentionSlaPolicySnapshot,
  HolidayOverride,
  IsoWeekday,
  LocalTimeInterval,
} from '../domain/attention/timezone-policy';

export type ConversationAttentionErrorCode =
  | 'ATTENTION_DISABLED'
  | 'UNAUTHORIZED'
  | 'AUTHZ_DENIED'
  | 'SCOPE_NOT_FOUND'
  | 'INPUT_INVALID'
  | 'EVIDENCE_UNTRUSTED'
  | 'CHRONOLOGY_UNKNOWN'
  | 'STALE_EVENT'
  | 'POLICY_UNKNOWN'
  | 'POLICY_REVISION_CONFLICT'
  | 'IDEMPOTENCY_CONFLICT'
  | 'CONCURRENT_UPDATE'
  | 'CE1_TRANSITION_FORBIDDEN';

export class ConversationAttentionError extends Error {
  constructor(
    readonly code: ConversationAttentionErrorCode,
    readonly status: number,
    message?: string,
  ) {
    super(message ?? code);
    this.name = 'ConversationAttentionError';
  }
}

export interface AttentionObligationView {
  readonly obligationId: string;
  readonly workspaceId: string;
  readonly conversationRef: ConversationRef;
  readonly leadScope: LeadScope;
  readonly cycleId: string;
  readonly cycleNo: number;
  readonly revision: number;
  readonly lifecycleState: AttentionLifecycleState;
  readonly effectiveLifecycleState: AttentionLifecycleState;
  readonly chronologyStatus: AttentionObligation['chronologyStatus'];
  readonly lastHumanCloseAt: string | null;
  readonly earliestUnansweredAt: string | null;
  readonly latestTrustedInboundAt: string | null;
  readonly policySnapshotId: string | null;
  readonly policyRevision: number | null;
  readonly deadlineStatus: AttentionObligation['deadlineStatus'];
  readonly dueAt: string | null;
  readonly breachWarningAt: string | null;
  readonly deadlineUnknownReason: AttentionObligation['deadlineUnknownReason'];
  readonly isSynthetic: boolean;
  readonly completeness: 'UNKNOWN';
  readonly verification: 'UNVERIFIED';
  readonly customerDisplayName?: string | null;
  readonly pageName?: string | null;
  readonly nativeChannel?: string | null;
  readonly assigneeName?: string | null;
  readonly waitingMinutes?: number | null;
}

export interface AttentionObligationPageOptions {
  readonly state?: AttentionLifecycleState;
  readonly deadlineStatus?: DeadlineStatus;
  readonly classification?: 'real' | 'synthetic' | 'all';
  readonly conversationId?: string;
  readonly pageId?: string;
  readonly limit?: number;
  readonly cursor?: string;
  readonly asOfIso?: string;
}

export interface AttentionObligationPage {
  readonly items: readonly AttentionObligationView[];
  readonly nextCursor: string | null;
  readonly asOf: string;
  readonly completeness: 'UNKNOWN';
  readonly verification: 'UNVERIFIED';
}

export interface AttentionCommandResult {
  readonly obligation: AttentionObligationView;
  readonly events: readonly AttentionDomainEvent[];
  readonly idempotentReplay: boolean;
}

export interface ObserveAttentionReceiptInput {
  readonly connectionId: string;
  readonly receiptId: string;
  readonly envelopeId: string;
  readonly idempotencyKey: string;
}

export interface CloseAttentionWithHumanReplyInput {
  readonly obligationId: string;
  readonly connectionId: string;
  readonly receiptId: string;
  readonly envelopeId: string;
  readonly expectedRevision: number;
  readonly idempotencyKey: string;
  readonly reason: string;
}

export interface ArchiveOrReopenAttentionInput {
  readonly obligationId: string;
  readonly expectedRevision: number;
  readonly idempotencyKey: string;
  readonly reason: string;
}

export interface ResolveAttentionReconciliationInput {
  readonly obligationId: string;
  readonly disposition: ReconciliationDisposition;
  readonly reconciliationEventId: string;
  readonly expectedRevision: number;
  readonly idempotencyKey: string;
  readonly reason: string;
}

export interface ConfigureAttentionSlaPolicyInput {
  readonly expectedRevision: number;
  readonly idempotencyKey: string;
  readonly enabled: boolean;
  readonly clockMode: AttentionClockMode;
  readonly revisionStrategy: AttentionRevisionStrategy;
  readonly dstAmbiguityPolicy: AttentionDstAmbiguityPolicy;
  readonly archivePolicy: AttentionArchivePolicy;
  readonly nextResponseMode: AttentionNextResponseMode;
  readonly firstResponseTargetSeconds: number;
  readonly nextResponseTargetSeconds: number | null;
  readonly breachWarningRatioPercent: number;
  readonly breachWarningElapsedSeconds?: number | null;
  readonly ianaTimezone: string;
  readonly weeklySchedule: Readonly<Partial<Record<IsoWeekday, readonly LocalTimeInterval[]>>>;
  readonly holidayOverrides: readonly HolidayOverride[];
  readonly reason: string;
}

/** Server-side locked lead authority passed to RBAC checks inside a transaction (ADR-006). */
export interface AttentionLockedLeadAuthority {
  readonly workspaceId: string;
  readonly leadId: string;
  readonly ownerUserId: string | null;
}

export type AttentionLeadAuthorizer = (
  ctx: AuthContext,
  leadScope: LeadScope,
  lockedLeads: readonly AttentionLockedLeadAuthority[],
  operation: 'read' | 'close' | 'archive' | 'reopen' | 'resolve_reconciliation',
) => Promise<void>;

export interface StoredAttentionCommand {
  readonly commandId: string;
  readonly workspaceId: string;
  readonly obligationId: string | null;
  readonly operation: string;
  readonly actorId: string;
  readonly digest: ContentDigest;
}

/** Dual-layer PG16 timezone catalog verification port (prevents Node/PG catalog drift). */
export interface TimezoneCatalogProbe {
  hasTimezone(ianaTimezone: string): Promise<boolean>;
}

export interface AttentionStore {
  listObligations(
    ctx: AuthContext,
    options?: AttentionObligationPageOptions,
  ): Promise<AttentionObligationPage>;

  listLeadObligations(
    ctx: AuthContext,
    leadId: string,
    options?: { readonly includeHistory?: boolean; readonly asOfIso?: string },
  ): Promise<{
    readonly items: readonly AttentionObligationView[];
    readonly events?: readonly AttentionDomainEvent[];
    readonly completeness: 'UNKNOWN';
    readonly verification: 'UNVERIFIED';
  }>;

  observeReceipt(
    ctx: AuthContext,
    input: ObserveAttentionReceiptInput,
    commandPayload: string,
    digester: ContentDigester,
  ): Promise<AttentionCommandResult>;

  closeWithHumanReply(
    ctx: AuthContext,
    input: CloseAttentionWithHumanReplyInput,
    commandPayload: string,
    digester: ContentDigester,
    authorize: AttentionLeadAuthorizer,
  ): Promise<AttentionCommandResult>;

  archiveObligation(
    ctx: AuthContext,
    input: ArchiveOrReopenAttentionInput,
    commandPayload: string,
    digester: ContentDigester,
    authorize: AttentionLeadAuthorizer,
  ): Promise<AttentionCommandResult>;

  reopenObligation(
    ctx: AuthContext,
    input: ArchiveOrReopenAttentionInput,
    commandPayload: string,
    digester: ContentDigester,
    authorize: AttentionLeadAuthorizer,
  ): Promise<AttentionCommandResult>;

  resolveReconciliation(
    ctx: AuthContext,
    input: ResolveAttentionReconciliationInput,
    commandPayload: string,
    digester: ContentDigester,
    authorize: AttentionLeadAuthorizer,
  ): Promise<AttentionCommandResult>;

  getActivePolicy(workspaceId: string): Promise<AttentionSlaPolicySnapshot | null>;

  configurePolicy(
    ctx: AuthContext,
    input: ConfigureAttentionSlaPolicyInput,
    commandPayload: string,
    digester: ContentDigester,
  ): Promise<AttentionSlaPolicySnapshot>;
}

export const ATTENTION_STORE = Symbol('ATTENTION_STORE');
export const TIMEZONE_CATALOG_PROBE = Symbol('TIMEZONE_CATALOG_PROBE');
export const CONVERSATION_ATTENTION_SERVICE = Symbol('CONVERSATION_ATTENTION_SERVICE');
