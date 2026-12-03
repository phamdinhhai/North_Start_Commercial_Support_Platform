import { randomBytes } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { GovernedActionService } from '../../application/governed-action/governed-action.service';
import type { ActionActor } from '../../domain/governed-action/governed-action.types';
import { createCapabilityCatalog } from '../../domain/governed-action/capability-catalog';
import { createSyntheticActionPorts } from '../../infra/governed-action/synthetic-runtime';
import { bindZaloOaReplyDraft, createZaloOaReplyPorts, ZALO_OA_REPLY_FIXTURE, type ZaloOaReplyDraft } from './zalo-oa-governed-reply';

const env={DEPLOYMENT_MODE:'test',NODE_ENV:'test',ZALO_OA_REPLY_FIXTURE_ENABLED:'true'};
const draft: ZaloOaReplyDraft={workspaceId:'fixture-workspace',oaId:'789',userId:'9007199254740994',
  conversationRevision:'fixture-revision',inboundMessageRef:'fixture-inbound',grantVersion:4,text:'fixture-follow up'};

describe('Zalo OA governed reply simulation',()=>{
  it('binds the approved recipient and draft, then resolves a timeout only through exact simulated readback',async()=>{
    const key=randomBytes(32),approvedDraftRef=bindZaloOaReplyDraft(draft,key,env);
    const authority={key,approvedDraftRef};
    const {text,...binding}=draft;
    const current=vi.fn(async()=>binding);
    let effect:null|{attemptKey:string;oaId:string;userId:string;approvedDraftRef:string;messageRef:string}=null;
    const observe=vi.fn(async()=>effect);
    const dispatch=vi.fn(async(request:object,attemptKey:string,signal:AbortSignal)=>{
      expect(request).toEqual({method:'POST',path:'/v3.0/oa/message/cs',body:{recipient:{user_id:draft.userId},message:{text}}});
      effect={attemptKey,oaId:draft.oaId,userId:draft.userId,approvedDraftRef,messageRef:'fixture-sent'};
      if(!signal.aborted)await new Promise<void>(done=>signal.addEventListener('abort',()=>done(),{once:true}));
    });
    expect(()=>createZaloOaReplyPorts({...draft,text:'fixture-changed'},{current,observe,dispatch},env,authority))
      .toThrow('ZALO_OA_REPLY_BINDING_INVALID');
    const ports=createZaloOaReplyPorts(draft,{current,observe,dispatch},env,authority);
    const capabilityId='zalo.oa.message.reply';
    const proposer:ActionActor={kind:'human',id:'fixture-proposer',workspaceId:draft.workspaceId};
    const approver:ActionActor={kind:'human',id:'fixture-approver',workspaceId:draft.workspaceId};
    const runtime=createSyntheticActionPorts({enabled:[{capabilityId,workspaceId:draft.workspaceId}],catalog:createCapabilityCatalog([ZALO_OA_REPLY_FIXTURE]),
      actors:[proposer,approver],clock:()=>new Date(),policy:{
        constraints:{maxBudgetDeltaPercent:0,protectedAccountIds:[],approvalTtlMs:120000},
        proposers:[proposer.id],approvers:[approver.id],executors:[proposer.id],readers:'*',
      }});
    const deps={...runtime,...ports,executionTimeoutMs:50,outcomeAssertionsEnabled:false};
    const service=new GovernedActionService(deps);
    const intent={capabilityId,target:ports.target,arguments:{draftRef:approvedDraftRef},requestKey:'fixture-oa-reply',rationale:'Fabricated reply'};
    const proposal=await service.propose(proposer,intent);
    const preview=await service.preview(proposer,proposal.id);
    await service.authorize(approver,proposal.id,{reviewedArgumentDigest:preview.argumentDigest,
      reviewedPreviewDigest:preview.preview!.previewDigest,reason:'Approved fixture reply'});
    expect((await service.execute(proposer,proposal.id)).state).toBe('UNKNOWN');
    await expect(service.execute(proposer,proposal.id)).rejects.toMatchObject({code:'OUTCOME_UNKNOWN_RETRY_REFUSED'});
    expect(dispatch).toHaveBeenCalledTimes(1);
    const restarted=new GovernedActionService({...deps,...createZaloOaReplyPorts(draft,{current,dispatch,observe:async()=>null},env,authority)});
    expect((await restarted.verify(proposer,proposal.id)).state).toBe('UNKNOWN');
    current.mockResolvedValueOnce({...binding,grantVersion:5});
    expect((await service.verify(proposer,proposal.id)).state).toBe('UNKNOWN');
    expect((await service.verify(proposer,proposal.id)).state).toBe('SUCCEEDED_VERIFIED');
    expect(dispatch).toHaveBeenCalledTimes(1);
  });
});
