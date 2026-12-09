import { Body, Controller, Get, Header, Headers, HttpException, Inject, Param, Post } from '@nestjs/common';
import { IntegrationIntake } from '../application/integration/intake';
import { AUTH_CONTEXT_RESOLVER, type AuthContextResolver } from '../ports/auth';
import { META_OBSERVATION_ADMISSION_STORE, type MetaObservationAdmissionStore } from '../ports/meta-observation-admission';
import { PilotDomainError } from '../ports/pilot-loop.types';
import { PilotClosureService } from '../application/pilot/pilot-closure.service';
import { IntegrationError } from '../ports/integration';
import { QUALIFICATION_STORE, type QualificationStore } from '../ports/qualification';

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu;

@Controller('pilot/meta-observation-admissions')
export class MetaObservationAdmissionController {
  constructor(@Inject(AUTH_CONTEXT_RESOLVER) private readonly auth: AuthContextResolver,
    @Inject(IntegrationIntake) private readonly intake: IntegrationIntake,
    @Inject(META_OBSERVATION_ADMISSION_STORE) private readonly admissions: MetaObservationAdmissionStore,
    @Inject(PilotClosureService) private readonly leads: PilotClosureService,
    @Inject(QUALIFICATION_STORE) private readonly qualifications: QualificationStore) {}

  @Get('observations')
  async observations(@Headers() headers: Record<string, string | undefined>) {
    const ctx = this.auth.resolve({ headers });
    if (!ctx || ctx.isDemo || !['admin', 'manager', 'sales'].includes(ctx.role)) throw new HttpException({ code: 'FORBIDDEN' }, 403);
    if (process.env.DEPLOYMENT_MODE !== 'test' || process.env.NODE_ENV !== 'test' || !process.env.NS_J02_META_REVIEW_TOKEN) throw new HttpException({ code: 'META_ADMISSION_DISABLED' }, 404);
    const grant = 'Bearer ' + process.env.NS_J02_META_REVIEW_TOKEN;
    const formId = process.env.NS_J02_META_FORM_ID;
    if (!formId) throw new HttpException({ code: 'META_ADMISSION_DISABLED' }, 404);
    const page = await this.intake.listMetaLeadQualifications(grant, formId);
    if (page.workspaceId !== ctx.workspaceId) throw new HttpException({ code: 'EVIDENCE_NOT_RELATED' }, 422);
    return { formId, items: page.items.map(item => ({ ...item, formId })), completeness: page.completeness };
  }

  @Post()
  async admit(@Headers() headers: Record<string, string | undefined>, @Body() body: unknown) {
    try {
      const ctx = this.auth.resolve({ headers });
      if (!ctx || ctx.isDemo || !['admin', 'manager', 'sales'].includes(ctx.role)) throw new HttpException({ code: 'FORBIDDEN' }, 403);
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpException({ code: 'INPUT_INVALID' }, 400);
      const value = body as Record<string, unknown>;
      const required = ['formId','nativeLeadId','receiptId','leadId','expectedLeadVersion','idempotencyKey'];
      if (!required.every(key => key in value) || Object.keys(value).some(key => !required.includes(key)) ||
        typeof value.formId !== 'string' || !/^[1-9]\d{0,19}$/u.test(value.formId) ||
        typeof value.nativeLeadId !== 'string' || !/^[1-9]\d{0,19}$/u.test(value.nativeLeadId) ||
        typeof value.receiptId !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu.test(value.receiptId) ||
        typeof value.leadId !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu.test(value.leadId) ||
        !Number.isSafeInteger(value.expectedLeadVersion) || typeof value.idempotencyKey !== 'string' || value.idempotencyKey.length < 1 || value.idempotencyKey.length > 256) {
        throw new HttpException({ code: 'INPUT_INVALID' }, 400);
      }
      if (process.env.DEPLOYMENT_MODE !== 'test' || process.env.NODE_ENV !== 'test' || !process.env.NS_J02_META_REVIEW_TOKEN) throw new HttpException({ code: 'META_ADMISSION_DISABLED' }, 404);
      const providerGrant = 'Bearer ' + process.env.NS_J02_META_REVIEW_TOKEN;
      const observation = await this.intake.readMetaLeadQualification(providerGrant, value.formId, value.nativeLeadId);
      const resolved = await this.intake.resolveMetaLeadSyntheticContact(providerGrant, value.formId, value.nativeLeadId, value.receiptId);
      if (resolved.provenance.workspaceId !== ctx.workspaceId || resolved.provenance.nativeObservationId !== observation.nativeObservationId) throw new HttpException({ code: 'EVIDENCE_NOT_RELATED' }, 422);
      const record = await this.admissions.admit(ctx.userId, {
        workspaceId: ctx.workspaceId, leadId: value.leadId, nativeObservationId: resolved.provenance.nativeObservationId,
        providerLeadId: value.nativeLeadId, receiptId: value.receiptId, pageId: resolved.provenance.pageId, formId: value.formId,
        sourceCapturedAt: observation.createdAt, observedAt: observation.firstSeenAt, expectedLeadVersion: value.expectedLeadVersion as number,
        idempotencyKey: value.idempotencyKey,
      });
      return { record, contactKind: resolved.kind, contactProvenance: resolved.provenance };
    } catch (error) {
      if (error instanceof HttpException) throw error;
      if (error instanceof PilotDomainError) throw new HttpException({ code: error.code, message: error.message }, error.status);
      throw new HttpException({ code: 'META_ADMISSION_UNAVAILABLE' }, 503);
    }
  }

