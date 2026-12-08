import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { ManualAdapter } from '../../adapters/manual/manual-adapter';
import { WEIGHTED_FORECAST_TRUTH_NOTICE } from '../../domain/crm/crm-governance.policy';
import {
  STARTER_KIT_B2B_CONSULTATIVE_KEY,
  STARTER_KIT_EDUCATION_SASHI_KEY,
} from '../../domain/crm/starter-kits';
import type { LeadId } from '../../domain/lead/lead';
import { AuditStore } from '../../infra/audit/audit-store';
import { InMemoryCrmOperationsStore } from '../../infra/crm/in-memory-crm-operations.store';
import { InMemoryNativeCrmStore } from '../../infra/crm/in-memory-native-crm.store';
import { InMemoryPilotStore } from '../../infra/pilot/in-memory-pilot.store';
import { RbacService } from '../../infra/rbac/rbac.service';
import type { AuthContext } from '../../ports/auth';
import type { DistributionOutcome } from '../../domain/distribution/distribution.types';
import type { DistributionProposalCommandService } from '../distribution/distribution-proposal.command';
import { PilotLoopService } from '../pilot/pilot-loop.service';
import { CrmOperationsService } from './crm-operations.service';
import { NativeCrmService } from './native-crm.service';

const WS_A = 'ws-w7-alpha';
const WS_B = 'ws-w7-beta';

const adminA: AuthContext = { workspaceId: WS_A, userId: 'u-admin-a', role: 'admin', isDemo: false };
const managerA: AuthContext = { workspaceId: WS_A, userId: 'u-manager-a', role: 'manager', isDemo: false };
const salesA1: AuthContext = { workspaceId: WS_A, userId: 'u-sales-a1', role: 'sales', isDemo: false };
const salesA2: AuthContext = { workspaceId: WS_A, userId: 'u-sales-a2', role: 'sales', isDemo: false };
const adminB: AuthContext = { workspaceId: WS_B, userId: 'u-admin-b', role: 'admin', isDemo: false };

function makeStubDistributionCommands(
  handler?: (leadId: LeadId) => DistributionOutcome,
): Pick<DistributionProposalCommandService, 'generateForLead'> {
  return {
    async generateForLead(cmd) {
      if (handler) return handler(cmd.leadId);
      const proposalId = randomUUID();
      return {
        kind: 'proposed',
        replayed: false,
        proposal: {
          proposalId,
          idempotencyKey: cmd.idempotencyKey,
          requestDigest: 'stub-digest',
          workspaceId: cmd.auth.workspaceId,
          leadId: cmd.leadId,
          proposedRecipientUserId: salesA2.userId,
          proposedByActorId: cmd.auth.userId,
          policyId: 'pol-default',
          policyRevision: 1,
          bucketKey: 'day:2026-06-15',
          dayKey: '2026-06-15',
          status: 'proposed',
          requiresRecipientAcceptance: true,
          ownershipMutated: false,
          leadStateMutated: false,
          fairnessDisclosure: {
            strategy: 'round_robin',
            policyId: 'pol-default',
            policyRevision: 1,
            capacityScope: 'per_policy',
            bucketKey: 'day:2026-06-15',
            tieBreaker: 'user_id_lexicographical',
            selectedUserId: salesA2.userId,
            candidateEvaluations: [],
          },
          createdAt: '2026-06-15T10:00:00.000Z',
        },
      };
    },
  };
}

