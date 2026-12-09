/**
 * Wave 7 — Pure CRM Flexibility & Governance Policies.
 *
 * ZERO infrastructure, NestJS, or persistence imports (strict domain purity).
 * - I-08: Explicit UNKNOWN exception handling for contextual mandatory exit fields (never force fabricated data).
 * - ADR-011 (CE-1): Pipeline stages, sub-statuses, and rotting are operational CRM state and never mutate canonical Lead state.
 * - ADR-008: Weighted Pipeline Forecast is strictly labeled forecast and never equated with Verified Revenue.
 */

import type {
  CrmCommercialFunnelReports,
  CrmConfigImpactPreview,
  CrmConfigImpactStageRemoval,
  CrmDeal,
  CrmDealRottingStatus,
  CrmDealStageHistoryEntry,
  CrmPipelineDefinition,
  CrmPipelineStageDefinition,
  CrmRemainingStatusRow,
  CrmSubStatusCategory,
  CrmWorkspaceProfile,
} from './crm.types';

const MS_PER_DAY = 86_400_000;
const MIN_UNKNOWN_REASON_LENGTH = 3;
const CONTROL_CHAR_REGEX = /[\u0000-\u001F\u007F]/;

export const WEIGHTED_FORECAST_TRUTH_NOTICE =
  'Weighted Pipeline Forecast (expectedValueMinor × probabilityPct / 100) is an operational pipeline forecast only and is NEVER Verified Revenue (ADR-008).';

export type UnknownExceptionInputValue = string | { readonly reason?: string | null } | null | undefined;

export type StageExitValidationResult =
  | { readonly ok: true; readonly usedUnknownExceptions: Readonly<Record<string, string>> }
  | {
      readonly ok: false;
      readonly missingFieldKeys: readonly string[];
      readonly invalidUnknownExceptionKeys: readonly string[];
      readonly message: string;
    };

function hasPopulatedValue(value: unknown): boolean {
  if (value === null || value === undefined) return false;
  if (typeof value === 'string') return value.trim().length > 0;
  if (typeof value === 'number') return Number.isFinite(value);
  if (typeof value === 'boolean') return true;
  if (Array.isArray(value)) return value.length > 0;
  return typeof value === 'object' ? Object.keys(value).length > 0 : false;
}

function extractUnknownReason(input: UnknownExceptionInputValue): string | null {
  if (typeof input === 'string') return input.trim();
  if (input && typeof input === 'object' && typeof input.reason === 'string') return input.reason.trim();
  return null;
}

const roundTo = (value: number, decimals: number): number => {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
};

const normalizeSubStatus = (category?: CrmSubStatusCategory | null): CrmSubStatusCategory =>
  category === 'delay' || category === 'cancel' ? category : 'active';

const isWithinWindow = (iso: string, startMs: number, endMs: number): boolean => {
  const ts = Date.parse(iso);
  return Number.isFinite(ts) && ts >= startMs && ts <= endMs;
};

export function isTerminalStage(
  stage: Pick<CrmPipelineStageDefinition, 'isTerminal' | 'canonicalStateHint'> | null | undefined,
): boolean {
  return Boolean(stage && (stage.isTerminal === true || stage.canonicalStateHint === 'Won' || stage.canonicalStateHint === 'Lost'));
}

/**
 * Validates contextual `mandatoryFieldsOnExit` before exiting a pipeline stage.
 * I-08: A field passes if populated OR backed by an explicit UNKNOWN exception reason (>= 3 chars).
 */
