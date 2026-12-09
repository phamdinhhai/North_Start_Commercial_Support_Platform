import { describe, expect, it } from 'vitest';
import type { CrmDeal, CrmDealStageHistoryEntry, CrmWorkspaceProfile } from './crm.types';
import {
  WEIGHTED_FORECAST_TRUTH_NOTICE,
  computeCommercialFunnelReports,
  evaluateDealRotting,
  previewWorkspaceConfigImpact,
  validateStageExitMandatoryFields,
} from './crm-governance.policy';
import {
  EDUCATION_SASHI_STARTER_KIT,
  STARTER_KIT_EDUCATION_SASHI_KEY,
  materializeStarterKitProfile,
} from './starter-kits';

function makeDeal(overrides: Partial<CrmDeal> & Pick<CrmDeal, 'id' | 'stageKey'>): CrmDeal {
  return {
    workspaceId: 'ws-01',
    leadId: `lead-${overrides.id}`,
    customerId: null,
    productId: null,
    pipelineId: 'edu-telesales-sashi',
    title: `Deal ${overrides.id}`,
    expectedValueMinor: 5_000_000,
    currency: 'VND',
    customFieldValues: {},
    createdBy: 'sales-1',
    createdAt: '2026-06-05T08:00:00.000Z',
    updatedAt: '2026-06-05T08:00:00.000Z',
    stageEnteredAt: '2026-06-05T08:00:00.000Z',
    subStatusCategory: 'active',
    subStatusReason: null,
    branchId: null,
    episodeKind: 'initial',
    parentDealId: null,
    ...overrides,
  };
}

function makeHistory(
  overrides: Partial<CrmDealStageHistoryEntry> & Pick<CrmDealStageHistoryEntry, 'id' | 'dealId' | 'toStageKey'>,
): CrmDealStageHistoryEntry {
  return {
    workspaceId: 'ws-01',
    pipelineId: 'edu-telesales-sashi',
    fromStageKey: null,
    reason: null,
    actorId: 'sales-1',
    recordedAt: '2026-06-05T09:00:00.000Z',
    fromSubStatusCategory: null,
    toSubStatusCategory: 'active',
    toSubStatusReason: null,
    configVersion: 1,
    unknownExceptions: {},
    ...overrides,
  };
}

