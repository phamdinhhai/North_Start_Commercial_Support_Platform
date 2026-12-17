import { createHash, randomUUID } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';

export type LeadFormProvider = 'meta-lead-ads' | 'tiktok-instant-forms';
export type LeadFormDeliveryMode = 'webhook' | 'polling_backfill';
export type AttributionTier = 'exact_evidence' | 'user_confirmed' | 'candidate_review' | 'unknown';

export interface LeadFormQuestionDef {
  readonly key: string;
  readonly label: string;
  readonly canonicalField?: 'full_name' | 'phone' | 'email' | 'city' | 'product_interest' | 'note';
}

export interface LeadFormSchemaRevision {
  readonly workspaceId: string;
  readonly provider: LeadFormProvider;
  readonly accountId: string;
  readonly formId: string;
  readonly revision: string;
  readonly formName: string;
  readonly questions: readonly LeadFormQuestionDef[];
  readonly registeredAt: string;
}

export interface RawLeadFormSubmission {
  readonly provider: LeadFormProvider;
  readonly accountId: string;
  readonly formId: string;
  readonly formRevision?: string | null;
  readonly submissionId: string;
  readonly submittedAt: string;
  readonly deliveryMode: LeadFormDeliveryMode;
  readonly answers: Readonly<Record<string, string | readonly string[]>>;
  readonly adId?: string | null;
  readonly adName?: string | null;
  readonly adsetId?: string | null;
  readonly campaignId?: string | null;
  readonly campaignName?: string | null;
  readonly isOrganic?: boolean;
}

export interface LeadFormIntakeRecord {
  readonly intakeId: string;
  readonly idempotencyKey: string;
  readonly workspaceId: string;
  readonly provider: LeadFormProvider;
  readonly accountId: string;
  readonly formId: string;
  readonly formRevision: string | null;
  readonly submissionId: string;
  readonly submittedAt: string;
  readonly ingestedAt: string;
  readonly deliveryModesObserved: readonly LeadFormDeliveryMode[];
  readonly leadId: string;
  readonly mappedFields: Readonly<Record<string, string>>;
  readonly rawAnswersPreserved: Readonly<Record<string, string | readonly string[]>>;
  readonly attributionTier: AttributionTier;
  readonly attributionEvidence: Readonly<{
    readonly adId: string | null;
    readonly adsetId: string | null;
    readonly campaignId: string | null;
    readonly formId: string;
    readonly submissionId: string;
    readonly isOrganic: boolean;
  }>;
  /** Platform lead submission NEVER equals verified CRM revenue or won outcome (MM-1). */
  readonly platformConversionVsCrmRevenue: 'PLATFORM_SUBMISSION_ONLY_CRM_REVENUE_UNKNOWN';
  readonly autoCustomerMerged: false;
}

export interface LeadFormIntakeOutcome {
  readonly disposition: 'stored' | 'duplicate';
  readonly record: LeadFormIntakeRecord;
}

export class LeadFormIntakeError extends Error {
  constructor(readonly code: string, readonly status: number, message?: string) {
    super(message ?? code);
    this.name = 'LeadFormIntakeError';
  }
}

function safeId(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > 160 || /[\x00-\x1f\x7f]/.test(value)) {
    throw new LeadFormIntakeError('INPUT_INVALID', 400, `${field} is invalid`);
  }
  return value.trim();
}

function normalizeAnswerValue(val: string | readonly string[]): string {
  const joined = Array.isArray(val) ? val.join(', ') : val;
  return String(joined).replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 512);
}

/**
 * §4.6 / §5.5 / §21.C Unified Idempotent Lead Form Intake Service (Meta Lead Ads + TikTok Instant Forms).
 * - Versions form schemas and maps answers cleanly without discarding raw original fields (I-12)
 * - Deduplicates webhook + polling backfill replays by `(workspaceId, provider, accountId, formId, submissionId)`
 * - Preserves Customer ≠ Lead (I-01) and never auto-merges Customers across submissions (I-06)
 * - Classifies attribution explicitly (`exact_evidence` vs `unknown`), never conflating platform leads with CRM revenue
 */
export class LeadFormIntakeService {
  private readonly schemas = new Map<string, LeadFormSchemaRevision>();
  private readonly intakesByKey = new Map<string, LeadFormIntakeRecord>();

  constructor(private readonly now: () => Date = () => new Date()) {}

  private requireAdminOrSystem(actor: AuthContext | null): AuthContext {
    if (!actor?.workspaceId?.trim() || !actor.userId?.trim()) {
      throw new LeadFormIntakeError('UNAUTHORIZED', 401, 'Authenticated context required');
    }
    if (actor.isDemo || (actor.role !== 'admin' && actor.role !== 'manager')) {
      throw new LeadFormIntakeError('FORBIDDEN', 403, 'Only admin or manager may manage lead form intake');
    }
    return actor;
  }

