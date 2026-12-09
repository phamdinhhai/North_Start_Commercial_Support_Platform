import { normalizeContactPoint } from '../../domain/crm/contact-normalization';
import type {
  CrmCanonicalStateHint,
  CrmCockpitLayoutPreset,
  CrmCustomFieldDefinition,
  CrmCustomFieldType,
  CrmFieldMandatoryContext,
  CrmFieldSensitivity,
  CrmFieldTier,
  CrmIntakeMode,
  CrmOperatingMode,
  CrmPipelineDefinition,
  CrmPipelineStageDefinition,
  CrmSlaRottingDefaults,
  CrmSourceChannel,
  CrmStageSubStatusReasons,
} from '../../domain/crm/crm.types';
import { STARTER_KIT_GENERAL_SALES_KEY } from '../../domain/crm/starter-kits';
import { NativeCrmError } from '../../ports/native-crm';

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/;
export const KEY_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/i;
export const CURRENCY_RE = /^[A-Z]{3}$/;

const OPERATING_MODES = new Set<CrmOperatingMode>(['native_crm', 'crm_connected']);
const FIELD_TYPES = new Set<CrmCustomFieldType>(['text', 'select', 'date', 'number', 'boolean']);
const FIELD_TIERS = new Set<CrmFieldTier>(['system', 'standard', 'custom']);
const FIELD_SENSITIVITIES = new Set<CrmFieldSensitivity>(['public', 'internal', 'pii']);
const FIELD_MANDATORY_CONTEXTS = new Set<CrmFieldMandatoryContext>([
  'none', 'intake', 'qualification', 'stage_exit', 'action', 'outcome',
]);
const LAYOUT_PRESETS = new Set<CrmCockpitLayoutPreset>([
  'standard_cockpit', 'telesales_high_velocity', 'consultative_b2b',
]);
const CANONICAL_HINTS = new Set<CrmCanonicalStateHint>([
  'New', 'Accepted', 'Contacting', 'FollowUp', 'Follow-up', 'Won', 'Lost', 'Unknown',
]);
const INTAKE_MODES = new Set<CrmIntakeMode>(['manual_capture', 'conversation_link']);
const SOURCE_CHANNELS = new Set<CrmSourceChannel>([
  'pancake', 'meta', 'tiktok', 'zalo', 'hotline', 'walk_in', 'website', 'csv_import',
]);

export function asRecord(body: unknown, message = 'Request body must be a JSON object'): Record<string, unknown> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new NativeCrmError('INPUT_INVALID', 400, message);
  }
  return body as Record<string, unknown>;
}

export function assertCleanString(
  value: unknown,
  field: string,
  min: number,
  max: number,
  allowNewlines = false,
): string {
  if (typeof value !== 'string') {
    throw new NativeCrmError('INPUT_INVALID', 400, `${field} must be a string`);
  }
  const trimmed = value.trim();
  if (trimmed.length < min || trimmed.length > max) {
    throw new NativeCrmError('INPUT_INVALID', 400, `${field} length must be between ${min} and ${max}`);
  }
  if (!allowNewlines && CONTROL_CHAR_RE.test(trimmed)) {
    throw new NativeCrmError('INPUT_INVALID', 400, `${field} contains invalid control characters`);
  }
  return trimmed;
}

export function optionalCleanString(
  value: unknown,
  field: string,
  max: number,
  allowNewlines = false,
): string | null {
  if (value === undefined || value === null || value === '') return null;
  return assertCleanString(value, field, 1, max, allowNewlines);
}

export function optionalRecord(value: unknown, field: string): Readonly<Record<string, unknown>> {
  if (value === undefined || value === null) return {};
  if (typeof value !== 'object' || Array.isArray(value)) {
    throw new NativeCrmError('INPUT_INVALID', 400, `${field} must be a plain object`);
  }
  const entries = Object.entries(value as Record<string, unknown>);
  if (entries.length > 50) {
    throw new NativeCrmError('INPUT_INVALID', 400, `${field} exceeds maximum of 50 keys`);
  }
  return Object.fromEntries(entries);
}

export function assertUuid(value: string, field: string): string {
  if (typeof value !== 'string' || !UUID_RE.test(value)) {
    throw new NativeCrmError('INPUT_INVALID', 400, `${field} must be a valid UUID`);
  }
  return value;
}