describe('CRM Governance Policy — Wave 7 Pure Domain Logic', () => {
  describe('validateStageExitMandatoryFields (I-08 UNKNOWN honesty)', () => {
    const l2Stage = EDUCATION_SASHI_STARTER_KIT.pipelines[0].stages.find((s) => s.key === 'l2_assessment')!;
    const l0Stage = EDUCATION_SASHI_STARTER_KIT.pipelines[0].stages.find((s) => s.key === 'c3_l0_new')!;

    it('passes immediately when stage has no mandatoryFieldsOnExit (intake stage)', () => {
      const res = validateStageExitMandatoryFields(l0Stage, {}, {});
      expect(res).toEqual({ ok: true, usedUnknownExceptions: {} });
    });

    it('passes when all mandatory exit fields have populated values', () => {
      const res = validateStageExitMandatoryFields(l2Stage, { current_level: 'N4 / A2' });
      expect(res).toEqual({ ok: true, usedUnknownExceptions: {} });
    });

    it('blocks exit when mandatory field is missing and no UNKNOWN exception is provided', () => {
      const res = validateStageExitMandatoryFields(l2Stage, { current_level: '   ' });
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.missingFieldKeys).toEqual(['current_level']);
        expect(res.invalidUnknownExceptionKeys).toEqual([]);
        expect(res.message).toContain('I-08');
      }
    });

    it('allows exit with explicit UNKNOWN exception (both flat string and { reason } shape)', () => {
      const flatRes = validateStageExitMandatoryFields(l2Stage, {}, { current_level: 'Học viên chưa làm test đầu vào' });
      expect(flatRes).toEqual({
        ok: true,
        usedUnknownExceptions: { current_level: 'Học viên chưa làm test đầu vào' },
      });

      const objRes = validateStageExitMandatoryFields(
        l2Stage,
        {},
        { current_level: { reason: 'Phụ huynh gọi hỏi hộ, chưa rõ trình độ bé' } },
      );
      expect(objRes).toEqual({
        ok: true,
        usedUnknownExceptions: { current_level: 'Phụ huynh gọi hỏi hộ, chưa rõ trình độ bé' },
      });
    });

    it('rejects empty or too-short (< 3 chars) UNKNOWN exception reasons', () => {
      const res = validateStageExitMandatoryFields(l2Stage, {}, { current_level: 'no' });
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.missingFieldKeys).toEqual(['current_level']);
        expect(res.invalidUnknownExceptionKeys).toEqual(['current_level']);
      }
    });
  });

  describe('evaluateDealRotting (SLA decay & terminal safety)', () => {
    const l4Stage = EDUCATION_SASHI_STARTER_KIT.pipelines[0].stages.find((s) => s.key === 'l4_counseling')!; // rottingAfterDays: 4
    const l8Stage = EDUCATION_SASHI_STARTER_KIT.pipelines[0].stages.find((s) => s.key === 'l8_completed_won')!; // terminal

    it('returns healthy status below warningRatio (0.75)', () => {
      const deal = makeDeal({ id: 'd1', stageKey: 'l4_counseling', stageEnteredAt: '2026-06-01T00:00:00.000Z' });
      const status = evaluateDealRotting(deal, l4Stage, '2026-06-03T00:00:00.000Z');
      expect(status).toEqual({
        isRotting: false,
        isWarning: false,
        daysInStage: 2,
        rottingAfterDays: 4,
        ratio: 0.5,
      });
    });

    it('returns warning status at >= 0.75 ratio and < 1.0', () => {
      const deal = makeDeal({ id: 'd2', stageKey: 'l4_counseling', stageEnteredAt: '2026-06-01T00:00:00.000Z' });
      const status = evaluateDealRotting(deal, l4Stage, '2026-06-04T00:00:00.000Z');
      expect(status.isWarning).toBe(true);
      expect(status.isRotting).toBe(false);
      expect(status.daysInStage).toBe(3);
      expect(status.ratio).toBe(0.75);
    });

    it('returns rotting status when daysInStage >= rottingAfterDays', () => {
      const deal = makeDeal({ id: 'd3', stageKey: 'l4_counseling', stageEnteredAt: '2026-06-01T00:00:00.000Z' });
      const status = evaluateDealRotting(deal, l4Stage, '2026-06-06T00:00:00.000Z');
      expect(status.isRotting).toBe(true);
      expect(status.isWarning).toBe(false);
      expect(status.daysInStage).toBe(5);
      expect(status.ratio).toBe(1.25);
    });

    it('never rots deals in terminal stages or cancel sub-status', () => {
      const wonDeal = makeDeal({ id: 'd4', stageKey: 'l8_completed_won', stageEnteredAt: '2026-01-01T00:00:00.000Z' });
      expect(evaluateDealRotting(wonDeal, l8Stage, '2026-06-10T00:00:00.000Z')).toMatchObject({
        isRotting: false,
        isWarning: false,
        rottingAfterDays: null,
      });

      const cancelledDeal = makeDeal({
        id: 'd5',
        stageKey: 'l4_counseling',
        subStatusCategory: 'cancel',
        stageEnteredAt: '2026-01-01T00:00:00.000Z',
      });
      expect(evaluateDealRotting(cancelledDeal, l4Stage, '2026-06-10T00:00:00.000Z')).toMatchObject({
        isRotting: false,
        isWarning: false,
        rottingAfterDays: null,
      });
    });
  });

  describe('previewWorkspaceConfigImpact (non-destructive config versioning)', () => {
    const baseProfile: CrmWorkspaceProfile = materializeStarterKitProfile(
      'ws-01',
      STARTER_KIT_EDUCATION_SASHI_KEY,
      { configVersion: 2 },
    )!;

    it('blocks publishing when a removed stage still holds active deals', () => {
      const proposedPipelines = [
        {
          ...baseProfile.pipelines[0],
          stages: baseProfile.pipelines[0].stages.filter((s) => s.key !== 'l2_assessment'),
        },
      ];
      const activeDeals = [
        makeDeal({ id: 'deal-active-l2', stageKey: 'l2_assessment' }),
      ];

      const preview = previewWorkspaceConfigImpact(
        baseProfile,
        {
          pipelines: proposedPipelines,
          customFields: baseProfile.customFields,
          layoutPreset: baseProfile.layoutPreset,
          branchesEnabled: baseProfile.branchesEnabled,
          slaRottingDefaults: baseProfile.slaRottingDefaults,
          starterKitKey: baseProfile.starterKitKey,
        },
        activeDeals,
      );

      expect(preview.safeToPublish).toBe(false);
      expect(preview.nextConfigVersion).toBe(3);
      expect(preview.removedStagesWithActiveDeals).toHaveLength(1);
      expect(preview.removedStagesWithActiveDeals[0]).toMatchObject({
        pipelineId: 'edu-telesales-sashi',
        stageKey: 'l2_assessment',
        affectedDealCount: 1,
        affectedDealIds: ['deal-active-l2'],
      });
      expect(preview.warnings.some((w) => w.startsWith('BLOCKING:'))).toBe(true);
    });

    it('allows publishing when only safe renames, rotting edits, mandatory field additions, or empty stage removals occur', () => {
      const proposedStages = baseProfile.pipelines[0].stages
        .filter((s) => s.key !== 'l7_enrolled_claimed') // empty stage
        .map((s) => {
          if (s.key === 'l1_contacted') {
            return {
              ...s,
              label: 'L1 — Đã liên hệ lần 1',
              rottingAfterDays: 1,
              mandatoryFieldsOnExit: ['learning_goal'],
            };
          }
          return s;
        });

      const preview = previewWorkspaceConfigImpact(
        baseProfile,
        {
          pipelines: [{ ...baseProfile.pipelines[0], stages: proposedStages }],
          customFields: baseProfile.customFields.filter((f) => f.key !== 'preferred_schedule'),
          layoutPreset: baseProfile.layoutPreset,
          branchesEnabled: false,
          slaRottingDefaults: baseProfile.slaRottingDefaults,
          starterKitKey: baseProfile.starterKitKey,
        },
        [makeDeal({ id: 'deal-l1', stageKey: 'l1_contacted' })],
      );

      expect(preview.safeToPublish).toBe(true);
      expect(preview.nextConfigVersion).toBe(3);
      expect(preview.removedEmptyStages).toEqual([{ pipelineId: 'edu-telesales-sashi', stageKey: 'l7_enrolled_claimed' }]);
      expect(preview.renamedStages).toHaveLength(1);
      expect(preview.addedMandatoryFields).toEqual([
        { pipelineId: 'edu-telesales-sashi', stageKey: 'l1_contacted', addedFieldKeys: ['learning_goal'] },
      ]);
      expect(preview.changedRottingThresholds).toEqual([
        { pipelineId: 'edu-telesales-sashi', stageKey: 'l1_contacted', fromDays: 2, toDays: 1 },
      ]);
      expect(preview.removedCustomFieldKeys).toEqual(['preferred_schedule']);
      expect(preview.deprecatedCustomFieldKeys).toEqual([]);
      expect(preview.warnings.some((w) => w.includes('HISTORICAL COMPATIBILITY WARNING'))).toBe(true);
    });

    it('reports deprecated custom fields as non-destructive in deprecatedCustomFieldKeys without hard removal warning (§9.1)', () => {
      const archivedFields = baseProfile.customFields.map((f) =>
        f.key === 'preferred_schedule' ? { ...f, deprecated: true } : f,
      );

      const preview = previewWorkspaceConfigImpact(
        baseProfile,
        {
          pipelines: baseProfile.pipelines,
          customFields: archivedFields,
          layoutPreset: baseProfile.layoutPreset,
          branchesEnabled: baseProfile.branchesEnabled,
          slaRottingDefaults: baseProfile.slaRottingDefaults,
          starterKitKey: baseProfile.starterKitKey,
        },
        [],
      );

      expect(preview.safeToPublish).toBe(true);
      expect(preview.deprecatedCustomFieldKeys).toEqual(['preferred_schedule']);
      expect(preview.removedCustomFieldKeys).toEqual([]);
      expect(preview.warnings.some((w) => w.includes('archived/deprecated (non-destructive)'))).toBe(true);
      expect(preview.warnings.some((w) => w.includes('HISTORICAL COMPATIBILITY WARNING'))).toBe(false);
    });
  });

  describe('computeCommercialFunnelReports (all 4 perspectives + ADR-008 forecast truth)', () => {
    const pipeline = EDUCATION_SASHI_STARTER_KIT.pipelines[0];
    const windowStartIso = '2026-06-01T00:00:00.000Z';
    const windowEndIso = '2026-06-10T23:59:59.999Z';
    const nowIso = '2026-06-10T12:00:00.000Z';

    const deals: CrmDeal[] = [
      // Deal 1 (cohort, branch-hcm): progressed L0 -> L1 -> L2 -> L4 (currently active, rotting in L4 > 4d)
      makeDeal({
        id: 'd-1',
        stageKey: 'l4_counseling',
        expectedValueMinor: 10_000_000,
        createdAt: '2026-06-02T08:00:00.000Z',
        stageEnteredAt: '2026-06-04T08:00:00.000Z', // 6.17 days -> rotting (threshold 4d)
        subStatusCategory: 'active',
        branchId: 'branch-hcm',
      }),
      // Deal 2 (cohort, branch-hcm): progressed L0 -> L1 (currently delay, fresh)
      makeDeal({
        id: 'd-2',
        stageKey: 'l1_contacted',
        expectedValueMinor: 4_000_000,
        createdAt: '2026-06-08T08:00:00.000Z',
        stageEnteredAt: '2026-06-09T12:00:00.000Z', // 1 day -> healthy (threshold 2d)
        subStatusCategory: 'delay',
        subStatusReason: 'Hẹn gọi lại sau',
        branchId: 'branch-hcm',
      }),
      // Deal 3 (cohort, branch-hcm): progressed L0 -> L1 -> cancelled (must NOT count in remainingStatus!)
      makeDeal({
        id: 'd-3',
        stageKey: 'l1_contacted',
        expectedValueMinor: 6_000_000,
        createdAt: '2026-06-03T08:00:00.000Z',
        stageEnteredAt: '2026-06-03T09:00:00.000Z',
        subStatusCategory: 'cancel',
        subStatusReason: 'Sai số / Không nhu cầu',
        branchId: 'branch-hcm',
      }),
      // Deal 4 (cohort, branch-hcm): terminal Won L8 (must NOT count in remainingStatus!)
      makeDeal({
        id: 'd-4',
        stageKey: 'l8_completed_won',
        expectedValueMinor: 8_000_000,
        createdAt: '2026-06-01T10:00:00.000Z',
        stageEnteredAt: '2026-06-09T10:00:00.000Z',
        subStatusCategory: 'active',
        branchId: 'branch-hcm',
      }),
      // Deal 5 (pre-window deal, branch-hcm): NOT in cohort, still open in L2 -> counts in remainingStatus + window transitions!
      makeDeal({
        id: 'd-5',
        stageKey: 'l2_assessment',
        expectedValueMinor: 5_000_000,
        createdAt: '2026-05-20T08:00:00.000Z',
        stageEnteredAt: '2026-06-08T00:00:00.000Z', // 2.5 days -> warning (threshold 3d, ratio 0.833 >= 0.75)
        subStatusCategory: 'active',
        branchId: 'branch-hcm',
      }),
      // Deal 6 (other branch): excluded when filtering by branch-hcm
      makeDeal({
        id: 'd-6',
        stageKey: 'c3_l0_new',
        expectedValueMinor: 9_000_000,
        createdAt: '2026-06-05T08:00:00.000Z',
        stageEnteredAt: '2026-06-05T08:00:00.000Z',
        subStatusCategory: 'active',
        branchId: 'branch-hn',
      }),
    ];

    const history: CrmDealStageHistoryEntry[] = [
      makeHistory({ id: 'h-1', dealId: 'd-1', fromStageKey: null, toStageKey: 'c3_l0_new', recordedAt: '2026-06-02T08:00:00.000Z' }),
      makeHistory({ id: 'h-2', dealId: 'd-1', fromStageKey: 'c3_l0_new', toStageKey: 'l1_contacted', recordedAt: '2026-06-02T10:00:00.000Z' }),
      makeHistory({ id: 'h-3', dealId: 'd-1', fromStageKey: 'l1_contacted', toStageKey: 'l2_assessment', recordedAt: '2026-06-03T10:00:00.000Z' }),
      makeHistory({ id: 'h-4', dealId: 'd-1', fromStageKey: 'l2_assessment', toStageKey: 'l4_counseling', recordedAt: '2026-06-04T08:00:00.000Z' }),
      makeHistory({ id: 'h-5', dealId: 'd-2', fromStageKey: 'c3_l0_new', toStageKey: 'l1_contacted', toSubStatusCategory: 'delay', recordedAt: '2026-06-09T12:00:00.000Z' }),
      makeHistory({ id: 'h-6', dealId: 'd-3', fromStageKey: 'c3_l0_new', toStageKey: 'l1_contacted', toSubStatusCategory: 'cancel', recordedAt: '2026-06-03T09:00:00.000Z' }),
      makeHistory({ id: 'h-7', dealId: 'd-4', fromStageKey: 'c3_l0_new', toStageKey: 'l8_completed_won', recordedAt: '2026-06-09T10:00:00.000Z' }),
      // Pre-window deal transitioned into L2 inside the window
      makeHistory({ id: 'h-8', dealId: 'd-5', fromStageKey: 'l1_contacted', toStageKey: 'l2_assessment', recordedAt: '2026-06-08T00:00:00.000Z' }),
      // Out-of-window event (must NOT count in statusOccurrence)
      makeHistory({ id: 'h-9', dealId: 'd-5', fromStageKey: 'c3_l0_new', toStageKey: 'l1_contacted', recordedAt: '2026-05-25T00:00:00.000Z' }),
      // Other branch event (must be excluded when branchId='branch-hcm')
      makeHistory({ id: 'h-10', dealId: 'd-6', fromStageKey: null, toStageKey: 'c3_l0_new', recordedAt: '2026-06-05T08:00:00.000Z' }),
    ];

    it('computes all 4 perspectives accurately with branch scoping and ADR-008 forecast disclaimer', () => {
      const report = computeCommercialFunnelReports({
        pipeline,
        deals,
        history,
        windowStartIso,
        windowEndIso,
        branchId: 'branch-hcm',
        nowIso,
      });

      expect(report.cohortSize).toBe(4);
      expect(report.branchId).toBe('branch-hcm');
      expect(report.revenueTruthNotice).toBe(WEIGHTED_FORECAST_TRUTH_NOTICE);
      expect(report.revenueTruthNotice).toContain('NEVER Verified Revenue');

      // 1. funnelConversion: all 4 cohort deals touched L0; 3 touched L1 (d-1, d-2, d-3); 1 touched L4 (d-1); 1 touched L8 (d-4)
      const byConv = new Map(report.funnelConversion.map((r) => [r.stageKey, r]));
      expect(byConv.get('c3_l0_new')).toMatchObject({ reachedCount: 4, conversionPct: 100 });
      expect(byConv.get('l1_contacted')).toMatchObject({ reachedCount: 3, conversionPct: 75 });
      expect(byConv.get('l4_counseling')).toMatchObject({ reachedCount: 1, conversionPct: 25 });
      expect(byConv.get('l8_completed_won')).toMatchObject({ reachedCount: 1, conversionPct: 25 });

      // 2. funnelStatus: current stage & sub-status of the 4 cohort deals
      const byStatus = new Map(report.funnelStatus.map((r) => [r.stageKey, r]));
      expect(byStatus.get('l1_contacted')).toMatchObject({
        totalCount: 2,
        activeCount: 0,
        delayCount: 1,
        cancelCount: 1,
        shareOfCohortPct: 50,
      });
      expect(byStatus.get('l4_counseling')).toMatchObject({ totalCount: 1, activeCount: 1, shareOfCohortPct: 25 });
      expect(byStatus.get('l8_completed_won')).toMatchObject({ totalCount: 1, activeCount: 1, shareOfCohortPct: 25 });

      // 3. statusOccurrence: events inside window for branch-hcm (includes d-5's in-window move to L2, excludes May event & branch-hn)
      const byOcc = new Map(report.statusOccurrence.map((r) => [r.stageKey, r]));
      expect(byOcc.get('l1_contacted')).toMatchObject({
        transitionCount: 3,
        activeCount: 1,
        delayCount: 1,
        cancelCount: 1,
        uniqueDealCount: 3,
      });
      expect(byOcc.get('l2_assessment')).toMatchObject({
        transitionCount: 2, // d-1 + d-5
        uniqueDealCount: 2,
      });

      // 4. remainingStatus: only open non-terminal deals (d-1 in L4, d-2 in L1 delay, d-5 in L2 warning)
      // d-3 (cancel) and d-4 (terminal L8) are excluded; d-6 (branch-hn) is excluded
      expect(report.remainingStatus.metricKind).toBe('weighted_pipeline_forecast_not_verified_revenue');
      expect(report.remainingStatus.totalOpenDeals).toBe(3);
      expect(report.remainingStatus.totalDelayDeals).toBe(1);
      expect(report.remainingStatus.totalWarningDeals).toBe(1);
      expect(report.remainingStatus.totalRottingDeals).toBe(1);
      // Expected total: 10M (d-1) + 4M (d-2) + 5M (d-5) = 19,000,000
      expect(report.remainingStatus.expectedValueMinorTotal).toBe(19_000_000);
      // Weighted forecast: 10M*55% (5.5M) + 4M*15% (0.6M) + 5M*30% (1.5M) = 7,600,000
      expect(report.remainingStatus.weightedForecastMinorTotal).toBe(7_600_000);
      expect(report.remainingStatus.stages.some((s) => s.stageKey === 'l8_completed_won')).toBe(false);
    });
  });
});
