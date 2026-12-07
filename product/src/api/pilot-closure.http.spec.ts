import { beforeAll, afterAll, describe, it, expect, vi } from 'vitest';
import { Test } from '@nestjs/testing';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { randomUUID } from 'node:crypto';
import { PilotClosureController } from './pilot-closure.controller';
import { PilotLoopController } from './pilot-loop.controller';
import { PilotLoopService } from '../application/pilot/pilot-loop.service';
import { PilotClosureService } from '../application/pilot/pilot-closure.service';
import { InMemoryPilotStore } from '../infra/pilot/in-memory-pilot.store';
import { AuditStore } from '../infra/audit/audit-store';
import { ManualAdapter } from '../adapters/manual/manual-adapter';
import { RbacService } from '../infra/rbac/rbac.service';
import { AUTH_CONTEXT_RESOLVER } from '../ports/auth';
import { LEAD_ACCESS_POLICY } from '../ports/rbac';
import { configuredContentDigester } from '../infra/crypto/configured-content-digester';
describe('R4 closure real HTTP boundary',()=>{
 let app:NestFastifyApplication;const store=new InMemoryPilotStore(new AuditStore());const policy=new RbacService();
 const loop=new PilotLoopService(store,new ManualAdapter());const closure=new PilotClosureService(store,policy,configuredContentDigester({DEPLOYMENT_MODE:'test'}),{list:async()=>[{userId:'sales',role:'sales'},{userId:'recipient',role:'sales'}]});
 beforeAll(async()=>{const m=await Test.createTestingModule({controllers:[PilotLoopController,PilotClosureController],providers:[{provide:PilotLoopService,useValue:loop},{provide:PilotClosureService,useValue:closure},{provide:LEAD_ACCESS_POLICY,useValue:policy},{provide:AUTH_CONTEXT_RESOLVER,useValue:{resolve:({headers}:{headers:Record<string,string>})=>headers.authorization?{workspaceId:headers.authorization==='foreign'?'other':'ws-http',userId:headers.authorization==='recipient'?'recipient':'sales',role:headers.authorization==='viewer'?'viewer':'sales',isDemo:false}:null}}]}).compile();app=m.createNestApplication<NestFastifyApplication>(new FastifyAdapter(),{logger:false});app.setGlobalPrefix('v1');await app.init();await app.getHttpAdapter().getInstance().ready();});
 afterAll(async()=>{await app?.close();});
 const call=async(method:'GET'|'POST',path:string,payload?:object,authorization='sales')=>{const response=await app.inject({method,url:`/v1/pilot/${path}`,headers:{authorization},...(payload?{payload}: {})});return {status:response.statusCode,body:response.json()};};
 const intake=async(isSynthetic=false)=>{const r=await call('POST','scenarios',{displayName:'HTTP case',utterance:'original body',speaker:'customer',connection:'manual',externalRecordId:randomUUID(),isSynthetic});expect(r.status).toBe(201);return r.body.leadId as string;};
 it('requires authentication before UUID/body validation',async()=>{const response=await app.inject({method:'POST',url:'/v1/pilot/leads/bad/context',payload:{}});expect(response.statusCode).toBe(401);});
 it('discovers zero-work leads and returns version/provenance in detail',async()=>{const lead=await intake();expect((await call('GET','leads')).body.items.some((x:{leadId:string})=>x.leadId===lead)).toBe(true);expect((await call('GET',`leads/${lead}`)).body).toMatchObject({version:1,isSynthetic:false,currentContext:null});});
 it('refuses malformed CAS, unknown body fields, forged workspace and readonly writes',async()=>{const lead=await intake();for(const b of [{expectedVersion:0,idempotencyKey:'x',text:'x',reason:'x'},{expectedVersion:1,idempotencyKey:'x',text:'x',reason:'x',workspaceId:'other'}])expect((await call('POST',`leads/${lead}/context`,b)).status).toBe(400);expect((await call('POST',`leads/${lead}/context`,{expectedVersion:1,idempotencyKey:'x',text:'x',reason:'x'},'viewer')).status).toBe(403);expect((await call('GET',`leads/${lead}/evidence`,undefined,'foreign')).status).toBe(404);});
 it('creates context/action, completes/reopens and surfaces immutable audit',async()=>{const lead=await intake();const context={expectedVersion:1,idempotencyKey:'context',text:'revised',reason:'correct'};const c=await call('POST',`leads/${lead}/context`,context);expect(c.body.version).toBe(2);expect((await call('POST',`leads/${lead}/context`,context)).body).toEqual(c.body);expect((await call('POST',`leads/${lead}/context`,{...context,idempotencyKey:'stale'})).status).toBe(409);const a=await call('POST',`leads/${lead}/next-actions`,{expectedVersion:2,idempotencyKey:'action',action:'Call',reason:'follow-up'});const work=a.body.workItemId;expect((await call('POST',`leads/${lead}/next-actions/${work}/complete`,{expectedVersion:3,idempotencyKey:'done',evidence:'declared',declaration:'Call happened',confirmed:true,reason:'completed'})).status).toBe(201);expect((await call('POST',`leads/${lead}/next-actions/${work}/reopen`,{expectedVersion:4,idempotencyKey:'again',reason:'retry'})).body).toMatchObject({version:5,supersedesWorkId:work});const timeline=(await call('GET',`leads/${lead}/timeline`)).body;expect(timeline.contextRevisions).toHaveLength(1);expect(timeline.workItems).toHaveLength(2);expect((await call('GET',`leads/${lead}/evidence`)).body.items[0].rawPayload).toEqual({utterance:'original body',speaker:'customer'});});
 it('handoff/accept commands preserve recipient scope and block nonexistent assignee',async()=>{const lead=await intake();const b={expectedVersion:1,idempotencyKey:'handoff',context:'context',proposedAction:'Call',responsibleParty:'internal',origin:'explicit-request',recipientUserId:'missing',reason:'handoff'};expect((await call('POST',`leads/${lead}/commands/handoff`,b)).status).toBe(400);const h=await call('POST',`leads/${lead}/commands/handoff`,{...b,recipientUserId:'recipient'});expect(h.body.version).toBe(2);const accept={expectedVersion:2,idempotencyKey:'accept',workId:h.body.workItemId,reason:'take ownership'};expect((await call('POST',`leads/${lead}/commands/accept`,accept,'recipient')).body).toMatchObject({version:3,owner:'recipient'});expect((await call('POST',`leads/${lead}/commands/accept`,accept,'recipient')).body.version).toBe(3);});
 it('reports invalid query bounds/filter/UUID as 400',async()=>{for(const path of ['leads?limit=101','leads?classification=pretend','leads?after=bad','leads/bad/evidence'])expect((await call('GET',path)).status).toBe(400);});
 it('records and corrects outcomes through existing CE-1 policy with immutable supersedes',async()=>{const lead=await intake();const unknown=await call('POST',`leads/${lead}/commands/outcome`,{expectedVersion:1,idempotencyKey:'unknown',value:'Unknown',reason:'not established'});expect(unknown.body).toMatchObject({version:2,leadStatus:'Unknown',assertionStatus:'claimed'});const correction={expectedVersion:2,idempotencyKey:'correction',value:'Won',reason:'customer confirmed purchase'};const corrected=await call('POST',`leads/${lead}/outcomes/${unknown.body.outcomeId}/correct`,correction);expect(corrected.body).toMatchObject({version:3,supersedesOutcomeId:unknown.body.outcomeId});expect((await call('POST',`leads/${lead}/outcomes/${unknown.body.outcomeId}/correct`,correction)).body).toEqual(corrected.body);const detail=(await call('GET',`leads/${lead}`)).body;expect(detail.outcomes).toHaveLength(2);expect(detail.outcomes[1]).toMatchObject({value:'Won',assertionStatus:'claimed',isSynthetic:false,supersedesOutcomeId:unknown.body.outcomeId});});

 it('opens a workflow wait only for the authorized owner and replays the transition without a second audit',async()=>{
   vi.stubEnv('DEPLOYMENT_MODE','test');
   vi.stubEnv('EXTERNAL_WORKFLOW_FIXTURE_ENABLED','true');
   try {
     const lead=await intake(true);
     const adapter=new ManualAdapter();
     const proof=await new PilotLoopService(store,{ingest:input=>adapter.ingest({
       ...input,acquisitionMode:'automatic_observation',acquisitionSource:'system',
     })}).ingestScenario({workspaceId:'ws-http',ownerUserId:'recipient',displayName:'Proof fixture',
       utterance:'fixture system observation',speaker:'staff',connection:'manual',externalRecordId:randomUUID(),isSynthetic:true});
     const h=await call('POST',`leads/${lead}/commands/handoff`,{
       expectedVersion:1,idempotencyKey:'external-handoff',context:'await fixture confirmation',
       proposedAction:'receive confirmation',responsibleParty:'external',origin:'explicit-request',
       recipientUserId:'recipient',reason:'fixture',dueAt:'2026-01-01T00:00:00Z',evidenceRef:proof.sourceEnvelopeId,
     });
     expect(h.body).toMatchObject({version:2});
     const workId=h.body.workItemId;
     await call('POST',`leads/${lead}/commands/accept`,{expectedVersion:2,idempotencyKey:'accept',workId,reason:'take ownership'},'recipient');
     const path=`leads/${lead}/next-actions/${workId}/external-workflow`;
     const tick={expectedVersion:3,idempotencyKey:'tick'};
     expect((await call('POST',path+'/tick',tick)).status).toBe(403);
     const waited=await call('POST',path+'/tick',tick,'recipient');
     expect(waited).toEqual({status:200,body:{workItemId:workId,version:4,workflowState:'WAITING_FOR_EVIDENCE'}});
     expect(await call('POST',path+'/tick',tick,'recipient')).toEqual(waited);
     const resume={expectedVersion:4,idempotencyKey:'resume',evidenceRef:randomUUID()};
     expect((await call('POST',path+'/resume',resume,'recipient')).body.code).toBe('EVIDENCE_NOT_FOUND');
     expect((await store.load(lead))?.workItems[0]).toMatchObject({status:'awaiting-external',completionEvidence:'absent'});
     const observed={...resume,evidenceRef:proof.sourceEnvelopeId};
     const complete=await call('POST',path+'/resume',observed,'recipient');
     expect(complete).toEqual({status:200,body:{workItemId:workId,version:5,workflowState:'RESUMED_WITH_OBSERVED_EVIDENCE'}});
     expect(await call('POST',path+'/resume',observed,'recipient')).toEqual(complete);
     expect((await store.load(lead))?.workItems[0]).toMatchObject({status:'completed',completionEvidence:'observed'});
     expect((await store.history(lead)).filter(x=>['external_no_observation','work_completed'].includes(x.eventType))).toHaveLength(2);
   } finally {
     vi.unstubAllEnvs();
   }
 });
});
