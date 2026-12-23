import type { AuthContext } from '../../ports/auth';
import {
  CredentialBrokerError,
  type CredentialBrokerPort,
  type PageAccessTokenBundle,
} from '../../ports/connector-credential-bundle';
import {
  HumanOutboundReplyError,
  type HumanOutboundReplyServicePort,
  type OutboundCapabilitiesView,
  type OutboundDispatchStorePort,
  type OutboundMessageDispatchRecord,
  type PancakeOutboundSenderPort,
  type SendHumanReplyInput,
  type SendHumanReplyResult,
} from '../../ports/human-outbound-reply';
import type { ProviderExecutionMode, RuntimeClassification } from '../../ports/runtime-policy';
import { SourceIntegrationError } from '../../ports/source-observation';
import { resolveRuntimeClassification } from '../runtime/runtime-policy';
import type { SourceIntegrationService } from './source-integration.service';
import {
  computeOutboundPayloadSha256,
  evaluateOutboundCapabilities,
  isAllowedOutboundRole,
  isNonHumanActorId,
  resolveHumanOutboundRuntimePolicy,
  SAFE_ID_RE,
  UUID_RE,
  validateHumanReplyInput,
} from './human-outbound-reply.policy';

export { resolveHumanOutboundRuntimePolicy, type HumanOutboundRuntimePolicy } from './human-outbound-reply.policy';

const PANCAKE_CONNECTOR_ID = 'pancake-page-token-api';

/**
 * Governed Human Outbound Reply Service (Pancake Chat).
 *
 * Enforces 5 independent defense-in-depth locks:
 * 1. Deployment master flag `NORTH_START_PANCAKE_HUMAN_SEND_ENABLED === 'true'` (default `false`, fail-closed).
 * 2. Optional workspace & single-conversation allowlists (`NORTH_START_PANCAKE_HUMAN_SEND_WORKSPACES`, `NORTH_START_PANCAKE_HUMAN_SEND_CONVERSATIONS`).
 * 3. Per-connection credential `'write'` capability on `connector_credential` (default read-only, admin-toggled & audited).
 * 4. Authenticated non-demo human operator (`admin` / `manager` / `sales`), I-03 human-only origin, I-09 conversation authorization, & workspace kill-switch.
 * 5. Durable PG16 SendLedger reservation BEFORE network I/O; idempotent replay for `CONFIRMED`; zero auto-retry on `AMBIGUOUS`/`IN_FLIGHT`.
 */
export type LiveConversationRefreshHandler = (
  ctx: AuthContext,
  connectionId: string,
  conversationId: string,
) => Promise<{ readonly newlyAdmitted: number }>;

const REFRESH_COOLDOWN_MS = 6_000;

export class HumanOutboundReplyService implements HumanOutboundReplyServicePort {
  private readonly lastRefreshByKey = new Map<string, number>();

  constructor(
    private readonly store: OutboundDispatchStorePort,
    private readonly sourceIntegration: Pick<SourceIntegrationService, 'protectedConversation'> &
      Partial<Pick<SourceIntegrationService, 'conversations'>>,
    private readonly broker: CredentialBrokerPort,
    private readonly sender: PancakeOutboundSenderPort,
    private readonly env: NodeJS.ProcessEnv = process.env,
    private readonly resolveRuntime: () => Pick<RuntimeClassification, 'providerExecutionMode'> = () =>
      resolveRuntimeClassification(this.env),
    private readonly liveRefreshHandler?: LiveConversationRefreshHandler | null,
  ) {}

