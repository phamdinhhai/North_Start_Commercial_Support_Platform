import {beforeAll,afterAll,describe,expect,it,vi} from 'vitest';
import {randomBytes,randomUUID} from 'node:crypto';
import {createServer} from 'node:http';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {PostgresService,type SqlExecutor} from '../postgres/postgres.service';
import {decodePancakeSynthetic,PANCAKE_SYNTHETIC_FIXTURE} from '../../adapters/pancake-synthetic/pancake-synthetic';
import {TestOnlyProviderCredentialStore} from '../../application/provider-credentials/test-only-credential-store';
import {Migrator,loadMigrations} from '../postgres/migrator';
import {PgSourceIntegrationStore} from '../source-integration/pg-source-integration.store';
import {PgSyncCheckpointStore} from './pg-sync-checkpoint.store';
import {createPancakeHttpSyncRequest} from './pancake-http-sync';
import {createPancakeScheduledAcquisition} from '../../application/durable-sync/pancake-scheduled-acquisition';
import {admitSyncObservation} from '../../application/durable-sync/admission';
import {runDurableOfflineSync} from '../../application/durable-sync/offline-sync';
import {runPancakeFixtureSync,runPancakeSyntheticSync} from '../../application/durable-sync/pancake-fixture-sync';
import {SourceIntegrationError,type SourceObservation,type SourceProvider} from '../../ports/source-observation';
import type {SyncCommitAuthorization} from '../../ports/durable-sync';
const suite=process.env.TEST_DATABASE_URL?describe:describe.skip;
suite('R4.12 durable sync checkpoint and replay',()=>{
 let db:PostgresService,sync:PgSyncCheckpointStore,cid:string,streamId:string;const workspace='r412-sync-'+randomUUID();
 const ctx={workspaceId:workspace,userId:'sync-test',role:'admin' as const,isDemo:false};
 const observation=(receiptId:string,messageId:string):SourceObservation=>({schemaVersion:1,accountId:'sync-page',provider:'pancake',route:'pancake-synthetic',synthetic:true,sourceAuthority:'synthetic_fixture',verification:'UNVERIFIED',completeness:'UNKNOWN',receiptId,native:{system:'pancake',pageId:'sync-page',conversationId:'conversation',messageId,eventId:null,revision:null},observedAt:'2026-11-20T00:00:00Z',occurredAt:null,lifecycle:'upsert-observed',displayName:'Fabricated sync',rawPayload:{utterance:'Fabricated sync event '+messageId,speaker:'customer',original:{synthetic:true}}});
 beforeAll(async()=>{db=new PostgresService({connectionString:process.env.TEST_DATABASE_URL,max:4});await new Migrator(db,loadMigrations()).up();await db.query('INSERT INTO workspace(id,name) VALUES($1,$1)',[workspace]);const source=new PgSourceIntegrationStore(db);cid=(await source.createConnection(ctx,{provider:'pancake',route:'pancake-synthetic',pageId:'sync-page'})).id;sync=new PgSyncCheckpointStore(db,admitSyncObservation,async()=>{});streamId=(await sync.createStream(workspace,cid)).id;});
 afterAll(async()=>db?.onModuleDestroy());
 const fresh=async()=>{const c=await new PgSourceIntegrationStore(db).createConnection(ctx,{provider:'pancake',route:'pancake-synthetic',pageId:'sync-page'});return {connectionId:c.id,stream:(await sync.createStream(workspace,c.id))};};
 const pgPorts = (database: PostgresService) => ({
  checkpointStore: (authorize: SyncCommitAuthorization) => new PgSyncCheckpointStore(database, admitSyncObservation, authorize),
  getConnection: (workspaceId: string, connectionId: string) =>
   new PgSourceIntegrationStore(database).getConnection(workspaceId, connectionId),
 });

 it('schedules durable HTTP continuation, resumes after restart and fences concurrent workers', async () => {
  const pageId = 'fixture-scheduled-page';
  const conversationId = 'fixture-scheduled-conversation';
  const token = 'pancake-fixture-' + randomBytes(32).toString('hex');
  const {id: connectionId} = await new PgSourceIntegrationStore(db).createConnection(ctx,
   {provider:'pancake', route:'pancake-synthetic', pageId});
  const stream = await sync.createStream(workspace, connectionId);
  const credentials = new TestOnlyProviderCredentialStore('test', true);
  const {credentialId} = await credentials.configure(ctx, {workspaceId:workspace, connectionId, provider:'pancake',
   accountId:pageId, scopes:['messages.read']}, token);
  const principal = await credentials.issuePrincipal(ctx, credentialId);
  const requests: Array<string | null> = [];
  const server = createServer((request, response) => {
   const url = new URL(request.url ?? '/', 'http://127.0.0.1');
   if (request.method !== 'GET' || url.pathname !== `/api/public_api/v1/pages/${pageId}/conversations/${conversationId}/messages` ||
       url.searchParams.get('page_access_token') !== token) { response.writeHead(403).end(); return; }
   const cursor = url.searchParams.get('next_cursor');
   requests.push(cursor);
   if (requests.length === 2) { response.writeHead(429, {'retry-after':'1'}).end(); return; }
   response.writeHead(200, {'content-type':'application/json'}).end(JSON.stringify({
    success:true, page_id:pageId, conversation_id:conversationId, next_cursor:cursor === null ? 'next' : null,
    messages:(cursor === null ? ['fixture-scheduled-one', ...(requests.length > 3 ? ['fixture-scheduled-new'] : [])]
     : ['fixture-scheduled-two']).map(id => ({id, page_id:pageId,
     conversation_id:conversationId, message:'Fabricated inquiry', type:'INBOX', observed_at:
       requests.length > 3 ? '2026-12-02T01:00:00Z' : '2026-12-02T00:00:00Z',
     inserted_at:'2026-12-02T00:00:00Z'})),
   }));
  });
  await new Promise<void>(resolve => { server.listen(0, '127.0.0.1', resolve); });
  const restarted = new PostgresService({connectionString:process.env.TEST_DATABASE_URL, max:4});
  const first = new AbortController();
  const replicas = new AbortController();
  const runs: Promise<void>[] = [];
  try {
   const address = server.address();
   if (!address || typeof address === 'string') throw new Error('fixture unavailable');
   const env = { DEPLOYMENT_MODE:'test', PANCAKE_HTTP_SYNC_FIXTURE_ENABLED:'true', PANCAKE_SCHEDULE_FIXTURE_ENABLED:'true' };
   const request = createPancakeHttpSyncRequest(principal, {
    baseUrl:`http://127.0.0.1:${address.port}`, workspaceId:workspace, connectionId, pageId, conversationId,
   }, credentials, decodePancakeSynthetic, env);
   const target = { streamId:stream.id, principal, request, cadenceMs:700 };
   const scheduler = (database: PostgresService) =>
    createPancakeScheduledAcquisition([target], {...pgPorts(database), credentials}, env);
   expect(() => createPancakeScheduledAcquisition([target], {...pgPorts(db), credentials},
    {...env, DEPLOYMENT_MODE:'production'})).toThrow('PANCAKE_SCHEDULE_FIXTURE_DISABLED');
   runs.push(scheduler(db).run(first.signal, 50, outcome => {
    if (outcome.status === 'bounded') first.abort();
   }));
   await vi.waitFor(() => expect(first.signal.aborted).toBe(true), {timeout:3_000});
   await runs[0];
   expect(requests).toEqual([null]);
   expect(await sync.getStream(workspace,stream.id)).toMatchObject({cursorVersion:1,completed:false});

   const statuses: string[] = [];
   for (const database of [restarted, db]) {
    runs.push(scheduler(database).run(replicas.signal, 50, outcome => { statuses.push(outcome.status); }));
   }
   await vi.waitFor(() => expect(statuses).toContain('lease-unavailable'));
   await vi.waitFor(() => expect(statuses).toContain('rate-limited'), {timeout:3_000});
   const backoff = await sync.getStream(workspace,stream.id);
   expect(backoff).toMatchObject({cursorVersion:1,retryCount:1,failureCode:'RATE_LIMITED'});
   expect(backoff?.nextRetryAt).toBeTruthy();
   await vi.waitFor(() => expect(statuses).toContain('complete'), {timeout:3_000});
   const finished = new AbortController();
   await scheduler(restarted).run(finished.signal, 50, outcome => {
    finished.abort();
    expect(outcome.status).toBe('complete');
   });
   replicas.abort();
   await Promise.all(runs);
   expect(requests).toEqual([null,'next','next']);
   expect(await sync.getStream(workspace,stream.id)).toMatchObject({cursorVersion:2,completed:true,retryCount:0});
   const receipts = await db.query('SELECT 1 FROM source_receipt WHERE workspace_id=$1 AND connection_id=$2', [workspace,connectionId]);
   expect(receipts.rowCount).toBe(2);
   const recurring = new AbortController();
   runs.push(createPancakeScheduledAcquisition([{ ...target, rescanCompleted: true }],
    {...pgPorts(restarted), credentials}, env).run(recurring.signal, 50, outcome => {
     if (outcome.status === 'complete') recurring.abort();
    }));
   try {
    await vi.waitFor(() => expect(recurring.signal.aborted).toBe(true), {timeout:3_000});
   } finally { recurring.abort(); }
   await runs.at(-1);
   expect(requests).toEqual([null,'next','next',null,'next']);
   expect(await sync.getStream(workspace,stream.id)).toMatchObject({cursorVersion:4,completed:true});
   const rescans = await db.query('SELECT accepted_count,duplicate_count FROM sync_page_commit WHERE stream_id=$1 AND version>2 ORDER BY version', [stream.id]);
   expect(rescans.rows).toEqual([{accepted_count:1,duplicate_count:1},{accepted_count:0,duplicate_count:1}]);
   const times = await db.query(`SELECT message_id, observation->>'observedAt' AS observed FROM source_receipt
     WHERE workspace_id=$1 AND connection_id=$2 ORDER BY message_id`, [workspace,connectionId]);
   expect(times.rows).toEqual([
    {message_id:'fixture-scheduled-new',observed:'2026-12-02T01:00:00Z'},
    {message_id:'fixture-scheduled-one',observed:'2026-12-02T00:00:00Z'},
    {message_id:'fixture-scheduled-two',observed:'2026-12-02T00:00:00Z'},
   ]);
  } finally {
   first.abort();
   replicas.abort();
   await Promise.allSettled(runs);
   server.closeAllConnections();
   await new Promise<void>(resolve => { server.close(() => resolve()); });
   await restarted.onModuleDestroy();
  }
 }, 12_000);

 it('resumes authorized Pancake HTTP pages across worker restart, rate limit and empty continuation', async () => {
  const pageId = 'fixture-sync-page';
  const conversationId = 'fixture-conversation';
  const token = 'pancake-fixture-' + randomBytes(32).toString('hex');
  const source = new PgSourceIntegrationStore(db);
  const {id: connectionId} = await source.createConnection(ctx, {provider:'pancake', route:'pancake-synthetic', pageId});
  const credentials = new TestOnlyProviderCredentialStore('test', true);
  const {credentialId} = await credentials.configure(ctx, {workspaceId:workspace, connectionId, provider:'pancake',
   accountId:pageId, scopes:['messages.read']}, token);
  const principal = await credentials.issuePrincipal(ctx, credentialId);
  const requests: Array<string | null> = [];
  const message = {
   id: 'fixture-message-one', page_id: pageId, conversation_id: conversationId, message: 'Fabricated inquiry',
   type: 'INBOX', observed_at: '2026-12-02T00:00:00Z', inserted_at: '2026-12-02T00:00:00Z',
  };
  let rateLimit = true;
  let echoToken = false;
  let beforeResponse: (() => Promise<void>) | undefined;
  const server = createServer((request, response) => {
   const url = new URL(request.url ?? '/', 'http://127.0.0.1');
   if (request.method !== 'GET' || url.pathname !== `/api/public_api/v1/pages/${pageId}/conversations/${conversationId}/messages`
       || url.searchParams.get('page_access_token') !== token) { response.writeHead(403).end(); return; }
   const cursor = url.searchParams.get('next_cursor');
   requests.push(cursor);
   if (cursor === 'first' && rateLimit) { response.writeHead(429, {'retry-after':'10'}).end(); return; }
   const messages = cursor === 'first' ? [] : cursor === null ? [message] : [message, {...message, id:'fixture-message-two'}];
   const next_cursor = cursor === null ? 'first' : cursor === 'first' ? 'second' : null;
   const data = JSON.stringify({
    success:true, page_id:pageId, conversation_id:conversationId, messages, next_cursor:echoToken ? token : next_cursor,
   });
   void Promise.resolve().then(() => beforeResponse?.()).then(
    () => { response.writeHead(200, {'content-type':'application/json'}).end(data); },
    () => { response.writeHead(500).end(); },
   );
  });
  await new Promise<void>(resolve => { server.listen(0, '127.0.0.1', resolve); });
  const restarted = new PostgresService({connectionString:process.env.TEST_DATABASE_URL, max:4});
  try {
   const address = server.address();
   if (!address || typeof address === 'string') throw new Error('Loopback simulator unavailable');
   const target = {baseUrl:`http://127.0.0.1:${address.port}`, workspaceId:workspace, connectionId, pageId, conversationId};
   const options = {maxPages:1, maxItems:10, requestTimeoutMs:1000, leaseMs:5000};
   const env = {DEPLOYMENT_MODE:'test', PANCAKE_HTTP_SYNC_FIXTURE_ENABLED:'true'};
   const stream = await sync.createStream(workspace, connectionId);
   expect(() => createPancakeHttpSyncRequest(principal, target, credentials, decodePancakeSynthetic, {...env, NODE_ENV:'production'}))
    .toThrow('PANCAKE_HTTP_SYNC_FIXTURE_DISABLED');
   expect(() => createPancakeHttpSyncRequest(principal, {...target, workspaceId:'foreign'}, credentials, decodePancakeSynthetic, env))
    .toThrow('SYNC_CONNECTION_BINDING_INVALID');
   const readPage = createPancakeHttpSyncRequest(principal, target, credentials, decodePancakeSynthetic, env);
   const run = (database: PostgresService, owner: string) =>
    runPancakeSyntheticSync(principal, owner, options, {...pgPorts(database), credentials}, readPage);
   await expect(run(db, 'initial')).resolves.toMatchObject({status:'bounded', pages:1, items:1});
   await expect(run(restarted, 'restart')).resolves.toMatchObject({status:'rate-limited', pages:0, items:0});
   await expect(run(restarted, 'early-retry')).resolves.toMatchObject({status:'lease-unavailable', pages:0});
   expect(await sync.getStream(workspace, stream.id)).toMatchObject({pageCount:1, cursorVersion:1, failureCode:'RATE_LIMITED'});
   rateLimit = false;
   await db.query("UPDATE sync_stream SET next_retry_at=clock_timestamp()-interval '1 second' WHERE id=$1", [stream.id]);
   await expect(run(restarted, 'resumed')).resolves.toMatchObject({status:'bounded', pages:1, items:0});
   await expect(run(restarted, 'terminal')).resolves.toMatchObject({status:'complete', pages:1, items:2, cursor:null});
   await expect(run(restarted, 'duplicate-job')).resolves.toMatchObject({status:'complete', pages:0});
   expect(requests).toEqual([null, 'first', 'first', 'second']);
   expect(await sync.getStream(workspace, stream.id)).toMatchObject({pageCount:3, cursorVersion:3, completed:true});
   const {rows} = await db.query<{observation: {completeness: string}}>(
    'SELECT observation FROM source_receipt WHERE workspace_id=$1 AND connection_id=$2', [workspace, connectionId]);
   expect(rows).toHaveLength(2);
   expect(rows.every(row => row.observation.completeness === 'UNKNOWN')).toBe(true);
   expect(JSON.stringify(rows)).not.toContain(token);

   const freshConnection = await source.createConnection(ctx, {provider:'pancake', route:'pancake-synthetic', pageId});
   const freshCredential = await credentials.configure(ctx, {workspaceId:workspace, connectionId:freshConnection.id,
    provider:'pancake', accountId:pageId, scopes:['messages.read']}, token);
   const freshPrincipal = await credentials.issuePrincipal(ctx, freshCredential.credentialId);
   const freshStream = await sync.createStream(workspace, freshConnection.id);
   beforeResponse = async () => { await credentials.revoke(ctx, freshCredential.credentialId); };
   const freshRead = createPancakeHttpSyncRequest(freshPrincipal, {...target, connectionId:freshConnection.id},
    credentials, decodePancakeSynthetic, env);
   await expect(runPancakeSyntheticSync(freshPrincipal, 'revoke-mid-read', options,
    {...pgPorts(restarted), credentials}, freshRead)).resolves.toMatchObject({status:'auth-revoked', pages:0});
   expect(await sync.getStream(workspace, freshStream.id)).toMatchObject({cursorVersion:0, pageCount:0});
   expect((await db.query('SELECT 1 FROM source_receipt WHERE workspace_id=$1 AND connection_id=$2',
    [workspace, freshConnection.id])).rowCount).toBe(0);

   const echoConnection = await source.createConnection(ctx, {provider:'pancake', route:'pancake-synthetic', pageId});
   const echoCredential = await credentials.configure(ctx, {workspaceId:workspace, connectionId:echoConnection.id,
    provider:'pancake', accountId:pageId, scopes:['messages.read']}, token);
   const echoPrincipal = await credentials.issuePrincipal(ctx, echoCredential.credentialId);
   const echoStream = await sync.createStream(workspace, echoConnection.id);
   const echoRead = createPancakeHttpSyncRequest(echoPrincipal, {...target, connectionId:echoConnection.id},
    credentials, decodePancakeSynthetic, env);
   beforeResponse = undefined;
   echoToken = true;
   await expect(runPancakeSyntheticSync(echoPrincipal, 'credential-echo', options,
    {...pgPorts(restarted), credentials}, echoRead)).resolves.toMatchObject({status:'schema-poison', pages:0});
   expect(await sync.getStream(workspace, echoStream.id)).toMatchObject({cursor:null, pageCount:0});
  } finally {
   server.closeAllConnections();
   await new Promise<void>(resolve => { server.close(() => resolve()); });
   await restarted.onModuleDestroy();
  }
 });

 it('resumes a Pancake RECORD/STATE batch after a rolled back write and a fresh worker', async () => {
  const f = await fresh();
  const credentials = new TestOnlyProviderCredentialStore('test', true);
  const configured = await credentials.configure(ctx, {
   workspaceId: workspace, connectionId: f.connectionId, provider: 'pancake', accountId: 'sync-page', scopes: ['messages.read'],
  }, randomBytes(48).toString('base64'));
  const principal = await credentials.issuePrincipal(ctx, configured.credentialId);
  // Serialized via upstream airbyte-protocol-models 0.18.0 (MIT).
  const frames = readFileSync(join(__dirname, 'airbyte-pancake-fixture.ndjson'), 'utf8').trimEnd().split(/\r?\n/u);
  const observedCursors: (string | null)[] = [];
  const readPage = async (cursor: string | null) => {
   observedCursors.push(cursor);
   return { status: 'frames' as const, ndjson: (cursor === null ? frames.slice(0, 2) : frames.slice(2)).join('\n') };
  };
  const decoder = { decode: (_: SourceProvider, value: unknown) => decodePancakeSynthetic(value), example: () => PANCAKE_SYNTHETIC_FIXTURE };
  const opts = { maxPages: 1, maxItems: 10, requestTimeoutMs: 1000, leaseMs: 5000 };
  const ports = { ...pgPorts(db), credentials, decoder, readPage };
  expect(await runPancakeFixtureSync(principal, 'initial', opts, ports)).toMatchObject({
   status: 'bounded', cursor: 'incremental-2', pages: 1, items: 1,
  });

  const transaction = db.withTransaction.bind(db);
  const intercept = vi.spyOn(db, 'withTransaction').mockImplementation(callback => transaction(async tx => {
   const query: SqlExecutor['query'] = (sql, args) => {
    if (sql.includes("'sync.page.committed'")) throw new Error('injected page commit audit failure');
    return tx.query(sql, args);
   };
   return callback({ query });
  }));
  try {
   expect(await runPancakeFixtureSync(principal, 'failed-write', opts, ports)).toMatchObject({
    status: 'persistence-failed', cursor: 'incremental-2', pages: 0, items: 0,
   });
  } finally {
   intercept.mockRestore();
  }
  expect(await sync.getStream(workspace, f.stream.id)).toMatchObject({
   cursor: 'incremental-2', cursorVersion: 1, pageCount: 1, failureCode: 'DATABASE_UNAVAILABLE',
  });
  const receipts = () => db.query('SELECT receipt_id FROM source_receipt WHERE connection_id=$1 ORDER BY receipt_id', [f.connectionId]);
  expect((await receipts()).rows.map(row => row.receipt_id)).toEqual(['protocol-receipt-1']);
  expect((await db.query('SELECT version FROM sync_page_commit WHERE stream_id=$1', [f.stream.id])).rows).toEqual([{ version: 1 }]);
  await db.query("UPDATE sync_stream SET next_retry_at=clock_timestamp()-interval '1 second' WHERE id=$1", [f.stream.id]);
  const restarted = new PostgresService({ connectionString: process.env.TEST_DATABASE_URL, max: 1 });
  try {
   expect(await runPancakeFixtureSync(principal, 'fresh-worker', opts, { ...ports, ...pgPorts(restarted) })).toMatchObject({
    status: 'complete', cursor: null, pages: 1, items: 1,
   });
  } finally {
   await restarted.onModuleDestroy();
  }
  expect(observedCursors).toEqual([null, 'incremental-2', 'incremental-2']);
  expect(await sync.getStream(workspace, f.stream.id)).toMatchObject({
   cursor: null, cursorVersion: 2, pageCount: 2, completed: true, failureCode: null,
  });
  expect((await receipts()).rows.map(row => row.receipt_id)).toEqual(['protocol-receipt-1', 'protocol-receipt-2']);
  await expect(runPancakeFixtureSync(principal, 'after-terminal-state', opts, ports)).resolves
   .toMatchObject({status:'complete',pages:0,items:0});
  expect(observedCursors).toEqual([null, 'incremental-2', 'incremental-2']);
 });

 it('rejects foreign Pancake records and principal revocation before committing a received STATE', async () => {
  const credentials = new TestOnlyProviderCredentialStore('test', true);
  const opts = { maxPages: 1, maxItems: 10, requestTimeoutMs: 1000, leaseMs: 5000 };
  const fixture = PANCAKE_SYNTHETIC_FIXTURE;
  const decoder = { decode: (_: SourceProvider, value: unknown) => decodePancakeSynthetic(value), example: () => fixture };
  const state = { type: 'STATE', state: { type: 'STREAM', stream: {
   stream_descriptor: { name: 'pancake_conversation_messages' }, stream_state: { cursor: null, completed: true },
  } } };
  for (const scenario of ['foreign-record', 'revoked'] as const) {
   const f = await fresh();
   const configured = await credentials.configure(ctx, {
    workspaceId: workspace, connectionId: f.connectionId, provider: 'pancake', accountId: 'sync-page', scopes: ['messages.read'],
   }, randomBytes(48).toString('base64'));
   const principal = await credentials.issuePrincipal(ctx, configured.credentialId);
   const readPage = async () => {
    if (scenario === 'revoked') await credentials.revoke(ctx, configured.credentialId);
    const messages = scenario === 'revoked' ? [state] : [
     { type: 'RECORD', record: { stream: 'pancake_conversation_messages', emitted_at: 0, data: fixture } }, state,
    ];
    return { status: 'frames' as const, ndjson: messages.map(frame => JSON.stringify(frame)).join('\n') };
   };
   await expect(runPancakeFixtureSync(principal, 'scope-check', opts, { ...pgPorts(db), credentials, decoder, readPage }))
    .resolves.toMatchObject({ status: scenario === 'revoked' ? 'auth-revoked' : 'schema-poison', cursor: null, pages: 0 });
   expect(await sync.getStream(workspace, f.stream.id)).toMatchObject({ cursor: null, cursorVersion: 0, pageCount: 0, completed: false });
  }
 });
 it('commits source receipts and opaque checkpoint atomically, then replays page idempotently',async()=>{const lease=await sync.claimLease(workspace,streamId,'worker-a',5000);expect(lease).not.toBeNull();const page={pageKey:'page-1',expectedVersion:0,expectedCursor:null,nextCursor:'opaque-1',completed:false,observations:[observation('receipt-1','message-1'),observation('receipt-2','message-2')]};const result=await sync.commitPage(workspace,streamId,lease!.token,page);expect(result).toMatchObject({accepted:2,duplicates:0,cursor:'opaque-1',version:1,replay:false});const stream=await sync.getStream(workspace,streamId);expect(stream).toMatchObject({cursor:'opaque-1',cursorVersion:1,pageCount:1,gapStatus:'NONE'});const replay=await sync.claimLease(workspace,streamId,'worker-a',5000);const again=await sync.commitPage(workspace,streamId,replay!.token,{...page,expectedVersion:1,expectedCursor:'opaque-1'});expect(again).toMatchObject({accepted:2,replay:true,version:1});expect((await db.query('SELECT count(*)::int n FROM source_receipt WHERE workspace_id=$1 AND connection_id=$2',[workspace,cid])).rows[0].n).toBe(2);await sync.releaseLease(workspace,streamId,replay!.token);});
 it('rolls back page and checkpoint when source processing fails',async()=>{const lease=await sync.claimLease(workspace,streamId,'worker-b',5000);const before=await sync.getStream(workspace,streamId);const bad=observation('receipt-bad','message-bad');const colliding={...bad,rawPayload:{...bad.rawPayload,utterance:'different meaning'}};await expect(sync.commitPage(workspace,streamId,lease!.token,{pageKey:'page-2',expectedVersion:before!.cursorVersion,expectedCursor:before!.cursor,nextCursor:'opaque-2',completed:false,observations:[bad,colliding]})).rejects.toMatchObject({code:'RECEIPT_COLLISION'});expect(await sync.getStream(workspace,streamId)).toMatchObject({cursor:before!.cursor,cursorVersion:before!.cursorVersion,pageCount:1});expect((await db.query('SELECT count(*)::int n FROM source_receipt WHERE workspace_id=$1 AND receipt_id=$2',[workspace,'receipt-bad'])).rows[0].n).toBe(0);await sync.releaseLease(workspace,streamId,lease!.token);});
 it('fences workers, revocation and malformed pages',async()=>{const first=await sync.claimLease(workspace,streamId,'worker-c',5000);expect(await sync.claimLease(workspace,streamId,'worker-d',5000)).toBeNull();await sync.control(workspace,streamId,'revoke','operator');expect(await sync.getStream(workspace,streamId)).toMatchObject({status:'revoked',failureCode:'AUTH_REVOKED'});await expect(sync.commitPage(workspace,streamId,first!.token,{pageKey:'page-x',expectedVersion:1,expectedCursor:'opaque-1',nextCursor:null,completed:true,observations:[]})).rejects.toMatchObject({code:'SYNC_STREAM_NOT_ACTIVE'});});
 it('restarts after two committed pages and never regresses checkpoint on old-page replay',async()=>{
  const f=await fresh(),lease=await sync.claimLease(workspace,f.stream.id,'before-crash',5000);
  const first={pageKey:randomUUID(),expectedVersion:0,expectedCursor:null,nextCursor:'opaque-a',completed:false,observations:[observation(randomUUID(),randomUUID())]};
  await sync.commitPage(workspace,f.stream.id,lease!.token,first);
  const next=await sync.claimLease(workspace,f.stream.id,'before-crash',5000);
  await sync.commitPage(workspace,f.stream.id,next!.token,{pageKey:randomUUID(),expectedVersion:1,expectedCursor:'opaque-a',nextCursor:'opaque-b',completed:false,observations:[observation(randomUUID(),randomUUID())]});
  const restartedDb=new PostgresService({connectionString:process.env.TEST_DATABASE_URL,max:1}),restarted=new PgSyncCheckpointStore(restartedDb,admitSyncObservation,async()=>{});
  try{
   const state=await restarted.getStream(workspace,f.stream.id);expect(state).toMatchObject({cursor:'opaque-b',cursorVersion:2,pageCount:2});
   const retry=await restarted.claimLease(workspace,f.stream.id,'after-crash',5000);
   expect(await restarted.commitPage(workspace,f.stream.id,retry!.token,{...first,expectedVersion:2,expectedCursor:'opaque-b'})).toMatchObject({replay:true,cursor:'opaque-b',version:2});
   await restarted.releaseLease(workspace,f.stream.id,retry!.token);
   const last=await restarted.claimLease(workspace,f.stream.id,'after-crash',5000);
   await restarted.commitPage(workspace,f.stream.id,last!.token,{pageKey:randomUUID(),expectedVersion:2,expectedCursor:'opaque-b',nextCursor:null,completed:true,observations:[]});
   expect(await restarted.getStream(workspace,f.stream.id)).toMatchObject({completed:true,cursor:null,cursorVersion:3});
  }finally{await restartedDb.onModuleDestroy();}
 });
 it('fences expired lease, rejects cursor loops and requires current service authorization',async()=>{
  const f=await fresh(),old=await sync.claimLease(workspace,f.stream.id,'old-worker',5000);
  await db.query("UPDATE sync_stream SET lease_until=now()-interval '1 second' WHERE id=$1",[f.stream.id]);
  const current=await sync.claimLease(workspace,f.stream.id,'new-worker',5000),page={pageKey:randomUUID(),expectedVersion:0,expectedCursor:null,nextCursor:'next',completed:false,observations:[observation(randomUUID(),randomUUID())]};
  await expect(sync.commitPage(workspace,f.stream.id,old!.token,page)).rejects.toMatchObject({code:'SYNC_LEASE_LOST'});
  const denied=new PgSyncCheckpointStore(db,admitSyncObservation,async()=>{throw new SourceIntegrationError('CREDENTIAL_REVOKED',403);});
  await expect(denied.commitPage(workspace,f.stream.id,current!.token,page)).rejects.toMatchObject({code:'CREDENTIAL_REVOKED'});
  expect(await sync.getStream(workspace,f.stream.id)).toMatchObject({cursorVersion:0});
  await sync.commitPage(workspace,f.stream.id,current!.token,page);
  const lease=await sync.claimLease(workspace,f.stream.id,'new-worker',5000);
  await expect(sync.commitPage(workspace,f.stream.id,lease!.token,{...page,pageKey:randomUUID(),expectedVersion:1,expectedCursor:'next'})).rejects.toMatchObject({code:'SYNC_CURSOR_LOOP'});
  await sync.releaseLease(workspace,f.stream.id,lease!.token);
 });
 it('checks source connection revocation and tenant before accepting receipts',async()=>{
  const f=await fresh(),lease=await sync.claimLease(workspace,f.stream.id,'worker',5000);
  await new PgSourceIntegrationStore(db).revokeConnection(ctx,f.connectionId);
  await expect(sync.commitPage(workspace,f.stream.id,lease!.token,{pageKey:randomUUID(),expectedVersion:0,expectedCursor:null,nextCursor:null,completed:true,observations:[]})).rejects.toMatchObject({code:'CONNECTION_REVOKED'});
  expect(await sync.claimLease(workspace,f.stream.id,'next-worker',5000)).toBeNull();
  expect(await sync.getStream('foreign',f.stream.id)).toBeNull();
  await expect(sync.createStream('foreign',f.connectionId)).rejects.toMatchObject({code:'SYNC_CONNECTION_NOT_FOUND'});
 });
 it('runs bounded polling outside transactions and resumes with a fresh worker after two pages',async()=>{
  const f=await fresh(),requests:(string|null)[]=[],connection={mode:'offline-synthetic' as const,connectionId:f.connectionId,provider:'pancake' as const,accountId:'sync-page'};
  const request=async(cursor:string|null)=>{
   requests.push(cursor);expect(db.getPool().idleCount).toBe(db.getPool().totalCount);
   const n=cursor===null?1:cursor==='opaque-poll-1'?2:3;
   return {status:'page' as const,page:{pageKey:'poll-page-'+n,nextCursor:n===3?null:'opaque-poll-'+n,completed:n===3,observations:[observation('poll-'+n,'poll-message-'+n)]}};
  };
  expect(await runDurableOfflineSync(connection,workspace,f.stream.id,'worker-first',{maxPages:2,maxItems:10,requestTimeoutMs:100,leaseMs:5000,authorizeFetch:async()=>{}},request,sync)).toMatchObject({status:'bounded',cursor:'opaque-poll-2',pages:2,items:2});
  expect(await runDurableOfflineSync(connection,workspace,f.stream.id,'worker-restarted',{maxPages:2,maxItems:10,requestTimeoutMs:100,leaseMs:5000,authorizeFetch:async()=>{}},request,new PgSyncCheckpointStore(db,admitSyncObservation,async()=>{}))).toMatchObject({status:'complete',cursor:null,pages:1,items:1});
  expect(requests).toEqual([null,'opaque-poll-1','opaque-poll-2']);
  expect(await sync.getStream(workspace,f.stream.id)).toMatchObject({completed:true,pageCount:3,cursorVersion:3});
  const leads=await db.query('SELECT owner_user_id FROM lead WHERE workspace_id=$1 AND id IN (SELECT lead_id FROM source_receipt WHERE connection_id=$2)',[workspace,f.connectionId]);
  expect(leads.rows).toHaveLength(3);expect(leads.rows.every(r=>r.owner_user_id===null)).toBe(true);
 });
 it('persists retry eligibility and explicit gaps while refusing malformed checkpoint pages',async()=>{
  const f=await fresh(),lease=await sync.claimLease(workspace,f.stream.id,'failure-worker',5000);
  await expect(sync.commitPage(workspace,f.stream.id,lease!.token,{pageKey:'bad',expectedCursor:null,expectedVersion:0,nextCursor:'not-terminal',completed:true,observations:[]})).rejects.toMatchObject({code:'SYNC_PAGE_INVALID'});
  const retryAt=new Date(Date.now()+60000).toISOString();
  await sync.recordFailure(workspace,f.stream.id,lease!.token,'RATE_LIMITED',retryAt);await sync.releaseLease(workspace,f.stream.id,lease!.token);
  expect(await sync.getStream(workspace,f.stream.id)).toMatchObject({status:'degraded',retryCount:1,failureCode:'RATE_LIMITED',nextRetryAt:retryAt,cursorVersion:0,pageCount:0});
  expect(await sync.claimLease(workspace,f.stream.id,'too-early',5000)).toBeNull();
  // Advance only disposable operational retry time to emulate a later worker invocation.
  await db.query("UPDATE sync_stream SET next_retry_at=clock_timestamp()-interval '1 second' WHERE id=$1",[f.stream.id]);
  const next=await sync.claimLease(workspace,f.stream.id,'gap-worker',5000);expect(next).not.toBeNull();
  await sync.recordFailure(workspace,f.stream.id,next!.token,'GAP_DETECTED',null);
  expect(await sync.getStream(workspace,f.stream.id)).toMatchObject({status:'blocked',gapStatus:'DETECTED',retryCount:2,cursorVersion:0});
  await sync.releaseLease(workspace,f.stream.id,next!.token);expect(await sync.claimLease(workspace,f.stream.id,'blocked-worker',5000)).toBeNull();
 });
});
