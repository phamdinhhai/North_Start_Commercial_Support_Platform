import { createHash, randomUUID } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import { createLead } from '../../domain/lead/lead';
import type { PostgresService } from '../postgres/postgres.service';

export type PgLeadFormProvider = 'meta-lead-ads' | 'tiktok-instant-forms';
export type PgLeadFormDeliveryMode = 'webhook' | 'polling_backfill';
export type PgLeadFormAttributionTier = 'exact_evidence' | 'user_confirmed' | 'candidate_review' | 'unknown';

export interface PgLeadFormQuestion {
  readonly key: string;
  readonly label: string;
  readonly canonicalField?: 'full_name' | 'phone' | 'email' | 'city' | 'product_interest' | 'note';
}

export interface PgLeadFormSubmissionView {
  readonly intakeId: string;
  readonly idempotencyKey: string;
  readonly workspaceId: string;
  readonly provider: PgLeadFormProvider;
  readonly accountId: string;
  readonly formId: string;
  readonly formRevision: string | null;
  readonly submissionId: string;
  readonly submittedAt: string;
  readonly ingestedAt: string;
  readonly deliveryModesObserved: readonly PgLeadFormDeliveryMode[];
  readonly leadId: string | null;
  readonly intakeDecision: string;
  readonly mappedFields: Readonly<Record<string, string>>;
  readonly rawAnswersPreserved: Readonly<Record<string, string | readonly string[]>>;
  readonly attributionTier: PgLeadFormAttributionTier;
  readonly attributionEvidence: Readonly<Record<string, unknown>>;
  readonly platformConversionVsCrmRevenue: 'PLATFORM_SUBMISSION_ONLY_CRM_REVENUE_UNKNOWN';
}

interface SubmissionRow {
  intake_id: string; idempotency_key: string; workspace_id: string;
  provider: PgLeadFormProvider; account_id: string; form_id: string;
  form_revision: string | null; submission_id: string; submitted_at: Date | string;
  ingested_at: Date | string; delivery_modes_observed: PgLeadFormDeliveryMode[];
  lead_id: string | null; intake_decision: string;
  mapped_fields: Record<string, string>; raw_answers_preserved: Record<string, string | readonly string[]>;
  attribution_tier: PgLeadFormAttributionTier; attribution_evidence: Record<string, unknown>;
}

const iso = (v: Date | string): string => new Date(v).toISOString();

function mapSubmission(r: SubmissionRow): PgLeadFormSubmissionView {
  return Object.freeze({
    intakeId: r.intake_id, idempotencyKey: r.idempotency_key, workspaceId: r.workspace_id,
    provider: r.provider, accountId: r.account_id, formId: r.form_id, formRevision: r.form_revision,
    submissionId: r.submission_id, submittedAt: iso(r.submitted_at), ingestedAt: iso(r.ingested_at),
    deliveryModesObserved: Object.freeze([...r.delivery_modes_observed]), leadId: r.lead_id,
    intakeDecision: r.intake_decision, mappedFields: Object.freeze({ ...r.mapped_fields }),
    rawAnswersPreserved: Object.freeze({ ...r.raw_answers_preserved }), attributionTier: r.attribution_tier,
    attributionEvidence: Object.freeze({ ...r.attribution_evidence }),
    platformConversionVsCrmRevenue: 'PLATFORM_SUBMISSION_ONLY_CRM_REVENUE_UNKNOWN' as const,
  });
}

function normalizeVal(val: string | readonly string[]): string {
  return (Array.isArray(val) ? val.join(', ') : String(val)).replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 512);
}

/**
 * §10 Durable PostgreSQL Lead Form Schema Revision & Submission Intake Store.
 * Persists Meta Lead Ads & TikTok Instant Form schemas, guarantees idempotent webhook+backfill
 * intake across restarts, seeds canonical `lead` records only when eligible, preserves raw answers (I-12),
 * and never equates platform submissions with CRM revenue.
 */
