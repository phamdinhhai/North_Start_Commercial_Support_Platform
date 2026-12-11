import { describe, expect, it } from 'vitest';
import type { AuthContext, AuthContextResolver } from '../ports/auth';
import {
  InMemoryPosOrderObservationStore,
  POS_ORDER_REVENUE_TRUTH_NOTICE,
} from '../ports/pos-order-observation';
import { PosOrderContextController } from './pos-order-context.controller';

function makeAuth(ctx: AuthContext | null): AuthContextResolver {
  return { resolve: () => ctx };
}

describe('PosOrderContextController (§7 / ADR-008 / I-09)', () => {
  it('lists workspace-scoped POS orders for admin/manager with ADR-008 revenueTruthNotice and rejects sales/viewer/demo/unauthenticated', async () => {
    const store = new InMemoryPosOrderObservationStore(() => new Date('2026-12-08T02:00:00.000Z'));
    await store.upsertOrder({
      workspaceId: 'ws-a',
      connectionId: 'conn-1',
      shopId: 'shop-1',
      externalOrderId: 'ord-1',
      orderStatus: 'paid',
      totalAmountMinor: 990000,
      currency: 'VND',
      paymentStatus: 'UNVERIFIED_PAYMENT_OBSERVATION',
      refundAmountMinor: null,
      customerName: 'Nguyen A',
      externalCustomerId: 'ext-1',
      lineItems: [{ sku: 'S1', productName: 'Item A', quantity: 1, unitPriceMinor: 990000 }],
      rawMetadata: { connectorId: 'pancake-pos-api' },
      providerUpdatedAt: '2026-12-08T01:00:00.000Z',
    });
    await store.upsertOrder({
      workspaceId: 'ws-b',
      connectionId: 'conn-2',
      shopId: 'shop-2',
      externalOrderId: 'ord-foreign',
      orderStatus: 'new',
      totalAmountMinor: 100000,
      currency: 'VND',
      paymentStatus: 'UNVERIFIED_ORDER_OBSERVATION',
      refundAmountMinor: null,
      customerName: 'Foreign',
      externalCustomerId: 'ext-2',
      lineItems: [],
      rawMetadata: {},
      providerUpdatedAt: '2026-12-08T01:05:00.000Z',
    });

    for (const role of ['admin', 'manager'] as const) {
      const ctrl = new PosOrderContextController(
        makeAuth({ workspaceId: 'ws-a', userId: `u-${role}`, role, isDemo: false }),
        store,
      );
      const res = await ctrl.listOrders({}, { shopId: 'shop-1', limit: '10' });
      expect(res.workspaceId).toBe('ws-a');
      expect(res.items).toHaveLength(1);
      expect(res.items[0]!.externalOrderId).toBe('ord-1');
      expect(res.revenueTruthNotice).toBe(POS_ORDER_REVENUE_TRUTH_NOTICE);
      expect(res.verifiedRevenueMutated).toBe(false);
    }

    // I-09: sales must NOT query unfiltered workspace-wide POS orders.
    const salesCtrl = new PosOrderContextController(
      makeAuth({ workspaceId: 'ws-a', userId: 'u-sales', role: 'sales', isDemo: false }),
      store,
    );
    await expect(salesCtrl.listOrders({}, {})).rejects.toMatchObject({ status: 403 });
    await expect(salesCtrl.listOrders({}, { shopId: 'shop-1' })).rejects.toMatchObject({ status: 403 });

    const viewerCtrl = new PosOrderContextController(
      makeAuth({ workspaceId: 'ws-a', userId: 'u-viewer', role: 'viewer', isDemo: false }),
      store,
    );
    await expect(viewerCtrl.listOrders({}, {})).rejects.toMatchObject({ status: 403 });

    const demoCtrl = new PosOrderContextController(
      makeAuth({ workspaceId: 'ws-a', userId: 'u-demo', role: 'admin', isDemo: true }),
      store,
    );
    await expect(demoCtrl.listOrders({}, {})).rejects.toMatchObject({ status: 403 });

    const anonCtrl = new PosOrderContextController(makeAuth(null), store);
    await expect(anonCtrl.listOrders({}, {})).rejects.toMatchObject({ status: 401 });

    const adminCtrl = new PosOrderContextController(
      makeAuth({ workspaceId: 'ws-a', userId: 'u-admin', role: 'admin', isDemo: false }),
      store,
    );
    await expect(adminCtrl.listOrders({}, { unknownParam: '1' })).rejects.toMatchObject({ status: 400 });
    await expect(adminCtrl.listOrders({}, { paymentStatus: 'VERIFIED_REVENUE' })).rejects.toMatchObject({ status: 400 });
  });
});
