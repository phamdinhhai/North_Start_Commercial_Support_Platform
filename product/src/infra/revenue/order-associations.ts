import type { NativeCrmStore } from '../../ports/native-crm';
import { RevenueContinuityError, type CreateOrderStoreInput } from '../../ports/revenue-continuity';
import { getDealQuery } from '../crm/pg-native-crm-deals';
import { getActiveLinkedCustomerQuery } from '../crm/pg-native-crm-links';
import type { SqlExecutor } from '../postgres/postgres.service';

export type OrderAssociationReader = Pick<NativeCrmStore, 'getDeal' | 'getActiveLinkedCustomerForLead'>;

export async function assertOrderAssociations(
  input: CreateOrderStoreInput,
  crm?: OrderAssociationReader,
): Promise<void> {
  const { workspaceId, leadId, dealId, customerId } = input;
  const deal = dealId ? await crm?.getDeal(workspaceId, dealId) : null;
  const linked = customerId ? await crm?.getActiveLinkedCustomerForLead(workspaceId, leadId) : null;
  if ((dealId && (!deal || deal.leadId !== leadId)) ||
      (customerId && (linked?.customer.id !== customerId || (deal?.customerId && deal.customerId !== customerId)))) {
    throw new RevenueContinuityError('INPUT_INVALID', 400, 'Order associations are inconsistent with the selected lead');
  }
}

export async function assertPgOrderAssociations(tx: SqlExecutor, input: CreateOrderStoreInput): Promise<void> {
  if (!input.dealId && !input.customerId) return;
  if (input.customerId) {
    // Serialize with ADR-012 Customer–Lead link/unlink in this transaction.
    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))', [
      `crm-link:${input.workspaceId}`, input.leadId,
    ]);
  }
  await assertOrderAssociations(input, {
    getDeal: (workspaceId, dealId) => getDealQuery(tx, workspaceId, dealId),
    getActiveLinkedCustomerForLead: (workspaceId, leadId) => getActiveLinkedCustomerQuery(tx, workspaceId, leadId),
  });
}
