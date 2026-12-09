import type {SourceObservation,SourceReceipt} from './source-observation';
import type {SourceConnection} from './source-observation';
import type {ProviderConnectionProvider,ProviderReadCredentialFence} from './provider-credentials';
import type {TransportResponse} from './provider-transport';
export type SyncProvider = ProviderConnectionProvider;
export type SyncCapability = 'synthetic-messages' | 'ads-reporting';
export type SyncObservationAdmission=(value:unknown,workspaceId:string,connection:SourceConnection)=>SourceObservation;
/** Current server credential binding; callback must not perform network/pool acquisition. */
export type SyncCommitAuthorization=(binding:{workspaceId:string;connectionId:string;provider:SyncProvider;accountId:string})=>Promise<void>;
export type SyncStatus='active'|'paused'|'revoked'|'degraded'|'blocked';
export type SyncFailure='AUTH_REVOKED'|'RATE_LIMITED'|'TIMEOUT'|'SCHEMA_INVALID'|'GAP_DETECTED'|'DATABASE_UNAVAILABLE'|'RETRY_EXHAUSTED';
/** No token or plaintext credential belongs in this state or diagnostic projection. */
export interface SyncStream {
 readonly id:string; readonly workspaceId:string; readonly connectionId:string; readonly provider:SyncProvider; readonly accountId:string;
 readonly capability:SyncCapability; readonly mode:'offline-synthetic'; readonly status:SyncStatus;
 readonly cursor:string|null; readonly completed:boolean; readonly cursorVersion:number; readonly schemaVersion:1;
 readonly lastAttemptedAt:string|null; readonly lastCommittedAt:string|null; readonly retryCount:number; readonly pageCount:number;
 readonly nextRetryAt:string|null; readonly failureCode:SyncFailure|null; readonly gapStatus:'UNKNOWN'|'NONE'|'DETECTED';
 readonly leaseOwner:string|null; readonly leaseUntil:string|null;
}
export interface SyncLease {readonly stream:SyncStream;readonly token:string;readonly owner:string;}
export type DurablePageRequest = (cursor: string | null, signal: AbortSignal, lease: SyncLease) => Promise<TransportResponse>;
export interface SyncPage<Observation = SourceObservation> {
 readonly pageKey:string; readonly expectedVersion:number; readonly expectedCursor:string|null;
 readonly nextCursor:string|null; readonly completed:boolean; readonly observations:readonly Observation[];
}
export interface SyncPageResult {readonly accepted:number;readonly duplicates:number;readonly cursor:string|null;readonly version:number;readonly replay:boolean;readonly receipts:readonly SourceReceipt[];}
export interface SyncCheckpointStore<Observation = SourceObservation> {
 createStream(workspaceId:string,connectionId:string):Promise<SyncStream>;
 getStream(workspaceId:string,id:string):Promise<SyncStream|null>;
 claimLease(workspaceId:string,id:string,owner:string,ttlMs:number,minIntervalMs?:number,rescan?:boolean):Promise<SyncLease|null>;
 releaseLease(workspaceId:string,id:string,token:string):Promise<void>;
 commitPage(workspaceId:string,id:string,token:string,page:SyncPage<Observation>,rescan?:boolean,credentialFence?:ProviderReadCredentialFence):Promise<SyncPageResult>;
 recordFailure(workspaceId:string,id:string,token:string,failure:SyncFailure,nextRetryAt:string|null):Promise<void>;
 control(workspaceId:string,id:string,action:'pause'|'resume'|'revoke'|'recover',actorId:string):Promise<void>;
}
