/**
 * R4.16.4 Native Conversation Attention — Application Service (`T4164-06` bounded slice).
 *
 * Guardrails:
 *   - ADR-006: enforces existing 4-role matrix (`admin`, `manager`, `sales`, `viewer`),
 *     denies `isDemo === true`, denies `viewer` on all mutations, enforces dual
 *     `originLeadId` + `effectiveLeadId` Lead-scoped read/write authorization, enforces
 *     current Lead owner requirement on `closeWithHumanReply`, and restricts
 *     `resolveReconciliation` strictly to `admin`/`manager`.
 *   - ADR-007: gated behind explicit server feature flag (`enabled = false` default).
 *   - ADR-009: command idempotency payloads are canonicalized for keyed `ContentDigester`
 *     (`purpose = "command"`) without exposing raw digests or customer message text.
 *   - ADR-011 (CE-1). Service never mutates `lead.status`, `ownerUserId`, or Handoff.
 */

import type { AuthContext } from '../../ports/auth';
import type { ContentDigester } from '../../ports/content-digester';
import {
  ConversationAttentionError,
  type AttentionCommandResult,
  type AttentionLeadAuthorizer,
  type AttentionLockedLeadAuthority,
  type AttentionObligationPage,
  type AttentionObligationPageOptions,
  type AttentionStore,
  type ConfigureAttentionSlaPolicyInput,
  type TimezoneCatalogProbe,
} from '../../ports/conversation-attention';
import {
  AttentionDomainError,
  isCalendarValidIsoInstant,
  type AttentionLifecycleState,
  type LeadScope,
} from '../../domain/attention/attention-obligation';
import {
  validateIanaTimezone,
  validatePolicySnapshot,
  type AttentionSlaPolicySnapshot,
} from '../../domain/attention/timezone-policy';
import {
  assertAllowedKeys,
  canonicalJson,
  isPrintableToken,
  isUuid,
  parseArchiveOrReopenInput,
  parseCloseWithHumanReplyInput,
  parseObserveReceiptInput,
  parseResolveReconciliationInput,
  validateListObligationsOptions,
} from './conversation-attention.validation';

export type LeadReadAuthorizer = (ctx: AuthContext, leadId: string) => Promise<unknown>;

export class ConversationAttentionService {
  constructor(
    private readonly store: AttentionStore,
    private readonly authorizeLeadRead: LeadReadAuthorizer,
    private readonly digester: ContentDigester,
    private readonly timezoneProbe: TimezoneCatalogProbe,
    private readonly enabled: boolean | ((workspaceId: string) => boolean) = false,
  ) {}

  private gate(ctx: AuthContext): void {
    // ADR-007: fail-closed when feature flag is OFF.
    if (typeof this.enabled === 'function' ? !this.enabled(ctx?.workspaceId) : !this.enabled) {
      throw new ConversationAttentionError('ATTENTION_DISABLED', 404);
    }
    if (!ctx || !ctx.userId || !ctx.workspaceId) {
      throw new ConversationAttentionError('UNAUTHORIZED', 401);
    }
    // ADR-006: demo context denied on source-integration / attention boundaries.
    if (ctx.isDemo) {
      throw new ConversationAttentionError('AUTHZ_DENIED', 403);
    }
  }

  private denyViewerMutation(ctx: AuthContext): void {
    if (ctx.role === 'viewer') {
      throw new ConversationAttentionError('AUTHZ_DENIED', 403);
    }
  }

