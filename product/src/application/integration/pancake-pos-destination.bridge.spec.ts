import { describe, expect, it, vi } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import { InMemoryConnectorCheckpointStore } from '../../ports/connector-destination';
import { InMemoryPosOrderObservationStore } from '../../ports/pos-order-observation';
import type { SourceConnection, SourceObservation, SourceReceipt } from '../../ports/source-observation';
import {
  PANCAKE_POS_ORDER_REVENUE_STATUS,
  PancakePosDestinationBridge,
  type PancakePosReceiptSinkPort,
} from './pancake-pos-destination.bridge';

const adminCtx: AuthContext = { workspaceId: 'ws-pos', userId: 'u-admin', role: 'admin', isDemo: false };
const connection: SourceConnection = {
  id: '66666666-6666-4666-8666-666666666666',
  workspaceId: 'ws-pos',
  provider: 'pancake',
  route: 'pancake-synthetic',
  pageId: 'shop-1001',
  status: 'active',
  health: 'SYNTHETIC_ONLY',
};

function makeReceiptSink() {
  const seen = new Set<string>();
  const stored: SourceObservation[] = [];
  const sink: PancakePosReceiptSinkPort = {
    intake: vi.fn(async (_ctx, connectionId, obs): Promise<SourceReceipt> => {
      const dup = seen.has(obs.receiptId);
      seen.add(obs.receiptId);
      if (!dup) stored.push(obs);
      return {
        receiptId: obs.receiptId,
        connectionId,
        leadId: null,
        envelopeId: `env-${stored.length}`,
        disposition: dup ? 'receipt_duplicate' : 'stored',
        quarantineReason: null,
        verification: 'UNVERIFIED',
        completeness: 'UNKNOWN',
      };
    }),
  };
  return { sink, stored };
}

