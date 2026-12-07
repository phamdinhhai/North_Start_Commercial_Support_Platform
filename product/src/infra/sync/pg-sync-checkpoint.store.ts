import {randomUUID} from 'node:crypto';
import {canonicalizePayload} from '../../domain/envelope/envelope';
import {contentDigester} from '../../ports/content-digester-runtime';
import {SourceIntegrationError,type SourceReceipt} from '../../ports/source-observation';
import type {SyncCheckpointStore,SyncLease,SyncPage,SyncPageResult,SyncStream,SyncFailure,SyncObservationAdmission,SyncCommitAuthorization} from '../../ports/durable-sync';
import type {ContentDigest} from '../../ports/content-digester';
import {PgSourceIntegrationStore} from '../source-integration/pg-source-integration.store';
import type {SourceReceiptIntakeObserver} from '../attention/attention-receipt-intake-observer';
import {PostgresService,type SqlExecutor} from '../postgres/postgres.service';
import type {ProviderReadCredentialFence} from '../../ports/provider-credentials';
type Row={id:string;workspace_id:string;connection_id:string;provider:SyncStream['provider'];account_id:string;capability:SyncStream['capability'];mode:'offline-synthetic';status:SyncStream['status'];cursor:string|null;completed:boolean;cursor_version:number;schema_version:1;last_attempted_at:Date|string|null;last_committed_at:Date|string|null;retry_count:number;next_retry_at:Date|string|null;failure_code:SyncFailure|null;gap_status:SyncStream['gapStatus'];lease_owner:string|null;lease_token:string|null;lease_until:Date|string|null;page_count:number};
const iso=(v:Date|string|null)=>v===null?null:new Date(v).toISOString();
const map=(r:Row):SyncStream=>({id:r.id,workspaceId:r.workspace_id,connectionId:r.connection_id,provider:r.provider,accountId:r.account_id,capability:r.capability,mode:r.mode,status:r.status,cursor:r.cursor,completed:r.completed,cursorVersion:r.cursor_version,schemaVersion:1,lastAttemptedAt:iso(r.last_attempted_at),lastCommittedAt:iso(r.last_committed_at),retryCount:r.retry_count,nextRetryAt:iso(r.next_retry_at),failureCode:r.failure_code,gapStatus:r.gap_status,leaseOwner:r.lease_owner,leaseUntil:iso(r.lease_until),pageCount:r.page_count});
const fail=(code:string,status=409):never=>{throw new SourceIntegrationError(code,status);};
const cursor=(v:unknown)=>v===null||typeof v==='string'&&v.length>0&&v.length<=4096&&!/[\x00-\x1f\x7f]/.test(v);
const technicalEvents = ['sync.meta-lead.bound','sync.pancake-technical.bound','sync.google-ads.bound','sync.meta-ads.bound','sync.tiktok-ads.bound'] as const;
const isAdsEvent = (event?: typeof technicalEvents[number]) => event === 'sync.google-ads.bound' || event === 'sync.meta-ads.bound' || event === 'sync.tiktok-ads.bound';
type TechnicalBinding = {
 readonly event: typeof technicalEvents[number];
 readonly provider: SyncStream['provider'];
 readonly connectionId: string;
 readonly identity: Readonly<Record<string,string>>;
};
export interface PgTechnicalSync<Observation> {
 readonly binding: TechnicalBinding;
 readonly permission: string;
 lockEnrollment(tx: SqlExecutor): Promise<void>;
 lockCredentialBinding?(tx: SqlExecutor, fence: ProviderReadCredentialFence): Promise<void>;
 accept(tx: SqlExecutor, stream: SyncStream, page: SyncPage<Observation>, fence?: ProviderReadCredentialFence): Promise<{ accepted: number; duplicates: number }>;
}