function makeHarness(
  fixedNowIso = '2026-06-15T10:00:00.000Z',
  distributionCommands: Pick<DistributionProposalCommandService, 'generateForLead'> | null = makeStubDistributionCommands(),
) {
  const crmStore = new InMemoryNativeCrmStore();
  const opsStore = new InMemoryCrmOperationsStore(crmStore);
  const pilotStore = new InMemoryPilotStore(new AuditStore());
  const pilotLoop = new PilotLoopService(pilotStore, new ManualAdapter(), false);
  const rbac = new RbacService();
  const classify = () => ({ dataClassification: 'real' as const });
  const now = () => new Date(fixedNowIso);
  const nativeCrm = new NativeCrmService(crmStore, pilotLoop, rbac, classify, opsStore, now);
  const ops = new CrmOperationsService(
    crmStore,
    opsStore,
    nativeCrm,
    pilotLoop,
    rbac,
    classify,
    now,
    distributionCommands,
  );
  return { crmStore, opsStore, pilotLoop, nativeCrm, ops };
}

describe('Wave 7 — 7 Canonical Business Journeys (Owner Doctrine §15)', () => {
  it('W7-J01: new business operates immediately with opinionated defaults (intake -> deal -> stage move without forced config)', async () => {
    const { nativeCrm, pilotLoop } = makeHarness();

    const defaultProfile = await nativeCrm.getProfile(salesA1);
    expect(defaultProfile.isDefault).toBe(true);
    expect(defaultProfile.profileKey).toBe('general_sales_default');
    expect(defaultProfile.pipelines[0]?.stages.length).toBe(5);

    const intake = await nativeCrm.intakeLead(salesA1, {
      intakeMode: 'manual_capture',
      displayName: 'Nguyễn Văn An',
      utterance: 'Mình cần tư vấn khóa học buổi tối',
      sourceChannel: 'zalo',
      createDeal: true,
      expectedValueMinor: 4_500_000,
    });
    expect(intake.leadId).toBeTruthy();
    expect(intake.dealId).toBeTruthy();

    const moved = await nativeCrm.moveDealStage(salesA1, intake.dealId!, {
      stageKey: 'qualified',
      reason: 'Đã gọi xác nhận nhu cầu',
    });
    expect(moved.deal.stageKey).toBe('qualified');
    expect(moved.canonicalStateMutated).toBe(false);

    const canonical = await pilotLoop.get(intake.leadId as LeadId);
    expect(canonical?.lead.status).toBe('New');
  });

  it('W7-J02: Education/Telesales adapts education_telesales_sashi starter kit (L0..L8, delay/cancel, I-08 UNKNOWN exit exception, 4-perspective funnel + CSV injection neutralization)', async () => {
    const { nativeCrm, ops } = makeHarness();

    const applied = await ops.applyStarterKit(adminA, {
      starterKitKey: STARTER_KIT_EDUCATION_SASHI_KEY,
      seedCatalog: true,
      seedSmartViews: true,
      changeSummary: 'Adopt Sashi L0-L8 admissions pipeline',
    });
    expect(applied.profile.starterKitKey).toBe(STARTER_KIT_EDUCATION_SASHI_KEY);
    expect(applied.seededCatalogCount).toBe(4);
    expect(applied.seededSmartViewCount).toBe(3);

    const pipeline = applied.profile.pipelines[0]!;
    expect(pipeline.stages.map((s) => s.levelCode)).toEqual(['L0', 'L1', 'L2', 'L4', 'L6', 'L7', 'L8']);

    // Inject a formula-prefixed stage label via governed profile update to verify CSV formula neutralization
    const injectedPipeline = {
      ...pipeline,
      stages: pipeline.stages.map((s, idx) => (idx === 0 ? { ...s, label: '=HYPERLINK("http://evil")' } : s)),
    };
    await ops.saveGovernedProfile(adminA, {
      profileKey: applied.profile.profileKey,
      starterKitKey: STARTER_KIT_EDUCATION_SASHI_KEY,
      displayName: applied.profile.displayName,
      operatingMode: applied.profile.operatingMode,
      customFields: applied.profile.customFields,
      pipelines: [injectedPipeline],
      changeSummary: 'Test CSV neutralization on stage label',
    });

    const lead = await nativeCrm.intakeLead(salesA1, {
      intakeMode: 'manual_capture',
      displayName: 'Trần Minh Thư',
      utterance: 'Hỏi học phí N4 cấp tốc',
      sourceChannel: 'pancake',
      createDeal: true,
      expectedValueMinor: 5_800_000,
    });

    // Move L0 -> L1 (delay) -> L2
    await nativeCrm.moveDealStage(salesA1, lead.dealId!, {
      stageKey: 'l1_contacted',
      subStatusCategory: 'delay',
      subStatusReason: 'Hẹn gọi lại sau',
      reason: 'Khách bận giờ hành chính',
    });
    await nativeCrm.moveDealStage(salesA1, lead.dealId!, {
      stageKey: 'l2_assessment',
      subStatusCategory: 'active',
      reason: 'Khách đồng ý làm bài test',
    });

    // Contextual mandatory exit gate on L2 (`current_level`) blocks transition without value or UNKNOWN exception
    await expect(
      nativeCrm.moveDealStage(salesA1, lead.dealId!, {
        stageKey: 'l4_counseling',
        reason: 'Chuyển sang tư vấn học phí',
      }),
    ).rejects.toMatchObject({ code: 'MANDATORY_EXIT_FIELDS_MISSING', status: 422 });

    // I-08: Honest UNKNOWN exception passes exit gate and is preserved in stage history
    const movedWithUnknown = await nativeCrm.moveDealStage(salesA1, lead.dealId!, {
      stageKey: 'l4_counseling',
      reason: 'Tư vấn lộ trình tổng quan trước khi thi thử',
      unknownExceptions: { current_level: 'Học viên chưa thi đầu vào, hẹn cuối tuần' },
    });
    expect(movedWithUnknown.historyEntry.unknownExceptions).toEqual({
      current_level: 'Học viên chưa thi đầu vào, hẹn cuối tuần',
    });

    // 4-perspective Commercial Funnel Report (JSON + CSV with formula injection neutralized)
    const now = Date.now();
    const funnel = await ops.getCommercialFunnelReports(managerA, {
      pipelineId: pipeline.id,
      windowStart: new Date(now - 86_400_000).toISOString(),
      windowEnd: new Date(now + 86_400_000).toISOString(),
      format: 'csv',
    });
    expect(funnel.report.revenueTruthNotice).toBe(WEIGHTED_FORECAST_TRUTH_NOTICE);
    expect(funnel.report.funnelConversion.length).toBe(7);
    expect(funnel.report.funnelStatus.length).toBe(7);
    expect(funnel.report.statusOccurrence.length).toBe(7);
    expect(funnel.report.remainingStatus.metricKind).toBe('weighted_pipeline_forecast_not_verified_revenue');
    expect(funnel.report.remainingStatus.totalOpenDeals).toBe(1);
    expect(funnel.report.remainingStatus.weightedForecastMinorTotal).toBe(Math.round(5_800_000 * 0.55));
    expect(funnel.csv).toContain(`"'=HYPERLINK(""http://evil"")"`);
  });

  it('W7-J03: B2B consultative sales model configured purely via typed config with ZERO source-code changes', async () => {
    const { nativeCrm, ops } = makeHarness();

    const applied = await ops.applyStarterKit(adminA, {
      starterKitKey: STARTER_KIT_B2B_CONSULTATIVE_KEY,
      seedCatalog: false,
      seedSmartViews: true,
    });
    expect(applied.profile.layoutPreset).toBe('consultative_b2b');
    const b2bPipeline = applied.profile.pipelines[0]!;
    expect(b2bPipeline.id).toBe('b2b-consultative-default');
    expect(b2bPipeline.stages.every((s) => s.levelCode === null)).toBe(true);
    expect(applied.profile.customFields.map((f) => f.key)).toEqual([
      'company_size',
      'decision_maker_role',
      'implementation_quarter',
    ]);

    const b2bLead = await nativeCrm.intakeLead(salesA1, {
      intakeMode: 'manual_capture',
      displayName: 'Acme Corp — Enterprise Rollout',
      utterance: 'Need 200-seat annual rollout in Q3',
      sourceChannel: 'website',
      createDeal: true,
      expectedValueMinor: 500_000_000,
      currency: 'VND',
      customFieldValues: { company_size: '201–1000', decision_maker_role: 'VP Sales', implementation_quarter: 'Q3' },
    });

    await nativeCrm.moveDealStage(salesA1, b2bLead.dealId!, { stageKey: 'solution_design', reason: 'Discovery done' });
    await nativeCrm.moveDealStage(salesA1, b2bLead.dealId!, { stageKey: 'proposal_review', reason: 'Architecture approved' });

    const now = Date.now();
    const report = await ops.getCommercialFunnelReports(adminA, {
      pipelineId: b2bPipeline.id,
      from: new Date(now - 86_400_000).toISOString(),
      to: new Date(now + 86_400_000).toISOString(),
      format: 'json',
    });
    expect(report.report.remainingStatus.metricKind).toBe('weighted_pipeline_forecast_not_verified_revenue');
    expect(report.report.remainingStatus.weightedForecastMinorTotal).toBe(275_000_000);
    expect(report.report.revenueTruthNotice).toContain('NEVER Verified Revenue');
  });

  it('W7-J04: sales user manages Layer 5 personal Smart Views with zero admin approval while blocked (403) from workspace governance & bulk ops', async () => {
    const { ops } = makeHarness();

    // Ordinary sales creates & deletes personal Smart View freely
    const created = await ops.createSmartView(salesA1, {
      scope: 'personal',
      entityKind: 'deal',
      name: 'My Hot Follow-ups',
      filters: { stageKeys: ['course_counseling'] },
      isPinned: true,
    });
    expect(created.view.scope).toBe('personal');
    expect(created.view.ownerUserId).toBe(salesA1.userId);

    // Other sales user cannot see or delete salesA1's personal view
    const sales2Views = await ops.listSmartViews(salesA2, { entityKind: 'deal' });
    expect(sales2Views.items.some((v) => v.id === created.view.id)).toBe(false);
    await expect(ops.deleteSmartView(salesA2, created.view.id)).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });

    // Sales user blocked (403) from workspace shared views, starter kits, profile versioning & bulk ops
    await expect(
      ops.createSmartView(salesA1, { scope: 'workspace', entityKind: 'deal', name: 'Team View' }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });
    await expect(
      ops.applyStarterKit(salesA1, { starterKitKey: STARTER_KIT_EDUCATION_SASHI_KEY }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });
    await expect(ops.listProfileVersions(salesA1)).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });
    await expect(
      ops.bulkMoveDealStage(salesA1, { dealIds: [randomUUID()], stageKey: 'level_assessment' }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });
    await expect(
      ops.bulkProposeDistribution(salesA1, { leadIds: [randomUUID()], targetOwnerUserId: salesA2.userId }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });

    const deleted = await ops.deleteSmartView(salesA1, created.view.id);
    expect(deleted).toEqual({ deleted: true, viewId: created.view.id });
  });

  it('W7-J05: admin runs Impact Preview (409 CONFIG_IMPACT_BLOCKED on stage removal with active deal), publishes versioned config snapshot, and enables Branches', async () => {
    const { nativeCrm, ops } = makeHarness();
    const initialProfile = await nativeCrm.getProfile(adminA);

    // Put an active deal in `qualified`
    const intake = await nativeCrm.intakeLead(salesA1, {
      intakeMode: 'manual_capture',
      displayName: 'Phạm Quốc Bảo',
      utterance: 'Đăng ký tư vấn giải pháp',
      sourceChannel: 'hotline',
      createDeal: true,
    });
    await nativeCrm.moveDealStage(salesA1, intake.dealId!, { stageKey: 'qualified' });

    // Removing `qualified` must be flagged unsafe in Impact Preview and blocked with 409 on save
    const pipelineWithoutQualified = {
      ...initialProfile.pipelines[0]!,
      stages: initialProfile.pipelines[0]!.stages.filter((s) => s.key !== 'qualified'),
    };
    const preview = await ops.previewProfileImpact(adminA, {
      displayName: initialProfile.displayName,
      operatingMode: initialProfile.operatingMode,
      customFields: initialProfile.customFields,
      pipelines: [pipelineWithoutQualified],
    });
    expect(preview.safeToPublish).toBe(false);
    expect(preview.removedStagesWithActiveDeals).toHaveLength(1);
    expect(preview.removedStagesWithActiveDeals[0]?.affectedDealCount).toBe(1);

    await expect(
      ops.saveGovernedProfile(adminA, {
        displayName: initialProfile.displayName,
        operatingMode: initialProfile.operatingMode,
        customFields: initialProfile.customFields,
        pipelines: [pipelineWithoutQualified],
      }),
    ).rejects.toMatchObject({ code: 'CONFIG_IMPACT_BLOCKED', status: 409 });

    // Archiving a custom field (deprecated: true) is non-destructive and publishes cleanly (§9.1)
    const archivedFields = initialProfile.customFields.map((f) =>
      f.key === 'decision_timeline' ? { ...f, deprecated: true } : f,
    );
    const archivePreview = await ops.previewProfileImpact(adminA, {
      displayName: initialProfile.displayName,
      operatingMode: initialProfile.operatingMode,
      customFields: archivedFields,
      pipelines: initialProfile.pipelines,
    });
    expect(archivePreview.safeToPublish).toBe(true);
    expect(archivePreview.deprecatedCustomFieldKeys).toEqual(['decision_timeline']);
    expect(archivePreview.removedCustomFieldKeys).toEqual([]);

    // Non-destructive update enabling Branches publishes cleanly and appends immutable version snapshot
    const published = await ops.saveGovernedProfile(adminA, {
      displayName: 'Sakura Academy — Multi-Campus',
      operatingMode: 'native_crm',
      customFields: initialProfile.customFields,
      pipelines: initialProfile.pipelines,
      branchesEnabled: true,
      changeSummary: 'Enable campus branches',
    });
    expect(published.profile.branchesEnabled).toBe(true);
    expect(published.versionRecord.version).toBe(2);

    const versions = await ops.listProfileVersions(managerA);
    expect(versions.items).toHaveLength(1);
    expect(versions.items[0]?.changeSummary).toBe('Enable campus branches');

    const branchRes = await ops.upsertBranch(adminA, {
      code: 'HCM-Q1',
      name: 'Cơ sở Quận 1',
      timezone: 'Asia/Ho_Chi_Minh',
    });
    expect(branchRes.branch.code).toBe('HCM-Q1');
    const branches = await ops.listBranches(salesA1);
    expect(branches.items).toHaveLength(1);
  });

  it('W7-J06: preserves security (404 cross-workspace, 403 RBAC), append-only history, ADR-011 non-mutation, and Repeat-Purchase episode preserving prior Deal', async () => {
    const { nativeCrm, ops, pilotLoop } = makeHarness();

    const customer = await nativeCrm.createCustomer(adminA, {
      displayName: 'Lê Hoàng Yến',
      phone: '0909888777',
    });
    const firstLead = await nativeCrm.intakeLead(salesA1, {
      intakeMode: 'manual_capture',
      displayName: 'Hoàng Yến — Khóa N5',
      utterance: 'Đăng ký lớp N5',
      sourceChannel: 'zalo',
      createDeal: true,
      expectedValueMinor: 4_500_000,
    });
    await nativeCrm.linkCustomerLead(managerA, customer.customer.id, {
      leadId: firstLead.leadId,
      reason: 'Initial enrollment verified',
      evidenceRef: 'receipt-n5-001',
    });
    const moved1 = await nativeCrm.moveDealStage(salesA1, firstLead.dealId!, {
      stageKey: 'won_claimed',
      reason: 'Completed initial purchase',
    });
    expect(moved1.canonicalStateMutated).toBe(false);

    // Cross-workspace 404 & unauthorized sales 403 on deal history & repeat episode
    await expect(nativeCrm.listDealStageHistory(adminB, firstLead.dealId!)).rejects.toMatchObject({
      code: 'DEAL_NOT_FOUND',
      status: 404,
    });
    await expect(nativeCrm.listDealStageHistory(salesA2, firstLead.dealId!)).rejects.toMatchObject({
      code: 'LEAD_ACCESS_DENIED',
      status: 403,
    });
    await expect(
      ops.createRepeatPurchaseEpisode(adminB, customer.customer.id, {
        parentDealId: firstLead.dealId!,
        episodeKind: 'renewal',
      }),
    ).rejects.toMatchObject({ code: 'CUSTOMER_NOT_FOUND', status: 404 });

    // Repeat-Purchase episode creates brand-new Lead + Deal linked with evidence while preserving prior Deal
    const repeat = await ops.createRepeatPurchaseEpisode(salesA1, customer.customer.id, {
      parentDealId: firstLead.dealId!,
      episodeKind: 'repeat_purchase',
      title: 'Hoàng Yến — Khóa N4 tiếp nối',
      expectedValueMinor: 5_800_000,
      reason: 'Học viên tốt nghiệp N5 đăng ký tiếp lên N4',
    });
    expect(repeat.priorDealPreserved).toBe(true);
    expect(repeat.autoMerged).toBe(false);
    expect(repeat.newLeadId).not.toBe(firstLead.leadId);
    expect(repeat.newDeal.id).not.toBe(firstLead.dealId);
    expect(repeat.newDeal.parentDealId).toBe(firstLead.dealId);
    expect(repeat.newDeal.episodeKind).toBe('repeat_purchase');

    // Prior deal & its append-only history remain completely intact
    const priorHistory = await nativeCrm.listDealStageHistory(salesA1, firstLead.dealId!);
    expect(priorHistory.items).toHaveLength(2);
    expect((await pilotLoop.get(firstLead.leadId as LeadId))?.lead.status).toBe('New');
    expect((await pilotLoop.get(repeat.newLeadId as LeadId))?.lead.status).toBe('New');

    // GR02-F07: Repeat-Purchase episode succeeds when existing Customer has NO prior Deal (parentDealId omitted)
    const freshCustomer = await nativeCrm.createCustomer(salesA1, {
      displayName: 'Phạm Gia Hân',
      phone: '0918777666',
    });
    const noPriorRepeat = await ops.createRepeatPurchaseEpisode(salesA1, freshCustomer.customer.id, {
      episodeKind: 'renewal',
      title: 'Gia Hân — Gia hạn lộ trình mới',
      expectedValueMinor: 6_200_000,
      reason: 'Khách hàng cũ quay lại đăng ký mới chưa có Deal trước đó',
    });
    expect(noPriorRepeat.parentDealId).toBeNull();
    expect(noPriorRepeat.newDeal.parentDealId).toBeNull();
    expect(noPriorRepeat.newDeal.customerId).toBe(freshCustomer.customer.id);
    expect(noPriorRepeat.newDeal.episodeKind).toBe('renewal');
    expect(noPriorRepeat.priorDealPreserved).toBe(true);
    expect(noPriorRepeat.autoMerged).toBe(false);
    expect((await pilotLoop.get(noPriorRepeat.newLeadId as LeadId))?.lead.status).toBe('New');
    const freshDetail = await nativeCrm.getCustomer(salesA1, freshCustomer.customer.id);
    expect(freshDetail.linkedLeadIds).toEqual([noPriorRepeat.newLeadId]);
    expect(freshDetail.deals.map((d) => d.id)).toEqual([noPriorRepeat.newDeal.id]);
  });
});
