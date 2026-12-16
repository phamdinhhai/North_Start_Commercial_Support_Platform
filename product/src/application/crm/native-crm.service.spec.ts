import { describe, expect, it, vi } from 'vitest';
import { ManualAdapter } from '../../adapters/manual/manual-adapter';
import type { LeadId } from '../../domain/lead/lead';
import { AuditStore } from '../../infra/audit/audit-store';
import { InMemoryNativeCrmStore } from '../../infra/crm/in-memory-native-crm.store';
import { InMemoryPilotStore } from '../../infra/pilot/in-memory-pilot.store';
import { RbacService } from '../../infra/rbac/rbac.service';
import type { AuthContext } from '../../ports/auth';
import type { IdentityGraphStore } from '../../ports/identity-graph';
import { NativeCrmError } from '../../ports/native-crm';
import { PilotLoopService } from '../pilot/pilot-loop.service';
import { NativeCrmService } from './native-crm.service';

function makeHarness(dataClassification: 'real' | 'synthetic' = 'real') {
  const crmStore = new InMemoryNativeCrmStore();
  const auditStore = new AuditStore();
  const pilotStore = new InMemoryPilotStore(auditStore);
  const adapter = new ManualAdapter();
  const pilotLoop = new PilotLoopService(pilotStore, adapter, dataClassification === 'synthetic');
  const rbac = new RbacService();
  const service = new NativeCrmService(crmStore, pilotLoop, rbac, () => ({ dataClassification }));
  return { crmStore, pilotStore, pilotLoop, rbac, service };
}

const WS_A = 'ws-edu-a';
const WS_B = 'ws-edu-b';

const adminA: AuthContext = { workspaceId: WS_A, userId: 'u-admin', role: 'admin', isDemo: false };
const managerA: AuthContext = { workspaceId: WS_A, userId: 'u-manager', role: 'manager', isDemo: false };
const salesA1: AuthContext = { workspaceId: WS_A, userId: 'u-sales-1', role: 'sales', isDemo: false };
const salesA2: AuthContext = { workspaceId: WS_A, userId: 'u-sales-2', role: 'sales', isDemo: false };
const viewerA: AuthContext = { workspaceId: WS_A, userId: 'u-viewer', role: 'viewer', isDemo: false };
const adminB: AuthContext = { workspaceId: WS_B, userId: 'u-admin-b', role: 'admin', isDemo: false };

