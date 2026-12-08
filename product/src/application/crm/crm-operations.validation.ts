import type { UnknownExceptionInputValue } from '../../domain/crm/crm-governance.policy';
import type {
  CrmCommercialFunnelReports,
  CrmEpisodeKind,
  CrmOperatingMode,
  CrmSmartViewDisplayPrefs,
  CrmSmartViewEntityKind,
  CrmSmartViewFilters,
  CrmSmartViewScope,
  CrmSourceChannel,
  CrmSubStatusCategory,
} from '../../domain/crm/crm.types';
import { NativeCrmError } from '../../ports/native-crm';
import {
  parseOptionalSubStatusCategory,
  parseUnknownExceptions,
} from './native-crm-entities.validation';
import {
  CURRENCY_RE,
  KEY_RE,
  asRecord,
  assertCleanString,
  assertUuid,
  optionalCleanString,
  optionalRecord,
} from './native-crm.validation';

const OPERATING_MODES = new Set<CrmOperatingMode>(['native_crm', 'crm_connected']);
const SMART_VIEW_SCOPES = new Set<CrmSmartViewScope>(['personal', 'workspace']);
const SMART_VIEW_KINDS = new Set<CrmSmartViewEntityKind>(['lead', 'deal']);
const REPEAT_EPISODE_KINDS = new Set<Exclude<CrmEpisodeKind, 'initial'>>(['repeat_purchase', 'renewal']);
const SOURCE_CHANNELS = new Set<CrmSourceChannel>([
  'pancake', 'meta', 'tiktok', 'zalo', 'hotline', 'walk_in', 'website', 'csv_import',
]);

export function validateApplyStarterKitBody(body: unknown): {
  readonly starterKitKey: string;
  readonly operatingMode?: CrmOperatingMode;
  readonly seedCatalog: boolean;
  readonly seedSmartViews: boolean;
  readonly changeSummary: string | null;
} {
  const obj = asRecord(body);
  const starterKitKey = assertCleanString(obj.starterKitKey, 'starterKitKey', 1, 64);
  if (!KEY_RE.test(starterKitKey)) {
    throw new NativeCrmError('INPUT_INVALID', 400, 'starterKitKey format is invalid');
  }
  let operatingMode: CrmOperatingMode | undefined;
  if (obj.operatingMode !== undefined && obj.operatingMode !== null && obj.operatingMode !== '') {
    if (typeof obj.operatingMode !== 'string' || !OPERATING_MODES.has(obj.operatingMode as CrmOperatingMode)) {
      throw new NativeCrmError('INPUT_INVALID', 400, 'operatingMode must be native_crm or crm_connected');
    }
    operatingMode = obj.operatingMode as CrmOperatingMode;
  }
  const seedCatalog = obj.seedCatalog === undefined ? true : Boolean(obj.seedCatalog);
  const seedSmartViews = obj.seedSmartViews === undefined ? true : Boolean(obj.seedSmartViews);
  const changeSummary = optionalCleanString(obj.changeSummary, 'changeSummary', 1000, true);
  return Object.freeze({
    starterKitKey,
    ...(operatingMode !== undefined ? { operatingMode } : {}),
    seedCatalog,
    seedSmartViews,
    changeSummary,
  });
}

export function validateUpsertBranchBody(body: unknown): {
  readonly code: string;
  readonly name: string;
  readonly timezone: string;
  readonly active: boolean;
} {
  const obj = asRecord(body);
  const code = assertCleanString(obj.code, 'code', 1, 64).toUpperCase();
  if (!KEY_RE.test(code)) {
    throw new NativeCrmError('INPUT_INVALID', 400, 'branch code must be alphanumeric with _ or -');
  }
  const name = assertCleanString(obj.name, 'name', 1, 200);
  const timezone =
    obj.timezone === undefined || obj.timezone === null || obj.timezone === ''
      ? 'Asia/Ho_Chi_Minh'
      : assertCleanString(obj.timezone, 'timezone', 1, 64);
  const active = obj.active === undefined ? true : Boolean(obj.active);
  return Object.freeze({ code, name, timezone, active });
}