  @Get('observations/:nativeLeadId')
  @Header('Cache-Control', 'no-store')
  async review(@Headers() headers: Record<string, string | undefined>, @Param('nativeLeadId') nativeLeadId: string) {
    const ctx = this.auth.resolve({ headers });
    if (!ctx || ctx.isDemo || !['admin', 'manager'].includes(ctx.role)) throw new HttpException({ code: 'FORBIDDEN' }, 403);
    const { DEPLOYMENT_MODE, NODE_ENV, NS_J02_META_REVIEW_TOKEN: token, NS_J02_META_FORM_ID: formId } = process.env;
    if (DEPLOYMENT_MODE !== 'test' || NODE_ENV !== 'test' || !token || !formId) {
      throw new HttpException({ code: 'META_ADMISSION_DISABLED' }, 404);
    }
    if (!/^[1-9]\d{0,19}$/u.test(nativeLeadId)) throw new HttpException({ code: 'INPUT_INVALID' }, 400);
    try {
      const item = await this.intake.readMetaLeadQualification('Bearer ' + token, formId, nativeLeadId, ctx.workspaceId);
      if (item.workspaceId !== ctx.workspaceId || item.formId !== formId || item.leadId !== nativeLeadId) {
        throw new HttpException({ code: 'OBSERVATION_NOT_FOUND' }, 404);
      }
      return {
        formId, nativeLeadId, nativeObservationId: item.nativeObservationId,
        sourceCapturedAt: item.createdAt, firstSeenAt: item.firstSeenAt,
        contactFieldAvailability: item.contactFieldAvailability,
        conflictingContactFields: item.conflictingContactFields,
        timestampAgreement: item.timestampAgreement,
        deliveryHistoryTruncated: item.deliveryHistoryTruncated,
        deliveries: item.deliveries.map(delivery => ({
          receiptId: delivery.receiptId, receivedAt: delivery.receivedAt, source: delivery.source,
          syntheticContactReferenceAvailable: delivery.source === 'SIGNED_WEBHOOK' &&
            delivery.syntheticContactReference === delivery.receiptId,
        })),
        identityResolution: 'UNKNOWN', completeness: item.completeness,
      };
    } catch (error) {
      if (error instanceof HttpException) throw error;
      if (error instanceof IntegrationError) throw new HttpException({ code: error.code }, error.status);
      throw new HttpException({ code: 'META_ADMISSION_UNAVAILABLE' }, 503);
    }
  }

