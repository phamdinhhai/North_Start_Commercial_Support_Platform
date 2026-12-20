import type { AuthContext } from '../../ports/auth';
import type { TransactionRunner } from '../postgres/migrator';
import type { SqlExecutor } from '../postgres/postgres.service';
import { computeWorkspaceContactHmac } from '../../domain/crm/contact-hmac';
import { normalizeEmail, normalizePhone } from '../../domain/crm/contact-normalization';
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
) => Promise<{ readonly customerId: string; readonly created: boolean; readonly identityCandidatesRecorded?: number }>;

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

interface NormalizedContactInput {
  readonly kind: 'phone' | 'email';
  readonly normalizedValue: string;
  readonly maskedValue: string;
  readonly contactHmac: string;
  readonly isPrimary: boolean;
}

function buildNormalizedContacts(workspaceId: string, record: ProjectablePancakeCustomerRecord): NormalizedContactInput[] {
  const out: NormalizedContactInput[] = [];
  const seen = new Set<string>();
  record.phoneNumbers.forEach((phone, idx) => {
    const normalized = normalizePhone(phone) ?? phone.replace(/[^\d+]/g, '').trim();
    if (!normalized || seen.has(`phone:${normalized}`)) return;
    seen.add(`phone:${normalized}`);
    out.push({
      kind: 'phone',
      normalizedValue: normalized,
      maskedValue: maskPhone(normalized),
      contactHmac: computeWorkspaceContactHmac(workspaceId, 'phone', normalized),
      isPrimary: idx === 0,
    });
  });
  record.emails.forEach((email, idx) => {
    const normalized = normalizeEmail(email) ?? email.trim().toLowerCase();
    if (!normalized || !normalized.includes('@') || seen.has(`email:${normalized}`)) return;
    seen.add(`email:${normalized}`);
    out.push({
      kind: 'email',
      normalizedValue: normalized,
      maskedValue: maskEmail(normalized),
      contactHmac: computeWorkspaceContactHmac(workspaceId, 'email', normalized),
      isPrimary: idx === 0,
    });
  });
  return out;
}

async function upsertContactsAndEmitCandidates(
  tx: SqlExecutor,
  workspaceId: string,
  actorUserId: string,
  customerId: string,
  contacts: readonly NormalizedContactInput[],
  pageId: string,
): Promise<number> {
  let candidatesRecorded = 0;
  for (const cp of contacts) {
    await tx.query(
      `INSERT INTO crm_contact_point (workspace_id, customer_id, kind, normalized_value, masked_value, contact_hmac, is_primary, is_active, created_by)
       VALUES ($1, $2::uuid, $3, $4, $5, $6, $7, TRUE, $8)
       ON CONFLICT (workspace_id, customer_id, kind, normalized_value) DO UPDATE SET
         contact_hmac = COALESCE(crm_contact_point.contact_hmac, EXCLUDED.contact_hmac),
         masked_value = EXCLUDED.masked_value,
         is_active = TRUE`,
      [workspaceId, customerId, cp.kind, cp.normalizedValue, cp.maskedValue, cp.contactHmac, cp.isPrimary, actorUserId],
    );

    // BG-02 / BD-J08: Search full workspace history by protected HMAC (never auto-merge — I-06 / ADR-012)
    const matches = await tx.query<{ customer_id: string }>(
      `SELECT DISTINCT customer_id::text AS customer_id
         FROM crm_contact_point
        WHERE workspace_id = $1
          AND kind = $2
          AND is_active = TRUE
          AND (contact_hmac = $3 OR normalized_value = $4)
          AND customer_id <> $5::uuid
        LIMIT 25`,
      [workspaceId, cp.kind, cp.contactHmac, cp.normalizedValue, customerId],
    );
    for (const m of matches.rows) {
      const [srcId, dstId] = customerId < m.customer_id ? [customerId, m.customer_id] : [m.customer_id, customerId];
      const signal = cp.kind === 'phone' ? 'exact_phone_hmac' : 'exact_email_hmac';
      const ins = await tx.query<{ id: string }>(
        `INSERT INTO crm_identity_candidate (
           workspace_id, source_entity_type, source_entity_id,
           matched_entity_type, matched_entity_id, match_signal,
           evidence_tier, window_days, confidence, rationale, evidence_refs, status
         ) VALUES (
           $1, 'customer', $2, 'customer', $3, $4,
           'known', 0, 0.900,
           $5, $6::jsonb, 'pending_review'
         )
         ON CONFLICT (workspace_id, source_entity_type, source_entity_id, matched_entity_type, matched_entity_id, match_signal)
         WHERE status = 'pending_review' DO NOTHING
         RETURNING id`,
        [
          workspaceId,
          srcId,
          dstId,
          signal,
          `Exact normalized ${cp.kind} match (${cp.maskedValue}) observed across workspace customer profiles; manual review required (I-06, ADR-012).`,
          JSON.stringify([`page:${pageId}`, `${cp.kind}:${cp.maskedValue}`]),
        ],
      );
      if (ins.rows.length > 0) candidatesRecorded += 1;
    }
  }
  return candidatesRecorded;
}

