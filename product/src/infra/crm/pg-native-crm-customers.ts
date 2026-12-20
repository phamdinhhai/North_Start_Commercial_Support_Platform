import { randomUUID } from 'node:crypto';
import {
  normalizeVietnameseSearchText,
  phoneDigitVariants,
} from '../../domain/crm/search-normalization';
import type {
  CrmCustomer,
  CrmCustomerDetail,
  CrmCustomerLeadLinkRecord,
  CrmDuplicateCandidate,
} from '../../domain/crm/crm.types';
import type { CreateCustomerStoreInput, DuplicateCandidateQuery } from '../../ports/native-crm';
import type { TransactionRunner } from '../postgres/migrator';
import type { SqlExecutor } from '../postgres/postgres.service';
import { fetchCustomerHeadEnrichments } from './pg-native-crm-customer-enrichment';
import { effectiveLeadNotSupersededSql } from '../source-continuity/effective-lead-projection';
import {
  mapContactPoint,
  mapCustomer,
  mapCustomerLeadLink,
  mapDeal,
  type CrmContactPointRow,
  type CrmCustomerLeadLinkRow,
  type CrmCustomerRow,
  type CrmDealRow,
} from './pg-native-crm.mappers';

export async function appendCrmAudit(
  tx: SqlExecutor,
  params: {
    readonly entityType: string;
    readonly entityId: string;
    readonly workspaceId: string;
    readonly actorId: string;
    readonly eventType: string;
    readonly previousValue?: unknown;
    readonly newValue: unknown;
    readonly reason?: string | null;
    readonly supersedesRecordId?: string | null;
  },
): Promise<void> {
  await tx.query(
    `INSERT INTO audit_record (
       entity_type, entity_id, workspace_id, actor, previous_value, new_value,
       event_type, reason, supersedes_record_id
     ) VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7, $8, $9)`,
    [
      params.entityType,
      params.entityId,
      params.workspaceId,
      params.actorId,
      params.previousValue === undefined ? null : JSON.stringify(params.previousValue),
      JSON.stringify(params.newValue),
      params.eventType,
      params.reason ?? null,
      params.supersedesRecordId ?? null,
    ],
  );
}

/** NCB-SASHI-02: workspace-scoped duplicate phone/email candidate observation (NEVER auto-merge). */
export async function queryDuplicateCandidates(
  db: SqlExecutor,
  workspaceId: string,
  query: DuplicateCandidateQuery,
): Promise<readonly CrmDuplicateCandidate[]> {
  const phone = query.phoneNormalized ?? null;
  const email = query.emailNormalized ?? null;
  if (!phone && !email) return [];

  const candidates: CrmDuplicateCandidate[] = [];
  const seen = new Set<string>();
  const push = (c: CrmDuplicateCandidate) => {
    const key = `${c.entityType}:${c.entityId}:${c.matchKind}`;
    if (!seen.has(key)) {
      seen.add(key);
      candidates.push(Object.freeze(c));
    }
  };

  const contactRes = await db.query<{
    customer_id: string;
    display_name: string;
    kind: 'phone' | 'email';
    masked_value: string;
  }>(
    `SELECT cp.customer_id, c.display_name, cp.kind, cp.masked_value
       FROM crm_contact_point cp
       JOIN crm_customer c
         ON c.workspace_id = cp.workspace_id AND c.id = cp.customer_id
      WHERE cp.workspace_id = $1
        AND (
          ($2::text IS NOT NULL AND cp.kind = 'phone' AND cp.normalized_value = $2)
          OR ($3::text IS NOT NULL AND cp.kind = 'email' AND cp.normalized_value = $3)
        )
      ORDER BY cp.created_at ASC, cp.id ASC
      LIMIT 25`,
    [workspaceId, phone, email],
  );

  for (const row of contactRes.rows) {
    push({
      entityType: 'customer',
      entityId: row.customer_id,
      displayName: row.display_name,
      matchKind: row.kind,
      maskedValue: row.masked_value,
      autoMerged: false,
    });
  }

  const leadRes = await db.query<{
    lead_id: string;
    display_name: string;
    phone_normalized: string | null;
    phone_masked: string | null;
    email_normalized: string | null;
    email_masked: string | null;
  }>(
    `SELECT ext.lead_id, l.display_name,
            ext.phone_normalized, ext.phone_masked,
            ext.email_normalized, ext.email_masked
       FROM crm_lead_extension ext
       JOIN lead l
         ON l.id = ext.lead_id AND l.workspace_id = ext.workspace_id
      WHERE ext.workspace_id = $1
        AND ($4::uuid IS NULL OR ext.lead_id <> $4::uuid)
        AND (
          ($2::text IS NOT NULL AND ext.phone_normalized = $2)
          OR ($3::text IS NOT NULL AND ext.email_normalized = $3)
        )
      ORDER BY ext.created_at ASC, ext.lead_id ASC
      LIMIT 25`,
    [workspaceId, phone, email, query.excludeLeadId ?? null],
  );

  for (const row of leadRes.rows) {
    if (phone && row.phone_normalized === phone) {
      push({
        entityType: 'lead',
        entityId: row.lead_id,
        displayName: row.display_name,
        matchKind: 'phone',
        maskedValue: row.phone_masked ?? '***',
        autoMerged: false,
      });
    }
    if (email && row.email_normalized === email) {
      push({
        entityType: 'lead',
        entityId: row.lead_id,
        displayName: row.display_name,
        matchKind: 'email',
        maskedValue: row.email_masked ?? '***',
        autoMerged: false,
      });
    }
  }

  return candidates;
}

