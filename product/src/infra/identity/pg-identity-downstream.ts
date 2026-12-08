import type { SqlExecutor } from '../postgres/postgres.service';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/;

export interface ParsedIdentityRefs {
  readonly customerIds: readonly string[];
  readonly leadIds: readonly string[];
  readonly organizationIds: readonly string[];
  readonly contactPointIds: readonly string[];
  readonly dealIds: readonly string[];
  readonly externalIdentityIds: readonly string[];
}

export function extractTypedUuidRefs(refs: readonly string[]): ParsedIdentityRefs {
  const customerIds: string[] = [];
  const leadIds: string[] = [];
  const organizationIds: string[] = [];
  const contactPointIds: string[] = [];
  const dealIds: string[] = [];
  const externalIdentityIds: string[] = [];
  for (const raw of refs) {
    const trimmed = raw.trim();
    const idx = trimmed.indexOf(':');
    if (idx <= 0) continue;
    const prefix = trimmed.slice(0, idx).toLowerCase();
    const id = trimmed.slice(idx + 1).trim();
    if (!id || id.length > 256 || CONTROL_CHAR_RE.test(id)) continue;
    if (prefix === 'external_identity') {
      externalIdentityIds.push(id);
      continue;
    }
    if (!UUID_RE.test(id)) continue;
    if (prefix === 'customer') customerIds.push(id);
    else if (prefix === 'lead') leadIds.push(id);
    else if (prefix === 'organization') organizationIds.push(id);
    else if (prefix === 'contact_point') contactPointIds.push(id);
    else if (prefix === 'deal') dealIds.push(id);
  }
  return {
    customerIds,
    leadIds,
    organizationIds,
    contactPointIds,
    dealIds,
    externalIdentityIds,
  };
}

/**
 * Server-authoritative detection of active downstream commercial references (`GR08-F07`).
 *
 * Covers all six ADR-012 entity primitives (`customer`, `lead`, `organization`, `contact_point`,
 * `deal`, `external_identity`). Append-only association tables (`crm_customer_lead_link`,
 * `crm_customer_organization_link`, `source_episode_link`) are evaluated strictly by their latest
 * `action = 'link'` row and require a linked downstream commercial record (`crm_deal`, `crm_order`,
 * or `handoff`) so historical unlinked rows or bare membership links never produce false positives.
 */
