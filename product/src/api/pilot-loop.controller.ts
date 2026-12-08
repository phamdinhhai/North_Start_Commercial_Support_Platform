import { canViewPilotLead, requirePilotLeadAccess } from '../application/pilot/lead-access';
import {
  Controller,
  Get,
  Post,
  Body,
  Headers,
  Param,
  Query,
  HttpCode,
  HttpException,
  HttpStatus,
  UnauthorizedException,
  NotFoundException,
  ForbiddenException,
  Inject,
  Optional,
} from '@nestjs/common';
import { AUTH_CONTEXT_RESOLVER, type AuthContext, type AuthContextResolver, type AuthRequestLike } from '../ports/auth';
import { LEAD_ACCESS_POLICY, type LeadAccessPolicy } from '../ports/rbac';
import { PilotLoopService } from '../application/pilot/pilot-loop.service';
import { PilotDomainError, type ScenarioInput } from '../ports/pilot-loop.types';
import {
  boundaryRejection,
  validateAcceptBody,
  validateAdvanceBody,
  validateCompleteBody,
  validateHandoffBody,
  validateIntakeBody,
  validateOutcomeBody,
  validateRescheduleBody,
  validateUnobservedBody,
  type BoundaryError,
} from './pilot-validation';
import type { LeadId } from '../domain/lead/lead';
import type { PilotQueueQuery, WorkStatus } from '../ports/pilot-loop.types';
import { QUALIFICATION_STORE, type QualificationInput, type QualificationStore } from '../ports/qualification';

/**
 * P0 pilot HTTP surface — education B2C loop (T3-03/T3-04 wiring).
 *
 * - Auth (R-02): MỌI route yêu cầu resolve ctx; unauthenticated non-demo → 401.
 *   Demo (`x-demo-workspace`) là DEMO-ONLY route: demo identity là `demo`/viewer, KHÔNG được
 *   dùng để chọn workspace thật (P1 review) — workspace demo tách biệt, không đọc case thật.
 *   KHÔNG endpoint nào phát token từ email/workspaceId trong body (QA-28; ADR-006).
 * - RBAC (I-09, deny-by-default): workspace mismatch → 404 (invisible, QA-32/AC-03);
 *   lead không assigned cho sales → 403. "Assigned" = owner hiện tại HOẶC người
 *   được bàn giao (recipient) — B xem/nhận gói addressed to them mà KHÔNG cần mở
 *   rộng quyền manager/admin (ADR-006 giữ nguyên owner/recipient mutation policy).
 * - Input (P1-4): MỌI body được validate tại boundary TRƯỚC khi chạm domain → 400
 *   INPUT_INVALID + danh sách field issues (không enum tuỳ tiện, không thiếu field,
 *   không date sai định dạng xuống DB, không raw 500).
 * - Errors: guardrail từ chối = business code + 4xx (không phải raw 500):
 *   EVIDENCE_POINTER_REQUIRED/INFERRED_CANNOT_CLOSE/EXTERNAL_NOT_DECLAREABLE/
 *   NOT_EXTERNAL_EXPECTATION/EVIDENCE_* → 422; WORK_ALREADY_CLOSED,
 *   WORK_ALREADY_COMPLETED, WORK_SUPERSEDED → 409; *_NOT_FOUND → 404; 403.
 * - Persistence: PgPilotStore (durable) ở production; in-memory cho unit tests.
 */

function toRequestLike(headers: Record<string, string | undefined>): AuthRequestLike {
  return { headers };
}

/** Map domain refusal codes to a proper HTTP exception envelope (never raw 500). */
function toHttpException(err: unknown): HttpException {
  if (err instanceof PilotDomainError) {
    // `details` carries machine-readable context — e.g. replacementId for WORK_SUPERSEDED
    // (P1-3) — so a client can retry against the item that is actually live.
    const body = { code: err.code, message: err.message, ...(err.details ? { details: err.details } : {}) };
    return new HttpException(body, err.status);
  }
  if (err instanceof UnauthorizedException || err instanceof NotFoundException || err instanceof ForbiddenException) {
    return err;
  }
  // Already an HTTP-shaped refusal (boundary 400 INPUT_INVALID thrown by `check`) — pass it
  // through untouched, otherwise it would be laundered into a 500 and lose its code/details.
  if (err instanceof HttpException) {
    return err;
  }
  // Unexpected failures are intentionally opaque at the HTTP boundary. Keep the stable
  // machine-readable code/status, but never reflect exception text (it may contain SQL,
  // paths, credentials, or other implementation details).
  return new HttpException({ code: 'INTERNAL', message: 'internal server error' }, HttpStatus.INTERNAL_SERVER_ERROR);
}