/**
 * W02-02 + Wave A (BG-02) Real PostgreSQL Canonical Customer Projector for Pancake Customer Directory.
 * - Matches existing canonical `crm_customer` ONLY by exact workspace + Page-scoped native identifiers.
 * - Enriches BOTH newly created and existing customers with late-arriving contacts + protected HMAC index.
 * - Emits deduplicated `crm_identity_candidate` rows on cross-profile contact match (zero auto-merge, I-06 / ADR-012).
 * - NEVER fabricates a commercial Lead (I-01).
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
    const pancakeNativeKey = `pancake:${record.identity.pageId}:${nativeIdKind}:${nativeId}`;
    const lockKeys = [
      pancakeNativeKey,
      ...(record.identity.pageCustomerId ? [`pancake:${record.identity.pageId}:page_customer_id:${record.identity.pageCustomerId}`] : []),
      ...(record.identity.psid ? [`pancake:${record.identity.pageId}:psid:${record.identity.psid}`] : []),
    ].sort();

    return db.withTransaction(async (tx) => {
      for (const lk of new Set(lockKeys)) {
        await tx.query('SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))', [actor.workspaceId, lk]);
      }
      const existing = await tx.query<{ readonly id: string; readonly display_name: string }>(
        `SELECT id, display_name FROM crm_customer
          WHERE workspace_id = $1
            AND (
              custom_fields->>'pancakeNativeKey' = $2
              OR ($3::text IS NOT NULL AND custom_fields->>'pancakePageId' = $4 AND custom_fields->>'pancakePsid' = $3)
              OR ($5::text IS NOT NULL AND custom_fields->>'pancakePageId' = $4 AND custom_fields->>'pancakePageCustomerId' = $5)
              OR ($6::text IS NOT NULL AND custom_fields->>'pancakePageId' = $4 AND custom_fields->>'pancakeGlobalCustomerId' = $6)
            )
          ORDER BY created_at ASC
          LIMIT 1`,
        [
          actor.workspaceId,
          pancakeNativeKey,
          record.identity.psid ?? null,
          record.identity.pageId,
          record.identity.pageCustomerId ?? null,
          record.identity.globalCustomerId ?? null,
        ],
      );
      const richFields: Record<string, unknown> = {
        ...(record.identity.pageCustomerId ? { pancakePageCustomerId: record.identity.pageCustomerId } : {}),
        ...(record.identity.psid ? { pancakePsid: record.identity.psid } : {}),
        ...(record.identity.globalCustomerId ? { pancakeGlobalCustomerId: record.identity.globalCustomerId } : {}),
        ...(record.allowUseDataForTrainingAi !== undefined && record.allowUseDataForTrainingAi !== null
          ? { allowUseDataForTrainingAi: record.allowUseDataForTrainingAi } : {}),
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

      const contacts = buildNormalizedContacts(actor.workspaceId, record);

      if (existing.rows[0]) {
        const custId = existing.rows[0].id;
        const incomingName = record.name?.trim() || null;
        const shouldUpgradeName =
          Boolean(incomingName) &&
          (existing.rows[0].display_name.startsWith('Pancake Customer ') || existing.rows[0].display_name === nativeId);
        if (Object.keys(richFields).length > 0 || shouldUpgradeName) {
          await tx.query(
            `UPDATE crm_customer
                SET display_name = COALESCE($4, display_name),
                    custom_fields = COALESCE(custom_fields, '{}'::jsonb) || $3::jsonb,
                    updated_at = now()
              WHERE workspace_id = $1 AND id = $2::uuid`,
            [actor.workspaceId, custId, JSON.stringify(richFields), shouldUpgradeName ? incomingName : null],
          );
        }
        const identityCandidatesRecorded = await upsertContactsAndEmitCandidates(
          tx, actor.workspaceId, actor.userId, custId, contacts, record.identity.pageId,
        );
        return Object.freeze({ customerId: custId, created: false, identityCandidatesRecorded });
      }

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
        contactPoints: [],
      });
      const identityCandidatesRecorded = await upsertContactsAndEmitCandidates(
        tx, actor.workspaceId, actor.userId, created.customer.id, contacts, record.identity.pageId,
      );
      return Object.freeze({ customerId: created.customer.id, created: true, identityCandidatesRecorded });
    });
  };
}
