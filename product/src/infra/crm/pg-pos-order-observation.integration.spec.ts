import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import { PancakePosDestinationBridge } from '../../application/integration/pancake-pos-destination.bridge';
import { PgMembershipStore } from '../membership/pg-membership.store';
import { Migrator, loadMigrations } from '../postgres/migrator';
import { PostgresService } from '../postgres/postgres.service';
import { PgSourceIntegrationStore } from '../source-integration/pg-source-integration.store';
import { PgConnectorCheckpointStore } from '../sync/pg-connector-checkpoint.store';
import { PgPosOrderObservationStore } from './pg-pos-order-observation.store';

const suite = process.env.TEST_DATABASE_URL ? describe : describe.skip;

suite('PgPosOrderObservationStore & PancakePosDestinationBridge PG16 integration (migration 053 / §7 / ADR-008)', () => {
  const workspaceId = `pos-order-int-${randomUUID()}`;
  const foreignWorkspaceId = `pos-order-foreign-${randomUUID()}`;
  let db: PostgresService;
  let source: PgSourceIntegrationStore;
  let adminCtx: AuthContext;

  beforeAll(async () => {
    db = new PostgresService({ connectionString: process.env.TEST_DATABASE_URL });
    await new Migrator(db, loadMigrations()).up();
    await db.query('INSERT INTO workspace (id, name) VALUES ($1, $1), ($2, $2)', [workspaceId, foreignWorkspaceId]);
    const members = new PgMembershipStore(db);
    const admin = await members.grant({
      workspaceId,
      issuer: 'https://fixture.invalid',
      subject: 'pos-order-admin',
      baseRole: 'admin',
    });
    adminCtx = { workspaceId, userId: admin.userId, role: 'admin', isDemo: false };
    source = new PgSourceIntegrationStore(db);
  }, 30_000);

  afterAll(async () => {
    await db?.onModuleDestroy();
  });

  it('persists typed POS orders/payments/refunds durably, replays & updates idempotently, preserves verified_revenue_mutated=false, and creates ZERO lead/message/receipt/attention rows', async () => {
    const conn = await source.createConnection(adminCtx, {
      provider: 'pancake',
      route: 'pancake-pos-api',
      pageId: 'shop-pg-9001',
    });

    const posStore1 = new PgPosOrderObservationStore(db);
    const cpStore1 = new PgConnectorCheckpointStore(db);
    const bridge1 = new PancakePosDestinationBridge(posStore1, cpStore1);

    const first = await bridge1.persistOrderBatch({
      actor: adminCtx,
      connection: conn,
      connectorId: 'pancake-pos-api',
      shopId: 'shop-pg-9001',
      executionMode: 'live',
      orders: [
        {
          id: 'pos-ord-1001',
          status_name: 'confirmed',
          total_price: 1250000,
          currency: 'VND',
          customer_id: 'pos-cust-1',
          customer_name: 'Nguyen Van An',
          line_items: [
            { sku: 'SKU-A', product_name: 'Serum 30ml', quantity: 2, unit_price: 500000 },
            { sku: 'SKU-B', product_name: 'Cleanser', quantity: 1, unit_price: 250000 },
          ],
          updated_at: '2026-12-08T01:10:00.000Z',
        },
        {
          id: 'pos-ord-1002',
          status_name: 'paid',
          total_price: 890000,
          currency: 'VND',
          is_paid: true,
          customer_id: 'pos-cust-2',
          customer_name: 'Tran Thi Binh',
          line_items: [{ sku: 'SKU-C', product_name: 'Sunscreen', quantity: 1, unit_price: 890000 }],
          updated_at: '2026-12-08T01:30:00.000Z',
        },
      ],
      customersCount: 2,
      syncedAt: '2026-12-08T02:00:00.000Z',
    });

    expect(first).toMatchObject({
      ordersFetched: 2,
      ordersNormalized: 2,
      recordsPersisted: 2,
      newlyAdmitted: 2,
      duplicates: 0,
      failedRecords: 0,
      verifiedRevenueMutated: false,
      syncOutcome: 'persisted_new_records',
      cursorWatermark: '2026-12-08T01:30:00.000Z',
      checkpointAdvanced: true,
      receipts: [],
    });

    // Independent restart: brand-new PG stores -> resume checkpoint, exact replay -> duplicate
    const posStore2 = new PgPosOrderObservationStore(db);
    const cpStore2 = new PgConnectorCheckpointStore(db);
    const bridge2 = new PancakePosDestinationBridge(posStore2, cpStore2);

    expect(
      await bridge2.readCheckpointWatermark(workspaceId, conn.id, 'pancake-pos-api', 'shop-pg-9001'),
    ).toBe('2026-12-08T01:30:00.000Z');

    const replay = await bridge2.persistOrderBatch({
      actor: adminCtx,
      connection: conn,
      connectorId: 'pancake-pos-api',
      shopId: 'shop-pg-9001',
      executionMode: 'live',
      orders: [
        {
          id: 'pos-ord-1002',
          status_name: 'paid',
          total_price: 890000,
          currency: 'VND',
          is_paid: true,
          customer_id: 'pos-cust-2',
          customer_name: 'Tran Thi Binh',
          line_items: [{ sku: 'SKU-C', product_name: 'Sunscreen', quantity: 1, unit_price: 890000 }],
          updated_at: '2026-12-08T01:30:00.000Z',
        },
      ],
      customersCount: 0,
      syncedAt: '2026-12-08T02:05:00.000Z',
    });
    expect(replay).toMatchObject({
      recordsPersisted: 1,
      newlyAdmitted: 0,
      duplicates: 1,
      syncOutcome: 'replayed_no_new_records',
      verifiedRevenueMutated: false,
    });

    // Refund update on existing order -> idempotent upsert updates existing row (still 2 rows total!)
    const refunded = await bridge2.persistOrderBatch({
      actor: adminCtx,
      connection: conn,
      connectorId: 'pancake-pos-api',
      shopId: 'shop-pg-9001',
      executionMode: 'live',
      orders: [
        {
          id: 'pos-ord-1002',
          status_name: 'refunded',
          total_price: 890000,
          refund_amount: 450000,
          currency: 'VND',
          customer_id: 'pos-cust-2',
          customer_name: 'Tran Thi Binh',
          line_items: [{ sku: 'SKU-C', product_name: 'Sunscreen', quantity: 1, unit_price: 890000 }],
          updated_at: '2026-12-08T01:55:00.000Z',
        },
      ],
      customersCount: 0,
      syncedAt: '2026-12-08T02:10:00.000Z',
    });
    expect(refunded).toMatchObject({
      recordsPersisted: 1,
      newlyAdmitted: 1,
      duplicates: 0,
      syncOutcome: 'persisted_new_records',
      cursorWatermark: '2026-12-08T01:55:00.000Z',
      checkpointAdvanced: true,
    });

    // Readback from PG + workspace isolation
    const items = await posStore2.listOrders(workspaceId, { shopId: 'shop-pg-9001' });
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({
      externalOrderId: 'pos-ord-1002',
      orderStatus: 'refunded',
      paymentStatus: 'UNVERIFIED_REFUND_OBSERVATION',
      totalAmountMinor: 890000,
      refundAmountMinor: 450000,
      currency: 'VND',
      verifiedRevenueMutated: false,
    });
    expect(items[1]).toMatchObject({
      externalOrderId: 'pos-ord-1001',
      orderStatus: 'confirmed',
      paymentStatus: 'UNVERIFIED_ORDER_OBSERVATION',
      totalAmountMinor: 1250000,
      verifiedRevenueMutated: false,
    });
    expect(await posStore2.listOrders(foreignWorkspaceId)).toHaveLength(0);

    // Direct DB verification: verified_revenue_mutated = FALSE and ZERO rows in lead, source_native_message, source_receipt, attention_obligation
    const mutatedCheck = await db.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM pos_order_observation WHERE workspace_id = $1 AND verified_revenue_mutated <> FALSE',
      [workspaceId],
    );
    expect(mutatedCheck.rows[0]!.count).toBe(0);

    const leadCount = await db.query<{ count: number }>('SELECT count(*)::int AS count FROM lead WHERE workspace_id = $1', [workspaceId]);
    const msgCount = await db.query<{ count: number }>('SELECT count(*)::int AS count FROM source_native_message WHERE workspace_id = $1', [workspaceId]);
    const receiptCount = await db.query<{ count: number }>('SELECT count(*)::int AS count FROM source_receipt WHERE workspace_id = $1', [workspaceId]);
    const attentionCount = await db.query<{ count: number }>('SELECT count(*)::int AS count FROM attention_obligation WHERE workspace_id = $1', [workspaceId]);

    expect(leadCount.rows[0]!.count).toBe(0);
    expect(msgCount.rows[0]!.count).toBe(0);
    expect(receiptCount.rows[0]!.count).toBe(0);
    expect(attentionCount.rows[0]!.count).toBe(0);
  });
});
