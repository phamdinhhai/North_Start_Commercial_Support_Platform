import type { AuthContext } from '../../ports/auth';
import type { TransactionRunner } from '../postgres/migrator';
import type { SqlExecutor } from '../postgres/postgres.service';
import { PgNativeCrmStore } from './pg-native-crm.store';

export interface ProjectablePancakeCustomerRecord {
  readonly identity: {
    readonly pageId: string;
    readonly pageCustomerId: string | null;
    readonly psid: string | null;
    readonly globalCustomerId: string | null;
    readonly globalCustomerScopeVerification: 'UNVERIFIED_DOCUMENTED_GLOBAL_ID' | 'NOT_PRESENT';
  };
  readonly name: string | null;
  readonly gender?: string | null;
  readonly birthday?: string | null;
  readonly livesIn?: string | null;
  readonly canInbox?: boolean | null;
  readonly isBanned?: boolean | null;
  readonly avatarUrl?: string | null;
  readonly orderCount?: number | null;
  readonly purchasedAmount?: number | null;
  readonly levelName?: string | null;
  readonly recentOrdersSummary?: readonly Readonly<Record<string, unknown>>[];
  readonly adClicks?: readonly Readonly<Record<string, unknown>>[];
  readonly notes?: readonly Readonly<Record<string, unknown>>[];
  readonly phoneNumbers: readonly string[];
  readonly emails: readonly string[];
  readonly tags: readonly string[];
  readonly allowUseDataForTrainingAi: boolean | null;
}

export type PgCanonicalCustomerProjector = (
  actor: AuthContext,
  record: ProjectablePancakeCustomerRecord,
) => Promise<{ readonly customerId: string; readonly created: boolean }>;

function maskPhone(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (digits.length <= 4) return '****';
  return `${digits.slice(0, 3)}****${digits.slice(-3)}`;
}

function maskEmail(raw: string): string {
  const [local, domain] = raw.split('@');
  if (!local || !domain) return '***';
  return `${local.slice(0, 2)}***@${domain}`;
}

/**
 * W02-02 Real PostgreSQL Canonical Customer Projector for Pancake Customer Directory.
 * - Matches an existing canonical `crm_customer` ONLY by exact workspace + `(pancake, pageId, pageCustomerId|psid)`
 *   composite native key stored in `crm_customer.custom_fields->>'pancakeNativeKey'`.
 * - NEVER auto-merges across different pages, display names, or shared/unverified phones (I-06).
 * - NEVER fabricates a commercial Lead (I-01).
 * - Stores authorized masked contact points only when `record.phoneNumbers`/`record.emails` were explicitly permitted by grant.
 */