  async getCapabilities(
    ctx: AuthContext | null,
    input: { readonly connectionId?: string; readonly conversationId?: string } = {},
  ): Promise<OutboundCapabilitiesView> {
    const actor = this.requireAuthenticated(ctx);
    const policy = resolveHumanOutboundRuntimePolicy(this.env);
    const actorCanSend = !actor.isDemo && isAllowedOutboundRole(actor.role) && !isNonHumanActorId(actor.userId);
    const workspaceAllowed =
      policy.allowedWorkspaces.size === 0 || policy.allowedWorkspaces.has(actor.workspaceId);
    const conversationAllowlistCount = policy.allowedConversations.size;
    const conversationAllowed = input.conversationId
      ? conversationAllowlistCount === 0 || policy.allowedConversations.has(input.conversationId)
      : conversationAllowlistCount === 0
        ? true
        : null;

    let providerExecutionEnabled = false;
    try {
      providerExecutionEnabled = this.resolveRuntime().providerExecutionMode !== 'disabled';
    } catch {
      providerExecutionEnabled = false;
    }

    const killSwitchActive = this.store.isWorkspaceKillSwitchActive
      ? await this.store.isWorkspaceKillSwitchActive(actor.workspaceId)
      : false;

    const connectionIdProvided = Boolean(input.connectionId);
    let connectionWriteEnabled: boolean | null = null;
    if (input.connectionId && UUID_RE.test(input.connectionId)) {
      if (this.store.isConnectionWriteEnabled) {
        try {
          connectionWriteEnabled = await this.store.isConnectionWriteEnabled(actor.workspaceId, input.connectionId);
        } catch {
          connectionWriteEnabled = null;
        }
      } else if (actor.role === 'admin' && !actor.isDemo) {
        try {
          const meta = await this.broker.inspect(actor, input.connectionId);
          if (meta) {
            connectionWriteEnabled = meta.allowedCapabilities.includes('write') && meta.state === 'active';
          }
        } catch {
          connectionWriteEnabled = null;
        }
      }
    }

    return evaluateOutboundCapabilities({
      actorCanSend,
      killSwitchActive,
      providerExecutionEnabled,
      runtimeEnabled: policy.runtimeEnabled,
      workspaceAllowed,
      connectionIdProvided,
      connectionWriteEnabled,
      conversationAllowlistCount,
      conversationAllowed,
    });
  }

  async listDispatches(
    ctx: AuthContext | null,
    input: { readonly connectionId: string; readonly conversationId: string; readonly limit?: number },
  ): Promise<{ readonly items: readonly OutboundMessageDispatchRecord[] }> {
    const actor = this.requireAuthenticated(ctx);
    if (actor.isDemo || !isAllowedOutboundRole(actor.role)) {
      throw new HumanOutboundReplyError('FORBIDDEN', 403, 'Insufficient role to view outbound dispatch log');
    }
    if (!UUID_RE.test(input.connectionId) || !SAFE_ID_RE.test(input.conversationId)) {
      throw new HumanOutboundReplyError('INPUT_INVALID', 400, 'Invalid connectionId or conversationId');
    }
    await this.authorizePancakeConversation(actor, input.connectionId, input.conversationId, false);
    const items = await this.store.listForConversation(
      actor.workspaceId,
      input.connectionId,
      input.conversationId,
      input.limit ?? 50,
    );
    return { items };
  }

  async setConnectionWritePolicy(
    ctx: AuthContext | null,
    connectionId: string,
    enabled: boolean,
  ): Promise<{ readonly connectionId: string; readonly writeEnabled: boolean; readonly allowedCapabilities: readonly string[] }> {
    const actor = this.requireAuthenticated(ctx);
    if (actor.isDemo || actor.role !== 'admin') {
      throw new HumanOutboundReplyError('FORBIDDEN', 403, 'Only workspace admin can toggle outbound write capability');
    }
    if (!UUID_RE.test(connectionId) || typeof enabled !== 'boolean') {
      throw new HumanOutboundReplyError('INPUT_INVALID', 400, 'Invalid connectionId or enabled flag');
    }
    if (!this.store.setConnectionWriteCapability) {
      throw new HumanOutboundReplyError('OUTBOUND_UNAVAILABLE', 503, 'Durable outbound store unavailable');
    }
    return this.store.setConnectionWriteCapability(actor, connectionId, enabled);
  }

