import type { AuthContext } from '../../ports/auth';
import type { TransactionRunner } from '../postgres/migrator';
import type { SqlExecutor } from '../postgres/postgres.service';
import { createPgPancakeCanonicalCustomerProjector } from './pg-pancake-canonical-customer-projector';

export interface PancakeBackfillCandidateRow {
  readonly page_id: string;
  readonly conversation_id: string;
  readonly display_name: string | null;
  readonly page_customer_id: string | null;
  readonly psid: string | null;
  readonly global_customer_id: string | null;
  readonly avatar_url: string | null;
  readonly tags: readonly string[] | null;
  readonly allow_training_ai: boolean | null;
}

export interface PancakeCustomerBackfillResult {
  readonly scannedConversations: number;
  readonly projectedCreated: number;
  readonly projectedUpdated: number;
  readonly skippedNoVerifiedIdentity: number;
  readonly leadsCreated: 0;
}

/**
 * Local, idempotent DB-to-DB canonical customer projection backfill for retained Pancake
 * conversations whose receipts predated canonical customer projection (e.g. pre-aa01535 initial sync).
 *
 * Strictly enforces:
 * - Tenant isolation (`workspace_id = $1`) and Page-specific identity boundaries (I-01, I-06).
 * - ZERO external network calls, ZERO forced merges, ZERO inferred identifiers, ZERO fabricated Leads.
 * - Conversations without a verified native Pancake identifier (e.g., staff-only threads) are honestly skipped.
 */
export async function backfillUnprojectedPancakeCustomersFromReceipts(
  db: TransactionRunner & SqlExecutor,
  actor: AuthContext,
): Promise<PancakeCustomerBackfillResult> {
  const projector = createPgPancakeCanonicalCustomerProjector(db);
  const candidates = await db.query<PancakeBackfillCandidateRow>(
    `WITH conv_identities AS (
       SELECT c.page_id,
              r.observation->'native'->>'conversationId' AS conversation_id,
              max(NULLIF(trim(r.observation->>'displayName'), '')) AS display_name,
              max(NULLIF(trim(e.raw_payload->'original'->>'pageCustomerId'), '')) AS page_customer_id,
              COALESCE(
                max(NULLIF(trim(e.raw_payload->'original'->>'fromPsid'), '')),
                max(CASE
                  WHEN NULLIF(trim(e.raw_payload->'original'->'protectedEvidencePayload'->'from'->>'id'), '') IS NOT NULL
                   AND trim(e.raw_payload->'original'->'protectedEvidencePayload'->'from'->>'id') <> c.page_id
                  THEN trim(e.raw_payload->'original'->'protectedEvidencePayload'->'from'->>'id')
                  ELSE NULL
                END)
              ) AS psid,
              max(NULLIF(trim(e.raw_payload->'original'->>'globalCustomerId'), '')) AS global_customer_id,
              max(NULLIF(trim(e.raw_payload->'original'->>'customerAvatarUrl'), '')) AS avatar_url,
              bool_and(COALESCE((e.raw_payload->'original'->>'allowUseDataForTrainingAi')::boolean, false))
                FILTER (WHERE e.raw_payload->'original' ? 'allowUseDataForTrainingAi') AS allow_training_ai
         FROM source_receipt r
         JOIN source_connection c ON c.id = r.connection_id AND c.workspace_id = r.workspace_id
         JOIN commercial_envelope e ON e.id = r.envelope_id AND e.workspace_id = r.workspace_id
        WHERE r.workspace_id = $1
          AND c.provider = 'pancake'
          AND c.route = 'pancake-page-api'
          AND r.observation->'native'->>'conversationId' IS NOT NULL
        GROUP BY c.page_id, r.observation->'native'->>'conversationId'
     )
     SELECT d.*, ARRAY[]::text[] AS tags
       FROM conv_identities d
      WHERE NOT EXISTS (
        SELECT 1 FROM crm_customer cc
         WHERE cc.workspace_id = $1
           AND cc.custom_fields->>'pancakePageId' = d.page_id
           AND (
             (d.page_customer_id IS NOT NULL AND cc.custom_fields->>'pancakePageCustomerId' = d.page_customer_id)
             OR (d.psid IS NOT NULL AND cc.custom_fields->>'pancakePsid' = d.psid)
             OR (d.global_customer_id IS NOT NULL AND cc.custom_fields->>'pancakeGlobalCustomerId' = d.global_customer_id)
           )
      )`,
    [actor.workspaceId],
  );

  let projectedCreated = 0;
  let projectedUpdated = 0;
  let skippedNoVerifiedIdentity = 0;

  for (const row of candidates.rows) {
    if (!row.page_customer_id && !row.psid && !row.global_customer_id) {
      skippedNoVerifiedIdentity += 1;
      continue;
    }
    const permanentAvatar = row.psid
      ? `https://pages.fm/api/v1/pages/${encodeURIComponent(row.page_id)}/avatar/${encodeURIComponent(row.psid)}`
      : (row.avatar_url && /^https?:\/\//i.test(row.avatar_url) ? row.avatar_url : null);
    const outcome = await projector(actor, {
      identity: {
        pageId: row.page_id,
        pageCustomerId: row.page_customer_id,
        psid: row.psid,
        globalCustomerId: row.global_customer_id,
        globalCustomerScopeVerification: row.global_customer_id ? 'UNVERIFIED_DOCUMENTED_GLOBAL_ID' : 'NOT_PRESENT',
      },
      name: row.display_name,
      avatarUrl: permanentAvatar,
      phoneNumbers: [],
      emails: [],
      tags: Array.isArray(row.tags) ? row.tags.filter((t): t is string => typeof t === 'string' && t.trim().length > 0) : [],
      allowUseDataForTrainingAi: row.allow_training_ai ?? null,
    });
    if (outcome.created) projectedCreated += 1;
    else projectedUpdated += 1;
  }

  return Object.freeze({
    scannedConversations: candidates.rows.length,
    projectedCreated,
    projectedUpdated,
    skippedNoVerifiedIdentity,
    leadsCreated: 0,
  });
}