  /**
   * Dual origin + effective Lead RBAC check (`ADR-006`, `I-09`, `NCB-REJ-01`).
   * - Unlinked conversation scope is visible/mutable to admin/manager only.
   * - `sales`/`viewer` must hold read access on BOTH `effectiveLeadId` and `originLeadId`
   *   when linked.
   * - `close` requires current `ownerUserId === ctx.userId` on `effectiveLeadId` across
   *   `sales`, `manager`, and `admin` (strict `requireOwner` per plan 02-rbac-evidence-and-audit).
   * - `archive` / `reopen` allow workspace `admin`/`manager` or current `ownerUserId` (`sales`).
   * - `resolve_reconciliation` allows workspace `admin`/`manager` ONLY (never `sales` or `viewer`).
   */
  private readonly authorizeScope: AttentionLeadAuthorizer = async (
    ctx: AuthContext,
    leadScope: LeadScope,
    lockedLeads: readonly AttentionLockedLeadAuthority[],
    operation: 'read' | 'close' | 'archive' | 'reopen' | 'resolve_reconciliation',
  ): Promise<void> => {
    if (operation !== 'read') {
      this.denyViewerMutation(ctx);
    }
    if (operation === 'resolve_reconciliation' && ctx.role !== 'admin' && ctx.role !== 'manager') {
      throw new ConversationAttentionError('AUTHZ_DENIED', 403);
    }

    if (leadScope.kind === 'unlinked_conversation' || leadScope.effectiveLeadId === null) {
      if (ctx.role !== 'admin' && ctx.role !== 'manager') {
        throw new ConversationAttentionError('AUTHZ_DENIED', 403);
      }
      if (operation === 'close') {
        // Unlinked conversations have no Lead owner to prove Lead-scoped close authority.
        if (ctx.role !== 'admin') {
          throw new ConversationAttentionError('AUTHZ_DENIED', 403);
        }
      }
      return;
    }

    const effectiveLocked = lockedLeads.find((l) => l.leadId === leadScope.effectiveLeadId);
    if (!effectiveLocked || effectiveLocked.workspaceId !== ctx.workspaceId) {
      // Cross-workspace invisibility: return 404 SCOPE_NOT_FOUND, never 403.
      throw new ConversationAttentionError('SCOPE_NOT_FOUND', 404);
    }

    if (leadScope.originLeadId !== null && leadScope.originLeadId !== leadScope.effectiveLeadId) {
      const originLocked = lockedLeads.find((l) => l.leadId === leadScope.originLeadId);
      if (!originLocked || originLocked.workspaceId !== ctx.workspaceId) {
        throw new ConversationAttentionError('SCOPE_NOT_FOUND', 404);
      }
    }

    // Dual origin + effective Lead access check for sales/viewer (and defense-in-depth).
    if (ctx.role === 'sales' || ctx.role === 'viewer') {
      const requiredLeadIds = new Set<string>([leadScope.effectiveLeadId]);
      if (leadScope.originLeadId) requiredLeadIds.add(leadScope.originLeadId);
      for (const id of requiredLeadIds) {
        try {
          await this.authorizeLeadRead(ctx, id);
        } catch {
          throw new ConversationAttentionError('AUTHZ_DENIED', 403);
        }
      }
    }

    if (operation === 'close') {
      // Plan 02 §1: Close obligation with human reply receipt requires current Lead owner.
      if (effectiveLocked.ownerUserId !== ctx.userId) {
        throw new ConversationAttentionError('AUTHZ_DENIED', 403);
      }
    } else if (operation === 'archive' || operation === 'reopen') {
      if (ctx.role === 'sales' && effectiveLocked.ownerUserId !== ctx.userId) {
        throw new ConversationAttentionError('AUTHZ_DENIED', 403);
      }
    }
  };

  async listObligations(
    ctx: AuthContext,
    options: AttentionObligationPageOptions = {},
  ): Promise<AttentionObligationPage> {
    this.gate(ctx);
    validateListObligationsOptions(options);
    return this.store.listObligations(ctx, options);
  }

  async listLeadObligations(
    ctx: AuthContext,
    leadId: string,
    options: { readonly includeHistory?: boolean; readonly asOfIso?: string } = {},
  ) {
    this.gate(ctx);
    if (!isUuid(leadId)) {
      throw new ConversationAttentionError('INPUT_INVALID', 400);
    }
    if (
      options.asOfIso !== undefined &&
      (typeof options.asOfIso !== 'string' || !isCalendarValidIsoInstant(options.asOfIso))
    ) {
      throw new ConversationAttentionError('INPUT_INVALID', 400);
    }
    try {
      await this.authorizeLeadRead(ctx, leadId);
    } catch (err) {
      const status = (err as { status?: number })?.status;
      if (status === 404) {
        throw new ConversationAttentionError('SCOPE_NOT_FOUND', 404);
      }
      throw new ConversationAttentionError('AUTHZ_DENIED', 403);
    }
    return this.store.listLeadObligations(ctx, leadId, options);
  }

  async observeReceipt(ctx: AuthContext, rawInput: unknown): Promise<AttentionCommandResult> {
    this.gate(ctx);
    if (ctx.role !== 'admin') {
      throw new ConversationAttentionError('AUTHZ_DENIED', 403);
    }
    const input = parseObserveReceiptInput(rawInput);
    const payload = JSON.stringify([
      'attention-observe',
      input.connectionId,
      input.receiptId,
      input.envelopeId,
      input.idempotencyKey,
    ]);
    return this.store.observeReceipt(ctx, input, payload, this.digester);
  }

  async closeWithHumanReply(
    ctx: AuthContext,
    obligationId: string,
    rawInput: unknown,
  ): Promise<AttentionCommandResult> {
    this.gate(ctx);
    this.denyViewerMutation(ctx);
    const input = parseCloseWithHumanReplyInput(obligationId, rawInput);
    const payload = JSON.stringify([
      'attention-close',
      input.obligationId,
      input.connectionId,
      input.receiptId,
      input.envelopeId,
      input.expectedRevision,
      input.idempotencyKey,
      input.reason,
    ]);
    return this.store.closeWithHumanReply(ctx, input, payload, this.digester, this.authorizeScope);
  }

  async archiveObligation(
    ctx: AuthContext,
    obligationId: string,
    rawInput: unknown,
  ): Promise<AttentionCommandResult> {
    this.gate(ctx);
    this.denyViewerMutation(ctx);
    const input = parseArchiveOrReopenInput(obligationId, rawInput);
    const payload = JSON.stringify([
      'attention-archive',
      input.obligationId,
      input.expectedRevision,
      input.idempotencyKey,
      input.reason,
    ]);
    return this.store.archiveObligation(ctx, input, payload, this.digester, this.authorizeScope);
  }