export function createPgPancakeCanonicalCustomerProjector(
  db: TransactionRunner & SqlExecutor,
): PgCanonicalCustomerProjector {
  return async (actor: AuthContext, record: ProjectablePancakeCustomerRecord) => {
    const nativeIdKind: 'page_customer_id' | 'psid' | 'global_customer_id' | null =
      record.identity.pageCustomerId ? 'page_customer_id'
        : record.identity.psid ? 'psid'
          : record.identity.globalCustomerId ? 'global_customer_id'
            : null;
    const nativeId = record.identity.pageCustomerId ?? record.identity.psid ?? record.identity.globalCustomerId;
    if (!nativeId || !nativeIdKind) {
      throw new Error('Cannot project Pancake customer without native identifier');
    }
    // W05-01: Typed namespace key prevents collisions across page_customer_id / psid / global_customer_id
    const pancakeNativeKey = `pancake:${record.identity.pageId}:${nativeIdKind}:${nativeId}`;

    // W02-02: Transaction-scoped advisory lock prevents duplicate crm_customer rows under concurrent projection
    return db.withTransaction(async (tx) => {
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))', [actor.workspaceId, pancakeNativeKey]);
      const existing = await tx.query<{ readonly id: string }>(
        `SELECT id FROM crm_customer
          WHERE workspace_id = $1
            AND (
              custom_fields->>'pancakeNativeKey' = $2
              OR ($3::text IS NOT NULL AND custom_fields->>'pancakePageId' = $4 AND custom_fields->>'pancakePsid' = $3)
            )
          ORDER BY created_at ASC
          LIMIT 1`,
        [actor.workspaceId, pancakeNativeKey, record.identity.psid ?? null, record.identity.pageId],
      );
      const richFields: Record<string, unknown> = {
        ...(record.identity.pageCustomerId ? { pancakePageCustomerId: record.identity.pageCustomerId } : {}),
        ...(record.identity.psid ? { pancakePsid: record.identity.psid } : {}),
        ...(record.identity.globalCustomerId ? { pancakeGlobalCustomerId: record.identity.globalCustomerId } : {}),
        ...(record.allowUseDataForTrainingAi !== undefined && record.allowUseDataForTrainingAi !== null
          ? { allowUseDataForTrainingAi: record.allowUseDataForTrainingAi }
          : {}),
        ...(record.gender !== undefined && record.gender !== null ? { gender: record.gender } : {}),
        ...(record.birthday !== undefined && record.birthday !== null ? { birthday: record.birthday } : {}),
        ...(record.livesIn !== undefined && record.livesIn !== null ? { livesIn: record.livesIn } : {}),
        ...(record.canInbox !== undefined && record.canInbox !== null ? { canInbox: record.canInbox } : {}),
        ...(record.isBanned !== undefined && record.isBanned !== null ? { isBanned: record.isBanned } : {}),
        ...(record.avatarUrl !== undefined && record.avatarUrl !== null ? { avatarUrl: record.avatarUrl } : {}),
        ...(record.orderCount !== undefined && record.orderCount !== null ? { orderCount: record.orderCount } : {}),
        ...(record.purchasedAmount !== undefined && record.purchasedAmount !== null ? { purchasedAmount: record.purchasedAmount } : {}),
        ...(record.levelName !== undefined && record.levelName !== null ? { levelName: record.levelName } : {}),
        ...(record.recentOrdersSummary && record.recentOrdersSummary.length > 0 ? { recentOrdersSummary: record.recentOrdersSummary.slice(0, 20) } : {}),
        ...(record.adClicks && record.adClicks.length > 0 ? { adClicks: record.adClicks.slice(0, 30) } : {}),
        ...(record.notes && record.notes.length > 0 ? { notes: record.notes.slice(0, 20) } : {}),
        ...(record.tags.length > 0 ? { tags: [...record.tags] } : {}),
      };
      if (existing.rows[0]) {
        if (Object.keys(richFields).length > 0) {
          await tx.query(
            `UPDATE crm_customer
                SET custom_fields = COALESCE(custom_fields, '{}'::jsonb) || $3::jsonb,
                    updated_at = now()
              WHERE workspace_id = $1 AND id = $2::uuid`,
            [actor.workspaceId, existing.rows[0].id, JSON.stringify(richFields)],
          );
        }
        return Object.freeze({ customerId: existing.rows[0].id, created: false });
      }

      const contactPoints: Array<{
        readonly kind: 'phone' | 'email';
        readonly normalizedValue: string;
        readonly maskedValue: string;
        readonly isPrimary: boolean;
      }> = [];
      record.phoneNumbers.forEach((phone, idx) => {
        const normalized = phone.replace(/[^\d+]/g, '').trim();
        if (normalized) {
          contactPoints.push({
            kind: 'phone',
            normalizedValue: normalized,
            maskedValue: maskPhone(normalized),
            isPrimary: idx === 0,
          });
        }
      });
      record.emails.forEach((email, idx) => {
        const normalized = email.trim().toLowerCase();
        if (normalized && normalized.includes('@')) {
          contactPoints.push({
            kind: 'email',
            normalizedValue: normalized,
            maskedValue: maskEmail(normalized),
            isPrimary: idx === 0,
          });
        }
      });

      const displayName = record.name?.trim() || `Pancake Customer ${nativeId.slice(0, 12)}`;
      const txStore = new PgNativeCrmStore({
        query: tx.query.bind(tx),
        withTransaction: async <T>(fn: (inner: SqlExecutor) => Promise<T>) => fn(tx),
      });
      const created = await txStore.createCustomer({
        workspaceId: actor.workspaceId,
        actorId: actor.userId,
        displayName,
        notes: null,
        customFields: {
          pancakeNativeKey,
          sourceProvider: 'pancake',
          pancakePageId: record.identity.pageId,
          pancakePageCustomerId: record.identity.pageCustomerId,
          pancakePsid: record.identity.psid,
          pancakeGlobalCustomerId: record.identity.globalCustomerId,
          globalCustomerScopeVerification: record.identity.globalCustomerScopeVerification,
          mergeAuthority: 'EVIDENCE_ONLY_NO_AUTO_MERGE',
          aiTrainingAuthorized: false,
          allowUseDataForTrainingAi: record.allowUseDataForTrainingAi,
          tags: [...record.tags],
          ...richFields,
        },
        contactPoints,
      });
      return Object.freeze({ customerId: created.customer.id, created: true });
    });
  };
}
