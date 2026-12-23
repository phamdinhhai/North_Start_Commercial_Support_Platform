import type { ClosureCommandRecord, ContextRevision } from '../../../ports/pilot-closure';
import type { PilotLoopState } from '../../../ports/pilot-loop.types';
import type { PostgresService } from '../postgres.service';
import {
  type EnvelopeDbRow,
  type HandoffDbRow,
  type LeadDbRow,
  type OutcomeDbRow,
  type WorkDbRow,
  iso,
  toEnvelope,
  toHandoff,
  toLead,
  toOutcome,
  toWork,
} from './pilot-persistence.types';

function groupByLead<T extends { readonly lead_id: string }>(rows: readonly T[]): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const row of rows) {
    const list = map.get(row.lead_id);
    if (list) list.push(row);
    else map.set(row.lead_id, [row]);
  }
  return map;
}

/**
 * Batch-hydrates up to N PilotLoopState aggregates using 7 constant-count SQL queries
 * (`ANY($1::uuid[])`) instead of 7*N sequential/parallel N+1 queries (Deep Review P0-05).
 */
export async function loadPilotStatesBatch(
  db: PostgresService,
  leadIds: readonly string[],
  workspaceId: string,
): Promise<PilotLoopState[]> {
  if (leadIds.length === 0) return [];

  const leadRes = await db.query<LeadDbRow>(
    `SELECT id, workspace_id, customer_id, conversation_source, acquisition_lineage,
            attribution, status, display_name, created_at, owner_user_id, source_envelope_id, version
       FROM lead
      WHERE workspace_id = $1 AND id = ANY($2::uuid[])`,
    [workspaceId, leadIds],
  );
  if (leadRes.rows.length === 0) return [];

  const leadById = new Map(leadRes.rows.map((row) => [row.id, row]));
  const foundLeadIds = leadRes.rows.map((row) => row.id);
  const envelopeIds = [...new Set(leadRes.rows.map((r) => r.source_envelope_id).filter((id): id is string => Boolean(id)))];

  const [handoffsRes, outcomesRes, worksRes, envelopesRes, contextsRes, commandsRes] = await Promise.all([
    db.query<HandoffDbRow>(
      `SELECT id, lead_id, workspace_id, context, evidence_refs, proposed_next_action, created_at, recipient_user_id
         FROM handoff WHERE workspace_id = $1 AND lead_id = ANY($2::uuid[]) ORDER BY created_at`,
      [workspaceId, foundLeadIds],
    ),
    db.query<OutcomeDbRow>(
      `SELECT id, lead_id, workspace_id, value, acquisition_mode, assertion_status, actor, timestamp, reason, supersedes_outcome_id
         FROM outcome WHERE workspace_id = $1 AND lead_id = ANY($2::uuid[]) ORDER BY timestamp`,
      [workspaceId, foundLeadIds],
    ),
    db.query<WorkDbRow>(
      `SELECT id, lead_id, workspace_id, action, responsible_party, origin, status, completion_evidence,
              occurred_at, due_at, evidence_ref, recorded_at, supersedes_work_id, actor, reason, declaration, confirmed,
              automation_occurrence_key
         FROM pilot_work_item WHERE workspace_id = $1 AND lead_id = ANY($2::uuid[]) ORDER BY recorded_at`,
      [workspaceId, foundLeadIds],
    ),
    envelopeIds.length > 0
      ? db.query<EnvelopeDbRow>(
          `SELECT id, workspace_id, raw_payload, raw_payload_hash, raw_payload_digest, source_captured_at, ingested_at, connection,
                  external_record_id, external_event_type, mapping_status, mapping_error, canonical_projection, is_synthetic,
                  acquisition_mode, acquisition_source
             FROM commercial_envelope WHERE workspace_id = $1 AND id = ANY($2::uuid[])`,
          [workspaceId, envelopeIds],
        )
      : Promise.resolve({ rows: [] as EnvelopeDbRow[] }),
    db.query<{ lead_id: string; id: string; text: string; actor: string; recorded_at: Date | string; reason: string }>(
      `SELECT lead_id, id, text, actor, recorded_at, reason
         FROM pilot_context_revision WHERE workspace_id = $1 AND lead_id = ANY($2::uuid[]) ORDER BY recorded_at, id`,
      [workspaceId, foundLeadIds],
    ),
    db.query<{ lead_id: string; idempotency_key: string; actor: string; operation: string; digest: ClosureCommandRecord['digest']; result: Record<string, unknown> }>(
      `SELECT lead_id, idempotency_key, actor, operation, digest, result
         FROM pilot_closure_command WHERE workspace_id = $1 AND lead_id = ANY($2::uuid[])`,
      [workspaceId, foundLeadIds],
    ),
  ]);

  const handoffsByLead = groupByLead(handoffsRes.rows);
  const outcomesByLead = groupByLead(outcomesRes.rows);
  const worksByLead = groupByLead(worksRes.rows);
  const contextsByLead = groupByLead(contextsRes.rows);
  const commandsByLead = groupByLead(commandsRes.rows);
  const envelopesById = new Map(envelopesRes.rows.map((e) => [e.id, e]));

  const ordered: PilotLoopState[] = [];
  for (const id of leadIds) {
    const leadRow = leadById.get(id);
    if (!leadRow) continue;
    const latestHandoff = handoffsByLead.get(id)?.at(-1);
    const envRow = leadRow.source_envelope_id ? envelopesById.get(leadRow.source_envelope_id) : undefined;
    ordered.push({
      contextRevisions: (contextsByLead.get(id) ?? []).map((r) => ({ id: r.id, text: r.text, actor: r.actor, recordedAt: iso(r.recorded_at), reason: r.reason } satisfies ContextRevision)),
      closureCommands: (commandsByLead.get(id) ?? []).map((r) => ({ idempotencyKey: r.idempotency_key, actor: r.actor, operation: r.operation, digest: r.digest, result: r.result })),
      lead: toLead(leadRow),
      handoff: latestHandoff ? toHandoff(latestHandoff) : undefined,
      workItems: (worksByLead.get(id) ?? []).map(toWork),
      outcomes: (outcomesByLead.get(id) ?? []).map(toOutcome),
      ownerUserId: leadRow.owner_user_id ?? undefined,
      sourceEnvelopeId: leadRow.source_envelope_id ?? undefined,
      version: leadRow.version,
      handoffRecipient: latestHandoff?.recipient_user_id ?? undefined,
      envelope: envRow ? toEnvelope(envRow) : undefined,
    });
  }
  return ordered;
}