export const SALES_LEAD_ACCESS_EXISTS = (leadAlias: string, workspaceExpr: string, actorParam: string) => `(
  ${leadAlias}.owner_user_id = ${actorParam}
  OR EXISTS (
    SELECT 1 FROM pilot_work_item wi
     WHERE wi.workspace_id = ${workspaceExpr}
       AND wi.lead_id = ${leadAlias}.id
       AND wi.actor = ${actorParam}
       AND wi.status IN ('proposed', 'accepted', 'open', 'awaiting-external')
  )
)`;

export async function listCustomersQuery(
  db: SqlExecutor,
  workspaceId: string,
  options?: { readonly search?: string; readonly limit?: number; readonly authorizedSalesUserId?: string },
): Promise<readonly CrmCustomer[]> {
  const limit = Math.max(1, Math.min(200, options?.limit ?? 50));
  const rawSearch = options?.search?.trim() ?? '';
  const salesUser = options?.authorizedSalesUserId?.trim() || null;

  const where: string[] = ['c.workspace_id = $1'];
  const params: unknown[] = [workspaceId];

  if (salesUser) {
    params.push(salesUser);
    const actorRef = `$${params.length}`;
    where.push(`(
      c.created_by = ${actorRef}
      OR EXISTS (
        SELECT 1
          FROM (
            SELECT DISTINCT ON (l2.lead_id) l2.lead_id, l2.action
              FROM crm_customer_lead_link l2
             WHERE l2.workspace_id = c.workspace_id AND l2.customer_id = c.id
             ORDER BY l2.lead_id, l2.recorded_at DESC, l2.id DESC
          ) active_link
          JOIN lead ld ON ld.workspace_id = c.workspace_id AND ld.id = active_link.lead_id
         WHERE active_link.action = 'link' AND ${SALES_LEAD_ACCESS_EXISTS('ld', 'c.workspace_id', actorRef)}
      )
      OR EXISTS (
        SELECT 1 FROM crm_deal d
          JOIN lead ld ON ld.workspace_id = d.workspace_id AND ld.id = d.lead_id
         WHERE d.workspace_id = c.workspace_id AND d.customer_id = c.id
           AND ${SALES_LEAD_ACCESS_EXISTS('ld', 'd.workspace_id', actorRef)}
      )
    )`);
  }

  if (rawSearch) {
    const normText = normalizeVietnameseSearchText(rawSearch);
    const lowerRaw = rawSearch.toLowerCase();
    const digits = phoneDigitVariants(rawSearch);
    params.push(normText, lowerRaw);
    const normRef = `$${params.length - 1}`;
    const rawRef = `$${params.length}`;
    let phoneClause = '';
    if (digits.length > 0) {
      params.push(digits.map((d) => `%${d}%`));
      phoneClause = ` OR regexp_replace(cp.normalized_value, '[^0-9]', '', 'g') LIKE ANY($${params.length}::text[])`;
    }
    where.push(`(
      COALESCE(c.display_name_search, lower(c.display_name)) LIKE '%' || ${normRef} || '%'
      OR lower(c.display_name) LIKE '%' || ${rawRef} || '%'
      OR EXISTS (
        SELECT 1 FROM crm_contact_point cp
         WHERE cp.workspace_id = c.workspace_id AND cp.customer_id = c.id
           AND (lower(cp.normalized_value) LIKE '%' || ${rawRef} || '%'${phoneClause})
      )
    )`);
  }

  params.push(limit);
  const res = await db.query<CrmCustomerRow>(
    `SELECT c.* FROM crm_customer c
      WHERE ${where.join(' AND ')}
      ORDER BY c.created_at DESC, c.id ASC
      LIMIT $${params.length}`,
    params,
  );
  const customers = res.rows.map(mapCustomer);
  if (customers.length === 0) return customers;

  const customerIds = customers.map((c) => c.id);
  const linkSql = salesUser
    ? `SELECT active_link.customer_id, active_link.lead_id, active_link.action
         FROM (
           SELECT DISTINCT ON (customer_id, lead_id) customer_id, lead_id, action
             FROM crm_customer_lead_link
            WHERE workspace_id = $1 AND customer_id = ANY($2::uuid[])
            ORDER BY customer_id, lead_id, recorded_at DESC, id DESC
         ) active_link
         JOIN lead ld ON ld.workspace_id = $1 AND ld.id = active_link.lead_id
        WHERE active_link.action = 'link' AND ${effectiveLeadNotSupersededSql('ld')} AND ${SALES_LEAD_ACCESS_EXISTS('ld', '$1', '$3')}`
    : `SELECT active_link.customer_id, active_link.lead_id, active_link.action
         FROM (
           SELECT DISTINCT ON (customer_id, lead_id) customer_id, lead_id, action
             FROM crm_customer_lead_link
            WHERE workspace_id = $1 AND customer_id = ANY($2::uuid[])
            ORDER BY customer_id, lead_id, recorded_at DESC, id DESC
         ) active_link
         JOIN lead ld ON ld.workspace_id = $1 AND ld.id = active_link.lead_id
        WHERE active_link.action = 'link' AND ${effectiveLeadNotSupersededSql('ld')}`;
  const [cpRes, linkRes, tagRes] = await Promise.all([
    db.query<CrmContactPointRow>(
      `SELECT * FROM crm_contact_point
        WHERE workspace_id = $1 AND customer_id = ANY($2::uuid[])
        ORDER BY is_primary DESC, created_at ASC, id ASC`,
      [workspaceId, customerIds],
    ),
    db.query<{ customer_id: string; lead_id: string; action: 'link' | 'unlink' }>(
      linkSql,
      salesUser ? [workspaceId, customerIds, salesUser] : [workspaceId, customerIds],
    ),
    db.query<{ customer_id: string; tag_label: string }>(
      `SELECT customer_id, tag_label FROM crm_customer_tag
        WHERE workspace_id = $1 AND customer_id = ANY($2::uuid[])
        ORDER BY created_at ASC`,
      [workspaceId, customerIds],
    ),
  ]);

  const cpByCustomer = new Map<string, ReturnType<typeof mapContactPoint>[]>();
  for (const row of cpRes.rows) {
    const list = cpByCustomer.get(row.customer_id) ?? [];
    list.push(mapContactPoint(row));
    cpByCustomer.set(row.customer_id, list);
  }
  const leadsByCustomer = new Map<string, string[]>();
  const leadPairCustomerIds: string[] = [];
  const leadPairLeadIds: string[] = [];
  for (const row of linkRes.rows) {
    if (row.action !== 'link') continue;
    const list = leadsByCustomer.get(row.customer_id) ?? [];
    list.push(row.lead_id);
    leadsByCustomer.set(row.customer_id, list);
    leadPairCustomerIds.push(row.customer_id);
    leadPairLeadIds.push(row.lead_id);
  }
  const tagsByCustomer = new Map<string, string[]>();
  for (const row of tagRes.rows) {
    const list = tagsByCustomer.get(row.customer_id) ?? [];
    if (row.tag_label && !list.includes(row.tag_label)) list.push(row.tag_label);
    tagsByCustomer.set(row.customer_id, list);
  }

  const enrichByCustomer = await fetchCustomerHeadEnrichments(
    db,
    workspaceId,
    customers,
    customerIds,
    leadPairCustomerIds,
    leadPairLeadIds,
    salesUser,
  );

  const enriched = customers.map((customer) => {
    const en = enrichByCustomer.get(customer.id);
    const cfTags = Array.isArray(customer.customFields?.tags)
      ? (customer.customFields.tags as unknown[]).filter((t): t is string => typeof t === 'string' && t.trim().length > 0).map((t) => t.trim())
      : [];
    const mergedTags = Array.from(new Set([...(tagsByCustomer.get(customer.id) ?? []), ...(en?.head_tags ?? []), ...cfTags]));
    return Object.freeze({
      ...customer,
      contactPoints: Object.freeze(cpByCustomer.get(customer.id) ?? []),
      linkedLeadIds: Object.freeze(leadsByCustomer.get(customer.id) ?? []),
      pageName: en?.page_name ?? null,
      pagePlatform: en?.page_platform ?? null,
      conversationCount: en?.conversation_count ?? 0,
      lastInteractionAt: en?.last_interaction_at ? new Date(en.last_interaction_at).toISOString() : null,
      tags: Object.freeze(mergedTags),
      assigneeName: en?.assignee_name ?? null,
    });
  });
  return enriched.sort((a, b) => {
    const aActive = (a.conversationCount ?? 0) > 0 ? 1 : 0;
    const bActive = (b.conversationCount ?? 0) > 0 ? 1 : 0;
    if (bActive !== aActive) return bActive - aActive;
    if (a.lastInteractionAt && b.lastInteractionAt && a.lastInteractionAt !== b.lastInteractionAt) {
      return b.lastInteractionAt.localeCompare(a.lastInteractionAt);
    }
    return 0;
  });
}