export class PgLeadFormIntakeStore {
  constructor(
    private readonly db: PostgresService,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async registerSchema(
    actor: AuthContext,
    input: {
      readonly provider: PgLeadFormProvider;
      readonly accountId: string;
      readonly formId: string;
      readonly revision: string;
      readonly formName: string;
      readonly questions: readonly PgLeadFormQuestion[];
    },
  ): Promise<void> {
    if (actor.isDemo || (actor.role !== 'admin' && actor.role !== 'manager')) {
      throw new Error('FORBIDDEN: Only admin or manager may register form schemas');
    }
    await this.db.query(
      `INSERT INTO lead_form_schema_revision (
         workspace_id, provider, account_id, form_id, revision, form_name, questions, registered_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8)
       ON CONFLICT (workspace_id, provider, account_id, form_id, revision) DO UPDATE SET
         form_name=EXCLUDED.form_name, questions=EXCLUDED.questions`,
      [
        actor.workspaceId, input.provider, input.accountId.trim(), input.formId.trim(),
        input.revision.trim(), input.formName.trim().slice(0, 160),
        JSON.stringify(input.questions), this.now().toISOString(),
      ],
    );
  }

  async ingestSubmission(
    actor: AuthContext,
    raw: {
      readonly provider: PgLeadFormProvider;
      readonly accountId: string;
      readonly formId: string;
      readonly formRevision?: string | null;
      readonly submissionId: string;
      readonly submittedAt: string;
      readonly deliveryMode: PgLeadFormDeliveryMode;
      readonly answers: Readonly<Record<string, string | readonly string[]>>;
      readonly adId?: string | null;
      readonly adsetId?: string | null;
      readonly campaignId?: string | null;
      readonly createCanonicalLead?: boolean;
    },
  ): Promise<{ readonly disposition: 'stored' | 'duplicate'; readonly record: PgLeadFormSubmissionView }> {
    if (actor.isDemo || (actor.role !== 'admin' && actor.role !== 'manager')) {
      throw new Error('FORBIDDEN: Only admin or manager may ingest lead form submissions');
    }
    const idempotencyKey = createHash('sha256')
      .update(`${actor.workspaceId}\0${raw.provider}\0${raw.accountId}\0${raw.formId}\0${raw.submissionId}`, 'utf8')
      .digest('hex')
      .slice(0, 32);

    return this.db.withTransaction(async (tx) => {
      await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`lead-form:${idempotencyKey}`]);
      const existing = (await tx.query<SubmissionRow>(
        `SELECT * FROM lead_form_submission_receipt
          WHERE workspace_id=$1 AND provider=$2 AND account_id=$3 AND form_id=$4 AND submission_id=$5`,
        [actor.workspaceId, raw.provider, raw.accountId, raw.formId, raw.submissionId],
      )).rows[0];
      if (existing) {
        if (!existing.delivery_modes_observed.includes(raw.deliveryMode)) {
          const updated = (await tx.query<SubmissionRow>(
            `UPDATE lead_form_submission_receipt
                SET delivery_modes_observed = array_append(delivery_modes_observed, $2)
              WHERE intake_id=$1 RETURNING *`,
            [existing.intake_id, raw.deliveryMode],
          )).rows[0]!;
          return { disposition: 'duplicate', record: mapSubmission(updated) };
        }
        return { disposition: 'duplicate', record: mapSubmission(existing) };
      }

      const schemaRow = (await tx.query<{ revision: string; questions: PgLeadFormQuestion[] }>(
        `SELECT revision, questions FROM lead_form_schema_revision
          WHERE workspace_id=$1 AND provider=$2 AND account_id=$3 AND form_id=$4
            AND ($5::text IS NULL OR revision=$5)
          ORDER BY registered_at DESC LIMIT 1`,
        [actor.workspaceId, raw.provider, raw.accountId, raw.formId, raw.formRevision ?? null],
      )).rows[0];

      const questions = schemaRow?.questions ?? [];
      const mappedFields: Record<string, string> = {};
      for (const [k, v] of Object.entries(raw.answers ?? {})) {
        const def = questions.find((q) => q.key === k);
        const target = def?.canonicalField ?? (k === 'full_name' || k === 'name' ? 'full_name' : k === 'phone' || k === 'phone_number' ? 'phone' : k === 'email' ? 'email' : null);
        if (target) mappedFields[target] = normalizeVal(v);
      }

      const adId = raw.adId?.trim() || null;
      const campaignId = raw.campaignId?.trim() || null;
      const attributionTier: PgLeadFormAttributionTier =
        adId && campaignId ? 'exact_evidence' : adId || campaignId ? 'candidate_review' : 'unknown';

      let leadId: string | null = null;
      let intakeDecision = 'receipt_only_non_commercial';
      if (raw.createCanonicalLead !== false) {
        const displayName = mappedFields.full_name || `${raw.provider}:${raw.submissionId}`;
        const lead = createLead({
          workspaceId: actor.workspaceId,
          displayName,
          conversationSource: `${raw.provider}:form`,
        });
        leadId = lead.id;
        intakeDecision = 'lead_seeded';
        await tx.query(
          `INSERT INTO lead(id, workspace_id, display_name, conversation_source, attribution, status, created_at)
           VALUES($1,$2,$3,$4,'unknown','New',$5)`,
          [lead.id, actor.workspaceId, lead.displayName, lead.conversationSource, lead.createdAt],
        );
      }

      const inserted = (await tx.query<SubmissionRow>(
        `INSERT INTO lead_form_submission_receipt (
           intake_id, idempotency_key, workspace_id, provider, account_id, form_id, form_revision,
           submission_id, submitted_at, ingested_at, delivery_modes_observed, lead_id,
           intake_decision, mapped_fields, raw_answers_preserved, attribution_tier, attribution_evidence
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb,$15::jsonb,$16,$17::jsonb) RETURNING *`,
        [
          randomUUID(), idempotencyKey, actor.workspaceId, raw.provider, raw.accountId, raw.formId,
          raw.formRevision ?? schemaRow?.revision ?? null, raw.submissionId, raw.submittedAt,
          this.now().toISOString(), [raw.deliveryMode], leadId, intakeDecision,
          JSON.stringify(mappedFields), JSON.stringify(raw.answers ?? {}), attributionTier,
          JSON.stringify({ adId, adsetId: raw.adsetId ?? null, campaignId, formId: raw.formId, submissionId: raw.submissionId }),
        ],
      )).rows[0]!;
      return { disposition: 'stored', record: mapSubmission(inserted) };
    });
  }
}
