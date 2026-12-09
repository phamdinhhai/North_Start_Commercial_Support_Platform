import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ManualAdapter } from '../../adapters/manual/manual-adapter';
import { PilotLoopService } from '../../application/pilot/pilot-loop.service';
import {
  STARTER_KIT_EDUCATION_SASHI_KEY,
  materializeStarterKitProfile,
} from '../../domain/crm/starter-kits';
import { Migrator, loadMigrations } from '../postgres/migrator';
import { PgPilotStore } from '../postgres/pg-pilot.store';
import { PostgresService } from '../postgres/postgres.service';
import { PgCrmOperationsStore } from './pg-crm-operations.store';
import { PgNativeCrmStore } from './pg-native-crm.store';

const suite = process.env.TEST_DATABASE_URL ? describe : describe.skip;

suite('PgCrmOperationsStore PostgreSQL integration (migration 052 — Wave 7)', () => {
  const wsA = `w7-ops-a-${randomUUID()}`;
  const wsB = `w7-ops-b-${randomUUID()}`;
  let db: PostgresService;
  let crmStore: PgNativeCrmStore;
  let opsStore: PgCrmOperationsStore;
  let pilotLoop: PilotLoopService;

  beforeAll(async () => {
    db = new PostgresService({ connectionString: process.env.TEST_DATABASE_URL });
    await new Migrator(db, loadMigrations()).up();
    await db.query('INSERT INTO workspace (id, name) VALUES ($1, $1), ($2, $2)', [wsA, wsB]);
    crmStore = new PgNativeCrmStore(db);
    opsStore = new PgCrmOperationsStore(db);
    pilotLoop = new PilotLoopService(new PgPilotStore(db), new ManualAdapter(), false);
  }, 60_000);

  afterAll(async () => {
    await db?.onModuleDestroy();
  });

  it('enforces append-only config versions (UPDATE/DELETE trigger), branch CRUD & isolation, personal vs workspace smart views, deal sub-status + unknown_exceptions, pipeline history, and distribution proposal audit', async () => {
    const adminA = 'w7-admin-a';
    const salesA1 = 'w7-sales-a1';
    const salesA2 = 'w7-sales-a2';

    // 1. Save Wave 7 profile + append-only config version snapshot + DB trigger enforcement
    const sashi = materializeStarterKitProfile(wsA, STARTER_KIT_EDUCATION_SASHI_KEY, {
      configVersion: 2,
      updatedBy: adminA,
    })!;
    const savedProfile = await crmStore.saveWorkspaceProfile({
      workspaceId: wsA,
      profileKey: sashi.profileKey,
      displayName: sashi.displayName,
      operatingMode: 'native_crm',
      customFields: sashi.customFields,
      pipelines: sashi.pipelines,
      starterKitKey: STARTER_KIT_EDUCATION_SASHI_KEY,
      configVersion: 2,
      layoutPreset: 'telesales_high_velocity',
      branchesEnabled: true,
      slaRottingDefaults: { warningRatio: 0.75, defaultRottingDays: 3 },
      changeSummary: 'Apply Sashi starter kit',
      impactPreview: { safeToPublish: true },
      actorId: adminA,
    });
    expect(savedProfile.configVersion).toBe(2);
    expect(savedProfile.branchesEnabled).toBe(true);

    const versionSnap = await opsStore.appendConfigVersionSnapshot({
      workspaceId: wsA,
      version: 2,
      starterKitKey: STARTER_KIT_EDUCATION_SASHI_KEY,
      displayName: sashi.displayName,
      operatingMode: 'native_crm',
      customFields: sashi.customFields,
      pipelines: sashi.pipelines,
      layoutPreset: 'telesales_high_velocity',
      branchesEnabled: true,
      slaRottingDefaults: { warningRatio: 0.75, defaultRottingDays: 3 },
      changeSummary: 'Apply Sashi starter kit',
      impactPreview: { safeToPublish: true },
      publishedBy: adminA,
    });
    expect(versionSnap.version).toBe(2);
    expect(await opsStore.listConfigVersions(wsA)).toHaveLength(1);
    expect(await opsStore.listConfigVersions(wsB)).toEqual([]);

    // Append-only trigger on crm_workspace_config_version must reject both UPDATE and DELETE
    await expect(
      db.query('UPDATE crm_workspace_config_version SET change_summary = $1 WHERE id = $2', [
        'tampered',
        versionSnap.id,
      ]),
    ).rejects.toThrow(/append-only/);
    await expect(
      db.query('DELETE FROM crm_workspace_config_version WHERE id = $1', [versionSnap.id]),
    ).rejects.toThrow(/append-only/);

    // 2. Branch CRUD + upsert idempotency + cross-workspace isolation
    const branch1 = await opsStore.upsertBranch({
      workspaceId: wsA,
      code: 'HCM-Q1',
      name: 'Cơ sở Quận 1',
      timezone: 'Asia/Ho_Chi_Minh',
      active: true,
      actorId: adminA,
    });
    const branch1Updated = await opsStore.upsertBranch({
      workspaceId: wsA,
      code: 'HCM-Q1',
      name: 'Cơ sở Quận 1 (Flagship)',
      timezone: 'Asia/Ho_Chi_Minh',
      active: true,
      actorId: adminA,
    });
    expect(branch1Updated.id).toBe(branch1.id);
    expect(branch1Updated.name).toBe('Cơ sở Quận 1 (Flagship)');
    expect(await opsStore.getBranch(wsA, branch1.id)).toMatchObject({ code: 'HCM-Q1' });
    expect(await opsStore.getBranch(wsB, branch1.id)).toBeNull();
    expect(await opsStore.listBranches(wsB)).toEqual([]);

    // 3. Smart Views: personal vs workspace scope + RBAC delete enforcement + workspace isolation
    const sharedView = await opsStore.createSmartView({
      workspaceId: wsA,
      ownerUserId: null,
      scope: 'workspace',
      entityKind: 'deal',
      name: 'Workspace Delay Queue',
      filters: { onlyDelay: true },
      displayPrefs: { layoutPreset: 'telesales_high_velocity' },
      isPinned: true,
      actorId: adminA,
    });
    const personalView = await opsStore.createSmartView({
      workspaceId: wsA,
      ownerUserId: salesA1,
      scope: 'personal',
      entityKind: 'deal',
      name: 'Sales 1 Focus',
      filters: { stageKeys: ['c3_l0_new'] },
      displayPrefs: {},
      isPinned: false,
      actorId: salesA1,
    });

    const sales1List = await opsStore.listSmartViews(wsA, salesA1, 'deal');
    expect(sales1List.map((v) => v.id)).toContain(sharedView.id);
    expect(sales1List.map((v) => v.id)).toContain(personalView.id);

    const sales2List = await opsStore.listSmartViews(wsA, salesA2, 'deal');
    expect(sales2List.map((v) => v.id)).toContain(sharedView.id);
    expect(sales2List.map((v) => v.id)).not.toContain(personalView.id);
    expect(await opsStore.listSmartViews(wsB, adminA)).toEqual([]);

    // Delete RBAC checks
    await expect(opsStore.deleteSmartView(wsA, personalView.id, salesA2, false)).rejects.toMatchObject({
      code: 'FORBIDDEN',
      status: 403,
    });
    await expect(opsStore.deleteSmartView(wsA, sharedView.id, salesA1, false)).rejects.toMatchObject({
      code: 'FORBIDDEN',
      status: 403,
    });
    await expect(opsStore.deleteSmartView(wsB, sharedView.id, adminA, true)).rejects.toMatchObject({
      code: 'SMART_VIEW_NOT_FOUND',
      status: 404,
    });
    expect(await opsStore.deleteSmartView(wsA, personalView.id, salesA1, false)).toEqual({
      deleted: true,
      viewId: personalView.id,
    });

    // 4. Deal sub-status, branch_id, repeat-purchase parent_deal_id, stage history unknown_exceptions & listPipelineHistory
    const lead1 = await pilotLoop.ingestScenario({
      workspaceId: wsA,
      ownerUserId: salesA1,
      displayName: 'Học viên PG16 Wave 7',
      utterance: 'Hỏi lịch khai giảng N4 tại Quận 1',
      speaker: 'customer',
      connection: 'crm-zalo',
      externalRecordId: `w7-lead1-${randomUUID()}`,
      isSynthetic: false,
    });
    const deal1 = await crmStore.createDeal({
      workspaceId: wsA,
      leadId: lead1.lead.id,
      customerId: null,
      productId: null,
      pipelineId: 'edu-telesales-sashi',
      stageKey: 'c3_l0_new',
      title: 'Deal 1 — Sashi L0',
      expectedValueMinor: 5_800_000,
      currency: 'VND',
      customFieldValues: {},
      actorId: salesA1,
      branchId: branch1.id,
      episodeKind: 'initial',
      configVersion: 2,
    });

    const movedDelay = await crmStore.moveDealStage({
      workspaceId: wsA,
      dealId: deal1.id,
      stageKey: 'l2_assessment',
      reason: 'Khách hẹn cuối tuần thi thử',
      actorId: salesA1,
      subStatusCategory: 'delay',
      subStatusReason: 'Hẹn gọi lại sau',
      configVersion: 2,
      unknownExceptions: { current_level: 'Chưa làm bài kiểm tra đầu vào' },
    });
    expect(movedDelay.deal.subStatusCategory).toBe('delay');
    expect(movedDelay.deal.subStatusReason).toBe('Hẹn gọi lại sau');
    expect(movedDelay.historyEntry.toSubStatusCategory).toBe('delay');
    expect(movedDelay.historyEntry.configVersion).toBe(2);
    expect(movedDelay.historyEntry.unknownExceptions).toEqual({
      current_level: 'Chưa làm bài kiểm tra đầu vào',
    });

    const repeatDeal = await crmStore.createDeal({
      workspaceId: wsA,
      leadId: lead1.lead.id,
      customerId: null,
      productId: null,
      pipelineId: 'edu-telesales-sashi',
      stageKey: 'c3_l0_new',
      title: 'Deal 2 — Repeat N3',
      expectedValueMinor: 7_200_000,
      currency: 'VND',
      customFieldValues: {},
      actorId: salesA1,
      branchId: branch1.id,
      episodeKind: 'repeat_purchase',
      parentDealId: deal1.id,
      configVersion: 2,
    });
    expect(repeatDeal.episodeKind).toBe('repeat_purchase');
    expect(repeatDeal.parentDealId).toBe(deal1.id);

    const pipelineHistory = await opsStore.listPipelineHistory(wsA, 'edu-telesales-sashi');
    expect(pipelineHistory.length).toBe(3);
    expect(await opsStore.listPipelineHistory(wsB, 'edu-telesales-sashi')).toEqual([]);

    // 5. Audited bulk distribution proposal intent (responsibilityChanged: false)
    await opsStore.recordDistributionProposalIntent({
      workspaceId: wsA,
      leadId: lead1.lead.id,
      targetOwnerUserId: salesA2,
      note: 'Proposed shift handover',
      actorId: adminA,
    });
    const auditRes = await db.query<{ event_type: string; new_value: Record<string, unknown> }>(
      `SELECT event_type, new_value FROM audit_record
        WHERE workspace_id = $1
          AND entity_type = 'crm-distribution-proposal'
          AND entity_id = $2`,
      [wsA, lead1.lead.id],
    );
    expect(auditRes.rows).toHaveLength(1);
    expect(auditRes.rows[0]?.event_type).toBe('crm.bulk.distribution_proposal_requested');
    expect(auditRes.rows[0]?.new_value).toMatchObject({
      leadId: lead1.lead.id,
      targetOwnerUserId: salesA2,
      responsibilityChanged: false,
    });
  });
});