export function validateCreateSmartViewBody(body: unknown): {
  readonly scope: CrmSmartViewScope;
  readonly entityKind: CrmSmartViewEntityKind;
  readonly name: string;
  readonly filters: CrmSmartViewFilters;
  readonly displayPrefs: CrmSmartViewDisplayPrefs;
  readonly isPinned: boolean;
} {
  const obj = asRecord(body);
  const scope = (obj.scope ?? 'personal') as string;
  if (!SMART_VIEW_SCOPES.has(scope as CrmSmartViewScope)) {
    throw new NativeCrmError('INPUT_INVALID', 400, 'scope must be personal or workspace');
  }
  const entityKind = (obj.entityKind ?? 'deal') as string;
  if (!SMART_VIEW_KINDS.has(entityKind as CrmSmartViewEntityKind)) {
    throw new NativeCrmError('INPUT_INVALID', 400, 'entityKind must be lead or deal');
  }
  const name = assertCleanString(obj.name, 'name', 1, 160);
  const filters = optionalRecord(obj.filters, 'filters') as CrmSmartViewFilters;
  const displayPrefs = optionalRecord(obj.displayPrefs, 'displayPrefs') as CrmSmartViewDisplayPrefs;
  const isPinned = obj.isPinned === true;
  return Object.freeze({
    scope: scope as CrmSmartViewScope,
    entityKind: entityKind as CrmSmartViewEntityKind,
    name,
    filters,
    displayPrefs,
    isPinned,
  });
}

function validateUuidBatch(raw: unknown, field: string, max = 50): readonly string[] {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > max) {
    throw new NativeCrmError('INPUT_INVALID', 400, `${field} must be an array of 1..${max} UUIDs`);
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const [idx, item] of raw.entries()) {
    const id = assertUuid(String(item ?? ''), `${field}[${idx}]`);
    if (!seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  return Object.freeze(out);
}

export function validateBulkStageMoveBody(body: unknown): {
  readonly dealIds: readonly string[];
  readonly stageKey: string;
  readonly reason: string | null;
  readonly subStatusCategory?: CrmSubStatusCategory;
  readonly subStatusReason?: string | null;
  readonly customFieldUpdates?: Readonly<Record<string, unknown>>;
  readonly unknownExceptions?: Readonly<Record<string, UnknownExceptionInputValue>>;
} {
  const obj = asRecord(body);
  const dealIds = validateUuidBatch(obj.dealIds, 'dealIds', 50);
  const stageKey = assertCleanString(obj.stageKey, 'stageKey', 1, 128);
  const reason = optionalCleanString(obj.reason, 'reason', 1000, true);
  const subStatusCategory = parseOptionalSubStatusCategory(obj.subStatusCategory);
  const subStatusReason =
    obj.subStatusReason === undefined
      ? undefined
      : optionalCleanString(obj.subStatusReason, 'subStatusReason', 200);
  const customFieldUpdates =
    obj.customFieldUpdates === undefined
      ? undefined
      : optionalRecord(obj.customFieldUpdates, 'customFieldUpdates');
  const unknownExceptions = parseUnknownExceptions(obj.unknownExceptions);
  return Object.freeze({
    dealIds,
    stageKey,
    reason,
    ...(subStatusCategory !== undefined ? { subStatusCategory } : {}),
    ...(subStatusReason !== undefined ? { subStatusReason } : {}),
    ...(customFieldUpdates !== undefined ? { customFieldUpdates } : {}),
    ...(unknownExceptions !== undefined ? { unknownExceptions } : {}),
  });
}

export function validateBulkDistributionProposalBody(body: unknown): {
  readonly leadIds: readonly string[];
  readonly targetOwnerUserId: string | null;
  readonly note: string | null;
  readonly idempotencyPrefix: string | null;
  readonly workflow: 'j02' | 'manual' | 'legacy' | 'pancake';
  readonly productId?: string;
  readonly branchId?: string;
} {
  const obj = asRecord(body);
  const leadIds = validateUuidBatch(obj.leadIds, 'leadIds', 50);
  const targetOwnerUserId = optionalCleanString(obj.targetOwnerUserId, 'targetOwnerUserId', 128);
  const note = optionalCleanString(obj.note, 'note', 1000, true);
  const idempotencyPrefix = optionalCleanString(obj.idempotencyKey ?? obj.idempotencyPrefix, 'idempotencyKey', 128);
  const rawWorkflow = obj.workflow === undefined ? 'manual' : obj.workflow;
  if (rawWorkflow !== 'j02' && rawWorkflow !== 'manual' && rawWorkflow !== 'legacy' && rawWorkflow !== 'pancake') {
    throw new NativeCrmError('INPUT_INVALID', 400, 'workflow must be j02, manual, legacy, or pancake');
  }
  const productId = optionalCleanString(obj.productId, 'productId', 128) ?? undefined;
  const branchId = optionalCleanString(obj.branchId, 'branchId', 128) ?? undefined;
  return Object.freeze({
    leadIds,
    targetOwnerUserId,
    note,
    idempotencyPrefix,
    workflow: rawWorkflow,
    ...(productId !== undefined ? { productId } : {}),
    ...(branchId !== undefined ? { branchId } : {}),
  });
}

export function validateFunnelReportQuery(
  query: Record<string, string | undefined>,
  now: Date,
): {
  readonly pipelineId?: string;
  readonly branchId: string | null;
  readonly windowStartIso: string;
  readonly windowEndIso: string;
  readonly format: 'json' | 'csv';
} {
  const pipelineId = query.pipelineId ? assertCleanString(query.pipelineId, 'pipelineId', 1, 128) : undefined;
  const branchId = query.branchId ? assertUuid(query.branchId, 'branchId') : null;
  const rawFormat = (query.format ?? 'json').toLowerCase();
  if (rawFormat !== 'json' && rawFormat !== 'csv') {
    throw new NativeCrmError('INPUT_INVALID', 400, 'format must be json or csv');
  }

  const defaultEnd = now.toISOString();
  const defaultStart = new Date(now.getTime() - 30 * 86_400_000).toISOString();
  const rawStart = query.windowStart ?? query.windowStartIso ?? query.from ?? defaultStart;
  const rawEnd = query.windowEnd ?? query.windowEndIso ?? query.to ?? defaultEnd;

  const startMs = Date.parse(rawStart);
  const endMs = Date.parse(rawEnd);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || startMs > endMs) {
    throw new NativeCrmError('INPUT_INVALID', 400, 'windowStart and windowEnd must be valid ISO dates with windowStart <= windowEnd');
  }

  return Object.freeze({
    ...(pipelineId ? { pipelineId } : {}),
    branchId,
    windowStartIso: new Date(startMs).toISOString(),
    windowEndIso: new Date(endMs).toISOString(),
    format: rawFormat,
  });
}

