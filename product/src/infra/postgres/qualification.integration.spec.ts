import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { PostgresService } from './postgres.service';
import { Migrator, loadMigrations } from './migrator';
import { PgPilotStore } from './pg-pilot.store';
import { PgQualificationStore } from './pg-qualification.store';
import { PgMetaObservationAdmissionStore } from './pg-meta-observation-admission.store';
import { PilotLoopService } from '../../application/pilot/pilot-loop.service';
import { ManualAdapter } from '../../adapters/manual/manual-adapter';
import { createHmacContentDigester, InMemoryWorkspaceKeyring } from '../../ports/content-digester';

const suite = process.env.TEST_DATABASE_URL ? describe : describe.skip;
suite('J02 lead qualification PostgreSQL persistence', () => {
  let db: PostgresService;
  const keyring = new InMemoryWorkspaceKeyring();
  const workspaceId = 'qualification-' + randomUUID();
  const actor = 'marketing-operator';

  beforeAll(async () => {
    db = new PostgresService({ connectionString: process.env.TEST_DATABASE_URL });
    keyring.rotate(workspaceId, 'test', new Uint8Array(32).fill(7));
    await new Migrator(db, loadMigrations()).up();
  });
  afterAll(async () => { await db?.onModuleDestroy(); });

  async function fixture() {
    const store = new PgPilotStore(db);
    const state = await new PilotLoopService(store, new ManualAdapter()).ingestScenario({
      workspaceId, ownerUserId: actor, displayName: 'Synthetic education parent', utterance: 'Interested in grade 6 English',
      speaker: 'customer', connection: 'meta-lead-ads', externalRecordId: 'fixture-' + randomUUID(), isSynthetic: true,
    });
    const enrollmentId = randomUUID();
    const receiptId = randomUUID();
    const captureId = randomUUID();
    const nativeObservationId = randomUUID();
    await db.query('INSERT INTO integration_enrollment(id,scope,expires_at) VALUES($1,$2::jsonb,now()+interval \'1 hour\')', [enrollmentId, JSON.stringify({ workspaceId, pageId: 'fixture-page' })]);
    await db.query('INSERT INTO integration_receipt(id,enrollment_id,capture_id,sequence,fingerprint,metadata) VALUES($1,$2,$3,1,$4,$5::jsonb)', [receiptId, enrollmentId, captureId, 'fixture-fingerprint', JSON.stringify({ observation: { facts: { providerResourceId: 'fixture-lead-1' } } })]);
    await db.query(`INSERT INTO audit_record(entity_type,entity_id,workspace_id,actor,event_type,new_value) VALUES('meta-lead-native-observation',$1,$2,'fixture','integration.meta-lead.observed',$3::jsonb)`, [nativeObservationId, workspaceId, JSON.stringify({ receiptId })]);
    return { store, state, nativeObservationId, qualification: new PgQualificationStore(db, createHmacContentDigester(keyring)) };
  }

  const input = (state: Awaited<ReturnType<typeof fixture>>, key = 'qualification-1') => ({
    nativeObservationId: state.nativeObservationId, providerLeadId: 'fixture-lead-1', sourceEvidenceRef: state.state.sourceEnvelopeId!,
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
    await expect(f.qualification.record(workspaceId, f.state.lead.id, actor, { ...input(f), decision: 'rejected' }))
      .rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT', status: 409 });
    await expect(db.query('UPDATE pilot_lead_qualification SET decision=\'rejected\' WHERE id=$1', [first.id])).rejects.toThrow('append-only');
    await expect(db.query('DELETE FROM pilot_lead_qualification WHERE id=$1', [first.id])).rejects.toThrow('append-only');
    await expect(db.query('TRUNCATE pilot_lead_qualification')).rejects.toThrow('append-only');
  });

  it('binds admitted Meta observation qualification strictly to admitted commercial_envelope_id and workspace-scoped receipt', async () => {
    const store = new PgPilotStore(db);
    const digester = createHmacContentDigester(keyring);
    const state = await new PilotLoopService(store, new ManualAdapter()).ingestScenario({
      workspaceId, ownerUserId: actor, displayName: 'Admitted Meta parent', utterance: 'Initial manual context',
      speaker: 'customer', connection: 'manual', externalRecordId: 'fixture-' + randomUUID(), isSynthetic: true,
    });
    const enrollmentId = randomUUID();
    const receiptId = randomUUID();
    const nativeObservationId = 'native-' + randomUUID();
    await db.query("INSERT INTO integration_enrollment(id,scope,expires_at) VALUES($1,$2::jsonb,now()+interval '1 hour')",
      [enrollmentId, JSON.stringify({ workspaceId, pageId: '789' })]);
    await db.query('INSERT INTO integration_receipt(id,enrollment_id,capture_id,sequence,fingerprint,metadata) VALUES($1,$2,$3,1,$4,$5::jsonb)',
      [receiptId, enrollmentId, randomUUID(), 'fixture-fp-admitted', JSON.stringify({ observation: { facts: { leads: { '901': 'observed' } } } })]);
    const admission = await new PgMetaObservationAdmissionStore(db, digester).admit(actor, {
      workspaceId, leadId: state.lead.id, nativeObservationId, providerLeadId: '901', receiptId,
      pageId: '789', formId: '900', sourceCapturedAt: new Date().toISOString(), observedAt: new Date().toISOString(),
      expectedLeadVersion: state.version!, idempotencyKey: 'admit-qual-' + randomUUID(),
    });
    const qualification = new PgQualificationStore(db, digester);
    const admittedInput = {
      nativeObservationId, providerLeadId: '901', sourceEvidenceRef: admission.commercialEnvelopeId,
      contactKind: 'email' as const, contactValue: 'parent@fixture.invalid', contactValidity: 'valid' as const,
      requirements: 'Grade 6 English', decision: 'qualified' as const,
      expectedLeadVersion: state.version!, idempotencyKey: 'qual-admitted-1',
    };
    // Mismatched sourceEvidenceRef must fail closed instead of substituting admission.commercialEnvelopeId.
    await expect(qualification.record(workspaceId, state.lead.id, actor, {
      ...admittedInput, sourceEvidenceRef: state.sourceEnvelopeId!, idempotencyKey: 'qual-wrong-ref',
    })).rejects.toMatchObject({ code: 'EVIDENCE_NOT_FOUND', status: 422 });
    const foreignRef = randomUUID();
    await expect(qualification.record(workspaceId, state.lead.id, actor, {
      ...admittedInput, sourceEvidenceRef: foreignRef, idempotencyKey: 'qual-foreign-ref',
    })).rejects.toMatchObject({ code: 'EVIDENCE_NOT_RELATED', status: 422 });

    const recorded = await qualification.record(workspaceId, state.lead.id, actor, admittedInput);
    expect(recorded.sourceEvidenceRef).toBe(admission.commercialEnvelopeId);
    expect(await qualification.record(workspaceId, state.lead.id, actor, admittedInput)).toEqual(recorded);
    await expect(qualification.record(workspaceId, state.lead.id, actor, { ...admittedInput, decision: 'deferred' }))
      .rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT', status: 409 });

    // Foreign-workspace receipt bound to an admission row is rejected by the workspace enrollment check.
    const foreignEnrollmentId = randomUUID();
    const foreignReceiptId = randomUUID();
    const foreignObsId = 'native-' + randomUUID();
    await db.query("INSERT INTO integration_enrollment(id,scope,expires_at) VALUES($1,$2::jsonb,now()+interval '1 hour')",
      [foreignEnrollmentId, JSON.stringify({ workspaceId: 'foreign-' + randomUUID(), pageId: '789' })]);
    await db.query('INSERT INTO integration_receipt(id,enrollment_id,capture_id,sequence,fingerprint,metadata) VALUES($1,$2,$3,1,$4,$5::jsonb)',
      [foreignReceiptId, foreignEnrollmentId, randomUUID(), 'fixture-fp-foreign', JSON.stringify({ observation: { facts: { leads: { '902': 'observed' } } } })]);
    const foreignAdmission = await new PgMetaObservationAdmissionStore(db, digester).admit(actor, {
      workspaceId, leadId: state.lead.id, nativeObservationId: foreignObsId, providerLeadId: '902', receiptId: foreignReceiptId,
      pageId: '789', formId: '900', sourceCapturedAt: new Date().toISOString(), observedAt: new Date().toISOString(),
      expectedLeadVersion: state.version!, idempotencyKey: 'admit-foreign-' + randomUUID(),
    });
    await expect(qualification.record(workspaceId, state.lead.id, actor, {
      ...admittedInput, nativeObservationId: foreignObsId, providerLeadId: '902',
      sourceEvidenceRef: foreignAdmission.commercialEnvelopeId, idempotencyKey: 'qual-foreign-receipt',
    })).rejects.toMatchObject({ code: 'EVIDENCE_NOT_RELATED', status: 422 });
  });
});
