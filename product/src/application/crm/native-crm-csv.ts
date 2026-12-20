import {
  normalizeContactPoint,
  normalizeEmail,
  normalizePhone,
} from '../../domain/crm/contact-normalization';
import type {
  CrmCsvCommitResult,
  CrmCsvCommitRowResult,
  CrmCsvPreviewResult,
  CrmCsvPreviewRow,
  CrmDuplicateCandidate,
  CrmIntakeResult,
  CrmSourceChannel,
} from '../../domain/crm/crm.types';
import { NativeCrmError, type NativeCrmStore } from '../../ports/native-crm';
import { CONTROL_CHAR_RE, asRecord } from './native-crm.validation';
import {
  type CrmCsvIntakeKind,
  normalizeCsvIntakeKind,
  normalizeCsvSourceChannel,
  parseCsvTextToRowObjects,
  sha256Hex,
} from './native-crm-csv-parser';

export type { CrmCsvIntakeKind };

const MAX_CSV_ROWS = 1500;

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
  readonly customFieldValues: Readonly<Record<string, unknown>>;
  readonly rowSha256: string;
}

export interface CsvBatchIdempotencyStore {
  findCommittedBatch(workspaceId: string, idempotencyKey: string): Promise<CrmCsvCommitResult | null>;
  saveCommittedBatch(input: {
    readonly workspaceId: string;
    readonly idempotencyKey: string;
    readonly fileSha256: string;
    readonly intakeKind: CrmCsvIntakeKind;
    readonly sourceChannel: CrmSourceChannel;
    readonly actorUserId: string;
    readonly result: CrmCsvCommitResult;
  }): Promise<void>;
}

export function validateCsvRows(body: unknown): {
  readonly rows: readonly ValidatedCsvRow[];
  readonly skipDuplicates: boolean;
  readonly createDeals: boolean;
  readonly intakeKind: CrmCsvIntakeKind;
  readonly defaultSourceChannel: CrmSourceChannel;
  readonly fileSha256: string;
  readonly idempotencyKey: string;
} {
  const obj = asRecord(body);
  const intakeKind = normalizeCsvIntakeKind(obj.intakeKind);
  const defaultSourceChannel = normalizeCsvSourceChannel(obj.sourceChannel) ?? 'csv_import';

  let rawRows: unknown[];
  let canonicalRawInput = '';
  if (typeof obj.csvText === 'string' && obj.csvText.trim().length > 0) {
    canonicalRawInput = obj.csvText.trim();
    rawRows = [...parseCsvTextToRowObjects(canonicalRawInput, defaultSourceChannel)];
  } else if (Array.isArray(obj.rows)) {
    rawRows = obj.rows;
    canonicalRawInput = JSON.stringify(rawRows);
  } else {
    throw new NativeCrmError('INPUT_INVALID', 400, 'rows array or csvText is required (1..1500 rows)');
  }

  if (rawRows.length < 1 || rawRows.length > MAX_CSV_ROWS) {
    throw new NativeCrmError('INPUT_INVALID', 400, `rows must contain 1 to ${MAX_CSV_ROWS} items`);
  }

  const skipDuplicates = obj.skipDuplicates === true;
  const createDeals = obj.createDeals === true && intakeKind === 'lead';
  const fileSha256 = sha256Hex(`${intakeKind}|${defaultSourceChannel}|${canonicalRawInput}`);
  const idempotencyKey =
    typeof obj.idempotencyKey === 'string' && obj.idempotencyKey.trim().length >= 4
      ? obj.idempotencyKey.trim().slice(0, 128)
      : `csv:${fileSha256.slice(0, 48)}`;

  const rows: ValidatedCsvRow[] = rawRows.map((raw, idx) => {
    const rowIndex = idx + 1;
    const errors: string[] = [];
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return Object.freeze({
        rowIndex, valid: false, errors: ['row must be an object'], displayName: '', utterance: '',
        sourceChannel: defaultSourceChannel, phoneNormalized: null, phoneMasked: null,
        emailNormalized: null, emailMasked: null, targetCourse: null, currentLevel: null,
        customFieldValues: {}, rowSha256: sha256Hex(`invalid:${rowIndex}`),
      });
    }
    const r = raw as Record<string, unknown>;
    const displayName = typeof r.displayName === 'string' ? r.displayName.trim() : '';
    if (!displayName || displayName.length > 200 || CONTROL_CHAR_RE.test(displayName)) {
      errors.push('displayName is required (1..200 chars)');
    }
    const rawUtterance = typeof r.utterance === 'string' ? r.utterance.trim() : '';
    const utterance = rawUtterance || (intakeKind === 'contact_only' || intakeKind === 'customer_update' ? `Contact import: ${displayName}` : '');
    if (!utterance || utterance.length > 4000) {
      errors.push('utterance is required (1..4000 chars)');
    }

    let sourceChannel: CrmSourceChannel = defaultSourceChannel;
    if (r.sourceChannel !== undefined && r.sourceChannel !== null && String(r.sourceChannel).trim() !== '') {
      const normalizedChannel = normalizeCsvSourceChannel(r.sourceChannel);
      if (normalizedChannel) sourceChannel = normalizedChannel;
      else errors.push('sourceChannel is invalid');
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

    const customFieldValues: Record<string, unknown> = {};
    if (r.customFields && typeof r.customFields === 'object' && !Array.isArray(r.customFields)) {
      for (const [k, v] of Object.entries(r.customFields as Record<string, unknown>)) {
        if (typeof v === 'string' && v.trim()) customFieldValues[k] = v.trim().slice(0, 300);
      }
    }
    if (targetCourse) customFieldValues.target_course = targetCourse;
    if (currentLevel) customFieldValues.current_level = currentLevel;

    const rowSha256 = sha256Hex(JSON.stringify([
      displayName.toLowerCase(), phoneNormalized, emailNormalized, sourceChannel, utterance, customFieldValues,
    ]));

    return Object.freeze({
      rowIndex, valid: errors.length === 0, errors, displayName, utterance, sourceChannel,
      phoneNormalized, phoneMasked, emailNormalized, emailMasked, targetCourse, currentLevel,
      customFieldValues, rowSha256,
    });
  });

  return Object.freeze({
    rows, skipDuplicates, createDeals, intakeKind, defaultSourceChannel, fileSha256, idempotencyKey,
  });
}

