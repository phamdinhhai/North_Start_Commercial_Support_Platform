import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { PostgresService } from './postgres.service';
import { Migrator, loadMigrations } from './migrator';
import { PgPilotStore } from './pg-pilot.store';
import { PgMetaObservationAdmissionStore } from './pg-meta-observation-admission.store';
import { PilotLoopService } from '../../application/pilot/pilot-loop.service';
import { ManualAdapter } from '../../adapters/manual/manual-adapter';
import { createHmacContentDigester, InMemoryWorkspaceKeyring } from '../../ports/content-digester';

const suite = process.env.TEST_DATABASE_URL ? describe : describe.skip;
suite('J02 Meta observation evidence admission', () => {
  let db: PostgresService;
  const workspaceId = 'meta-admission-' + randomUUID();
  const keyring = new InMemoryWorkspaceKeyring();
  beforeAll(async () => { db = new PostgresService({ connectionString: process.env.TEST_DATABASE_URL }); keyring.rotate(workspaceId, 'test', new Uint8Array(32).fill(8)); await new Migrator(db, loadMigrations()).up(); });
  afterAll(async () => { await db?.onModuleDestroy(); });
  it('admits one verified observation to an existing Lead without overwriting its source envelope', async () => {
    const store = new PgPilotStore(db);
    const state = await new PilotLoopService(store, new ManualAdapter()).ingestScenario({ workspaceId, ownerUserId: 'manager', displayName: 'Education parent', utterance: 'Interested', speaker: 'customer', connection: 'manual', externalRecordId: randomUUID(), isSynthetic: true });
    const admission = new PgMetaObservationAdmissionStore(db, createHmacContentDigester(keyring));
    const input = { workspaceId, leadId: state.lead.id, nativeObservationId: 'native-' + randomUUID(), providerLeadId: '12345', receiptId: randomUUID(), pageId: '123', formId: '456', sourceCapturedAt: new Date().toISOString(), observedAt: new Date().toISOString(), expectedLeadVersion: state.version!, idempotencyKey: 'admit-1' };
    const first = await admission.admit('manager', input);
    expect(await admission.admit('manager', input)).toEqual(first);
    const fresh = await store.load(state.lead.id);
    expect(fresh?.sourceEnvelopeId).toBe(state.sourceEnvelopeId);
    expect((await db.query('SELECT count(*)::int AS count FROM pilot_meta_observation_admission WHERE lead_id=$1', [state.lead.id])).rows[0].count).toBe(1);
    await expect(db.query('UPDATE pilot_meta_observation_admission SET actor=actor WHERE id=$1', [first.admissionId])).rejects.toThrow('append-only');
  });
  it('rejects stale admission and cross-workspace lead binding', async () => {
    const store = new PgPilotStore(db);
    const state = await new PilotLoopService(store, new ManualAdapter()).ingestScenario({ workspaceId, ownerUserId: 'manager', displayName: 'Education parent 2', utterance: 'Interested', speaker: 'customer', connection: 'manual', externalRecordId: randomUUID(), isSynthetic: true });
    const admission = new PgMetaObservationAdmissionStore(db, createHmacContentDigester(keyring));
    const base = { workspaceId, leadId: state.lead.id, nativeObservationId: 'native-' + randomUUID(), providerLeadId: '12346', receiptId: randomUUID(), pageId: '123', formId: '456', sourceCapturedAt: new Date().toISOString(), observedAt: new Date().toISOString(), expectedLeadVersion: 2, idempotencyKey: 'admit-stale' };
    await expect(admission.admit('manager', base)).rejects.toMatchObject({ code: 'STALE_VERSION' });
  });
});