export async function detectDownstreamReferences(
  exec: SqlExecutor,
  workspaceId: string,
  refs: readonly string[],
): Promise<boolean> {
  const {
    customerIds,
    leadIds,
    organizationIds,
    contactPointIds,
    dealIds,
    externalIdentityIds,
  } = extractTypedUuidRefs(refs);
  if (
    customerIds.length === 0 &&
    leadIds.length === 0 &&
    organizationIds.length === 0 &&
    contactPointIds.length === 0 &&
    dealIds.length === 0 &&
    externalIdentityIds.length === 0
  ) {
    return false;
  }
  const res = await exec.query<{ exists_ref: boolean }>(
    `SELECT (
       EXISTS (
         SELECT 1 FROM crm_deal
          WHERE workspace_id = $1
            AND ((cardinality($2::uuid[]) > 0 AND customer_id = ANY($2::uuid[]))
              OR (cardinality($3::uuid[]) > 0 AND lead_id = ANY($3::uuid[]))
              OR (cardinality($6::uuid[]) > 0 AND id = ANY($6::uuid[])))
       )
       OR EXISTS (
         SELECT 1 FROM crm_order
          WHERE workspace_id = $1
            AND ((cardinality($2::uuid[]) > 0 AND customer_id = ANY($2::uuid[]))
              OR (cardinality($3::uuid[]) > 0 AND lead_id = ANY($3::uuid[]))
              OR (cardinality($6::uuid[]) > 0 AND deal_id = ANY($6::uuid[])))
       )
       OR EXISTS (
         SELECT 1 FROM handoff
          WHERE workspace_id = $1
            AND cardinality($3::uuid[]) > 0 AND lead_id = ANY($3::uuid[])
       )
       OR EXISTS (
         SELECT 1 FROM (
           SELECT DISTINCT ON (cll.customer_id, cll.lead_id)
                  cll.customer_id, cll.lead_id, cll.action
             FROM crm_customer_lead_link cll
            WHERE cll.workspace_id = $1
              AND ((cardinality($2::uuid[]) > 0 AND cll.customer_id = ANY($2::uuid[]))
                OR (cardinality($3::uuid[]) > 0 AND cll.lead_id = ANY($3::uuid[])))
            ORDER BY cll.customer_id, cll.lead_id, cll.recorded_at DESC, cll.id DESC
         ) active_cl_link
          WHERE active_cl_link.action = 'link'
            AND (
              EXISTS (
                SELECT 1 FROM crm_deal d
                 WHERE d.workspace_id = $1
                   AND (d.customer_id = active_cl_link.customer_id OR d.lead_id = active_cl_link.lead_id)
              )
              OR EXISTS (
                SELECT 1 FROM crm_order o
                 WHERE o.workspace_id = $1
                   AND (o.customer_id = active_cl_link.customer_id OR o.lead_id = active_cl_link.lead_id)
              )
              OR EXISTS (
                SELECT 1 FROM handoff h
                 WHERE h.workspace_id = $1
                   AND h.lead_id = active_cl_link.lead_id
              )
            )
       )
       OR EXISTS (
         SELECT 1 FROM (
           SELECT DISTINCT ON (col.customer_id, col.organization_id)
                  col.customer_id, col.organization_id, col.action
             FROM crm_customer_organization_link col
            WHERE col.workspace_id = $1
              AND cardinality($4::uuid[]) > 0
              AND col.organization_id = ANY($4::uuid[])
            ORDER BY col.customer_id, col.organization_id, col.recorded_at DESC, col.id DESC
         ) active_org_link
          WHERE active_org_link.action = 'link'
            AND (
              EXISTS (SELECT 1 FROM crm_deal d WHERE d.workspace_id = $1 AND d.customer_id = active_org_link.customer_id)
              OR EXISTS (SELECT 1 FROM crm_order o WHERE o.workspace_id = $1 AND o.customer_id = active_org_link.customer_id)
            )
       )
       OR EXISTS (
         SELECT 1 FROM crm_contact_point cp
          WHERE cp.workspace_id = $1
            AND cardinality($5::uuid[]) > 0 AND cp.id = ANY($5::uuid[])
            AND (
              EXISTS (SELECT 1 FROM crm_deal d WHERE d.workspace_id = $1 AND d.customer_id = cp.customer_id)
              OR EXISTS (SELECT 1 FROM crm_order o WHERE o.workspace_id = $1 AND o.customer_id = cp.customer_id)
            )
       )
       OR EXISTS (
         SELECT 1 FROM (
           SELECT DISTINCT ON (sel.connection_id, sel.receipt_id)
                  sel.effective_lead_id, sel.action
             FROM source_episode_link sel
             JOIN source_receipt sr
               ON sr.workspace_id = sel.workspace_id
              AND sr.connection_id = sel.connection_id
              AND sr.receipt_id = sel.receipt_id
            WHERE sel.workspace_id = $1
              AND cardinality($7::text[]) > 0
              AND (
                sel.receipt_id = ANY($7::text[])
                OR sr.conversation_id = ANY($7::text[])
                OR sr.message_id = ANY($7::text[])
                OR concat_ws(':', sr.native_system, sr.page_id, sr.conversation_id) = ANY($7::text[])
              )
            ORDER BY sel.connection_id, sel.receipt_id, sel.version DESC, sel.recorded_at DESC, sel.id DESC
         ) active_ep
          WHERE active_ep.action = 'link'
            AND active_ep.effective_lead_id IS NOT NULL
            AND (
              EXISTS (SELECT 1 FROM crm_deal d WHERE d.workspace_id = $1 AND d.lead_id = active_ep.effective_lead_id)
              OR EXISTS (SELECT 1 FROM crm_order o WHERE o.workspace_id = $1 AND o.lead_id = active_ep.effective_lead_id)
              OR EXISTS (SELECT 1 FROM handoff h WHERE h.workspace_id = $1 AND h.lead_id = active_ep.effective_lead_id)
            )
       )
       OR EXISTS (
         SELECT 1 FROM crm_lead_extension ext
          WHERE ext.workspace_id = $1
            AND cardinality($7::text[]) > 0
            AND ext.conversation_id = ANY($7::text[])
            AND (
              EXISTS (SELECT 1 FROM crm_deal d WHERE d.workspace_id = $1 AND d.lead_id = ext.lead_id)
              OR EXISTS (SELECT 1 FROM crm_order o WHERE o.workspace_id = $1 AND o.lead_id = ext.lead_id)
              OR EXISTS (SELECT 1 FROM handoff h WHERE h.workspace_id = $1 AND h.lead_id = ext.lead_id)
            )
       )
     ) AS exists_ref`,
    [
      workspaceId,
      customerIds,
      leadIds,
      organizationIds,
      contactPointIds,
      dealIds,
      externalIdentityIds,
    ],
  );
  return Boolean(res.rows[0]?.exists_ref);
}
