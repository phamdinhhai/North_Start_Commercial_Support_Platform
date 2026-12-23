/**
 * Ports for Human Outbound Reply to Pancake Conversations (I-03 / I-05 / I-09).
 *
 * Architecture rule: ports may import ONLY `domain/*` and sibling `ports/*`.
 * Invariants enforced:
 * - I-03: ONLY human operators may initiate outbound messaging (`origin = 'human_operator'`).
 *         AI assistants/agents are structurally forbidden from calling this port.
 * - Crash-safe idempotency: every send reserves a durable SendLedger row BEFORE network I/O;
 *   AMBIGUOUS / IN-FLIGHT sends are NEVER auto-retried.
 * - Fail-closed runtime gate: `NORTH_START_PANCAKE_HUMAN_SEND_ENABLED` defaults to `false`.
 */

import type { AuthContext } from './auth';

export const HUMAN_OUTBOUND_REPLY_SERVICE = Symbol('HUMAN_OUTBOUND_REPLY_SERVICE');
export const OUTBOUND_DISPATCH_STORE = Symbol('OUTBOUND_DISPATCH_STORE');
export const PANCAKE_OUTBOUND_SENDER = Symbol('PANCAKE_OUTBOUND_SENDER');

export type OutboundDispatchState =
  | 'PLANNED'
  | 'RESERVED'
  | 'DISPATCH_STARTED'
  | 'CONFIRMED'
  | 'FAILED'
  | 'AMBIGUOUS'
  | 'MANUAL_REVIEW_REQUIRED';

export type HumanOutboundReplyErrorCode =
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'INPUT_INVALID'
  | 'OUTBOUND_SEND_DISABLED'
  | 'OUTBOUND_WORKSPACE_NOT_ALLOWED'
  | 'OUTBOUND_CONVERSATION_NOT_ALLOWED'
  | 'OUTBOUND_CONNECTION_WRITE_DISABLED'
  | 'AI_ORIGIN_FORBIDDEN'
  | 'KILL_SWITCH_ACTIVE'
  | 'CONNECTION_NOT_FOUND'
  | 'CONVERSATION_NOT_FOUND'
  | 'IDEMPOTENCY_PAYLOAD_MISMATCH'
  | 'SEND_IN_FLIGHT_OR_AMBIGUOUS'
  | 'CREDENTIAL_UNAVAILABLE'
  | 'PROVIDER_REJECTED'
  | 'PROVIDER_AMBIGUOUS'
  | 'OUTBOUND_UNAVAILABLE';

export class HumanOutboundReplyError extends Error {
  constructor(
    readonly code: HumanOutboundReplyErrorCode,
    readonly status: number,
    message?: string,
    readonly dispatchId?: string,
  ) {
    super(message ?? code);
    this.name = 'HumanOutboundReplyError';
  }
}

export interface OutboundMessageDispatchRecord {
  readonly id: string;
  readonly workspaceId: string;
  readonly connectionId: string;
  readonly provider: 'pancake';
  readonly pageId: string;
  readonly conversationId: string;
  readonly idempotencyKey: string;
  readonly actorUserId: string;
  readonly actorRole: 'admin' | 'manager' | 'sales';
  readonly origin: 'human_operator';
  readonly actionType: 'reply_inbox';
  readonly messageText: string;
  readonly replyToMessageId: string | null;
  readonly payloadSha256: string;
  readonly state: OutboundDispatchState;
  readonly providerMessageId: string | null;
  readonly httpStatus: number | null;
  readonly errorCode: string | null;
  readonly errorMessage: string | null;
  readonly createdAt: string;
  readonly dispatchedAt: string | null;
  readonly completedAt: string | null;
  readonly updatedAt: string;
}

export interface OutboundCapabilitiesView {
  readonly enabled: boolean;
  readonly runtimeEnabled: boolean;
  readonly workspaceAllowed: boolean;
  readonly connectionWriteEnabled: boolean | null;
  readonly conversationAllowlistCount: number;
  readonly conversationAllowed: boolean | null;
  readonly actorCanSend: boolean;
  readonly aiAutoSendForbidden: true;
  readonly provider: 'pancake';
  readonly reasonCode:
    | 'READY'
    | 'RUNTIME_GATE_DISABLED'
    | 'WORKSPACE_NOT_ALLOWLISTED'
    | 'CONVERSATION_NOT_ALLOWLISTED'
    | 'CONNECTION_WRITE_DISABLED'
    | 'ACTOR_ROLE_READ_ONLY'
    | 'KILL_SWITCH_ACTIVE';
  readonly reasonVi: string;
}

export interface SendHumanReplyInput {
  readonly connectionId: string;
  readonly conversationId: string;
  readonly messageText: string;
  readonly idempotencyKey: string;
  readonly replyToMessageId?: string | null;
  readonly origin?: 'human_operator';
}