export async function createCustomerTx(
  db: TransactionRunner & SqlExecutor,
  input: CreateCustomerStoreInput,
): Promise<CrmCustomerDetail> {
  return db.withTransaction(async (tx) => {
    const customerId = randomUUID();
    const customerRes = await tx.query<CrmCustomerRow>(
      `INSERT INTO crm_customer (id, workspace_id, display_name, display_name_search, notes, custom_fields, created_by)
       VALUES ($1::uuid, $2, $3, $4, $5, $6::jsonb, $7)
       RETURNING *`,
      [
        customerId,
        input.workspaceId,
        input.displayName,
        normalizeVietnameseSearchText(input.displayName),
        input.notes,
        JSON.stringify(input.customFields),
        input.actorId,
      ],
    );
    const customer = mapCustomer(customerRes.rows[0]);

    const contactPoints = [];
    for (const cp of input.contactPoints) {
      const cpRes = await tx.query<CrmContactPointRow>(
        `INSERT INTO crm_contact_point (
           id, workspace_id, customer_id, kind, normalized_value, masked_value, is_primary, created_by
         ) VALUES ($1::uuid, $2, $3::uuid, $4, $5, $6, $7, $8)
         ON CONFLICT (workspace_id, customer_id, kind, normalized_value) DO UPDATE
           SET is_primary = crm_contact_point.is_primary OR EXCLUDED.is_primary
         RETURNING *`,
        [
          randomUUID(),
          input.workspaceId,
          customerId,
          cp.kind,
          cp.normalizedValue,
          cp.maskedValue,
          cp.isPrimary,
          input.actorId,
        ],
      );
      contactPoints.push(mapContactPoint(cpRes.rows[0]));
    }

    await appendCrmAudit(tx, {
      entityType: 'crm-customer',
      entityId: customer.id,
      workspaceId: input.workspaceId,
      actorId: input.actorId,
      eventType: 'crm.customer.created',
      newValue: {
        customerId: customer.id,
        displayName: customer.displayName,
        contactPointCount: contactPoints.length,
        contactPointKinds: contactPoints.map((c) => c.kind),
      },
    });

    return Object.freeze({ customer, contactPoints, linkedLeadIds: [], linkHistory: [], deals: [] });
  });
}