/** Validate a request body at the boundary; returns the typed payload or throws 400. */
function check<T>(issues: readonly BoundaryError[], body: T): T {
  if (issues.length > 0) {
    const rejection = boundaryRejection(issues);
    throw new HttpException({ code: rejection.code, message: rejection.message, details: rejection.details }, 400);
  }
  return body;
}

@Controller('pilot')
export class PilotLoopController {
  constructor(
    @Inject(AUTH_CONTEXT_RESOLVER) private readonly auth: AuthContextResolver,
    @Inject(LEAD_ACCESS_POLICY) private readonly rbac: LeadAccessPolicy,
    @Inject(PilotLoopService) private readonly loop: PilotLoopService,
    @Optional() @Inject(QUALIFICATION_STORE) private readonly qualificationStore: QualificationStore | undefined = undefined,
  ) {}

  @Post('scenarios')
  @HttpCode(201)
  async intake(
    @Headers() headers: Record<string, string | undefined>,
    @Body() body: Omit<ScenarioInput, 'workspaceId' | 'ownerUserId'>,
  ) {
    try {
      const ctx = this.mutationCtx(headers);
      check(validateIntakeBody(body), body);
      // Server-derived workspace — body không tự chọn workspace (QA-32, I-09).
      const input: ScenarioInput = {
        ...body,
        workspaceId: ctx.workspaceId,
        ownerUserId: ctx.userId,
        isSynthetic: ctx.isDemo ? true : (body.isSynthetic ?? false),
      };
      const state = await this.loop.ingestScenario(input, (existing) => requirePilotLeadAccess(ctx, existing, this.rbac));
      return { leadId: state.lead.id, status: state.lead.status };
    } catch (err) {
      throw toHttpException(err);
    }
  }

  @Get('queue')
  async queue(
    @Headers() headers: Record<string, string | undefined>,
    @Query() query: { status?: string; dueBefore?: string; dueAfter?: string; ownerUserId?: string; recipientUserId?: string; cursor?: string; limit?: string; classification?: string },
  ) {
    try {
      const ctx = this.authCtx(headers);
      const limit = query.limit === undefined ? undefined : Number(query.limit);
      if (limit !== undefined && (!Number.isInteger(limit) || limit < 1 || limit > 100)) {
        throw new HttpException({ code: 'INPUT_INVALID', message: 'limit must be an integer from 1 to 100' }, 400);
      }
      const statuses: WorkStatus[] = ['proposed', 'accepted', 'open', 'completed', 'cancelled', 'rescheduled', 'awaiting-external'];
      if (query.status !== undefined && !statuses.includes(query.status as WorkStatus)) {
        throw new HttpException({ code: 'INPUT_INVALID', message: 'status is invalid' }, 400);
      }
      if(query.classification !== undefined && !['real','synthetic','all'].includes(query.classification)) throw new HttpException({code:'INPUT_INVALID',message:'classification is invalid'},400);
      const page = await this.loop.queue({
        classification: query.classification as 'real'|'synthetic'|'all'|undefined,
        workspaceId: ctx.workspaceId, actorId: ctx.userId, actorRole: ctx.role,
        ...(query.status !== undefined && { status: query.status as WorkStatus }),
        ...(query.dueBefore !== undefined && { dueBefore: query.dueBefore }),
        ...(query.dueAfter !== undefined && { dueAfter: query.dueAfter }),
        ...(query.ownerUserId !== undefined && { ownerUserId: query.ownerUserId }),
        ...(query.recipientUserId !== undefined && { recipientUserId: query.recipientUserId }),
        ...(query.cursor !== undefined && { cursor: query.cursor }),
        ...(limit !== undefined && { limit }),
      });
      return page;
    } catch (err) { throw toHttpException(err); }
  }

  @Get('leads/:leadId')
  async getLead(@Headers() headers: Record<string, string | undefined>, @Param('leadId') leadId: string) {
    try {
      const ctx = this.authCtx(headers);
      this.checkLeadId(leadId);
      return await this.authorizedView(ctx, leadId);
    } catch (err) {
      throw toHttpException(err);
    }
  }

