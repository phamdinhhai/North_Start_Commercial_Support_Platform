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

  it('enforces Sales RBAC before LIMIT across >200 customers and searches Vietnamese (đ/Đ), phone, and email accurately (GR02-B-02/H-05)', async () => {
    const ws = `crm-search-${randomUUID()}`;
    const otherWs = `crm-search-other-${randomUUID()}`;
    await db.query('INSERT INTO workspace (id, name) VALUES ($1, $1), ($2, $2)', [ws, otherWs]);
    const salesA = 'sales-a';
    const salesB = 'sales-b';

    // Oldest customer (#1) belongs to salesA via created_by and has Vietnamese đ/Đ + phone + email
    const oldest = await store.createCustomer({
      workspaceId: ws,
      displayName: 'Nguyễn Thị Đà Nẵng',
      notes: null,
      customFields: {},
      contactPoints: [
        { kind: 'phone', normalizedValue: '+84912345678', maskedValue: '091***678', isPrimary: true },
        { kind: 'email', normalizedValue: 'lan.danang@example.vn', maskedValue: 'l***@example.vn', isPrimary: false },
      ],
      actorId: salesA,
    });

    // Seed 205 newer customers owned by salesB in bulk so oldest is pushed past top-200
    await db.query(
      `INSERT INTO crm_customer (id, workspace_id, display_name, display_name_search, custom_fields, created_by, created_at)
       SELECT gen_random_uuid(), $1, 'Other Customer ' || g, 'other customer ' || g, '{}'::jsonb, $2, now() + (g * interval '1 second')
         FROM generate_series(1, 205) AS g`,
      [ws, salesB],
    );
    // Foreign workspace customer with same Vietnamese name must never leak
    await store.createCustomer({
      workspaceId: otherWs,
      displayName: 'Nguyễn Thị Đà Nẵng Foreign',
      notes: null,
      customFields: {},
      contactPoints: [{ kind: 'phone', normalizedValue: '+84912345678', maskedValue: '091***678', isPrimary: true }],
      actorId: salesA,
    });

    // Sales A retrieves oldest customer despite 205 newer workspace records
    const salesVisible = await store.listCustomers(ws, { authorizedSalesUserId: salesA, limit: 20 });
    expect(salesVisible.map((c) => c.id)).toEqual([oldest.customer.id]);

    // Vietnamese accent-insensitive + đ/Đ search
    for (const q of ['da nang', 'đà nẵng', 'ĐÀ NẴNG', 'nguyen thi', '0912 345 678', '84912345678', 'LAN.DANANG@EXAMPLE.VN']) {
      const hits = await store.listCustomers(ws, { search: q, authorizedSalesUserId: salesA, limit: 20 });
      expect(hits.map((c) => c.id), `Expected search "${q}" to find customer`).toEqual([oldest.customer.id]);
    }
    // Sales B cannot see Sales A's customer even when searching exact phone
    expect(await store.listCustomers(ws, { search: '0912345678', authorizedSalesUserId: salesB, limit: 20 })).toEqual([]);
  });

  it('persists append-only product price revisions with durable revision_no, seed snapshots, concurrent same-code safety, and DB immutability triggers (GR02-F-02)', async () => {
    const ws = `crm-price-${randomUUID()}`;
    await db.query('INSERT INTO workspace (id, name) VALUES ($1, $1)', [ws]);

    // 1. Seeded education catalog creates truthful opening revisions (revision_no = 1)
    const seeded = await store.seedEducationCatalog(ws, 'admin-1');
    const firstCourseHistory = await store.listCatalogPriceHistory(ws, seeded[0]!.id);
    expect(firstCourseHistory).toHaveLength(1);
    expect(firstCourseHistory[0]).toMatchObject({ revisionNo: 1, priceMinor: seeded[0]!.priceMinor, createdBy: 'admin-1' });

    // 2. Concurrent same-code first inserts serialize cleanly without duplicating identical opening price
    const [pA, pB] = await Promise.all([
      store.upsertCatalogItem({
        workspaceId: ws, code: 'USD-PRO', name: 'Pro Package', category: 'service',
        priceMinor: 1250, currency: 'USD', durationLabel: 'Monthly', active: true, actorId: 'admin-1',
      }),
      store.upsertCatalogItem({
        workspaceId: ws, code: 'USD-PRO', name: 'Pro Package', category: 'service',
        priceMinor: 1250, currency: 'USD', durationLabel: 'Monthly', active: true, actorId: 'admin-2',
      }),
    ]);
    expect(pA.id).toBe(pB.id);
    expect(await store.listCatalogPriceHistory(ws, pA.id)).toHaveLength(1);

    // 3. Metadata-only edit does NOT fabricate a new price revision
    await store.upsertCatalogItem({
      workspaceId: ws, code: 'USD-PRO', name: 'Pro Package Renamed', category: 'service',
      priceMinor: 1250, currency: 'USD', durationLabel: 'Monthly', active: true, actorId: 'admin-1',
    });
    expect(await store.listCatalogPriceHistory(ws, pA.id)).toHaveLength(1);

    // 4. Real price update appends revision_no = 2 without altering earlier revision
    await store.upsertCatalogItem({
      workspaceId: ws, code: 'USD-PRO', name: 'Pro Package Renamed', category: 'service',
      priceMinor: 1999, currency: 'USD', durationLabel: 'Monthly', active: true, actorId: 'mgr-1',
    });
    const revisions = await store.listCatalogPriceHistory(ws, pA.id);
    expect(revisions.map((r) => [r.revisionNo, r.priceMinor, r.currency])).toEqual([
      [1, 1250, 'USD'],
      [2, 1999, 'USD'],
    ]);

    // 5. DB triggers block UPDATE, DELETE, and TRUNCATE on crm_product_price_revision (I-05)
    await expect(
      db.query('UPDATE crm_product_price_revision SET price_minor = 1 WHERE id = $1::uuid', [revisions[0]!.id]),
    ).rejects.toMatchObject({ code: '23001' });
    await expect(
      db.query('DELETE FROM crm_product_price_revision WHERE id = $1::uuid', [revisions[0]!.id]),
    ).rejects.toMatchObject({ code: '23001' });
    await expect(db.query('TRUNCATE crm_product_price_revision')).rejects.toMatchObject({ code: '0A000' });
    await expect(db.query('TRUNCATE crm_product_price_revision CASCADE')).rejects.toMatchObject({ code: '23001' });
  });

  it('pushes Sales RBAC into SQL for listDeals without widening access (GR02-H-05)', async () => {
    const ws = `crm-deals-rbac-${randomUUID()}`;
    const otherWs = `crm-deals-other-${randomUUID()}`;
    await db.query('INSERT INTO workspace (id, name) VALUES ($1, $1), ($2, $2)', [ws, otherWs]);
    const leadA = randomUUID();
    const leadB = randomUUID();
    const leadOther = randomUUID();
    await db.query(
      `INSERT INTO lead (id, workspace_id, display_name, owner_user_id)
       VALUES ($1::uuid, $4, 'Lead A', 'sales-a'), ($2::uuid, $4, 'Lead B', 'sales-b'), ($3::uuid, $5, 'Foreign Lead', 'sales-a')`,
      [leadA, leadB, leadOther, ws, otherWs],
    );
    const dealA = await store.createDeal({
      workspaceId: ws, leadId: leadA, customerId: null, productId: null, pipelineId: 'default',
      stageKey: 'new', title: 'Deal A', expectedValueMinor: 1_000_000, currency: 'VND', customFieldValues: {}, actorId: 'sales-a',
    });
    await store.createDeal({
      workspaceId: ws, leadId: leadB, customerId: null, productId: null, pipelineId: 'default',
      stageKey: 'new', title: 'Deal B', expectedValueMinor: 2_000_000, currency: 'VND', customFieldValues: {}, actorId: 'sales-b',
    });
    await store.createDeal({
      workspaceId: otherWs, leadId: leadOther, customerId: null, productId: null, pipelineId: 'default',
      stageKey: 'new', title: 'Foreign Deal', expectedValueMinor: 3_000_000, currency: 'VND', customFieldValues: {}, actorId: 'sales-a',
    });

    const salesADeals = await store.listDeals(ws, { authorizedSalesUserId: 'sales-a' });
    expect(salesADeals.map((d) => d.id)).toEqual([dealA.id]);
    const allWsDeals = await store.listDeals(ws);
    expect(allWsDeals).toHaveLength(2);
  });
});
