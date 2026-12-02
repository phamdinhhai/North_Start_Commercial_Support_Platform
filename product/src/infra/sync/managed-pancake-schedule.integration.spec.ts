import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { decodePancakeSynthetic } from '../../adapters/pancake-synthetic/pancake-synthetic';
import { admitSyncObservation } from '../../application/durable-sync/admission';
import { createPancakeScheduledAcquisition } from '../../application/durable-sync/pancake-scheduled-acquisition';
import { SyntheticProviderOAuthService } from '../../application/provider-credentials/synthetic-provider-oauth.service';
import { TestOnlyProviderCredentialStore } from '../../application/provider-credentials/test-only-credential-store';
import { LoopbackSyntheticOAuthExchange } from '../auth/loopback-synthetic-oauth-exchange';
import { PgFixtureCredentialPersistence } from '../auth/pg-fixture-credential-persistence';
import { PgMembershipStore } from '../membership/pg-membership.store';
import { PgOperatorSyncHealthReader } from '../observability/pg-operator-sync-health.reader';
import { Migrator, loadMigrations } from '../postgres/migrator';
import { PostgresService } from '../postgres/postgres.service';
import { PgSourceIntegrationStore } from '../source-integration/pg-source-integration.store';
import { createManagedPancakeHttpSyncRequest } from './pancake-http-sync';
import { PgSyncCheckpointStore } from './pg-sync-checkpoint.store';
import { configureMetaLeadScheduledFixture } from './pg-meta-lead-scheduled-fixture';
import { MetaLeadAdsConnector } from '../../adapters/meta-lead-ads/meta-lead-ads-connector';
import { IntegrationIntake } from '../../application/integration/intake';
import { receiptEnvelope } from '../../application/integration/hybrid-envelope';
import { PgIntegrationStore } from '../integration/pg-integration.store';

const suite = process.env.TEST_DATABASE_URL ? describe : describe.skip;
const access = () => 'oauth-fixture-' + randomBytes(32).toString('base64url');
const deferred = () => {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
};