export interface ValidatedProfileInput {
  readonly profileKey: string;
  readonly displayName: string;
  readonly operatingMode: CrmOperatingMode;
  readonly customFields: readonly CrmCustomFieldDefinition[];
  readonly pipelines: readonly CrmPipelineDefinition[];
  readonly starterKitKey?: string;
  readonly layoutPreset?: CrmCockpitLayoutPreset;
  readonly branchesEnabled?: boolean;
  readonly slaRottingDefaults?: CrmSlaRottingDefaults;
  readonly changeSummary?: string | null;
  readonly expectedConfigVersion?: number;
}

function parseReasonList(raw: unknown, field: string): readonly string[] | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (!Array.isArray(raw) || raw.length > 20) {
    throw new NativeCrmError('PROFILE_INVALID', 400, `${field} must be an array of up to 20 reasons`);
  }
  return Object.freeze(raw.map((r, i) => assertCleanString(r, `${field}[${i}]`, 1, 160)));
}

function parseStageWave7Fields(s: Record<string, unknown>, key: string): Partial<CrmPipelineStageDefinition> {
  const out: Record<string, unknown> = {};
  if (s.levelCode !== undefined) {
    out.levelCode = s.levelCode === null || s.levelCode === '' ? null : assertCleanString(s.levelCode, `${key}.levelCode`, 1, 16);
  }
  if (s.probabilityPct !== undefined && s.probabilityPct !== null) {
    const pct = Number(s.probabilityPct);
    if (!Number.isSafeInteger(pct) || pct < 0 || pct > 100) {
      throw new NativeCrmError('PROFILE_INVALID', 400, `Stage ${key} probabilityPct must be an integer 0..100`);
    }
    out.probabilityPct = pct;
  }
  if (s.rottingAfterDays !== undefined) {
    if (s.rottingAfterDays === null) out.rottingAfterDays = null;
    else {
      const days = Number(s.rottingAfterDays);
      if (!Number.isSafeInteger(days) || days < 1 || days > 365) {
        throw new NativeCrmError('PROFILE_INVALID', 400, `Stage ${key} rottingAfterDays must be null or integer 1..365`);
      }
      out.rottingAfterDays = days;
    }
  }
  if (s.mandatoryFieldsOnExit !== undefined) {
    if (!Array.isArray(s.mandatoryFieldsOnExit) || s.mandatoryFieldsOnExit.length > 20) {
      throw new NativeCrmError('PROFILE_INVALID', 400, `Stage ${key} mandatoryFieldsOnExit must have up to 20 keys`);
    }
    out.mandatoryFieldsOnExit = Object.freeze(s.mandatoryFieldsOnExit.map((fk, fi) => {
      const clean = assertCleanString(fk, `${key}.mandatoryFieldsOnExit[${fi}]`, 1, 64);
      if (!KEY_RE.test(clean)) throw new NativeCrmError('PROFILE_INVALID', 400, `Invalid mandatory field key: ${clean}`);
      return clean;
    }));
  }
  if (s.subStatusReasons !== undefined && s.subStatusReasons !== null) {
    const sr = asRecord(s.subStatusReasons, `Stage ${key} subStatusReasons must be an object`);
    const delay = parseReasonList(sr.delay, `${key}.subStatusReasons.delay`);
    const cancel = parseReasonList(sr.cancel, `${key}.subStatusReasons.cancel`);
    const reasons: CrmStageSubStatusReasons = Object.freeze({ ...(delay ? { delay } : {}), ...(cancel ? { cancel } : {}) });
    out.subStatusReasons = reasons;
  }
  if (s.isTerminal !== undefined) out.isTerminal = Boolean(s.isTerminal);
  return out;
}

