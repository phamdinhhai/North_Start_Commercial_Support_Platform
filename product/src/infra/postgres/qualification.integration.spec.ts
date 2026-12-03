import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { PostgresService } from './postgres.service';
import { Migrator, loadMigrations } from './migrator';
import { PgPilotStore } from './pg-pilot.store';
import { PgQualificationStore } from './pg-qualification.store';
import { PilotLoopService } from '../../application/pilot/pilot-loop.service';
import { ManualAdapter } from '../../adapters/manual/manual-adapter';

const suite = process.env.TEST_DATABASE_URL ? describe : describe.skip;
suite('J02 lead qualification PostgreSQL persistence', () => {
  let db: PostgresService;
  const workspaceId = 'qualification-' + randomUUID();
  const actor = 'marketing-operator';

  beforeAll(async () => {
    db = new PostgresService({ connectionString: process.env.TEST_DATABASE_URL });
    await new Migrator(db, loadMigrations()).up();
  });
  afterAll(async () => { await db?.onModuleDestroy(); });

  async function fixture() {
    const store = new PgPilotStore(db);
    const state = await new PilotLoopService(store, new ManualAdapter()).ingestScenario({
      workspaceId, ownerUserId: actor, displayName: 'Synthetic education parent', utterance: 'Interested in grade 6 English',
      speaker: 'customer', connection: 'meta-lead-ads', externalRecordId: 'fixture-' + randomUUID(), isSynthetic: true,
    });
    return { store, state, qualification: new PgQualificationStore(db) };
  }

  const input = (state: Awaited<ReturnType<typeof fixture>>, key = 'qualification-1') => ({
    nativeObservationId: 'meta-observation-1', providerLeadId: 'fixture-lead-1', sourceEvidenceRef: state.state.sourceEnvelopeId!,
    contactKind: 'phone' as const, contactValue: '+84901234567', contactValidity: 'valid' as const,
    requirements: 'Grade 6 English evening class', decision: 'qualified' as const,
    expectedLeadVersion: state.state.version!, idempotencyKey: key,
  });

  it('persists qualified decision, audit and stable replay without creating another Lead', async () => {
    const f = await fixture();
    const first = await f.qualification.record(workspaceId, f.state.lead.id, actor, input(f));
    const replay = await f.qualification.record(workspaceId, f.state.lead.id, actor, input(f));
    expect(replay).toEqual(first);
    expect(await f.qualification.latest(workspaceId, f.state.lead.id)).toEqual(first);
    expect((await db.query('SELECT count(*)::int AS count FROM lead WHERE workspace_id=$1', [workspaceId])).rows[0].count).toBe(1);
    expect((await db.query("SELECT count(*)::int AS count FROM audit_record WHERE entity_id=$1 AND event_type='qualification_recorded'", [f.state.lead.id])).rows[0].count).toBe(1);
  });

  it('rejects stale revision, foreign evidence and rewrites', async () => {
    const f = await fixture();
    await expect(f.qualification.record(workspaceId, f.state.lead.id, actor, { ...input(f), expectedLeadVersion: 2 })).rejects.toMatchObject({ code: 'STALE_VERSION' });
    const other = await fixture();
    await expect(f.qualification.record(workspaceId, f.state.lead.id, actor, { ...input(f), sourceEvidenceRef: other.state.sourceEnvelopeId!, idempotencyKey: 'foreign' })).rejects.toMatchObject({ code: 'EVIDENCE_NOT_RELATED' });
    const first = await f.qualification.record(workspaceId, f.state.lead.id, actor, input(f));
    await expect(db.query('UPDATE pilot_lead_qualification SET decision=\'rejected\' WHERE id=$1', [first.id])).rejects.toThrow('append-only');
    await expect(db.query('DELETE FROM pilot_lead_qualification WHERE id=$1', [first.id])).rejects.toThrow('append-only');
    await expect(db.query('TRUNCATE pilot_lead_qualification')).rejects.toThrow('append-only');
  });
});