  async reopenObligation(
    ctx: AuthContext,
    obligationId: string,
    rawInput: unknown,
  ): Promise<AttentionCommandResult> {
    this.gate(ctx);
    this.denyViewerMutation(ctx);
    const input = parseArchiveOrReopenInput(obligationId, rawInput);
    const payload = JSON.stringify([
      'attention-reopen',
      input.obligationId,
      input.expectedRevision,
      input.idempotencyKey,
      input.reason,
    ]);
    return this.store.reopenObligation(ctx, input, payload, this.digester, this.authorizeScope);
  }

  async resolveReconciliation(
    ctx: AuthContext,
    obligationId: string,
    rawInput: unknown,
  ): Promise<AttentionCommandResult> {
    this.gate(ctx);
    if (ctx.role !== 'admin' && ctx.role !== 'manager') {
      throw new ConversationAttentionError('AUTHZ_DENIED', 403);
    }
    const input = parseResolveReconciliationInput(obligationId, rawInput);
    const payload = JSON.stringify([
      'attention-resolve-reconciliation',
      input.obligationId,
      input.disposition,
      input.reconciliationEventId,
      input.expectedRevision,
      input.idempotencyKey,
      input.reason,
    ]);
    return this.store.resolveReconciliation(ctx, input, payload, this.digester, this.authorizeScope);
  }

  async getPolicy(ctx: AuthContext): Promise<{
    readonly active: AttentionSlaPolicySnapshot | null;
    readonly ownerPolicyStatus: 'CONFIGURED' | 'UNCONFIGURED_UNKNOWN';
  }> {
    this.gate(ctx);
    const active = await this.store.getActivePolicy(ctx.workspaceId);
    return {
      active,
      ownerPolicyStatus: active ? 'CONFIGURED' : 'UNCONFIGURED_UNKNOWN',
    };
  }

  async configurePolicy(
    ctx: AuthContext,
    rawInput: unknown,
  ): Promise<AttentionSlaPolicySnapshot> {
    this.gate(ctx);
    if (ctx.role !== 'admin') {
      throw new ConversationAttentionError('AUTHZ_DENIED', 403);
    }
    const v = assertAllowedKeys(
      rawInput,
      [
        'archivePolicy',
        'breachWarningRatioPercent',
        'clockMode',
        'dstAmbiguityPolicy',
        'enabled',
        'expectedRevision',
        'firstResponseTargetSeconds',
        'holidayOverrides',
        'ianaTimezone',
        'idempotencyKey',
        'nextResponseMode',
        'nextResponseTargetSeconds',
        'reason',
        'revisionStrategy',
        'weeklySchedule',
      ],
      ['breachWarningElapsedSeconds'],
    );

    if (
      !Number.isSafeInteger(v.expectedRevision) ||
      (v.expectedRevision as number) < 0 ||
      !isPrintableToken(v.idempotencyKey, 128) ||
      !isPrintableToken(v.reason, 2000) ||
      typeof v.enabled !== 'boolean' ||
      (v.breachWarningElapsedSeconds !== undefined &&
        v.breachWarningElapsedSeconds !== null &&
        typeof v.breachWarningElapsedSeconds !== 'number')
    ) {
      throw new ConversationAttentionError('INPUT_INVALID', 400);
    }

    const tzCheck = validateIanaTimezone(v.ianaTimezone);
    if (!tzCheck.valid) {
      throw new ConversationAttentionError('POLICY_UNKNOWN', 422, tzCheck.reason);
    }
    const pgHasTz = await this.timezoneProbe.hasTimezone(tzCheck.timezone);
    if (!pgHasTz) {
      throw new ConversationAttentionError('POLICY_UNKNOWN', 422, 'PG_TIMEZONE_CATALOG_MISSING');
    }

    const input = v as unknown as ConfigureAttentionSlaPolicyInput;
    try {
      validatePolicySnapshot({
        snapshotId: 'validation-preview',
        policyId: 'validation-preview',
        workspaceId: ctx.workspaceId,
        policyRevision: (input.expectedRevision ?? 0) + 1,
        enabled: input.enabled,
        clockMode: input.clockMode,
        revisionStrategy: input.revisionStrategy,
        dstAmbiguityPolicy: input.dstAmbiguityPolicy,
        archivePolicy: input.archivePolicy,
        nextResponseMode: input.nextResponseMode,
        firstResponseTargetSeconds: input.firstResponseTargetSeconds,
        nextResponseTargetSeconds: input.nextResponseTargetSeconds,
        breachWarningRatioPercent: input.breachWarningRatioPercent,
        breachWarningElapsedSeconds: input.breachWarningElapsedSeconds ?? null,
        ianaTimezone: input.ianaTimezone,
        weeklySchedule: input.weeklySchedule,
        holidayOverrides: input.holidayOverrides,
      });
    } catch (err) {
      if (err instanceof AttentionDomainError) {
        throw new ConversationAttentionError('POLICY_UNKNOWN', 422, err.message);
      }
      throw err;
    }

    const payload = canonicalJson(['attention-policy', input]);
    return this.store.configurePolicy(ctx, input, payload, this.digester);
  }
}

export type { AttentionLifecycleState };