  @Get('leads/:leadId/qualification')
  async qualification(@Headers() headers: Record<string, string | undefined>, @Param('leadId') leadId: string) {
    try {
      const ctx = this.authCtx(headers);
      this.checkLeadId(leadId);
      await this.authorizedView(ctx, leadId);
      if (!this.qualificationStore) throw new HttpException({ code: 'QUALIFICATION_UNAVAILABLE' }, 503);
      return { item: await this.qualificationStore.latest(ctx.workspaceId, leadId), completeness: 'UNKNOWN' as const };
    } catch (err) { throw toHttpException(err); }
  }

  @Post('leads/:leadId/qualification')
  async qualificationDecision(
    @Headers() headers: Record<string, string | undefined>, @Param('leadId') leadId: string, @Body() body: unknown,
  ) {
    try {
      const ctx = this.mutationCtx(headers);
      this.checkLeadId(leadId);
      const state = await this.authorizedView(ctx, leadId);
      if (!this.qualificationStore) throw new HttpException({ code: 'QUALIFICATION_UNAVAILABLE' }, 503);
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpException({ code: 'INPUT_INVALID' }, 400);
      const value = body as Record<string, unknown>;
      const allowed = ['nativeObservationId','providerLeadId','sourceEvidenceRef','contactKind','contactValue','contactValidity','requirements','decision','expectedLeadVersion','idempotencyKey'];
      if (!Object.keys(value).every(key => allowed.includes(key)) ||
          !['nativeObservationId','providerLeadId','sourceEvidenceRef','contactKind','contactValidity','decision','expectedLeadVersion','idempotencyKey'].every(key => key in value) ||
          typeof value.nativeObservationId !== 'string' || value.nativeObservationId.length < 1 || value.nativeObservationId.length > 256 ||
          typeof value.providerLeadId !== 'string' || value.providerLeadId.length < 1 || value.providerLeadId.length > 256 ||
          typeof value.sourceEvidenceRef !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu.test(value.sourceEvidenceRef) ||
          typeof value.contactKind !== 'string' || !['phone','email','unknown'].includes(value.contactKind) ||
          typeof value.contactValidity !== 'string' || !['valid','invalid','unknown'].includes(value.contactValidity) ||
          typeof value.decision !== 'string' || !['qualified','rejected','deferred'].includes(value.decision) || !Number.isSafeInteger(value.expectedLeadVersion) ||
          value.expectedLeadVersion !== state.version || typeof value.idempotencyKey !== 'string' || value.idempotencyKey.length < 1 || value.idempotencyKey.length > 256 ||
          (value.contactKind === 'unknown' ? value.contactValue !== undefined : typeof value.contactValue !== 'string' || value.contactValue.length < 1 || value.contactValue.length > 320 || !value.contactValue.trim()) ||
          (value.contactKind === 'unknown' && value.contactValidity !== 'unknown') ||
          (value.requirements !== undefined && (typeof value.requirements !== 'string' || value.requirements.length > 2000))) {
        throw new HttpException({ code: 'INPUT_INVALID' }, 400);
      }
      const record = await this.qualificationStore.record(ctx.workspaceId, leadId, ctx.userId, value as unknown as QualificationInput);
      return { record, leadVersion: state.version, association: 'EXPLICIT_EXISTING_LEAD' as const };
    } catch (err) { throw toHttpException(err); }
  }

  @Post('leads/:leadId/handoff')
  async handoff(
    @Headers() headers: Record<string, string | undefined>,
    @Param('leadId') leadId: string,
    @Body()
    body: {
      context: string;
      proposedAction: string;
      responsibleParty: 'internal' | 'external';
      origin: 'explicit-request' | 'explicit-commitment' | 'policy-sla' | 'inferred';
      recipientUserId: string;
      dueAt?: string;
      evidenceRef?: string;
    },
  ) {
    try {
      const ctx = this.mutationCtx(headers);
      check(validateHandoffBody(body), body);
      this.checkLeadId(leadId);
      await this.authorizedView(ctx, leadId); // 404/403 trước khi mutate
      const state = await this.loop.handoffToSales(leadId as LeadId, { ...body, actor: ctx.userId });
      return { workItemId: state.workItems[state.workItems.length - 1]?.id, leadStatus: state.lead.status, recipient: state.handoffRecipient };
    } catch (err) {
      throw toHttpException(err);
    }
  }

  @Post('leads/:leadId/accept')
  async accept(
    @Headers() headers: Record<string, string | undefined>,
    @Param('leadId') leadId: string,
    @Body() body: { workId: string; reason: string },
  ) {
    try {
      const ctx = this.mutationCtx(headers);
      check(validateAcceptBody(body), body);
      this.checkLeadId(leadId);
      await this.authorizedView(ctx, leadId);
      const state = await this.loop.salesAccept(leadId as LeadId, { workId: body.workId, actor: ctx.userId, reason: body.reason });
      return { leadStatus: state.lead.status, workStatus: state.workItems.find((w) => w.id === body.workId)?.status, owner: state.ownerUserId };
    } catch (err) {
      throw toHttpException(err);
    }
  }