  registerFormSchema(
    actor: AuthContext | null,
    input: Omit<LeadFormSchemaRevision, 'workspaceId' | 'registeredAt'>,
  ): LeadFormSchemaRevision {
    const auth = this.requireAdminOrSystem(actor);
    const accountId = safeId(input.accountId, 'accountId');
    const formId = safeId(input.formId, 'formId');
    const revision = safeId(input.revision, 'revision');
    const record: LeadFormSchemaRevision = Object.freeze({
      workspaceId: auth.workspaceId,
      provider: input.provider,
      accountId,
      formId,
      revision,
      formName: input.formName.trim().slice(0, 160),
      questions: Object.freeze(input.questions.map((q) => Object.freeze({ ...q }))),
      registeredAt: this.now().toISOString(),
    });
    this.schemas.set(`${auth.workspaceId}|${input.provider}|${accountId}|${formId}|${revision}`, record);
    this.schemas.set(`${auth.workspaceId}|${input.provider}|${accountId}|${formId}|latest`, record);
    return record;
  }

  ingestSubmission(actor: AuthContext | null, raw: RawLeadFormSubmission): LeadFormIntakeOutcome {
    const auth = this.requireAdminOrSystem(actor);
    const accountId = safeId(raw.accountId, 'accountId');
    const formId = safeId(raw.formId, 'formId');
    const submissionId = safeId(raw.submissionId, 'submissionId');
    const submittedMs = Date.parse(raw.submittedAt);
    if (!Number.isFinite(submittedMs)) {
      throw new LeadFormIntakeError('INPUT_INVALID', 400, 'submittedAt must be a valid ISO timestamp');
    }

    const idempotencyKey = createHash('sha256')
      .update(`${auth.workspaceId}\0${raw.provider}\0${accountId}\0${formId}\0${submissionId}`, 'utf8')
      .digest('hex')
      .slice(0, 32);

    const existing = this.intakesByKey.get(idempotencyKey);
    if (existing) {
      if (!existing.deliveryModesObserved.includes(raw.deliveryMode)) {
        const updated: LeadFormIntakeRecord = Object.freeze({
          ...existing,
          deliveryModesObserved: Object.freeze([...existing.deliveryModesObserved, raw.deliveryMode]),
        });
        this.intakesByKey.set(idempotencyKey, updated);
        return { disposition: 'duplicate', record: updated };
      }
      return { disposition: 'duplicate', record: existing };
    }

    const schema =
      (raw.formRevision
        ? this.schemas.get(`${auth.workspaceId}|${raw.provider}|${accountId}|${formId}|${raw.formRevision}`)
        : undefined) ??
      this.schemas.get(`${auth.workspaceId}|${raw.provider}|${accountId}|${formId}|latest`);

    const mappedFields: Record<string, string> = {};
    const rawAnswersPreserved: Record<string, string | readonly string[]> = {};
    for (const [k, v] of Object.entries(raw.answers ?? {})) {
      rawAnswersPreserved[k] = Array.isArray(v) ? [...v] : String(v);
      const qDef = schema?.questions.find((q) => q.key === k);
      const targetKey = qDef?.canonicalField ?? this.inferCanonicalField(k);
      if (targetKey) mappedFields[targetKey] = normalizeAnswerValue(v);
    }

    const adId = raw.adId?.trim() || null;
    const adsetId = raw.adsetId?.trim() || null;
    const campaignId = raw.campaignId?.trim() || null;
    const isOrganic = Boolean(raw.isOrganic);
    const attributionTier: AttributionTier =
      adId && campaignId ? 'exact_evidence' : adId || campaignId ? 'candidate_review' : 'unknown';

    const record: LeadFormIntakeRecord = Object.freeze({
      intakeId: randomUUID(),
      idempotencyKey,
      workspaceId: auth.workspaceId,
      provider: raw.provider,
      accountId,
      formId,
      formRevision: raw.formRevision ?? schema?.revision ?? null,
      submissionId,
      submittedAt: new Date(submittedMs).toISOString(),
      ingestedAt: this.now().toISOString(),
      deliveryModesObserved: Object.freeze([raw.deliveryMode]),
      leadId: randomUUID(),
      mappedFields: Object.freeze(mappedFields),
      rawAnswersPreserved: Object.freeze(rawAnswersPreserved),
      attributionTier,
      attributionEvidence: Object.freeze({ adId, adsetId, campaignId, formId, submissionId, isOrganic }),
      platformConversionVsCrmRevenue: 'PLATFORM_SUBMISSION_ONLY_CRM_REVENUE_UNKNOWN',
      autoCustomerMerged: false,
    });
    this.intakesByKey.set(idempotencyKey, record);
    return { disposition: 'stored', record };
  }

  listByWorkspace(actor: AuthContext | null): readonly LeadFormIntakeRecord[] {
    const auth = this.requireAdminOrSystem(actor);
    return Object.freeze(
      [...this.intakesByKey.values()].filter((r) => r.workspaceId === auth.workspaceId),
    );
  }

  private inferCanonicalField(key: string): string | null {
    const k = key.toLowerCase();
    if (k === 'full_name' || k === 'name' || k === 'ho_ten') return 'full_name';
    if (k === 'phone_number' || k === 'phone' || k === 'so_dien_thoai') return 'phone';
    if (k === 'email') return 'email';
    if (k === 'city' || k === 'tinh_thanh') return 'city';
    return null;
  }
}
