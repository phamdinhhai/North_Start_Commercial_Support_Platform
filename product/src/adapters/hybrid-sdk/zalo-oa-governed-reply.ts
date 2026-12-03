import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Verification } from '../../domain/governed-action/governed-action.types';
import type { CapabilityDefinition } from '../../domain/governed-action/capability-catalog';
import type { ActionExecutor, ActionRequest, ActionVerifier } from '../../ports/governed-action';
import { zaloOaSyntheticReplyRequest } from './zalo-oa-reader';

export interface ZaloOaReplyDraft {
  readonly workspaceId: string;
  readonly oaId: string;
  readonly userId: string;
  readonly conversationRevision: string;
  readonly inboundMessageRef: string;
  readonly grantVersion: number;
  readonly text: string;
}
type WireReply = ReturnType<typeof zaloOaSyntheticReplyRequest>;
interface ZaloOaReplySimulator {
  current(signal: AbortSignal): Promise<Omit<ZaloOaReplyDraft, 'text'> | null>;
  dispatch(request: WireReply, attemptKey: string, signal: AbortSignal): Promise<void>;
  observe(attemptKey: string, signal: AbortSignal): Promise<{
    readonly attemptKey: string; readonly oaId: string; readonly userId: string;
    readonly approvedDraftRef: string; readonly messageRef: string;
  } | null>;
}
const fixtureRef = /^fixture-[A-Za-z0-9_-]{1,120}$/u;
export const ZALO_OA_REPLY_FIXTURE = Object.freeze({
  id:'zalo.oa.message.reply',family:'zalo-oa',riskClass:'HIGH',impact:['outbound_customer_message'],consequential:true,
  description:'Synthetic Zalo OA customer-service reply',reversibility:'NONE',constraintKind:'none',resourceType:'oa-recipient',
  arguments:{draftRef:{kind:'ref'}},enabledByDefault:false,
} satisfies CapabilityDefinition);

export function bindZaloOaReplyDraft(draft: ZaloOaReplyDraft, key: Uint8Array, env: NodeJS.ProcessEnv): string {
  const {workspaceId,oaId,userId,conversationRevision,inboundMessageRef,grantVersion,text}=draft;
  zaloOaSyntheticReplyRequest(userId,text,env);
  if(key.byteLength!==32 || ![workspaceId,conversationRevision,inboundMessageRef].every(value=>fixtureRef.test(value)) ||
     !/^[1-9]\d{0,31}$/u.test(oaId) || !Number.isSafeInteger(grantVersion) || grantVersion<1) {
    throw new Error('ZALO_OA_REPLY_BINDING_INVALID');
  }
  return 'fixture-zalo-reply-'+createHmac('sha256',key)
    .update(JSON.stringify(['zalo-oa-reply/v1',workspaceId,oaId,userId,conversationRevision,inboundMessageRef,grantVersion,text]))
    .digest('hex');
}

/** Provider-side ports for existing governed execution. The inbound ref is local
 * approval context, since the donor customer-service API addresses a recipient. */
export function createZaloOaReplyPorts(draft: ZaloOaReplyDraft, simulator: ZaloOaReplySimulator, env: NodeJS.ProcessEnv,
  authority: { readonly key:Uint8Array; readonly approvedDraftRef:string }) {
  const {text,...binding}=Object.freeze({...draft});
  const approved=bindZaloOaReplyDraft(draft,authority.key,env);
  if(!/^fixture-zalo-reply-[a-f0-9]{64}$/u.test(authority.approvedDraftRef) ||
     !timingSafeEqual(Buffer.from(approved),Buffer.from(authority.approvedDraftRef))) throw new Error('ZALO_OA_REPLY_BINDING_INVALID');
  const target=Object.freeze({provider:'zalo-oa',accountId:binding.oaId,resourceType:'oa-recipient',resourceId:binding.userId});
  const matches=(request:Omit<ActionRequest,'attempt'>)=>request.workspaceId===binding.workspaceId &&
    request.capabilityId===ZALO_OA_REPLY_FIXTURE.id && Object.entries(target).every(([field,value])=>request.target[field as keyof typeof target]===value) &&
    request.arguments!==null && typeof request.arguments==='object' && !Array.isArray(request.arguments) &&
    Object.keys(request.arguments).join()==='draftRef' && (request.arguments as {draftRef?:unknown}).draftRef===approved;
  const current=async (signal:AbortSignal)=>{
    if(signal.aborted)return false;
    const observed=await simulator.current(signal);
    return !!observed && Object.entries(binding).every(([field,value])=>observed[field as keyof typeof binding]===value) && !signal.aborted;
  };
  const executor:ActionExecutor={
    mode:'synthetic',
    async execute(request,signal){
      if(!matches(request)||!await current(signal))return {status:'NOT_APPLIED',reason:'OA_REPLY_CONTEXT_UNAVAILABLE'};
      await simulator.dispatch(zaloOaSyntheticReplyRequest(binding.userId,text,env),request.idempotencyKey,signal);
      return {status:'APPLIED',reason:'OA_SIMULATOR_ACKNOWLEDGED'};
    },
  };
  const verifier:ActionVerifier={
    async readCurrentState(request,signal){
      if(!matches(request)||!await current(signal))return {status:'UNKNOWN',reason:'OA_REPLY_CONTEXT_UNAVAILABLE'};
      return {status:'OBSERVED',synthetic:true,value:{conversationRevision:binding.conversationRevision,inboundMessageRef:binding.inboundMessageRef}};
    },
    async readback(request,signal):Promise<Verification>{
      const seen=matches(request)&&await current(signal)?await simulator.observe(request.idempotencyKey,signal):null;
      const observedAt=new Date().toISOString();
      if(!seen || signal.aborted || seen.attemptKey!==request.idempotencyKey || seen.oaId!==binding.oaId || seen.userId!==binding.userId ||
         seen.approvedDraftRef!==approved || !fixtureRef.test(seen.messageRef) || !await current(signal)) {
        return {observation:'UNKNOWN',observedAt,evidence:{synthetic:true},reason:'SEND_UNRESOLVED'};
      }
      return {observation:'EXECUTED',observedAt,reason:'OA_SIMULATED_REPLY_OBSERVED',evidence:{synthetic:true,messageRef:seen.messageRef}};
    },
  };
  return {target,executor,verifier};
}
