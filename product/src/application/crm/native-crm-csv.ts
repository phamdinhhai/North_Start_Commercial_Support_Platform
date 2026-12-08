import type {
  CrmCsvCommitResult,
  CrmCsvCommitRowResult,
  CrmCsvPreviewResult,
  CrmCsvPreviewRow,
  CrmIntakeResult,
  CrmSourceChannel,
} from '../../domain/crm/crm.types';
import type { NativeCrmStore } from '../../ports/native-crm';
import { validateCsvRows } from './native-crm.validation';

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