export function validateSaveProfileBody(body: unknown): ValidatedProfileInput {
  const obj = asRecord(body);
  const operatingMode = obj.operatingMode;
  if (typeof operatingMode !== 'string' || !OPERATING_MODES.has(operatingMode as CrmOperatingMode)) {
    throw new NativeCrmError('PROFILE_INVALID', 400, 'operatingMode must be native_crm or crm_connected');
  }
  const profileKey =
    obj.profileKey === undefined ? STARTER_KIT_GENERAL_SALES_KEY : assertCleanString(obj.profileKey, 'profileKey', 1, 64);
  if (!KEY_RE.test(profileKey)) {
    throw new NativeCrmError('PROFILE_INVALID', 400, 'profileKey must be alphanumeric with _ or -');
  }
  const displayName = assertCleanString(obj.displayName, 'displayName', 1, 200);

  let starterKitKey: string | undefined;
  if (obj.starterKitKey !== undefined && obj.starterKitKey !== null && obj.starterKitKey !== '') {
    starterKitKey = assertCleanString(obj.starterKitKey, 'starterKitKey', 1, 64);
    if (!KEY_RE.test(starterKitKey)) throw new NativeCrmError('PROFILE_INVALID', 400, 'starterKitKey format is invalid');
  }
  let layoutPreset: CrmCockpitLayoutPreset | undefined;
  if (obj.layoutPreset !== undefined && obj.layoutPreset !== null && obj.layoutPreset !== '') {
    if (typeof obj.layoutPreset !== 'string' || !LAYOUT_PRESETS.has(obj.layoutPreset as CrmCockpitLayoutPreset)) {
      throw new NativeCrmError('PROFILE_INVALID', 400, 'layoutPreset is invalid');
    }
    layoutPreset = obj.layoutPreset as CrmCockpitLayoutPreset;
  }
  const branchesEnabled = obj.branchesEnabled === undefined ? undefined : Boolean(obj.branchesEnabled);
  let slaRottingDefaults: CrmSlaRottingDefaults | undefined;
  if (obj.slaRottingDefaults !== undefined && obj.slaRottingDefaults !== null) {
    const sla = asRecord(obj.slaRottingDefaults, 'slaRottingDefaults must be an object');
    let warningRatio: number | undefined;
    if (sla.warningRatio !== undefined && sla.warningRatio !== null) {
      warningRatio = Number(sla.warningRatio);
      if (!Number.isFinite(warningRatio) || warningRatio <= 0 || warningRatio >= 1) {
        throw new NativeCrmError('PROFILE_INVALID', 400, 'slaRottingDefaults.warningRatio must be between 0 and 1');
      }
    }
    let defaultRottingDays: number | undefined;
    if (sla.defaultRottingDays !== undefined && sla.defaultRottingDays !== null) {
      defaultRottingDays = Number(sla.defaultRottingDays);
      if (!Number.isSafeInteger(defaultRottingDays) || defaultRottingDays < 1 || defaultRottingDays > 365) {
        throw new NativeCrmError('PROFILE_INVALID', 400, 'slaRottingDefaults.defaultRottingDays must be integer 1..365');
      }
    }
    slaRottingDefaults = Object.freeze({
      ...(warningRatio !== undefined ? { warningRatio } : {}),
      ...(defaultRottingDays !== undefined ? { defaultRottingDays } : {}),
    });
  }
  const changeSummary = optionalCleanString(obj.changeSummary, 'changeSummary', 1000, true);
  let expectedConfigVersion: number | undefined;
  if (obj.expectedConfigVersion !== undefined && obj.expectedConfigVersion !== null) {
    const ver = Number(obj.expectedConfigVersion);
    if (!Number.isSafeInteger(ver) || ver < 1) {
      throw new NativeCrmError('PROFILE_INVALID', 400, 'expectedConfigVersion must be a positive integer');
    }
    expectedConfigVersion = ver;
  }

  if (!Array.isArray(obj.customFields) || obj.customFields.length > 50) {
    throw new NativeCrmError('PROFILE_INVALID', 400, 'customFields must be an array of up to 50 fields');
  }
  const seenFieldKeys = new Set<string>();
  const customFields: CrmCustomFieldDefinition[] = obj.customFields.map((raw, idx) => {
    const f = asRecord(raw, `customFields[${idx}] must be an object`);
    const key = assertCleanString(f.key, `customFields[${idx}].key`, 1, 64);
    if (!KEY_RE.test(key) || seenFieldKeys.has(key)) {
      throw new NativeCrmError('PROFILE_INVALID', 400, `Invalid or duplicate customField key: ${key}`);
    }
    seenFieldKeys.add(key);
    const label = assertCleanString(f.label, `customFields[${idx}].label`, 1, 120);
    const type = f.type;
    if (typeof type !== 'string' || !FIELD_TYPES.has(type as CrmCustomFieldType)) {
      throw new NativeCrmError('PROFILE_INVALID', 400, `Invalid customField type at index ${idx}`);
    }
    const required = f.required === undefined ? false : Boolean(f.required);
    let options: string[] | undefined;
    if (type === 'select') {
      if (!Array.isArray(f.options) || f.options.length === 0 || f.options.length > 50) {
        throw new NativeCrmError('PROFILE_INVALID', 400, `Select field ${key} must provide 1..50 options`);
      }
      options = f.options.map((opt, oi) => assertCleanString(opt, `customFields[${idx}].options[${oi}]`, 1, 120));
    }
    const meta: Record<string, unknown> = {};
    if (f.tier !== undefined) {
      if (typeof f.tier !== 'string' || !FIELD_TIERS.has(f.tier as CrmFieldTier)) {
        throw new NativeCrmError('PROFILE_INVALID', 400, `Invalid customField tier for ${key}`);
      }
      meta.tier = f.tier;
    }
    if (f.sensitivity !== undefined) {
      if (typeof f.sensitivity !== 'string' || !FIELD_SENSITIVITIES.has(f.sensitivity as CrmFieldSensitivity)) {
        throw new NativeCrmError('PROFILE_INVALID', 400, `Invalid customField sensitivity for ${key}`);
      }
      meta.sensitivity = f.sensitivity;
    }
    if (f.mandatoryContext !== undefined) {
      if (typeof f.mandatoryContext !== 'string' || !FIELD_MANDATORY_CONTEXTS.has(f.mandatoryContext as CrmFieldMandatoryContext)) {
        throw new NativeCrmError('PROFILE_INVALID', 400, `Invalid customField mandatoryContext for ${key}`);
      }
      meta.mandatoryContext = f.mandatoryContext;
    }
    if (f.reportEligible !== undefined) meta.reportEligible = Boolean(f.reportEligible);
    if (f.deprecated !== undefined) meta.deprecated = Boolean(f.deprecated);
    if (f.defaultVisibleInCockpit !== undefined) meta.defaultVisibleInCockpit = Boolean(f.defaultVisibleInCockpit);
    return Object.freeze({
      key, label, type: type as CrmCustomFieldType, required, ...(options ? { options } : {}), ...meta,
    });
  });

  if (!Array.isArray(obj.pipelines) || obj.pipelines.length === 0 || obj.pipelines.length > 10) {
    throw new NativeCrmError('PROFILE_INVALID', 400, 'pipelines must be an array of 1..10 pipelines');
  }
  const seenPipelineIds = new Set<string>();
  const pipelines: CrmPipelineDefinition[] = obj.pipelines.map((raw, idx) => {
    const p = asRecord(raw, `pipelines[${idx}] must be an object`);
    const id = assertCleanString(p.id, `pipelines[${idx}].id`, 1, 128);
    if (!KEY_RE.test(id) || seenPipelineIds.has(id)) {
      throw new NativeCrmError('PROFILE_INVALID', 400, `Invalid or duplicate pipeline id: ${id}`);
    }
    seenPipelineIds.add(id);
    const name = assertCleanString(p.name, `pipelines[${idx}].name`, 1, 160);
    if (!Array.isArray(p.stages) || p.stages.length === 0 || p.stages.length > 20) {
      throw new NativeCrmError('PROFILE_INVALID', 400, `Pipeline ${id} must contain 1..20 stages`);
    }
    const seenStages = new Set<string>();
    const stages: CrmPipelineStageDefinition[] = p.stages.map((sRaw, si) => {
      const s = asRecord(sRaw, `pipelines[${idx}].stages[${si}] must be an object`);
      const key = assertCleanString(s.key, `pipelines[${idx}].stages[${si}].key`, 1, 128);
      if (!KEY_RE.test(key) || seenStages.has(key)) {
        throw new NativeCrmError('PROFILE_INVALID', 400, `Invalid or duplicate stage key: ${key}`);
      }
      seenStages.add(key);
      const label = assertCleanString(s.label, `pipelines[${idx}].stages[${si}].label`, 1, 160);
      const order = s.order === undefined ? si + 1 : Number(s.order);
      if (!Number.isSafeInteger(order) || order < 1 || order > 100) {
        throw new NativeCrmError('PROFILE_INVALID', 400, `Stage ${key} order must be an integer 1..100`);
      }
      const hint = (s.canonicalStateHint ?? 'Unknown') as string;
      if (!CANONICAL_HINTS.has(hint as CrmCanonicalStateHint)) {
        throw new NativeCrmError('PROFILE_INVALID', 400, `Stage ${key} has invalid canonicalStateHint`);
      }
      return Object.freeze({
        key, label, order, canonicalStateHint: hint as CrmCanonicalStateHint, ...parseStageWave7Fields(s, key),
      });
    });
    return Object.freeze({ id, name, stages: stages.sort((a, b) => a.order - b.order) });
  });

  return Object.freeze({
    profileKey,
    displayName,
    operatingMode: operatingMode as CrmOperatingMode,
    customFields,
    pipelines,
    ...(starterKitKey !== undefined ? { starterKitKey } : {}),
    ...(layoutPreset !== undefined ? { layoutPreset } : {}),
    ...(branchesEnabled !== undefined ? { branchesEnabled } : {}),
    ...(slaRottingDefaults !== undefined ? { slaRottingDefaults } : {}),
    ...(changeSummary !== null ? { changeSummary } : {}),
    ...(expectedConfigVersion !== undefined ? { expectedConfigVersion } : {}),
  });
}

