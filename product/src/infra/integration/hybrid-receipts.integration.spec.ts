import {beforeAll,afterAll,describe,it,expect,vi} from 'vitest';
import {randomUUID,randomBytes} from 'node:crypto';
import {createServer} from 'node:http';
import type {AddressInfo} from 'node:net';
import {FastifyAdapter, type NestFastifyApplication} from '@nestjs/platform-fastify';
import {Test} from '@nestjs/testing';
import {AppModule} from '../../app.module';
import {PostgresService} from '../postgres/postgres.service';
import {Migrator,loadMigrations} from '../postgres/migrator';
import {PgMembershipStore} from '../membership/pg-membership.store';
import {PgIntegrationStore} from './pg-integration.store';
import {IntegrationIntake} from '../../application/integration/intake';
const suite=process.env.TEST_DATABASE_URL?describe:describe.skip;
suite('hybrid receipts reuse existing PostgreSQL checkpoint transaction',()=>{
 let db:PostgresService,members:PgMembershipStore,service:IntegrationIntake,actor:string;
 const workspace='hybrid-'+randomUUID(),issuer='https://fixture.invalid',subject='fixture-admin';
 const scopes=['pancake-conversations','meta-ads','hubspot-crm'].map((surface,i)=>({workspaceId:workspace,connectionId:'fixture-connection-'+i,accountId:'fixture-account-'+i,providerSurface:surface,pageId:'fixture-page-'+i,target:surface==='pancake-conversations'?{pageId:'fixture-page-'+i,conversationId:'fixture-object-'+i}:surface==='meta-ads'?{campaignId:'fixture-object-'+i}:{contactId:'fixture-object-'+i}}));
 const env={AIL_RESEARCH_ENABLED:'true',HYBRID_FIXTURE_ENABLED:'true',DEPLOYMENT_MODE:'test',NODE_ENV:'test',AIL_SIGNING_SECRET:randomBytes(32).toString('hex'),AIL_SCOPE_ALLOWLIST:JSON.stringify(scopes)};
 const ctx=()=>({workspaceId:workspace,userId:actor,role:'admin' as const,isDemo:false});
 function observation(grant:Awaited<ReturnType<IntegrationIntake['enrollAsPrincipal']>>,index:number,sequence=1){const s=scopes[index];return {enrollmentId:grant.enrollmentId,captureId:'fixture-'+index+'-'+sequence,sequence,observation:{schemaVersion:1,captureId:'fixture-'+index+'-'+sequence,provider:['pancake','meta-ads','hubspot'][index],providerSurface:s.providerSurface,scope:{workspaceId:workspace,connectionId:s.connectionId,accountId:s.accountId},native:{accountId:s.accountId,...s.target},method:'browser-dom',authenticity:'CLIENT_OBSERVED',completeness:'UNKNOWN',observedAt:'2026-11-21T00:00:00Z',sourceRevision:'fixture-v1'}};}
 beforeAll(async()=>{db=new PostgresService({connectionString:process.env.TEST_DATABASE_URL});await new Migrator(db,loadMigrations()).up();await db.query('INSERT INTO workspace(id,name)VALUES($1,$1)',[workspace]);members=new PgMembershipStore(db);actor=(await members.grant({workspaceId:workspace,issuer,subject,baseRole:'admin'})).userId;service=new IntegrationIntake(new PgIntegrationStore(db),env);});
 afterAll(async()=>{await db?.onModuleDestroy();});
 it.each([0,1,2])('persists provider %i with lost ACK replay and no domain seed',async index=>{const grant=await service.enrollAsPrincipal(ctx(),{connectionId:scopes[index].connectionId});const body=observation(grant,index);const results=await Promise.all([service.appendHybrid('Bearer '+grant.token,body),service.appendHybrid('Bearer '+grant.token,body)]);expect(results.map(r=>r.disposition).sort()).toEqual(['duplicate','stored']);expect(results[0].receiptId).toBe(results[1].receiptId);expect((await service.appendHybrid('Bearer '+grant.token,body)).disposition).toBe('duplicate');expect((await db.query('SELECT count(*)::int n FROM lead WHERE workspace_id=$1',[workspace])).rows[0].n).toBe(0);});
 it.each([0,1,2])('correlates provider %i across independently enrolled paths and retains late conflicting facts',async index=>{
  const browser=await service.enrollAsPrincipal(ctx(),{connectionId:scopes[index].connectionId});
  const api=await service.enrollAsPrincipal(ctx(),{connectionId:scopes[index].connectionId});
  let calls=0;
  const reader={read:async()=>{calls++;return {native:Object.fromEntries(Object.entries({accountId:scopes[index].accountId,...scopes[index].target}).filter(([,v])=>typeof v==='string')),facts:{label:'fixture-label-v1',lifecycle:'present'}};}};
  const request={enrollmentId:api.enrollmentId,captureId:'fixture-api-pair-'+index,sequence:1};
  await expect(service.appendHybridProvider('Bearer '+api.token,{...request,authority:'official_api'},reader)).rejects.toMatchObject({code:'INPUT_INVALID'});
  await service.appendHybridProvider('Bearer '+api.token,request,reader);
  expect((await service.appendHybridProvider('Bearer '+api.token,request,reader)).disposition).toBe('duplicate');expect(calls).toBe(1);
  const first=observation(browser,index);await service.appendHybrid('Bearer '+browser.token,{...first,observation:{...first.observation,facts:{label:'fixture-label-v1',lifecycle:'present'}}});
  let view=await service.reconcileHybrid('Bearer '+browser.token);expect(view.identityStatus).toBe('VERIFIED');
  const second=observation(browser,index,2);await service.appendHybrid('Bearer '+browser.token,{...second,observation:{...second.observation,observedAt:'2020-01-01T00:00:00Z',facts:{label:'fixture-label-v2',lifecycle:'deleted'}}});
  view=await service.reconcileHybrid('Bearer '+browser.token);expect(view.conflict).toBe(true);expect(view.completeness).toBe('UNKNOWN');
  expect(view.observations.filter(o=>o.payload.facts)).toEqual(expect.arrayContaining([expect.objectContaining({authority:'official_api',payload:expect.objectContaining({facts:{label:'fixture-label-v1',lifecycle:'present'}})}),expect.objectContaining({authority:'browser_dom',payload:expect.objectContaining({facts:{label:'fixture-label-v2',lifecycle:'deleted'}})})]));
  expect(view.observations.every(o=>o.connectionId===scopes[index].connectionId)).toBe(true);
 });
 it('refuses forged workspace, changed payload, out of order and old-route bypass',async()=>{const grant=await service.enrollAsPrincipal(ctx(),{connectionId:scopes[0].connectionId}),body=observation(grant,0);const forged=structuredClone(body);forged.observation.scope.workspaceId='foreign';await expect(service.appendHybrid('Bearer '+grant.token,forged)).rejects.toMatchObject({code:'SCOPE_MISMATCH'});await expect(service.appendHybrid('Bearer '+grant.token,{...body,sequence:2})).rejects.toMatchObject({code:'SEQUENCE_GAP'});await service.appendHybrid('Bearer '+grant.token,body);await expect(service.appendHybrid('Bearer '+grant.token,{...body,observation:{...body.observation,observedAt:'2026-11-22T00:00:00Z'}})).rejects.toMatchObject({code:'RECEIPT_CONFLICT'});await expect(service.append('Bearer '+grant.token,{})).rejects.toMatchObject({code:'HYBRID_ROUTE_REQUIRED'});});
 it('denies durable persistence when membership is revoked during API read',async()=>{const grant=await service.enrollAsPrincipal(ctx(),{connectionId:scopes[0].connectionId});const before=await db.query('SELECT count(*)::int n FROM integration_receipt WHERE enrollment_id=$1',[grant.enrollmentId]);const reader={read:async()=>{await members.revoke({workspaceId:workspace,issuer,subject});return {native:Object.fromEntries(Object.entries({accountId:scopes[0].accountId,...scopes[0].target}).filter(([,v])=>typeof v==='string'))};}};await expect(service.appendHybridProvider('Bearer '+grant.token,{enrollmentId:grant.enrollmentId,captureId:'fixture-api-revocation',sequence:1},reader)).rejects.toMatchObject({code:'ENROLLMENT_PRINCIPAL_INACTIVE'});expect((await db.query('SELECT count(*)::int n FROM integration_receipt WHERE enrollment_id=$1',[grant.enrollmentId])).rows[0].n).toBe(before.rows[0].n);await members.grant({workspaceId:workspace,issuer,subject,baseRole:'admin'});});
 it('writes and replays scoped Meta reporting facts through the application HTTP route and PostgreSQL', async () => {
  const scope = { ...scopes[1], connectionId: 'fixture-meta-report-http', accountId: 'act_12345' };
  let apiRequests = 0;
  const emulator = createServer((_request, response) => {
   apiRequests++;
   response.writeHead(200, { 'content-type': 'application/json' });
   response.end(JSON.stringify({ data: [{
    account_id: '12345', account_currency: 'USD', campaign_id: scope.target!.campaignId,
    date_start: '2026-11-01', date_stop: '2026-11-20', impressions: '42', spend: '1234567890123456.123456',
   }] }));
  });
  await new Promise<void>(resolve => emulator.listen(0, '127.0.0.1', resolve));
  const config = {
   ...env, AIL_SCOPE_ALLOWLIST: JSON.stringify([scope]), PILOT_STORE_MODE: 'memory',
   HYBRID_API_FIXTURES_JSON: JSON.stringify([{
    ...scope, baseUrl: 'http://127.0.0.1:' + (emulator.address() as AddressInfo).port,
    accessToken: 'meta-fixture-http', expiresAt: '2099-01-01T00:00:00Z',
    currency: 'USD', timezone: 'Asia/Ho_Chi_Minh',
   }]),
  };
  for (const [name, value] of Object.entries(config)) vi.stubEnv(name, value);
  let app: NestFastifyApplication | undefined;
  try {
   const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(PostgresService)
    .useValue(new PostgresService({ connectionString: process.env.TEST_DATABASE_URL }))
    .compile();
   app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter(), { logger: false });
   app.setGlobalPrefix('v1');
   await app.init();
   const grant = await app.get(IntegrationIntake).enrollAsPrincipal(ctx(), { connectionId: scope.connectionId });
   const headers = { authorization: 'Bearer ' + grant.token };
   const payload = { enrollmentId: grant.enrollmentId, captureId: 'fixture-http-meta', sequence: 1 };
   const http = app.getHttpAdapter().getInstance();
   const read = () => http.inject({ method: 'POST', url: '/v1/hybrid/provider-read', headers, payload });
   const first = await read();
   expect(first.statusCode, first.body).toBe(201);
   const receipt = first.json();
   expect(receipt).toMatchObject({ disposition: 'stored', checkpoint: 1, completeness: 'UNKNOWN' });
   const replay = await read();
   expect(replay.statusCode, replay.body).toBe(201);
   expect(replay.json()).toMatchObject({ receiptId: receipt.receiptId, disposition: 'duplicate', checkpoint: 1 });
   expect(apiRequests).toBe(1);

   const view = await http.inject({ method: 'GET', url: '/v1/hybrid/reconciliation', headers });
   expect(view.statusCode, view.body).toBe(200);
   expect(view.json()).toMatchObject({
    completeness: 'UNKNOWN',
    observations: [{
     fixture: true, authority: 'official_api',
     payload: { facts: { impressions: 42, spend: '1234567890123456.123456', currency: 'USD', reportingFacts: {
      timezone: { value: 'Asia/Ho_Chi_Minh', source: 'caller-supplied' },
      reportingWindow: { since: '2026-11-01', until: '2026-11-20' },
     } } },
    }],
   });
   const row = await db.query('SELECT metadata FROM integration_receipt WHERE id=$1', [receipt.receiptId]);
   expect(row.rows[0].metadata.observation).toMatchObject({
    sourceAuthority: 'synthetic_fixture', facts: { impressions: 42, spend: '1234567890123456.123456' },
   });
   expect(row.rows[0].metadata.observation.facts).not.toHaveProperty('label');
  } finally {
   await app?.close();
   emulator.closeAllConnections();
   await new Promise<void>(resolve => emulator.close(() => resolve()));
   vi.unstubAllEnvs();
  }
 });
 it('applies enrollment and issuing-membership revocation to the next receipt',async()=>{const grant=await service.enrollAsPrincipal(ctx(),{connectionId:scopes[1].connectionId});await service.revokeAsPrincipal(ctx(),{enrollmentId:grant.enrollmentId});await expect(service.appendHybrid('Bearer '+grant.token,observation(grant,1))).rejects.toMatchObject({code:'ENROLLMENT_INACTIVE'});const next=await service.enrollAsPrincipal(ctx(),{connectionId:scopes[2].connectionId});await members.revoke({workspaceId:workspace,issuer,subject});await expect(service.appendHybrid('Bearer '+next.token,observation(next,2))).rejects.toMatchObject({code:'ENROLLMENT_PRINCIPAL_INACTIVE'});});
});
