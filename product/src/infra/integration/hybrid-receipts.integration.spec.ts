import {beforeAll,afterAll,describe,it,expect,vi} from 'vitest';
import {createHmac,randomUUID,randomBytes} from 'node:crypto';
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
import {META_J02_FIXTURE_EMAIL} from '../../ports/meta-lead-ads-fixture';
import { AUTH_CONTEXT_RESOLVER } from '../../ports/auth';
import { PilotLoopService } from '../../application/pilot/pilot-loop.service';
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
   const oversized = await http.inject({
    method: 'POST', url: '/v1/hybrid/provider-read', payload: { extra: 'x'.repeat(4096) },
   });
   expect(oversized.statusCode).toBe(413);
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
   const concurrent = await app.get(IntegrationIntake).enrollAsPrincipal(ctx(), { connectionId: scope.connectionId });
   let arrivals = 0;
   let release = () => {};
   const barrier = new Promise<void>(resolve => { release = resolve; });
   const outcomes = await Promise.all([1, 2].map(impressions => app!.get(IntegrationIntake).appendHybridProvider(
    'Bearer ' + concurrent.token, { enrollmentId: concurrent.enrollmentId, captureId: 'fixture-meta-concurrent', sequence: 1 },
    { read: async () => {
     if (++arrivals === 2) release();
     await barrier;
     return { native: { accountId: scope.accountId, campaignId: scope.target!.campaignId! }, facts: { impressions } };
    } },
   )));
   expect(outcomes.map(item => item.disposition).sort()).toEqual(['duplicate', 'stored']);
   expect(new Set(outcomes.map(item => item.receiptId)).size).toBe(1);
  } finally {
   await app?.close();
   emulator.closeAllConnections();
   await new Promise<void>(resolve => emulator.close(() => resolve()));
   vi.unstubAllEnvs();
  }
 });
 it('executes the reviewed TikTok, Google Ads, Pancake POS and Zalo OA adapters through scoped HTTP receipts', async () => {
  const variationId = 'e190db2b-1163-4cc3-b956-7a9528fbf5ef';
  const productId = '3b98a639-9d40-4faa-a692-6662f20e128d';
  const connections = [
   { providerSurface: 'tiktok-marketing', accountId: '456', target: { campaignId: 'fixture-123' },
    accessToken: 'tiktok-fixture-http', reportDate: '2026-11-02', system: 'tiktok_marketing', facts: { impressions: '42', spend: '19.75' } },
   { providerSurface: 'google-ads', accountId: '9999999999', target: { campaignId: 'fixture-111' },
    accessToken: 'google-fixture-http', developerToken: 'google-dev-fixture-http', system: 'google_ads', facts: { clicks: '42', costMicros: '12345678901234567' } },
   { providerSurface: 'pancake-pos', accountId: '99', target: { orderId: 'fixture-42' },
    accessToken: 'pancake-pos-fixture-http', system: 'pancake_pos', facts: { providerResourceId: '42', status: 1 } },
   { providerSurface: 'pancake-pos-product-variations', accountId: '99', target: { shopId: 'fixture-99' },
    accessToken: 'pancake-pos-fixture-http', system: 'pancake_pos',
    facts: { pageNumber: 1, variationsObserved: 1, morePages: 'true',
     variations: { [variationId]: { productId, hidden: 'false', locked: 'true' } } } },
   { providerSurface: 'zalo-oa', accountId: '789', target: { oaId: 'fixture-789' },
    accessToken: 'zalo-fixture-http', system: 'zalo_oa', facts: { providerResourceId: '789', providerVerified: 'true' } },
   { providerSurface: 'zalo-oa', accountId: '789', target: { oaId: 'fixture-789', profileRef: 'fixture-9007199254740994' },
    accessToken: 'zalo-fixture-http', system: 'zalo_oa', facts: { operation: 'PROFILE_OBSERVED' }, suffix: '-profile' },
   { providerSurface: 'zalo-oa', accountId: '789', target: { oaId: 'fixture-789', followerPage: 'fixture-0-10' },
    accessToken: 'zalo-fixture-http', system: 'zalo_oa', facts: { operation: 'FOLLOWER_PAGE', offset: 0, requested: 10, observed: 1 }, suffix: '-followers' },
   { providerSurface: 'tiktok-ad-groups', accountId: '456', target: { campaignId: 'fixture-123', adGroupId: 'fixture-222' },
    accessToken: 'tiktok-fixture-http', system: 'tiktok_marketing', facts: { providerResourceId: '222', providerCampaignId: '123' },
    identity: { objectType: 'adGroup', objectId: 'fixture-222', parentId: 'fixture-123' } },
   { providerSurface: 'tiktok-ads', accountId: '456', target: { campaignId: 'fixture-123', adGroupId: 'fixture-222', adId: 'fixture-333' },
    accessToken: 'tiktok-fixture-http', system: 'tiktok_marketing', facts: { providerResourceId: '333', providerCampaignId: '123', providerAdGroupId: '222' },
    identity: { objectType: 'ad', objectId: 'fixture-333', parentId: 'fixture-222' } },
   { providerSurface: 'meta-lead-forms', accountId: '789', target: { formId: 'fixture-900' },
    accessToken: 'meta-fixture-forms', system: 'meta_lead_ads', facts: { providerResourceId: '900' },
    identity: { objectType: 'form', objectId: 'fixture-900', parentId: '789' } },
  ].map(item => ({ ...item, workspaceId: workspace, connectionId: 'fixture-http-' + item.providerSurface + (item.suffix ?? ''), pageId: item.accountId }));
  const forwarded: Array<{ path: string; method: string; page?: string }> = [];
  let limited = true;
  let wrongAdParent = true;
  let wrongFormPage = true;
  let wrongVariationShop = true;
  const emulator = createServer(async (request, response) => {
   const url = new URL(request.url ?? '/', 'http://localhost');
   const call = { path: url.pathname, method: request.method ?? '', page: undefined as string | undefined };
   forwarded.push(call);
   const send = (body: unknown, status = 200) => {
    response.writeHead(status, { 'content-type': 'application/json' });
    response.end(JSON.stringify(body));
   };
   if (url.pathname === '/v27.0/789/leadgen_forms') {
    call.page = url.searchParams.get('after') ?? undefined;
    if (url.searchParams.get('fields') !== 'id,page_id' || url.searchParams.get('access_token') !== 'meta-fixture-forms') {
     return send({}, 400);
    }
    if (!call.page) return send({ data: [{ id: '901', page_id: '789' }], paging: {
     next: 'https://example.invalid/provider-pagination', cursors: { after: 'fixture-form-next' },
    } });
    if (call.page !== 'fixture-form-next') return send({}, 400);
    const pageId = wrongFormPage ? '790' : '789';
    wrongFormPage = false;
    return send({ data: [{ id: '900', page_id: pageId, name: 'fixture-excluded-name', questions: ['fixture-excluded-question'] }],
     paging: { cursors: { after: 'fixture-terminal-cursor' } } });
   }
   if (url.pathname === '/open_api/v1.3/report/integrated/get/') {
    call.page = url.searchParams.get('page') ?? '1';
    if (limited) { limited = false; return send({ code: 40016 }, 429); }
    return send({ code: 0, data: { list: [{
     dimensions: { campaign_id: call.page === '1' ? '124' : '123', stat_time_day: '2026-11-02 00:00:00' },
     metrics: { impressions: '42', clicks: '4', spend: '19.75' },
    }], page_info: { page: Number(call.page), page_size: 100, total_page: 2 } } });
   }
   if (url.pathname === '/open_api/v1.3/adgroup/get/' || url.pathname === '/open_api/v1.3/ad/get/') {
    const isAd = url.pathname.endsWith('/ad/get/');
    call.page = url.searchParams.get('page') ?? undefined;
    const fields = JSON.parse(url.searchParams.get('fields') ?? '[]');
    const expectedFields = ['advertiser_id', 'campaign_id', 'adgroup_id', ...(isAd ? ['ad_id'] : [])];
    const filters = JSON.parse(url.searchParams.get('filtering') ?? '{}');
    if (request.headers['access-token'] !== 'tiktok-fixture-http' ||
        url.searchParams.get('advertiser_id') !== '456' ||
        JSON.stringify(fields) !== JSON.stringify(expectedFields) ||
        JSON.stringify(filters) !== JSON.stringify({ campaign_ids: ['123'], adgroup_ids: ['222'], ...(isAd ? { ad_ids: ['333'] } : {}) })) {
     return send({}, 403);
    }
    const mismatched = isAd && wrongAdParent;
    if (mismatched) wrongAdParent = false;
    const row = { advertiser_id: '456', campaign_id: '123', adgroup_id: mismatched ? '224' : '222', ...(isAd ? { ad_id: '333' } : {}) };
    return send({ code: 0, data: {
     list: [row], page_info: { page: Number(call.page), page_size: 100, total_page: 1 },
    } });
   }
   if (url.pathname === '/v25/customers/9999999999/googleAds:search') {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(Buffer.from(chunk));
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { query: string; pageToken?: string };
    call.page = body.pageToken;
    if (!body.query.includes('campaign.id = 111')) return send({ error: 'missing campaign scope' }, 400);
    if (!body.pageToken) return send({ nextPageToken: 'fixture-google-next' });
    return send({ results: [{ customer: { id: '9999999999', currencyCode: 'USD' }, campaign: { id: '111' },
     metrics: { clicks: '42', costMicros: '12345678901234567' } }] });
   }
   if (url.pathname === '/api/v1/shops/99/orders/42') return send({ id: 42, shop_id: 99, status: 1 });
   if (url.pathname === '/api/v1/shops/99/products/variations') {
    call.page = url.searchParams.get('page_number') ?? undefined;
    if (url.searchParams.get('api_key') !== 'pancake-pos-fixture-http' || url.searchParams.get('page_size') !== '10') return send({}, 403);
    const shopId = wrongVariationShop ? 98 : 99;
    wrongVariationShop = false;
    return send({ success: true, data: [{ id: variationId, product_id: productId, shop_id: shopId,
     is_hidden: false, is_locked: true, product: { note: 'fixture-excluded-catalog-note' }, retail_price: 300000 }],
     page_number: 1, total_pages: 2 });
   }
   if (url.pathname === '/v2.0/oa/getoa') return send({ error: 0, data: { oa_id: '789', name: 'fixture-name', is_verified: true } });
   if (url.pathname === '/v3.0/oa/user/detail' && request.headers.access_token === 'zalo-fixture-http' &&
       url.searchParams.get('data') === '{"user_id":"9007199254740994"}') {
    return send({ error: 0, data: { oa_id: '789', user_id: '9007199254740994', name: 'fixture-excluded-profile-name' } });
   }
   if (url.pathname === '/v3.0/oa/user/getlist' && request.headers.access_token === 'zalo-fixture-http' &&
       url.searchParams.get('data') === '{"offset":0,"count":10}') {
    return send({ error: 0, data: { oa_id: '789', users: [{ user_id: '9007199254740995' }] } });
   }
   return send({}, 404);
  });
  await new Promise<void>(resolve => emulator.listen(0, '127.0.0.1', resolve));
  const allowlist = connections.map(({ providerSurface, accountId, target, workspaceId, connectionId, pageId }) => ({
   providerSurface, accountId, target, workspaceId, connectionId, pageId,
  }));
  const config = {
   ...env, AIL_SCOPE_ALLOWLIST: JSON.stringify(allowlist), PILOT_STORE_MODE: 'memory',
   HYBRID_API_FIXTURES_JSON: JSON.stringify(connections.map(item => ({
    ...item, expiresAt: '2099-01-01T00:00:00Z', baseUrl: 'http://127.0.0.1:' + (emulator.address() as AddressInfo).port,
   }))),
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
   const intake = app.get(IntegrationIntake);
   const http = app.getHttpAdapter().getInstance();
   for (const item of connections) {
    const grant = await intake.enrollAsPrincipal(ctx(), { connectionId: item.connectionId });
    const headers = { authorization: 'Bearer ' + grant.token };
    const payload = { enrollmentId: grant.enrollmentId, captureId: 'fixture-http-read-' + item.providerSurface, sequence: 1 };
    const invoke = () => http.inject({ method: 'POST', url: '/v1/hybrid/provider-read', headers, payload });
    const browser = await http.inject({ method: 'POST', url: '/v1/hybrid/observations', headers, payload });
    expect(browser.json()).toEqual({ code: 'PROVIDER_READ_ONLY' });
    if (item.providerSurface === 'tiktok-marketing') {
     const blocked = await invoke();
     expect(blocked.statusCode).toBe(429);
     expect(blocked.json()).toEqual({ code: 'PROVIDER_RATE_LIMITED' });
     expect((await db.query('SELECT id FROM integration_receipt WHERE enrollment_id=$1', [grant.enrollmentId])).rowCount).toBe(0);
     await new Promise(resolve => setTimeout(resolve, 1050));
    }
    if (item.providerSurface === 'tiktok-ads' || item.providerSurface === 'meta-lead-forms' ||
        item.providerSurface === 'pancake-pos-product-variations') {
     const blocked = await invoke();
     expect(blocked.statusCode, blocked.body).toBe(502);
     expect((await db.query('SELECT id FROM integration_receipt WHERE enrollment_id=$1', [grant.enrollmentId])).rowCount).toBe(0);
     await new Promise(resolve => setTimeout(resolve, 1050));
    }
    const first = await invoke();
    expect(first.statusCode, first.body).toBe(201);
    const receipt = first.json();
    expect(receipt).toMatchObject({ disposition: 'stored', checkpoint: 1, completeness: 'UNKNOWN' });
    const requestsAfterCommit = forwarded.length;
    const replay = await invoke();
    expect(replay.json()).toMatchObject({ receiptId: receipt.receiptId, disposition: 'duplicate', checkpoint: 1 });
    expect(forwarded).toHaveLength(requestsAfterCommit);
    const view = await http.inject({ method: 'GET', url: '/v1/hybrid/reconciliation', headers });
    expect(view.statusCode, view.body).toBe(200);
    expect(view.json()).toMatchObject({
     completeness: 'UNKNOWN', identityStatus: 'UNKNOWN',
     observations: [{ fixture: true, native: { system: item.system, accountId: item.accountId, ...item.identity }, payload: { facts: item.facts } }],
    });
    expect(view.body).not.toContain(item.accessToken);
    if (item.providerSurface === 'meta-lead-forms' || item.providerSurface === 'pancake-pos-product-variations') {
     expect(view.body).not.toContain('fixture-excluded-');
    }
    await intake.revokeAsPrincipal(ctx(), { enrollmentId: grant.enrollmentId });
    expect((await invoke()).statusCode).toBe(401);
    expect(forwarded).toHaveLength(requestsAfterCommit);
   }
   expect(forwarded).toEqual([
    { path: '/open_api/v1.3/report/integrated/get/', method: 'GET', page: '1' },
    { path: '/open_api/v1.3/report/integrated/get/', method: 'GET', page: '1' },
    { path: '/open_api/v1.3/report/integrated/get/', method: 'GET', page: '2' },
    { path: '/v25/customers/9999999999/googleAds:search', method: 'POST', page: undefined },
    { path: '/v25/customers/9999999999/googleAds:search', method: 'POST', page: 'fixture-google-next' },
    { path: '/api/v1/shops/99/orders/42', method: 'GET', page: undefined },
    { path: '/api/v1/shops/99/products/variations', method: 'GET', page: '1' },
    { path: '/api/v1/shops/99/products/variations', method: 'GET', page: '1' },
    { path: '/v2.0/oa/getoa', method: 'GET', page: undefined },
    { path: '/v3.0/oa/user/detail', method: 'GET', page: undefined },
    { path: '/v3.0/oa/user/getlist', method: 'GET', page: undefined },
    { path: '/open_api/v1.3/adgroup/get/', method: 'GET', page: '1' },
    { path: '/open_api/v1.3/ad/get/', method: 'GET', page: '1' },
    { path: '/open_api/v1.3/ad/get/', method: 'GET', page: '1' },
    { path: '/v27.0/789/leadgen_forms', method: 'GET', page: undefined },
    { path: '/v27.0/789/leadgen_forms', method: 'GET', page: 'fixture-form-next' },
    { path: '/v27.0/789/leadgen_forms', method: 'GET', page: undefined },
    { path: '/v27.0/789/leadgen_forms', method: 'GET', page: 'fixture-form-next' },
   ]);

   const google = connections[1];
   const concurrent = await intake.enrollAsPrincipal(ctx(), { connectionId: google.connectionId });
   const sameRequest = { enrollmentId: concurrent.enrollmentId, captureId: 'fixture-concurrent', sequence: 1 };
   let arrived = 0;
   let release = () => {};
   const bothReadersStarted = new Promise<void>(resolve => { release = resolve; });
   const worker = (clicks: string) => ({ read: async () => {
    arrived++;
    if (arrived === 2) release();
    await bothReadersStarted;
    return { native: { accountId: google.accountId, campaignId: 'fixture-111' }, facts: { clicks } };
   } });
   const parallel = await Promise.all(['2', '3'].map(clicks =>
    intake.appendHybridProvider('Bearer ' + concurrent.token, sameRequest, worker(clicks))));
   expect(parallel.map(result => result.disposition).sort()).toEqual(['duplicate', 'stored']);
   expect(new Set(parallel.map(result => result.receiptId)).size).toBe(1);
   expect((await db.query('SELECT id FROM integration_receipt WHERE enrollment_id=$1', [concurrent.enrollmentId])).rowCount).toBe(1);
   const interrupted = await intake.enrollAsPrincipal(ctx(), { connectionId: google.connectionId });
   let dispatches = 0;
   await expect(intake.appendHybridProvider('Bearer ' + interrupted.token, {
    enrollmentId: interrupted.enrollmentId, captureId: 'fixture-revoked-page', sequence: 1,
   }, { read: async (_scope, beforeDispatch) => {
    await beforeDispatch?.();
    dispatches++;
    await intake.revokeAsPrincipal(ctx(), { enrollmentId: interrupted.enrollmentId });
    await beforeDispatch?.();
    dispatches++;
    return { native: { accountId: google.accountId, campaignId: 'fixture-111' } };
   } })).rejects.toMatchObject({ code: 'ENROLLMENT_INACTIVE' });
   expect(dispatches).toBe(1);
   expect((await db.query('SELECT id FROM integration_receipt WHERE enrollment_id=$1', [interrupted.enrollmentId])).rowCount).toBe(0);
  } finally {
   await app?.close();
   emulator.closeAllConnections();
   await new Promise<void>(resolve => emulator.close(() => resolve()));
   vi.unstubAllEnvs();
  }
 }, 15_000);
 it('uses signed synthetic Meta Lead Ads ingress to retrieve and retain only scoped metadata', async () => {
  const pageId = '1234567890123456';
  const formId = '2345678901234567';
  const leadId = '3456789012345678';
  const appSecret = 'meta-lead-webhook-fixture-' + randomBytes(32).toString('hex');
  const scope = { workspaceId: workspace, connectionId: 'fixture-meta-lead-http', accountId: '4567890123456789',
   providerSurface: 'meta-lead-ads', pageId, target: { leadId: 'fixture-' + leadId } };
  const discoveryScope = { workspaceId: workspace, connectionId: 'fixture-meta-lead-discovery', accountId: pageId,
   providerSurface: 'meta-lead-forms', pageId, target: { formId: 'fixture-' + formId } };
  const secondLead = '9876543210123456';
  const requests: string[] = [];
  let recoveryMode: 'normal' | 'wrong-form' | 'partial' | 'discovery' | 'changed-native' = 'normal';
  const emulator = createServer((request, response) => {
   requests.push(request.url ?? '');
   const url = new URL(request.url ?? '/', 'http://localhost');
   const lead = { id: leadId, form_id: formId, created_time: '2026-11-03T10:30:00+0000',
    field_data: [{ name: 'email', values: [META_J02_FIXTURE_EMAIL] },
     { name: 'phone_number', values: [] }, { name: 'custom-private-question', values: ['fixture-private-answer'] }] };
   let payload: unknown = lead;
   if (url.pathname.endsWith('/leads')) {
    const next = url.searchParams.get('after') ?? 'page-1';
    if (recoveryMode === 'changed-native') payload = { data: [{ ...lead, created_time: '2026-11-03T11:30:00+0000' }] };
    else if (recoveryMode === 'wrong-form') payload = { data: [{ ...lead, form_id: '4567890123456789' }] };
    else if (recoveryMode === 'discovery') payload = next === 'page-1'
     ? { data: [lead], paging: { next: 'https://fixture.invalid/ignore', cursors: { after: 'page-2' } } }
     : { data: [lead, { ...lead, id: secondLead }] };
    else if (recoveryMode === 'partial' || next === 'page-1') {
     payload = { data: [], paging: { next: 'https://fixture.invalid/ignore', cursors: { after: next + '-more' } } };
    } else payload = { data: [lead] };
   }
   response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(payload));
  });
  await new Promise<void>(resolve => emulator.listen(0, '127.0.0.1', resolve));
  const config = {
   ...env, AIL_SCOPE_ALLOWLIST: JSON.stringify([scope, discoveryScope]), PILOT_STORE_MODE: 'postgres', DATABASE_URL: process.env.TEST_DATABASE_URL,
   AUTH_MODE: 'oidc', OIDC_ISSUER: issuer, OIDC_JWKS_URI: issuer + '/jwks', OIDC_AUDIENCE: 'j02-test',
   SOURCE_INTEGRATION_SYNTHETIC_ENABLED: 'true',
   META_LEAD_ADS_FIXTURES_JSON: JSON.stringify([scope, discoveryScope].map(binding => ({
    workspaceId: workspace, connectionId: binding.connectionId, accountId: binding.accountId, pageId, formId,
    baseUrl: 'http://127.0.0.1:' + (emulator.address() as AddressInfo).port,
    accessToken: 'meta-fixture-lead-http', appSecret, expiresAt: '2099-01-01T00:00:00Z',
    ...(binding === scope ? { syntheticContactFields: true } : {}),
   }))),
  };
  for (const [name, value] of Object.entries(config)) vi.stubEnv(name, value);
  let app: NestFastifyApplication | undefined;
  try {
   const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(PostgresService)
    .useValue(new PostgresService({ connectionString: process.env.TEST_DATABASE_URL }))
    .overrideProvider(AUTH_CONTEXT_RESOLVER).useValue({ resolve: () => ctx() })
    .compile();
   app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter(), { logger: false });
   app.setGlobalPrefix('v1');
   await app.init();
   const intake = app.get(IntegrationIntake);
   const grant = await intake.enrollAsPrincipal(ctx(), { connectionId: scope.connectionId });
   const http = app.getHttpAdapter().getInstance();
   let headers = { authorization: 'Bearer ' + grant.token };
   let receiptInput = { enrollmentId: grant.enrollmentId, captureId: 'fixture-meta-lead-http-1', sequence: 1 };
   const submit = (eventForm: string, validSignature = true) => {
    const raw = Buffer.from(JSON.stringify({ object: 'page', entry: [{ id: pageId, changes: [{
     field: 'leadgen', value: { leadgen_id: leadId, page_id: pageId, form_id: eventForm },
    }] }] }));
    const signature = 'sha256=' + createHmac('sha256', validSignature ? appSecret : 'wrong-fixture-key').update(raw).digest('hex');
    return http.inject({ method: 'POST', url: '/v1/hybrid/meta-lead-ads/fixture',
     headers: { ...headers, 'x-hub-signature-256': signature },
     payload: { ...receiptInput, payloadBase64: raw.toString('base64') },
    });
   };
   expect((await submit(formId, false)).statusCode).toBe(401);
   expect((await submit('4567890123456789')).statusCode).toBe(403);
   expect(requests).toHaveLength(0);
   const result = await submit(formId);
   expect(result.statusCode, result.body).toBe(201);
   const receipt = result.json();
   expect(receipt).toMatchObject({ disposition: 'stored', checkpoint: 1, completeness: 'UNKNOWN',
    nativeObservationSummary: { firstSeen: 1, seenBefore: 0 } });
   expect((await submit(formId)).json()).toMatchObject({ disposition: 'duplicate', receiptId: receipt.receiptId });
   expect((await submit(formId, false)).statusCode).toBe(401);
   expect(requests).toHaveLength(1);
   expect(requests[0]).toContain('field_data');
   const generic = await http.inject({ method: 'POST', url: '/v1/hybrid/provider-read',
    headers, payload: receiptInput });
   expect(generic.json()).toEqual({ code: 'PROVIDER_OPERATION_SCOPE_MISMATCH' });
   const readback = await http.inject({ method: 'GET', url: '/v1/hybrid/reconciliation', headers });
   expect(readback.json()).toMatchObject({ observations: [{ fixture: true, native: { system: 'meta_lead_ads' },
    payload: { facts: { providerResourceId: leadId, formId, createdAt: '2026-11-03T10:30:00.000Z' } } }] });
   const row = (await db.query('SELECT metadata FROM integration_receipt WHERE id=$1', [receipt.receiptId])).rows[0];
   expect(JSON.stringify(row)).not.toContain(META_J02_FIXTURE_EMAIL);
   const changedForm = '4567890123456789';
   vi.stubEnv('META_LEAD_ADS_FIXTURES_JSON', config.META_LEAD_ADS_FIXTURES_JSON.replace(formId, changedForm));
   expect((await submit(changedForm)).statusCode).toBe(409);
   vi.stubEnv('META_LEAD_ADS_FIXTURES_JSON', config.META_LEAD_ADS_FIXTURES_JSON);
   await intake.revokeAsPrincipal(ctx(), { enrollmentId: grant.enrollmentId });
   expect((await submit(formId)).statusCode).toBe(401);
   expect(requests).toHaveLength(1);

   const recoveredGrant = await intake.enrollAsPrincipal(ctx(), { connectionId: scope.connectionId });
   headers = { authorization: 'Bearer ' + recoveredGrant.token };
   receiptInput = { enrollmentId: recoveredGrant.enrollmentId, captureId: 'fixture-meta-missed-http', sequence: 1 };
   const recover = (since = '2026-11-02T00:00:00.000Z') => http.inject({
    method: 'POST', url: '/v1/hybrid/meta-lead-ads/fixture/recover', headers,
    payload: { ...receiptInput, since, until: '2026-11-04T00:00:00.000Z' },
   });
   expect((await recover('2026-10-01T00:00:00.000Z')).statusCode).toBe(400);
   await new Promise(resolve => setTimeout(resolve, 1010));
   const recovery = await recover();
   expect(recovery.statusCode, recovery.body).toBe(201);
   const recovered = recovery.json();
   expect(recovered).toMatchObject({ disposition: 'stored', checkpoint: 1, completeness: 'UNKNOWN',
    nativeObservationSummary: { firstSeen: 0, seenBefore: 1 } });
   expect(recovered.receiptId).not.toBe(receipt.receiptId);
   expect((await recover('2026-11-03T00:00:00.000Z')).json()).toMatchObject({ disposition: 'duplicate', receiptId: recovered.receiptId });
   expect((await submit(formId)).json()).toMatchObject({ disposition: 'duplicate', receiptId: recovered.receiptId });
   expect(requests).toHaveLength(3);
   expect(requests.slice(1).every(request => request.startsWith('/v27.0/' + formId + '/leads?') && !request.includes('field_data'))).toBe(true);
   const recoveryRow = (await db.query('SELECT metadata FROM integration_receipt WHERE id=$1', [recovered.receiptId])).rows[0];
   expect(JSON.stringify(recoveryRow)).not.toContain(META_J02_FIXTURE_EMAIL);
   receiptInput = { ...receiptInput, captureId: 'fixture-bounded-miss', sequence: 2 };
   recoveryMode = 'partial';
   await new Promise(resolve => setTimeout(resolve, 1010));
   const partial = await recover();
   expect(partial.statusCode).toBe(409);
   expect(partial.json()).toEqual({ code: 'PROVIDER_SEARCH_INCOMPLETE' });
   expect(requests).toHaveLength(6);
   recoveryMode = 'wrong-form';
   await new Promise(resolve => setTimeout(resolve, 1010));
   expect((await recover()).statusCode).toBe(403);
   expect((await db.query('SELECT count(*)::int AS count FROM integration_receipt WHERE enrollment_id=$1',
    [recoveredGrant.enrollmentId])).rows[0].count).toBe(1);
   await intake.revokeAsPrincipal(ctx(), { enrollmentId: recoveredGrant.enrollmentId });
   expect((await recover()).statusCode).toBe(401);
   expect(requests).toHaveLength(7);

   recoveryMode = 'discovery';
   const discovery = await intake.enrollAsPrincipal(ctx(), { connectionId: discoveryScope.connectionId });
   const discover = (since = '2026-11-02T00:00:00.000Z', sequence = 1) => http.inject({
    method: 'POST', url: '/v1/hybrid/meta-lead-ads/fixture/discover', headers: { authorization: 'Bearer ' + discovery.token },
    payload: { enrollmentId: discovery.enrollmentId, captureId: 'fixture-meta-discovery-' + sequence, sequence,
     since, until: '2026-11-05T00:00:00.000Z' },
   });
   const startCount = requests.length;
   const observed = await discover();
   expect(observed.statusCode, observed.body).toBe(201);
   const observation = observed.json();
   expect(observation.nativeObservationSummary).toEqual({ firstSeen: 1, seenBefore: 1 });
   const qualification = (id = leadId, token = discovery.token) => http.inject({ method: 'GET',
    url: '/v1/hybrid/meta-lead-ads/fixture/observations/' + id, headers: { authorization: 'Bearer ' + token } });
   const timeline = await qualification();
   expect(timeline.statusCode, timeline.body).toBe(200);
   expect(timeline.json()).toMatchObject({ workspaceId: workspace, pageId, formId, leadId,
    readerConnectionId: discoveryScope.connectionId, firstReceiptId: receipt.receiptId,
    completeness: 'UNKNOWN', deliveryHistoryTruncated: false, timestampAgreement: 'MATCHED_IN_INSPECTED_DELIVERIES',
    contactFieldAvailability: { email: 'PRESENT', phone_number: 'EMPTY' }, conflictingContactFields: [],
    deliveries: [{ receiptId: receipt.receiptId, source: 'SIGNED_WEBHOOK',
     syntheticContactReference: receipt.receiptId,
     submittedContactFields: { email: 'PRESENT', phone_number: 'EMPTY' } },
     { receiptId: recovered.receiptId, source: 'KNOWN_LEAD_RECOVERY' },
     { receiptId: observation.receiptId, source: 'FORM_DISCOVERY' }] });
   expect(timeline.body).not.toContain(META_J02_FIXTURE_EMAIL);
   // J02-A.2: create the initial existing Lead through the real pilot command,
   // then admit the already acquired native observation through the HTTP authority.
   const seed = await app.get(PilotLoopService).ingestScenario({
    workspaceId: workspace, ownerUserId: actor, displayName: 'Synthetic existing Lead',
    utterance: 'Interested in the synthetic offer', speaker: 'customer', connection: 'meta',
    externalRecordId: randomUUID(), isSynthetic: true,
   });
   const version = (await db.query<{ version: number }>('SELECT version FROM lead WHERE id=$1', [seed.lead.id])).rows[0].version;
   vi.stubEnv('NS_J02_META_REVIEW_TOKEN', discovery.token);
   vi.stubEnv('NS_J02_META_FORM_ID', formId);
   const admission = await http.inject({ method: 'POST', url: '/v1/pilot/meta-observation-admissions',
    headers: { authorization: 'Bearer synthetic-operator' }, payload: {
     formId, nativeLeadId: leadId, receiptId: receipt.receiptId, leadId: seed.lead.id,
     expectedLeadVersion: version, idempotencyKey: 'j02-a2-' + receipt.receiptId,
    } });
   expect(admission.statusCode, admission.body).toBe(201);
   expect(admission.json()).toMatchObject({ record: { leadId: seed.lead.id, receiptId: receipt.receiptId } });
   const admittedRecord = admission.json().record as { commercialEnvelopeId: string; nativeObservationId: string };
   const admittedContact = await http.inject({ method: 'POST', url: '/v1/pilot/meta-observation-admissions/contact',
    headers: { authorization: 'Bearer synthetic-operator' }, payload: {
     formId, nativeLeadId: leadId, leadId: seed.lead.id, receiptId: receipt.receiptId,
    } });
   expect(admittedContact.statusCode, admittedContact.body).toBe(201);
   expect(admittedContact.json()).toMatchObject({ kind: 'email', value: META_J02_FIXTURE_EMAIL });
   const qualified = await http.inject({ method: 'POST', url: `/v1/pilot/leads/${seed.lead.id}/qualification`,
    headers: { authorization: 'Bearer synthetic-operator' }, payload: {
     nativeObservationId: admittedRecord.nativeObservationId, providerLeadId: leadId,
     sourceEvidenceRef: admittedRecord.commercialEnvelopeId, contactKind: admittedContact.json().kind,
     contactValue: admittedContact.json().value, contactValidity: 'valid',
     requirements: 'Synthetic education qualification', decision: 'qualified',
     expectedLeadVersion: version, idempotencyKey: 'j02-a2-qual-' + receipt.receiptId,
    } });
   expect(qualified.statusCode, qualified.body).toBe(201);
   expect(qualified.json()).toMatchObject({
    association: 'EXPLICIT_EXISTING_LEAD', leadVersion: version,
    record: { leadId: seed.lead.id, sourceEvidenceRef: admittedRecord.commercialEnvelopeId,
     nativeObservationId: admittedRecord.nativeObservationId, providerLeadId: leadId, decision: 'qualified' },
   });
   const latestQualification = await http.inject({ method: 'GET', url: `/v1/pilot/leads/${seed.lead.id}/qualification`,
    headers: { authorization: 'Bearer synthetic-operator' } });
   expect(latestQualification.statusCode, latestQualification.body).toBe(200);
   expect(latestQualification.json()).toEqual({ item: qualified.json().record, completeness: 'UNKNOWN' });
   const resolveContact = (id: string, receiptId: string) =>
    intake.resolveMetaLeadSyntheticContact('Bearer ' + discovery.token, formId, id, receiptId);
   await expect(resolveContact(leadId, receipt.receiptId)).resolves.toMatchObject({
    kind: 'email', value: META_J02_FIXTURE_EMAIL, provenance: { workspaceId: workspace, pageId, formId, leadId,
     nativeObservationId: timeline.json().nativeObservationId, receiptId: receipt.receiptId, source: 'SIGNED_WEBHOOK' },
   });
   await expect(resolveContact(secondLead, receipt.receiptId)).rejects.toMatchObject({ code: 'OBSERVATION_NOT_FOUND' });
   await expect(resolveContact(leadId, recovered.receiptId)).rejects.toMatchObject({ code: 'OBSERVATION_NOT_FOUND' });
   expect(JSON.stringify(row) + timeline.body).not.toMatch(/custom-private-question|fixture-private-answer/u);
   expect((await qualification(secondLead)).json().contactFieldAvailability).toEqual({ email: 'UNKNOWN', phone_number: 'UNKNOWN' });
   const listing = (token = discovery.token) => http.inject({ method: 'GET',
    url: '/v1/hybrid/meta-lead-ads/fixture/observations', headers: { authorization: 'Bearer ' + token } });
   const listed = await listing();
   expect(listed.statusCode, listed.body).toBe(200);
   expect(listed.json()).toMatchObject({ workspaceId: workspace, pageId, formId, completeness: 'UNKNOWN', truncated: false,
    items: [{ leadId, firstReceiptId: receipt.receiptId, nativeObservationId: timeline.json().nativeObservationId },
     { leadId: secondLead, firstReceiptId: observation.receiptId }] });
   expect(listed.body).not.toContain(META_J02_FIXTURE_EMAIL);
   expect((await listing(recoveredGrant.token)).statusCode).toBe(403);
   expect((await qualification('999999')).statusCode).toBe(404);
   expect((await qualification(leadId, recoveredGrant.token)).statusCode).toBe(403);
   expect((await discover()).json()).toMatchObject({ disposition: 'duplicate', receiptId: observation.receiptId });
   expect((await discover('2026-11-03T00:00:00.000Z')).statusCode).toBe(409);
   expect(requests.length - startCount).toBe(2);
   const discoveryRow = (await db.query('SELECT metadata FROM integration_receipt WHERE id=$1', [observation.receiptId])).rows[0];
   expect(discoveryRow.metadata.observation.facts).toMatchObject({ formId, pageScan: 'EDGE_EXHAUSTED',
    leads: { [leadId]: '2026-11-03T10:30:00.000Z', [secondLead]: '2026-11-03T10:30:00.000Z' } });
   expect(JSON.stringify(discoveryRow)).not.toContain(META_J02_FIXTURE_EMAIL);
   recoveryMode = 'partial';
   await new Promise(resolve => setTimeout(resolve, 1010));
   const capped = await discover(undefined, 2);
   expect(capped.statusCode, capped.body).toBe(201);
   expect(capped.json().completeness).toBe('UNKNOWN');
   const capRow = (await db.query('SELECT metadata FROM integration_receipt WHERE id=$1', [capped.json().receiptId])).rows[0];
   expect(capRow.metadata.observation.facts.pageScan).toBe('PAGE_LIMIT_REACHED');
   recoveryMode = 'changed-native';
   await new Promise(resolve => setTimeout(resolve, 1010));
   const conflicting = await discover(undefined, 3);
   expect(conflicting.statusCode, conflicting.body).toBe(409);
   expect(conflicting.json()).toEqual({ code: 'NATIVE_OBSERVATION_CONFLICT' });
   const identities = await db.query(`SELECT new_value FROM audit_record WHERE workspace_id=$1
     AND entity_type='meta-lead-native-observation'`, [workspace]);
   expect(identities.rows.map(row => row.new_value.receiptId).sort()).toEqual([receipt.receiptId, observation.receiptId].sort());
   expect((await db.query('SELECT checkpoint::int AS value FROM integration_enrollment WHERE id=$1',
    [discovery.enrollmentId])).rows[0].value).toBe(2);
   await intake.revokeAsPrincipal(ctx(), { enrollmentId: discovery.enrollmentId });
   expect((await qualification()).statusCode).toBe(401);
   expect((await listing()).statusCode).toBe(401);
  } finally {
   await app?.close();
   emulator.closeAllConnections();
   await new Promise<void>(resolve => emulator.close(() => resolve()));
   vi.unstubAllEnvs();
  }
 }, 15_000);
 it('applies enrollment and issuing-membership revocation to the next receipt',async()=>{const grant=await service.enrollAsPrincipal(ctx(),{connectionId:scopes[1].connectionId});await service.revokeAsPrincipal(ctx(),{enrollmentId:grant.enrollmentId});await expect(service.appendHybrid('Bearer '+grant.token,observation(grant,1))).rejects.toMatchObject({code:'ENROLLMENT_INACTIVE'});const next=await service.enrollAsPrincipal(ctx(),{connectionId:scopes[2].connectionId});await members.revoke({workspaceId:workspace,issuer,subject});await expect(service.appendHybrid('Bearer '+next.token,observation(next,2))).rejects.toMatchObject({code:'ENROLLMENT_PRINCIPAL_INACTIVE'});});
});
