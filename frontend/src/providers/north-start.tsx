import {createContext,useContext,useEffect,useState,type ReactNode} from 'react';
import {HttpError,type AuthProvider,type DataProvider} from 'ra-core';
import {formatRoleLabel,isRawUuid} from '@/design-system/terminology';

export interface RuntimeIdentity {version:string;deploymentMode:string;authMode:string;providerExecutionMode?:string;dataClassification?:string;buildSource?:string;buildSha?:string;builtAt?:string}
export type CapabilityProfile = 'commercial_stable' | 'full';
export interface Session {authenticated:boolean;hasMembership?:boolean;canCreateEnterprise?:boolean;pendingInvitationEligible?:boolean;invitationReady?:boolean;preMembershipIdentity?:{issuer:string;subject:string;email?:string;emailVerified?:boolean};csrfToken?:string;loginAvailable?:boolean;syntheticOnly?:boolean;sourceIntegration?:boolean;scopedPancakeInbox?:boolean;distributionEnabled?:boolean;capabilityProfile?:CapabilityProfile;capabilities?:Record<string,boolean>;runtime?:RuntimeIdentity;context?:{workspaceId:string;workspaceName?:string;userId:string;role:string;displayName?:string}}
export type SessionView = Session;
export const isCommercialStable=(session?:Session|null):boolean=>session?.capabilityProfile==='commercial_stable'||session?.capabilities?.aiCopilot===false;
export interface LeadRecord {id:string;leadId:string;displayName:string;status:string;ownerUserId?:string;version:number;isSynthetic?:boolean;currentContext?:string|null;[key:string]:unknown}
export interface LeadDetail {version:number;isSynthetic:boolean;sourceEnvelopeId?:string;currentContext:string|null|{text:string};lead:{id:string;displayName:string;status:string;owner?:string;handoffRecipient?:string};workItems:Array<{id:string;action:string;status:string;actor:string;dueAt?:string;supersedesWorkId?:string;completionEvidence:string}>;outcomes:Array<{id:string;value:string;actor:string;reason:string;timestamp:string;assertionStatus?:string}>}
let current:Session={authenticated:false};let generation=0;
const changed=()=>window.dispatchEvent(new Event('north-start-session'));
export const sessionIdentity=(s:Session)=>[
  Boolean(s.authenticated),
  s.hasMembership !== false,
  s.context?.workspaceId ?? '',
  s.context?.userId ?? '',
  s.context?.role ?? '',
  Boolean(s.syntheticOnly),
  Boolean(s.sourceIntegration),
  Boolean(s.distributionEnabled),
  s.capabilityProfile ?? '',
  s.runtime?.dataClassification ?? '',
  s.runtime?.providerExecutionMode ?? '',
].join(':');
const identity=sessionIdentity;
export interface NorthStartRequestOptions extends RequestInit {redirectOnForbidden?:boolean}
export const northStart={
 get session(){return current;},get generation(){return generation;},
 async request<T=any>(path:string,init:NorthStartRequestOptions={}):Promise<T>{
  if(!path.startsWith('/v1/')||path.startsWith('//'))throw new Error('Chỉ cho phép API North Start cùng origin.');
  const {redirectOnForbidden=true,...fetchInit}=init;
  const ticket=generation;const mutation=fetchInit.method&&fetchInit.method!=='GET';const hasBody=fetchInit.body!==undefined&&fetchInit.body!==null;
  const response=await fetch(path,{...fetchInit,cache:'no-store',credentials:'same-origin',redirect:'error',headers:{...(mutation?{...(hasBody?{'Content-Type':'application/json'}:{}),'X-CSRF-Token':current.csrfToken??''}:{}),...fetchInit.headers}});
  const body=response.status===204?null:await response.json().catch(()=>({code:'INVALID_RESPONSE',message:'Phản hồi không hợp lệ.'}));
  if(ticket!==generation)throw new HttpError('Phiên hoặc workspace đã thay đổi.',409,{code:'STALE_SESSION'});
  if(!response.ok){const errCode=typeof body?.code==='string'?body.code:'';const isProviderError=path.startsWith('/v1/integrations/')&&['TOKEN_VALIDATION_FAILED','MCP_BINDING_REVOKED','OAUTH_PROVIDER_ERROR','OAUTH_TOKEN_EXCHANGE_FAILED'].includes(errCode);if(response.status===401&&!isProviderError){current={authenticated:false,loginAvailable:true};generation++;changed();}else if(response.status===403&&redirectOnForbidden){window.location.hash='#/access-denied';generation++;changed();}throw new HttpError(body?.message??body?.code??'Yêu cầu không thành công.',response.status,body);}
  return body as T;
 },
 async refresh(){const fresh=await northStart.request<Session>('/v1/auth/session');if(identity(fresh)!==identity(current))generation++;current=fresh;changed();return fresh;},
 async logout(){
  try {
   await northStart.request('/v1/auth/logout',{method:'POST',body:'{}',redirectOnForbidden:false});
  } catch (error) {
   if (!(error instanceof HttpError && error.status === 401)) throw error;
   // A 401 already invalidated the client session in request().
   cursors.clear();
   return;
  }
  cursors.clear();
  current={authenticated:false,loginAvailable:current.loginAvailable,syntheticOnly:current.syntheticOnly};
  generation++;
  changed();
 },
 async command(leadId:string,version:number,path:string,body:Record<string,unknown>,operationKey=crypto.randomUUID()){return northStart.request('/v1/pilot/leads/'+encodeURIComponent(leadId)+path,{method:'POST',body:JSON.stringify({...body,expectedVersion:version,idempotencyKey:operationKey})});},
};
const SessionContext=createContext({session:current,generation:0,refresh:northStart.refresh,logout:northStart.logout});
export function SessionProvider({children}:{children:ReactNode}){const [state,setState]=useState({session:current,generation});const [loading,setLoading]=useState(true);const [error,setError]=useState('');useEffect(()=>{const update=()=>setState({session:current,generation});const refresh=()=>{void northStart.refresh().catch(e=>setError(e.message)).finally(()=>setLoading(false));};window.addEventListener('north-start-session',update);window.addEventListener('focus',refresh);refresh();return()=>{window.removeEventListener('north-start-session',update);window.removeEventListener('focus',refresh);};},[]);if(loading)return <div className="grid min-h-screen place-items-center">Đang kiểm tra phiên North Start…</div>;return <SessionContext.Provider value={{...state,refresh:northStart.refresh,logout:northStart.logout}}>{error&&<p role="alert" className="bg-amber-50 p-2 text-center text-sm">{error}</p>}{children}</SessionContext.Provider>;}
export const useSession=()=>useContext(SessionContext);
export const isProductionMode = (session: Session): boolean =>
  session.runtime?.deploymentMode === 'production';

