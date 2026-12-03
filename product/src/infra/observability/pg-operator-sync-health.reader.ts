import type { OperatorSyncFailure, SyncHealthReader, SyncHealthSource } from '../../ports/operator-sync-health';
import type { SqlExecutor } from '../postgres/postgres.service';
type Row={id:string;workspace_id:string;connection_id:string;provider:'pancake'|'meta-page';mode:'offline-synthetic'|'provider-read-only';status:SyncHealthSource['status'];cursor_version:number;completed:boolean;last_attempted_at:Date|null;last_committed_at:Date|null;retry_count:number;next_retry_at:Date|null;failure_code:OperatorSyncFailure;gap_status:SyncHealthSource['gapStatus'];observed_at:Date;receipt_count:number;quarantine_count:number;last_observation_commit:Date|null;cadence_ms:number|null;next_scheduled_at:Date|null;access_state:SyncHealthSource['accessState']};
const iso=(v:Date|null)=>v?new Date(v).toISOString():null;
/** Bounded, explicit SQL allowlist. No credential, cursor text, payload or lease token selected. */
export class PgOperatorSyncHealthReader implements SyncHealthReader {
 constructor(private readonly db:SqlExecutor){}
 async list(workspaceId:string,limit:number){
  const bounded=Math.max(1,Math.min(100,Math.floor(limit)));
  const result=await this.db.query<Row>(`WITH page AS MATERIALIZED(SELECT * FROM sync_stream WHERE workspace_id=$1 ORDER BY created_at,id LIMIT $2)
   SELECT s.id,s.workspace_id,s.connection_id,s.provider,s.mode,CASE WHEN c.status='revoked' THEN 'revoked' ELSE s.status END AS status,s.cursor_version,s.completed,
   s.last_attempted_at,s.last_committed_at,s.retry_count,s.next_retry_at,s.failure_code,s.gap_status,clock_timestamp() AS observed_at,
   CASE WHEN purpose.event_type IS NULL THEN r.receipt_count ELSE (SELECT count(*)::int FROM sync_page_commit p WHERE p.stream_id=s.id) END AS receipt_count,
   r.quarantine_count,
   CASE WHEN purpose.event_type IS NULL THEN r.last_observation_commit ELSE (SELECT max(p.committed_at)
      FROM sync_page_commit p WHERE p.stream_id=s.id AND p.accepted_count>0) END AS last_observation_commit,
   schedule.cadence_ms,
   CASE WHEN schedule.cadence_ms IS NOT NULL AND s.status IN ('active','degraded') AND c.status='active'
     THEN COALESCE(s.last_attempted_at+(schedule.cadence_ms*interval '1 millisecond'),schedule.configured_at)
   END AS next_scheduled_at,
   CASE WHEN c.status='revoked' THEN 'SOURCE_REVOKED'
     WHEN s.status<>'revoked' THEN NULL
     WHEN EXISTS(SELECT 1 FROM audit_record a WHERE a.workspace_id=s.workspace_id AND a.entity_id=s.id::text
       AND a.entity_type='sync-stream' AND a.event_type='sync.control' AND a.new_value->>'action'='revoke') THEN 'ADMINISTRATIVELY_REVOKED'
     WHEN failure.new_value IS NULL OR e.id IS NULL THEN 'AUTHORIZATION_UNAVAILABLE'
     WHEN EXISTS(SELECT 1 FROM synthetic_provider_credential sc WHERE sc.workspace_id=s.workspace_id AND sc.connection_id=s.connection_id
       AND sc.provider=s.provider AND sc.account_id=s.account_id AND sc.credential_id::text=failure.new_value->>'credentialId'
       AND sc.version>(failure.new_value->>'version')::int AND sc.revoked_at IS NULL AND sc.expires_at>clock_timestamp()
       AND failure.new_value->>'permission'=ANY(sc.scopes) AND cardinality(sc.scopes)=1) THEN 'RECOVERY_READY'
     ELSE 'RECONNECT_REQUIRED' END AS access_state
   FROM page s JOIN source_connection c ON c.workspace_id=s.workspace_id AND c.id=s.connection_id
   LEFT JOIN LATERAL(SELECT a.event_type,a.new_value FROM audit_record a WHERE a.workspace_id=s.workspace_id AND a.entity_id=s.id::text
     AND a.entity_type='sync-stream' AND a.event_type IN ('sync.meta-lead.bound','sync.pancake-technical.bound') LIMIT 1) purpose ON true
   LEFT JOIN LATERAL(SELECT (a.new_value->>'cadenceMs')::int AS cadence_ms,a.timestamp AS configured_at
     FROM audit_record a WHERE a.workspace_id=s.workspace_id AND a.entity_id=s.id::text AND a.entity_type='sync-stream'
     AND a.event_type='sync.schedule.configured' ORDER BY a.timestamp DESC,a.id DESC LIMIT 1) schedule ON true
   LEFT JOIN LATERAL(SELECT a.new_value FROM audit_record a WHERE a.workspace_id=s.workspace_id AND a.entity_id=s.id::text
     AND a.entity_type='sync-stream' AND a.event_type='sync.credential-revoked'
     AND NOT EXISTS(SELECT 1 FROM audit_record z WHERE z.workspace_id=a.workspace_id AND z.entity_id=a.entity_id
       AND z.entity_type=a.entity_type AND z.event_type='sync.recovered' AND z.timestamp>=a.timestamp)
     ORDER BY a.timestamp DESC,a.id DESC LIMIT 1) failure ON true
   LEFT JOIN integration_enrollment e ON e.id::text=purpose.new_value->>'enrollmentId' AND e.revoked_at IS NULL AND e.expires_at>clock_timestamp()
     AND EXISTS(SELECT 1 FROM audit_record a JOIN memberships m ON m.workspace_id=s.workspace_id AND m.user_id::text=a.actor
        JOIN platform_user u ON u.id=m.user_id WHERE a.entity_type='integration-enrollment' AND a.entity_id=e.id::text
        AND a.event_type='integration.enrollment.issued' AND m.status='active' AND m.revoked_at IS NULL AND m.base_role='admin' AND u.status='active')
   CROSS JOIN LATERAL(SELECT count(*)::int receipt_count,count(*) FILTER(WHERE sr.quarantine_reason IS NOT NULL)::int quarantine_count,
     max(sr.created_at) FILTER(WHERE sr.quarantine_reason IS NULL AND EXISTS(
       SELECT 1 FROM audit_record a WHERE a.workspace_id=sr.workspace_id AND a.entity_type='source-integration'
        AND a.entity_id=sr.id::text AND a.actor='sync-worker:' || s.id::text AND a.event_type='source.receipt.appended'
     )) AS last_observation_commit FROM source_receipt sr
     WHERE sr.workspace_id=s.workspace_id AND sr.connection_id=s.connection_id)r
   ORDER BY s.created_at,s.id`,[workspaceId,bounded+1]);
  const now=result.rows[0]?.observed_at??(await this.db.query<{observed_at:Date}>('SELECT clock_timestamp() AS observed_at')).rows[0].observed_at;
  return {items:result.rows.slice(0,bounded).map(r=>({id:r.id,workspaceId:r.workspace_id,connectionId:r.connection_id,provider:r.provider,mode:r.mode,status:r.status,cursorVersion:r.cursor_version,completed:r.completed,lastAttemptedAt:iso(r.last_attempted_at),lastCommittedAt:iso(r.last_committed_at),lastObservationCommittedAt:iso(r.last_observation_commit),retryCount:r.retry_count,nextRetryAt:iso(r.next_retry_at),failureCode:r.failure_code,gapStatus:r.gap_status,localReceiptCount:r.receipt_count,quarantineCount:r.quarantine_count,configuredCadenceMs:r.cadence_ms,nextScheduledAt:iso(r.next_scheduled_at),accessState:r.access_state})),observedAt:new Date(now).toISOString(),truncated:result.rows.length>bounded};
 }
}
