import {beforeAll,afterAll,describe,it,expect,vi} from 'vitest';
import {randomBytes,randomUUID} from 'node:crypto';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { decodePancakeSynthetic, PANCAKE_SYNTHETIC_FIXTURE } from '../../adapters/pancake-synthetic/pancake-synthetic';
import { SourceIntegrationController } from '../../api/source-integration.controller';
import { GovernedActionService } from '../../application/governed-action/governed-action.service';
import { SourceFixtureIntake } from '../../application/source-integration/fixture-intake';
import { SourceGovernedProposalService } from '../../application/source-integration/source-governed-proposal';
import { SourceIntegrationService } from '../../application/source-integration/source-integration.service';
import { AUTH_CONTEXT_RESOLVER } from '../../ports/auth';
import { SOURCE_SYNTHETIC_MODE } from '../../ports/source-fixture-decoder';
import { PgActionStore } from '../governed-action/pg-action.store';
import { createSyntheticActionPorts } from '../governed-action/synthetic-runtime';
import {PostgresService} from '../postgres/postgres.service';
import {Migrator,loadMigrations} from '../postgres/migrator';
import {PgSourceIntegrationStore} from './pg-source-integration.store';
import {PgCredentialBroker} from '../integration/pg-credential-broker';
import {PgMembershipStore} from '../membership/pg-membership.store';
import {installContentDigester} from '../../ports/content-digester-runtime';
import {configuredContentDigester} from '../crypto/configured-content-digester';
import type {AuthContext} from '../../ports/auth';
import type {SourceObservation,SourceProvider} from '../../ports/source-observation';
const suite=process.env.TEST_DATABASE_URL?describe:describe.skip;
suite('durable synthetic source evidence',()=>{
  let db:PostgresService,s:PgSourceIntegrationStore;
  const ctx:AuthContext={workspaceId:`source-${randomUUID()}`,userId:'synthetic-admin',role:'admin',isDemo:false};
  const o=(changes:Partial<SourceObservation>={}):SourceObservation=>({schemaVersion:1,accountId:'p',provider:'pancake',route:'pancake-synthetic',synthetic:true,sourceAuthority:'synthetic_fixture',completeness:'UNKNOWN',verification:'UNVERIFIED',receiptId:randomUUID(),native:{system:'meta',pageId:'p',conversationId:null,messageId:randomUUID(),eventId:null,revision:null},observedAt:'2026-11-20T00:00:00Z',occurredAt:null,lifecycle:'upsert-observed',displayName:'Invented episode',rawPayload:{utterance:'Invented message',speaker:'customer',original:{invented:true}},...changes});
  const connect=(p:'pancake'|'meta-page'='pancake',c=ctx)=>s.createConnection(c,{provider:p,route:p==='pancake'?'pancake-synthetic':'meta-page-synthetic',pageId:'p'});
  beforeAll(async()=>{db=new PostgresService({connectionString:process.env.TEST_DATABASE_URL});await new Migrator(db,loadMigrations()).up();await db.query('INSERT INTO workspace(id,name) VALUES($1,$1)',[ctx.workspaceId]);installContentDigester(configuredContentDigester({NODE_ENV:'test'}));s=new PgSourceIntegrationStore(db);});
  afterAll(async()=>{await db?.onModuleDestroy();});

  it('recovers an HTTP tag draft and resolves a simulated uncertain effect through independent readback', async () => {
    const nativeFixture = structuredClone(PANCAKE_SYNTHETIC_FIXTURE);
    const { originalMeta: _originalMeta, ...fixture } = nativeFixture;
    const connection = await s.createConnection(ctx, {
      provider: 'pancake', route: 'pancake-synthetic', pageId: fixture.payload.page_id,
    });
    const source = new SourceIntegrationService(s, async () => undefined, true);
    const decoder = { decode: (_provider: SourceProvider, input: unknown) => decodePancakeSynthetic(input),
      example: () => fixture };
    const actionStore = new PgActionStore(db);
    const proposer = { id: ctx.userId, workspaceId: ctx.workspaceId };
    const approver = { id: 'synthetic-reviewer', workspaceId: ctx.workspaceId };
    const ports = createSyntheticActionPorts({
      enabled: [{ workspaceId: ctx.workspaceId, capabilityId: 'pancake.conversation.tag.update' }],
      policy: { constraints: { maxBudgetDeltaPercent: 0, protectedAccountIds: [], approvalTtlMs: 60_000 },
        proposers: [proposer.id], approvers: [proposer.id, approver.id], executors: [proposer.id] },
      clock: () => new Date(),
      store: actionStore,
    });
    const actions = new GovernedActionService({ ...ports, executionTimeoutMs: 100, readbackTimeoutMs: 100 });
    let activeActor = true;
    const startApp = async (service: SourceIntegrationService, governed: GovernedActionService) => {
      const module = await Test.createTestingModule({ controllers: [SourceIntegrationController], providers: [
        { provide: AUTH_CONTEXT_RESOLVER, useValue: { resolve: () => activeActor ? ctx : null } },
        { provide: SourceIntegrationService, useValue: service },
        { provide: SourceFixtureIntake, useValue: new SourceFixtureIntake(service, decoder) },
        { provide: SourceGovernedProposalService, useValue: new SourceGovernedProposalService(service, governed) },
        { provide: SOURCE_SYNTHETIC_MODE, useValue: true },
      ] }).compile();
      const app = module.createNestApplication<NestFastifyApplication>(new FastifyAdapter(), { logger: false });
      app.setGlobalPrefix('v1');
      await app.init();
      return app;
    };
    let app = await startApp(source, actions);
    const restartedDb = new PostgresService({ connectionString: process.env.TEST_DATABASE_URL });
    try {
      const request = { requestKey: 'operator-retry', rationale: 'Review fixture only', tagRef: 'synthetic-tag-1', fixture };
      const post = (payload: Omit<typeof request, 'fixture'> & { fixture: unknown } = request) => app.inject({
        method: 'POST', url: '/v1/source-integrations/connections/' + connection.id + '/governed-tag-proposals', payload,
      });
      // Fail the event insert after PgActionStore inserted the proposal in its open transaction.
      await db.query(`ALTER TABLE governed_action_event ADD CONSTRAINT qa_refuse_proposed
        CHECK (event_type <> 'PROPOSED') NOT VALID`);
      try {
        const first = await post();
        expect(first.statusCode).toBe(503);
        expect(first.json()).toEqual({ code: 'SOURCE_UNAVAILABLE' });
      } finally {
        await db.query('ALTER TABLE governed_action_event DROP CONSTRAINT qa_refuse_proposed');
      }
      const readReceipts = () => db.query('SELECT * FROM source_receipt WHERE connection_id=$1', [connection.id]);
      const readDrafts = () => db.query('SELECT id,state FROM governed_action_proposal WHERE workspace_id=$1', [ctx.workspaceId]);
      const receipts = (await readReceipts()).rows;
      expect(receipts).toHaveLength(1);
      expect((await readDrafts()).rows).toHaveLength(0);
      await app.close();
      const restartedSource = new SourceIntegrationService(new PgSourceIntegrationStore(restartedDb), async () => undefined, true);
      const restartedStore = new PgActionStore(restartedDb);
      const actionWrite = restartedStore.create.bind(restartedStore);
      const create = vi.spyOn(restartedStore, 'create').mockImplementationOnce(async transition => {
        await actionWrite(transition);
        throw new Error('proposal response lost after commit');
      });
      app = await startApp(restartedSource, new GovernedActionService({ ...ports, store: restartedStore }));
      expect((await post()).statusCode).toBe(503);
      const drafts = (await readDrafts()).rows;
      expect(drafts).toHaveLength(1);
      expect(create).toHaveBeenCalledTimes(1);
      await app.close();
      const restartedActions = new GovernedActionService({ ...ports, store: new PgActionStore(restartedDb) });
      app = await startApp(restartedSource, restartedActions);
      const [accepted, concurrentReplay] = await Promise.all([post(), post()]);
      expect(accepted.statusCode, accepted.body).toBe(201);
      expect(accepted.headers['cache-control']).toBe('no-store');
      expect(accepted.json()).toMatchObject({ status: 'PROPOSED',
        receipt: { receiptId: fixture.receiptId, disposition: 'receipt_duplicate' },
        proposal: { id: drafts[0].id, state: 'PROPOSED', evidenceRefs: ['source-envelope:' + receipts[0].envelope_id] } });
      expect(concurrentReplay.statusCode).toBe(201);
      expect(concurrentReplay.json()).toEqual(accepted.json());
      expect(accepted.body).not.toContain(fixture.payload.data.message.message);
      expect(accepted.json().proposal).not.toHaveProperty('argumentDigest');
      expect((await post({ ...request, tagRef: 'different-tag' })).statusCode).toBe(409);
      expect((await post({ ...request, rationale: 'different-rationale' })).statusCode).toBe(409);
      const deletion = { ...structuredClone(fixture), receiptId: 'synthetic-deletion-receipt' };
      Object.assign(deletion.payload.data.message, { is_removed: true });
      const stale = await post({ ...request, requestKey: 'stale-target', fixture: deletion });
      expect(stale.statusCode).toBe(201);
      expect(stale.json()).toMatchObject({ status: 'UNKNOWN', reason: 'SOURCE_TARGET_NOT_CURRENT' });
      expect(await actionStore.events(ctx.workspaceId, drafts[0].id)).toHaveLength(1);
      expect((await readDrafts()).rows).toEqual(drafts);
      expect((await readReceipts()).rows).toHaveLength(2);
      const draft = await actionStore.get(ctx.workspaceId, drafts[0].id);
      expect(draft).toMatchObject({
        target: { provider: 'pancake', accountId: fixture.payload.page_id, resourceType: 'conversation',
          resourceId: fixture.payload.data.conversation.id },
        arguments: { tagRef: request.tagRef, operation: 'ADD' },
      });
      if (!draft) throw new Error('governed tag draft was not persisted');
      const resource = { workspaceId: ctx.workspaceId, target: draft.target };
      ports.ledger.seed(resource, { tagRef: 'existing-fixture-tag' });
      const previewed = await actions.preview(proposer, draft.id);
      expect(previewed).toMatchObject({ state: 'PREVIEWED',
        preview: { beforeState: { status: 'OBSERVED', synthetic: true, value: { tagRef: 'existing-fixture-tag' } } } });
      const approval = { reviewedArgumentDigest: draft.argumentDigest,
        reviewedPreviewDigest: previewed.preview!.previewDigest, reason: 'Approve simulator test' };
      await expect(actions.authorize(proposer, draft.id, approval)).rejects.toMatchObject({ code: 'SELF_APPROVAL_DENIED' });
      await expect(actions.authorize(approver, draft.id, approval)).resolves.toMatchObject({ state: 'AUTHORIZED' });
      ports.executor.behaviour = 'apply-then-hang';
      const uncertain = await actions.execute(proposer, draft.id);
      expect(uncertain).toMatchObject({ state: 'UNKNOWN', attempts: 1 });
      expect(ports.ledger.state(resource)).toMatchObject({ tagRef: request.tagRef, operation: 'ADD' });
      await expect(actions.execute(proposer, draft.id)).rejects.toMatchObject({ code: 'OUTCOME_UNKNOWN_RETRY_REFUSED' });
      expect(ports.executor.calls).toHaveLength(1);

      const freshDb = new PostgresService({ connectionString: process.env.TEST_DATABASE_URL });
      try {
        const freshStore = new PgActionStore(freshDb);
        const recoveredActions = new GovernedActionService({ ...ports, store: freshStore, readbackTimeoutMs: 100 });
        await expect(freshStore.get(ctx.workspaceId, draft.id)).resolves.toMatchObject({ state: 'UNKNOWN', attempts: 1 });
        const appliedState = ports.ledger.state(resource);
        if (!appliedState) throw new Error('simulated provider state missing');
        ports.ledger.seed(resource, { ...appliedState, tagRef: 'divergent-fixture-tag' });
        await expect(recoveredActions.verify(proposer, draft.id)).resolves.toMatchObject({
          state: 'UNKNOWN', attempts: 1,
          outcome: { verification: { observation: 'UNKNOWN', reason: 'SYNTHETIC_STATE_DIVERGED' } },
        });
        await expect(recoveredActions.execute(proposer, draft.id)).rejects.toMatchObject({ code: 'OUTCOME_UNKNOWN_RETRY_REFUSED' });
        ports.ledger.seed(resource, appliedState);
        await expect(recoveredActions.verify(proposer, draft.id)).resolves.toMatchObject({
          state: 'SUCCEEDED_VERIFIED', attempts: 1,
          outcome: { verification: { observation: 'EXECUTED', evidence: { synthetic: true } } },
        });
        expect((await freshStore.events(ctx.workspaceId, draft.id)).map(event => event.type)).toEqual([
          'PROPOSED', 'PREVIEWED', 'AUTHORIZED', 'EXECUTION_STARTED', 'OUTCOME_RECORDED',
          'VERIFICATION_RECORDED', 'VERIFICATION_RECORDED',
        ]);
      } finally {
        await freshDb.onModuleDestroy();
      }
      expect(ports.verifier.readbacks).toHaveLength(2);
      expect(ports.ledger.appliedCount()).toBe(1);
      expect(ports.executor.calls).toHaveLength(1);
      activeActor = false;
      expect((await post()).statusCode).toBe(401);
      activeActor = true;
      await source.revokeConnection(ctx, connection.id);
      expect((await post()).statusCode).toBe(403);
    } finally {
      await app.close();
      await restartedDb.onModuleDestroy();
    }
  });
  it('serializes dualpath same message, retains raw and provenance, survives restart without owner/actions/outcomes',async()=>{
    const p=await connect(),m=await connect('meta-page'),a=o(),b=o({...a,receiptId:randomUUID(),provider:'meta-page',route:'meta-page-synthetic',observedAt:'2026-11-20T00:00:01Z',rawPayload:{...a.rawPayload,original:{otherRoute:true}}});
    const r=await Promise.all([s.intake(ctx,p.id,a),s.intake(ctx,m.id,b)]);expect(r[0].leadId).toBe(r[1].leadId);
    expect(r.map(x=>x.disposition).sort()).toEqual(['object_aligned','stored']);
    const e=await s.evidence(ctx.workspaceId,r[0].leadId!,ctx.userId);expect(e).toHaveLength(2);expect(e.map(x=>x.envelope.rawPayload)).toEqual(expect.arrayContaining([a.rawPayload,b.rawPayload]));
    expect((await db.query('SELECT owner_user_id,attribution FROM lead WHERE id=$1',[r[0].leadId])).rows[0]).toEqual({owner_user_id:null,attribution:'unknown'});
    for(const table of ['outcome','handoff','pilot_work_item'])expect((await db.query(`SELECT id FROM ${table} WHERE lead_id=$1`,[r[0].leadId])).rows).toHaveLength(0);
    await db.onModuleDestroy();s=new PgSourceIntegrationStore(db);expect(await s.intake(ctx,p.id,a)).toMatchObject({disposition:'receipt_duplicate',leadId:r[0].leadId});
    await expect(s.intake(ctx,p.id,{...a,rawPayload:{...a.rawPayload,utterance:'changed'}})).rejects.toMatchObject({code:'RECEIPT_COLLISION'});
  });
  it('separates messages and workspaces despite identical text and accepts missing conversation provenance',async()=>{
    const c=await connect(),a=o(),first=await s.intake(ctx,c.id,a),second=await s.intake(ctx,c.id,o());expect(first.leadId).not.toBe(second.leadId);
    const other={...ctx,workspaceId:`other-${randomUUID()}`};await db.query('INSERT INTO workspace(id,name) VALUES($1,$1)',[other.workspaceId]);
    const foreign=await connect('pancake',other);expect((await s.intake(other,foreign.id,a)).leadId).not.toBe(first.leadId);
    await expect(s.intake(other,c.id,a)).rejects.toMatchObject({status:404});expect(await s.evidence(other.workspaceId,first.leadId!,other.userId)).toEqual([]);
  });
  it('serializes duplicate receipt retries and fails known conversation/native event collisions',async()=>{
    const c=await connect(),a=o(),results=await Promise.all([s.intake(ctx,c.id,a),s.intake(ctx,c.id,a)]);
    expect(results.map(r=>r.disposition).sort()).toEqual(['receipt_duplicate','stored']);
    const known={...a,receiptId:randomUUID(),native:{...a.native,conversationId:'known',eventId:'immutable-event'}};
    await s.intake(ctx,c.id,known);
    await expect(s.intake(ctx,c.id,{...known,receiptId:randomUUID(),native:{...known.native,conversationId:'different'}})).rejects.toMatchObject({code:'NATIVE_OBJECT_COLLISION'});
    await expect(s.intake(ctx,c.id,{...known,receiptId:randomUUID(),native:{...known.native,messageId:'different'}})).rejects.toMatchObject({code:'NATIVE_EVENT_COLLISION'});
    await expect(s.intake(ctx,c.id,{...o(),accountId:'foreign'})).rejects.toMatchObject({code:'SOURCE_SCOPE_MISMATCH'});
  });
  it('appends unordered edits/delete and explicit distinct events while refusing same native event changed content',async()=>{
    const c=await connect(),base=o(),event={...base,native:{...base.native,eventId:'event1',revision:'1'}},r=await s.intake(ctx,c.id,event);
    await expect(s.intake(ctx,c.id,{...event,receiptId:randomUUID(),rawPayload:{...base.rawPayload,utterance:'collision'}})).rejects.toMatchObject({code:'NATIVE_EVENT_COLLISION'});
    for(const [eventId,label,utterance,observedAt] of [['event3','deletion-labelled','','2026-11-20T00:00:03Z'],['event2','upsert-observed','edited','2026-11-20T00:00:02Z']] as const){
      expect(await s.intake(ctx,c.id,{...base,receiptId:randomUUID(),native:{...base.native,eventId},lifecycle:label,observedAt,rawPayload:{...base.rawPayload,utterance}})).toMatchObject({leadId:r.leadId,disposition:'distinct_event'});
    }
    const e=await s.evidence(ctx.workspaceId,r.leadId!,ctx.userId);expect(e).toHaveLength(3);expect(e[0].envelope.rawPayload).toEqual(base.rawPayload);
    await expect(db.query('UPDATE source_receipt SET disposition=disposition WHERE lead_id=$1',[r.leadId])).rejects.toThrow('append-only');
  });
  it('quarantines missing native identity without retaining raw and blocks revoked sources',async()=>{
    const c=await connect(),a=o();const r=await s.intake(ctx,c.id,{...a,native:{...a.native,messageId:null}});expect(r).toMatchObject({leadId:null,envelopeId:null,quarantineReason:'UNKNOWN_NATIVE_ID'});
    const row=(await db.query('SELECT observation FROM source_receipt WHERE connection_id=$1',[c.id])).rows[0];expect(JSON.stringify(row)).not.toContain('Invented message');
    await s.revokeConnection(ctx,c.id);await expect(s.intake(ctx,c.id,o())).rejects.toMatchObject({code:'CONNECTION_REVOKED'});
  });
  it('claims responsibility only on explicitly commanded creation and never reassigns existing message on replay',async()=>{
    const c=await connect(),a=o(),r=await s.intake(ctx,c.id,a,{claimResponsibility:true});
    expect((await db.query('SELECT owner_user_id FROM lead WHERE id=$1',[r.leadId])).rows[0].owner_user_id).toBe(ctx.userId);
    await s.intake({...ctx,userId:'other-admin'},c.id,{...a,receiptId:randomUUID()},{claimResponsibility:true});
    await s.intake({...ctx,userId:'other-admin'},c.id,a,{claimResponsibility:true});
    expect((await db.query('SELECT owner_user_id FROM lead WHERE id=$1',[r.leadId])).rows[0].owner_user_id).toBe(ctx.userId);
  });
  it('rolls back envelope lead native mapping and receipt when final audit fails; retry recovers atomically',async()=>{
    const c=await connect(),a=o(),original=db.withTransaction.bind(db);
    const failing={withTransaction:<T>(fn:Parameters<PostgresService['withTransaction']>[0])=>original(async tx=>fn({query:async(sql:string,args?:unknown[])=>{if(args?.includes('source.receipt.appended'))throw new Error('injected audit failure');return tx.query(sql,args);}})) as Promise<T>} as PostgresService;
    await expect(new PgSourceIntegrationStore(failing).intake(ctx,c.id,a)).rejects.toThrow('injected audit failure');
    expect((await db.query('SELECT id FROM commercial_envelope WHERE connection=$1',[c.id])).rows).toHaveLength(0);
    expect((await db.query('SELECT id FROM source_receipt WHERE connection_id=$1',[c.id])).rows).toHaveLength(0);
    expect(await s.intake(ctx,c.id,a)).toMatchObject({disposition:'stored'});
  });
  it('refuses schema rollback when accepted source history exists and preserves migration bookkeeping', async () => {
    const before = (await db.query('SELECT count(*)::int n FROM source_receipt WHERE workspace_id=$1', [ctx.workspaceId])).rows[0].n;
    expect(before).toBeGreaterThan(0);
    const sourceMigration=loadMigrations().find(m=>m.version==='018_source_integration')!;
    await expect(db.withTransaction(tx=>tx.query(sourceMigration.down))).rejects.toThrow('source integration rollback requires empty history');
    expect((await db.query('SELECT count(*)::int n FROM source_receipt WHERE workspace_id=$1', [ctx.workspaceId])).rows[0].n).toBe(before);
    expect((await new Migrator(db, loadMigrations()).applied()).at(-1)).toBe(loadMigrations().at(-1)!.version);
  });
  it('reconciles an explicit event across routes while preserving originals and refusing changed meaning atomically', async () => {
    const pancake=await connect(),meta=await connect('meta-page'),base=o();
    const first={...base,native:{...base.native,eventId:randomUUID(),revision:'fixture-revision-1'}};
    const second=o({...first,provider:'meta-page',route:'meta-page-synthetic',receiptId:randomUUID(),
      observedAt:'2026-11-20T00:00:02Z',rawPayload:{...first.rawPayload,original:{differentFabricatedRoute:'meta'}}});
    const a=await s.intake(ctx,pancake.id,first),b=await s.intake(ctx,meta.id,second);
    expect(b).toMatchObject({leadId:a.leadId,disposition:'object_aligned'});
    expect(b.envelopeId).not.toBe(a.envelopeId);
    const snapshot=async()=>({
      receipts:(await db.query('SELECT count(*)::int n FROM source_receipt WHERE workspace_id=$1 AND lead_id=$2',[ctx.workspaceId,a.leadId])).rows[0].n,
      envelopes:(await db.query('SELECT count(*)::int n FROM commercial_envelope WHERE workspace_id=$1 AND connection IN ($2,$3)',[ctx.workspaceId,pancake.id,meta.id])).rows[0].n,
      native:(await db.query('SELECT count(*)::int n FROM source_native_message WHERE workspace_id=$1 AND lead_id=$2',[ctx.workspaceId,a.leadId])).rows[0].n,
    });
    expect(await snapshot()).toEqual({receipts:2,envelopes:2,native:1});
    const evidence=await s.evidence(ctx.workspaceId,a.leadId!,ctx.userId);
    expect(evidence.map(item=>item.envelope.rawPayload)).toEqual(expect.arrayContaining([first.rawPayload,second.rawPayload]));
    for(const changed of [
      {...second,receiptId:randomUUID(),rawPayload:{...second.rawPayload,speaker:'staff' as const}},
      {...second,receiptId:randomUUID(),lifecycle:'deletion-labelled' as const},
    ]) {
      await expect(s.intake(ctx,meta.id,changed)).rejects.toMatchObject({code:'NATIVE_EVENT_COLLISION',status:409});
      expect(await snapshot()).toEqual({receipts:2,envelopes:2,native:1});
    }
    const other={...ctx,workspaceId:`explicit-event-other-${randomUUID()}`};
    await db.query('INSERT INTO workspace(id,name) VALUES($1,$1)',[other.workspaceId]);
    const foreign=await connect('meta-page',other);
    const foreignResult=await s.intake(other,foreign.id,{...second,rawPayload:{...second.rawPayload,speaker:'staff'}});
    expect(foreignResult.leadId).not.toBe(a.leadId);
    expect(foreignResult.disposition).toBe('stored');
    expect(await snapshot()).toEqual({receipts:2,envelopes:2,native:1});
  });
  it('reports only scoped local receipt health, including quarantine, without claiming a live sync', async () => {
    const c=await connect(),a=o();
    await s.intake(ctx,c.id,a);
    await s.intake(ctx,c.id,{...o(),native:{...a.native,messageId:null}});
    const view=(await s.listConnections(ctx.workspaceId)).find(r=>r.id===c.id)!;
    expect(view.health).toBe('SYNTHETIC_ONLY');
    expect(view.delivery).toMatchObject({receiptCount:2,quarantineCount:1});
    expect(view.delivery?.lastReceiptAt).toMatch(/^\d{4}-/);
    expect(await s.listConnections('unrelated-workspace')).toEqual([]);
  });
  it('paginates scoped Pancake conversations only after matching live credential and receipt provenance', async () => {
    const member = await new PgMembershipStore(db).grant({
      workspaceId: ctx.workspaceId, issuer: 'https://fixture.invalid', subject: 'pancake-inbox-admin', baseRole: 'admin',
    });
    const admin = { ...ctx, userId: member.userId };
    const broker = new PgCredentialBroker(db, randomBytes(32));
    const pageId = 'pancake-inbox-page';
    const rest = 'pancake-page-token-api';
    const mcp = 'pancake-remote-mcp';
    const live = { provider: 'pancake', route: 'pancake-page-api', pageId } as const;
    const restConnection = await s.createConnection(admin, live);
    const mcpConnection = await s.createConnection(admin, live);
    const unboundConnection = await s.createConnection(admin, live);
    const syntheticConnection = await s.createConnection(admin, { ...live, route: 'pancake-synthetic' });
    expect(await s.hasScopedPancakeInbox(ctx.workspaceId, [rest])).toBe(false);

    await broker.store(admin, {
      workspaceId: ctx.workspaceId, connectionId: restConnection.id, connectorId: rest, resourceId: pageId,
      bundle: { strategy: 'page-access-token', pageId, pageAccessToken: randomUUID(), baseUrl: 'https://fixture.invalid/' },
      allowedCapabilities: ['read'], allowedExecutionModes: ['live'],
    });
    await broker.store(admin, {
      workspaceId: ctx.workspaceId, connectionId: mcpConnection.id, connectorId: mcp, resourceId: pageId,
      bundle: { strategy: 'mcp-token', pageId, mcpToken: randomUUID(), mcpServerUrl: 'https://fixture.invalid/mcp' },
      allowedCapabilities: ['read'], allowedExecutionModes: ['live'],
    });
    expect(await s.hasScopedPancakeInbox(ctx.workspaceId, [rest])).toBe(true);
    expect(await s.hasScopedPancakeInbox('unrelated-workspace', [rest])).toBe(false);

    async function intake(connection: typeof restConnection, conversationId: string, connector: string) {
      const synthetic = connection.route === 'pancake-synthetic';
      return s.intake(admin, connection.id, o({
        accountId: pageId, route: connection.route, synthetic,
        sourceAuthority: synthetic ? 'synthetic_fixture' : 'authorized_live_api',
        native: { system: 'pancake', pageId, conversationId, messageId: randomUUID(), eventId: null, revision: null },
        rawPayload: { utterance: 'Invented message', speaker: 'customer', original: { connector, ...(!synthetic ? { commercialTriggerVerified: true } : {}) } },
      }));
    }
    await intake(syntheticConnection, 'synthetic', rest);
    await intake(mcpConnection, 'other-method', mcp);
    await intake(unboundConnection, 'missing-credential', rest);
    await intake(restConnection, 'incorrect-provenance', mcp);
    const firstReceipt = await intake(restConnection, 'first-rest', rest);
    await intake(restConnection, 'first-rest', mcp);
    const secondReceipt = await intake(restConnection, 'second-rest', rest);

    // AG-07: Latest eligible source activity sorts DESC (second-rest first, first-rest second).
    const scope = { limit: 1, actorRole: 'admin', scopedPancakeConnectors: [rest] } as const;
    const first = await s.conversationPage(ctx.workspaceId, admin.userId, scope);
    expect(first.items.map((item) => item.conversationId)).toEqual(['second-rest']);
    expect(first.items[0].messages.map((item) => item.receiptId)).toEqual([secondReceipt.receiptId]);
    expect(first.items[0].associatedLeads?.map((lead) => lead.leadId)).toEqual([secondReceipt.leadId]);
    expect(first.nextCursor).toBeTruthy();
    const cursor = first.nextCursor!;
    const second = await s.conversationPage(ctx.workspaceId, admin.userId, { ...scope, cursor });
    expect(second.items.map((item) => item.conversationId)).toEqual(['first-rest']);
    expect(second.items[0].messages.map((item) => item.receiptId)).toEqual([firstReceipt.receiptId]);
    expect(second.nextCursor).toBeNull();
    await expect(s.conversationPage(ctx.workspaceId, admin.userId, { ...scope, cursor, scopedPancakeConnectors: [mcp] }))
      .rejects.toMatchObject({ code: 'INPUT_INVALID', status: 400 });
    await db.query('UPDATE connector_credential SET expires_at=now() WHERE workspace_id=$1 AND connection_id=$2', [ctx.workspaceId, restConnection.id]);
    expect(await s.hasScopedPancakeInbox(ctx.workspaceId, [rest])).toBe(false);
    const retainedAfterExpiry = await s.conversationPage(ctx.workspaceId, admin.userId, scope);
    expect(retainedAfterExpiry.items.map((item) => item.conversationId)).toEqual(['second-rest']);
    expect(retainedAfterExpiry.items[0].messages.map((item) => item.receiptId)).toEqual([secondReceipt.receiptId]);
    await db.query('UPDATE connector_credential SET expires_at=NULL WHERE workspace_id=$1 AND connection_id=$2', [ctx.workspaceId, restConnection.id]);
    await broker.revoke(admin, restConnection.id);
    expect(await s.hasScopedPancakeInbox(ctx.workspaceId, [rest])).toBe(false);
    const retainedAfterRevoke = await s.conversationPage(ctx.workspaceId, admin.userId, scope);
    expect(retainedAfterRevoke.items.map((item) => item.conversationId)).toEqual(['second-rest']);

    // GR02-E-02: post-revoke Lead RBAC + cross-workspace isolation + intake denial fail-closed
    const unassignedSales = await s.conversationPage(ctx.workspaceId, 'sales-unassigned', {
      ...scope,
      actorRole: 'sales',
    });
    expect(unassignedSales.items).toEqual([]);
    const foreignWorkspace = await s.conversationPage('unrelated-workspace', admin.userId, scope);
    expect(foreignWorkspace.items).toEqual([]);
    expect(await s.hasRetainedPancakeInbox('unrelated-workspace', [rest])).toBe(false);

    await s.revokeConnection(admin, restConnection.id);
    await expect(intake(restConnection, 'post-revoke-attempt', rest)).rejects.toMatchObject({
      code: 'CONNECTION_REVOKED',
      status: 403,
    });
  });
});
