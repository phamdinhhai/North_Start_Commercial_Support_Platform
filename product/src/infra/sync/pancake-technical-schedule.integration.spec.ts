import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { promisify } from 'node:util';
import { describe, expect, it, vi } from 'vitest';
import { decodePancakeSynthetic } from '../../adapters/pancake-synthetic/pancake-synthetic';
import { PancakeWebhookController } from '../../api/pancake-webhook.controller';
import { admitSyncObservation } from '../../application/durable-sync/admission';
import { createPancakeScheduledAcquisition } from '../../application/durable-sync/pancake-scheduled-acquisition';
import { receiptEnvelope } from '../../application/integration/hybrid-envelope';
import { IntegrationIntake } from '../../application/integration/intake';
import { OperatorSyncHealthQuery } from '../../application/operator-sync-health';
import { SyntheticProviderOAuthService } from '../../application/provider-credentials/synthetic-provider-oauth.service';
import { TestOnlyProviderCredentialStore } from '../../application/provider-credentials/test-only-credential-store';
import { LoopbackSyntheticOAuthExchange } from '../auth/loopback-synthetic-oauth-exchange';
import { PgFixtureCredentialPersistence } from '../auth/pg-fixture-credential-persistence';
import { PgIntegrationStore } from '../integration/pg-integration.store';
import { PgMembershipStore } from '../membership/pg-membership.store';
import { PgOperatorSyncHealthReader } from '../observability/pg-operator-sync-health.reader';
import { Migrator, loadMigrations } from '../postgres/migrator';
import { PostgresService } from '../postgres/postgres.service';
import { PgSourceIntegrationStore } from '../source-integration/pg-source-integration.store';
import { configurePancakeTechnicalScheduledFixture } from './pg-pancake-technical-scheduled-fixture';
import { PgSyncCheckpointStore } from './pg-sync-checkpoint.store';
import type { ScheduledPancakeHistory } from './pancake-http-sync';
import type { SyncPage } from '../../ports/durable-sync';

const suite = process.env.TEST_DATABASE_URL ? describe : describe.skip;
const access = () => 'oauth-fixture-' + randomBytes(32).toString('base64url');