suite('managed Pancake recurring acquisition with one pooled client', () => {
  it('refreshes after lease and fences late responses while retaining committed overlap', async () => {
    const env = { DEPLOYMENT_MODE: 'test', EXTERNAL_OAUTH_FIXTURE_ENABLED: 'true', PILOT_STORE_MODE: 'postgres',
      DATABASE_URL: process.env.TEST_DATABASE_URL, EXTERNAL_OAUTH_FIXTURE_CUSTODY_KEY: randomBytes(32).toString('base64'),
      PANCAKE_SCHEDULE_FIXTURE_ENABLED: 'true', PANCAKE_HTTP_SYNC_FIXTURE_ENABLED: 'true' };
    const db = new PostgresService({ connectionString: env.DATABASE_URL, max: 1, connectionTimeoutMillis: 800 });
    const workspaceId = 'fixture-managed-' + randomUUID();
    const pageId = 'fixture-page';
    const conversationId = 'fixture-conversation';
    const refreshSecret = 'oauth-fixture-refresh-' + randomBytes(32).toString('base64url');
    let bearer = access(), refreshCount = 0, pageCount = 0;
    let rateLimit = true, late: (() => Promise<void>) | undefined, holdRefresh: (() => Promise<void>) | undefined;
    let observedAt = '2026-12-02T01:00:00Z';
    let includeNewMessage = false, failWrite = false;
    let emptyContinuation = false;
    const server = createServer((req, res) => {
      void (async () => {
        const url = new URL(req.url ?? '/', 'http://127.0.0.1');
        const reply = (body: object) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(body));
        if (url.pathname === '/token' && req.method === 'POST') {
          const chunks: Buffer[] = [];
          for await (const chunk of req) chunks.push(Buffer.from(chunk));
          const body = new URLSearchParams(Buffer.concat(chunks).toString());
          if (body.get('grant_type') !== 'refresh_token' || body.get('refresh_token') !== refreshSecret) return res.writeHead(403).end();
          refreshCount++;
          await holdRefresh?.();
          return reply({ token_type: 'Bearer', account_id: pageId, scope: 'messages.read', access_token: bearer, expires_in: 60 });
        }
        if (url.pathname !== '/api/public_api/v1/pages/' + pageId + '/conversations/' + conversationId + '/messages' ||
            url.searchParams.has('page_access_token') || req.headers.authorization !== 'Bearer ' + bearer) return res.writeHead(403).end();
        pageCount++;
        await late?.();
        if (rateLimit) return res.writeHead(429, { 'retry-after': '1' }).end();
        const emptyFirstPage = emptyContinuation && !url.searchParams.has('next_cursor');
        return reply({ success: true, page_id: pageId, conversation_id: conversationId, next_cursor: emptyFirstPage ? 'fixture-next' : null,
          messages: (emptyFirstPage ? [] : ['fixture-first', ...(includeNewMessage ? ['fixture-new'] : [])]).map(id => ({
            id, page_id: pageId, conversation_id: conversationId, observed_at: observedAt,
            message: 'Fabricated history', inserted_at: '2026-12-02T00:00:00Z',
          })) });
      })().catch(() => res.destroy());
    });
    try {
      await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
      const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
      await new Migrator(db, loadMigrations()).up();
      await db.query('INSERT INTO workspace(id,name) VALUES ($1,$1)', [workspaceId]);
      const membership = new PgMembershipStore(db);
      const member = await membership.grant({ workspaceId, issuer: 'https://fixture.invalid', subject: 'managed-worker', baseRole: 'admin' });
      const ctx = { workspaceId, role: 'admin' as const, userId: member.userId, isDemo: false };
      const sources = new PgSourceIntegrationStore(db);
      const source = await sources.createConnection(ctx, { provider: 'pancake', route: 'pancake-synthetic', pageId });
      const identity = { workspaceId, provider: 'pancake' as const, connectionId: source.id, accountId: pageId, scopes: ['messages.read'] };
      const config = { authorizeUrl: origin + '/authorize', redirectUri: origin + '/callback', tokenUrl: origin + '/token',
        clientId: 'oauth-fixture-schedule', pancakeReadBaseUrl: origin + '/', connections: [identity] };
      const custody = () => new TestOnlyProviderCredentialStore('test', true, new PgFixtureCredentialPersistence(db, env));
      const creds = custody();
      const issued = await creds.configure(ctx, { ...identity, expiresAt: '2020-01-01T00:00:00.000Z' }, access(), refreshSecret);
      const managed = () => new SyntheticProviderOAuthService(config, custody(), new LoopbackSyntheticOAuthExchange(config), env).managedReader!;
      const checkpoint = () => new PgSyncCheckpointStore(db, admitSyncObservation, { managedActorId: ctx.userId }, {
        async onReceiptAppendedInTx() { if (failWrite) throw new Error('fixture rollback'); },
      });
      const check = async () => (await membership.listActive(member.userId)).some(row =>
        row.workspaceId === workspaceId && row.baseRole === 'admin') ? ctx : undefined;
      const stream = await checkpoint().createStream(workspaceId, source.id);
      const binding = { workspaceId, pageId, conversationId, connectionId: source.id };
      const request = (reader = managed()) => createManagedPancakeHttpSyncRequest(binding, reader, check, decodePancakeSynthetic, env);
      const once = async (read = request()) => {
        const abort = new AbortController();
        let status = '';
        const worker = createPancakeScheduledAcquisition([{ streamId: stream.id, request: read, cadenceMs: 100, rescanCompleted: true,
          managed: { ...binding, actorId: ctx.userId } }], {
          checkpointStore: authorize => new PgSyncCheckpointStore(db, admitSyncObservation, authorize),
          managedCheckpointStore: () => checkpoint(),
          getConnection: (w, c) => sources.getConnection(w, c), credentials: creds,
        }, env);
        await worker.run(abort.signal, 50, value => { status = value.status; abort.abort(); });
        return status;
      };
      const streamState = () => checkpoint().getStream(workspaceId, stream.id);
      const health = async () => (await new PgOperatorSyncHealthReader(db).list(workspaceId, 10)).items[0];
      // Advance fixture-only time state explicitly. Production uses clock_timestamp and cadence.
      const due = () => db.query("UPDATE sync_stream SET last_attempted_at=clock_timestamp()-interval '1 minute', next_retry_at=NULL WHERE id=$1", [stream.id]);
      const receipts = () => db.query("SELECT message_id, observation->>'observedAt' AS observed FROM source_receipt WHERE connection_id=$1 ORDER BY message_id", [source.id]);
      const pages = () => db.query('SELECT accepted_count,duplicate_count FROM sync_page_commit WHERE stream_id=$1 ORDER BY version', [stream.id]);

      const legacy = new PgSyncCheckpointStore(db, admitSyncObservation, async () => {});
      const legacyLease = await legacy.claimLease(workspaceId, stream.id, 'fixture-legacy', 2_000);
      expect(legacyLease).toBeTruthy();
      await expect(legacy.commitPage(workspaceId, stream.id, legacyLease!.token, {
        expectedCursor: null, expectedVersion: 0, nextCursor: null, completed: true, observations: [], pageKey: 'fixture-legacy',
      })).rejects.toMatchObject({ code: 'SYNC_MANAGED_CREDENTIAL_REQUIRED' });
      await legacy.releaseLease(workspaceId, stream.id, legacyLease!.token);
      await due();

      const entering = deferred(), release = deferred();
      holdRefresh = async () => { entering.resolve(); await release.promise; };
      const first = once();
      try {
        await Promise.race([entering.promise, first.then(status => { throw new Error(status); })]);
        expect((await streamState())?.leaseOwner).toBeTruthy();
        expect(await once()).toBe('lease-unavailable');
        await expect(managed().resolve({ workspaceId, connectionId: source.id, providerSurface: 'pancake-conversations',
          accountId: pageId, pageId, target: { pageId, conversationId } }, check))
          .rejects.toMatchObject({ code: 'CREDENTIAL_VERSION_CONFLICT' });
        expect(refreshCount).toBe(1);
      } finally { release.resolve(); holdRefresh = undefined; }
      expect(await first).toBe('rate-limited');
      expect(await streamState()).toMatchObject({ cursorVersion: 0, retryCount: 1, failureCode: 'RATE_LIMITED' });
      expect(await health()).toMatchObject({ lastAttemptedAt: expect.any(String), lastCommittedAt: null,
        lastObservationCommittedAt: null, nextRetryAt: expect.any(String), retryCount: 1 });
      expect(await once()).toBe('lease-unavailable');
      expect(pageCount).toBe(1);
      expect((await creds.inspect(ctx, issued.credentialId)).version).toBe(2);

      rateLimit = false;
      await due();
      expect(await once()).toBe('complete');
      expect(await streamState()).toMatchObject({ cursorVersion: 1, completed: true, retryCount: 0 });
      observedAt = '2026-12-02T02:00:00Z';
      includeNewMessage = true;
      await due();
      failWrite = true;
      expect(await once()).toBe('persistence-failed');
      expect((await receipts()).rowCount).toBe(1);
      expect((await pages()).rowCount).toBe(1);
      expect(await streamState()).toMatchObject({ cursorVersion: 1, completed: true });
      failWrite = false;
      await due();
      expect(await once()).toBe('complete');
      expect((await pages()).rows).toEqual([{ accepted_count: 1, duplicate_count: 0 }, { accepted_count: 1, duplicate_count: 1 }]);
      expect((await receipts()).rows).toEqual([{ message_id: 'fixture-first', observed: '2026-12-02T01:00:00Z' },
        { message_id: 'fixture-new', observed: '2026-12-02T02:00:00Z' }]);
      const lastObservation = (await health()).lastObservationCommittedAt;
      expect(lastObservation).toEqual(expect.any(String));
      emptyContinuation = true;
      await due();
      expect(await once()).toBe('bounded');
      expect(await streamState()).toMatchObject({ cursorVersion: 3, completed: false,
        cursor: expect.stringMatching(/^pancake-http:[0-9a-f]{64}:fixture-next$/u) });
      await due();
      expect(await once()).toBe('complete');
      expect(await streamState()).toMatchObject({ cursorVersion: 4, completed: true, cursor: null });
      expect(await health()).toMatchObject({ lastObservationCommittedAt: lastObservation, status: 'active', nextRetryAt: null });
      expect((await health()).lastCommittedAt! > lastObservation!).toBe(true);
      expect((await pages()).rows.slice(2)).toEqual([{ accepted_count: 0, duplicate_count: 0 }, { accepted_count: 0, duplicate_count: 2 }]);
      emptyContinuation = false;

      const whileFetching = async (change: () => Promise<unknown>, expected: string) => {
        await due();
        const inFetch = deferred(), send = deferred();
        late = async () => { inFetch.resolve(); await send.promise; };
        const run = once();
        try {
          await Promise.race([inFetch.promise, run.then(status => { throw new Error(status); })]);
          await change();
        } finally { send.resolve(); late = undefined; }
        expect(await run).toBe(expected);
        expect(await streamState()).toMatchObject({ cursorVersion: 4 });
        expect((await pages()).rowCount).toBe(4);
        expect((await receipts()).rowCount).toBe(2);
      };
      await whileFetching(async () => { bearer = access(); await creds.rotate(ctx, issued.credentialId, bearer, 2); }, 'credential-changed');
      await whileFetching(() => db.query("UPDATE sync_stream SET lease_until=clock_timestamp()-interval '1 second' WHERE id=$1", [stream.id]), 'unavailable');
      await whileFetching(() => creds.revoke(ctx, issued.credentialId), 'auth-revoked');
      expect((await streamState())?.status).toBe('revoked');
    } finally {
      server.closeAllConnections();
      await new Promise<void>(resolve => server.close(() => resolve()));
      await db.onModuleDestroy();
    }
  }, 20_000);
});