export function validateRepeatEpisodeBody(body: unknown): {
  readonly parentDealId: string | null;
  readonly episodeKind: Exclude<CrmEpisodeKind, 'initial'>;
  readonly productId: string | null;
  readonly pipelineId: string | null;
  readonly title: string | null;
  readonly expectedValueMinor: number | null;
  readonly currency: string | null;
  readonly branchId: string | null;
  readonly sourceChannel: CrmSourceChannel;
  readonly utterance: string | null;
  readonly customFieldValues: Readonly<Record<string, unknown>>;
  readonly reason: string | null;
} {
  const obj = asRecord(body);
  const parentDealId =
    obj.parentDealId !== undefined && obj.parentDealId !== null && obj.parentDealId !== ''
      ? assertUuid(String(obj.parentDealId), 'parentDealId')
      : null;
  const rawKind = (obj.episodeKind ?? 'repeat_purchase') as string;
  if (!REPEAT_EPISODE_KINDS.has(rawKind as Exclude<CrmEpisodeKind, 'initial'>)) {
    throw new NativeCrmError('INPUT_INVALID', 400, 'episodeKind must be repeat_purchase or renewal');
  }
  const productId =
    obj.productId !== undefined && obj.productId !== null && obj.productId !== ''
      ? assertUuid(String(obj.productId), 'productId')
      : null;
  const pipelineId = optionalCleanString(obj.pipelineId, 'pipelineId', 128);
  const title = optionalCleanString(obj.title, 'title', 240);

  let expectedValueMinor: number | null = null;
  if (obj.expectedValueMinor !== undefined && obj.expectedValueMinor !== null) {
    const val = Number(obj.expectedValueMinor);
    if (!Number.isSafeInteger(val) || val < 0) {
      throw new NativeCrmError('INPUT_INVALID', 400, 'expectedValueMinor must be a non-negative integer');
    }
    expectedValueMinor = val;
  }
  let currency: string | null = null;
  if (obj.currency !== undefined && obj.currency !== null && obj.currency !== '') {
    const c = assertCleanString(obj.currency, 'currency', 3, 3).toUpperCase();
    if (!CURRENCY_RE.test(c)) {
      throw new NativeCrmError('INPUT_INVALID', 400, 'currency must be a 3-letter ISO code');
    }
    currency = c;
  }
  const branchId =
    obj.branchId !== undefined && obj.branchId !== null && obj.branchId !== ''
      ? assertUuid(String(obj.branchId), 'branchId')
      : null;

  let sourceChannel: CrmSourceChannel = 'zalo';
  if (obj.sourceChannel !== undefined && obj.sourceChannel !== null && obj.sourceChannel !== '') {
    if (typeof obj.sourceChannel !== 'string' || !SOURCE_CHANNELS.has(obj.sourceChannel as CrmSourceChannel)) {
      throw new NativeCrmError('INPUT_INVALID', 400, 'sourceChannel is invalid');
    }
    sourceChannel = obj.sourceChannel as CrmSourceChannel;
  }
  const utterance = optionalCleanString(obj.utterance, 'utterance', 4000, true);
  const customFieldValues = optionalRecord(obj.customFieldValues, 'customFieldValues');
  const reason = optionalCleanString(obj.reason, 'reason', 1000, true);

  return Object.freeze({
    parentDealId,
    episodeKind: rawKind as Exclude<CrmEpisodeKind, 'initial'>,
    productId,
    pipelineId,
    title,
    expectedValueMinor,
    currency,
    branchId,
    sourceChannel,
    utterance,
    customFieldValues,
    reason,
  });
}

