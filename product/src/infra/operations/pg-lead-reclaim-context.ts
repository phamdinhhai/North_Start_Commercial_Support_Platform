import type { AuthContext } from '../../ports/auth';
import type { CandidateSourceKind } from '../../ports/commercial-execution';
import type { PostgresService } from '../postgres/postgres.service';

export interface AuthoritativeLeadReclaimContext {
  readonly lastActivityAtIso: string;
  readonly lastActivitySource: string;
  readonly nextValidAppointmentIso: string | null;
  readonly nurtureRevisitAtIso: string | null;
  readonly hasAcceptedHandoff: boolean;
}

/**
 * Derives reclaim eligibility facts from authoritative PostgreSQL commercial tables
 * (contact_attempt, pilot_work_item, handoff_lifecycle_event, crm_deal, lead_nurture_enrollment)
 * instead of substituting lead.created_at for the actual last activity.
 */
export async function queryAuthoritativeLeadReclaimContext(
  db: PostgresService,
  workspaceId: string,
  leadId: string,
  fallbackIso: string,
): Promise<AuthoritativeLeadReclaimContext> {
  const [actRes, apptRes, nurtureRes, handoffRes] = await Promise.all([
    db.query<{ source: string; ts: Date | string }>(
      `SELECT source, ts FROM (
         SELECT 'pilot_contact_attempt' AS source, max(recorded_at) AS ts
           FROM pilot_contact_attempt WHERE workspace_id=$1 AND lead_id=$2::uuid
         UNION ALL
         SELECT 'pilot_work_item' AS source, max(recorded_at) AS ts
           FROM pilot_work_item WHERE workspace_id=$1 AND lead_id=$2::uuid
         UNION ALL
         SELECT 'handoff_lifecycle_event' AS source, max(recorded_at) AS ts
           FROM handoff_lifecycle_event WHERE workspace_id=$1 AND lead_id=$2::uuid
         UNION ALL
         SELECT 'crm_deal' AS source, max(updated_at) AS ts
           FROM crm_deal WHERE workspace_id=$1 AND lead_id=$2::uuid
         UNION ALL
         SELECT 'lead_nurture_enrollment' AS source, max(updated_at) AS ts
           FROM lead_nurture_enrollment WHERE workspace_id=$1 AND lead_id=$2::uuid
       ) s
       WHERE ts IS NOT NULL
       ORDER BY ts DESC
       LIMIT 1`,
      [workspaceId, leadId],
    ),
    db.query<{ due_at: Date | string }>(
      `SELECT min(due_at) AS due_at
         FROM pilot_work_item
        WHERE workspace_id=$1 AND lead_id=$2::uuid
          AND status IN ('proposed','accepted','open','awaiting-external')
          AND due_at IS NOT NULL AND due_at > now()`,
      [workspaceId, leadId],
    ),
    db.query<{ protected_until: Date | string }>(
      `SELECT max(COALESCE(reclaim_protected_until, revisit_at)) AS protected_until
         FROM lead_nurture_enrollment
        WHERE workspace_id=$1 AND lead_id=$2::uuid
          AND disposition IN ('delayed_demand','revisit_scheduled','nurture_active')
          AND COALESCE(reclaim_protected_until, revisit_at) IS NOT NULL`,
      [workspaceId, leadId],
    ),
    db.query<{ status: string }>(
      `SELECT status FROM handoff_lifecycle_event
        WHERE workspace_id=$1 AND lead_id=$2::uuid
        ORDER BY recorded_at DESC, id DESC LIMIT 1`,
      [workspaceId, leadId],
    ),
  ]);

  const latestAct = actRes.rows[0];
  const lastActivityAtIso = latestAct ? new Date(String(latestAct.ts)).toISOString() : fallbackIso;
  const lastActivitySource = latestAct ? String(latestAct.source) : 'lead_updated_fallback';
  const nextValidAppointmentIso = apptRes.rows[0]?.due_at
    ? new Date(String(apptRes.rows[0].due_at)).toISOString()
    : null;
  const nurtureRevisitAtIso = nurtureRes.rows[0]?.protected_until
    ? new Date(String(nurtureRes.rows[0].protected_until)).toISOString()
    : null;
  const hasAcceptedHandoff = !handoffRes.rows[0] || handoffRes.rows[0].status === 'accepted';

  return Object.freeze({
    lastActivityAtIso,
    lastActivitySource,
    nextValidAppointmentIso,
    nurtureRevisitAtIso,
    hasAcceptedHandoff,
  });
}

/**
 * Idempotently preserves canonical Customer <-> Lead linkage and acquisition provenance
 * when a Qualification Candidate is promoted to a canonical Lead.
 */
export async function attachPromotedCandidateLineage(
  db: PostgresService,
  ctx: AuthContext,
  input: {
    readonly candidateId: string;
    readonly leadId: string;
    readonly customerId: string | null;
    readonly sourceKind: CandidateSourceKind;
    readonly sourceRef: string;
    readonly productCode: string | null;
    readonly intentClass: string;
    readonly evidenceRefs: readonly string[];
  },
): Promise<void> {
  if (input.customerId) {
    const latest = await db.query<{ action: string }>(
      `SELECT action FROM crm_customer_lead_link
        WHERE workspace_id=$1 AND customer_id=$2::uuid AND lead_id=$3::uuid
        ORDER BY recorded_at DESC, id DESC
        LIMIT 1`,
      [ctx.workspaceId, input.customerId, input.leadId],
    );
    if (latest.rows[0]?.action !== 'link') {
      const custExists = await db.query<{ ok: number }>(
        `SELECT 1 AS ok FROM crm_customer WHERE workspace_id=$1 AND id=$2::uuid LIMIT 1`,
        [ctx.workspaceId, input.customerId],
      );
      if (custExists.rows.length > 0) {
        await db.query(
          `INSERT INTO crm_customer_lead_link (workspace_id, customer_id, lead_id, action, reason, evidence_ref, actor_id)
           VALUES ($1, $2::uuid, $3::uuid, 'link', $4, $5, $6)`,
          [
            ctx.workspaceId,
            input.customerId,
            input.leadId,
            `qualification_candidate_promoted:${input.sourceKind}`,
            input.evidenceRefs[0] ?? input.sourceRef,
            ctx.userId,
          ],
        );
      }
    }
  }
  await db.query(
    `INSERT INTO audit_record(entity_type, entity_id, workspace_id, actor, event_type, new_value)
     VALUES ('lead', $1, $2, $3, 'lead.promoted_from_candidate', $4::jsonb)`,
    [
      input.leadId,
      ctx.workspaceId,
      ctx.userId,
      JSON.stringify({
        candidateId: input.candidateId,
        customerId: input.customerId,
        sourceKind: input.sourceKind,
        sourceRef: input.sourceRef,
        productCode: input.productCode,
        intentClass: input.intentClass,
        evidenceRefs: input.evidenceRefs,
      }),
    ],
  );
}