describe('PancakePosDestinationBridge (§5 / ADR-008)', () => {
  it('returns fetch_only and does not advance checkpoint when receipt sink is unwired', async () => {
    const checkpoints = new InMemoryConnectorCheckpointStore();
    const bridge = new PancakePosDestinationBridge(null, checkpoints);
    const res = await bridge.persistOrderBatch({
      actor: adminCtx,
      connection,
      connectorId: 'pancake-pos-api',
      shopId: 'shop-1001',
      executionMode: 'synthetic',
      orders: [{ id: 'ord-1', status: 'new', total_price: 500000, updated_at: '2026-12-08T01:00:00Z' }],
      customersCount: 1,
      syncedAt: '2026-12-08T02:00:00.000Z',
    });

    expect(res).toMatchObject({
      recordsFetched: 2,
      recordsPersisted: 0,
      newlyAdmitted: 0,
      revenueStatus: PANCAKE_POS_ORDER_REVENUE_STATUS,
      verifiedRevenueMutated: false,
      syncOutcome: 'fetch_only',
      cursorWatermark: null,
      checkpointAdvanced: false,
      destinationConfigured: false,
    });
  });

  it('persists POS orders to source_receipt with ADR-008 UNVERIFIED_ORDER_OBSERVATION, replays idempotently, and advances updated_at checkpoint post-persistence', async () => {
    const { sink, stored } = makeReceiptSink();
    const checkpoints = new InMemoryConnectorCheckpointStore();
    const bridge = new PancakePosDestinationBridge(sink, checkpoints);

    const orders = [
      { id: 'ord-1', status_name: 'confirmed', total_price: 1200000, currency: 'VND', customer_name: 'Nguyen Van A', updated_at: '2026-12-08T01:15:00Z' },
      { id: 'ord-2', status_name: 'packed', total_price: 850000, currency: 'VND', customer_name: 'Tran Thi B', updated_at: '2026-12-08T01:45:00Z' },
    ];

    const first = await bridge.persistOrderBatch({
      actor: adminCtx,
      connection,
      connectorId: 'pancake-pos-api',
      shopId: 'shop-1001',
      executionMode: 'synthetic',
      orders,
      customersCount: 1,
      syncedAt: '2026-12-08T02:00:00.000Z',
    });

    expect(first).toMatchObject({
      ordersFetched: 2,
      ordersNormalized: 2,
      recordsFetched: 3,
      recordsPersisted: 2,
      newlyAdmitted: 2,
      duplicates: 0,
      failedRecords: 0,
      revenueStatus: 'UNVERIFIED_ORDER_OBSERVATION',
      verifiedRevenueMutated: false,
      syncOutcome: 'persisted_new_records',
      cursorWatermark: '2026-12-08T01:45:00.000Z',
      checkpointAdvanced: true,
    });
    expect(stored).toHaveLength(2);
    expect(stored[0]).toMatchObject({
      provider: 'pancake',
      verification: 'UNVERIFIED',
      completeness: 'UNKNOWN',
      rawPayload: {
        original: expect.objectContaining({
          objectType: 'pancake_pos_order',
          orderId: 'ord-1',
          revenueStatus: 'UNVERIFIED_ORDER_OBSERVATION',
          verifiedRevenueMutated: false,
        }),
      },
    });
    expect(await bridge.readCheckpointWatermark('ws-pos', connection.id, 'pancake-pos-api', 'shop-1001')).toBe('2026-12-08T01:45:00.000Z');

    // Replay same orders -> replayed_no_new_records
    const replay = await bridge.persistOrderBatch({
      actor: adminCtx,
      connection,
      connectorId: 'pancake-pos-api',
      shopId: 'shop-1001',
      executionMode: 'synthetic',
      orders,
      customersCount: 1,
      syncedAt: '2026-12-08T02:05:00.000Z',
    });
    expect(replay).toMatchObject({
      recordsPersisted: 2,
      newlyAdmitted: 0,
      duplicates: 2,
      syncOutcome: 'replayed_no_new_records',
      verifiedRevenueMutated: false,
    });
  });

  it('refuses to advance checkpoint when persistence fails partially', async () => {
    const { sink } = makeReceiptSink();
    let calls = 0;
    (sink.intake as ReturnType<typeof vi.fn>).mockImplementation(async (_ctx, connectionId, obs) => {
      calls += 1;
      if (calls === 2) throw new Error('RECEIPT_WRITE_FAILED');
      return {
        receiptId: obs.receiptId,
        connectionId,
        leadId: null,
        envelopeId: 'env-1',
        disposition: 'stored',
        quarantineReason: null,
        verification: 'UNVERIFIED',
        completeness: 'UNKNOWN',
      };
    });

    const checkpoints = new InMemoryConnectorCheckpointStore();
    const bridge = new PancakePosDestinationBridge(sink, checkpoints);
    const res = await bridge.persistOrderBatch({
      actor: adminCtx,
      connection,
      connectorId: 'pancake-pos-api',
      shopId: 'shop-1001',
      executionMode: 'synthetic',
      orders: [
        { id: 'ord-1', status: 'new', updated_at: '2026-12-08T01:00:00Z' },
        { id: 'ord-2', status: 'new', updated_at: '2026-12-08T02:00:00Z' },
      ],
      customersCount: 0,
      syncedAt: '2026-12-08T02:10:00.000Z',
    });

    expect(res).toMatchObject({
      recordsPersisted: 1,
      newlyAdmitted: 1,
      failedRecords: 1,
      syncOutcome: 'partial_persistence',
      cursorWatermark: null,
      checkpointAdvanced: false,
      verifiedRevenueMutated: false,
    });
    expect(await bridge.readCheckpointWatermark('ws-pos', connection.id, 'pancake-pos-api', 'shop-1001')).toBeNull();
  });

  it('persists typed POS orders directly into PosOrderObservationStorePort with zero synthetic source_receipt rows (§7 / ADR-008)', async () => {
    const posStore = new InMemoryPosOrderObservationStore(() => new Date('2026-12-08T02:00:00.000Z'));
    const checkpoints = new InMemoryConnectorCheckpointStore();
    const bridge = new PancakePosDestinationBridge(posStore, checkpoints);

    const first = await bridge.persistOrderBatch({
      actor: adminCtx,
      connection,
      connectorId: 'pancake-pos-api',
      shopId: 'shop-1001',
      executionMode: 'live',
      orders: [
        {
          id: 'ord-typed-1',
          status_name: 'paid',
          total_price: 1500000,
          currency: 'VND',
          is_paid: true,
          customer_id: 'cust-77',
          customer_name: 'Le Minh C',
          line_items: [{ sku: 'SKU-01', product_name: 'Starter Kit', quantity: 2, unit_price: 750000 }],
          updated_at: '2026-12-08T01:20:00Z',
        },
        {
          id: 'ord-typed-2',
          status_name: 'refunded',
          total_price: 500000,
          refund_amount: 500000,
          currency: 'VND',
          customer_id: 'cust-88',
          customer_name: 'Pham Thi D',
          updated_at: '2026-12-08T01:50:00Z',
        },
      ],
      customersCount: 2,
      syncedAt: '2026-12-08T02:00:00.000Z',
    });

    expect(first).toMatchObject({
      recordsPersisted: 2,
      newlyAdmitted: 2,
      duplicates: 0,
      receipts: [],
      verifiedRevenueMutated: false,
      syncOutcome: 'persisted_new_records',
      cursorWatermark: '2026-12-08T01:50:00.000Z',
      checkpointAdvanced: true,
    });
    const saved = await posStore.listOrders('ws-pos');
    expect(saved).toHaveLength(2);
    expect(saved[0]).toMatchObject({
      externalOrderId: 'ord-typed-2',
      paymentStatus: 'UNVERIFIED_REFUND_OBSERVATION',
      refundAmountMinor: 500000,
      verifiedRevenueMutated: false,
    });
    expect(saved[1]).toMatchObject({
      externalOrderId: 'ord-typed-1',
      paymentStatus: 'UNVERIFIED_PAYMENT_OBSERVATION',
      totalAmountMinor: 1500000,
      lineItems: [{ sku: 'SKU-01', productName: 'Starter Kit', quantity: 2, unitPriceMinor: 750000 }],
      verifiedRevenueMutated: false,
    });
  });
});