export function validateStageExitMandatoryFields(
  stage: Pick<CrmPipelineStageDefinition, 'key' | 'label' | 'mandatoryFieldsOnExit'>,
  fieldValues: Readonly<Record<string, unknown>> | null | undefined,
  unknownExceptions?: Readonly<Record<string, UnknownExceptionInputValue>> | null,
): StageExitValidationResult {
  const requiredKeys = stage.mandatoryFieldsOnExit ?? [];
  if (requiredKeys.length === 0) return { ok: true, usedUnknownExceptions: {} };

  const values = fieldValues ?? {};
  const exceptions = unknownExceptions ?? {};
  const usedUnknownExceptions: Record<string, string> = {};
  const missingFieldKeys: string[] = [];
  const invalidUnknownExceptionKeys: string[] = [];

  for (const fieldKey of requiredKeys) {
    if (hasPopulatedValue(values[fieldKey])) continue;

    const rawException = exceptions[fieldKey];
    const reason = extractUnknownReason(rawException);
    if (reason !== null && reason.length >= MIN_UNKNOWN_REASON_LENGTH && !CONTROL_CHAR_REGEX.test(reason)) {
      usedUnknownExceptions[fieldKey] = reason;
      continue;
    }

    missingFieldKeys.push(fieldKey);
    if (rawException !== undefined && rawException !== null) invalidUnknownExceptionKeys.push(fieldKey);
  }

  if (missingFieldKeys.length === 0) return { ok: true, usedUnknownExceptions };

  return {
    ok: false,
    missingFieldKeys,
    invalidUnknownExceptionKeys,
    message:
      `Stage "${stage.label}" (${stage.key}) requires [${missingFieldKeys.join(', ')}] before exit. ` +
      'Provide the field value or record an explicit UNKNOWN exception reason (>= 3 characters) rather than fabricating data (I-08).',
  };
}

/**
 * Evaluates SLA rotting deterministically for a Deal in its current stage.
 * Terminal stages (`isTerminal`, `Won`, `Lost`) and `cancel` sub-status deals never rot.
 */
export function evaluateDealRotting(
  deal: Pick<CrmDeal, 'stageEnteredAt' | 'updatedAt' | 'createdAt' | 'subStatusCategory'>,
  stage: Pick<CrmPipelineStageDefinition, 'rottingAfterDays' | 'isTerminal' | 'canonicalStateHint'> | null | undefined,
  nowIso: string,
  warningRatio = 0.75,
): CrmDealRottingStatus {
  const enteredMs = Date.parse(deal.stageEnteredAt ?? deal.updatedAt ?? deal.createdAt);
  const nowMs = Date.parse(nowIso);
  const rawDays = Number.isFinite(enteredMs) && Number.isFinite(nowMs) ? Math.max(0, (nowMs - enteredMs) / MS_PER_DAY) : 0;
  const daysInStage = roundTo(rawDays, 2);

  if (!stage || deal.subStatusCategory === 'cancel' || isTerminalStage(stage)) {
    return { isRotting: false, isWarning: false, daysInStage, rottingAfterDays: null, ratio: 0 };
  }

  const threshold = stage.rottingAfterDays ?? null;
  if (threshold === null || !Number.isFinite(threshold) || threshold <= 0) {
    return { isRotting: false, isWarning: false, daysInStage, rottingAfterDays: null, ratio: 0 };
  }

  const effectiveWarningRatio = Number.isFinite(warningRatio) && warningRatio > 0 && warningRatio < 1 ? warningRatio : 0.75;
  const ratio = roundTo(rawDays / threshold, 3);
  const isRotting = rawDays >= threshold;
  return {
    isRotting,
    isWarning: !isRotting && ratio >= effectiveWarningRatio,
    daysInStage,
    rottingAfterDays: threshold,
    ratio,
  };
}

/**
 * Computes non-destructive impact preview before publishing a new workspace CRM config version.
 * Blocks silent stage drops whenever active deals still occupy a removed stage.
 */
