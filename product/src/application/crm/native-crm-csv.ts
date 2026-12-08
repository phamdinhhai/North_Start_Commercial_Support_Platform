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
  CrmIntakeResult,
  CrmSourceChannel,
} from '../../domain/crm/crm.types';
import { NativeCrmError, type NativeCrmStore } from '../../ports/native-crm';
import { CONTROL_CHAR_RE, asRecord } from './native-crm.validation';

const CSV_SOURCE_CHANNELS = new Set<CrmSourceChannel>([
  'pancake', 'meta', 'tiktok', 'zalo', 'hotline', 'walk_in', 'website', 'csv_import',
]);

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
      if (typeof r.sourceChannel === 'string' && CSV_SOURCE_CHANNELS.has(r.sourceChannel as CrmSourceChannel)) {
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

export interface CsvRowIngestPayload {
  readonly intakeMode: 'csv_import';
  readonly displayName: string;
  readonly utterance: string;
  readonly sourceChannel: CrmSourceChannel;
  readonly externalRecordId: null;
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
): Promise<CrmCsvPreviewResult> {
  const { rows } = validateCsvRows(body);

  const seenPhones = new Map<string, number>();
  const seenEmails = new Map<string, number>();
  const previewRows: CrmCsvPreviewRow[] = [];
  let validCount = 0;
  let invalidCount = 0;
  let duplicateCount = 0;

  for (const row of rows) {
    if (!row.valid) {
      invalidCount += 1;
      previewRows.push(
        Object.freeze({
          rowIndex: row.rowIndex,
          valid: false,
          errors: row.errors,
          phoneMasked: row.phoneMasked,
          emailMasked: row.emailMasked,
          isDuplicate: false,
          duplicateCandidates: [],
          batchDuplicateOfRow: null,
        }),
      );
      continue;
    }

    validCount += 1;
    const batchDupRow =
      (row.phoneNormalized ? seenPhones.get(row.phoneNormalized) : undefined) ??
      (row.emailNormalized ? seenEmails.get(row.emailNormalized) : undefined) ??
      null;

    if (row.phoneNormalized && !seenPhones.has(row.phoneNormalized)) {
      seenPhones.set(row.phoneNormalized, row.rowIndex);
    }
    if (row.emailNormalized && !seenEmails.has(row.emailNormalized)) {
      seenEmails.set(row.emailNormalized, row.rowIndex);
    }

    const duplicateCandidates = await store.findDuplicateCandidates(workspaceId, {
      phoneNormalized: row.phoneNormalized,
      emailNormalized: row.emailNormalized,
    });
    const isDuplicate = duplicateCandidates.length > 0 || batchDupRow !== null;
    if (isDuplicate) duplicateCount += 1;

    previewRows.push(
      Object.freeze({
        rowIndex: row.rowIndex,
        valid: true,
        errors: [],
        phoneMasked: row.phoneMasked,
        emailMasked: row.emailMasked,
        isDuplicate,
        duplicateCandidates,
        batchDuplicateOfRow: batchDupRow,
      }),
    );
  }

  return Object.freeze({
    totalRows: rows.length,
    validCount,
    invalidCount,
    duplicateCount,
    rows: previewRows,
  });
}

export async function commitCsvImportBatch(
  store: NativeCrmStore,
  workspaceId: string,
  body: unknown,
  ingestRow: (payload: CsvRowIngestPayload) => Promise<CrmIntakeResult>,
): Promise<CrmCsvCommitResult> {
  const { rows, skipDuplicates, createDeals } = validateCsvRows(body);

  const results: CrmCsvCommitRowResult[] = [];
  let importedCount = 0;
  let skippedDuplicateCount = 0;
  let failedCount = 0;

  for (const row of rows) {
    if (!row.valid) {
      failedCount += 1;
      results.push(
        Object.freeze({
          rowIndex: row.rowIndex,
          outcome: 'invalid',
          leadId: null,
          dealId: null,
          errors: row.errors,
          duplicateCandidates: [],
        }),
      );
      continue;
    }

    const existingDuplicates = await store.findDuplicateCandidates(workspaceId, {
      phoneNormalized: row.phoneNormalized,
      emailNormalized: row.emailNormalized,
    });

    if (skipDuplicates && existingDuplicates.length > 0) {
      skippedDuplicateCount += 1;
      results.push(
        Object.freeze({
          rowIndex: row.rowIndex,
          outcome: 'skipped_duplicate',
          leadId: null,
          dealId: null,
          errors: [],
          duplicateCandidates: existingDuplicates,
        }),
      );
      continue;
    }

    const customFieldValues: Record<string, unknown> = {};
    if (row.targetCourse) customFieldValues.target_course = row.targetCourse;
    if (row.currentLevel) customFieldValues.current_level = row.currentLevel;

    const intake = await ingestRow({
      intakeMode: 'csv_import',
      displayName: row.displayName,
      utterance: row.utterance,
      sourceChannel: row.sourceChannel,
      externalRecordId: null,
      conversationId: null,
      connectionId: null,
      phoneNormalized: row.phoneNormalized,
      phoneMasked: row.phoneMasked,
      emailNormalized: row.emailNormalized,
      emailMasked: row.emailMasked,
      customFieldValues,
      createDeal: createDeals,
      productId: null,
      expectedValueMinor: null,
      currency: null,
    });
    importedCount += 1;
    results.push(
      Object.freeze({
        rowIndex: row.rowIndex,
        outcome: 'imported',
        leadId: intake.leadId,
        dealId: intake.dealId,
        errors: [],
        duplicateCandidates: intake.duplicateCandidates,
      }),
    );
  }

  return Object.freeze({
    totalRows: rows.length,
    importedCount,
    skippedDuplicateCount,
    failedCount,
    results,
  });
}