function detectCrossEntityConflict(candidates: readonly CrmDuplicateCandidate[]): boolean {
  const phoneEntities = new Set<string>();
  const emailEntities = new Set<string>();
  for (const c of candidates) {
    const key = `${c.entityType}:${c.entityId}`;
    if (c.matchKind === 'phone') phoneEntities.add(key);
    else if (c.matchKind === 'email') emailEntities.add(key);
  }
  if (phoneEntities.size === 0 || emailEntities.size === 0) return false;
  for (const pe of phoneEntities) {
    for (const ee of emailEntities) {
      if (pe !== ee) return true;
    }
  }
  return false;
}

export interface CsvRowIngestPayload {
  readonly intakeMode: 'csv_import';
  readonly displayName: string;
  readonly utterance: string;
  readonly sourceChannel: CrmSourceChannel;
  readonly externalRecordId: string | null;
  readonly conversationId: null;
  readonly connectionId: null;
  readonly phoneNormalized: string | null;
  readonly phoneMasked: string | null;
  readonly emailNormalized: string | null;
  readonly emailMasked: string | null;
  readonly customFieldValues: Readonly<Record<string, unknown>>;
  readonly createDeal: boolean;
  readonly productId: null;
  readonly expectedValueMinor: null;
  readonly currency: null;
}

