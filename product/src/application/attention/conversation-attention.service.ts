/**
 * R4.16.4 Native Conversation Attention — Application Service (`T4164-06` bounded slice).
 *
 * Guardrails:
 *   - ADR-006: enforces existing 4-role matrix (`admin`, `manager`, `sales`, `viewer`),
 *     denies `isDemo === true`, denies `viewer` on all mutations, enforces dual
 *     `originLeadId` + `effectiveLeadId` Lead-scoped read/write authorization, and
 *     enforces current Lead owner requirement on `closeWithHumanReply`.
 *   - ADR-007: gated behind explicit server feature flag (`enabled = false` default).
 *   - ADR-009: command idempotency payloads are canonicalized for keyed `ContentDigester`
 *     (`purpose = "command"`) without exposing raw digests or customer message text.
 *   - OPEN: CE-1 — see ADR-001. Service never mutates `lead.status`, `ownerUserId`, or Handoff.
 */

import type { AuthContext } from '../../ports/auth';
import type { ContentDigester } from '../../ports/content-digester';
import {
  ConversationAttentionError,
  type ArchiveOrReopenAttentionInput,
  type AttentionCommandResult,
  type AttentionLeadAuthorizer,
  type AttentionLockedLeadAuthority,
  type AttentionObligationPage,
  type AttentionObligationPageOptions,
  type AttentionStore,
  type CloseAttentionWithHumanReplyInput,
  type ConfigureAttentionSlaPolicyInput,
  type ObserveAttentionReceiptInput,
  type TimezoneCatalogProbe,
} from '../../ports/conversation-attention';
import {
  ATTENTION_LIFECYCLE_STATES,
  AttentionDomainError,
  assertNoCe1CommercialStateMutation,
  isCalendarValidIsoInstant,
  type AttentionLifecycleState,
  type LeadScope,
} from '../../domain/attention/attention-obligation';
import {
  validateIanaTimezone,
  validatePolicySnapshot,
  type AttentionSlaPolicySnapshot,
} from '../../domain/attention/timezone-policy';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isPrintableToken(v: unknown, maxLen: number): v is string {
  return (
    typeof v === 'string' &&
    v.trim().length > 0 &&
    v.length <= maxLen &&
    !/[\x00-\x1f\x7f]/.test(v)
  );
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(',')}]`;
  const rec = value as Record<string, unknown>;
  const keys = Object.keys(rec)
    .filter((k) => rec[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(rec[k])}`).join(',')}}`;
}

function isUuid(v: unknown): v is string {
  return typeof v === 'string' && UUID_RE.test(v);
}

function assertExactKeys(obj: unknown, expectedSortedKeys: string): Record<string, unknown> {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    throw new ConversationAttentionError('INPUT_INVALID', 400);
  }
  const record = obj as Record<string, unknown>;
  if (Object.keys(record).sort().join(',') !== expectedSortedKeys) {
    throw new ConversationAttentionError('INPUT_INVALID', 400);
  }
  return record;
}

export type LeadReadAuthorizer = (ctx: AuthContext, leadId: string) => Promise<unknown>;

export class ConversationAttentionService {
  constructor(
    private readonly store: AttentionStore,
    private readonly authorizeLeadRead: LeadReadAuthorizer,
    private readonly digester: ContentDigester,
    private readonly timezoneProbe: TimezoneCatalogProbe,
    private readonly enabled = false,
  ) {}

  private gate(ctx: AuthContext): void {
    // ADR-007: fail-closed when feature flag is OFF.
    if (!this.enabled) {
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
   */
  private readonly authorizeScope: AttentionLeadAuthorizer = async (
    ctx: AuthContext,
    leadScope: LeadScope,
    lockedLeads: readonly AttentionLockedLeadAuthority[],
    operation: 'read' | 'close' | 'archive' | 'reopen',
  ): Promise<void> => {
    if (operation !== 'read') {
      this.denyViewerMutation(ctx);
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
    if (
      options.state !== undefined &&
      !(ATTENTION_LIFECYCLE_STATES as readonly string[]).includes(options.state)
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
    const v = assertExactKeys(rawInput, 'connectionId,envelopeId,idempotencyKey,receiptId');
    if (
      !isUuid(v.connectionId) ||
      !isUuid(v.envelopeId) ||
      !isPrintableToken(v.receiptId, 256) ||
      !isPrintableToken(v.idempotencyKey, 128)
    ) {
      throw new ConversationAttentionError('INPUT_INVALID', 400);
    }
    const input: ObserveAttentionReceiptInput = {
      connectionId: v.connectionId,
      receiptId: v.receiptId,
      envelopeId: v.envelopeId,
      idempotencyKey: v.idempotencyKey,
    };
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

    const input: CloseAttentionWithHumanReplyInput = {
      obligationId,
      connectionId: v.connectionId,
      receiptId: v.receiptId,
      envelopeId: v.envelopeId,
      expectedRevision: v.expectedRevision as number,
      idempotencyKey: v.idempotencyKey,
      reason: v.reason,
    };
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
    const input = this.parseArchiveOrReopenInput(obligationId, rawInput);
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
    const input = this.parseArchiveOrReopenInput(obligationId, rawInput);
    const payload = JSON.stringify([
      'attention-reopen',
      input.obligationId,
      input.expectedRevision,
      input.idempotencyKey,
      input.reason,
    ]);
    return this.store.reopenObligation(ctx, input, payload, this.digester, this.authorizeScope);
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
    const v = assertExactKeys(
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
      ].join(','),
    );

    if (
      !Number.isSafeInteger(v.expectedRevision) ||
      (v.expectedRevision as number) < 0 ||
      !isPrintableToken(v.idempotencyKey, 128) ||
      !isPrintableToken(v.reason, 2000) ||
      typeof v.enabled !== 'boolean'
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

  private parseArchiveOrReopenInput(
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
}

export type { AttentionLifecycleState };
