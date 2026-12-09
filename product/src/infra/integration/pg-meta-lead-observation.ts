import { createHash } from 'node:crypto';
import { IntegrationError, type IntegrationScope, type Upload } from '../../ports/integration';
import type { SqlExecutor } from '../postgres/postgres.service';
import { META_J02_EMAIL_FIXTURE, META_QUALIFICATION_LIMIT, type MetaLeadQualificationListItem, type MetaLeadQualificationObservation,
  type MetaSubmittedContactFields } from '../../ports/meta-lead-ads-fixture';

const nativeId = /^[1-9]\d{0,19}$/u;
const indexed = 'meta-lead-native-observation';
const contactFields = ['email', 'phone_number'] as const;

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : undefined;
}

function readContactFields(raw: unknown): MetaSubmittedContactFields {
  const fields = record(raw);
  return Object.fromEntries(contactFields.flatMap(name => {
    const value = fields?.[name];
    return value === 'PRESENT' || value === 'EMPTY' ? [[name, value]] : [];
  }));
}

function reference(scope: IntegrationScope, formId: string, leadId: string) {
  const hex = createHash('sha256').update(JSON.stringify([indexed, scope.workspaceId, scope.pageId, formId, leadId])).digest('hex');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20, 32)].join('-');
}

/** First-seen native observations share identity across allowed deliveries, while each receipt remains immutable. */
export async function recordMetaLeadObservations(tx: SqlExecutor, scope: IntegrationScope, upload: Upload, receiptId: string) {
  if (upload.observation.method !== 'official-api' || upload.observation.fixture !== true) return undefined;
  const knownLead = scope.providerSurface === 'meta-lead-ads';
  const formScan = scope.providerSurface === 'meta-lead-forms' && typeof upload.observation.operationKey === 'string' &&
    upload.observation.operationKey.startsWith('meta-lead-discovery:');
  if (!knownLead && !formScan) return undefined;

  const facts = record(upload.observation.facts);
  const formId = facts?.formId;
  const leads = formScan ? record(facts?.leads) : facts && { [String(facts.providerResourceId)]: facts.createdAt };
  if (typeof formId !== 'string' || !nativeId.test(formId) || !leads ||
      !nativeId.test(scope.pageId) ||
      (formScan && (scope.accountId !== scope.pageId || scope.target?.formId !== 'fixture-' + formId))) {
    throw new IntegrationError('TARGET_SCOPE_MISMATCH', 403);
  }
  const entries = Object.entries(leads);
  if (entries.length > 75) throw new IntegrationError('PROVIDER_READ_FAILED', 502);
  const observations = entries.map(([leadId, timestamp]) => {
    if (!nativeId.test(leadId) || typeof timestamp !== 'string' || !Number.isFinite(Date.parse(timestamp)) ||
        new Date(timestamp).toISOString() !== timestamp || (knownLead && scope.target?.leadId !== 'fixture-' + leadId)) {
      throw new IntegrationError('TARGET_SCOPE_MISMATCH', 403);
    }
    return { referenceId: reference(scope, formId, leadId), timestamp };
  });
  const ids = observations.map(item => item.referenceId);
  if (ids.length === 0) return { firstSeen: 0, seenBefore: 0 };
  // Sort hashes before taking transaction locks so overlapping scans cannot invert lock order.
  await tx.query(`SELECT pg_advisory_xact_lock(lock_id) FROM (
    SELECT DISTINCT hashtextextended(id, 0) AS lock_id FROM unnest($1::text[]) AS r(id) ORDER BY lock_id
  ) locks`, [ids]);
  const prior = await tx.query<{ entity_id: string; created_at: string }>(`SELECT entity_id, new_value->>'createdAt' AS created_at
    FROM audit_record WHERE entity_type=$1 AND entity_id=ANY($2::text[]) AND workspace_id=$3
    AND event_type='integration.meta-lead.observed'`, [indexed, ids, scope.workspaceId]);
  const timestamps = new Map(prior.rows.map(row => [row.entity_id, row.created_at]));
  const fresh = observations.filter(item => {
    const first = timestamps.get(item.referenceId);
    if (first !== undefined && first !== item.timestamp) throw new IntegrationError('NATIVE_OBSERVATION_CONFLICT', 409);
    return first === undefined;
  });
  if (fresh.length) {
    await tx.query(`INSERT INTO audit_record (entity_type,entity_id,workspace_id,actor,new_value,event_type)
      SELECT $1, id, $2, 'integration:meta-lead-fixture',
        jsonb_build_object('receiptId',$3::text,'createdAt',created_at), 'integration.meta-lead.observed'
      FROM unnest($4::uuid[], $5::text[]) AS observed(id,created_at)`,
    [indexed, scope.workspaceId, receiptId, fresh.map(item => item.referenceId), fresh.map(item => item.timestamp)]);
  }
  return { firstSeen: fresh.length, seenBefore: observations.length - fresh.length };
}

