import { createHash } from 'node:crypto';
import { IntegrationError, type IntegrationScope, type Upload } from '../../ports/integration';
import type { SqlExecutor } from '../postgres/postgres.service';

const nativeId = /^[1-9]\d{0,19}$/u;
const indexed = 'meta-lead-native-observation';

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : undefined;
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