function streamPurposeSql(stream: string, offset: number) {
 return `(SELECT CASE WHEN $${offset}::text IS NULL THEN count(*)=0
   ELSE count(*)=1 AND bool_and(a.event_type=$${offset} AND a.new_value=$${offset+1}::jsonb)
       AND ${stream}.provider=$${offset+2} AND ${stream}.connection_id::text=$${offset+3} END
   FROM audit_record a WHERE a.workspace_id=${stream}.workspace_id AND a.entity_id=${stream}.id::text
     AND a.entity_type='sync-stream' AND a.event_type IN ('sync.meta-lead.bound','sync.pancake-technical.bound','sync.google-ads.bound','sync.meta-ads.bound','sync.tiktok-ads.bound'))`;
}

function bindingValues(binding?: TechnicalBinding) {
 return binding ? [binding.event,JSON.stringify(binding.identity),binding.provider,binding.connectionId] : [null,null,null,null];
}

export async function requireStreamPurpose(tx: SqlExecutor, stream: SyncStream, binding?: TechnicalBinding) {
 const result=await tx.query(`SELECT 1 FROM sync_stream s WHERE s.workspace_id=$1 AND s.id=$2::uuid AND ${streamPurposeSql('s',3)}`,
  [stream.workspaceId,stream.id,...bindingValues(binding)]);
 if(!result.rowCount)return fail('SYNC_CONNECTION_BINDING_INVALID',403);
}