/** Bounded view of committed technical provenance. A rejected write leaves no persisted conflict. */
export async function readMetaLeadQualification(tx: SqlExecutor, scope: IntegrationScope, formId: string,
  leadId: string): Promise<MetaLeadQualificationObservation | undefined> {
  const nativeObservationId = reference(scope, formId, leadId);
  const { rows: [first] } = await tx.query<{ first_seen: Date; receipt_id: string; created_at: string }>(`SELECT
    timestamp AS first_seen, new_value->>'receiptId' AS receipt_id, new_value->>'createdAt' AS created_at
    FROM audit_record WHERE workspace_id=$1 AND entity_type=$2 AND entity_id=$3
     AND event_type='integration.meta-lead.observed' ORDER BY timestamp,id LIMIT 1`, [scope.workspaceId, indexed, nativeObservationId]);
  if (!first) return undefined;
  const limit = 100;
  const { rows } = await tx.query<{
    id: string; connection_id: string; capture_id: string; received_at: Date; created_at: string; source: string | null;
    contact_fields: unknown; email_fixture: string | null;
  }>(`SELECT r.id,e.scope->>'connectionId' AS connection_id,r.capture_id,r.received_at,
    CASE WHEN e.scope->>'providerSurface'='meta-lead-forms' THEN r.metadata->'observation'->'facts'->'leads'->>$4
      ELSE r.metadata #>> '{observation,facts,createdAt}' END AS created_at,
    CASE WHEN e.scope->>'providerSurface'='meta-lead-forms' THEN 'FORM_DISCOVERY'
      ELSE r.metadata #>> '{observation,facts,deliverySource}' END AS source,
    CASE WHEN e.scope->>'providerSurface'='meta-lead-ads'
      AND r.metadata #>> '{observation,facts,deliverySource}'='SIGNED_WEBHOOK'
      THEN r.metadata #> '{observation,facts,submittedContactFields}' END AS contact_fields,
    CASE WHEN e.scope->>'providerSurface'='meta-lead-ads'
      AND r.metadata #>> '{observation,facts,deliverySource}'='SIGNED_WEBHOOK'
      THEN r.metadata #>> '{observation,facts,syntheticEmailFixture}' END AS email_fixture
    FROM integration_receipt r JOIN integration_enrollment e ON e.id=r.enrollment_id
    WHERE e.scope @> jsonb_build_object('workspaceId',$1::text,'pageId',$2::text)
      AND r.metadata #>> '{observation,sourceAuthority}'='synthetic_fixture'
      AND r.metadata #>> '{observation,method}'='official-api'
      AND r.metadata #>> '{observation,facts,formId}'=$3
      AND ((e.scope->>'providerSurface'='meta-lead-forms' AND e.scope #>> '{target,formId}'='fixture-' || $3
          AND r.metadata #>> '{observation,operationKey}' LIKE 'meta-lead-discovery:%'
          AND r.metadata->'observation'->'facts'->'leads' ? $4)
        OR (e.scope->>'providerSurface'='meta-lead-ads' AND e.scope #>> '{target,leadId}'='fixture-' || $4
          AND r.metadata #>> '{observation,facts,providerResourceId}'=$4))
    ORDER BY r.received_at,r.id LIMIT $5`, [scope.workspaceId, scope.pageId, formId, leadId, limit + 1]);
  const inspected = rows.slice(0, limit);
  const conflict = inspected.some(row => row.created_at !== first.created_at);
  const sightings = inspected.map(row => ({ row, fields: readContactFields(row.contact_fields) }));
  const conflictingContactFields: (keyof MetaSubmittedContactFields)[] = [];
  const availability = (key: keyof MetaSubmittedContactFields) => {
    const known = new Set(sightings.map(({ fields }) => fields[key]));
    known.delete(undefined);
    if (known.size > 1) conflictingContactFields.push(key);
    return known.size === 1 ? known.values().next().value ?? 'UNKNOWN' : 'UNKNOWN';
  };
  return {
    nativeObservationId, leadId, formId, pageId: scope.pageId, createdAt: first.created_at,
    firstSeenAt: first.first_seen.toISOString(), firstReceiptId: first.receipt_id,
    deliveries: sightings.map(({ row, fields }) => ({ receiptId: row.id, connectionId: row.connection_id, captureId: row.capture_id,
      receivedAt: row.received_at.toISOString(), source: row.source === 'FORM_DISCOVERY' || row.source === 'SIGNED_WEBHOOK' ||
        row.source === 'KNOWN_LEAD_RECOVERY' ? row.source : 'UNKNOWN',
      ...(Object.keys(fields).length ? { submittedContactFields: fields } : {}),
      ...(fields.email === 'PRESENT' && row.email_fixture === META_J02_EMAIL_FIXTURE
        ? { syntheticEmailFixture: META_J02_EMAIL_FIXTURE } : {}) })),
    deliveryHistoryTruncated: rows.length > limit,
    timestampAgreement: conflict ? 'CONFLICT_IN_INSPECTED_DELIVERIES'
      : inspected.length > 1 ? 'MATCHED_IN_INSPECTED_DELIVERIES' : 'UNKNOWN',
    completeness: 'UNKNOWN',
    contactFieldAvailability: { email: availability('email'), phone_number: availability('phone_number') },
    conflictingContactFields,
  };
}

