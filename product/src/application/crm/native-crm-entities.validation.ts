import { normalizeContactPoint } from '../../domain/crm/contact-normalization';
import type { CrmContactPointKind } from '../../domain/crm/crm.types';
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
  });
}

export function validateMoveDealStageBody(body: unknown): {
  readonly stageKey: string;
  readonly reason: string | null;
} {
  const obj = asRecord(body);
  const stageKey = assertCleanString(obj.stageKey, 'stageKey', 1, 128);
  const reason = optionalCleanString(obj.reason, 'reason', 1000, true);
  return Object.freeze({ stageKey, reason });
}
