import { randomUUID } from 'node:crypto';
import type { CrmCustomer, CrmCustomerLeadLinkRecord } from '../../domain/crm/crm.types';
import {
  NativeCrmError,
  type LinkCustomerLeadStoreInput,
  type UnlinkCustomerLeadStoreInput,
} from '../../ports/native-crm';
import type { TransactionRunner } from '../postgres/migrator';
import type { SqlExecutor } from '../postgres/postgres.service';
import { appendCrmAudit } from './pg-native-crm-customers';
import {
  mapCustomer,
  mapCustomerLeadLink,
  type CrmCustomerLeadLinkRow,
  type CrmCustomerRow,
} from './pg-native-crm.mappers';

// OPEN: ID-1 — see ADR-012 — Append-only manual customer-lead association (I-05, I-06).
export async function linkCustomerLeadTx(
  db: TransactionRunner & SqlExecutor,
  input: LinkCustomerLeadStoreInput,
): Promise<CrmCustomerLeadLinkRecord> {
  return db.withTransaction(async (tx) => {
    const cust = await tx.query<{ id: string }>(
      'SELECT id FROM crm_customer WHERE workspace_id = $1 AND id = $2::uuid FOR SHARE',
      [input.workspaceId, input.customerId],
    );
    if (!cust.rows[0]) throw new NativeCrmError('CUSTOMER_NOT_FOUND', 404, 'Customer not found');

    const lead = await tx.query<{ id: string }>(
      'SELECT id FROM lead WHERE workspace_id = $1 AND id = $2::uuid FOR SHARE',
      [input.workspaceId, input.leadId],
    );
    if (!lead.rows[0]) throw new NativeCrmError('LEAD_NOT_FOUND', 404, 'Lead not found');

    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))', [
      `crm-link:${input.workspaceId}`,
      input.leadId,
    ]);

    const latestRes = await tx.query<CrmCustomerLeadLinkRow>(
      `SELECT * FROM crm_customer_lead_link
        WHERE workspace_id = $1 AND lead_id = $2::uuid
        ORDER BY recorded_at DESC, id DESC
        LIMIT 1`,
      [input.workspaceId, input.leadId],
    );
    const latest = latestRes.rows[0] ?? null;
    if (latest && latest.action === 'link') {
      if (latest.customer_id === input.customerId) {
        throw new NativeCrmError('LINK_CONFLICT', 409, 'Lead is already linked to this customer');
      }
      throw new NativeCrmError(
        'LINK_CONFLICT',
        409,
        'Lead is already linked to another customer; unlink the existing association first',
      );
    }

    const inserted = await tx.query<CrmCustomerLeadLinkRow>(
      `INSERT INTO crm_customer_lead_link (
         id, workspace_id, customer_id, lead_id, action, reason, evidence_ref,
         supersedes_link_id, actor_id
       ) VALUES ($1::uuid, $2, $3::uuid, $4::uuid, 'link', $5, $6, $7::uuid, $8)
       RETURNING *`,
      [
        randomUUID(),
        input.workspaceId,
        input.customerId,
        input.leadId,
        input.reason,
        input.evidenceRef,
        latest?.id ?? null,
        input.actorId,
      ],
    );
    const record = mapCustomerLeadLink(inserted.rows[0]);

    await appendCrmAudit(tx, {
      entityType: 'crm-customer-lead-link',
      entityId: record.id,
      workspaceId: input.workspaceId,
      actorId: input.actorId,
      eventType: 'crm.customer_lead.linked',
      newValue: {
        linkId: record.id,
        customerId: record.customerId,
        leadId: record.leadId,
        action: record.action,
        evidenceRef: record.evidenceRef,
      },
      reason: input.reason,
      supersedesRecordId: latest?.id ?? null,
    });
    return record;
  });
}

