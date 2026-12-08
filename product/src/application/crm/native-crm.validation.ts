import {
  normalizeContactPoint,
  normalizeEmail,
  normalizePhone,
} from '../../domain/crm/contact-normalization';
import type {
  CrmCanonicalStateHint,
  CrmCustomFieldDefinition,
  CrmCustomFieldType,
  CrmIntakeMode,
  CrmOperatingMode,
  CrmPipelineDefinition,
  CrmPipelineStageDefinition,
  CrmSourceChannel,
} from '../../domain/crm/crm.types';
import { EDUCATION_PROFILE_KEY } from '../../domain/crm/education-profile';
import { NativeCrmError } from '../../ports/native-crm';

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/;
export const KEY_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/i;
export const CURRENCY_RE = /^[A-Z]{3}$/;

const OPERATING_MODES = new Set<CrmOperatingMode>(['native_crm', 'crm_connected']);
const FIELD_TYPES = new Set<CrmCustomFieldType>(['text', 'select', 'date', 'number', 'boolean']);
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
}

export function validateSaveProfileBody(body: unknown): ValidatedProfileInput {
  const obj = asRecord(body);
  const operatingMode = obj.operatingMode;
  if (typeof operatingMode !== 'string' || !OPERATING_MODES.has(operatingMode as CrmOperatingMode)) {
    throw new NativeCrmError('PROFILE_INVALID', 400, 'operatingMode must be native_crm or crm_connected');
  }
  const profileKey =
    obj.profileKey === undefined ? EDUCATION_PROFILE_KEY : assertCleanString(obj.profileKey, 'profileKey', 1, 64);
  if (!KEY_RE.test(profileKey)) {
    throw new NativeCrmError('PROFILE_INVALID', 400, 'profileKey must be alphanumeric with _ or -');
  }
  const displayName = assertCleanString(obj.displayName, 'displayName', 1, 200);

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
    return Object.freeze({ key, label, type: type as CrmCustomFieldType, required, ...(options ? { options } : {}) });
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
      return Object.freeze({ key, label, order, canonicalStateHint: hint as CrmCanonicalStateHint });
    });
    return Object.freeze({ id, name, stages: stages.sort((a, b) => a.order - b.order) });
  });

  return Object.freeze({
    profileKey,
    displayName,
    operatingMode: operatingMode as CrmOperatingMode,
    customFields,
    pipelines,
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

  return Object.freeze({
    intakeMode: intakeMode as 'manual_capture' | 'conversation_link',
    displayName,
    utterance,
    sourceChannel: sourceChannel as CrmSourceChannel,
    externalRecordId,
    conversationId,
    connectionId,
    phoneNormalized: phone?.normalizedValue ?? null,
    phoneMasked: phone?.maskedValue ?? null,
    emailNormalized: email?.normalizedValue ?? null,
    emailMasked: email?.maskedValue ?? null,
    customFieldValues,
    createDeal,
    productId,
    expectedValueMinor,
    currency,
  });
}

export interface ValidatedCsvRow {
  readonly rowIndex: number;
  readonly valid: boolean;
  readonly errors: readonly string[];
  readonly displayName: string;
  readonly utterance: string;
  readonly sourceChannel: CrmSourceChannel;
  readonly phoneNormalized: string | null;
  readonly phoneMasked: string | null;
  readonly emailNormalized: string | null;
  readonly emailMasked: string | null;
  readonly targetCourse: string | null;
  readonly currentLevel: string | null;
}

export function validateCsvRows(body: unknown): {
  readonly rows: readonly ValidatedCsvRow[];
  readonly skipDuplicates: boolean;
  readonly createDeals: boolean;
} {
  const obj = asRecord(body);
  if (!Array.isArray(obj.rows) || obj.rows.length < 1 || obj.rows.length > 200) {
    throw new NativeCrmError('INPUT_INVALID', 400, 'rows must be an array with 1 to 200 items');
  }
  const skipDuplicates = obj.skipDuplicates === true;
  const createDeals = obj.createDeals === true;

  const rows: ValidatedCsvRow[] = obj.rows.map((raw, idx) => {
    const rowIndex = idx + 1;
    const errors: string[] = [];
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return Object.freeze({
        rowIndex, valid: false, errors: ['row must be an object'], displayName: '', utterance: '',
        sourceChannel: 'csv_import' as CrmSourceChannel, phoneNormalized: null, phoneMasked: null,
        emailNormalized: null, emailMasked: null, targetCourse: null, currentLevel: null,
      });
    }
    const r = raw as Record<string, unknown>;
    const displayName = typeof r.displayName === 'string' ? r.displayName.trim() : '';
    if (!displayName || displayName.length > 200 || CONTROL_CHAR_RE.test(displayName)) {
      errors.push('displayName is required (1..200 chars)');
    }
    const utterance = typeof r.utterance === 'string' ? r.utterance.trim() : '';
    if (!utterance || utterance.length > 4000) {
      errors.push('utterance is required (1..4000 chars)');
    }

    let sourceChannel: CrmSourceChannel = 'csv_import';
    if (r.sourceChannel !== undefined && r.sourceChannel !== null && r.sourceChannel !== '') {
      if (typeof r.sourceChannel === 'string' && SOURCE_CHANNELS.has(r.sourceChannel as CrmSourceChannel)) {
        sourceChannel = r.sourceChannel as CrmSourceChannel;
      } else {
        errors.push('sourceChannel is invalid');
      }
    }

    let phoneNormalized: string | null = null;
    let phoneMasked: string | null = null;
    if (r.phone !== undefined && r.phone !== null && String(r.phone).trim() !== '') {
      const normalized = normalizePhone(String(r.phone));
      if (!normalized) errors.push('phone format is invalid');
      else {
        const cp = normalizeContactPoint('phone', normalized)!;
        phoneNormalized = cp.normalizedValue;
        phoneMasked = cp.maskedValue;
      }
    }

    let emailNormalized: string | null = null;
    let emailMasked: string | null = null;
    if (r.email !== undefined && r.email !== null && String(r.email).trim() !== '') {
      const normalized = normalizeEmail(String(r.email));
      if (!normalized) errors.push('email format is invalid');
      else {
        const cp = normalizeContactPoint('email', normalized)!;
        emailNormalized = cp.normalizedValue;
        emailMasked = cp.maskedValue;
      }
    }

    const targetCourse =
      typeof r.targetCourse === 'string' && r.targetCourse.trim() ? r.targetCourse.trim().slice(0, 200) : null;
    const currentLevel =
      typeof r.currentLevel === 'string' && r.currentLevel.trim() ? r.currentLevel.trim().slice(0, 120) : null;

    return Object.freeze({
      rowIndex, valid: errors.length === 0, errors, displayName, utterance, sourceChannel,
      phoneNormalized, phoneMasked, emailNormalized, emailMasked, targetCourse, currentLevel,
    });
  });

  return Object.freeze({ rows, skipDuplicates, createDeals });
}