suite('managed Pancake technical schedule and recovery', () => {
  it('fences exact stream purposes, continues with no seeds, and requires explicit versioned recovery', async () => {
    const workspaceId='fixture-pancake-technical-'+randomUUID(), pageId='fixture-page', conversationId='fixture-conversation';
    const refreshToken='oauth-fixture-refresh-'+randomBytes(32).toString('base64url');
    const env = { DEPLOYMENT_MODE:'test', EXTERNAL_OAUTH_FIXTURE_ENABLED:'true', PILOT_STORE_MODE:'postgres',
      DATABASE_URL:process.env.TEST_DATABASE_URL, EXTERNAL_OAUTH_FIXTURE_CUSTODY_KEY:randomBytes(32).toString('base64'),
      PANCAKE_SCHEDULE_FIXTURE_ENABLED:'true', PANCAKE_HTTP_SYNC_FIXTURE_ENABLED:'true',
      PANCAKE_TECHNICAL_SCHEDULE_FIXTURE_ENABLED:'true', AIL_RESEARCH_ENABLED:'true', HYBRID_FIXTURE_ENABLED:'true',
      AIL_SIGNING_SECRET:randomBytes(32).toString('hex'), AIL_SCOPE_ALLOWLIST:'' };
    const pool = () => new PostgresService({connectionString:env.DATABASE_URL,max:1,connectionTimeoutMillis:800});
    let db=pool();
    let bearer=access(), refreshes=0, reconnects=0, requests=0, multi=true;
    let whileFetching: (() => Promise<unknown>) | undefined;
    const before = '2026-12-02T00:00:00.000Z';
    const server=createServer(async(req,res)=>{
      try {
        const url=new URL(req.url??'/','http://127.0.0.1');
        const reply=(response:object)=>res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify(response));
        if(url.pathname==='/token'&&req.method==='POST'){
          const chunks:Buffer[]=[];
          for await(const chunk of req)chunks.push(chunk);
          const body=new URLSearchParams(Buffer.concat(chunks).toString());
          if(body.get('grant_type')==='refresh_token'&&body.get('refresh_token')===refreshToken)refreshes++;
          else if(body.get('grant_type')==='authorization_code'&&body.get('code')==='oauth-fixture-reconnect')reconnects++;
          else return res.writeHead(403).end();
          return reply({token_type:'Bearer',account_id:pageId,scope:'messages.read',access_token:bearer,refresh_token:refreshToken,expires_in:300});
        }
        if(req.method!=='GET'||url.pathname!==`/api/public_api/v1/pages/${pageId}/conversations/${conversationId}/messages`||
           req.headers.authorization!=='Bearer '+bearer||url.searchParams.has('page_access_token'))return res.writeHead(403).end();
        requests++;
        await whileFetching?.();
        const continued=url.searchParams.get('next_cursor')==='fixture-next';
        return reply({success:true,page_id:pageId,conversation_id:conversationId,next_cursor:multi&&!continued?'fixture-next':null,
          messages:['fixture-first',...(continued?['fixture-second']:[])].map(id=>({
            id,page_id:pageId,conversation_id:conversationId,observed_at:before,inserted_at:before,message:'fabricated-private-marker',
            type:'INBOX',has_phone:true,attachments:[{ url:'fabricated-private-attachment' }],
            original_message:'fabricated-private-original',
          }))});
      } catch { res.destroy(); }
    });
    try {
      await new Promise<void>(done=>server.listen(0,'127.0.0.1',done));
      const origin='http://127.0.0.1:'+(server.address() as AddressInfo).port;
      await new Migrator(db,loadMigrations()).up();
      await db.query('INSERT INTO workspace(id,name) VALUES($1,$1)',[workspaceId]);
      const member=await new PgMembershipStore(db).grant({workspaceId,issuer:'https://fixture.invalid',subject:'pancake-technical',baseRole:'admin'});
      const ctx={workspaceId,userId:member.userId,role:'admin' as const,isDemo:false};
      const source=await new PgSourceIntegrationStore(db).createConnection(ctx,{provider:'pancake',route:'pancake-synthetic',pageId});
      const scope={workspaceId,connectionId:source.id,accountId:pageId,pageId,providerSurface:'pancake-conversations' as const,
        target:{pageId,conversationId}};
      env.AIL_SCOPE_ALLOWLIST=JSON.stringify([scope]);
      const identity={workspaceId,connectionId:source.id,provider:'pancake' as const,accountId:pageId,scopes:['messages.read']};
      const config={authorizeUrl:origin+'/authorize',redirectUri:origin+'/callback',tokenUrl:origin+'/token',
        clientId:'oauth-fixture-pancake-technical',pancakeReadBaseUrl:origin+'/',connections:[identity]};
      const custody=()=>new TestOnlyProviderCredentialStore('test',true,new PgFixtureCredentialPersistence(db,env));
      const auth=()=>new SyntheticProviderOAuthService(config,custody(),new LoopbackSyntheticOAuthExchange(config),env);
      const intake=()=>new IntegrationIntake(new PgIntegrationStore(db),env);
      const issued=await custody().configure(ctx,{...identity,expiresAt:'2020-01-01T00:00:00.000Z'},access(),refreshToken);
      const grant=await intake().enrollAsPrincipal(ctx,{connectionId:source.id});
      const inbound=await intake().enrollAsPrincipal(ctx,{connectionId:source.id});
      const adapter=(binding=grant)=>configurePancakeTechnicalScheduledFixture(db,
        {id:binding.enrollmentId,scope:binding.scope,expiresAt:binding.expiresAt},ctx.userId,auth().managedReader!,
        {admit:admitSyncObservation,envelope:(e,u)=>receiptEnvelope(e,u,'official_api')},env);
      const native=()=>new PgSyncCheckpointStore(db,admitSyncObservation,async()=>{});
      const stream=await adapter().store.createStream(workspaceId,source.id);
      expect((await adapter().store.createStream(workspaceId,source.id)).id).toBe(stream.id);
      await expect(adapter(inbound).store.createStream(workspaceId,source.id)).rejects.toMatchObject({code:'SYNC_CONNECTION_BINDING_INVALID'});
      await expect(native().createStream(workspaceId,source.id)).rejects.toMatchObject({code:'SYNC_CONNECTION_BINDING_INVALID'});
      expect(await native().claimLease(workspaceId,stream.id,'fixture-native',500)).toBeNull();
      expect(await adapter(inbound).store.claimLease(workspaceId,stream.id,'fixture-other-grant',500)).toBeNull();
      const lease=await adapter().store.claimLease(workspaceId,stream.id,'fixture-isolation',2000);
      expect(lease).not.toBeNull();
      const page:SyncPage<ScheduledPancakeHistory>={pageKey:'fixture-cross-purpose',expectedVersion:0,expectedCursor:null,
        nextCursor:null,completed:true,observations:[]};
      await expect(adapter(inbound).store.commitPage(workspaceId,stream.id,lease!.token,page))
        .rejects.toMatchObject({code:'SYNC_CONNECTION_BINDING_INVALID'});
      await expect(adapter(inbound).store.control(workspaceId,stream.id,'pause',ctx.userId))
        .rejects.toMatchObject({code:'SYNC_CONNECTION_BINDING_INVALID'});
      await native().releaseLease(workspaceId,stream.id,lease!.token);
      expect(await adapter().store.claimLease(workspaceId,stream.id,'fixture-other',500)).toBeNull();
      await adapter().store.releaseLease(workspaceId,stream.id,lease!.token);
      await adapter().store.configureCadence(workspaceId,stream.id,100);
      const report=async()=>(await new OperatorSyncHealthQuery(new PgOperatorSyncHealthReader(db),native(),true).report(ctx)).items[0];
      const control=(action:'pause'|'resume'|'revoke'|'recover')=>
        new OperatorSyncHealthQuery(new PgOperatorSyncHealthReader(db),native(),true).command(ctx,stream.id,action);
      const due=()=>db.query("UPDATE sync_stream SET last_attempted_at=clock_timestamp()-interval '1 minute',next_retry_at=NULL WHERE id=$1",[stream.id]);
      const run=async()=>{
        const stop=new AbortController();
        let status='';
        const worker=createPancakeScheduledAcquisition([{streamId:stream.id,cadenceMs:5000,rescanCompleted:true,pancakeTechnical:adapter()}],undefined,env);
        await worker.run(stop.signal,50,value=>{status=value.status;stop.abort();});
        return status;
      };
      await control('pause');
      expect(await report()).toMatchObject({operatorControl:'resume',configuredCadenceMs:100,nextScheduledAt:null});
      expect(await run()).toBe('lease-unavailable');
      await control('resume');
      await due();
      const webhook=Buffer.from(JSON.stringify({synthetic:true,receiptId:'fixture-webhook-first',displayName:'Fixture',
        observedAt:before,payload:{page_id:pageId,event_type:'messaging',data:{conversation:{id:conversationId},
          message:{id:'fixture-first',page_id:pageId,conversation_id:conversationId,message:'fabricated-private-marker',inserted_at:before}}}}));
      const webhookKey=randomBytes(32).toString('hex');
      const signature='sha256='+createHmac('sha256',webhookKey).update(webhook).digest('hex');
      vi.stubEnv('DEPLOYMENT_MODE','test');
      vi.stubEnv('NODE_ENV','test');
      vi.stubEnv('PANCAKE_WEBHOOK_FIXTURE_ENABLED','true');
      vi.stubEnv('PANCAKE_WEBHOOK_FIXTURE_SECRET',webhookKey);
      try {
        const controller=new PancakeWebhookController(intake(),{decode:(_provider,body)=>decodePancakeSynthetic(body),example:()=>null});
        await controller.receive('Bearer '+inbound.token,signature,{enrollmentId:inbound.enrollmentId,
          captureId:'fixture-webhook-first',sequence:1,payloadBase64:webhook.toString('base64')});
      } finally { vi.unstubAllEnvs(); }
      expect(await run()).toBe('bounded');
      expect(refreshes).toBe(1);
      expect(await report()).toMatchObject({lastCommittedAt:expect.any(String),lastObservationCommittedAt:expect.any(String),
        nextScheduledAt:expect.any(String),nextRetryAt:null});
      await db.onModuleDestroy();
      db=pool();
      await due();
      expect(await run()).toBe('complete');
      multi=false;
      await due();
      expect(await run()).toBe('complete');
      const counts=async()=>(await db.query(`SELECT
        (SELECT count(*)::int FROM integration_receipt WHERE enrollment_id=$1) AS receipts,
        (SELECT count(*)::int FROM sync_page_commit WHERE stream_id=$2) AS pages,
        (SELECT count(*)::int FROM lead WHERE workspace_id=$3) AS leads,
        (SELECT count(*)::int FROM customer WHERE workspace_id=$3) AS customers,
        (SELECT count(*)::int FROM source_receipt WHERE workspace_id=$3) AS native_receipts,
        (SELECT count(*)::int FROM source_native_message WHERE workspace_id=$3) AS native_messages,
        (SELECT count(*)::int FROM commercial_envelope WHERE workspace_id=$3) AS envelopes,
        (SELECT count(*)::int FROM attention_obligation WHERE workspace_id=$3) AS attention,
        (SELECT count(*)::int FROM handoff WHERE workspace_id=$3) AS handoffs,
        (SELECT count(*)::int FROM pilot_work_item WHERE workspace_id=$3) AS work`,[grant.enrollmentId,stream.id,workspaceId])).rows[0];
      const empty={leads:0,customers:0,native_receipts:0,native_messages:0,envelopes:0,attention:0,handoffs:0,work:0};
      expect(await counts()).toEqual({...empty,receipts:3,pages:3});
      const {rows:[previous]}=await db.query<{page_key:string;observation:ScheduledPancakeHistory}>(`SELECT p.page_key,
        r.metadata->'observation' AS observation FROM sync_page_commit p JOIN integration_receipt r
          ON r.enrollment_id=$2 AND r.sequence=p.version
        WHERE p.stream_id=$1 AND p.version=3`,[stream.id,grant.enrollmentId]);
      const replayPage={...page,pageKey:previous.page_key,expectedVersion:3,
        observations:[{facts:previous.observation.facts,observedAt:previous.observation.observedAt}]};
      await due();
      const replayLease=await adapter().store.claimLease(workspaceId,stream.id,'fixture-replay',2000,100,true);
      expect(replayLease).not.toBeNull();
      const fence={credentialId:issued.credentialId,version:(await custody().inspect(ctx,issued.credentialId)).version};
      await expect(adapter(inbound).store.commitPage(workspaceId,stream.id,replayLease!.token,replayPage,true,fence))
        .rejects.toMatchObject({code:'SYNC_CONNECTION_BINDING_INVALID'});
      await expect(adapter().store.commitPage(workspaceId,stream.id,replayLease!.token,replayPage,true,fence))
        .resolves.toMatchObject({replay:true,version:3,accepted:0,duplicates:1});
      expect(await counts()).toEqual({...empty,receipts:3,pages:3});
      const reconciliation=await intake().reconcilePancakeMessageHistory('Bearer '+grant.token,true);
      expect(reconciliation).toMatchObject({completeness:'UNKNOWN',items:expect.arrayContaining([
        expect.objectContaining({identity:{pageId,conversationId,messageId:'fixture-first'},presence:'matched',status:'matched'}),
      ])});
      const history=reconciliation.items.find(item=>item.identity.messageId==='fixture-first')!.deliveries.filter(item=>item.delivery==='history');
      expect(history).toHaveLength(3);
      expect(await intake().resolvePancakeTechnicalReceipt('Bearer '+grant.token,{receiptId:history[0].receiptId,messageId:'fixture-first'}))
        .toMatchObject({receipt:{receiptId:history[0].receiptId,acquisition:'MANAGED_RECURRING_HISTORY'},
          qualificationFacts:{channel:'INBOX',phoneDetection:'DETECTED',attachmentMetadata:'PRESENT',originalTextAvailability:'PRESENT',
            provenance:{historyMetadata:'HISTORY_MESSAGE_FIELDS',acquisition:'MANAGED_RECURRING_HISTORY'}}});
      expect(JSON.stringify((await db.query('SELECT metadata FROM integration_receipt WHERE enrollment_id=ANY($1::uuid[])',
        [[grant.enrollmentId,inbound.enrollmentId]])).rows)).not.toMatch(/fabricated-private-(?:marker|original|attachment)/u);
      await db.query(`CREATE FUNCTION fixture_pancake_rollback() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN RAISE EXCEPTION 'fixture ledger failure'; END $$`);
      await db.query('CREATE TRIGGER fixture_pancake_rollback BEFORE INSERT ON sync_page_commit FOR EACH ROW EXECUTE FUNCTION fixture_pancake_rollback()');
      await due();
      expect(await run()).toBe('persistence-failed');
      expect(await counts()).toEqual({...empty,receipts:3,pages:3});
      await db.query('DROP TRIGGER fixture_pancake_rollback ON sync_page_commit');
      whileFetching=()=>db.query("UPDATE sync_stream SET lease_until=clock_timestamp()-interval '1 second' WHERE id=$1",[stream.id]);
      await due();
      expect(await run()).toBe('unavailable');
      expect(await counts()).toEqual({...empty,receipts:3,pages:3});
      whileFetching=()=>custody().revoke(ctx,issued.credentialId);
      await due();
      expect(await run()).toBe('auth-revoked');
      whileFetching=undefined;
      expect(await report()).toMatchObject({accessState:'RECONNECT_REQUIRED',operatorControl:null});
      await expect(control('recover')).rejects.toMatchObject({code:'CONTROL_UNAVAILABLE'});
      const oauth=auth();
      const revokedVersion=(await custody().inspect(ctx,issued.credentialId)).version;
      const reconnect=await oauth.start(ctx,source.id);
      bearer=access();
      const credential=await oauth.complete(ctx,{code:'oauth-fixture-reconnect',state:new URL(reconnect.authorizationUrl).searchParams.get('state')});
      expect(credential).toMatchObject({credentialId:issued.credentialId,version:revokedVersion+1});
      expect(reconnects).toBe(1);
      expect(await report()).toMatchObject({accessState:'RECOVERY_READY',operatorControl:'recover',nextScheduledAt:null});
      expect(await run()).toBe('lease-unavailable');
      await control('recover');
      await due();
      const stale=await adapter().store.claimLease(workspaceId,stream.id,'fixture-old-credential',2000,100,true);
      expect(stale).not.toBeNull();
      await expect(adapter().store.commitPage(workspaceId,stream.id,stale!.token,replayPage,true,fence))
        .rejects.toMatchObject({code:'SYNC_CREDENTIAL_CHANGED'});
      await adapter().store.releaseLease(workspaceId,stream.id,stale!.token);
      await due();
      expect(await run()).toBe('complete');
      expect(await counts()).toEqual({...empty,receipts:4,pages:4});
      let expectedRequests=7;
      if(process.env.NS_EXTERNAL_PANCAKE_PROCESS_VERIFICATION==='true'){
        await due();
        let processResult;
        try {
          processResult=await promisify(execFile)(process.execPath,['scripts/pancake-schedule-fixture.mjs'],{
          timeout:8000,windowsHide:true,env:{...env,DATABASE_URL:undefined,NODE_ENV:'test',TEST_DATABASE_URL:env.DATABASE_URL,
            EXTERNAL_OAUTH_FIXTURE_JSON:JSON.stringify(config),PANCAKE_SCHEDULE_RUN_MS:'450',
            PANCAKE_SCHEDULE_TARGETS_JSON:JSON.stringify([{workspaceId,connectionId:source.id,pageId,conversationId,streamId:stream.id,
              actorId:ctx.userId,cadenceMs:1000,rescanCompleted:true,technicalEnrollmentToken:grant.token}]),
            CONTENT_DIGEST_KEYS_JSON:JSON.stringify([{workspaceId,activeKid:'fixture',
              keys:[{kid:'fixture',secretBase64:randomBytes(32).toString('base64')}]}])},
          });
        } catch(error) {
          const failure=error as {stderr?:string};
          throw new Error(failure.stderr??String(error));
        }
        const {stdout}=processResult;
        expect(stdout).toContain('"status":"complete"');
        expect(await counts()).toEqual({...empty,receipts:5,pages:5});
        expect(await report()).toMatchObject({configuredCadenceMs:1000,operatorControl:'pause'});
        expectedRequests++;
        console.log('Standalone managed Pancake worker continued the no-seed stream with the reconnected credential');
      }
      await control('revoke');
      expect(await report()).toMatchObject({accessState:'ADMINISTRATIVELY_REVOKED',operatorControl:null,canRevoke:false});
      await expect(control('recover')).rejects.toMatchObject({code:'CONTROL_UNAVAILABLE'});
      expect(await run()).toBe('lease-unavailable');
      expect(requests).toBe(expectedRequests);
    } finally {
      server.closeAllConnections();
      await new Promise<void>(done=>server.close(()=>done()));
      await db.onModuleDestroy();
    }
  },30_000);
});