export async function getCustomerDetailQuery(
  db: SqlExecutor,
  workspaceId: string,
  customerId: string,
): Promise<CrmCustomerDetail | null> {
  const custRes = await db.query<CrmCustomerRow>(
    'SELECT * FROM crm_customer WHERE workspace_id = $1 AND id = $2::uuid',
    [workspaceId, customerId],
  );
  if (!custRes.rows[0]) return null;
  const customer = mapCustomer(custRes.rows[0]);

  const [cpRes, linkRes] = await Promise.all([
    db.query<CrmContactPointRow>(
      `SELECT * FROM crm_contact_point
        WHERE workspace_id = $1 AND customer_id = $2::uuid
        ORDER BY is_primary DESC, created_at ASC, id ASC`,
      [workspaceId, customerId],
    ),
    db.query<CrmCustomerLeadLinkRow>(
      `SELECT * FROM crm_customer_lead_link
        WHERE workspace_id = $1 AND customer_id = $2::uuid
        ORDER BY recorded_at DESC, id DESC`,
      [workspaceId, customerId],
    ),
  ]);

  const linkHistory = linkRes.rows.map(mapCustomerLeadLink);
  const latestActionByLead = new Map<string, CrmCustomerLeadLinkRecord>();
  for (const row of linkHistory) {
    if (!latestActionByLead.has(row.leadId)) latestActionByLead.set(row.leadId, row);
  }
  const linkedLeadIds = [...latestActionByLead.entries()]
    .filter(([, rec]) => rec.action === 'link')
    .map(([leadId]) => leadId);

  const dealsRes = await db.query<CrmDealRow>(
    `SELECT * FROM crm_deal
      WHERE workspace_id = $1 AND (customer_id = $2::uuid OR lead_id = ANY($3::uuid[]))
      ORDER BY created_at DESC, id ASC`,
    [workspaceId, customerId, linkedLeadIds],
  );

  return Object.freeze({
    customer,
    contactPoints: cpRes.rows.map(mapContactPoint),
    linkedLeadIds,
    linkHistory,
    deals: dealsRes.rows.map(mapDeal),
  });
}