suite('managed Meta Lead Ads recurring technical acquisition', () => {
  it('commits overlapping windows with a one-client pool and preserves authorization and rollback fences', async () => {
    const workspaceId = 'fixture-meta-window-' + randomUUID(), pageId = '405001', formId = '706001';
    const permission = 'leadads.form:' + formId + '.read';
    const REFRESH = 'oauth-fixture-refresh-' + randomBytes(32).toString('base64url');
    const appSecret = randomBytes(32);
    const baseTime = Date.parse('2026-12-02T12:00:00Z');
    const firstTime = '2026-12-02T09:30:00.000Z', secondTime = '2026-12-02T11:40:00.000Z';
    const env = { DEPLOYMENT_MODE:'test', EXTERNAL_OAUTH_FIXTURE_ENABLED:'true', PILOT_STORE_MODE:'postgres',
      DATABASE_URL:process.env.TEST_DATABASE_URL, EXTERNAL_OAUTH_FIXTURE_CUSTODY_KEY:randomBytes(32).toString('base64'),
      META_LEAD_SCHEDULE_FIXTURE_ENABLED:'true', HYBRID_FIXTURE_ENABLED:'true', AIL_RESEARCH_ENABLED:'true',
      AIL_SIGNING_SECRET:randomBytes(32).toString('hex'), AIL_SCOPE_ALLOWLIST:'' };
    const connect = () => new PostgresService({ connectionString:env.DATABASE_URL,max:1,connectionTimeoutMillis:800 });
    let db = connect();
    let now = baseTime, bearer = access(), refreshCount = 0, apiRequests = 0;
    let mode = 'rate-limit', hold: (() => Promise<void>) | undefined;
    const requests: (string | null)[] = [];
    const row = (id: string, created_time: string) => ({ id,form_id:formId,page_id:pageId,created_time,
      field_data:[{name:'email',values:['fixture-private-field']}] });
    const server = createServer((req,res) => {
      void (async () => {
        const url = new URL(req.url ?? '/', 'http://127.0.0.1');
        const reply = (payload: object) => res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify(payload));
        if (url.pathname === '/token' && req.method === 'POST') {
          const chunks: Buffer[] = [];
          for await (const chunk of req) chunks.push(chunk);
          const form = new URLSearchParams(Buffer.concat(chunks).toString());
          if (form.get('grant_type') !== 'refresh_token' || form.get('refresh_token') !== REFRESH) return res.writeHead(403).end();
          refreshCount++;
          return reply({ token_type:'Bearer',account_id:pageId,scope:permission,access_token:bearer,expires_in:300 });
        }
        if (req.method==='GET' && url.pathname==='/v27.0/901001' && req.headers.authorization==='Bearer meta-fixture-late-webhook') {
          return reply(row('901001',firstTime));
        }
        if (req.method!=='GET' || url.pathname!=='/v27.0/'+formId+'/leads' ||
            req.headers.authorization!=='Bearer '+bearer || url.searchParams.has('access_token') ||
            url.searchParams.get('fields')!=='id,form_id,created_time') return res.writeHead(403).end();
        apiRequests++;
        const after = url.searchParams.get('after');
        requests.push(after);
        await hold?.();
        if(mode==='rate-limit')return res.writeHead(429).end();
        const continuation = (data: object[], after: string) => reply({data,paging:{next:'https://fixture.invalid/never-follow',
          cursors:{after}}});
        if(mode==='initial')return after===null?continuation([row('901001',firstTime)],'next-page'):reply({data:[row('901002',secondTime)]});
        if(mode==='partial')return after===null?continuation([row('901001',firstTime)],'one')
          :after==='one'?continuation([], 'two'):continuation([row('901003',secondTime)],'three');
        if(mode==='conflict')return reply({ data:[row('901005',secondTime),row('901001','2026-12-02T10:30:00.000Z')] });
        if(mode==='process')return reply({data:[]});
        return reply({ data:[row('901001',firstTime),row('901004',secondTime)] });
      })().catch(() => res.destroy());
    });
    try {
      await new Promise<void>((resolve,reject) => { server.once('error',reject);server.listen(0,'127.0.0.1',resolve); });
      const origin = 'http://127.0.0.1:'+(server.address() as AddressInfo).port;
      await new Migrator(db,loadMigrations()).up();
      await db.query('INSERT INTO workspace(id,name) VALUES($1,$1)',[workspaceId]);
      const member = await new PgMembershipStore(db).grant({workspaceId,issuer:'https://fixture.invalid',
        subject:'meta-window-worker',baseRole:'admin'});
      const ctx = {workspaceId,userId:member.userId,role:'admin' as const,isDemo:false};
      const source = await new PgSourceIntegrationStore(db).createConnection(ctx,{provider:'meta-page',route:'meta-page-synthetic',pageId});
      const scope = {workspaceId,connectionId:source.id,accountId:pageId,pageId,providerSurface:'meta-lead-forms' as const,
        target:{formId:'fixture-'+formId}};
      const webhookScope = {...scope,connectionId:'fixture-meta-late',providerSurface:'meta-lead-ads' as const,
        target:{leadId:'fixture-901001'}};
      env.AIL_SCOPE_ALLOWLIST=JSON.stringify([scope,webhookScope]);
      const intake = () => new IntegrationIntake(new PgIntegrationStore(db),env);
      const grant = await intake().enrollAsPrincipal(ctx,{connectionId:source.id});
      const enrollment = {id:grant.enrollmentId,scope:grant.scope,expiresAt:grant.expiresAt};
      const identity = {workspaceId,provider:'meta-page' as const,connectionId:source.id,accountId:pageId,scopes:[permission]};
      const config = {authorizeUrl:origin+'/authorize',redirectUri:origin+'/callback',tokenUrl:origin+'/token',
        clientId:'oauth-fixture-meta-schedule',metaPageReadBaseUrl:origin+'/',connections:[identity]};
      const custody = () => new TestOnlyProviderCredentialStore('test',true,new PgFixtureCredentialPersistence(db,env));
      const issued = await custody().configure(ctx,{...identity,expiresAt:'2020-01-01T00:00:00.000Z'},access(),REFRESH);
      const reader = (scopes=[permission]) => new SyntheticProviderOAuthService({...config,connections:[{...identity,scopes}]},
        custody(),new LoopbackSyntheticOAuthExchange(config),env).managedReader!;
      expect(reader(['pages_messaging']).endpoint(scope)).toBeUndefined();
      expect(reader().endpoint({...scope,target:{formId:'fixture-987'}})).toBeUndefined();
      const fixture = () => configureMetaLeadScheduledFixture(db,enrollment,ctx.userId,reader(),{
        admit:admitSyncObservation, envelope:(e,u) => receiptEnvelope(e,u,'official_api'),
        readPage:(scope,since,until,after,signal) => new MetaLeadAdsConnector(scope).readFormPage(since,until,after,signal),
      },env,()=>now);
      const stream = await fixture().store.createStream(workspaceId,source.id);
      const state = () => fixture().store.getStream(workspaceId,stream.id);
      const due = () => db.query("UPDATE sync_stream SET last_attempted_at=clock_timestamp()-interval '1 minute', next_retry_at=NULL WHERE id=$1",[stream.id]);
      const once = async () => {
        const abort = new AbortController();
        let status = '';
        const scheduler = createPancakeScheduledAcquisition([{streamId:stream.id,cadenceMs:100,
          rescanCompleted:true,metaLead:fixture()}],undefined,env);
        await scheduler.run(abort.signal,50,value => { status=value.status;abort.abort(); });
        return status;
      };
      const counters = async () => (await db.query(`SELECT
        (SELECT count(*) FROM integration_receipt WHERE enrollment_id=$1)::int AS receipts,
        (SELECT count(*) FROM sync_page_commit WHERE stream_id=$2)::int AS pages,
        (SELECT count(*) FROM audit_record WHERE workspace_id=$3 AND event_type='integration.meta-lead.observed')::int AS observations,
        (SELECT count(*) FROM lead WHERE workspace_id=$3)::int AS leads,
        (SELECT count(*) FROM customer WHERE workspace_id=$3)::int AS customers,
        (SELECT count(*) FROM handoff WHERE workspace_id=$3)::int AS handoffs,
        (SELECT count(*) FROM pilot_work_item WHERE workspace_id=$3)::int AS work,
        (SELECT count(*) FROM attention_obligation WHERE workspace_id=$3)::int AS attention,
        (SELECT count(*) FROM source_native_message WHERE workspace_id=$3)::int AS native_messages,
        (SELECT count(*) FROM source_receipt WHERE workspace_id=$3)::int AS source_receipts,
        (SELECT count(*) FROM commercial_envelope WHERE workspace_id=$3)::int AS envelopes`,[grant.enrollmentId,stream.id,workspaceId])).rows[0];
      const technicalOnly = {leads:0,customers:0,handoffs:0,work:0,attention:0,native_messages:0,source_receipts:0,envelopes:0};
      const native = new PgSyncCheckpointStore(db,admitSyncObservation,async()=>{});
      expect(await native.claimLease(workspaceId,stream.id,'fixture-legacy',2_000)).toBeNull();
      expect(await once()).toBe('rate-limited');
      expect(refreshCount).toBe(1);
      expect(await once()).toBe('lease-unavailable');
      expect(apiRequests).toBe(1);

      mode='initial';
      await due();
      expect(await once()).toBe('bounded');
      const checkpoint = await state();
      expect(checkpoint).toMatchObject({cursorVersion:1,completed:false,cursor:expect.stringMatching(/^meta-lead-window:/u)});
      expect(await counters()).toMatchObject({...technicalOnly,receipts:1,pages:1,observations:1});
      await db.onModuleDestroy();
      db=connect();
      now += 60*60*1000;
      await due();
      expect(await once()).toBe('complete');
      expect(requests.at(-1)).toBe('next-page');
      expect(await state()).toMatchObject({cursorVersion:2,completed:true,cursor:null});
      const receiptFacts = async () => (await db.query(`SELECT metadata #> '{observation,facts}' AS facts FROM integration_receipt
        WHERE enrollment_id=$1 ORDER BY sequence`,[enrollment.id])).rows.map(r=>r.facts);
      expect((await receiptFacts()).map(fact=>fact.until)).toEqual(Array(2).fill(new Date(baseTime).toISOString()));

      const webhookGrant = await intake().enrollAsPrincipal(ctx,{connectionId:webhookScope.connectionId});
      const raw=Buffer.from(JSON.stringify({object:'page',entry:[{id:pageId,changes:[{field:'leadgen',
        value:{leadgen_id:'901001',page_id:pageId,form_id:formId}}]}]}));
      const signature='sha256='+createHmac('sha256',appSecret).update(raw).digest('hex');
      const connector=new MetaLeadAdsConnector({baseUrl:origin,accessToken:'meta-fixture-late-webhook',pageId,formId,appSecret});
      const read=connector.prepareSingleLead(raw,signature,'901001');
      const late=await intake().appendHybridProvider('Bearer '+webhookGrant.token,{enrollmentId:webhookGrant.enrollmentId,
        sequence:1,captureId:'fixture-late-webhook'}, { read:async()=> {
          const lead=await read();
          return {native:{accountId:pageId,leadId:'fixture-901001'},facts:{providerResourceId:lead.leadId,
            formId,createdAt:lead.createdAt,deliverySource:'SIGNED_WEBHOOK'}};
        } }, formId);
      expect(late.nativeObservationSummary).toEqual({firstSeen:0,seenBefore:1});

      mode='partial';
      for(const expected of ['bounded','bounded','complete']){
        await due();
        expect(await once()).toBe(expected);
      }
      expect(await state()).toMatchObject({cursorVersion:5,completed:true,gapStatus:'UNKNOWN'});
      expect((await receiptFacts()).at(-1)).toMatchObject({pageScan:'PAGE_LIMIT_REACHED',until:new Date(now).toISOString()});
      expect(await counters()).toMatchObject({...technicalOnly,receipts:5,pages:5,observations:3});

      mode='new';
      now+=60_000;
      await db.query(`CREATE FUNCTION fixture_meta_rollback() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN RAISE EXCEPTION 'fixture rollback after receipt'; END $$`);
      await db.query('CREATE TRIGGER fixture_meta_rollback BEFORE INSERT ON sync_page_commit FOR EACH ROW EXECUTE FUNCTION fixture_meta_rollback()');
      await due();
      expect(await once()).toBe('persistence-failed');
      expect(await counters()).toMatchObject({...technicalOnly,receipts:5,pages:5,observations:3});
      await db.query('DROP TRIGGER fixture_meta_rollback ON sync_page_commit');
      await db.query('DROP FUNCTION fixture_meta_rollback()');
      await due();
      expect(await once()).toBe('complete');
      expect(await counters()).toMatchObject({...technicalOnly,receipts:6,pages:6,observations:4});

      let committed = 6;
      if (process.env.NS_EXTERNAL_META_PROCESS_VERIFICATION === 'true') {
        mode='process';
        const digestKeys = JSON.stringify([{workspaceId,activeKid:'fixture',
          keys:[{kid:'fixture',secretBase64:randomBytes(32).toString('base64')}]}]);
        const runProcess = () => promisify(execFile)(process.execPath,['scripts/meta-lead-schedule-fixture.mjs'],{
          timeout:6000,windowsHide:true,env:{...env,DATABASE_URL:undefined,NODE_ENV:'test',TEST_DATABASE_URL:env.DATABASE_URL,
            EXTERNAL_OAUTH_FIXTURE_JSON:JSON.stringify(config),META_LEAD_SCHEDULE_STREAM_ID:stream.id,
            META_LEAD_SCHEDULE_ACTOR_ID:ctx.userId,META_LEAD_SCHEDULE_CADENCE_MS:'100',
            META_LEAD_SCHEDULE_ENROLLMENT_TOKEN:grant.token,META_LEAD_SCHEDULE_RUN_MS:'750',
            CONTENT_DIGEST_KEYS_JSON:digestKeys},
        });
        for (let i=0;i<2;i++) {
          const {stdout} = await runProcess();
          expect(stdout.split(/\r?\n/u).filter(line=>line.length).map(line=>JSON.parse(line).status)).toContain('complete');
          const result = await counters();
          expect(result).toMatchObject({...technicalOnly,receipts:result.pages,observations:4});
          expect(result.pages).toBeGreaterThanOrEqual(committed+2);
          committed = result.pages;
        }
        console.log('Two standalone managed Meta scheduler processes completed recurring due runs with one pooled client each');
      }
      const unchanged = {...technicalOnly,receipts:committed,pages:committed,observations:4};
      mode='conflict';
      await due();
      expect(await once()).toBe('schema-poison');
      expect(await counters()).toMatchObject(unchanged);
      await fixture().store.control(workspaceId,stream.id,'resume',ctx.userId);
      mode='new';
      const whileFetching = async (change: () => Promise<unknown>,expected: string) => {
        await due();
        const inFetch=deferred(),release=deferred();
        hold=async()=>{inFetch.resolve();await release.promise;};
        const run=once();
        try {
          await Promise.race([inFetch.promise,run.then(status=>{throw Error(status);})]);
          await change();
        } finally { release.resolve();hold=undefined; }
        expect(await run).toBe(expected);
        expect(await counters()).toMatchObject(unchanged);
      };
      await whileFetching(async()=>{bearer=access();await custody().rotate(ctx,issued.credentialId,bearer,2);},'credential-changed');
      await whileFetching(()=>custody().revoke(ctx,issued.credentialId),'auth-revoked');
      const view = await intake().readMetaLeadQualification('Bearer '+grant.token,formId,'901001');
      expect(view.deliveries.map(delivery=>delivery.source)).toContain('SIGNED_WEBHOOK');
      expect(view.completeness).toBe('UNKNOWN');
      const listing = await intake().listMetaLeadQualifications('Bearer '+grant.token,formId);
      expect(JSON.stringify(listing)).toContain('901004');
      expect(JSON.stringify(listing)).not.toContain('901005');
      expect(JSON.stringify(await receiptFacts())).not.toContain('fixture-private-field');
      expect((await state())?.status).toBe('revoked');
    } finally {
      server.closeAllConnections();
      if(server.listening)await new Promise<void>(resolve=>server.close(()=>resolve()));
      await db.onModuleDestroy();
    }
  },30_000);
});
