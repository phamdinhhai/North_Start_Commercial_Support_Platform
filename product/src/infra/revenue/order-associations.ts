import type { NativeCrmStore } from '../../ports/native-crm';
import { RevenueContinuityError, type CreateOrderStoreInput } from '../../ports/revenue-continuity';
import { getDealQuery } from '../crm/pg-native-crm-deals';
import { getActiveLinkedCustomerQuery } from '../crm/pg-native-crm-links';
import type { SqlExecutor } from '../postgres/postgres.service';

export type OrderAssociationReader = Pick<NativeCrmStore, 'getDeal' | 'getActiveLinkedCustomerForLead'> &
  Partial<Pick<NativeCrmStore, 'getCustomerDetail' | 'getCatalogItem' | 'listCatalogPriceHistory'>>;

export async function assertOrderAssociations(
  input: Pick<CreateOrderStoreInput, 'workspaceId' | 'leadId' | 'dealId' | 'customerId'>,
  crm?: OrderAssociationReader,
): Promise<void> {
  const { workspaceId, leadId, dealId, customerId } = input;
  if (!leadId && !customerId) {
    throw new RevenueContinuityError('INPUT_INVALID', 400, 'Either leadId or customerId is required');
  }
  const deal = dealId ? await crm?.getDeal(workspaceId, dealId) : null;
  if (!leadId) {
    if (customerId && crm?.getCustomerDetail) {
      const cust = await crm.getCustomerDetail(workspaceId, customerId);
      if (!cust) {
        throw new RevenueContinuityError('CUSTOMER_NOT_FOUND', 404, 'Customer not found');
      }
    }
    if (dealId && (!deal || (deal.customerId && deal.customerId !== customerId))) {
      throw new RevenueContinuityError('INPUT_INVALID', 400, 'Deal is inconsistent with the selected customer');
    }
    return;
  }
  const linked = customerId ? await crm?.getActiveLinkedCustomerForLead(workspaceId, leadId) : null;
  if (
    (dealId && (!deal || deal.leadId !== leadId)) ||
    (customerId && (linked?.customer.id !== customerId || (deal?.customerId && deal.customerId !== customerId)))
  ) {
    throw new RevenueContinuityError('INPUT_INVALID', 400, 'Order associations are inconsistent with the selected lead');
  }
}

export async function assertPgOrderAssociations(
  tx: SqlExecutor,
  input: Pick<CreateOrderStoreInput, 'workspaceId' | 'leadId' | 'dealId' | 'customerId'>,
): Promise<void> {
  if (!input.leadId && !input.customerId) {
    throw new RevenueContinuityError('INPUT_INVALID', 400, 'Either leadId or customerId is required');
  }
  if (!input.leadId) {
    if (input.customerId) {
      const custRes = await tx.query<{ id: string }>(
        'SELECT id FROM crm_customer WHERE workspace_id = $1 AND id = $2::uuid',
        [input.workspaceId, input.customerId],
      );
      if (!custRes.rows[0]) {
        throw new RevenueContinuityError('CUSTOMER_NOT_FOUND', 404, 'Customer not found');
      }
    }
    if (input.dealId) {
      const deal = await getDealQuery(tx, input.workspaceId, input.dealId);
      if (!deal || (deal.customerId && deal.customerId !== input.customerId)) {
        throw new RevenueContinuityError('INPUT_INVALID', 400, 'Deal is inconsistent with the selected customer');
      }
    }
    return;
  }
  if (!input.dealId && !input.customerId) return;
  if (input.customerId) {
    // Serialize with ADR-012 Customer–Lead link/unlink in this transaction.
    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))', [
      `crm-link:${input.workspaceId}`,
      input.leadId,
    ]);
  }
  await assertOrderAssociations(input, {
    getDeal: (workspaceId, dealId) => getDealQuery(tx, workspaceId, dealId),
    getActiveLinkedCustomerForLead: (workspaceId, leadId) => getActiveLinkedCustomerQuery(tx, workspaceId, leadId),
  });
}
