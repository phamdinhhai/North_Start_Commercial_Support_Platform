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
type Row={id:string;workspace_id:string;connection_id:string;provider:'pancake'|'meta-page';account_id:string;capability:'synthetic-messages';mode:'offline-synthetic';status:SyncStream['status'];cursor:string|null;completed:boolean;cursor_version:number;schema_version:1;last_attempted_at:Date|string|null;last_committed_at:Date|string|null;retry_count:number;next_retry_at:Date|string|null;failure_code:SyncFailure|null;gap_status:SyncStream['gapStatus'];lease_owner:string|null;lease_token:string|null;lease_until:Date|string|null;page_count:number};
const iso=(v:Date|string|null)=>v===null?null:new Date(v).toISOString();
const map=(r:Row):SyncStream=>({id:r.id,workspaceId:r.workspace_id,connectionId:r.connection_id,provider:r.provider,accountId:r.account_id,capability:r.capability,mode:r.mode,status:r.status,cursor:r.cursor,completed:r.completed,cursorVersion:r.cursor_version,schemaVersion:1,lastAttemptedAt:iso(r.last_attempted_at),lastCommittedAt:iso(r.last_committed_at),retryCount:r.retry_count,nextRetryAt:iso(r.next_retry_at),failureCode:r.failure_code,gapStatus:r.gap_status,leaseOwner:r.lease_owner,leaseUntil:iso(r.lease_until),pageCount:r.page_count});
const fail=(code:string,status=409):never=>{throw new SourceIntegrationError(code,status);};
const cursor=(v:unknown)=>v===null||typeof v==='string'&&v.length>0&&v.length<=4096&&!/[\x00-\x1f\x7f]/.test(v);
export interface PgTechnicalSync<Observation> {
 readonly permission: string;
 readonly connectionId: string;
 lockEnrollment(tx: SqlExecutor): Promise<void>;
 bind(tx: SqlExecutor, stream: SyncStream): Promise<void>;
 requireBinding(tx: SqlExecutor, stream: SyncStream): Promise<void>;
 accept(tx: SqlExecutor, stream: SyncStream, page: SyncPage<Observation>): Promise<{ accepted: number; duplicates: number }>;
}
export class PgSyncCheckpointStore<Observation = import('../../ports/source-observation').SourceObservation> implements SyncCheckpointStore<Observation> {
 constructor(private readonly db:PostgresService,private readonly admit:SyncObservationAdmission,private readonly authorize:SyncCommitAuthorization|{readonly managedActorId:string;readonly technical?:PgTechnicalSync<Observation>},private readonly receiptObserver?:SourceReceiptIntakeObserver){}
 async createStream(workspaceId:string,connectionId:string){
  return this.db.withTransaction(async tx=>{
   const technical=typeof this.authorize==='function'?undefined:this.authorize.technical;
   await technical?.lockEnrollment(tx);
   const r=await tx.query<Row>(`INSERT INTO sync_stream(id,workspace_id,connection_id,provider,account_id,capability,mode,status)
    SELECT $1,c.workspace_id,c.id,c.provider,c.page_id,'synthetic-messages','offline-synthetic','active' FROM source_connection c
    WHERE c.workspace_id=$2 AND c.id=$3::uuid AND c.status='active'
    ON CONFLICT(workspace_id,connection_id,capability) DO UPDATE SET updated_at=now() RETURNING *`,[randomUUID(),workspaceId,connectionId]);
   if(!r.rows[0])return fail('SYNC_CONNECTION_NOT_FOUND',404);
   const stream=map(r.rows[0]);
   if(technical)await technical.bind(tx,stream);
   else if(stream.provider==='meta-page')await requireLegacyPurpose(tx,workspaceId,stream.id);
   return stream;
  });
 }
 async getStream(w:string,id:string){const r=await this.db.query<Row>('SELECT * FROM sync_stream WHERE workspace_id=$1 AND id=$2::uuid',[w,id]);return r.rows[0]?map(r.rows[0]):null;}
 async claimLease(w:string,id:string,owner:string,ttlMs:number,minIntervalMs=0,rescan=false){
  if(!/^[\x21-\x7e]{1,128}$/.test(owner)||!Number.isSafeInteger(ttlMs)||ttlMs<100||ttlMs>60000||
   !Number.isSafeInteger(minIntervalMs)||minIntervalMs<0||minIntervalMs>86_400_000)throw new SourceIntegrationError('INPUT_INVALID',400);
  const token=randomUUID();const r=await this.db.query<Row>(`UPDATE sync_stream SET lease_owner=$3,lease_token=$4::uuid,
   lease_until=clock_timestamp()+($5::int*interval '1 millisecond'),last_attempted_at=clock_timestamp(),updated_at=clock_timestamp()
   WHERE workspace_id=$1 AND id=$2::uuid AND status IN ('active','degraded') AND (completed=false OR $7::boolean)
   AND (next_retry_at IS NULL OR next_retry_at<=clock_timestamp()) AND (lease_until IS NULL OR lease_until<clock_timestamp())
   AND ($6::int=0 OR last_attempted_at IS NULL OR last_attempted_at+($6::int*interval '1 millisecond')<=clock_timestamp())
   AND EXISTS(SELECT 1 FROM source_connection c WHERE c.workspace_id=sync_stream.workspace_id AND c.id=sync_stream.connection_id AND c.status='active')
   AND ($8::boolean=EXISTS(SELECT 1 FROM audit_record a WHERE a.workspace_id=sync_stream.workspace_id
    AND a.entity_id=sync_stream.id::text AND a.entity_type='sync-stream' AND a.event_type='sync.meta-lead.bound')) RETURNING *`,
  [w,id,owner,token,ttlMs,minIntervalMs,rescan,typeof this.authorize!=='function'&&Boolean(this.authorize.technical)]);
  return r.rows[0]?{stream:map(r.rows[0]),token,owner} as SyncLease:null;
 }
 async releaseLease(w:string,id:string,token:string){await this.db.query(`UPDATE sync_stream SET lease_owner=NULL,lease_token=NULL,lease_until=NULL,updated_at=now() WHERE workspace_id=$1 AND id=$2::uuid AND lease_token=$3::uuid`,[w,id,token]);}
 async commitPage(w:string,id:string,token:string,page:SyncPage<Observation>,rescan=false,credentialFence?:ProviderReadCredentialFence):Promise<SyncPageResult>{
  if(!page||Object.keys(page).sort().join()!=='completed,expectedCursor,expectedVersion,nextCursor,observations,pageKey'||!Number.isSafeInteger(page.expectedVersion)||page.expectedVersion<0||
   !cursor(page.expectedCursor)||!cursor(page.nextCursor)||typeof page.completed!=='boolean'||page.completed!==(page.nextCursor===null)||typeof page.pageKey!=='string'||!/^[\x21-\x7e]{1,256}$/.test(page.pageKey)||!Array.isArray(page.observations)||page.observations.length>100)return fail('SYNC_PAGE_INVALID',400);
  // Replay identity excludes the cursor position: the same page can be retried after
  // a crash with the stream's newly observed version, while its page key/content stays fixed.
  const canonical=canonicalizePayload({pageKey:page.pageKey,nextCursor:page.nextCursor,completed:page.completed,observations:page.observations});
  if(Buffer.byteLength(canonical)>1048576)return fail('SYNC_PAGE_INVALID',400);
  return this.db.withTransaction(async tx=>{
   const technical=typeof this.authorize==='function'?undefined:this.authorize.technical;
   await technical?.lockEnrollment(tx);
   if(typeof this.authorize!=='function')await requireManagedActor(tx,w,this.authorize.managedActorId);
   // Match intake/revocation lock order: source connection first, then stream.
   const c=(await tx.query<{id:string;provider:'pancake'|'meta-page';route:'pancake-synthetic'|'meta-page-synthetic';page_id:string;status:'active'|'revoked'}>(`SELECT c.* FROM source_connection c JOIN sync_stream s ON s.workspace_id=c.workspace_id AND s.connection_id=c.id WHERE s.workspace_id=$1 AND s.id=$2::uuid FOR UPDATE OF c`,[w,id])).rows[0];
   if(!c)return fail('SYNC_STREAM_NOT_FOUND',404);if(c.status!=='active')return fail('CONNECTION_REVOKED',403);
   const s=(await tx.query<Row & {lease_valid:boolean}>('SELECT *,lease_until>clock_timestamp() AS lease_valid FROM sync_stream WHERE workspace_id=$1 AND id=$2::uuid FOR UPDATE',[w,id])).rows[0];
   if(!['active','degraded'].includes(s.status))return fail('SYNC_STREAM_NOT_ACTIVE');
   if(s.lease_token!==token||!s.lease_valid)return fail('SYNC_LEASE_LOST');
   if(!technical&&c.provider==='meta-page')await requireLegacyPurpose(tx,w,id);
   if(typeof this.authorize!=='function'){
    if(!credentialFence || (technical ? c.provider!=='meta-page'||technical.connectionId!==c.id : c.provider!=='pancake'))return fail('CREDENTIAL_REVOKED',403);
    await technical?.requireBinding(tx,map(s));
    await requireManagedCredential(tx,w,c.id,c.page_id,credentialFence,c.provider,technical?.permission??'messages.read');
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
    ({accepted,duplicates}=await technical.accept(tx,map(s),page));
   }else{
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
    await requireManagedCredential(tx,w,c.id,c.page_id,credentialFence,c.provider,technical?.permission??'messages.read');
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
 async recordFailure(w:string,id:string,token:string,failure:SyncFailure,nextRetryAt:string|null){await this.db.query(`UPDATE sync_stream SET status=CASE WHEN $4='AUTH_REVOKED' THEN 'revoked' WHEN $4 IN ('SCHEMA_INVALID','GAP_DETECTED','RETRY_EXHAUSTED') THEN 'blocked' ELSE 'degraded' END,retry_count=retry_count+1,next_retry_at=$5::timestamptz,failure_code=$4,gap_status=CASE WHEN $4='GAP_DETECTED' THEN 'DETECTED' ELSE gap_status END,updated_at=now() WHERE workspace_id=$1 AND id=$2::uuid AND lease_token=$3::uuid AND lease_until>clock_timestamp()`,[w,id,token,failure,nextRetryAt]);}
 async control(w:string,id:string,action:'pause'|'resume'|'revoke',actorId:string){if(!actorId)return fail('UNAUTHORIZED',401);const status=action==='pause'?'paused':action==='resume'?'active':'revoked';await this.db.withTransaction(async tx=>{const r=await tx.query(`UPDATE sync_stream SET status=$3,failure_code=CASE WHEN $3='revoked' THEN 'AUTH_REVOKED' ELSE NULL END,lease_owner=NULL,lease_token=NULL,lease_until=NULL,updated_at=now() WHERE workspace_id=$1 AND id=$2::uuid AND status<>'revoked' RETURNING id`,[w,id,status]);if(!r.rowCount)return fail('SYNC_STREAM_NOT_FOUND',404);await tx.query(`INSERT INTO audit_record(entity_type,entity_id,workspace_id,actor,event_type,new_value) VALUES('sync-stream',$1,$2,$3,'sync.control',$4::jsonb)`,[id,w,actorId,JSON.stringify({action})]);});}
}

async function requireLegacyPurpose(tx:SqlExecutor,workspaceId:string,streamId:string){
 const binding=await tx.query(`SELECT 1 FROM audit_record WHERE workspace_id=$1 AND entity_id=$2
  AND entity_type='sync-stream' AND event_type='sync.meta-lead.bound'`,[workspaceId,streamId]);
 if(binding.rowCount)return fail('SYNC_CONNECTION_BINDING_INVALID',403);
}

async function requireManagedActor(tx:SqlExecutor,workspaceId:string,userId:string){
 const actor=await tx.query(`SELECT m.id FROM memberships m JOIN platform_user u ON u.id=m.user_id
  WHERE m.workspace_id=$1 AND m.user_id::text=$2 AND m.status='active' AND m.revoked_at IS NULL
  AND m.base_role='admin' AND u.status='active' FOR SHARE OF m,u`,[workspaceId,userId]);
 if(!actor.rowCount)return fail('CREDENTIAL_REVOKED',403);
}

async function requireManagedCredential(tx:SqlExecutor,workspaceId:string,connectionId:string,accountId:string,fence:ProviderReadCredentialFence,
 provider:'pancake'|'meta-page',permission:string){
 if(!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu.test(fence.credentialId)||
  !Number.isSafeInteger(fence.version)||fence.version<1)return fail('CREDENTIAL_REVOKED',403);
 const {rows:[row]}=await tx.query<{version:number;revoked_at:Date|null;unexpired:boolean}>(`SELECT version,revoked_at,expires_at>clock_timestamp() AS unexpired
  FROM synthetic_provider_credential WHERE workspace_id=$1 AND connection_id=$2 AND credential_id=$3
   AND provider=$5 AND account_id=$4 AND $6=ANY(scopes) AND ($5='pancake' OR cardinality(scopes)=1) FOR SHARE`,
 [workspaceId,connectionId,fence.credentialId,accountId,provider,permission]);
 if(!row||row.revoked_at)return fail('CREDENTIAL_REVOKED',403);
 if(row.version!==fence.version||!row.unexpired)return fail('SYNC_CREDENTIAL_CHANGED');
}

async function requireUnexpiredLease(tx:SqlExecutor,workspaceId:string,streamId:string,token:string){
 const lease=await tx.query(`SELECT 1 FROM sync_stream WHERE workspace_id=$1 AND id=$2::uuid
  AND lease_token=$3::uuid AND lease_until>clock_timestamp()`,[workspaceId,streamId,token]);
 if(!lease.rowCount)return fail('SYNC_LEASE_LOST');
}
