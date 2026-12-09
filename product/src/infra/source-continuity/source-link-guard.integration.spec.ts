import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { PostgresService } from '../postgres/postgres.service';
import { Migrator, loadMigrations } from '../postgres/migrator';
import { PgSourceIntegrationStore } from '../source-integration/pg-source-integration.store';
import { PgIntegrationStore } from '../integration/pg-integration.store';
import { PgSourceEpisodeLinkStore } from './pg-source-episode-link.store';
import { installContentDigester } from '../../ports/content-digester-runtime';
import { configuredContentDigester } from '../crypto/configured-content-digester';
import type { AuthContext } from '../../ports/auth';
import type { SourceReceipt } from '../../ports/source-observation';

const suite = process.env.TEST_DATABASE_URL ? describe : describe.skip;
suite('021 additive immutable receipt tuple guard', () => {
  const databaseName = `source_guard_${randomUUID().replace(/-/g,'')}`;
  const target = (name:string) => { const url=new URL(process.env.TEST_DATABASE_URL!);url.pathname=`/${name}`;return url.toString(); };
  let admin: Client, created=false;
  let db: PostgresService, connectionId: string, source: SourceReceipt, other: SourceReceipt, foreign: SourceReceipt;
  const ctx: AuthContext = { workspaceId: `guard-${randomUUID()}`, userId: 'fabricated-admin', role: 'admin', isDemo: false };
  // This suite exercises the historical 020->021 guard only, independently of later additive migrations.
  const files = loadMigrations().filter(m=>m.version<='021_source_link_receipt_guard'), guard = files.find(m => m.version === '021_source_link_receipt_guard')!;
  const older = files.filter(m => m.version < guard.version);
  const snapshot = async () => (await db.query('SELECT to_jsonb(l) AS row FROM source_episode_link l ORDER BY id')).rows;
  async function append(receipt: SourceReceipt, envelope = receipt.envelopeId, origin = receipt.leadId) {
    await db.query(`INSERT INTO source_episode_link(id,workspace_id,connection_id,receipt_id,lead_id,origin_lead_id,effective_lead_id,envelope_id,version,action,reason,actor_id,idempotency_key,command_digest)
      VALUES($1,$2,$3,$4,$5,$6,$5,$7,$8,'link','fabricated reason',$9,$10,'{}')`,
    [randomUUID(),ctx.workspaceId,connectionId,receipt.receiptId,receipt.leadId,origin,envelope,
      1 + Number((await db.query('SELECT count(*)::int n FROM source_episode_link WHERE workspace_id=$1 AND connection_id=$2 AND receipt_id=$3',[ctx.workspaceId,connectionId,receipt.receiptId])).rows[0].n),ctx.userId,randomUUID()]);
  }
  beforeAll(async () => {
    // Migration rollback tests must never alter the shared parent test database.
    admin=new Client({connectionString:target('postgres'),connectionTimeoutMillis:5000,query_timeout:60000});
    await admin.connect();
    await admin.query(`CREATE DATABASE ${databaseName}`);created=true;
    db = new PostgresService({ connectionString: target(databaseName),max:2,connectionTimeoutMillis:5000,
      query_timeout:12000,options:'-c statement_timeout=10000 -c lock_timeout=3000 -c idle_in_transaction_session_timeout=15000' });
    await new Migrator(db,older).up();
    installContentDigester(configuredContentDigester({ NODE_ENV: 'test' }));
    const store = new PgSourceIntegrationStore(db);
    async function seed(c: AuthContext) {
      await db.query('INSERT INTO workspace(id,name) VALUES($1,$1) ON CONFLICT DO NOTHING',[c.workspaceId]);
      const connection = await store.createConnection(c,{ provider:'pancake',route:'pancake-synthetic',pageId:'fabricated-page' });
      if(c.workspaceId===ctx.workspaceId) connectionId=connection.id;
      const observation = () => ({schemaVersion:1 as const,accountId:'fabricated-page',provider:'pancake' as const,route:'pancake-synthetic' as const,synthetic:true as const,sourceAuthority:'synthetic_fixture' as const,completeness:'UNKNOWN' as const,verification:'UNVERIFIED' as const,receiptId:randomUUID(),native:{system:'pancake' as const,pageId:'fabricated-page',conversationId:null,messageId:randomUUID(),eventId:null,revision:null},observedAt:'2026-11-20T00:00:00Z',occurredAt:null,lifecycle:'upsert-observed' as const,displayName:'Fabricated',rawPayload:{utterance:'Fabricated',speaker:'customer' as const,original:{synthetic:true}}});
      return [await store.intake(c,connection.id,observation(),{claimResponsibility:true}),await store.intake(c,connection.id,observation(),{claimResponsibility:true})];
    }
    [source,other] = await seed(ctx);
    [foreign] = await seed({...ctx,workspaceId:`foreign-${randomUUID()}`});
    await append(source);
  });
  afterAll(async () => {
    const results=await Promise.allSettled([
      db?.onModuleDestroy(),created?admin.query(`DROP DATABASE ${databaseName} WITH (FORCE)`):Promise.resolve(),
    ]);
    if(admin)results.push(...await Promise.allSettled([admin.end()]));
    const errors=results.flatMap(r=>r.status==='rejected'?[r.reason]:[]);
    if(errors.length)throw new AggregateError(errors,'Source guard database cleanup failed');
  },60000);
  it('upgrades valid 020 history unchanged, rejects wrong/foreign envelopes and wrong origin, down/up retains bytes', async () => {
    const before = await snapshot();
    expect(await new Migrator(db,files).up()).toEqual([guard.version]);
    expect(await snapshot()).toEqual(before);
    for(const envelope of [other.envelopeId,foreign.envelopeId]) await expect(append(source,envelope)).rejects.toThrow('source link receipt evidence mismatch');
    await expect(append(source,source.envelopeId,other.leadId)).rejects.toThrow('source link receipt evidence mismatch');
    expect(await snapshot()).toEqual(before);
    await append(other);
    const accepted = await snapshot();
    expect(await new Migrator(db,files).down(1)).toEqual([guard.version]);
    expect(await snapshot()).toEqual(accepted);
    expect(await new Migrator(db,files).up()).toEqual([guard.version]);
    expect(await snapshot()).toEqual(accepted);
  });
  it('refuses inconsistent preexisting history transactionally without rewriting it', async () => {
    // Roll back this deliberately inconsistent 020 fixture; it must never persist in test DB.
    await expect(db.withTransaction(async tx => {
      await tx.query(guard.down);
      await tx.query(`INSERT INTO source_episode_link(id,workspace_id,connection_id,receipt_id,lead_id,origin_lead_id,effective_lead_id,envelope_id,version,action,reason,actor_id,idempotency_key,command_digest)
        VALUES($1,$2,$3,$4,$5,$6,$5,$7,99,'link','fabricated invalid legacy',$8,$9,'{}')`,
      [randomUUID(),ctx.workspaceId,connectionId,source.receiptId,source.leadId,other.leadId,other.envelopeId,ctx.userId,randomUUID()]);
      const before = (await tx.query('SELECT to_jsonb(l) row FROM source_episode_link l ORDER BY id')).rows;
      await tx.query('SAVEPOINT attempted_upgrade');
      try { await tx.query(guard.up); } catch (error) {
        await tx.query('ROLLBACK TO SAVEPOINT attempted_upgrade');
        expect(error).toBeInstanceOf(Error);
        expect((error as Error).message).toBe('source link receipt guard refuses inconsistent existing history');
        expect((await tx.query('SELECT to_jsonb(l) row FROM source_episode_link l ORDER BY id')).rows).toEqual(before);
        throw new Error('confirmed refusal without rewrite');
      }
      throw new Error('upgrade unexpectedly accepted corrupt history');
    })).rejects.toThrow('confirmed refusal without rewrite');
    await expect(append(source,other.envelopeId)).rejects.toThrow('source link receipt evidence mismatch');
  });

  it('refuses to associate a technical receipt even when its workspace and connection match', async () => {
    const technical = new PgIntegrationStore(db);
    const enrollment = { id: randomUUID(), expiresAt: new Date(Date.now() + 60_000).toISOString(),
      scope: { workspaceId: ctx.workspaceId, connectionId, accountId: 'fabricated-page',
        pageId: 'fabricated-page', providerSurface: 'pancake-conversations' as const } };
    await technical.enroll(enrollment, { issuance: 'principal', actorId: ctx.userId, role: 'admin', kid: 'fixture' });
    const observed = await technical.append(enrollment, { captureId: randomUUID(), sequence: 1, pageId: 'fabricated-page',
      observation: { method: 'browser-dom', fixture: true } }, 'fixture-technical-receipt');

    const before = await snapshot();
    await expect(new PgSourceEpisodeLinkStore(db).command(ctx, source.leadId!, {
      connectionId, receiptId: observed.receiptId, evidenceEnvelopeId: source.envelopeId!, expectedVersion: 0,
      idempotencyKey: randomUUID(), action: 'link', reason: 'Fabricated technical receipt',
    }, 'fixture-only', configuredContentDigester({ NODE_ENV: 'test' }), async () => {}))
      .rejects.toMatchObject({ code: 'SOURCE_RECEIPT_NOT_FOUND', status: 404 });
    expect(await snapshot()).toEqual(before);
  });
});