export interface ValidatedCatalogInput {
  readonly code: string;
  readonly name: string;
  readonly category: string;
  readonly priceMinor: number;
  readonly currency: string;
  readonly durationLabel: string | null;
  readonly active: boolean;
}

export function validateCatalogBody(body: unknown): ValidatedCatalogInput {
  const obj = asRecord(body);
  const code = assertCleanString(obj.code, 'code', 1, 64).toUpperCase();
  if (!KEY_RE.test(code)) {
    throw new NativeCrmError('INPUT_INVALID', 400, 'code must be alphanumeric with _ or -');
  }
  const name = assertCleanString(obj.name, 'name', 1, 200);
  const category = obj.category === undefined ? 'course' : assertCleanString(obj.category, 'category', 1, 64);
  const priceMinor = Number(obj.priceMinor);
  if (!Number.isSafeInteger(priceMinor) || priceMinor < 0) {
    throw new NativeCrmError('INPUT_INVALID', 400, 'priceMinor must be a non-negative safe integer');
  }
  const currency = obj.currency === undefined ? 'VND' : assertCleanString(obj.currency, 'currency', 3, 3).toUpperCase();
  if (!CURRENCY_RE.test(currency)) {
    throw new NativeCrmError('INPUT_INVALID', 400, 'currency must be a 3-letter ISO code');
  }
  const durationLabel = optionalCleanString(obj.durationLabel, 'durationLabel', 120);
  const active = obj.active === undefined ? true : Boolean(obj.active);
  return Object.freeze({ code, name, category, priceMinor, currency, durationLabel, active });
}

