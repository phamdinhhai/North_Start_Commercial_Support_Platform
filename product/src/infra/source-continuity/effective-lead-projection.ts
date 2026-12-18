import type { SqlExecutor } from '../postgres/postgres.service';

const SAFE_ALIAS_RE = /^[a-z_][a-z0-9_]*$/i;

function assertSafeAlias(alias: string): string {
  if (!SAFE_ALIAS_RE.test(alias)) {
    throw new Error(`Invalid SQL alias: ${alias}`);
  }
  return alias;
}

/**
 * §7 / B.8 Canonical OD-03 Effective Lead Read-Model Predicate.
 *
 * Excludes ONLY Leads whose underlying `source_receipt` has been superseded by a
 * newer append-only `source_episode_link` (`action = 'link'`, `effective_lead_id <> lead.id`).
 *
 * Preserves:
 * - ALL raw immutable `lead` rows in PostgreSQL (zero DELETE — I-05 / I-07).
 * - ALL genuine single-Lead receipts, Native CRM Leads, and unlinked/manual Leads.
 * - ALL WorkItem-dependent or uncertain multi-Lead candidates (never touched by OD-03-SAFE-21).
 * - Instant, 100% deterministic rollback when a newer `source_episode_link` version restores `origin_lead_id`.
 */
export function effectiveLeadNotSupersededSql(leadAlias = 'l'): string {
  const a = assertSafeAlias(leadAlias);
  return `NOT (
    EXISTS (
      SELECT 1
        FROM source_receipt _od03_r
        JOIN LATERAL (
          SELECT _od03_sl.effective_lead_id, _od03_sl.action
            FROM source_episode_link _od03_sl
           WHERE _od03_sl.workspace_id = _od03_r.workspace_id
             AND _od03_sl.connection_id = _od03_r.connection_id
             AND _od03_sl.receipt_id = _od03_r.receipt_id
           ORDER BY _od03_sl.version DESC
           LIMIT 1
        ) _od03_eff ON TRUE
       WHERE _od03_r.workspace_id = ${a}.workspace_id
         AND _od03_r.lead_id = ${a}.id
         AND _od03_eff.action = 'link'
         AND _od03_eff.effective_lead_id <> ${a}.id
    )
    AND NOT EXISTS (
      SELECT 1
        FROM source_receipt _od03_own
        LEFT JOIN LATERAL (
          SELECT _od03_sl2.effective_lead_id, _od03_sl2.action
            FROM source_episode_link _od03_sl2
           WHERE _od03_sl2.workspace_id = _od03_own.workspace_id
             AND _od03_sl2.connection_id = _od03_own.connection_id
             AND _od03_sl2.receipt_id = _od03_own.receipt_id
           ORDER BY _od03_sl2.version DESC
           LIMIT 1
        ) _od03_eff2 ON TRUE
       WHERE _od03_own.workspace_id = ${a}.workspace_id
         AND _od03_own.lead_id = ${a}.id
         AND NOT (_od03_eff2.action = 'link' AND _od03_eff2.effective_lead_id IS NOT NULL AND _od03_eff2.effective_lead_id <> ${a}.id)
    )
  )`;
}

/**
 * Resolves the effective Lead ID for a `source_receipt` alias using the latest
 * append-only `source_episode_link` version, falling back to `receipt.lead_id`.
 */
export function effectiveReceiptLeadSql(receiptAlias = 'r'): string {
  const r = assertSafeAlias(receiptAlias);
  return `COALESCE(
    (SELECT _od03_sl.effective_lead_id
       FROM source_episode_link _od03_sl
      WHERE _od03_sl.workspace_id = ${r}.workspace_id
        AND _od03_sl.connection_id = ${r}.connection_id
        AND _od03_sl.receipt_id = ${r}.receipt_id
      ORDER BY _od03_sl.version DESC
      LIMIT 1),
    ${r}.lead_id
  )`;
}

/** Counts effective (non-superseded) active Leads in a workspace without mutating raw `lead` rows. */
export async function countEffectiveWorkspaceLeads(
  db: SqlExecutor,
  workspaceId: string,
): Promise<{ readonly rawTotal: number; readonly effectiveTotal: number; readonly supersededCount: number }> {
  const res = await db.query<{ raw_total: string; effective_total: string }>(
    `SELECT COUNT(*)::text AS raw_total,
            COUNT(*) FILTER (WHERE ${effectiveLeadNotSupersededSql('l')})::text AS effective_total
       FROM lead l
      WHERE l.workspace_id = $1`,
    [workspaceId],
  );
  const rawTotal = Number(res.rows[0]?.raw_total ?? 0);
  const effectiveTotal = Number(res.rows[0]?.effective_total ?? 0);
  return { rawTotal, effectiveTotal, supersededCount: Math.max(0, rawTotal - effectiveTotal) };
}