export async function previewCsvImportBatch(
  store: NativeCrmStore,
  workspaceId: string,
  body: unknown,
): Promise<CrmCsvPreviewResult & {
  readonly validRows: number;
  readonly invalidRows: number;
  readonly conflictCount: number;
  readonly intakeKind: CrmCsvIntakeKind;
  readonly fileSha256: string;
}> {
  const { rows, intakeKind, fileSha256 } = validateCsvRows(body);

  const seenPhones = new Map<string, number>();
  const seenEmails = new Map<string, number>();
  const previewRows: Array<CrmCsvPreviewRow & {
    readonly rowNumber: number;
    readonly displayName: string;
    readonly phone: string | null;
    readonly email: string | null;
    readonly sourceChannel: CrmSourceChannel;
    readonly hasConflict: boolean;
  }> = [];
  let validCount = 0;
  let invalidCount = 0;
  let duplicateCount = 0;
  let conflictCount = 0;

  for (const row of rows) {
    if (!row.valid) {
      invalidCount += 1;
      previewRows.push(Object.freeze({
        rowIndex: row.rowIndex, rowNumber: row.rowIndex, displayName: row.displayName,
        phone: row.phoneMasked, email: row.emailMasked, sourceChannel: row.sourceChannel,
        valid: false, errors: row.errors, phoneMasked: row.phoneMasked, emailMasked: row.emailMasked,
        isDuplicate: false, hasConflict: false, duplicateCandidates: [], batchDuplicateOfRow: null,
      }));
      continue;
    }

    validCount += 1;
    const batchDupRow =
      (row.phoneNormalized ? seenPhones.get(row.phoneNormalized) : undefined) ??
      (row.emailNormalized ? seenEmails.get(row.emailNormalized) : undefined) ??
      null;

    if (row.phoneNormalized && !seenPhones.has(row.phoneNormalized)) seenPhones.set(row.phoneNormalized, row.rowIndex);
    if (row.emailNormalized && !seenEmails.has(row.emailNormalized)) seenEmails.set(row.emailNormalized, row.rowIndex);

    const duplicateCandidates = await store.findDuplicateCandidates(workspaceId, {
      phoneNormalized: row.phoneNormalized,
      emailNormalized: row.emailNormalized,
    });
    const hasConflict = detectCrossEntityConflict(duplicateCandidates);
    const isDuplicate = duplicateCandidates.length > 0 || batchDupRow !== null;
    if (hasConflict) conflictCount += 1;
    else if (isDuplicate) duplicateCount += 1;

    previewRows.push(Object.freeze({
      rowIndex: row.rowIndex, rowNumber: row.rowIndex, displayName: row.displayName,
      phone: row.phoneMasked, email: row.emailMasked, sourceChannel: row.sourceChannel,
      valid: true, errors: [], phoneMasked: row.phoneMasked, emailMasked: row.emailMasked,
      isDuplicate, hasConflict, duplicateCandidates, batchDuplicateOfRow: batchDupRow,
    }));
  }

  return Object.freeze({
    totalRows: rows.length,
    validCount,
    invalidCount,
    validRows: validCount,
    invalidRows: invalidCount,
    duplicateCount,
    conflictCount,
    intakeKind,
    fileSha256,
    rows: previewRows,
  });
}