export interface SendHumanReplyResult {
  readonly replayed: boolean;
  readonly dispatch: OutboundMessageDispatchRecord;
}

export interface ReserveOutboundDispatchInput {
  readonly workspaceId: string;
  readonly connectionId: string;
  readonly provider: 'pancake';
  readonly pageId: string;
  readonly conversationId: string;
  readonly idempotencyKey: string;
  readonly actorUserId: string;
  readonly actorRole: 'admin' | 'manager' | 'sales';
  readonly messageText: string;
  readonly replyToMessageId: string | null;
  readonly payloadSha256: string;
}

export interface ReserveOutboundDispatchOutcome {
  readonly status: 'RESERVED' | 'REPLAY_CONFIRMED' | 'CONFLICT_IN_FLIGHT_OR_AMBIGUOUS' | 'CONFLICT_PAYLOAD_MISMATCH' | 'REPLAY_FAILED';
  readonly record: OutboundMessageDispatchRecord;
}

export interface OutboundDispatchStorePort {
  reserve(input: ReserveOutboundDispatchInput): Promise<ReserveOutboundDispatchOutcome>;
  markDispatchStarted(workspaceId: string, dispatchId: string, actorUserId: string): Promise<OutboundMessageDispatchRecord>;
  recordOutcome(
    workspaceId: string,
    dispatchId: string,
    actorUserId: string,
    outcome: {
      readonly state: 'CONFIRMED' | 'FAILED' | 'AMBIGUOUS';
      readonly providerMessageId?: string | null;
      readonly httpStatus?: number | null;
      readonly errorCode?: string | null;
      readonly errorMessage?: string | null;
      readonly evidence?: Record<string, unknown>;
    },
  ): Promise<OutboundMessageDispatchRecord>;
  listForConversation(
    workspaceId: string,
    connectionId: string,
    conversationId: string,
    limit?: number,
  ): Promise<readonly OutboundMessageDispatchRecord[]>;
  isWorkspaceKillSwitchActive?(workspaceId: string): Promise<boolean>;
  isConnectionWriteEnabled?(workspaceId: string, connectionId: string): Promise<boolean | null>;
  projectConfirmedReply?(
    actor: AuthContext,
    dispatch: OutboundMessageDispatchRecord,
    displayName?: string | null,
  ): Promise<void>;
  setConnectionWriteCapability?(
    actor: AuthContext,
    connectionId: string,
    enabled: boolean,
  ): Promise<{ readonly connectionId: string; readonly writeEnabled: boolean; readonly allowedCapabilities: readonly string[] }>;
}

export interface PancakeOutboundSendRequest {
  readonly baseUrl: string;
  readonly pageId: string;
  readonly conversationId: string;
  readonly accessToken: string;
  readonly messageText: string;
  readonly replyToMessageId?: string | null;
  readonly timeoutMs?: number;
}

export type PancakeOutboundSendResponse =
  | {
      readonly outcome: 'CONFIRMED';
      readonly httpStatus: number;
      readonly providerMessageId: string | null;
      readonly endpointStrategy: 'page-token-v1' | 'account-jwt';
    }
  | {
      readonly outcome: 'FAILED';
      readonly httpStatus: number;
      readonly errorCode: string;
      readonly errorMessage: string;
      readonly endpointStrategy: 'page-token-v1' | 'account-jwt';
    }
  | {
      readonly outcome: 'AMBIGUOUS';
      readonly httpStatus: number | null;
      readonly errorCode: string;
      readonly errorMessage: string;
      readonly endpointStrategy: 'page-token-v1' | 'account-jwt';
    };

export interface PancakeOutboundSenderPort {
  sendReply(request: PancakeOutboundSendRequest): Promise<PancakeOutboundSendResponse>;
}

export interface HumanOutboundReplyServicePort {
  getCapabilities(
    ctx: AuthContext | null,
    input: { readonly connectionId?: string; readonly conversationId?: string },
  ): Promise<OutboundCapabilitiesView>;
  listDispatches(
    ctx: AuthContext | null,
    input: { readonly connectionId: string; readonly conversationId: string; readonly limit?: number },
  ): Promise<{ readonly items: readonly OutboundMessageDispatchRecord[] }>;
  sendReply(ctx: AuthContext | null, input: SendHumanReplyInput): Promise<SendHumanReplyResult>;
  refreshConversation?(
    ctx: AuthContext | null,
    input: { readonly connectionId: string; readonly conversationId: string },
  ): Promise<{ readonly refreshed: boolean; readonly newlyAdmitted: number; readonly cooldownMs: number }>;
  setConnectionWritePolicy(
    ctx: AuthContext | null,
    connectionId: string,
    enabled: boolean,
  ): Promise<{ readonly connectionId: string; readonly writeEnabled: boolean; readonly allowedCapabilities: readonly string[] }>;
}