  async sendReply(ctx: AuthContext | null, input: SendHumanReplyInput): Promise<SendHumanReplyResult> {
    const actor = this.requireAuthenticated(ctx);
    if (actor.isDemo || !isAllowedOutboundRole(actor.role)) {
      throw new HumanOutboundReplyError('FORBIDDEN', 403, 'Only authenticated admin, manager, or sales operators may reply');
    }
    const validated = validateHumanReplyInput(actor, input);
    const { connectionId, conversationId, idempotencyKey, messageText, replyToMessageId } = validated;

    // Lock 1 & 2: Deployment runtime gate + optional workspace & conversation allowlists (FAIL-CLOSED).
    const policy = resolveHumanOutboundRuntimePolicy(this.env);
    if (!policy.runtimeEnabled) {
      throw new HumanOutboundReplyError(
        'OUTBOUND_SEND_DISABLED',
        403,
        'Human outbound sending is locked (NORTH_START_PANCAKE_HUMAN_SEND_ENABLED is not true)',
      );
    }
    if (policy.allowedWorkspaces.size > 0 && !policy.allowedWorkspaces.has(actor.workspaceId)) {
      throw new HumanOutboundReplyError(
        'OUTBOUND_WORKSPACE_NOT_ALLOWED',
        403,
        'Workspace is not allowlisted for Pancake human outbound sending',
      );
    }
    if (policy.allowedConversations.size > 0 && !policy.allowedConversations.has(conversationId)) {
      throw new HumanOutboundReplyError(
        'OUTBOUND_CONVERSATION_NOT_ALLOWED',
        403,
        'Conversation is not in the Owner-authorized test allowlist',
      );
    }

    // Lock 4b: Workspace emergency kill-switch.
    if (this.store.isWorkspaceKillSwitchActive && (await this.store.isWorkspaceKillSwitchActive(actor.workspaceId))) {
      throw new HumanOutboundReplyError('KILL_SWITCH_ACTIVE', 409, 'Workspace kill-switch is active; outbound send blocked');
    }

    // Lock 4a: I-09 conversation authorization & canonical pageId resolution.
    const conversation = await this.authorizePancakeConversation(actor, connectionId, conversationId);
    const pageId = conversation.pageId;
    if (!pageId || !SAFE_ID_RE.test(pageId)) {
      throw new HumanOutboundReplyError('CONVERSATION_NOT_FOUND', 404, 'Authoritative Pancake pageId missing for conversation');
    }

    // Lock 3: Resolve encrypted PageAccessTokenBundle requiring explicit 'write' capability.
    const bundle = await this.resolvePancakeWriteCredential(actor.workspaceId, connectionId, pageId);

    // Lock 5: Atomic SendLedger reservation BEFORE any network call.
    const payloadSha256 = computeOutboundPayloadSha256([
      actor.workspaceId,
      connectionId,
      pageId,
      conversationId,
      messageText,
      replyToMessageId,
    ]);
    const reservation = await this.store.reserve({
      workspaceId: actor.workspaceId,
      connectionId,
      provider: 'pancake',
      pageId,
      conversationId,
      idempotencyKey,
      actorUserId: actor.userId,
      actorRole: actor.role,
      messageText,
      replyToMessageId,
      payloadSha256,
    });

    if (reservation.status === 'REPLAY_CONFIRMED') {
      return { replayed: true, dispatch: reservation.record };
    }
    if (reservation.status === 'CONFLICT_PAYLOAD_MISMATCH') {
      throw new HumanOutboundReplyError(
        'IDEMPOTENCY_PAYLOAD_MISMATCH',
        409,
        'idempotencyKey was already used with a different message or conversation',
        reservation.record.id,
      );
    }
    if (reservation.status === 'CONFLICT_IN_FLIGHT_OR_AMBIGUOUS') {
      throw new HumanOutboundReplyError(
        'SEND_IN_FLIGHT_OR_AMBIGUOUS',
        409,
        'A dispatch with this idempotencyKey is in flight or ambiguous; verify conversation history before retrying with a new key',
        reservation.record.id,
      );
    }
    if (reservation.status === 'REPLAY_FAILED') {
      throw new HumanOutboundReplyError(
        'PROVIDER_REJECTED',
        422,
        'Previous dispatch with this idempotencyKey was rejected; generate a new idempotencyKey to retry',
        reservation.record.id,
      );
    }

    const dispatch = await this.store.markDispatchStarted(actor.workspaceId, reservation.record.id, actor.userId);
    return this.executeSingleDispatch(
      actor,
      dispatch.id,
      bundle,
      pageId,
      conversationId,
      messageText,
      replyToMessageId,
      conversation.displayName ?? null,
    );
  }

