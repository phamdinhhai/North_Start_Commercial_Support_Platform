import { IntegrationError, type IntegrationScope } from '../../ports/integration';
import { PANCAKE_MESSAGE_DELIVERY_LIMIT, PANCAKE_TECHNICAL_HISTORY, type BoundedPancakeMessageSightings,
  readPancakeMessageMetadata, type PancakeMessageSighting, type PancakeTechnicalReceipt,
  type PancakeTechnicalReceiptReference } from '../../ports/pancake-message-sighting';
import type { SqlExecutor } from '../postgres/postgres.service';

type SightingRow = Omit<PancakeMessageSighting, 'recordedAt' | 'acquisition'> & {
  recordedAt: Date;
  acquisition: string | null;
  facts: unknown;
};

function hydrateSighting<Row extends SightingRow>({ facts, acquisition, ...row }: Row) {
  const source: PancakeMessageSighting['acquisition'] =
    acquisition === 'ON_DEMAND_HISTORY' || acquisition === 'MANAGED_RECURRING_HISTORY' || acquisition === 'SIGNED_WEBHOOK'
    ? acquisition : undefined;
  return { ...row, recordedAt: row.recordedAt.toISOString(),
    ...(source ? { acquisition: source } : {}), ...readPancakeMessageMetadata(facts, row.messageId) };
}

export async function requireActivePancakeSource(tx: SqlExecutor, scope: IntegrationScope): Promise<void> {
  const binding = [scope.workspaceId, scope.connectionId, scope.pageId];
  const source = await tx.query(`SELECT id FROM source_connection WHERE workspace_id=$1 AND id::text=$2
    AND page_id=$3 AND status='active' AND route='pancake-synthetic' AND provider='pancake' FOR SHARE`, binding);
  if (!source.rowCount) throw new IntegrationError('SOURCE_CONNECTION_UNAVAILABLE', 403);
}

/** A bounded view of committed fixture sightings with their original receipt references. */
export async function readPancakeMessageSightings(tx: SqlExecutor, scope: IntegrationScope, technicalOnly: boolean): Promise<BoundedPancakeMessageSightings> {
  await requireActivePancakeSource(tx, scope);
  const binding = [scope.workspaceId, scope.connectionId, scope.pageId];
  const result = await tx.query<SightingRow>(
    `SELECT * FROM (
      (SELECT r.id::text AS "receiptId", r.capture_id AS "captureId",
        r.metadata #>> '{observation,hybridEnvelope,native,objectId}' AS "messageId",
        r.metadata #>> '{observation,observedAt}' AS "observedAt",
        r.metadata #>> '{observation,facts,occurredAt}' AS "occurredAt",
        r.metadata #>> '{observation,facts,lifecycle}' AS lifecycle,
        r.metadata #>> '{observation,facts,hasText}' AS "hasText",
        r.metadata #> '{observation,facts}' AS facts, 'SIGNED_WEBHOOK' AS acquisition,
        r.received_at AS "recordedAt", 'webhook' AS delivery, 'integration_receipt' AS "receiptStore"
       FROM integration_receipt r JOIN integration_enrollment e ON e.id=r.enrollment_id
       WHERE e.scope=$1::jsonb AND r.metadata #>> '{observation,sourceAuthority}'='synthetic_fixture'
         AND r.metadata #>> '{observation,method}'='official-webhook'
         AND r.metadata #>> '{observation,hybridEnvelope,native,objectType}'='message'
         AND r.metadata #>> '{observation,hybridEnvelope,native,parentId}'=$5
       ORDER BY r.received_at,r.id LIMIT $6)
      UNION ALL
      (SELECT r.receipt_id AS "receiptId", NULL::text AS "captureId", r.message_id AS "messageId",
        r.observation->>'observedAt' AS "observedAt", r.observation->>'occurredAt' AS "occurredAt",
        r.observation->>'lifecycle' AS lifecycle, NULL::text AS "hasText",
        NULL::jsonb AS facts, NULL::text AS acquisition,
        r.created_at AS "recordedAt", 'history' AS delivery, 'source_receipt' AS "receiptStore"
       FROM source_receipt r WHERE NOT $7::boolean AND r.workspace_id=$2 AND r.connection_id::text=$3 AND r.native_system='pancake'
         AND r.page_id=$4 AND r.conversation_id=$5 AND r.receipt_id LIKE 'pancake-http:%'
         AND r.quarantine_reason IS NULL AND EXISTS (
           SELECT 1 FROM audit_record a JOIN sync_stream s ON a.actor='sync-worker:' || s.id::text
           WHERE a.workspace_id=r.workspace_id AND a.entity_id=r.id::text AND a.entity_type='source-integration'
             AND a.event_type='source.receipt.appended' AND s.workspace_id=r.workspace_id
             AND s.connection_id=r.connection_id AND s.provider='pancake' AND s.account_id=r.page_id
         )
       ORDER BY r.created_at,r.id LIMIT $6)
      UNION ALL
      (SELECT r.id::text AS "receiptId", r.capture_id AS "captureId",
        message.key AS "messageId", message.value->>'observedAt' AS "observedAt",
        message.value->>'occurredAt' AS "occurredAt", message.value->>'lifecycle' AS lifecycle,
        NULL::text AS "hasText", message.value AS facts,
        r.metadata #>> '{observation,acquisition}' AS acquisition,
        r.received_at AS "recordedAt", 'history' AS delivery, 'integration_receipt' AS "receiptStore"
       FROM integration_receipt r JOIN integration_enrollment e ON e.id=r.enrollment_id
       CROSS JOIN LATERAL jsonb_each(CASE WHEN jsonb_typeof(r.metadata #> '{observation,facts,messages}')='object'
         THEN r.metadata #> '{observation,facts,messages}' ELSE '{}'::jsonb END) AS message
       WHERE $7::boolean AND e.scope=$1::jsonb
         AND r.metadata #>> '{observation,sourceAuthority}'='synthetic_fixture'
         AND r.metadata #>> '{observation,method}'='official-api'
         AND r.metadata #>> '{observation,operationKey}'=$8
       ORDER BY r.received_at,r.id,message.key LIMIT $6)
     ) sightings ORDER BY "recordedAt","receiptId","messageId" LIMIT $6`,
    [JSON.stringify(scope), ...binding, scope.target?.conversationId, PANCAKE_MESSAGE_DELIVERY_LIMIT + 1,
      technicalOnly, PANCAKE_TECHNICAL_HISTORY]);
  const continuation = technicalOnly ? await tx.query<{ present: boolean }>(`SELECT
      r.metadata #>> '{observation,facts,continuation}'='PRESENT' AS present
      FROM integration_receipt r JOIN integration_enrollment e ON e.id=r.enrollment_id
      WHERE e.scope=$1::jsonb AND r.metadata #>> '{observation,operationKey}'=$2
      ORDER BY r.received_at DESC,r.id DESC LIMIT 1`, [JSON.stringify(scope), PANCAKE_TECHNICAL_HISTORY]) : undefined;
  return { truncated: result.rows.length > PANCAKE_MESSAGE_DELIVERY_LIMIT,
    ...(technicalOnly ? { providerContinuation: continuation?.rows[0]?.present ? 'PRESENT' : 'UNKNOWN' } : {}),
    deliveries: result.rows.slice(0, PANCAKE_MESSAGE_DELIVERY_LIMIT).map(hydrateSighting) };
}