/** Resolve native IDs from their first receipt, including receipts written before this listing. */
export async function listMetaLeadQualifications(tx: SqlExecutor, scope: IntegrationScope, formId: string):
  Promise<readonly MetaLeadQualificationListItem[]> {
  const { rows } = await tx.query<{ leads: unknown; lead_id: string | null; created_at: string;
    id: string; first_seen: Date; receipt_id: string; eligible_receipt_id: string | null }>(`
    SELECT CASE WHEN e.scope->>'providerSurface'='meta-lead-forms' THEN r.metadata #> '{observation,facts,leads}' END AS leads,
      r.metadata #>> '{observation,facts,providerResourceId}' AS lead_id,
      a.new_value->>'createdAt' AS created_at, a.entity_id AS id, a.timestamp AS first_seen, r.id AS receipt_id,
      (SELECT r2.id FROM audit_record a2 JOIN integration_receipt r2 ON r2.id::text=a2.new_value->>'receiptId'
        JOIN integration_enrollment e2 ON e2.id=r2.enrollment_id
        WHERE a2.workspace_id=$1 AND a2.entity_type=$2 AND a2.entity_id=a.entity_id AND a2.event_type='integration.meta-lead.observed'
          AND e2.scope @> jsonb_build_object('workspaceId',$1::text,'pageId',$3::text)
          AND r2.metadata #>> '{observation,sourceAuthority}'='synthetic_fixture'
          AND r2.metadata #>> '{observation,method}'='official-webhook'
          AND r2.metadata #>> '{observation,facts,formId}'=$4
          AND r2.metadata #>> '{observation,facts,deliverySource}'='SIGNED_WEBHOOK'
        ORDER BY r2.received_at,r2.id LIMIT 1) AS eligible_receipt_id
    FROM audit_record a
    JOIN integration_receipt r ON r.id::text=a.new_value->>'receiptId'
    JOIN integration_enrollment e ON e.id=r.enrollment_id
    WHERE a.workspace_id=$1 AND a.entity_type=$2 AND a.event_type='integration.meta-lead.observed'
      AND e.scope @> jsonb_build_object('workspaceId',$1::text,'pageId',$3::text)
      AND r.metadata #>> '{observation,sourceAuthority}'='synthetic_fixture'
      AND r.metadata #>> '{observation,method}'='official-api'
      AND r.metadata #>> '{observation,facts,formId}'=$4
      AND ((e.scope->>'providerSurface'='meta-lead-forms' AND e.scope #>> '{target,formId}'='fixture-' || $4
          AND r.metadata #>> '{observation,operationKey}' LIKE 'meta-lead-discovery:%')
        OR (e.scope->>'providerSurface'='meta-lead-ads'
          AND e.scope #>> '{target,leadId}'='fixture-' || (r.metadata #>> '{observation,facts,providerResourceId}')))
    ORDER BY a.timestamp,a.entity_id LIMIT $5`, [scope.workspaceId, indexed, scope.pageId, formId, META_QUALIFICATION_LIMIT + 1]);
  return rows.map(row => {
    const leads = record(row.leads);
    const candidates = leads ? Object.keys(leads).filter(id => leads[id] === row.created_at) : [row.lead_id];
    const leadId = candidates.find(id => id && nativeId.test(id) && reference(scope, formId, id) === row.id);
    if (!leadId) throw new IntegrationError('OBSERVATION_UNAVAILABLE', 503);
    return { leadId, createdAt: row.created_at, nativeObservationId: row.id,
      firstSeenAt: row.first_seen.toISOString(), firstReceiptId: row.receipt_id,
      ...(row.eligible_receipt_id ? { eligibleReceiptId: row.eligible_receipt_id } : {}) };
  });
}