  async refreshConversation(
    ctx: AuthContext | null,
    input: { readonly connectionId: string; readonly conversationId: string },
  ): Promise<{ readonly refreshed: boolean; readonly newlyAdmitted: number; readonly cooldownMs: number }> {
    const actor = this.requireAuthenticated(ctx);
    if (actor.isDemo || !isAllowedOutboundRole(actor.role)) {
      throw new HumanOutboundReplyError('FORBIDDEN', 403, 'Insufficient role to refresh live conversation');
    }
    if (!UUID_RE.test(input.connectionId) || !SAFE_ID_RE.test(input.conversationId)) {
      throw new HumanOutboundReplyError('INPUT_INVALID', 400, 'Invalid connectionId or conversationId');
    }
    await this.authorizePancakeConversation(actor, input.connectionId, input.conversationId, false);
    if (!this.liveRefreshHandler) {
      return { refreshed: false, newlyAdmitted: 0, cooldownMs: 0 };
    }
    const cacheKey = `${actor.workspaceId}:${input.connectionId}:${input.conversationId}`;
    const nowMs = Date.now();
    const lastMs = this.lastRefreshByKey.get(cacheKey) ?? 0;
    if (nowMs - lastMs < REFRESH_COOLDOWN_MS) {
      return { refreshed: false, newlyAdmitted: 0, cooldownMs: REFRESH_COOLDOWN_MS - (nowMs - lastMs) };
    }
    this.lastRefreshByKey.set(cacheKey, nowMs);
    if (this.lastRefreshByKey.size > 500) {
      const oldest = this.lastRefreshByKey.keys().next().value;
      if (oldest) this.lastRefreshByKey.delete(oldest);
    }
    try {
      const res = await this.liveRefreshHandler(actor, input.connectionId, input.conversationId);
      return { refreshed: true, newlyAdmitted: res.newlyAdmitted, cooldownMs: REFRESH_COOLDOWN_MS };
    } catch {
      return { refreshed: false, newlyAdmitted: 0, cooldownMs: REFRESH_COOLDOWN_MS };
    }
  }

  private async executeSingleDispatch(
    actor: AuthContext,
    dispatchId: string,
    bundle: PageAccessTokenBundle,
    pageId: string,
    conversationId: string,
    messageText: string,
    replyToMessageId: string | null,
    displayName: string | null,
  ): Promise<SendHumanReplyResult> {
    let providerOutcome;
    try {
      providerOutcome = await this.sender.sendReply({
        baseUrl: bundle.baseUrl,
        pageId,
        conversationId,
        accessToken: bundle.pageAccessToken,
        messageText,
        replyToMessageId,
      });
    } catch {
      const ambiguous = await this.store.recordOutcome(actor.workspaceId, dispatchId, actor.userId, {
        state: 'AMBIGUOUS',
        httpStatus: null,
        errorCode: 'SENDER_EXCEPTION',
        errorMessage: 'Unexpected error while invoking Pancake sender; delivery state is unknown',
      });
      throw new HumanOutboundReplyError('PROVIDER_AMBIGUOUS', 502, ambiguous.errorMessage ?? 'Delivery state is ambiguous', ambiguous.id);
    }

    if (providerOutcome.outcome === 'CONFIRMED') {
      const confirmed = await this.store.recordOutcome(actor.workspaceId, dispatchId, actor.userId, {
        state: 'CONFIRMED',
        providerMessageId: providerOutcome.providerMessageId,
        httpStatus: providerOutcome.httpStatus,
        evidence: { endpointStrategy: providerOutcome.endpointStrategy },
      });
      if (this.store.projectConfirmedReply) {
        try {
          await this.store.projectConfirmedReply(actor, confirmed, displayName);
        } catch {
          // Best-effort local read-model projection: confirmed dispatch is already durably recorded.
        }
      }
      return { replayed: false, dispatch: confirmed };
    }

    if (providerOutcome.outcome === 'FAILED') {
      const failed = await this.store.recordOutcome(actor.workspaceId, dispatchId, actor.userId, {
        state: 'FAILED',
        httpStatus: providerOutcome.httpStatus,
        errorCode: providerOutcome.errorCode,
        errorMessage: providerOutcome.errorMessage,
        evidence: { endpointStrategy: providerOutcome.endpointStrategy },
      });
      throw new HumanOutboundReplyError('PROVIDER_REJECTED', 422, failed.errorMessage ?? 'Pancake rejected message', failed.id);
    }

    const ambiguous = await this.store.recordOutcome(actor.workspaceId, dispatchId, actor.userId, {
      state: 'AMBIGUOUS',
      httpStatus: providerOutcome.httpStatus,
      errorCode: providerOutcome.errorCode,
      errorMessage: providerOutcome.errorMessage,
      evidence: { endpointStrategy: providerOutcome.endpointStrategy },
    });
    throw new HumanOutboundReplyError(
      'PROVIDER_AMBIGUOUS',
      502,
      ambiguous.errorMessage ?? 'Pancake delivery status is ambiguous; do not auto-retry',
      ambiguous.id,
    );
  }

