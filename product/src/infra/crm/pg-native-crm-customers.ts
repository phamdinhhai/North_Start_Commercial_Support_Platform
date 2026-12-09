import { randomUUID } from 'node:crypto';
import type {
  CrmCustomer,
  CrmCustomerDetail,
  CrmCustomerLeadLinkRecord,
  CrmDuplicateCandidate,
} from '../../domain/crm/crm.types';
import type { CreateCustomerStoreInput, DuplicateCandidateQuery } from '../../ports/native-crm';
import type { TransactionRunner } from '../postgres/migrator';
import type { SqlExecutor } from '../postgres/postgres.service';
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

export async function listCustomersQuery(
  db: SqlExecutor,
  workspaceId: string,
  options?: { readonly search?: string; readonly limit?: number },
): Promise<readonly CrmCustomer[]> {
  const limit = Math.max(1, Math.min(200, options?.limit ?? 50));
  const search = options?.search?.trim();
  const res = search
    ? await db.query<CrmCustomerRow>(
        `SELECT * FROM crm_customer
          WHERE workspace_id = $1 AND lower(display_name) LIKE '%' || $2 || '%'
          ORDER BY created_at DESC, id ASC
          LIMIT $3`,
        [workspaceId, search.toLowerCase(), limit],
      )
    : await db.query<CrmCustomerRow>(
        `SELECT * FROM crm_customer
          WHERE workspace_id = $1
          ORDER BY created_at DESC, id ASC
          LIMIT $2`,
        [workspaceId, limit],
      );
  const customers = res.rows.map(mapCustomer);
  if (customers.length === 0) return customers;

  const customerIds = customers.map((c) => c.id);
  const [cpRes, linkRes] = await Promise.all([
    db.query<CrmContactPointRow>(
      `SELECT * FROM crm_contact_point
        WHERE workspace_id = $1 AND customer_id = ANY($2::uuid[])
        ORDER BY is_primary DESC, created_at ASC, id ASC`,
      [workspaceId, customerIds],
    ),
    db.query<{ customer_id: string; lead_id: string; action: 'link' | 'unlink' }>(
      `SELECT DISTINCT ON (customer_id, lead_id) customer_id, lead_id, action
         FROM crm_customer_lead_link
        WHERE workspace_id = $1 AND customer_id = ANY($2::uuid[])
        ORDER BY customer_id, lead_id, recorded_at DESC, id DESC`,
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
  for (const row of linkRes.rows) {
    if (row.action !== 'link') continue;
    const list = leadsByCustomer.get(row.customer_id) ?? [];
    list.push(row.lead_id);
    leadsByCustomer.set(row.customer_id, list);
  }

  return customers.map((customer) =>
    Object.freeze({
      ...customer,
      contactPoints: Object.freeze(cpByCustomer.get(customer.id) ?? []),
      linkedLeadIds: Object.freeze(leadsByCustomer.get(customer.id) ?? []),
    }),
  );
}

export async function createCustomerTx(
  db: TransactionRunner & SqlExecutor,
  input: CreateCustomerStoreInput,
): Promise<CrmCustomerDetail> {
  return db.withTransaction(async (tx) => {
    const customerId = randomUUID();
    const customerRes = await tx.query<CrmCustomerRow>(
      `INSERT INTO crm_customer (id, workspace_id, display_name, notes, custom_fields, created_by)
       VALUES ($1::uuid, $2, $3, $4, $5::jsonb, $6)
       RETURNING *`,
      [
        customerId,
        input.workspaceId,
        input.displayName,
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