const FORMULA_PREFIX_RE = /^[=+\-@\t\r]/;

/** RFC 4180 CSV cell escaping with formula-injection neutralization (=, +, -, @, \t, \r). */
export function sanitizeCsvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  const neutralized = FORMULA_PREFIX_RE.test(value) ? `'${value}` : value;
  if (/[",\r\n]/.test(neutralized)) {
    return `"${neutralized.replaceAll('"', '""')}"`;
  }
  return neutralized;
}

export function formatCommercialFunnelCsv(report: CrmCommercialFunnelReports): string {
  const header = [
    'perspective',
    'pipeline_id',
    'branch_id',
    'stage_key',
    'stage_label',
    'level_code',
    'primary_count',
    'active_count',
    'delay_count',
    'cancel_count',
    'pct_or_probability',
    'warning_count',
    'rotting_count',
    'expected_value_minor',
    'weighted_forecast_minor',
    'truth_notice',
  ].join(',');

  const lines: string[] = [header];
  const pushRow = (cells: readonly (string | number | null | undefined)[]) => {
    lines.push(cells.map(sanitizeCsvCell).join(','));
  };

  for (const row of report.funnelConversion) {
    pushRow([
      'funnel_conversion', report.pipelineId, report.branchId, row.stageKey, row.stageLabel, row.levelCode,
      row.reachedCount, '', '', '', row.conversionPct, '', '', '', '', '',
    ]);
  }
  for (const row of report.funnelStatus) {
    pushRow([
      'funnel_status', report.pipelineId, report.branchId, row.stageKey, row.stageLabel, row.levelCode,
      row.totalCount, row.activeCount, row.delayCount, row.cancelCount, row.shareOfCohortPct, '', '', '', '', '',
    ]);
  }
  for (const row of report.statusOccurrence) {
    pushRow([
      'status_occurrence', report.pipelineId, report.branchId, row.stageKey, row.stageLabel, row.levelCode,
      row.transitionCount, row.activeCount, row.delayCount, row.cancelCount, row.uniqueDealCount, '', '', '', '', '',
    ]);
  }
  for (const row of report.remainingStatus.stages) {
    pushRow([
      'remaining_status', report.pipelineId, report.branchId, row.stageKey, row.stageLabel, row.levelCode,
      row.openCount, row.activeCount, row.delayCount, 0, row.probabilityPct, row.warningCount, row.rottingCount,
      row.expectedValueMinorTotal, row.weightedForecastMinorTotal, report.revenueTruthNotice,
    ]);
  }

  return `${lines.join('\r\n')}\r\n`;
}