  private async resolvePancakeWriteCredential(
    workspaceId: string,
    connectionId: string,
    pageId: string,
  ): Promise<PageAccessTokenBundle> {
    const executionMode = this.resolveExecutionMode();
    try {
      const lease = await this.broker.resolve<PageAccessTokenBundle>({
        workspaceId,
        connectionId,
        connectorId: PANCAKE_CONNECTOR_ID,
        resourceId: pageId,
        capability: 'write',
        executionMode,
        connectionStatus: 'active',
      });
      if (lease.bundle.strategy !== 'page-access-token' || !lease.bundle.pageAccessToken) {
        throw new HumanOutboundReplyError('CREDENTIAL_UNAVAILABLE', 403, 'Pancake credential bundle is incompatible');
      }
      return lease.bundle;
    } catch (error: unknown) {
      if (error instanceof HumanOutboundReplyError) throw error;
      if (error instanceof CredentialBrokerError) {
        if (error.code === 'CREDENTIAL_CAPABILITY_DENIED') {
          throw new HumanOutboundReplyError(
            'OUTBOUND_CONNECTION_WRITE_DISABLED',
            403,
            'This Pancake Page connection is read-only; an admin must explicitly enable outbound write capability',
          );
        }
        throw new HumanOutboundReplyError('CREDENTIAL_UNAVAILABLE', error.status, error.message);
      }
      throw new HumanOutboundReplyError('CREDENTIAL_UNAVAILABLE', 503, 'Unable to resolve Pancake credential');
    }
  }

  private requireAuthenticated(ctx: AuthContext | null): AuthContext {
    if (!ctx || !ctx.workspaceId || !ctx.userId) {
      throw new HumanOutboundReplyError('UNAUTHORIZED', 401, 'Authentication required');
    }
    return ctx;
  }

  private resolveExecutionMode(): Exclude<ProviderExecutionMode, 'disabled'> {
    const mode = this.resolveRuntime().providerExecutionMode;
    if (mode === 'disabled') {
      throw new HumanOutboundReplyError('OUTBOUND_SEND_DISABLED', 403, 'Provider execution mode is disabled');
    }
    return mode;
  }

  private async authorizePancakeConversation(
    actor: AuthContext,
    connectionId: string,
    conversationId: string,
    recordReadAudit = true,
  ) {
    try {
      if (!recordReadAudit && this.sourceIntegration.conversations) {
        const page = await this.sourceIntegration.conversations(actor, {
          connectionId,
          conversationId,
          provider: 'pancake',
          limit: 2,
        });
        const matches = page.items.filter(
          (candidate) =>
            candidate.provider === 'pancake' &&
            candidate.connectionId === connectionId &&
            candidate.conversationId === conversationId,
        );
        if (matches.length === 0) {
          throw new HumanOutboundReplyError('CONVERSATION_NOT_FOUND', 404, 'Pancake conversation not found');
        }
        if (matches.length > 1 || page.nextCursor !== null) {
          throw new HumanOutboundReplyError('OUTBOUND_UNAVAILABLE', 409, 'Conversation scope ambiguous');
        }
        return matches[0]!;
      }
      const { item } = await this.sourceIntegration.protectedConversation(actor, {
        connectionId,
        conversationId,
        provider: 'pancake',
      });
      if (item.provider !== 'pancake' || item.connectionId !== connectionId || item.conversationId !== conversationId) {
        throw new HumanOutboundReplyError('CONVERSATION_NOT_FOUND', 404, 'Pancake conversation not found');
      }
      return item;
    } catch (error: unknown) {
      if (error instanceof HumanOutboundReplyError) throw error;
      if (error instanceof SourceIntegrationError) {
        const mappedCode =
          error.status === 403
            ? 'FORBIDDEN'
            : error.status === 404
              ? 'CONVERSATION_NOT_FOUND'
              : 'OUTBOUND_UNAVAILABLE';
        throw new HumanOutboundReplyError(mappedCode, error.status, error.message);
      }
      throw new HumanOutboundReplyError('OUTBOUND_UNAVAILABLE', 503, 'Unable to verify conversation scope');
    }
  }
}
