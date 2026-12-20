import { normalizeContactPoint } from '../../domain/crm/contact-normalization';
import type { UnknownExceptionInputValue } from '../../domain/crm/crm-governance.policy';
import type {
  CrmContactPointKind,
  CrmEpisodeKind,
  CrmSubStatusCategory,
} from '../../domain/crm/crm.types';
import { NativeCrmError, type CreateContactPointStoreInput } from '../../ports/native-crm';
import {
  CURRENCY_RE,
  asRecord,
  assertCleanString,
  assertUuid,
  optionalCleanString,
  optionalRecord,
} from './native-crm.validation';

const CONTACT_KINDS = new Set<CrmContactPointKind>(['phone', 'email', 'zalo', 'facebook', 'other']);
const SUB_STATUS_CATEGORIES = new Set<CrmSubStatusCategory>(['active', 'delay', 'cancel']);
const EPISODE_KINDS = new Set<CrmEpisodeKind>(['initial', 'repeat_purchase', 'renewal']);

export function validateCreateCustomerBody(body: unknown): {
  readonly displayName: string;
  readonly notes: string | null;
  readonly customFields: Readonly<Record<string, unknown>>;
  readonly contactPoints: readonly CreateContactPointStoreInput[];
} {
  const obj = asRecord(body);
  const displayName = assertCleanString(obj.displayName, 'displayName', 1, 200);
  const notes = optionalCleanString(obj.notes, 'notes', 2000, true);
  const customFields = optionalRecord(obj.customFields, 'customFields');

  const contactPoints: CreateContactPointStoreInput[] = [];
  if (obj.phone !== undefined && obj.phone !== null && obj.phone !== '') {
    const cp = normalizeContactPoint('phone', String(obj.phone));
    if (!cp) throw new NativeCrmError('INPUT_INVALID', 400, 'phone format is invalid');
    contactPoints.push({ kind: 'phone', ...cp, isPrimary: true });
  }
  if (obj.email !== undefined && obj.email !== null && obj.email !== '') {
    const cp = normalizeContactPoint('email', String(obj.email));
    if (!cp) throw new NativeCrmError('INPUT_INVALID', 400, 'email format is invalid');
    contactPoints.push({ kind: 'email', ...cp, isPrimary: contactPoints.length === 0 });
  }
  if (obj.contactPoints !== undefined) {
    if (!Array.isArray(obj.contactPoints) || obj.contactPoints.length > 20) {
      throw new NativeCrmError('INPUT_INVALID', 400, 'contactPoints must be an array of up to 20 items');
    }
    for (const [idx, raw] of obj.contactPoints.entries()) {
      const item = asRecord(raw, `contactPoints[${idx}] must be an object`);
      const kind = item.kind;
      if (typeof kind !== 'string' || !CONTACT_KINDS.has(kind as CrmContactPointKind)) {
        throw new NativeCrmError('INPUT_INVALID', 400, `contactPoints[${idx}].kind is invalid`);
      }
      const normalized = normalizeContactPoint(kind as CrmContactPointKind, String(item.value ?? ''));
      if (!normalized) {
        throw new NativeCrmError('INPUT_INVALID', 400, `contactPoints[${idx}].value is invalid`);
      }
      contactPoints.push({
        kind: kind as CrmContactPointKind,
        ...normalized,
        isPrimary: Boolean(item.isPrimary),
      });
    }
  }

  return Object.freeze({ displayName, notes, customFields, contactPoints });
}

export function validateLinkLeadBody(body: unknown): {
  readonly leadId: string;
  readonly reason: string;
  readonly evidenceRef: string;
} {
  const obj = asRecord(body);
  const leadId = assertUuid(String(obj.leadId ?? ''), 'leadId');
  const reason = assertCleanString(obj.reason, 'reason', 1, 1000, true);
  const evidenceRef = assertCleanString(obj.evidenceRef, 'evidenceRef', 1, 256);
  return Object.freeze({ leadId, reason, evidenceRef });
}

export function validateUnlinkLeadBody(body: unknown): {
  readonly leadId: string;
  readonly reason: string;
} {
  const obj = asRecord(body);
  const leadId = assertUuid(String(obj.leadId ?? ''), 'leadId');
  const reason = assertCleanString(obj.reason, 'reason', 1, 1000, true);
  return Object.freeze({ leadId, reason });
}

export function parseOptionalSubStatusCategory(value: unknown, field = 'subStatusCategory'): CrmSubStatusCategory | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'string' || !SUB_STATUS_CATEGORIES.has(value as CrmSubStatusCategory)) {
    throw new NativeCrmError('INPUT_INVALID', 400, `${field} must be active, delay, or cancel`);
  }
  return value as CrmSubStatusCategory;
}

export function parseUnknownExceptions(
  value: unknown,
): Readonly<Record<string, UnknownExceptionInputValue>> | undefined {
  if (value === undefined || value === null) return undefined;
  const obj = asRecord(value, 'unknownExceptions must be a plain object');
  const entries = Object.entries(obj);
  if (entries.length > 30) {
    throw new NativeCrmError('INPUT_INVALID', 400, 'unknownExceptions exceeds maximum of 30 entries');
  }
  const out: Record<string, UnknownExceptionInputValue> = {};
  for (const [key, raw] of entries) {
    if (typeof raw === 'string' || raw === null || raw === undefined) {
      out[key] = raw;
    } else if (typeof raw === 'object' && !Array.isArray(raw)) {
      const rec = raw as Record<string, unknown>;
      out[key] = { reason: typeof rec.reason === 'string' ? rec.reason : null };
    } else {
      throw new NativeCrmError('INPUT_INVALID', 400, `unknownExceptions.${key} must be a string or { reason } object`);
    }
  }
  return Object.freeze(out);
}