  @Post('leads/:leadId/advance')
  @HttpCode(200)
  async advance(
    @Headers() headers: Record<string, string | undefined>,
    @Param('leadId') leadId: string,
    @Body() body: { to: 'Contacting' | 'Follow-up' | 'FollowUp'; reason: string },
  ) {
    try {
      const ctx = this.mutationCtx(headers);
      check(validateAdvanceBody(body), body);
      this.checkLeadId(leadId);
      await this.authorizedView(ctx, leadId);
      const normalizedTo: 'Contacting' | 'Follow-up' = body.to === 'FollowUp' ? 'Follow-up' : body.to;
      const state = await this.loop.advance(leadId as LeadId, { to: normalizedTo, actor: ctx.userId, reason: body.reason });
      return { leadStatus: state.lead.status };
    } catch (err) {
      throw toHttpException(err);
    }
  }

  @Post('leads/:leadId/complete')
  @HttpCode(200)
  async complete(
    @Headers() headers: Record<string, string | undefined>,
    @Param('leadId') leadId: string,
    @Body() body: { workId: string; evidence: 'observed' | 'declared' | 'inferred' | 'absent' | 'conflicted'; evidenceRef?: string; occurredAt?: string; reason?: string; declaration?: string; confirmed?: boolean },
  ) {
    try {
      const ctx = this.mutationCtx(headers);
      check(validateCompleteBody(body), body);
      this.checkLeadId(leadId);
      await this.authorizedView(ctx, leadId);
      const state = await this.loop.completeWork(leadId as LeadId, { ...body, actor: ctx.userId });
      const w = state.workItems.find((x) => x.id === body.workId);
      return { workStatus: w?.status, evidence: w?.completionEvidence, occurredAt: w?.occurredAt, evidenceRef: w?.evidenceRef, declaration: w?.declaration, confirmed: w?.confirmed };
    } catch (err) {
      throw toHttpException(err);
    }
  }

  @Post('leads/:leadId/reschedule')
  @HttpCode(200)
  async reschedule(
    @Headers() headers: Record<string, string | undefined>,
    @Param('leadId') leadId: string,
    @Body() body: { workId: string; newDueAt: string; reason: string },
  ) {
    try {
      const ctx = this.mutationCtx(headers);
      check(validateRescheduleBody(body), body);
      this.checkLeadId(leadId);
      await this.authorizedView(ctx, leadId);
      const state = await this.loop.rescheduleWork(leadId as LeadId, { ...body, actor: ctx.userId });
      // P1-3: the old ID is now superseded — return the live successor so the caller (and the
      // UI) never keeps operating on the dead ID.
      const superseded = state.workItems.find((w) => w.id === body.workId);
      const replacement = state.workItems.find((w) => w.supersedesWorkId === body.workId);
      return {
        leadStatus: state.lead.status,
        workCount: state.workItems.length,
        supersededWorkId: superseded?.id ?? body.workId,
        supersededStatus: superseded?.status,
        replacementId: replacement?.id,
        replacementStatus: replacement?.status,
        dueAt: replacement?.dueAt,
      };
    } catch (err) {
      throw toHttpException(err);
    }
  }

  @Post('leads/:leadId/unobserved')
  @HttpCode(200)
  async unobserved(
    @Headers() headers: Record<string, string | undefined>,
    @Param('leadId') leadId: string,
    @Body() body: { workId: string },
  ) {
    try {
      const ctx = this.mutationCtx(headers);
      check(validateUnobservedBody(body), body);
      this.checkLeadId(leadId);
      await this.authorizedView(ctx, leadId);
      const state = await this.loop.markExternalUnobserved(leadId as LeadId, { workId: body.workId, actor: ctx.userId });
      const w = state.workItems.find((x) => x.id === body.workId);
      return { workStatus: w?.status, evidence: w?.completionEvidence };
    } catch (err) {
      throw toHttpException(err);
    }
  }