export class PgSyncCheckpointStore<Observation = import('../../ports/source-observation').SourceObservation> implements SyncCheckpointStore<Observation> {
 constructor(private readonly db:PostgresService,private readonly admit:SyncObservationAdmission,private readonly authorize:SyncCommitAuthorization|{readonly managedActorId:string;readonly technical?:PgTechnicalSync<Observation>},private readonly receiptObserver?:SourceReceiptIntakeObserver){}
 private get technical(){return typeof this.authorize==='function'?undefined:this.authorize.technical;}
 async createStream(workspaceId:string,connectionId:string){
  return this.db.withTransaction(async tx=>{
   const technical=this.technical;
   const newId=randomUUID();
   if(typeof this.authorize!=='function'&&isAdsEvent(technical?.binding.event)) {
    await requireManagedActor(tx,workspaceId,this.authorize.managedActorId);
   }
   await technical?.lockEnrollment(tx);
   const r=await tx.query<Row>(`INSERT INTO sync_stream(id,workspace_id,connection_id,provider,account_id,capability,mode,status)
    SELECT $1,c.workspace_id,c.id,c.provider,c.page_id,$4,'offline-synthetic','active' FROM source_connection c
    WHERE c.workspace_id=$2 AND c.id=$3::uuid AND c.status='active' AND CASE WHEN $4='ads-reporting' THEN c.provider=$5 ELSE c.provider IN ('pancake','meta-page') END
    ON CONFLICT(workspace_id,connection_id,capability) DO UPDATE SET updated_at=now() RETURNING *`,[newId,workspaceId,connectionId,isAdsEvent(technical?.binding.event)?'ads-reporting':'synthetic-messages',technical?.binding.provider??null]);
   if(!r.rows[0])return fail('SYNC_CONNECTION_NOT_FOUND',404);
   const stream=map(r.rows[0]);
   if(technical&&stream.id===newId){
    const {binding}=technical;
    if(stream.provider!==binding.provider||stream.connectionId!==binding.connectionId||stream.accountId!==(binding.identity.accountId??binding.identity.pageId))return fail('SYNC_CONNECTION_BINDING_INVALID',403);
    await tx.query(`INSERT INTO audit_record(entity_type,entity_id,workspace_id,actor,event_type,new_value)
      VALUES('sync-stream',$1,$2,$3,$4,$5::jsonb)`,[stream.id,workspaceId,
      typeof this.authorize==='function'?'':this.authorize.managedActorId,binding.event,JSON.stringify(binding.identity)]);
   }
   await requireStreamPurpose(tx,stream,technical?.binding);
   return stream;
  });
 }
 async getStream(w:string,id:string){const r=await this.db.query<Row>('SELECT * FROM sync_stream WHERE workspace_id=$1 AND id=$2::uuid',[w,id]);return r.rows[0]?map(r.rows[0]):null;}
 async configureCadence(w:string,id:string,cadenceMs:number){
  const technical=this.technical;
  if(!technical || technical.binding.event!=='sync.pancake-technical.bound' || !Number.isSafeInteger(cadenceMs) ||
     cadenceMs<100 || cadenceMs>86_400_000)return fail('INPUT_INVALID',400);
  await this.db.withTransaction(async tx=>{
   await technical.lockEnrollment(tx);
   const {rows:[row]}=await tx.query<Row>('SELECT * FROM sync_stream WHERE workspace_id=$1 AND id=$2::uuid FOR UPDATE',[w,id]);
   if(!row||row.status==='revoked')return fail('SYNC_STREAM_NOT_FOUND',404);
   await requireStreamPurpose(tx,map(row),technical.binding);
   const current=await tx.query<{cadence:number}>(`SELECT (new_value->>'cadenceMs')::int AS cadence FROM audit_record
    WHERE workspace_id=$1 AND entity_id=$2 AND entity_type='sync-stream' AND event_type='sync.schedule.configured'
    ORDER BY timestamp DESC,id DESC LIMIT 1`,[w,id]);
   if(current.rows[0]?.cadence===cadenceMs)return;
   await tx.query(`INSERT INTO audit_record(entity_type,entity_id,workspace_id,actor,event_type,new_value,timestamp)
    VALUES('sync-stream',$1,$2,$3,'sync.schedule.configured',$4::jsonb,clock_timestamp())`,
    [id,w,typeof this.authorize==='function'?'':this.authorize.managedActorId,JSON.stringify({cadenceMs})]);
  });
 }
 async claimLease(w:string,id:string,owner:string,ttlMs:number,minIntervalMs=0,rescan=false){
  if(!/^[\x21-\x7e]{1,128}$/.test(owner)||!Number.isSafeInteger(ttlMs)||ttlMs<100||ttlMs>60000||
   !Number.isSafeInteger(minIntervalMs)||minIntervalMs<0||minIntervalMs>86_400_000)throw new SourceIntegrationError('INPUT_INVALID',400);
  const token=randomUUID();const r=await this.db.query<Row>(`UPDATE sync_stream SET lease_owner=$3,lease_token=$4::uuid,
   lease_until=clock_timestamp()+($5::int*interval '1 millisecond'),last_attempted_at=clock_timestamp(),updated_at=clock_timestamp()
   WHERE workspace_id=$1 AND id=$2::uuid AND status IN ('active','degraded') AND (completed=false OR $7::boolean)
   AND (next_retry_at IS NULL OR next_retry_at<=clock_timestamp()) AND (lease_until IS NULL OR lease_until<clock_timestamp())
   AND (last_attempted_at IS NULL OR last_attempted_at+(COALESCE(
    (SELECT (a.new_value->>'cadenceMs')::int FROM audit_record a WHERE a.workspace_id=sync_stream.workspace_id
     AND a.entity_id=sync_stream.id::text AND a.entity_type='sync-stream' AND a.event_type='sync.schedule.configured'
     ORDER BY a.timestamp DESC,a.id DESC LIMIT 1),$6::int)*interval '1 millisecond')<=clock_timestamp())
   AND EXISTS(SELECT 1 FROM source_connection c WHERE c.workspace_id=sync_stream.workspace_id AND c.id=sync_stream.connection_id AND c.status='active')
   AND ${streamPurposeSql('sync_stream',8)} RETURNING *`,
  [w,id,owner,token,ttlMs,minIntervalMs,rescan,...bindingValues(this.technical?.binding)]);
  return r.rows[0]?{stream:map(r.rows[0]),token,owner} as SyncLease:null;
 }
 async releaseLease(w:string,id:string,token:string){await this.db.query(`UPDATE sync_stream SET lease_owner=NULL,lease_token=NULL,lease_until=NULL,updated_at=now()
  WHERE workspace_id=$1 AND id=$2::uuid AND lease_token=$3::uuid AND ${streamPurposeSql('sync_stream',4)}`,[w,id,token,...bindingValues(this.technical?.binding)]);}
 async commitPage(w:string,id:string,token:string,page:SyncPage<Observation>,rescan=false,credentialFence?:ProviderReadCredentialFence):Promise<SyncPageResult>{
  if(!page||Object.keys(page).sort().join()!=='completed,expectedCursor,expectedVersion,nextCursor,observations,pageKey'||!Number.isSafeInteger(page.expectedVersion)||page.expectedVersion<0||
   !cursor(page.expectedCursor)||!cursor(page.nextCursor)||typeof page.completed!=='boolean'||page.completed!==(page.nextCursor===null)||typeof page.pageKey!=='string'||!/^[\x21-\x7e]{1,256}$/.test(page.pageKey)||!Array.isArray(page.observations)||page.observations.length>100)return fail('SYNC_PAGE_INVALID',400);
  // Replay identity excludes the cursor position: the same page can be retried after
  // a crash with the stream's newly observed version, while its page key/content stays fixed.
  const canonical=canonicalizePayload({pageKey:page.pageKey,nextCursor:page.nextCursor,completed:page.completed,observations:page.observations});
  if(Buffer.byteLength(canonical)>1048576)return fail('SYNC_PAGE_INVALID',400);
  return this.db.withTransaction(async tx=>{
   const technical=this.technical;
   await technical?.lockEnrollment(tx);
   if(typeof this.authorize!=='function')await requireManagedActor(tx,w,this.authorize.managedActorId);
   // Match intake/revocation lock order: source connection first, then stream.
   const c=(await tx.query<{id:string;provider:SyncStream['provider'];route:'pancake-synthetic'|'meta-page-synthetic';page_id:string;status:'active'|'revoked'}>(`SELECT c.* FROM source_connection c JOIN sync_stream s ON s.workspace_id=c.workspace_id AND s.connection_id=c.id WHERE s.workspace_id=$1 AND s.id=$2::uuid FOR UPDATE OF c`,[w,id])).rows[0];
   if(!c)return fail('SYNC_STREAM_NOT_FOUND',404);if(c.status!=='active')return fail('CONNECTION_REVOKED',403);
   const s=(await tx.query<Row & {lease_valid:boolean}>('SELECT *,lease_until>clock_timestamp() AS lease_valid FROM sync_stream WHERE workspace_id=$1 AND id=$2::uuid FOR UPDATE',[w,id])).rows[0];
   if(!['active','degraded'].includes(s.status))return fail('SYNC_STREAM_NOT_ACTIVE');
   if(s.lease_token!==token||!s.lease_valid)return fail('SYNC_LEASE_LOST');
   await requireStreamPurpose(tx,map(s),technical?.binding);
   if(typeof this.authorize!=='function'){
    if(!credentialFence || c.provider!==(technical?.binding.provider??'pancake'))return fail('CREDENTIAL_REVOKED',403);
    await requireManagedCredential(tx,w,c.id,c.page_id,credentialFence,c.provider,technical?.permission??'messages.read',!!technical);
    await technical?.lockCredentialBinding?.(tx,credentialFence);
    await requireUnexpiredLease(tx,w,id,token);
   }else{
    if(credentialFence)return fail('SYNC_PAGE_INVALID',400);
    const managed=await tx.query('SELECT 1 FROM synthetic_provider_credential WHERE workspace_id=$1 AND connection_id=$2',[w,c.id]);
    if(managed.rowCount)return fail('SYNC_MANAGED_CREDENTIAL_REQUIRED');
    await this.authorize({workspaceId:w,connectionId:c.id,provider:c.provider,accountId:c.page_id});
   }
   const prior=(await tx.query<{page_digest:ContentDigest;accepted_count:number;duplicate_count:number;next_cursor:string|null;version:number}>('SELECT * FROM sync_page_commit WHERE workspace_id=$1 AND stream_id=$2::uuid AND page_key=$3',[w,id,page.pageKey])).rows[0];
   if(prior){if(contentDigester().matches(w,'command',canonical,prior.page_digest)!==true)return fail('SYNC_PAGE_COLLISION');await tx.query(`INSERT INTO audit_record(entity_type,entity_id,workspace_id,actor,event_type,new_value) VALUES('sync-stream',$1,$2,$3,'sync.page.replayed',$4::jsonb)`,[id,w,'sync-worker:'+id,JSON.stringify({version:prior.version})]);await tx.query('UPDATE sync_stream SET lease_owner=NULL,lease_token=NULL,lease_until=NULL WHERE workspace_id=$1 AND id=$2::uuid',[w,id]);return {accepted:prior.accepted_count,duplicates:prior.duplicate_count,cursor:s.cursor,version:s.cursor_version,replay:true,receipts:[]};}
   if(s.completed&&!rescan)return fail('SYNC_STREAM_COMPLETED');
   if(s.cursor_version!==page.expectedVersion||s.cursor!==page.expectedCursor)return fail('SYNC_CURSOR_CONFLICT');
   if(!page.completed){
    if(page.nextCursor===s.cursor)return fail('SYNC_CURSOR_LOOP');
    const visited=await tx.query(`SELECT 1 FROM sync_page_commit WHERE workspace_id=$1 AND stream_id=$2::uuid
      AND (from_cursor=$3 OR next_cursor=$3) AND (NOT $4::boolean OR version > COALESCE((
        SELECT max(version) FROM sync_page_commit WHERE workspace_id=$1 AND stream_id=$2::uuid AND completed
      ), 0)) LIMIT 1`,[w,id,page.nextCursor,rescan]);
    if(visited.rows.length)return fail('SYNC_CURSOR_LOOP');
   }
   const receipts:SourceReceipt[]=[];
   let accepted=0,duplicates=0;
   if(technical){
    ({accepted,duplicates}=await technical.accept(tx,map(s),page,credentialFence));
   }else{
   if(c.provider!=='pancake'&&c.provider!=='meta-page')return fail('SYNC_CONNECTION_BINDING_INVALID',403);
   const sameTx=new PgSourceIntegrationStore({withTransaction:<T>(fn:(executor:SqlExecutor)=>Promise<T>)=>fn(tx)} as PostgresService,this.receiptObserver);
   const firstObservations = rescan ? await tx.query<{ receipt_id: string; observed_at: string }>(
    `SELECT receipt_id, observation->>'observedAt' AS observed_at FROM source_receipt
      WHERE workspace_id=$1 AND connection_id=$2 AND receipt_id=ANY($3::text[])`,
    [w,c.id,page.observations.map(value=>(value as { receiptId?: unknown } | null)?.receiptId).filter((id):id is string=>typeof id==='string'&&id.length<=256)],
   ) : undefined;
   const firstObservedAt = new Map(firstObservations?.rows.map(row => [row.receipt_id, row.observed_at]));
   for(const value of page.observations){
    const o=this.admit(value,w,{id:c.id,workspaceId:w,provider:c.provider,route:c.route,pageId:c.page_id,status:c.status,health:'SYNTHETIC_ONLY'});
    // Service identity is deliberately not a human admin and cannot claim responsibility.
    // A rescan records its own page time. Reuse the original message observation time only
    // for the immutable receipt comparison. Source intake still compares every other fact.
    const prior = rescan && o.receiptId.startsWith('pancake-http:') ? firstObservedAt.get(o.receiptId) : undefined;
    const r=await sameTx.intake({workspaceId:w,userId:'sync-worker:'+s.id,role:'viewer',isDemo:false},c.id,
     prior ? {...o,observedAt:prior} : o,{claimResponsibility:false});
    receipts.push(r);if(r.disposition==='receipt_duplicate')duplicates++;else accepted++;
   }
   }
   if(typeof this.authorize!=='function'&&credentialFence){
    await requireManagedCredential(tx,w,c.id,c.page_id,credentialFence,c.provider,technical?.permission??'messages.read',!!technical);
    await requireUnexpiredLease(tx,w,id,token);
   }
   const version=s.cursor_version+1,digest=contentDigester().digest(w,'command',canonical);
   await tx.query(`INSERT INTO sync_page_commit(id,workspace_id,stream_id,page_key,version,from_cursor,next_cursor,completed,page_digest,accepted_count,duplicate_count)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10,$11)`,[randomUUID(),w,id,page.pageKey,version,page.expectedCursor,page.nextCursor,page.completed,JSON.stringify(digest),accepted,duplicates]);
   await tx.query(`UPDATE sync_stream SET cursor=$3,cursor_version=$4,completed=$5,page_count=page_count+1,last_committed_at=now(),status='active',retry_count=0,next_retry_at=NULL,failure_code=NULL,gap_status=$7,lease_owner=NULL,lease_token=NULL,lease_until=NULL,updated_at=now() WHERE workspace_id=$1 AND id=$2::uuid AND lease_token=$6::uuid`,
   [w,id,page.nextCursor,version,page.completed,token,technical?'UNKNOWN':'NONE']);
   await tx.query(`INSERT INTO audit_record(entity_type,entity_id,workspace_id,actor,event_type,new_value) VALUES('sync-stream',$1,$2,$3,'sync.page.committed',$4::jsonb)`,[id,w,'sync-worker:'+id,JSON.stringify({version,accepted,duplicates,completed:page.completed,completeness:'UNKNOWN'})]);
   return {accepted,duplicates,cursor:page.nextCursor,version,replay:false,receipts};
  });
 }
 async recordFailure(w:string,id:string,token:string,failure:SyncFailure,nextRetryAt:string|null){
  const technical=this.technical;
  await this.db.query(`WITH failed AS (
    UPDATE sync_stream SET status=CASE WHEN $4='AUTH_REVOKED' THEN 'revoked'
      WHEN $4 IN ('SCHEMA_INVALID','GAP_DETECTED','RETRY_EXHAUSTED') THEN 'blocked' ELSE 'degraded' END,
      retry_count=retry_count+1,next_retry_at=$5::timestamptz,failure_code=$4,
      gap_status=CASE WHEN $4='GAP_DETECTED' THEN 'DETECTED' ELSE gap_status END,updated_at=now()
    WHERE workspace_id=$1 AND id=$2::uuid AND lease_token=$3::uuid AND lease_until>clock_timestamp()
      AND ${streamPurposeSql('sync_stream',6)}
    RETURNING workspace_id,id,connection_id,provider,account_id
   )
   INSERT INTO audit_record(entity_type,entity_id,workspace_id,actor,event_type,new_value,timestamp)
   SELECT 'sync-stream',f.id::text,f.workspace_id,'sync-worker:'||f.id::text,'sync.credential-revoked',
      jsonb_build_object('credentialId',c.credential_id,'version',c.version,'permission',$10::text),clock_timestamp()
   FROM failed f JOIN synthetic_provider_credential c ON c.workspace_id=f.workspace_id AND c.connection_id=f.connection_id
     AND c.provider=f.provider AND c.account_id=f.account_id
   WHERE $4='AUTH_REVOKED' AND $10=ANY(c.scopes) AND cardinality(c.scopes)=1 AND c.revoked_at IS NOT NULL`,
   [w,id,token,failure,nextRetryAt,...bindingValues(technical?.binding),
    technical?.binding.event==='sync.pancake-technical.bound'?technical.permission:null]);
 }
 async control(w:string,id:string,action:'pause'|'resume'|'revoke'|'recover',actorId:string){
  if(!actorId)return fail('UNAUTHORIZED',401);
  await this.db.withTransaction(async tx=>{
   if(action==='recover'){
    await this.recover(tx,w,id,actorId);
    return;
   }
   const technical=this.technical;
   if(technical){
    await technical.lockEnrollment(tx);
    const {rows:[row]}=await tx.query<Row>('SELECT * FROM sync_stream WHERE workspace_id=$1 AND id=$2::uuid FOR UPDATE',[w,id]);
    if(!row)return fail('SYNC_STREAM_NOT_FOUND',404);
    await requireStreamPurpose(tx,map(row),technical.binding);
   }
   const status=action==='pause'?'paused':action==='resume'?'active':'revoked';
   const r=await tx.query(`UPDATE sync_stream SET status=$3,failure_code=CASE WHEN $3='revoked' THEN 'AUTH_REVOKED' ELSE NULL END,
    lease_owner=NULL,lease_token=NULL,lease_until=NULL,updated_at=now()
    WHERE workspace_id=$1 AND id=$2::uuid AND (capability<>'ads-reporting' OR $4::boolean) AND (status<>'revoked' OR ($3='revoked' AND NOT EXISTS(
      SELECT 1 FROM audit_record a WHERE a.workspace_id=$1 AND a.entity_id=sync_stream.id::text AND a.entity_type='sync-stream'
       AND a.event_type='sync.control' AND a.new_value->>'action'='revoke'))) RETURNING id`,[w,id,status,isAdsEvent(technical?.binding.event)]);
   if(!r.rowCount)return fail('SYNC_STREAM_NOT_FOUND',404);
   await tx.query(`INSERT INTO audit_record(entity_type,entity_id,workspace_id,actor,event_type,new_value)
    VALUES('sync-stream',$1,$2,$3,'sync.control',$4::jsonb)`,[id,w,actorId,JSON.stringify({action})]);
  });
 }
 private async recover(tx:SqlExecutor,w:string,id:string,actorId:string){
  const {rows:[binding]}=await tx.query<{enrollment_id:string}>(`SELECT new_value->>'enrollmentId' AS enrollment_id
   FROM audit_record WHERE workspace_id=$1 AND entity_id=$2 AND entity_type='sync-stream' AND event_type='sync.pancake-technical.bound'`,[w,id]);
  if(!binding)return fail('SYNC_RECOVERY_UNAVAILABLE');
  const grant=await tx.query(`SELECT e.id FROM integration_enrollment e WHERE e.id=$1 AND e.revoked_at IS NULL
   AND e.expires_at>clock_timestamp() AND e.scope->>'workspaceId'=$2
   AND EXISTS (SELECT 1 FROM audit_record a JOIN memberships m ON m.workspace_id=$2 AND m.user_id::text=a.actor
     JOIN platform_user u ON u.id=m.user_id WHERE a.entity_type='integration-enrollment' AND a.entity_id=e.id::text
       AND a.event_type='integration.enrollment.issued' AND m.status='active' AND m.revoked_at IS NULL
       AND m.base_role='admin' AND u.status='active' FOR SHARE OF m,u) FOR UPDATE OF e`,[binding.enrollment_id,w]);
  if(!grant.rowCount)return fail('SYNC_RECOVERY_UNAVAILABLE');
  await requireManagedActor(tx,w,actorId);
  const source=await tx.query(`SELECT c.id FROM source_connection c JOIN sync_stream s ON
    s.workspace_id=c.workspace_id AND s.connection_id=c.id WHERE s.workspace_id=$1 AND s.id=$2::uuid
    AND c.status='active' AND c.provider='pancake' FOR UPDATE OF c`,[w,id]);
  if(!source.rowCount)return fail('SYNC_RECOVERY_UNAVAILABLE');
  const {rows:[row]}=await tx.query<Row>('SELECT * FROM sync_stream WHERE workspace_id=$1 AND id=$2::uuid FOR UPDATE',[w,id]);
  if(!row||row.status!=='revoked'||row.failure_code!=='AUTH_REVOKED')return fail('SYNC_RECOVERY_UNAVAILABLE');
  if(this.technical)await requireStreamPurpose(tx,map(row),this.technical.binding);
  const {rows:[current]}=await tx.query<{version:number}>(`SELECT c.version FROM synthetic_provider_credential c
   JOIN LATERAL(SELECT a.new_value FROM audit_record a WHERE a.workspace_id=$1 AND a.entity_id=$2
    AND a.entity_type='sync-stream' AND a.event_type='sync.credential-revoked'
    AND NOT EXISTS(SELECT 1 FROM audit_record r WHERE r.workspace_id=a.workspace_id AND r.entity_id=a.entity_id
      AND r.entity_type=a.entity_type AND r.event_type='sync.recovered' AND r.timestamp>=a.timestamp)
    ORDER BY a.timestamp DESC,a.id DESC LIMIT 1) f ON true
   WHERE c.workspace_id=$1 AND c.connection_id=$3 AND c.provider='pancake' AND c.account_id=$4
    AND c.credential_id::text=f.new_value->>'credentialId' AND c.version>(f.new_value->>'version')::int
    AND c.revoked_at IS NULL AND c.expires_at>clock_timestamp() AND f.new_value->>'permission'=ANY(c.scopes) AND cardinality(c.scopes)=1
    AND NOT EXISTS(SELECT 1 FROM audit_record a WHERE a.workspace_id=$1 AND a.entity_id=$2
     AND a.entity_type='sync-stream' AND a.event_type='sync.control' AND a.new_value->>'action'='revoke')
   FOR SHARE OF c`,[w,id,row.connection_id,row.account_id]);
  if(!current)return fail('SYNC_RECOVERY_UNAVAILABLE');
  await tx.query(`UPDATE sync_stream SET status='active',failure_code=NULL,retry_count=0,next_retry_at=NULL,
    lease_owner=NULL,lease_token=NULL,lease_until=NULL,updated_at=now() WHERE workspace_id=$1 AND id=$2::uuid`,[w,id]);
  await tx.query(`INSERT INTO audit_record(entity_type,entity_id,workspace_id,actor,event_type,new_value,timestamp)
    VALUES('sync-stream',$1,$2,$3,'sync.recovered',jsonb_build_object('credentialVersion',$4::int),clock_timestamp())`,[id,w,actorId,current.version]);
 }
}

