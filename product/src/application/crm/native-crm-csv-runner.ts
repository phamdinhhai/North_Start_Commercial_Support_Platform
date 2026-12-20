import type { CrmCsvCommitResult, CrmIntakeResult } from '../../domain/crm/crm.types';
import type { AuthContext } from '../../ports/auth';
import type { NativeCrmStore } from '../../ports/native-crm';
import { commitCsvImportBatch, type CsvRowIngestPayload } from './native-crm-csv';

/**
 * Durable CSV commit runner wiring `NativeCrmStore`'s optional `crm_import_batch`
 * idempotency persistence and contact-only customer creation (Wave A BG-03).
 */
export function runNativeCrmCsvCommit(
  store: NativeCrmStore,
  authed: AuthContext,
  body: unknown,
  ingestRow: (row: CsvRowIngestPayload) => Promise<CrmIntakeResult>,
): Promise<CrmCsvCommitResult> {
  const batchStore =
    store.findCommittedCsvBatch && store.saveCommittedCsvBatch
      ? {
          findCommittedBatch: async (ws: string, key: string) =>
            (await store.findCommittedCsvBatch!(ws, key)) as CrmCsvCommitResult | null,
          saveCommittedBatch: async (rec: {
            readonly workspaceId: string;
            readonly idempotencyKey: string;
            readonly fileSha256: string;
            readonly intakeKind: string;
            readonly sourceChannel: string;
            readonly actorUserId: string;
            readonly result: CrmCsvCommitResult;
          }) =>
            store.saveCommittedCsvBatch!({
              ...rec,
              result: rec.result as unknown as Record<string, unknown>,
            }),
        }
      : null;

  return commitCsvImportBatch(store, authed.workspaceId, body, ingestRow, {
    actorUserId: authed.userId,
    batchStore,
    ingestContactOnly: async (row) => {
      const contactPoints = [
        ...(row.phoneNormalized && row.phoneMasked
          ? [{ kind: 'phone' as const, normalizedValue: row.phoneNormalized, maskedValue: row.phoneMasked, isPrimary: true }]
          : []),
        ...(row.emailNormalized && row.emailMasked
          ? [{ kind: 'email' as const, normalizedValue: row.emailNormalized, maskedValue: row.emailMasked, isPrimary: true }]
          : []),
      ];
      const created = await store.createCustomer({
        workspaceId: authed.workspaceId,
        actorId: authed.userId,
        displayName: row.displayName,
        notes: row.utterance || null,
        customFields: { sourceChannel: row.sourceChannel, intakeKind: 'contact_only', ...row.customFieldValues },
        contactPoints,
      });
      return { customerId: created.customer.id };
    },
  });
}