export function previewWorkspaceConfigImpact(
  currentProfile: CrmWorkspaceProfile,
  proposedProfile: Pick<
    CrmWorkspaceProfile,
    'pipelines' | 'customFields' | 'layoutPreset' | 'branchesEnabled' | 'slaRottingDefaults' | 'starterKitKey'
  >,
  activeDeals: readonly Pick<CrmDeal, 'id' | 'pipelineId' | 'stageKey' | 'subStatusCategory'>[],
): CrmConfigImpactPreview {
  const proposedStageMap = new Map<string, CrmPipelineStageDefinition>();
  for (const pipeline of proposedProfile.pipelines) {
    for (const stage of pipeline.stages) proposedStageMap.set(`${pipeline.id}::${stage.key}`, stage);
  }

  const currentStageMap = new Map<string, { pipelineId: string; stage: CrmPipelineStageDefinition }>();
  for (const pipeline of currentProfile.pipelines) {
    for (const stage of pipeline.stages) currentStageMap.set(`${pipeline.id}::${stage.key}`, { pipelineId: pipeline.id, stage });
  }

  const removedStagesWithActiveDeals: CrmConfigImpactStageRemoval[] = [];
  const removedEmptyStages: { pipelineId: string; stageKey: string }[] = [];
  const renamedStages: { pipelineId: string; stageKey: string; fromLabel: string; toLabel: string }[] = [];
  const addedMandatoryFields: { pipelineId: string; stageKey: string; addedFieldKeys: readonly string[] }[] = [];
  const changedRottingThresholds: { pipelineId: string; stageKey: string; fromDays: number | null; toDays: number | null }[] = [];
  const warnings: string[] = [];

  for (const [compositeKey, { pipelineId, stage: cur }] of currentStageMap.entries()) {
    const next = proposedStageMap.get(compositeKey);
    if (!next) {
      const affected = activeDeals.filter((d) => d.pipelineId === pipelineId && d.stageKey === cur.key);
      if (affected.length > 0) {
        removedStagesWithActiveDeals.push({
          pipelineId,
          stageKey: cur.key,
          stageLabel: cur.label,
          affectedDealCount: affected.length,
          affectedDealIds: affected.map((d) => d.id),
        });
        warnings.push(`BLOCKING: Cannot remove stage "${cur.label}" (${pipelineId}/${cur.key}) while ${affected.length} active deal(s) remain in it.`);
      } else {
        removedEmptyStages.push({ pipelineId, stageKey: cur.key });
      }
      continue;
    }

    if (cur.label !== next.label) {
      renamedStages.push({ pipelineId, stageKey: cur.key, fromLabel: cur.label, toLabel: next.label });
      warnings.push(`Stage "${cur.key}" renamed from "${cur.label}" to "${next.label}".`);
    }

    const prevMandatory = new Set(cur.mandatoryFieldsOnExit ?? []);
    const newlyAdded = (next.mandatoryFieldsOnExit ?? []).filter((f) => !prevMandatory.has(f));
    if (newlyAdded.length > 0) {
      addedMandatoryFields.push({ pipelineId, stageKey: cur.key, addedFieldKeys: newlyAdded });
      warnings.push(`Stage "${cur.key}" adds mandatory exit field(s): ${newlyAdded.join(', ')} (UNKNOWN exception remains available per I-08).`);
    }

    const prevRotting = cur.rottingAfterDays ?? null;
    const nextRotting = next.rottingAfterDays ?? null;
    if (prevRotting !== nextRotting) {
      changedRottingThresholds.push({ pipelineId, stageKey: cur.key, fromDays: prevRotting, toDays: nextRotting });
      warnings.push(`Stage "${cur.key}" rotting threshold changed from ${prevRotting ?? 'none'}d to ${nextRotting ?? 'none'}d.`);
    }
  }

  for (const [compositeKey, next] of proposedStageMap.entries()) {
    if (currentStageMap.has(compositeKey)) continue;
    const mandatory = next.mandatoryFieldsOnExit ?? [];
    if (mandatory.length > 0) {
      const [pipelineId] = compositeKey.split('::');
      addedMandatoryFields.push({ pipelineId, stageKey: next.key, addedFieldKeys: mandatory });
    }
  }

  const nextFieldMap = new Map(proposedProfile.customFields.map((f) => [f.key, f]));
  const removedCustomFieldKeys = currentProfile.customFields
    .filter((f) => !nextFieldMap.has(f.key))
    .map((f) => f.key);
  const deprecatedCustomFieldKeys = currentProfile.customFields
    .filter((cur) => {
      const next = nextFieldMap.get(cur.key);
      return Boolean(next && next.deprecated === true && cur.deprecated !== true);
    })
    .map((f) => f.key);

  if (deprecatedCustomFieldKeys.length > 0) {
    warnings.push(
      `Custom field(s) archived/deprecated (non-destructive): ${deprecatedCustomFieldKeys.join(', ')} (hidden from new intake; historical values, reports, and saved views remain intact).`,
    );
  }
  if (removedCustomFieldKeys.length > 0) {
    warnings.push(
      `HISTORICAL COMPATIBILITY WARNING: Previously published custom field(s) removed from schema: ${removedCustomFieldKeys.join(', ')}. Prefer archiving (deprecated: true) so historical values, reports, and saved views retain schema metadata.`,
    );
  }
  if (currentProfile.branchesEnabled === true && proposedProfile.branchesEnabled === false) {
    warnings.push('Branch scoping is being disabled; existing branch assignments remain stored on leads/deals.');
  }

  return {
    safeToPublish: removedStagesWithActiveDeals.length === 0,
    nextConfigVersion: (currentProfile.configVersion ?? 1) + 1,
    removedStagesWithActiveDeals,
    removedEmptyStages,
    renamedStages,
    addedMandatoryFields,
    changedRottingThresholds,
    removedCustomFieldKeys,
    deprecatedCustomFieldKeys,
    warnings,
  };
}

