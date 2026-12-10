import { PilotDomainError, type WorkItem } from '../../../ports/pilot-loop.types';
import type { SqlExecutor } from '../postgres.service';

export const ACTIVE_OCCURRENCE_UNIQUE_INDEX = 'idx_pilot_work_item_active_occurrence' as const;

interface PgUniqueViolationLike {
  readonly code?: unknown;
  readonly constraint?: unknown;
}

export function isActiveOccurrenceUniqueViolation(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const pgErr = error as PgUniqueViolationLike;
  return pgErr.code === '23505' && pgErr.constraint === ACTIVE_OCCURRENCE_UNIQUE_INDEX;
}

/**
 * Current-state projection upsert for `pilot_work_item` inside the PilotLoopStore transaction.
 * Translates PostgreSQL unique constraint `23505` on `idx_pilot_work_item_active_occurrence`
 * into a typed 409 `IDEMPOTENCY_CONFLICT` so concurrent automation ticks recover cleanly (§4).
 */
export async function upsertPilotWorkItems(
  tx: SqlExecutor,
  workItems: readonly WorkItem[],
): Promise<void> {
  for (const w of workItems) {
    try {
      await tx.query(
        `INSERT INTO pilot_work_item (id, lead_id, workspace_id, action, responsible_party, origin, status,
                                      completion_evidence, occurred_at, due_at, evidence_ref, recorded_at,
                                      supersedes_work_id, actor, reason, declaration, confirmed, automation_occurrence_key)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)
         ON CONFLICT (id) DO UPDATE
            SET status = EXCLUDED.status,
                completion_evidence = EXCLUDED.completion_evidence,
                occurred_at = EXCLUDED.occurred_at,
                due_at = EXCLUDED.due_at,
                evidence_ref = EXCLUDED.evidence_ref,
                actor = EXCLUDED.actor,
                reason = EXCLUDED.reason,
                declaration = EXCLUDED.declaration,
                confirmed = EXCLUDED.confirmed,
                automation_occurrence_key = COALESCE(pilot_work_item.automation_occurrence_key, EXCLUDED.automation_occurrence_key)`,
        [
          w.id,
          w.leadId,
          w.workspaceId,
          w.action,
          w.responsibleParty,
          w.origin,
          w.status,
          w.completionEvidence,
          w.occurredAt,
          w.dueAt ?? null,
          w.evidenceRef ?? null,
          w.recordedAt,
          w.supersedesWorkId ?? null,
          w.actor,
          w.reason ?? null,
          w.declaration ?? null,
          w.confirmed ?? null,
          w.automationOccurrenceKey ?? null,
        ],
      );
    } catch (error) {
      if (isActiveOccurrenceUniqueViolation(error)) {
        throw new PilotDomainError(
          'IDEMPOTENCY_CONFLICT',
          409,
          'An active automation work item already exists for this occurrence key',
          {
            constraint: ACTIVE_OCCURRENCE_UNIQUE_INDEX,
            automationOccurrenceKey: w.automationOccurrenceKey ?? null,
          },
        );
      }
      throw error;
    }
  }
}