  @Post('leads/:leadId/outcome')
  async outcome(
    @Headers() headers: Record<string, string | undefined>,
    @Param('leadId') leadId: string,
    @Body() body: { value: 'Won' | 'Lost' | 'Unknown'; reason?: string },
  ) {
    try {
      const ctx = this.mutationCtx(headers);
      check(validateOutcomeBody(body), body);
      this.checkLeadId(leadId);
      await this.authorizedView(ctx, leadId);
      const state = await this.loop.recordOutcome(leadId as LeadId, { value: body.value, actor: ctx.userId, reason: body.reason });
      return { leadStatus: state.lead.status, assertionStatus: state.outcomes[state.outcomes.length - 1]?.assertionStatus };
    } catch (err) {
      throw toHttpException(err);
    }
  }

  @Get('leads/:leadId/audit')
  async auditHistory(@Headers() headers: Record<string, string | undefined>, @Param('leadId') leadId: string) {
    try {
      const ctx = this.authCtx(headers);
      this.checkLeadId(leadId);
      await this.authorizedView(ctx, leadId);
      const history = await this.loop.auditHistory(leadId as LeadId);
      return {
        history,
        metadata: {
          trust: 'recorded' as const,
          provenance: 'audit_record' as const,
          unknown: ['business_truth', 'runtime_causality'] as const,
        },
      };
    } catch (err) {
      throw toHttpException(err);
    }
  }

  /**
   * P1-4: a route parameter is an input too. `leadId` is used in `WHERE id = $1::uuid`, so a
   * non-UUID value used to reach Postgres and return a raw 500; it is refused as 400 here.
   */
  private checkLeadId(leadId: string): void {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(leadId ?? '')) {
      throw new HttpException({ code: 'INPUT_INVALID', message: 'leadId must be a UUID', details: { issues: [{ field: 'leadId', code: 'REQUIRED', message: 'leadId must be a UUID' }] } }, 400);
    }
  }

  /** ADR-006: viewer/demo are read-only; capability never overrides lead scope or work policy. */
  private mutationCtx(headers: Record<string, string | undefined>): AuthContext {
    const ctx = this.authCtx(headers);
    if (ctx.isDemo || !['admin', 'manager', 'sales'].includes(ctx.role)) {
      throw new ForbiddenException('forbidden');
    }
    return ctx;
  }

  /** R-02: reject unauthenticated non-demo; demo header = demo route pass. */
  private authCtx(headers: Record<string, string | undefined>): AuthContext {
    const ctx = this.auth.resolve(toRequestLike(headers));
    if (!ctx) throw new UnauthorizedException('unauthenticated');
    return ctx;
  }

  /**
   * I-09/R-03 + QA-32/AC-03: cross-workspace → 404 (invisible);
   * right workspace but neither owner NOR handoff recipient → 403.
   * Recipient access là lead-scoped cho đúng gói được bàn giao tới họ (ADR-006).
   */
  private async authorizedView(ctx: AuthContext, leadId: string) {
    const state = await this.loop.get(leadId as LeadId);
    if (!state || state.lead.workspaceId !== ctx.workspaceId) throw new NotFoundException('lead not found');
    if (!canViewPilotLead(ctx, state, this.rbac)) throw new ForbiddenException('forbidden');
    return {
      version: state.version,
      isSynthetic: state.envelope?.isSynthetic ?? null,
      currentContext: state.contextRevisions?.at(-1)?.text ?? state.handoff?.context ?? null,
      lead: { id: state.lead.id, status: state.lead.status, workspaceId: state.lead.workspaceId, displayName: state.lead.displayName, owner: state.ownerUserId, handoffRecipient: state.handoffRecipient },
      sourceEnvelopeId: state.sourceEnvelopeId,
      handoff: state.handoff ? { id: state.handoff.id, context: state.handoff.context, evidenceRefs: state.handoff.evidenceRefs } : undefined,
      workItems: state.workItems.map((w) => ({
        id: w.id,
        action: w.action,
        responsibleParty: w.responsibleParty,
        origin: w.origin,
        status: w.status,
        completionEvidence: w.completionEvidence,
        occurredAt: w.occurredAt,
        dueAt: w.dueAt,
        actor: w.actor,
        recordedAt: w.recordedAt, supersedesWorkId: w.supersedesWorkId, evidenceRef:w.evidenceRef, declaration:w.declaration, confirmed:w.confirmed, reason:w.reason,
        isSynthetic: state.envelope?.isSynthetic ?? null,
      })),
      outcomes: state.outcomes.map((o) => ({ id: o.id, value: o.value, assertionStatus: o.assertionStatus, acquisitionMode:o.acquisitionMode, actor:o.actor, timestamp:o.timestamp, reason:o.reason, supersedesOutcomeId:o.supersedesOutcomeId, isSynthetic:state.envelope?.isSynthetic ?? null })),
    };
  }
}