export interface ComputeCommercialFunnelReportsInput {
  readonly pipeline: CrmPipelineDefinition;
  readonly deals: readonly CrmDeal[];
  readonly history: readonly CrmDealStageHistoryEntry[];
  readonly windowStartIso: string;
  readonly windowEndIso: string;
  readonly branchId?: string | null;
  readonly nowIso: string;
  readonly warningRatio?: number;
}

/**
 * Computes all 4 Sashi / North Start commercial funnel perspectives deterministically:
 * 1. `funnelConversion`, 2. `funnelStatus`, 3. `statusOccurrence`, 4. `remainingStatus` (ADR-008 labeled forecast).
 */
export function computeCommercialFunnelReports(
  input: ComputeCommercialFunnelReportsInput,
): CrmCommercialFunnelReports {
  const { pipeline, deals, history, windowStartIso, windowEndIso, branchId = null, nowIso, warningRatio = 0.75 } = input;
  const startMs = Date.parse(windowStartIso);
  const endMs = Date.parse(windowEndIso);
  const orderedStages = [...pipeline.stages].sort((a, b) => a.order - b.order);

  const scopedDeals = deals.filter(
    (d) => d.pipelineId === pipeline.id && (branchId === null || (d.branchId ?? null) === branchId),
  );
  const scopedDealIds = new Set(scopedDeals.map((d) => d.id));
  const scopedHistory = history.filter(
    (h) => h.pipelineId === pipeline.id && (branchId === null || scopedDealIds.has(h.dealId)),
  );

  const cohortDeals = scopedDeals.filter((d) => isWithinWindow(d.createdAt, startMs, endMs));
  const cohortSize = cohortDeals.length;

  const reachedStagesByDeal = new Map<string, Set<string>>();
  for (const deal of cohortDeals) reachedStagesByDeal.set(deal.id, new Set([deal.stageKey]));
  for (const entry of scopedHistory) {
    const reached = reachedStagesByDeal.get(entry.dealId);
    if (!reached) continue;
    if (entry.fromStageKey) reached.add(entry.fromStageKey);
    reached.add(entry.toStageKey);
  }

  const funnelConversion = orderedStages.map((stage) => {
    let reachedCount = 0;
    for (const deal of cohortDeals) {
      if (reachedStagesByDeal.get(deal.id)?.has(stage.key)) reachedCount += 1;
    }
    return {
      stageKey: stage.key,
      stageLabel: stage.label,
      levelCode: stage.levelCode ?? null,
      reachedCount,
      cohortSize,
      conversionPct: cohortSize > 0 ? roundTo((reachedCount / cohortSize) * 100, 2) : 0,
    };
  });

  const funnelStatus = orderedStages.map((stage) => {
    let activeCount = 0;
    let delayCount = 0;
    let cancelCount = 0;
    for (const deal of cohortDeals) {
      if (deal.stageKey !== stage.key) continue;
      const sub = normalizeSubStatus(deal.subStatusCategory);
      if (sub === 'delay') delayCount += 1;
      else if (sub === 'cancel') cancelCount += 1;
      else activeCount += 1;
    }
    const totalCount = activeCount + delayCount + cancelCount;
    return {
      stageKey: stage.key,
      stageLabel: stage.label,
      levelCode: stage.levelCode ?? null,
      totalCount,
      activeCount,
      delayCount,
      cancelCount,
      shareOfCohortPct: cohortSize > 0 ? roundTo((totalCount / cohortSize) * 100, 2) : 0,
    };
  });

  const windowHistory = scopedHistory.filter((entry) => isWithinWindow(entry.recordedAt, startMs, endMs));
  const statusOccurrence = orderedStages.map((stage) => {
    let activeCount = 0;
    let delayCount = 0;
    let cancelCount = 0;
    const uniqueDeals = new Set<string>();
    for (const entry of windowHistory) {
      if (entry.toStageKey !== stage.key) continue;
      uniqueDeals.add(entry.dealId);
      const sub = normalizeSubStatus(entry.toSubStatusCategory);
      if (sub === 'delay') delayCount += 1;
      else if (sub === 'cancel') cancelCount += 1;
      else activeCount += 1;
    }
    return {
      stageKey: stage.key,
      stageLabel: stage.label,
      levelCode: stage.levelCode ?? null,
      transitionCount: activeCount + delayCount + cancelCount,
      activeCount,
      delayCount,
      cancelCount,
      uniqueDealCount: uniqueDeals.size,
    };
  });

  let totalOpenDeals = 0;
  let totalDelayDeals = 0;
  let totalWarningDeals = 0;
  let totalRottingDeals = 0;
  let expectedValueMinorTotal = 0;
  let weightedForecastMinorTotal = 0;

  const remainingStages: CrmRemainingStatusRow[] = orderedStages
    .filter((stage) => !isTerminalStage(stage))
    .map((stage) => {
      const probabilityPct = stage.probabilityPct ?? 0;
      let activeCount = 0;
      let delayCount = 0;
      let warningCount = 0;
      let rottingCount = 0;
      let stageExpected = 0;
      let stageWeighted = 0;

      for (const deal of scopedDeals) {
        if (deal.stageKey !== stage.key) continue;
        const sub = normalizeSubStatus(deal.subStatusCategory);
        if (sub === 'cancel') continue;

        if (sub === 'delay') delayCount += 1;
        else activeCount += 1;

        const rotting = evaluateDealRotting(deal, stage, nowIso, warningRatio);
        if (rotting.isRotting) rottingCount += 1;
        else if (rotting.isWarning) warningCount += 1;

        stageExpected += deal.expectedValueMinor;
        stageWeighted += Math.round((deal.expectedValueMinor * probabilityPct) / 100);
      }

      const openCount = activeCount + delayCount;
      totalOpenDeals += openCount;
      totalDelayDeals += delayCount;
      totalWarningDeals += warningCount;
      totalRottingDeals += rottingCount;
      expectedValueMinorTotal += stageExpected;
      weightedForecastMinorTotal += stageWeighted;

      return {
        stageKey: stage.key,
        stageLabel: stage.label,
        levelCode: stage.levelCode ?? null,
        probabilityPct,
        openCount,
        activeCount,
        delayCount,
        warningCount,
        rottingCount,
        expectedValueMinorTotal: stageExpected,
        weightedForecastMinorTotal: stageWeighted,
      };
    });

  return {
    pipelineId: pipeline.id,
    pipelineName: pipeline.name,
    branchId,
    windowStartIso,
    windowEndIso,
    computedAtIso: nowIso,
    cohortSize,
    revenueTruthNotice: WEIGHTED_FORECAST_TRUTH_NOTICE,
    funnelConversion,
    funnelStatus,
    statusOccurrence,
    remainingStatus: {
      metricKind: 'weighted_pipeline_forecast_not_verified_revenue',
      totalOpenDeals,
      totalDelayDeals,
      totalWarningDeals,
      totalRottingDeals,
      expectedValueMinorTotal,
      weightedForecastMinorTotal,
      stages: remainingStages,
    },
  };
}