export async function commitCsvImportBatch(
  store: NativeCrmStore,
  workspaceId: string,
  body: unknown,
  ingestRow: (payload: CsvRowIngestPayload) => Promise<CrmIntakeResult>,
  options?: {
    readonly actorUserId?: string;
    readonly batchStore?: CsvBatchIdempotencyStore | null;
    readonly ingestContactOnly?: (row: ValidatedCsvRow) => Promise<{ readonly customerId: string }>;
  },
): Promise<CrmCsvCommitResult & {
  readonly createdCount: number;
  readonly skippedCount: number;
  readonly errorCount: number;
  readonly conflictCount: number;
  readonly intakeKind: CrmCsvIntakeKind;
  readonly idempotentReplay: boolean;
  readonly items: ReadonlyArray<{ readonly leadId: string | null; readonly customerId?: string | null; readonly displayName: string }>;
}> {
  const {
    rows, skipDuplicates, createDeals, intakeKind, defaultSourceChannel, fileSha256, idempotencyKey,
  } = validateCsvRows(body);

  if (options?.batchStore) {
    const prior = await options.batchStore.findCommittedBatch(workspaceId, idempotencyKey);
    if (prior) {
      const priorAny = prior as unknown as Record<string, unknown>;
      return Object.freeze({
        ...prior,
        createdCount: typeof priorAny.createdCount === 'number' ? priorAny.createdCount : prior.importedCount,
        skippedCount: typeof priorAny.skippedCount === 'number' ? priorAny.skippedCount : prior.skippedDuplicateCount,
        errorCount: typeof priorAny.errorCount === 'number' ? priorAny.errorCount : prior.failedCount,
        conflictCount: typeof priorAny.conflictCount === 'number' ? priorAny.conflictCount : 0,
        intakeKind,
        idempotentReplay: true,
        items: Array.isArray(priorAny.items) ? (priorAny.items as Array<{ leadId: string | null; customerId?: string | null; displayName: string }>) : [],
      });
    }
  }

  const results: CrmCsvCommitRowResult[] = [];
  const items: Array<{ readonly leadId: string | null; readonly customerId?: string | null; readonly displayName: string }> = [];
  let importedCount = 0;
  let skippedDuplicateCount = 0;
  let conflictCount = 0;
  let failedCount = 0;

  for (const row of rows) {
    if (!row.valid) {
      failedCount += 1;
      results.push(Object.freeze({
        rowIndex: row.rowIndex, outcome: 'invalid', leadId: null, dealId: null, errors: row.errors, duplicateCandidates: [],
      }));
      continue;
    }

    const existingDuplicates = await store.findDuplicateCandidates(workspaceId, {
      phoneNormalized: row.phoneNormalized,
      emailNormalized: row.emailNormalized,
    });

    // BD-J15: Phone matches Entity A while email matches distinct Entity B -> never arbitrarily pick A or B!
    if (detectCrossEntityConflict(existingDuplicates)) {
      conflictCount += 1;
      skippedDuplicateCount += 1;
      results.push(Object.freeze({
        rowIndex: row.rowIndex, outcome: 'skipped_duplicate', leadId: null, dealId: null,
        errors: ['IDENTITY_CONFLICT_REVIEW_REQUIRED: phone and email match different existing records'],
        duplicateCandidates: existingDuplicates,
      }));
      continue;
    }

    if (skipDuplicates && existingDuplicates.length > 0) {
      skippedDuplicateCount += 1;
      results.push(Object.freeze({
        rowIndex: row.rowIndex, outcome: 'skipped_duplicate', leadId: null, dealId: null,
        errors: [], duplicateCandidates: existingDuplicates,
      }));
      continue;
    }

    if ((intakeKind === 'contact_only' || intakeKind === 'customer_update') && options?.ingestContactOnly) {
      const cust = await options.ingestContactOnly(row);
      importedCount += 1;
      items.push(Object.freeze({ leadId: null, customerId: cust.customerId, displayName: row.displayName }));
      results.push(Object.freeze({
        rowIndex: row.rowIndex, outcome: 'imported', leadId: null, dealId: null,
        errors: [], duplicateCandidates: existingDuplicates,
      }));
      continue;
    }

    const intake = await ingestRow({
      intakeMode: 'csv_import',
      displayName: row.displayName,
      utterance: row.utterance,
      sourceChannel: row.sourceChannel,
      externalRecordId: `${idempotencyKey}:row:${row.rowIndex}:${row.rowSha256.slice(0, 12)}`,
      conversationId: null,
      connectionId: null,
      phoneNormalized: row.phoneNormalized,
      phoneMasked: row.phoneMasked,
      emailNormalized: row.emailNormalized,
      emailMasked: row.emailMasked,
      customFieldValues: row.customFieldValues,
      createDeal: createDeals,
      productId: null,
      expectedValueMinor: null,
      currency: null,
    });
    importedCount += 1;
    items.push(Object.freeze({ leadId: intake.leadId, displayName: row.displayName }));
    results.push(Object.freeze({
      rowIndex: row.rowIndex, outcome: 'imported', leadId: intake.leadId, dealId: intake.dealId,
      errors: [], duplicateCandidates: intake.duplicateCandidates,
    }));
  }

  const finalResult = Object.freeze({
    totalRows: rows.length,
    importedCount,
    skippedDuplicateCount,
    failedCount,
    createdCount: importedCount,
    skippedCount: skippedDuplicateCount,
    errorCount: failedCount,
    conflictCount,
    intakeKind,
    idempotentReplay: false,
    items,
    results,
  });

  if (options?.batchStore) {
    await options.batchStore.saveCommittedBatch({
      workspaceId,
      idempotencyKey,
      fileSha256,
      intakeKind,
      sourceChannel: defaultSourceChannel,
      actorUserId: options.actorUserId ?? 'system',
      result: finalResult,
    });
  }

  return finalResult;
}