describe('NativeCrmService — Canonical Invariants & Education Profile', () => {
  it('defaults to industry-neutral general_sales_default profile (§9.4) and restricts profile updates to admin only', async () => {
    const { service } = makeHarness();

    const defaultProfile = await service.getProfile(viewerA);
    expect(defaultProfile.profileKey).toBe('general_sales_default');
    expect(defaultProfile.operatingMode).toBe('native_crm');
    expect(defaultProfile.pipelines[0]?.id).toBe('general-sales-default');
    expect(defaultProfile.pipelines[0]?.stages).toHaveLength(5);

    await expect(
      service.saveProfile(managerA, {
        displayName: 'Custom Edu',
        operatingMode: 'crm_connected',
        customFields: defaultProfile.customFields,
        pipelines: defaultProfile.pipelines,
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });

    const saved = await service.saveProfile(adminA, {
      displayName: 'Trung tâm Nhật ngữ Sakurako',
      operatingMode: 'crm_connected',
      customFields: defaultProfile.customFields,
      pipelines: defaultProfile.pipelines,
    });
    expect(saved.displayName).toBe('Trung tâm Nhật ngữ Sakurako');
    expect(saved.operatingMode).toBe('crm_connected');
    expect(saved.isDefault).toBe(false);
  });

  it('seeds 4 Education starter courses idempotently and supports catalog upsert', async () => {
    const { service } = makeHarness();

    const firstSeed = await service.seedEducationCatalog(managerA);
    expect(firstSeed.items.map((i) => i.code)).toEqual([
      'KAIWA-SO-CAP',
      'JLPT-N4',
      'JLPT-N3',
      'KAIWA-1-1',
    ]);

    const secondSeed = await service.seedEducationCatalog(adminA);
    expect(secondSeed.items.map((i) => i.id)).toEqual(firstSeed.items.map((i) => i.id));

    await expect(
      service.upsertCatalogItem(salesA1, { code: 'IELTS-65', name: 'IELTS 6.5', priceMinor: 8_000_000 }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });

    const upserted = await service.upsertCatalogItem(managerA, {
      code: 'JLPT-N2',
      name: 'Luyện thi JLPT N2',
      category: 'course',
      priceMinor: 9_500_000,
      currency: 'VND',
      durationLabel: '6 tháng',
      active: true,
    });
    expect(upserted.item.code).toBe('JLPT-N2');
    expect((await service.listCatalog(salesA1)).items).toHaveLength(5);
  });

  it('enforces I-06/ID-1 (duplicate candidate observation only, zero auto-merge) and I-07/I-12 intake', async () => {
    const { service, pilotLoop } = makeHarness('real');
    const seeded = await service.seedEducationCatalog(adminA);
    const kaiwa = seeded.items.find((i) => i.code === 'KAIWA-SO-CAP')!;

    // Existing Customer with phone 0912 345 678
    const existingCustomer = await service.createCustomer(salesA1, {
      displayName: 'Nguyễn Minh Anh',
      phone: '0912 345 678',
      email: 'minhanh@example.com',
    });

    // Governed Lead Intake with same phone in +84 format -> creates separate Lead + Deal, flags candidate, NEVER auto-merges!
    const intake = await service.intakeLead(salesA1, {
      intakeMode: 'manual_capture',
      displayName: 'Minh Anh hỏi Kaiwa',
      utterance: 'Em muốn học Kaiwa sơ cấp buổi tối 2-4-6',
      sourceChannel: 'zalo',
      phone: '+84 912-345-678',
      customFieldValues: { current_level: 'Beginner / Mất gốc', target_course: 'KAIWA-SO-CAP' },
      createDeal: true,
      productId: kaiwa.id,
    });

    expect(intake.status).toBe('New');
    expect(intake.isSynthetic).toBe(false);
    expect(intake.dealId).toBeTruthy();
    expect(intake.duplicateCandidates).toHaveLength(1);
    expect(intake.duplicateCandidates[0]).toMatchObject({
      entityType: 'customer',
      entityId: existingCustomer.customer.id,
      matchKind: 'phone',
      autoMerged: false,
    });

    // Verify canonical Lead exists in PilotLoopService with immutable envelope (I-07/I-12) and no auto-link (I-01/I-06)
    const canonical = await pilotLoop.get(intake.leadId as LeadId);
    expect(canonical?.lead.id).toBe(intake.leadId);
    expect(canonical?.sourceEnvelopeId).toBeTruthy();
    const context = await service.getLeadContext(salesA1, intake.leadId);
    expect(context.linkedCustomer).toBeNull();
    expect(context.deals).toHaveLength(1);
    expect(context.deals[0]?.stageKey).toBe('new_inquiry');
    expect(context.deals[0]?.expectedValueMinor).toBe(4_500_000);
  });

  it('enforces I-01/I-05/ID-1 manual reversible customer-lead link and unlink', async () => {
    const { service } = makeHarness('real');
    const cust = await service.createCustomer(adminA, {
      displayName: 'Trần Hoàng Nam',
      phone: '0988111222',
    });
    const lead = await service.intakeLead(salesA1, {
      intakeMode: 'manual_capture',
      displayName: 'Hoàng Nam JLPT N4',
      utterance: 'Cho mình xin lịch khai giảng N4',
      sourceChannel: 'pancake',
      phone: '0988111222',
    });

    // Sales cannot manually link Customer <-> Lead (admin/manager only)
    await expect(
      service.linkCustomerLead(salesA1, cust.customer.id, {
        leadId: lead.leadId,
        reason: 'Matched phone',
        evidenceRef: 'call-log-001',
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });

    // Manager links with reason + evidenceRef
    const linked = await service.linkCustomerLead(managerA, cust.customer.id, {
      leadId: lead.leadId,
      reason: 'Verified same learner on phone call',
      evidenceRef: 'zalo-msg-9921',
    });
    expect(linked.link.action).toBe('link');
    expect(linked.link.evidenceRef).toBe('zalo-msg-9921');

    const ctxAfterLink = await service.getLeadContext(salesA1, lead.leadId);
    expect(ctxAfterLink.linkedCustomer?.customer.id).toBe(cust.customer.id);

    // Duplicate active link refused with 409
    await expect(
      service.linkCustomerLead(managerA, cust.customer.id, {
        leadId: lead.leadId,
        reason: 'Duplicate attempt',
        evidenceRef: 'ref-2',
      }),
    ).rejects.toMatchObject({ code: 'LINK_CONFLICT', status: 409 });

    // Reversible append-only unlink
    const unlinked = await service.unlinkCustomerLead(adminA, cust.customer.id, {
      leadId: lead.leadId,
      reason: 'Shared family phone — separate learners',
    });
    expect(unlinked.link.action).toBe('unlink');
    expect(unlinked.link.supersedesLinkId).toBe(linked.link.id);

    const ctxAfterUnlink = await service.getLeadContext(salesA1, lead.leadId);
    expect(ctxAfterUnlink.linkedCustomer).toBeNull();

    // Full append-only history preserved on Customer 360
    const detail = await service.getCustomer(adminA, cust.customer.id);
    expect(detail.linkedLeadIds).toEqual([]);
    expect(detail.linkHistory).toHaveLength(2);
    expect(detail.linkHistory[0]?.action).toBe('unlink');
    expect(detail.linkHistory[1]?.action).toBe('link');
  });

  it('enforces I-09 Lead-scoped RBAC (403 unauthorized sales, 404 cross-workspace) and CE-1 Deal stage separation', async () => {
    const { service, pilotLoop, crmStore } = makeHarness('real');

    const lead1 = await service.intakeLead(salesA1, {
      intakeMode: 'manual_capture',
      displayName: 'Học viên Sales 1',
      utterance: 'Tư vấn N3 cấp tốc',
      sourceChannel: 'hotline',
      createDeal: true,
      expectedValueMinor: 7_200_000,
    });
    const lead2 = await service.intakeLead(salesA2, {
      intakeMode: 'manual_capture',
      displayName: 'Học viên Sales 2',
      utterance: 'Tư vấn Kaiwa 1-1',
      sourceChannel: 'website',
      createDeal: true,
      expectedValueMinor: 12_000_000,
    });

    // Sales 2 cannot access Sales 1's lead CRM context (403)
    await expect(service.getLeadContext(salesA2, lead1.leadId)).rejects.toMatchObject({
      code: 'LEAD_ACCESS_DENIED',
      status: 403,
    });

    // Cross-workspace admin gets 404 (invisible)
    await expect(service.getLeadContext(adminB, lead1.leadId)).rejects.toMatchObject({
      code: 'LEAD_NOT_FOUND',
      status: 404,
    });

    // Sales 1 listDeals sees ONLY their own lead's deal; Manager sees both!
    const sales1Deals = await service.listDeals(salesA1);
    expect(sales1Deals.items.map((d) => d.leadId)).toEqual([lead1.leadId]);
    expect(sales1Deals.stages).toHaveLength(5);

    const managerDeals = await service.listDeals(managerA);
    expect(managerDeals.items).toHaveLength(2);

    // Sales 2 cannot move Sales 1's deal stage (403)
    await expect(
      service.moveDealStage(salesA2, lead1.dealId!, { stageKey: 'qualified' }),
    ).rejects.toMatchObject({ code: 'LEAD_ACCESS_DENIED', status: 403 });

    // Sales 1 moves Deal stage -> updates crm_deal + appends history WITHOUT mutating canonical Lead status (CE-1!)
    const moved = await service.moveDealStage(salesA1, lead1.dealId!, {
      stageKey: 'proposal_sent',
      reason: 'Đã làm bài test đầu vào, gửi lộ trình N3',
    });
    expect(moved.deal.stageKey).toBe('proposal_sent');
    expect(moved.historyEntry.fromStageKey).toBe('new_inquiry');
    expect(moved.historyEntry.toStageKey).toBe('proposal_sent');
    expect(moved.canonicalStateMutated).toBe(false);

    const canonicalAfterMove = await pilotLoop.get(lead1.leadId as LeadId);
    expect(canonicalAfterMove?.lead.status).toBe('New');

    const history = await crmStore.listDealStageHistory(WS_A, lead1.dealId!);
    expect(history).toHaveLength(2);

    // Invalid stage rejected with 400
    await expect(
      service.moveDealStage(salesA1, lead1.dealId!, { stageKey: 'nonexistent_stage' }),
    ).rejects.toBeInstanceOf(NativeCrmError);
  });

  it('previews CSV batch without mutating and commits valid rows honoring skipDuplicates', async () => {
    const { service } = makeHarness('real');
    await service.createCustomer(adminA, { displayName: 'Existing Learner', phone: '0909000111' });

    const payload = {
      rows: [
        {
          displayName: 'Nguyễn A',
          utterance: 'Muốn học Kaiwa',
          phone: '0909 000 111',
          targetCourse: 'KAIWA-SO-CAP',
          currentLevel: 'Chưa biết',
        },
        {
          displayName: 'Trần B',
          utterance: 'Đăng ký N4',
          phone: '0909 000 222',
          email: 'tranb@example.com',
          targetCourse: 'JLPT-N4',
        },
        {
          displayName: 'Trần B (trùng trong CSV)',
          utterance: 'Hỏi thêm lịch học',
          phone: '+84909000222',
        },
        {
          displayName: '',
          utterance: 'Thiếu tên',
        },
      ],
    };

    // Preview does not mutate anything
    const preview = await service.previewCsvImport(managerA, payload);
    expect(preview.totalRows).toBe(4);
    expect(preview.validCount).toBe(3);
    expect(preview.invalidCount).toBe(1);
    expect(preview.duplicateCount).toBe(2); // row 1 matches workspace customer, row 3 matches row 2 in batch
    expect(preview.rows[0]?.isDuplicate).toBe(true);
    expect(preview.rows[2]?.batchDuplicateOfRow).toBe(2);
    expect(preview.rows[3]?.valid).toBe(false);

    // Commit with skipDuplicates=true skips row 1 (existing customer) and row 3 (duplicate of row 2 just imported)
    const committed = await service.commitCsvImport(managerA, { ...payload, skipDuplicates: true });
    expect(committed.importedCount).toBe(1);
    expect(committed.skippedDuplicateCount).toBe(2);
    expect(committed.failedCount).toBe(1);
    expect(committed.results[1]?.outcome).toBe('imported');
    expect(committed.results[1]?.leadId).toBeTruthy();

    // Sales cannot call CSV import (admin/manager only)
    await expect(service.previewCsvImport(salesA1, payload)).rejects.toMatchObject({
      code: 'FORBIDDEN',
      status: 403,
    });
  });

  it('derives isSynthetic=true from server runtime classification when synthetic mode is active', async () => {
    const { service } = makeHarness('synthetic');
    const result = await service.intakeLead(salesA1, {
      intakeMode: 'conversation_link',
      displayName: 'Synthetic Learner',
      utterance: 'Test conversation intake',
      sourceChannel: 'pancake',
      conversationId: 'conv-synthetic-01',
    });
    expect(result.isSynthetic).toBe(true);
  });

  it('enforces I-09 Lead-scoped Customer 360 access for sales while preserving admin/manager full visibility and denying viewer/demo', async () => {
    const { service } = makeHarness('real');

    const cust1 = await service.createCustomer(adminA, { displayName: 'Khách hàng Sales 1', phone: '0901111222' });
    const cust2 = await service.createCustomer(adminA, { displayName: 'Khách hàng Sales 2', phone: '0902222333' });
    const unlinkedCust = await service.createCustomer(adminA, { displayName: 'Khách hàng chưa gắn Lead', phone: '0903333444' });

    const lead1 = await service.intakeLead(salesA1, {
      intakeMode: 'manual_capture',
      displayName: 'Lead của Sales 1',
      utterance: 'Tư vấn N4',
      sourceChannel: 'zalo',
      createDeal: true,
    });
    const lead2 = await service.intakeLead(salesA2, {
      intakeMode: 'manual_capture',
      displayName: 'Lead của Sales 2',
      utterance: 'Tư vấn N3',
      sourceChannel: 'hotline',
      createDeal: true,
    });

    await service.linkCustomerLead(managerA, cust1.customer.id, {
      leadId: lead1.leadId,
      reason: 'Matched verified caller',
      evidenceRef: 'call-rec-01',
    });
    await service.linkCustomerLead(managerA, cust2.customer.id, {
      leadId: lead2.leadId,
      reason: 'Matched verified caller',
      evidenceRef: 'call-rec-02',
    });

    // Sales 1 sees only cust1 in listCustomers and can open cust1 Customer 360
    const sales1List = await service.listCustomers(salesA1);
    expect(sales1List.items.map((c) => c.id)).toEqual([cust1.customer.id]);
    const cust1Detail = await service.getCustomer(salesA1, cust1.customer.id);
    expect(cust1Detail.customer.id).toBe(cust1.customer.id);
    expect(cust1Detail.linkedLeadIds).toEqual([lead1.leadId]);

    // Sales 1 is denied (403) on unrelated cust2 and unlinked customer
    await expect(service.getCustomer(salesA1, cust2.customer.id)).rejects.toMatchObject({
      code: 'LEAD_ACCESS_DENIED',
      status: 403,
    });
    await expect(service.getCustomer(salesA1, unlinkedCust.customer.id)).rejects.toMatchObject({
      code: 'LEAD_ACCESS_DENIED',
      status: 403,
    });

    // Admin & manager retain full workspace visibility across all 3 customers
    expect((await service.listCustomers(adminA)).items).toHaveLength(3);
    expect((await service.listCustomers(managerA)).items).toHaveLength(3);
    expect((await service.getCustomer(managerA, cust2.customer.id)).customer.id).toBe(cust2.customer.id);

    // Viewer and demo remain restricted (403) per ADR-006
    const demoViewer: AuthContext = { workspaceId: 'demo:ws-edu-a', userId: 'u-demo', role: 'viewer', isDemo: true };
    await expect(service.listCustomers(viewerA)).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });
    await expect(service.getCustomer(viewerA, cust1.customer.id)).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });
    await expect(service.listCustomers(demoViewer)).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });
    await expect(service.getCustomer(demoViewer, cust1.customer.id)).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });
  });

  it('records observation-only IdentityCandidate entries on intake when duplicates are found without blocking intake (GR02-F04)', async () => {
    const crmStore = new InMemoryNativeCrmStore();
    const auditStore = new AuditStore();
    const pilotStore = new InMemoryPilotStore(auditStore);
    const pilotLoop = new PilotLoopService(pilotStore, new ManualAdapter(), false);
    const rbac = new RbacService();
    const recordCandidate = vi.fn().mockRejectedValueOnce(new Error('transient store failure')).mockResolvedValue({
      id: 'cand-1',
      workspaceId: WS_A,
      sourceEntityType: 'lead',
      sourceEntityId: 'lead-x',
      matchedEntityType: 'customer',
      matchedEntityId: 'cust-x',
      matchSignal: 'phone_hmac_exact',
      evidenceTier: 'inferred',
      windowDays: 7,
      confidence: 0.9,
      rationale: 'match',
      evidenceRefs: [],
      status: 'pending_review',
      dismissReasonCode: null,
      dismissNote: null,
      reviewedBy: null,
      reviewedAt: null,
      createdAt: '2026-12-08T00:00:00Z',
      autoMerged: false as const,
    });
    const identityGraphStore = { recordCandidate } as unknown as IdentityGraphStore;
    const service = new NativeCrmService(
      crmStore,
      pilotLoop,
      rbac,
      () => ({ dataClassification: 'real' }),
      undefined,
      undefined,
      identityGraphStore,
    );

    const existing = await service.createCustomer(salesA1, {
      displayName: 'Phạm Thu Hà',
      phone: '0977111222',
    });

    // First intake: recordCandidate throws, intake still succeeds (non-blocking)
    const firstIntake = await service.intakeLead(salesA1, {
      intakeMode: 'manual_capture',
      displayName: 'Thu Hà hỏi lớp N3',
      utterance: 'Cho mình hỏi học phí N3',
      sourceChannel: 'zalo',
      phone: '+84 977-111-222',
    });
    expect(firstIntake.duplicateCandidates).toHaveLength(1);
    expect(recordCandidate).toHaveBeenCalledTimes(1);
    expect(recordCandidate).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: WS_A,
        sourceEntityType: 'lead',
        sourceEntityId: firstIntake.leadId,
        matchedEntityType: 'customer',
        matchedEntityId: existing.customer.id,
        matchSignal: 'phone_hmac_exact',
      }),
    );

    // Second intake: recordCandidate succeeds and does not auto-merge
    const secondIntake = await service.intakeLead(salesA1, {
      intakeMode: 'manual_capture',
      displayName: 'Thu Hà hỏi lại',
      utterance: 'Hỏi thêm lịch học',
      sourceChannel: 'pancake',
      phone: '0977111222',
    });
    expect(secondIntake.duplicateCandidates.length).toBeGreaterThanOrEqual(1);
    expect(recordCandidate.mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  it('allows Sales to view their own newly created unlinked Customer 360 while strictly denying other owners (§44)', async () => {
    const { service } = makeHarness('real');
    const salesOwnCust = await service.createCustomer(salesA1, { displayName: 'Khách Sales 1 tự tạo', phone: '0911000111' });
    const managerCust = await service.createCustomer(managerA, { displayName: 'Pham Minh Thu', phone: '0911000222' });

    const sales1List = await service.listCustomers(salesA1);
    expect(sales1List.items.map((c) => c.id)).toEqual([salesOwnCust.customer.id]);
    expect((await service.getCustomer(salesA1, salesOwnCust.customer.id)).customer.id).toBe(salesOwnCust.customer.id);

    await expect(service.getCustomer(salesA1, managerCust.customer.id)).rejects.toMatchObject({ code: 'LEAD_ACCESS_DENIED', status: 403 });
    expect((await service.listCustomers(salesA2)).items).toEqual([]);
    await expect(service.getCustomer(salesA2, salesOwnCust.customer.id)).rejects.toMatchObject({ code: 'LEAD_ACCESS_DENIED', status: 403 });
  });
});