export const workspaceClassification = (session: Session): 'synthetic' | 'real' => {
  if (session.runtime?.deploymentMode === 'production') return 'real';
  if (session.syntheticOnly) return 'synthetic';
  if (session.runtime?.dataClassification === 'synthetic') return 'synthetic';
  if (session.runtime?.dataClassification === 'real') return 'real';
  if (session.runtime?.providerExecutionMode === 'synthetic') return 'synthetic';
  if (session.runtime?.providerExecutionMode === 'live') return 'real';
  return session.sourceIntegration ? 'synthetic' : 'real';
};
export const roleLabel=(role?:string)=>formatRoleLabel(role);
export const subjectLabel=(s:Session)=>{
  const name=s.context?.displayName?.trim();
  if(name&&!isRawUuid(name))return name;
  return formatRoleLabel(s.context?.role);
};
export const workspaceDisplayLabel=(s:Session)=>{
  const name=s.context?.workspaceName?.trim();
  if(name&&!isRawUuid(name))return name;
  const id=s.context?.workspaceId?.trim();
  if(id&&!isRawUuid(id))return id;
  return 'Không gian làm việc North Start';
};
export const NorthStartPermissionProvider={canManage:(s:Session)=>['admin','manager'].includes(s.context?.role??''),canWrite:(s:Session)=>s.context?.role==='sales',canIntake:(s:Session)=>['admin','manager','sales'].includes(s.context?.role??''),canAdmin:(s:Session)=>s.context?.role==='admin'};
export const NorthStartResourceMapper={lead:(value:any):LeadRecord=>({...value,id:value.leadId??value.id}),detail:(value:LeadDetail)=>({...value.lead,id:value.lead.id,detail:value})};
export function buildLoginHref(hash = typeof window !== 'undefined' ? window.location.hash : ''): string {
  const safeHash = (() => {
    if (!hash || !hash.startsWith('#/') || hash.length > 512 || hash === '#/access-denied') return '';
    if (/[\u0000- \u007f\\]/.test(hash) || hash.includes('//') || hash.indexOf('#', 1) !== -1) return '';
    const body = hash.slice(1);
    const qIdx = body.indexOf('?');
    if (qIdx !== body.lastIndexOf('?')) return '';
    const hashPath = qIdx === -1 ? body : body.slice(0, qIdx);
    const hashQuery = qIdx === -1 ? undefined : body.slice(qIdx + 1);
    if (
      !/^\/[A-Za-z0-9/_.%:-]{0,256}$/.test(hashPath)
      || hashPath.includes('..')
      || /%2e/i.test(hashPath)
      || /%2f/i.test(hashPath)
      || hashPath === '/access-denied'
    ) {
      return '';
    }
    if (
      hashQuery !== undefined
      && (!/^[A-Za-z0-9_=&.%+-]{0,256}$/.test(hashQuery) || hashQuery.includes('..') || /%2e/i.test(hashQuery) || /%2f/i.test(hashQuery))
    ) {
      return '';
    }
    return hash;
  })();
  return `/v1/auth/login?returnTo=${encodeURIComponent('/v1/app/' + safeHash)}`;
}
export const NorthStartAuthProvider:AuthProvider={login:async()=>{const ws=current.context?.workspaceId;window.location.assign(buildLoginHref()+(ws?`&workspace=${encodeURIComponent(ws)}`:''));},logout:northStart.logout,checkAuth:async()=>{if(!current.authenticated)throw new Error('Đăng nhập lại.');},checkError:async error=>{if(error.status===401)throw error;},getIdentity:async()=>({id:current.context?.userId??'unknown',fullName:subjectLabel(current)}),getPermissions:async()=>current.context?.role,canAccess:async({action})=>action==='list'||action==='show'||(action==='create'?NorthStartPermissionProvider.canIntake(current):NorthStartPermissionProvider.canWrite(current))};
const cursors=new Map<string,string>();
export const NorthStartDataProvider:DataProvider={
 getList:async(resource,params)=>{if(resource!=='leads')throw new HttpError('Unsupported resource',404);const page=params.pagination?.page??1;const limit=params.pagination?.perPage??25;const search=typeof params.filter?.q==='string'?params.filter.q.trim():'';const classification=workspaceClassification(current);const key=identity(current)+':'+classification+':'+limit+':'+search+':';const after=page===1?undefined:cursors.get(key+page);if(page>1&&!after)throw new HttpError('Cursor required',400);const result=await northStart.request<{items:LeadRecord[];nextCursor?:string}>('/v1/pilot/leads?classification='+classification+'&limit='+limit+(search.length>=2?'&search='+encodeURIComponent(search):'')+(after?'&after='+encodeURIComponent(after):''));if(result.nextCursor)cursors.set(key+(page+1),result.nextCursor);return {data:result.items.map(NorthStartResourceMapper.lead) as any,pageInfo:{hasNextPage:!!result.nextCursor,hasPreviousPage:page>1}};},
 getOne:async(_resource,params)=>({data:NorthStartResourceMapper.detail(await northStart.request<LeadDetail>('/v1/pilot/leads/'+encodeURIComponent(params.id))) as any}),
 getMany:async(_resource,params)=>({data:await Promise.all(params.ids.map(async id=>NorthStartResourceMapper.detail(await northStart.request<LeadDetail>('/v1/pilot/leads/'+encodeURIComponent(id))))) as any}),
 getManyReference:async()=>({data:[],total:0}),
 create:async(_resource,params)=>{const result=await northStart.request<{leadId:string}>('/v1/pilot/scenarios',{method:'POST',body:JSON.stringify(params.data)});return {data:{...params.data,id:result.leadId} as any};},
 update:async()=>{throw new HttpError('Dùng hành động có phiên bản và kiểm toán.',405);},updateMany:async()=>{throw new HttpError('Không cho phép sửa hàng loạt.',405);},delete:async()=>{throw new HttpError('Không cho phép xóa Lead.',405);},deleteMany:async()=>{throw new HttpError('Không cho phép xóa Lead.',405);},
};
