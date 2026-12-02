import { IntegrationError, type IntegrationScope } from '../../ports/integration';
import type { PancakeMessageSighting } from '../../ports/pancake-message-sighting';
import type { SqlExecutor } from '../postgres/postgres.service';

/** A bounded view of committed fixture deliveries. Both branches select allowlisted metadata only. */
export async function readPancakeMessageSightings(tx: SqlExecutor, scope: IntegrationScope): Promise<readonly PancakeMessageSighting[]> {
  const binding = [scope.workspaceId, scope.connectionId, scope.pageId];
  const source = await tx.query(`SELECT id FROM source_connection WHERE workspace_id=$1 AND id::text=$2
    AND page_id=$3 AND status='active' AND route='pancake-synthetic' AND provider='pancake' FOR SHARE`, binding);
  if (!source.rowCount) throw new IntegrationError('SOURCE_CONNECTION_UNAVAILABLE', 403);

  const result = await tx.query<Omit<PancakeMessageSighting, 'recordedAt'> & { recordedAt: Date }>(
    `SELECT * FROM (
      (SELECT r.id::text AS "receiptId", r.capture_id AS "captureId",
        r.metadata #>> '{observation,hybridEnvelope,native,objectId}' AS "messageId",
        r.metadata #>> '{observation,observedAt}' AS "observedAt",
        r.metadata #>> '{observation,facts,occurredAt}' AS "occurredAt",
        r.metadata #>> '{observation,facts,lifecycle}' AS lifecycle,
        r.received_at AS "recordedAt", 'webhook' AS delivery
       FROM integration_receipt r JOIN integration_enrollment e ON e.id=r.enrollment_id
       WHERE e.scope=$1::jsonb AND r.metadata #>> '{observation,sourceAuthority}'='synthetic_fixture'
         AND r.metadata #>> '{observation,method}'='official-webhook'
         AND r.metadata #>> '{observation,hybridEnvelope,native,objectType}'='message'
         AND r.metadata #>> '{observation,hybridEnvelope,native,parentId}'=$5
       ORDER BY r.received_at,r.id LIMIT 101)
      UNION ALL
      (SELECT r.receipt_id AS "receiptId", NULL::text AS "captureId", r.message_id AS "messageId",
        r.observation->>'observedAt' AS "observedAt", r.observation->>'occurredAt' AS "occurredAt",
        r.observation->>'lifecycle' AS lifecycle, r.created_at AS "recordedAt", 'history' AS delivery
       FROM source_receipt r WHERE r.workspace_id=$2 AND r.connection_id::text=$3 AND r.native_system='pancake'
         AND r.page_id=$4 AND r.conversation_id=$5 AND r.receipt_id LIKE 'pancake-http:%'
         AND r.quarantine_reason IS NULL AND EXISTS (
           SELECT 1 FROM audit_record a JOIN sync_stream s ON a.actor='sync-worker:' || s.id::text
           WHERE a.workspace_id=r.workspace_id AND a.entity_id=r.id::text AND a.entity_type='source-integration'
             AND a.event_type='source.receipt.appended' AND s.workspace_id=r.workspace_id
             AND s.connection_id=r.connection_id AND s.provider='pancake' AND s.account_id=r.page_id
         )
       ORDER BY r.created_at,r.id LIMIT 101)
     ) sightings ORDER BY "recordedAt","receiptId" LIMIT 101`,
    [JSON.stringify(scope), ...binding, scope.target?.conversationId]);
  if (result.rows.length > 100) throw new IntegrationError('RECONCILIATION_CAPACITY_REACHED', 409);
  return result.rows.map(row => ({ ...row, recordedAt: row.recordedAt.toISOString() }));
}