export function validateCreateDealBody(body: unknown): {
  readonly leadId: string;
  readonly customerId: string | null;
  readonly productId: string | null;
  readonly pipelineId: string | null;
  readonly stageKey: string | null;
  readonly title: string | null;
  readonly expectedValueMinor: number | null;
  readonly currency: string | null;
  readonly customFieldValues: Readonly<Record<string, unknown>>;
  readonly subStatusCategory?: CrmSubStatusCategory;
  readonly subStatusReason: string | null;
  readonly branchId: string | null;
  readonly episodeKind?: CrmEpisodeKind;
  readonly parentDealId: string | null;
  readonly ownerUserId: string | null;
  readonly expectedCloseDate: string | null;
  readonly forecastCategory?: 'pipeline' | 'best_case' | 'commit' | 'omitted';
  readonly alternativeGroupId: string | null;
} {
  const obj = asRecord(body);
  const leadId = assertUuid(String(obj.leadId ?? ''), 'leadId');
  const customerId = obj.customerId !== undefined && obj.customerId !== null && obj.customerId !== ''
    ? assertUuid(String(obj.customerId), 'customerId')
    : null;
  const productId = obj.productId !== undefined && obj.productId !== null && obj.productId !== ''
    ? assertUuid(String(obj.productId), 'productId')
    : null;
  const pipelineId = optionalCleanString(obj.pipelineId, 'pipelineId', 128);
  const stageKey = optionalCleanString(obj.stageKey, 'stageKey', 128);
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

  const customFieldValues = optionalRecord(obj.customFieldValues, 'customFieldValues');
  const subStatusCategory = parseOptionalSubStatusCategory(obj.subStatusCategory);
  const subStatusReason = optionalCleanString(obj.subStatusReason, 'subStatusReason', 200);
  const branchId = obj.branchId !== undefined && obj.branchId !== null && obj.branchId !== ''
    ? assertUuid(String(obj.branchId), 'branchId')
    : null;
  let episodeKind: CrmEpisodeKind | undefined;
  if (obj.episodeKind !== undefined && obj.episodeKind !== null && obj.episodeKind !== '') {
    if (typeof obj.episodeKind !== 'string' || !EPISODE_KINDS.has(obj.episodeKind as CrmEpisodeKind)) {
      throw new NativeCrmError('INPUT_INVALID', 400, 'episodeKind must be initial, repeat_purchase, or renewal');
    }
    episodeKind = obj.episodeKind as CrmEpisodeKind;
  }
  const parentDealId = obj.parentDealId !== undefined && obj.parentDealId !== null && obj.parentDealId !== ''
    ? assertUuid(String(obj.parentDealId), 'parentDealId')
    : null;
  const ownerUserId = optionalCleanString(obj.ownerUserId, 'ownerUserId', 128);
  const alternativeGroupId = optionalCleanString(obj.alternativeGroupId, 'alternativeGroupId', 128);
  let expectedCloseDate: string | null = null;
  if (obj.expectedCloseDate !== undefined && obj.expectedCloseDate !== null && obj.expectedCloseDate !== '') {
    const raw = assertCleanString(obj.expectedCloseDate, 'expectedCloseDate', 10, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(raw) || Number.isNaN(Date.parse(`${raw}T00:00:00Z`))) {
      throw new NativeCrmError('INPUT_INVALID', 400, 'expectedCloseDate must be YYYY-MM-DD');
    }
    expectedCloseDate = raw;
  }
  const FORECAST_CATS = new Set(['pipeline', 'best_case', 'commit', 'omitted']);
  let forecastCategory: 'pipeline' | 'best_case' | 'commit' | 'omitted' | undefined;
  if (obj.forecastCategory !== undefined && obj.forecastCategory !== null && obj.forecastCategory !== '') {
    if (typeof obj.forecastCategory !== 'string' || !FORECAST_CATS.has(obj.forecastCategory)) {
      throw new NativeCrmError('INPUT_INVALID', 400, 'forecastCategory invalid');
    }
    forecastCategory = obj.forecastCategory as 'pipeline' | 'best_case' | 'commit' | 'omitted';
  }

  return Object.freeze({
    leadId,
    customerId,
    productId,
    pipelineId,
    stageKey,
    title,
    expectedValueMinor,
    currency,
    customFieldValues,
    ...(subStatusCategory !== undefined ? { subStatusCategory } : {}),
    subStatusReason,
    branchId,
    ...(episodeKind !== undefined ? { episodeKind } : {}),
    parentDealId,
    ownerUserId,
    expectedCloseDate,
    ...(forecastCategory !== undefined ? { forecastCategory } : {}),
    alternativeGroupId,
  });
}

export function validateMoveDealStageBody(body: unknown): {
  readonly stageKey: string;
  readonly reason: string | null;
  readonly subStatusCategory?: CrmSubStatusCategory;
  readonly subStatusReason?: string | null;
  readonly customFieldUpdates?: Readonly<Record<string, unknown>>;
  readonly unknownExceptions?: Readonly<Record<string, UnknownExceptionInputValue>>;
} {
  const obj = asRecord(body);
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
    stageKey,
    reason,
    ...(subStatusCategory !== undefined ? { subStatusCategory } : {}),
    ...(subStatusReason !== undefined ? { subStatusReason } : {}),
    ...(customFieldUpdates !== undefined ? { customFieldUpdates } : {}),
    ...(unknownExceptions !== undefined ? { unknownExceptions } : {}),
  });
}