// OPEN: ID-1 — see ADR-012 — Append-only reversible unlink (I-05).
export async function unlinkCustomerLeadTx(
  db: TransactionRunner & SqlExecutor,
  input: UnlinkCustomerLeadStoreInput,
): Promise<CrmCustomerLeadLinkRecord> {
  return db.withTransaction(async (tx) => {
    const cust = await tx.query<{ id: string }>(
      'SELECT id FROM crm_customer WHERE workspace_id = $1 AND id = $2::uuid FOR SHARE',
      [input.workspaceId, input.customerId],
    );
    if (!cust.rows[0]) throw new NativeCrmError('CUSTOMER_NOT_FOUND', 404, 'Customer not found');

    const lead = await tx.query<{ id: string }>(
      'SELECT id FROM lead WHERE workspace_id = $1 AND id = $2::uuid FOR SHARE',
      [input.workspaceId, input.leadId],
    );
    if (!lead.rows[0]) throw new NativeCrmError('LEAD_NOT_FOUND', 404, 'Lead not found');

    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))', [
      `crm-link:${input.workspaceId}`,
      input.leadId,
    ]);

    const latestRes = await tx.query<CrmCustomerLeadLinkRow>(
      `SELECT * FROM crm_customer_lead_link
        WHERE workspace_id = $1 AND customer_id = $2::uuid AND lead_id = $3::uuid
        ORDER BY recorded_at DESC, id DESC
        LIMIT 1`,
      [input.workspaceId, input.customerId, input.leadId],
    );
    const latest = latestRes.rows[0] ?? null;
    if (!latest || latest.action !== 'link') {
      throw new NativeCrmError('LINK_NOT_FOUND', 404, 'No active customer-lead link found to unlink');
    }

    const inserted = await tx.query<CrmCustomerLeadLinkRow>(
      `INSERT INTO crm_customer_lead_link (
         id, workspace_id, customer_id, lead_id, action, reason, evidence_ref,
         supersedes_link_id, actor_id
       ) VALUES ($1::uuid, $2, $3::uuid, $4::uuid, 'unlink', $5, NULL, $6::uuid, $7)
       RETURNING *`,
      [randomUUID(), input.workspaceId, input.customerId, input.leadId, input.reason, latest.id, input.actorId],
    );
    const record = mapCustomerLeadLink(inserted.rows[0]);

    await appendCrmAudit(tx, {
      entityType: 'crm-customer-lead-link',
      entityId: record.id,
      workspaceId: input.workspaceId,
      actorId: input.actorId,
      eventType: 'crm.customer_lead.unlinked',
      previousValue: { activeLinkId: latest.id, customerId: latest.customer_id, leadId: latest.lead_id },
      newValue: {
        linkId: record.id,
        customerId: record.customerId,
        leadId: record.leadId,
        action: record.action,
        supersedesLinkId: latest.id,
      },
      reason: input.reason,
      supersedesRecordId: latest.id,
    });
    return record;
  });
}

export async function getActiveLinkedCustomerQuery(
  db: SqlExecutor,
  workspaceId: string,
  leadId: string,
): Promise<{ readonly customer: CrmCustomer; readonly link: CrmCustomerLeadLinkRecord } | null> {
  const latestRes = await db.query<CrmCustomerLeadLinkRow>(
    `SELECT * FROM crm_customer_lead_link
      WHERE workspace_id = $1 AND lead_id = $2::uuid
      ORDER BY recorded_at DESC, id DESC
      LIMIT 1`,
    [workspaceId, leadId],
  );
  const latest = latestRes.rows[0];
  if (!latest || latest.action !== 'link') return null;

  const custRes = await db.query<CrmCustomerRow>(
    'SELECT * FROM crm_customer WHERE workspace_id = $1 AND id = $2::uuid',
    [workspaceId, latest.customer_id],
  );
  if (!custRes.rows[0]) return null;
  return Object.freeze({ customer: mapCustomer(custRes.rows[0]), link: mapCustomerLeadLink(latest) });
}