/** Rehydrate one selected technical message independently of the reconciliation display cap. */
export async function readPancakeTechnicalReceipt(tx: SqlExecutor, scope: IntegrationScope,
  ref: PancakeTechnicalReceiptReference): Promise<PancakeTechnicalReceipt | undefined> {
  await requireActivePancakeSource(tx, scope);
  const { rows: [row] } = await tx.query<SightingRow & Pick<PancakeTechnicalReceipt,
    'originalEnrollmentId' | 'payloadDigest' | 'contactFixture'>>(`
    WITH matched AS (
      SELECT r.id,r.capture_id,r.received_at,e.id AS enrollment_id,r.metadata->'observation' AS observation,
        r.metadata #>> '{observation,method}'='official-webhook' AS webhook
      FROM integration_receipt r JOIN integration_enrollment e ON e.id=r.enrollment_id
      WHERE r.id=$1::uuid AND e.scope=$2::jsonb AND r.metadata #>> '{observation,sourceAuthority}'='synthetic_fixture'
        AND ((r.metadata #>> '{observation,method}'='official-webhook'
          AND r.metadata #>> '{observation,hybridEnvelope,native,objectType}'='message'
          AND r.metadata #>> '{observation,hybridEnvelope,native,parentId}'=$5
          AND r.metadata #>> '{observation,hybridEnvelope,native,objectId}'=$3)
        OR (r.metadata #>> '{observation,method}'='official-api'
          AND r.metadata #>> '{observation,operationKey}'=$4 AND r.metadata #> '{observation,facts,messages}' ? $3))
    )
    SELECT id AS "receiptId", capture_id AS "captureId", $3::text AS "messageId",
      enrollment_id AS "originalEnrollmentId", received_at AS "recordedAt",
      observation #>> '{hybridEnvelope,payloadDigest}' AS "payloadDigest",
      CASE WHEN webhook THEN observation->>'observedAt'
        ELSE observation->'facts'->'messages'->$3->>'observedAt' END AS "observedAt",
      CASE WHEN webhook THEN observation #>> '{facts,occurredAt}'
        ELSE observation->'facts'->'messages'->$3->>'occurredAt' END AS "occurredAt",
      CASE WHEN webhook THEN observation #>> '{facts,lifecycle}'
        ELSE observation->'facts'->'messages'->$3->>'lifecycle' END AS lifecycle,
      CASE WHEN webhook THEN observation #>> '{facts,hasText}' END AS "hasText",
      CASE WHEN webhook THEN observation->'facts' ELSE observation->'facts'->'messages'->$3 END AS facts,
      CASE WHEN webhook THEN 'SIGNED_WEBHOOK' ELSE observation->>'acquisition' END AS acquisition,
      CASE WHEN webhook AND observation #>> '{facts,contactFixture}' IN ('SYNTHETIC_EMAIL_PROVIDED','SYNTHETIC_EVENING_CLASS_INQUIRY')
        THEN observation #>> '{facts,contactFixture}' END AS "contactFixture",
      CASE WHEN webhook THEN 'webhook' ELSE 'history' END AS delivery FROM matched`,
  [ref.receiptId, JSON.stringify(scope), ref.messageId, PANCAKE_TECHNICAL_HISTORY, scope.target?.conversationId]);
  return row && { ...hydrateSighting(row), receiptStore: 'integration_receipt' };
}