async function requireManagedActor(tx:SqlExecutor,workspaceId:string,userId:string){
 const actor=await tx.query(`SELECT m.id FROM memberships m JOIN platform_user u ON u.id=m.user_id
  WHERE m.workspace_id=$1 AND m.user_id::text=$2 AND m.status='active' AND m.revoked_at IS NULL
  AND m.base_role='admin' AND u.status='active' FOR SHARE OF m,u`,[workspaceId,userId]);
 if(!actor.rowCount)return fail('CREDENTIAL_REVOKED',403);
}

async function requireManagedCredential(tx:SqlExecutor,workspaceId:string,connectionId:string,accountId:string,fence:ProviderReadCredentialFence,
 provider:SyncStream['provider'],permission:string,exactScope:boolean){
 if(!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu.test(fence.credentialId)||
  !Number.isSafeInteger(fence.version)||fence.version<1)return fail('CREDENTIAL_REVOKED',403);
 const {rows:[row]}=await tx.query<{version:number;revoked_at:Date|null;unexpired:boolean}>(`SELECT version,revoked_at,expires_at>clock_timestamp() AS unexpired
  FROM synthetic_provider_credential WHERE workspace_id=$1 AND connection_id=$2 AND credential_id=$3
   AND provider=$5 AND account_id=$4 AND $6=ANY(scopes) AND (NOT $7::boolean OR cardinality(scopes)=1) FOR SHARE`,
 [workspaceId,connectionId,fence.credentialId,accountId,provider,permission,exactScope]);
 if(!row||row.revoked_at)return fail('CREDENTIAL_REVOKED',403);
 if(row.version!==fence.version||!row.unexpired)return fail('SYNC_CREDENTIAL_CHANGED');
}

async function requireUnexpiredLease(tx:SqlExecutor,workspaceId:string,streamId:string,token:string){
 const lease=await tx.query(`SELECT 1 FROM sync_stream WHERE workspace_id=$1 AND id=$2::uuid
  AND lease_token=$3::uuid AND lease_until>clock_timestamp()`,[workspaceId,streamId,token]);
 if(!lease.rowCount)return fail('SYNC_LEASE_LOST');
}
