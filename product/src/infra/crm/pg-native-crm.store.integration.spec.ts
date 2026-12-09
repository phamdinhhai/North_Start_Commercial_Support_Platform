import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ManualAdapter } from '../../adapters/manual/manual-adapter';
import { PilotLoopService } from '../../application/pilot/pilot-loop.service';
import { createDefaultEducationProfile } from '../../domain/crm/education-profile';
import type { LeadId } from '../../domain/lead/lead';
import { Migrator, loadMigrations } from '../postgres/migrator';
import { PgPilotStore } from '../postgres/pg-pilot.store';
import { PostgresService } from '../postgres/postgres.service';
import { PgNativeCrmStore } from './pg-native-crm.store';

const suite = process.env.TEST_DATABASE_URL ? describe : describe.skip;

suite('PgNativeCrmStore PostgreSQL integration (migration 045)', () => {
  const workspaceId = `crm-int-${randomUUID()}`;
  const foreignWorkspaceId = `crm-foreign-${randomUUID()}`;
  let db: PostgresService;
  let store: PgNativeCrmStore;
  let pilotLoop: PilotLoopService;

  beforeAll(async () => {
    db = new PostgresService({ connectionString: process.env.TEST_DATABASE_URL });
    await new Migrator(db, loadMigrations()).up();
    await db.query('INSERT INTO workspace (id, name) VALUES ($1, $1), ($2, $2)', [
      workspaceId,
      foreignWorkspaceId,
    ]);
    store = new PgNativeCrmStore(db);
    pilotLoop = new PilotLoopService(new PgPilotStore(db), new ManualAdapter(), false);
  });

  afterAll(async () => {
    await db?.onModuleDestroy();
  });

  it('persists profile, catalog seed, separate Customer/ContactPoint/Lead/Deal entities, reversible links, duplicate candidates, and PII-free audits', async () => {
    const actor = 'crm-int-admin';

    // 1. Profile save & read + workspace isolation
    const defaults = createDefaultEducationProfile(workspaceId);
    const savedProfile = await store.saveWorkspaceProfile({
      workspaceId,
      profileKey: defaults.profileKey,
      displayName: 'Education Pilot Workspace',
      operatingMode: 'native_crm',
      customFields: defaults.customFields,
      pipelines: defaults.pipelines,
      actorId: actor,
    });
    expect(savedProfile.displayName).toBe('Education Pilot Workspace');
    expect(await store.getWorkspaceProfile(foreignWorkspaceId)).toBeNull();

    // 2. Idempotent Education starter catalog seed
    const seed1 = await store.seedEducationCatalog(workspaceId, actor);
    const seed2 = await store.seedEducationCatalog(workspaceId, actor);
    expect(seed1.map((i) => i.code)).toEqual(['KAIWA-SO-CAP', 'JLPT-N4', 'JLPT-N3', 'KAIWA-1-1']);
    expect(seed2.map((i) => i.id)).toEqual(seed1.map((i) => i.id));
    expect(await store.listCatalog(foreignWorkspaceId)).toEqual([]);

    // 3. Separate Customer + ContactPoint (I-01)
    const customer = await store.createCustomer({
      workspaceId,
      displayName: 'Nguyễn Thu Hà',
      notes: 'Học viên cũ khóa N5',
      customFields: { current_level: 'N5 / A1' },
      contactPoints: [
        { kind: 'phone', normalizedValue: '+84912345678', maskedValue: '+8491***678', isPrimary: true },
        { kind: 'email', normalizedValue: 'thuha@example.com', maskedValue: 'th***@example.com', isPrimary: false },
      ],
      actorId: actor,
    });
    expect(customer.contactPoints).toHaveLength(2);
    expect(await store.getCustomerDetail(foreignWorkspaceId, customer.customer.id)).toBeNull();

    // 4. Canonical Lead via PilotLoopService + crm_lead_extension + duplicate candidate detection (I-06/ID-1)
    const state = await pilotLoop.ingestScenario({
      workspaceId,
      ownerUserId: actor,
      displayName: 'Thu Hà hỏi lớp N4',
      utterance: 'Cho em đăng ký N4 tháng sau',
      speaker: 'customer',
      connection: 'crm-zalo',
      externalRecordId: `ext-${randomUUID()}`,
      isSynthetic: false,
    });

    await store.upsertLeadExtension({
      workspaceId,
      leadId: state.lead.id,
      intakeMode: 'manual_capture',
      sourceChannel: 'zalo',
      conversationId: null,
      connectionId: null,
      phoneNormalized: '+84912345678',
      phoneMasked: '+8491***678',
      emailNormalized: null,
      emailMasked: null,
      customFieldValues: { target_course: 'JLPT-N4' },
      isSynthetic: false,
      actorId: actor,
    });

    const dups = await store.findDuplicateCandidates(workspaceId, {
      phoneNormalized: '+84912345678',
      excludeLeadId: state.lead.id,
    });
    expect(dups).toHaveLength(1);
    expect(dups[0]).toMatchObject({
      entityType: 'customer',
      entityId: customer.customer.id,
      matchKind: 'phone',
      autoMerged: false,
    });

    // 5. Append-only reversible link & unlink (I-05)
    const linked = await store.linkCustomerLead({
      workspaceId,
      customerId: customer.customer.id,
      leadId: state.lead.id,
      reason: 'Confirmed phone & learner history',
      evidenceRef: 'evidence-zalo-01',
      actorId: actor,
    });
    expect(linked.action).toBe('link');
    expect((await store.getActiveLinkedCustomerForLead(workspaceId, state.lead.id))?.customer.id).toBe(
      customer.customer.id,
    );

    const unlinked = await store.unlinkCustomerLead({
      workspaceId,
      customerId: customer.customer.id,
      leadId: state.lead.id,
      reason: 'Reversal test',
      actorId: actor,
    });
    expect(unlinked.action).toBe('unlink');
    expect(unlinked.supersedesLinkId).toBe(linked.id);
    expect(await store.getActiveLinkedCustomerForLead(workspaceId, state.lead.id)).toBeNull();

    // 6. Deal creation + stage transition without mutating canonical Lead status (CE-1)
    const deal = await store.createDeal({
      workspaceId,
      leadId: state.lead.id,
      customerId: null,
      productId: seed1[1]!.id,
      pipelineId: 'edu-admissions-default',
      stageKey: 'inquiry_received',
      title: 'Thu Hà — Luyện thi JLPT N4',
      expectedValueMinor: 5_800_000,
      currency: 'VND',
      customFieldValues: {},
      actorId: actor,
    });

    const moved = await store.moveDealStage({
      workspaceId,
      dealId: deal.id,
      stageKey: 'course_counseling',
      reason: 'Sent tuition schedule',
      actorId: actor,
    });
    expect(moved.deal.stageKey).toBe('course_counseling');
    expect(moved.historyEntry.fromStageKey).toBe('inquiry_received');

    const reloadedLead = await pilotLoop.get(state.lead.id as LeadId);
    expect(reloadedLead?.lead.status).toBe('New');

    const history = await store.listDealStageHistory(workspaceId, deal.id);
    expect(history).toHaveLength(2);

    // 7. Verify atomic audit records exist and contain zero raw phone PII
    const audits = await db.query<{ event_type: string; new_value: unknown }>(
      `SELECT event_type, new_value FROM audit_record
        WHERE workspace_id = $1
          AND entity_type LIKE 'crm-%'
        ORDER BY timestamp ASC, id ASC`,
      [workspaceId],
    );
    expect(audits.rows.length).toBeGreaterThanOrEqual(6);
    const serialized = JSON.stringify(audits.rows);
    expect(serialized).not.toContain('+84912345678');
    expect(serialized).not.toContain('thuha@example.com');
  });
});