  @Header('Cache-Control', 'no-store')
  @Post('contact')
  async contact(@Headers() headers: Record<string, string | undefined>, @Body() body: unknown) {
    const ctx = this.auth.resolve({ headers });
    if (!ctx || ctx.isDemo || !['admin', 'manager', 'sales'].includes(ctx.role)) throw new HttpException({ code: 'FORBIDDEN' }, 403);
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpException({ code: 'INPUT_INVALID' }, 400);
    const value = body as Record<string, unknown>;
    if (Object.keys(value).sort().join() === 'leadId,sourceEvidenceRef') {
      if (typeof value.leadId !== 'string' || !UUID.test(value.leadId) ||
        typeof value.sourceEvidenceRef !== 'string' || !UUID.test(value.sourceEvidenceRef)) {
        throw new HttpException({ code: 'INPUT_INVALID' }, 400);
      }
      return this.qualifiedHandoffContact(ctx, value.leadId, value.sourceEvidenceRef);
    }
    if (Object.keys(value).sort().join() !== 'formId,leadId,nativeLeadId,receiptId' ||
      typeof value.formId !== 'string' || !/^[1-9]\d{0,19}$/u.test(value.formId) ||
      typeof value.nativeLeadId !== 'string' || !/^[1-9]\d{0,19}$/u.test(value.nativeLeadId) ||
      typeof value.leadId !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu.test(value.leadId) ||
      typeof value.receiptId !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu.test(value.receiptId)) {
      throw new HttpException({ code: 'INPUT_INVALID' }, 400);
    }
    if (process.env.DEPLOYMENT_MODE !== 'test' || process.env.NODE_ENV !== 'test' || !process.env.NS_J02_META_REVIEW_TOKEN) throw new HttpException({ code: 'META_ADMISSION_DISABLED' }, 404);
    try {
      const lead = await this.leads.view(ctx, value.leadId);
      if (ctx.role === 'sales' && lead.ownerUserId !== ctx.userId) throw new HttpException({ code: 'NOT_OWNER' }, 403);
    } catch (error) {
      if (error instanceof HttpException) throw error;
      if (error instanceof PilotDomainError) throw new HttpException({ code: error.code }, error.status);
      throw new HttpException({ code: 'META_ADMISSION_UNAVAILABLE' }, 503);
    }
    const resolved = await this.intake.resolveMetaLeadSyntheticContact('Bearer ' + process.env.NS_J02_META_REVIEW_TOKEN, value.formId, value.nativeLeadId, value.receiptId);
    if (resolved.provenance.workspaceId !== ctx.workspaceId) throw new HttpException({ code: 'EVIDENCE_NOT_RELATED' }, 422);
    const admitted = await this.admissions.find(ctx.workspaceId, value.leadId, resolved.provenance.nativeObservationId);
    if (!admitted || admitted.receiptId !== value.receiptId) throw new HttpException({ code: 'EVIDENCE_NOT_RELATED' }, 422);
    return { kind: resolved.kind, value: resolved.value, provenance: resolved.provenance };
  }
  private async qualifiedHandoffContact(ctx: NonNullable<ReturnType<AuthContextResolver['resolve']>>, leadId: string, sourceEvidenceRef: string) {
    const { DEPLOYMENT_MODE, NODE_ENV, NS_J02_META_REVIEW_TOKEN: token, NS_J02_META_FORM_ID: formId } = process.env;
    if (DEPLOYMENT_MODE !== 'test' || NODE_ENV !== 'test' || !token || !formId) {
      throw new HttpException({ code: 'META_ADMISSION_DISABLED' }, 404);
    }
    const denied = () => new HttpException({ code: 'EVIDENCE_NOT_RELATED' }, 422);
    try {
      const lead = await this.leads.view(ctx, leadId);
      if (lead.ownerUserId !== ctx.userId) throw new HttpException({ code: 'NOT_OWNER' }, 403);
      if (!lead.handoff?.evidenceRefs.some(ref => ref.envelopeId === sourceEvidenceRef)) throw denied();
      const qualification = await this.qualifications.latest(ctx.workspaceId, leadId);
      if (qualification?.decision !== 'qualified' || qualification.sourceEvidenceRef !== sourceEvidenceRef ||
        qualification.contactKind !== 'email' || !qualification.contactAvailable || qualification.contactValidity !== 'valid') {
        throw denied();
      }
      const admission = await this.admissions.find(ctx.workspaceId, leadId, qualification.nativeObservationId);
      if (!admission || admission.commercialEnvelopeId !== sourceEvidenceRef ||
        admission.providerLeadId !== qualification.providerLeadId) throw denied();
      const resolved = await this.intake.resolveMetaLeadSyntheticContact('Bearer ' + token, formId, admission.providerLeadId, admission.receiptId);
      if (resolved.provenance.workspaceId !== ctx.workspaceId || resolved.provenance.nativeObservationId !== qualification.nativeObservationId ||
        resolved.provenance.receiptId !== admission.receiptId) throw denied();
      // Provider resolution is asynchronous. Fail closed if the active owner,
      // handoff revision, or qualification changed before release.
      const current = await this.leads.view(ctx, leadId);
      if (current.ownerUserId !== ctx.userId || current.version !== lead.version ||
        (await this.qualifications.latest(ctx.workspaceId, leadId))?.id !== qualification.id) {
        throw new HttpException({ code: 'STALE_VERSION' }, 409);
      }
      return { kind: resolved.kind, value: resolved.value, provenance: resolved.provenance };
    } catch (error) {
      if (error instanceof HttpException) throw error;
      if (error instanceof PilotDomainError || error instanceof IntegrationError) throw new HttpException({ code: error.code }, error.status);
      throw new HttpException({ code: 'META_ADMISSION_UNAVAILABLE' }, 503);
    }
  }
}