export interface ValidatedIntakeInput {
  readonly intakeMode: 'manual_capture' | 'conversation_link';
  readonly displayName: string;
  readonly utterance: string;
  readonly sourceChannel: CrmSourceChannel;
  readonly externalRecordId: string | null;
  readonly conversationId: string | null;
  readonly connectionId: string | null;
  readonly phoneNormalized: string | null;
  readonly phoneMasked: string | null;
  readonly emailNormalized: string | null;
  readonly emailMasked: string | null;
  readonly customFieldValues: Readonly<Record<string, unknown>>;
  readonly createDeal: boolean;
  readonly productId: string | null;
  readonly expectedValueMinor: number | null;
  readonly currency: string | null;
  readonly branchId?: string | null;
}

export function validateIntakeBody(body: unknown): ValidatedIntakeInput {
  const obj = asRecord(body);
  const intakeMode = obj.intakeMode;
  if (typeof intakeMode !== 'string' || !INTAKE_MODES.has(intakeMode as CrmIntakeMode)) {
    throw new NativeCrmError('INPUT_INVALID', 400, 'intakeMode must be manual_capture or conversation_link');
  }
  const displayName = assertCleanString(obj.displayName, 'displayName', 1, 200);
  const utterance = assertCleanString(obj.utterance, 'utterance', 1, 4000, true);
  const sourceChannel = obj.sourceChannel;
  if (typeof sourceChannel !== 'string' || !SOURCE_CHANNELS.has(sourceChannel as CrmSourceChannel)) {
    throw new NativeCrmError('INPUT_INVALID', 400, 'sourceChannel is invalid');
  }
  const externalRecordId = optionalCleanString(obj.externalRecordId, 'externalRecordId', 128);
  const conversationId = optionalCleanString(obj.conversationId, 'conversationId', 256);
  const connectionId = optionalCleanString(obj.connectionId, 'connectionId', 128);
  if (intakeMode === 'conversation_link' && !conversationId) {
    throw new NativeCrmError('INPUT_INVALID', 400, 'conversationId is required for conversation_link intake');
  }

  const phone = obj.phone !== undefined && obj.phone !== null && obj.phone !== ''
    ? normalizeContactPoint('phone', String(obj.phone))
    : undefined;
  if (phone === null) throw new NativeCrmError('INPUT_INVALID', 400, 'phone format is invalid');

  const email = obj.email !== undefined && obj.email !== null && obj.email !== ''
    ? normalizeContactPoint('email', String(obj.email))
    : undefined;
  if (email === null) throw new NativeCrmError('INPUT_INVALID', 400, 'email format is invalid');

  const customFieldValues = optionalRecord(obj.customFieldValues, 'customFieldValues');
  const createDeal = obj.createDeal === true;
  const productId = obj.productId !== undefined && obj.productId !== null && obj.productId !== ''
    ? assertUuid(String(obj.productId), 'productId')
    : null;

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

  const branchId = obj.branchId !== undefined && obj.branchId !== null && obj.branchId !== ''
    ? assertUuid(String(obj.branchId), 'branchId')
    : null;

  return Object.freeze({
    intakeMode: intakeMode as 'manual_capture' | 'conversation_link',
    displayName, utterance, sourceChannel: sourceChannel as CrmSourceChannel,
    externalRecordId, conversationId, connectionId,
    phoneNormalized: phone?.normalizedValue ?? null, phoneMasked: phone?.maskedValue ?? null,
    emailNormalized: email?.normalizedValue ?? null, emailMasked: email?.maskedValue ?? null,
    customFieldValues, createDeal, productId, expectedValueMinor, currency, branchId,
  });
}

export function isCustomFieldRequiredAtIntake(
  field: Pick<CrmCustomFieldDefinition, 'required' | 'mandatoryContext' | 'deprecated'>,
): boolean {
  if (field.deprecated) return false;
  return field.mandatoryContext !== undefined ? field.mandatoryContext === 'intake' : Boolean(field.required);
}

/** §9.2/§9.3/I-08: Preserve boolean false & numeric 0 strictly distinct from absent/UNKNOWN; enforce intake-only mandatory fields. */
export function normalizeCustomFieldValuesForIntake(
  rawValues: Readonly<Record<string, unknown>>,
  fieldDefinitions: readonly CrmCustomFieldDefinition[],
): Readonly<Record<string, unknown>> {
  const byKey = new Map(fieldDefinitions.map((f) => [f.key, f]));
  const out: Record<string, unknown> = {};
  for (const [key, raw] of Object.entries(rawValues)) {
    if (raw === undefined || raw === null) continue;
    const def = byKey.get(key);
    if (def?.type === 'boolean') {
      if (raw === '') continue;
      if (typeof raw === 'boolean') out[key] = raw;
      else if (raw === 'true' || raw === 'false') out[key] = raw === 'true';
      else throw new NativeCrmError('INPUT_INVALID', 400, `Custom field '${key}' must be boolean (true/false)`);
    } else if (def?.type === 'number') {
      const n = typeof raw === 'string' ? (raw.trim() === '' ? null : Number(raw.trim())) : (typeof raw === 'number' ? raw : NaN);
      if (n === null) continue;
      if (!Number.isFinite(n)) throw new NativeCrmError('INPUT_INVALID', 400, `Custom field '${key}' must be a finite number`);
      out[key] = n;
    } else if (typeof raw === 'string') {
      if (raw.trim() !== '') out[key] = raw.trim();
    } else if (typeof raw === 'number') {
      if (!Number.isFinite(raw)) throw new NativeCrmError('INPUT_INVALID', 400, `Custom field '${key}' must be finite`);
      out[key] = raw;
    } else {
      out[key] = raw;
    }
  }
  const missing = fieldDefinitions.filter((f) => isCustomFieldRequiredAtIntake(f) && !(f.key in out)).map((f) => f.key);
  if (missing.length > 0) {
    throw new NativeCrmError('INPUT_INVALID', 400, `Missing required intake custom field(s): ${missing.join(', ')}`, {
      missingFieldKeys: missing,
      mandatoryContext: 'intake',
    });
  }
  return Object.freeze(out);
}
