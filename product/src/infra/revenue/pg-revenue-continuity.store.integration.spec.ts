import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ManualAdapter } from '../../adapters/manual/manual-adapter';
import { PilotLoopService } from '../../application/pilot/pilot-loop.service';
import {
  ATTRIBUTION_MODEL_VERSION,
  PAYMENT_NOT_CORROBORATED_REASON,
  VERIFIED_REVENUE_RULE,
} from '../../domain/revenue/revenue.types';
import { PgNativeCrmStore } from '../crm/pg-native-crm.store';
import { Migrator, loadMigrations } from '../postgres/migrator';
import { PgPilotStore } from '../postgres/pg-pilot.store';
import { PostgresService } from '../postgres/postgres.service';
import { PgRevenueContinuityStore } from './pg-revenue-continuity.store';
import { PgExactAttributionStore } from './pg-exact-attribution.store';
import { RevenueContinuityService } from '../../application/revenue/revenue-continuity.service';
import { RevenueContinuityController } from '../../api/revenue-continuity.controller';
import { RbacService } from '../rbac/rbac.service';
import { EXACT_ATTRIBUTION_MODEL_VERSION } from '../../domain/revenue/exact-attribution-contract';

const suite = process.env.TEST_DATABASE_URL ? describe : describe.skip;

suite('PgRevenueContinuityStore PostgreSQL integration (migration 049)', () => {
  const workspaceId = `rev-int-${randomUUID()}`;
  const foreignWorkspaceId = `rev-foreign-${randomUUID()}`;
  let db: PostgresService;
  let store: PgRevenueContinuityStore;
  let crmStore: PgNativeCrmStore;
  let pilotLoop: PilotLoopService;

  beforeAll(async () => {
    db = new PostgresService({ connectionString: process.env.TEST_DATABASE_URL });
    await new Migrator(db, loadMigrations()).up();
    await db.query('INSERT INTO workspace (id, name) VALUES ($1, $1), ($2, $2)', [
      workspaceId,
      foreignWorkspaceId,
    ]);
    store = new PgRevenueContinuityStore(db);
    crmStore = new PgNativeCrmStore(db);
    pilotLoop = new PilotLoopService(new PgPilotStore(db), new ManualAdapter(), false);
  });

  afterAll(async () => {
    await db?.onModuleDestroy();
  });

  it('admits only coherent Lead, Customer and Deal associations with no partial writes', async () => {
    const workspaceId = `rev-associations-${randomUUID()}`;
    await db.query('INSERT INTO workspace (id, name) VALUES ($1, $1)', [workspaceId]);
    const actorId = 'rev-association-sales';
    const newLead = async (scope: string) => (await pilotLoop.ingestScenario({
      workspaceId: scope, ownerUserId: actorId, displayName: 'Order association lead',
      utterance: 'Please send a quote', speaker: 'customer', connection: 'crm-manual',
      externalRecordId: randomUUID(), isSynthetic: false,
    })).lead.id;
    const newCustomer = async (scope: string) => (await crmStore.createCustomer({
      workspaceId: scope, displayName: 'Order association customer',
      notes: null, customFields: {}, contactPoints: [], actorId,
    })).customer.id;
    const leadId = await newLead(workspaceId);
    const otherLeadId = await newLead(workspaceId);
    const foreignLeadId = await newLead(foreignWorkspaceId);
    const customerId = await newCustomer(workspaceId);
    const formerCustomerId = await newCustomer(workspaceId);
    const foreignCustomerId = await newCustomer(foreignWorkspaceId);
    const link = { workspaceId, leadId, actorId, reason: 'Verified CRM association' };
    await crmStore.linkCustomerLead({ ...link, customerId: formerCustomerId, evidenceRef: 'fixture-original' });
    await crmStore.unlinkCustomerLead({ ...link, customerId: formerCustomerId });
    await crmStore.linkCustomerLead({ ...link, customerId, evidenceRef: 'fixture-current' });
    const newDeal = async (scope: string, associatedLeadId: string, associatedCustomerId: string | null) =>
      (await crmStore.createDeal({
        workspaceId: scope, leadId: associatedLeadId, customerId: associatedCustomerId, productId: null,
        pipelineId: 'edu-admissions-default', stageKey: 'inquiry_received', title: 'Order association deal',
        expectedValueMinor: 0, currency: 'VND', customFieldValues: {}, actorId,
      })).id;
    const dealId = await newDeal(workspaceId, leadId, customerId);
    const formerDealId = await newDeal(workspaceId, leadId, formerCustomerId);
    const otherDealId = await newDeal(workspaceId, otherLeadId, null);
    const foreignDealId = await newDeal(foreignWorkspaceId, foreignLeadId, foreignCustomerId);
    const order = {
      workspaceId, leadId, actorId, dealId: null, customerId: null, externalOrderRef: null,
      sourceSystem: 'native_crm' as const, grossAmountMinor: 1000, currency: 'VND', notes: null,
    };
    for (const invalid of [
      { dealId: randomUUID() }, { dealId: otherDealId }, { dealId: foreignDealId },
      { customerId: foreignCustomerId }, { customerId: formerCustomerId },
      { dealId: formerDealId, customerId },
    ]) {
      await expect(store.createOrder({ ...order, ...invalid })).rejects.toMatchObject({
        code: 'INPUT_INVALID', status: 400,
      });
    }
    expect(await store.listOrders(workspaceId, { leadId })).toHaveLength(0);
    const audit = await db.query(
      "SELECT 1 FROM audit_record WHERE workspace_id = $1 AND actor = $2 AND event_type = 'revenue.order.created'",
      [workspaceId, actorId],
    );
    expect(audit.rowCount).toBe(0);
    await expect(store.createOrder({ ...order, dealId, customerId })).resolves.toMatchObject({
      leadId, dealId, customerId, verifiedRevenueStatus: 'UNKNOWN',
    });
  });

  it('persists orders, append-only payments & refunds, ADR-008 attribution, intelligence, and DB immutability triggers', async () => {
    const salesActor = 'rev-int-sales';
    const managerActor = 'rev-int-manager';

    // 1. Seed canonical Lead + crm_lead_extension ('pancake') + crm_deal
    const leadVnd = await pilotLoop.ingestScenario({
      workspaceId,
      ownerUserId: salesActor,
      displayName: 'Trần Gia Huy',
      utterance: 'Đăng ký lớp JLPT N4',
      speaker: 'customer',
      connection: 'crm-pancake',
      externalRecordId: `ext-${randomUUID()}`,
      isSynthetic: false,
    });

    await crmStore.upsertLeadExtension({
      workspaceId,
      leadId: leadVnd.lead.id,
      intakeMode: 'manual_capture',
      sourceChannel: 'pancake',
      conversationId: null,
      connectionId: null,
      phoneNormalized: null,
      phoneMasked: null,
      emailNormalized: null,
      emailMasked: null,
      customFieldValues: {},
      isSynthetic: false,
      actorId: salesActor,
    });

    const deal = await crmStore.createDeal({
      workspaceId,
      leadId: leadVnd.lead.id,
      customerId: null,
      productId: null,
      pipelineId: 'edu-admissions-default',
      stageKey: 'inquiry_received',
      title: 'Trần Gia Huy — JLPT N4',
      expectedValueMinor: 5_800_000,
      currency: 'VND',
      customFieldValues: {},
      actorId: salesActor,
    });
    await crmStore.moveDealStage({
      workspaceId,
      dealId: deal.id,
      stageKey: 'enrolled_won',
      reason: 'Learner confirmed enrollment',
      actorId: salesActor,
    });

    // 2. Create VND order & verify workspace isolation + honest UNKNOWN status
    const vndOrder = await store.createOrder({
      workspaceId,
      leadId: leadVnd.lead.id,
      dealId: deal.id,
      customerId: null,
      externalOrderRef: 'ORD-VND-001',
      sourceSystem: 'native_crm',
      grossAmountMinor: 5_800_000,
      currency: 'VND',
      notes: 'Tuition invoice',
      actorId: salesActor,
    });
    expect(vndOrder.verifiedRevenueMinor).toBe(0);
    expect(vndOrder.verifiedRevenueStatus).toBe('UNKNOWN');
    expect(vndOrder.unknownReason).toBe(PAYMENT_NOT_CORROBORATED_REASON);
    expect(await store.getOrder(foreignWorkspaceId, vndOrder.id)).toBeNull();

    // 3. Record claimed payment (still zero verified revenue!)
    const payRec = await store.recordPaymentEvidence({
      workspaceId,
      orderId: vndOrder.id,
      entryKind: 'payment',
      amountMinor: 5_800_000,
      currency: 'VND',
      paymentMethod: 'bank_transfer',
      evidenceRef: 'vcb-slip-777',
      occurredAt: '2026-12-01T08:00:00.000Z',
      actorId: salesActor,
    });
    expect(payRec.payment.verificationStatus).toBe('claimed');
    expect(payRec.order.verifiedRevenueMinor).toBe(0);

    // 4. Corroborate payment -> paid + ADR-008 attribution record resolved from crm_lead_extension
    const corr1 = await store.corroboratePaymentEvidence({
      workspaceId,
      paymentId: payRec.payment.id,
      evidenceRef: 'vcb-statement-2026-12-01-row-7',
      note: 'Verified in treasury statement',
      windowDays: 30,
      actorId: managerActor,
    });
    expect(corr1.order.orderStatus).toBe('paid');
    expect(corr1.order.verifiedRevenueMinor).toBe(5_800_000);
    expect(corr1.attribution).toMatchObject({
      modelVersion: ATTRIBUTION_MODEL_VERSION,
      lastQualifyingChannel: 'pancake',
      firstTouchChannel: 'pancake',
      corroboratedRevenueMinor: 5_800_000,
      currency: 'VND',
      status: 'attributed',
      unknownReason: null,
    });

    // 5. Append-only DB triggers block DELETE & immutable-field UPDATE on payment & attribution
    await expect(
      db.query('DELETE FROM crm_payment_evidence WHERE id = $1::uuid', [payRec.payment.id]),
    ).rejects.toThrow('append-only');
    await expect(
      db.query('UPDATE crm_payment_evidence SET amount_minor = 1 WHERE id = $1::uuid', [payRec.payment.id]),
    ).rejects.toThrow('immutable');
    await expect(
      db.query('DELETE FROM attribution_record WHERE id = $1::uuid', [corr1.attribution.id]),
    ).rejects.toThrow('append-only');

    // 6. Append refund row & corroborate -> net verified revenue drops to 4,800,000, status partially_paid
    const refundRec = await store.recordPaymentEvidence({
      workspaceId,
      orderId: vndOrder.id,
      entryKind: 'refund',
      amountMinor: 1_000_000,
      currency: 'VND',
      paymentMethod: 'bank_transfer',
      evidenceRef: 'vcb-refund-001',
      occurredAt: null,
      actorId: salesActor,
    });
    const corrRefund = await store.corroboratePaymentEvidence({
      workspaceId,
      paymentId: refundRec.payment.id,
      evidenceRef: 'vcb-refund-stmt-001',
      note: 'Scholarship rebate',
      windowDays: 30,
      actorId: managerActor,
    });
    expect(corrRefund.order.orderStatus).toBe('partially_paid');
    expect(corrRefund.order.verifiedRevenueMinor).toBe(4_800_000);
    expect(corrRefund.order.payments).toHaveLength(2);

    const attrHistory = await store.listAttributionRecords(workspaceId, vndOrder.id);
    expect(attrHistory).toHaveLength(2);

    // 7. Create a second USD order with only claimed payment -> mixed currencies never summed
    const usdOrder = await store.createOrder({
      workspaceId,
      leadId: leadVnd.lead.id,
      dealId: null,
      customerId: null,
      externalOrderRef: 'ORD-USD-001',
      sourceSystem: 'external_crm',
      grossAmountMinor: 30_000,
      currency: 'USD',
      notes: null,
      actorId: salesActor,
    });
    await store.recordPaymentEvidence({
      workspaceId,
      orderId: usdOrder.id,
      entryKind: 'payment',
      amountMinor: 30_000,
      currency: 'USD',
      paymentMethod: 'card',
      evidenceRef: 'card-claim-001',
      occurredAt: null,
      actorId: salesActor,
    });

    // 8. Revenue intelligence returns currency-separated totals, channel rollup, funnel leakage, and stage occurrence
    const intel = await store.getRevenueIntelligence({ workspaceId, window: '30d' });
    expect(intel.disclosures).toEqual({
      completeness: 'UNKNOWN',
      revenueRule: VERIFIED_REVENUE_RULE,
      mixedCurrencySummed: false,
    });
    expect(intel.currencyTotals).toEqual([
      {
        currency: 'USD',
        grossOrdersMinor: 30_000,
        claimedPaymentsMinor: 30_000,
        verifiedRevenueMinor: 0,
        refundedMinor: 0,
        corroboratedOrdersCount: 0,
        uncorroboratedOrdersCount: 1,
      },
      {
        currency: 'VND',
        grossOrdersMinor: 5_800_000,
        claimedPaymentsMinor: 0,
        verifiedRevenueMinor: 4_800_000,
        refundedMinor: 1_000_000,
        corroboratedOrdersCount: 1,
        uncorroboratedOrdersCount: 0,
      },
    ]);
    const pancakeRow = intel.acquisitionToRevenue.find((r) => r.channel === 'pancake');
    expect(pancakeRow).toMatchObject({
      channel: 'pancake',
      leads: 1,
      deals: 1,
      wonDeals: 1,
      corroboratedOrders: 1,
      lastTouchVerifiedByCurrency: { VND: 4_800_000 },
      firstTouchVerifiedByCurrency: { VND: 4_800_000 },
      roasStatus: 'UNKNOWN',
    });
    expect(intel.funnelLeakage).toMatchObject({
      totalLeads: 1,
      leadsWithDeal: 1,
      dealsWon: 1,
      ordersCreated: 2,
      ordersCorroborated: 1,
    });
    expect(intel.statusOccurrence.some((s) => s.stageKey === 'enrolled_won')).toBe(true);

    // 9. Verify atomic audit_record entries exist
    const audits = await db.query<{ event_type: string }>(
      `SELECT event_type FROM audit_record
        WHERE workspace_id = $1 AND entity_type LIKE 'revenue-%'
        ORDER BY timestamp ASC, id ASC`,
      [workspaceId],
    );
    expect(audits.rows.length).toBeGreaterThanOrEqual(6);
  });

  it('enforces aggregate-scoped causal revision_seq on equal-timestamp opposite-UUID rows, concurrent corroborations, legacy NULL rows, and cancelled orders (GR02-F-01)', async () => {
    const ws = `rev-causal-${randomUUID()}`;
    await db.query('INSERT INTO workspace (id, name) VALUES ($1, $1)', [ws]);
    const lead = await pilotLoop.ingestScenario({
      workspaceId: ws, ownerUserId: 'sales-1', displayName: 'Causal Lead',
      utterance: 'Order causal test', speaker: 'customer', connection: 'crm-manual',
      externalRecordId: `ext-${randomUUID()}`, isSynthetic: false,
    });
    await crmStore.upsertLeadExtension({
      workspaceId: ws, leadId: lead.lead.id, intakeMode: 'manual_capture', sourceChannel: 'pancake',
      conversationId: null, connectionId: null, phoneNormalized: null, phoneMasked: null,
      emailNormalized: null, emailMasked: null, customFieldValues: {}, isSynthetic: false, actorId: 'sales-1',
    });
    const order = await store.createOrder({
      workspaceId: ws, leadId: lead.lead.id, dealId: null, customerId: null,
      externalOrderRef: 'ORD-CAUSAL', sourceSystem: 'native_crm', grossAmountMinor: 100_000,
      currency: 'VND', notes: null, actorId: 'sales-1',
    });
    // Seed corroborated payment + refund so revenue intelligence treats order as CORROBORATED (net 40_000)
    await db.query(
      `INSERT INTO crm_payment_evidence (
         id, workspace_id, order_id, entry_kind, amount_minor, currency,
         payment_method, verification_status, evidence_ref, recorded_by, verified_by, verified_at, version
       ) VALUES
         (gen_random_uuid(), $1, $2::uuid, 'payment', 100000, 'VND', 'bank_transfer', 'corroborated', 'SEED-P', 'sales-1', 'mgr-1', now(), 2),
         (gen_random_uuid(), $1, $2::uuid, 'refund', 60000, 'VND', 'bank_transfer', 'corroborated', 'SEED-R', 'sales-1', 'mgr-1', now(), 2)`,
      [ws, order.id],
    );

    // 1. Insert two rows with IDENTICAL computed_at where later revision_seq=2 has a LEXICOGRAPHICALLY SMALLER UUID than revision_seq=1
    const fixedTs = '2026-12-14T10:00:00.000Z';
    const highUuid = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
    const lowUuid = '00000000-0000-4000-8000-000000000001';
    const legacyUuid = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
    await db.query(
      `INSERT INTO attribution_record (
         id, workspace_id, order_id, lead_id, model_version,
         last_qualifying_channel, first_touch_channel, campaign_ref,
         window_days, corroborated_revenue_minor, currency, status, unknown_reason, revision_seq, computed_at
       ) VALUES
         ($1::uuid,$4,$5::uuid,$6::uuid,$7,'pancake','pancake',NULL,30,100000,'VND','attributed',NULL,NULL,$8::timestamptz),
         ($2::uuid,$4,$5::uuid,$6::uuid,$7,'meta','meta',NULL,30,100000,'VND','attributed',NULL,1,$8::timestamptz),
         ($3::uuid,$4,$5::uuid,$6::uuid,$7,'pancake','pancake',NULL,30,40000,'VND','attributed',NULL,2,$8::timestamptz)`,
      [legacyUuid, highUuid, lowUuid, ws, order.id, lead.lead.id, ATTRIBUTION_MODEL_VERSION, fixedTs],
    );

    const fetched = await store.getOrder(ws, order.id);
    expect(fetched?.latestAttribution?.id).toBe(lowUuid);
    expect(fetched?.latestAttribution?.revisionSeq).toBe(2);
    expect(fetched?.latestAttribution?.corroboratedRevenueMinor).toBe(40_000);

    const listed = await store.listOrders(ws, { leadId: lead.lead.id });
    expect(listed[0]?.latestAttribution?.id).toBe(lowUuid);

    const history = await store.listAttributionRecords(ws, order.id);
    expect(history.map((h) => [h.id, h.revisionSeq])).toEqual([
      [legacyUuid, null],
      [highUuid, 1],
      [lowUuid, 2],
    ]);

    const intel = await store.getRevenueIntelligence({ workspaceId: ws, window: 'all' });
    expect(intel.acquisitionToRevenue.find((r) => r.channel === 'pancake')?.lastTouchVerifiedByCurrency).toEqual({ VND: 40_000 });
    expect(intel.acquisitionToRevenue.find((r) => r.channel === 'meta')).toBeUndefined();

    // 2. Concurrent corroborations serialize under crm_order FOR UPDATE and allocate strictly monotonic revision_seq (3, 4)
    const p1 = await store.recordPaymentEvidence({
      workspaceId: ws, orderId: order.id, entryKind: 'payment', amountMinor: 30_000, currency: 'VND',
      paymentMethod: 'bank_transfer', evidenceRef: 'REF-1', occurredAt: null, actorId: 'sales-1',
    });
    const p2 = await store.recordPaymentEvidence({
      workspaceId: ws, orderId: order.id, entryKind: 'payment', amountMinor: 30_000, currency: 'VND',
      paymentMethod: 'bank_transfer', evidenceRef: 'REF-2', occurredAt: null, actorId: 'sales-1',
    });
    const [c1, c2] = await Promise.all([
      store.corroboratePaymentEvidence({ workspaceId: ws, paymentId: p1.payment.id, evidenceRef: 'BANK-1', note: null, windowDays: 30, actorId: 'mgr-1' }),
      store.corroboratePaymentEvidence({ workspaceId: ws, paymentId: p2.payment.id, evidenceRef: 'BANK-2', note: null, windowDays: 30, actorId: 'mgr-1' }),
    ]);
    expect([c1.attribution.revisionSeq, c2.attribution.revisionSeq].sort((a, b) => (a ?? 0) - (b ?? 0))).toEqual([4, 5]);
    const postConcurrent = await store.getOrder(ws, order.id);
    expect(postConcurrent?.latestAttribution?.revisionSeq).toBe(5);
    expect(postConcurrent?.verifiedRevenueMinor).toBe(100_000);

    // 3. Cancelled order rejects new payment evidence (ORDER_TERMINAL) and cannot be revived by late corroboration
    const cancelledOrder = await store.createOrder({
      workspaceId: ws, leadId: lead.lead.id, dealId: null, customerId: null,
      externalOrderRef: 'ORD-CANCEL', sourceSystem: 'native_crm', grossAmountMinor: 50_000,
      currency: 'VND', notes: null, actorId: 'sales-1',
    });
    const latePay = await store.recordPaymentEvidence({
      workspaceId: ws, orderId: cancelledOrder.id, entryKind: 'payment', amountMinor: 50_000, currency: 'VND',
      paymentMethod: 'cash', evidenceRef: 'LATE-1', occurredAt: null, actorId: 'sales-1',
    });
    await db.query("UPDATE crm_order SET order_status = 'cancelled' WHERE workspace_id = $1 AND id = $2::uuid", [ws, cancelledOrder.id]);
    await expect(
      store.recordPaymentEvidence({
        workspaceId: ws, orderId: cancelledOrder.id, entryKind: 'payment', amountMinor: 10_000, currency: 'VND',
        paymentMethod: 'cash', evidenceRef: 'AFTER-CANCEL', occurredAt: null, actorId: 'sales-1',
      }),
    ).rejects.toMatchObject({ code: 'ORDER_TERMINAL', status: 409 });
    const lateCorrob = await store.corroboratePaymentEvidence({
      workspaceId: ws, paymentId: latePay.payment.id, evidenceRef: 'LATE-OK', note: null, windowDays: 30, actorId: 'mgr-1',
    });
    expect(lateCorrob.order.orderStatus).toBe('cancelled');
  });

  it('delivers W1-1 Direct Customer Order, W1-2 immutable line snapshots, W1-3 versioned Quote conversion, and GR02-F-04 idempotency on PostgreSQL', async () => {
    const ws = `w1-pg-${randomUUID()}`;
    await db.query('INSERT INTO workspace (id, name) VALUES ($1, $1)', [ws]);
    const cust = await crmStore.createCustomer({
      workspaceId: ws, displayName: 'Direct Buyer', notes: null, customFields: {}, contactPoints: [], actorId: 'sales-1',
    });
    const prod = await crmStore.upsertCatalogItem({
      workspaceId: ws, code: 'W1-SKU-01', name: 'IELTS Intensive', category: 'course',
      priceMinor: 2_000_000, currency: 'VND', durationLabel: '3 months', active: true, actorId: 'admin-1',
    });

    // 1. W1-1 + W1-2 + GR02-F-04: Direct Customer Order (leadId = null, no fake Lead!) with server-derived line totals
    const idemKey = `ord-${randomUUID()}`;
    const order1 = await store.createOrder({
      workspaceId: ws, leadId: null, dealId: null, customerId: cust.customer.id,
      externalOrderRef: null, sourceSystem: 'native_crm', discountMinor: 200_000,
      lines: [{ productId: prod.id, quantity: 2, discountMinor: 100_000, description: 'Batch A' }],
      idempotencyKey: idemKey, requestFingerprint: 'fp-order-1', notes: 'Direct walk-in', actorId: 'sales-1',
    });
    expect(order1.leadId).toBeNull();
    expect(order1.orderModel).toBe('itemized_w1');
    expect(order1.subtotalMinor).toBe(3_900_000);
    expect(order1.grossAmountMinor).toBe(3_700_000);
    expect(order1.lineItems).toHaveLength(1);
    expect(order1.lineItems[0]).toMatchObject({
      productCodeSnapshot: 'W1-SKU-01', unitPriceMinor: 2_000_000, quantity: 2, lineTotalMinor: 3_900_000,
    });

    // Idempotent retry returns exact same order; different fingerprint throws 409 IDEMPOTENCY_CONFLICT
    const orderReplay = await store.createOrder({
      workspaceId: ws, leadId: null, dealId: null, customerId: cust.customer.id,
      externalOrderRef: null, sourceSystem: 'native_crm', discountMinor: 200_000,
      lines: [{ productId: prod.id, quantity: 2, discountMinor: 100_000, description: 'Batch A' }],
      idempotencyKey: idemKey, requestFingerprint: 'fp-order-1', notes: 'Direct walk-in', actorId: 'sales-1',
    });
    expect(orderReplay.id).toBe(order1.id);
    await expect(
      store.createOrder({
        workspaceId: ws, leadId: null, dealId: null, customerId: cust.customer.id,
        externalOrderRef: null, sourceSystem: 'native_crm', discountMinor: 0,
        lines: [{ productId: prod.id, quantity: 1, discountMinor: 0, description: null }],
        idempotencyKey: idemKey, requestFingerprint: 'fp-order-DIFFERENT', notes: null, actorId: 'sales-1',
      }),
    ).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT', status: 409 });

    // Direct order corroboration records honest DIRECT_CUSTOMER_ORDER_NO_LEAD without fabricating a Lead
    const payIdem = `pay-${randomUUID()}`;
    const p1 = await store.recordPaymentEvidence({
      workspaceId: ws, orderId: order1.id, entryKind: 'payment', amountMinor: 3_700_000, currency: 'VND',
      paymentMethod: 'bank_transfer', evidenceRef: 'VCB-W1', occurredAt: null,
      idempotencyKey: payIdem, requestFingerprint: 'fp-pay-1', actorId: 'sales-1',
    });
    const pReplay = await store.recordPaymentEvidence({
      workspaceId: ws, orderId: order1.id, entryKind: 'payment', amountMinor: 3_700_000, currency: 'VND',
      paymentMethod: 'bank_transfer', evidenceRef: 'VCB-W1', occurredAt: null,
      idempotencyKey: payIdem, requestFingerprint: 'fp-pay-1', actorId: 'sales-1',
    });
    expect(pReplay.payment.id).toBe(p1.payment.id);
    await expect(
      store.recordPaymentEvidence({
        workspaceId: ws, orderId: order1.id, entryKind: 'payment', amountMinor: 100_000, currency: 'VND',
        paymentMethod: 'cash', evidenceRef: 'VCB-DIFF', occurredAt: null,
        idempotencyKey: payIdem, requestFingerprint: 'fp-pay-DIFF', actorId: 'sales-1',
      }),
    ).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT', status: 409 });

    const corrob = await store.corroboratePaymentEvidence({
      workspaceId: ws, paymentId: p1.payment.id, evidenceRef: 'BANK-OK-W1', note: null, windowDays: 30, actorId: 'mgr-1',
    });
    expect(corrob.attribution.leadId).toBeNull();
    expect(corrob.attribution.status).toBe('unknown');
    expect(corrob.attribution.unknownReason).toBe('DIRECT_CUSTOMER_ORDER_NO_LEAD');
    expect(corrob.order.orderStatus).toBe('paid');
    const intel = await store.getRevenueIntelligence({ workspaceId: ws, window: 'all' });
    expect(intel.currencyTotals[0]?.verifiedRevenueMinor).toBe(3_700_000);

    // 2. W1-3 Versioned Quote: create -> issue -> catalog price changes -> accept -> idempotent convert preserves quote price
    const q1 = await store.createQuote({
      workspaceId: ws, customerId: cust.customer.id, leadId: null, dealId: null,
      quoteNumber: 'Q-2026-001', parentQuoteId: null,
      lines: [{ productId: prod.id, quantity: 1, discountMinor: 0, description: 'Quoted at 2M' }],
      discountMinor: 0, currency: 'VND', validUntil: null, notes: 'Valid 7d', actorId: 'sales-1',
    });
    const issued = await store.issueQuote({ workspaceId: ws, quoteId: q1.id, actorId: 'sales-1' });
    expect(issued.status).toBe('issued');
    // W1-3: conversion before explicit acceptance MUST be rejected (409 QUOTE_STATE_INVALID)
    await expect(
      store.convertQuoteToOrder({ workspaceId: ws, quoteId: q1.id, actorId: 'sales-1' }),
    ).rejects.toMatchObject({ code: 'QUOTE_STATE_INVALID', status: 409 });

    // Catalog price rises to 3_500_000 & product later deactivated; historical order & issued quote remain immutable!
    await crmStore.upsertCatalogItem({
      workspaceId: ws, code: 'W1-SKU-01', name: 'IELTS Intensive', category: 'course',
      priceMinor: 3_500_000, currency: 'VND', durationLabel: '3 months', active: false, actorId: 'admin-1',
    });
    const accepted = await store.acceptQuote({ workspaceId: ws, quoteId: q1.id, actorId: 'mgr-1' });
    expect(accepted.status).toBe('accepted');
    const conv1 = await store.convertQuoteToOrder({ workspaceId: ws, quoteId: q1.id, actorId: 'sales-1' });
    const conv2 = await store.convertQuoteToOrder({ workspaceId: ws, quoteId: q1.id, actorId: 'sales-1' });
    expect(conv1.order.grossAmountMinor).toBe(2_000_000);
    expect(conv2.order.id).toBe(conv1.order.id);
    expect((await store.getOrder(ws, order1.id))?.grossAmountMinor).toBe(3_700_000);

    // 2b. Expired quote & concurrent quote-family revisions + composite (workspace, product, price_revision) FK (066)
    const prod2 = await crmStore.upsertCatalogItem({
      workspaceId: ws, code: 'W1-SKU-02', name: 'TOEIC Pro', category: 'course',
      priceMinor: 1_500_000, currency: 'VND', durationLabel: '2 months', active: true, actorId: 'admin-1',
    });
    const expiredQuote = await store.createQuote({
      workspaceId: ws, customerId: cust.customer.id, leadId: null, dealId: null,
      quoteNumber: 'Q-2026-EXP', parentQuoteId: null,
      lines: [{ productId: prod2.id, quantity: 1, discountMinor: 0, description: null }],
      discountMinor: 0, currency: 'VND', validUntil: '2020-01-01T00:00:00.000Z', notes: null, actorId: 'sales-1',
    });
    await expect(
      store.issueQuote({ workspaceId: ws, quoteId: expiredQuote.id, actorId: 'sales-1' }),
    ).rejects.toMatchObject({ code: 'QUOTE_STATE_INVALID', status: 409 });

    const famRoot = await store.createQuote({
      workspaceId: ws, customerId: cust.customer.id, leadId: null, dealId: null,
      quoteNumber: 'Q-2026-FAM', parentQuoteId: null,
      lines: [{ productId: prod2.id, quantity: 1, discountMinor: 0, description: 'v1' }],
      discountMinor: 0, currency: 'VND', validUntil: null, notes: null, actorId: 'sales-1',
    });
    const [revA, revB] = await Promise.all([
      store.createQuote({
        workspaceId: ws, customerId: cust.customer.id, leadId: null, dealId: null,
        quoteNumber: null, parentQuoteId: famRoot.id,
        lines: [{ productId: prod2.id, quantity: 2, discountMinor: 0, description: 'v2a' }],
        discountMinor: 0, currency: 'VND', validUntil: null, notes: null, actorId: 'sales-1',
      }),
      store.createQuote({
        workspaceId: ws, customerId: cust.customer.id, leadId: null, dealId: null,
        quoteNumber: null, parentQuoteId: famRoot.id,
        lines: [{ productId: prod2.id, quantity: 3, discountMinor: 0, description: 'v2b' }],
        discountMinor: 0, currency: 'VND', validUntil: null, notes: null, actorId: 'sales-2',
      }),
    ]);
    expect([revA.versionNo, revB.versionNo].sort((a, b) => a - b)).toEqual([2, 3]);
    expect((await store.getQuote(ws, famRoot.id))?.status).toBe('superseded');

    // Composite FK (066) rejects attaching prod2's price_revision_id to prod's line item in the same workspace
    const prod2Revs = await crmStore.listCatalogPriceHistory(ws, prod2.id);
    await expect(
      db.query(
        `INSERT INTO crm_order_line_item (
           workspace_id, order_id, line_index, product_id, price_revision_id,
           product_code_snapshot, product_name_snapshot, quantity, unit_price_minor, discount_minor, line_total_minor, currency
         ) VALUES ($1,$2::uuid,99,$3::uuid,$4::uuid,'W1-SKU-01','Mismatch',1,1000,0,1000,'VND')`,
        [ws, order1.id, prod.id, prod2Revs[0]!.id],
      ),
    ).rejects.toMatchObject({ code: '23503' });

    // 3. DB triggers block UPDATE / DELETE / TRUNCATE on crm_order_line_item & crm_quote_line_item (protect_source_history => P0001)
    await expect(
      db.query('UPDATE crm_order_line_item SET unit_price_minor = 1 WHERE order_id = $1::uuid', [order1.id]),
    ).rejects.toMatchObject({ code: 'P0001' });
    await expect(
      db.query('DELETE FROM crm_order_line_item WHERE order_id = $1::uuid', [order1.id]),
    ).rejects.toMatchObject({ code: 'P0001' });
    await expect(
      db.query('TRUNCATE crm_order_line_item'),
    ).rejects.toMatchObject({ code: 'P0001' });
    await expect(
      db.query('DELETE FROM crm_quote_line_item WHERE quote_id = $1::uuid', [q1.id]),
    ).rejects.toMatchObject({ code: 'P0001' });
  });

  it('W05-06: wires PgExactAttributionStore into RevenueContinuityService & Controller for live write path, exact conservation & RBAC', async () => {
    const ws = `rev-w0506-${randomUUID()}`;
    await db.query('INSERT INTO workspace (id, name) VALUES ($1, $1)', [ws]);
    const exactStore = new PgExactAttributionStore(db);
    const rbac = new RbacService();
    const service = new RevenueContinuityService(store, pilotLoop, rbac, () => new Date(), exactStore);
    const adminCtx = { workspaceId: ws, userId: 'adm-w0506', role: 'admin' as const, isDemo: false };
    const salesCtx = { workspaceId: ws, userId: 'sales-w0506', role: 'sales' as const, isDemo: false };
    const ctrl = new RevenueContinuityController(
      { resolve: ({ headers }) => (headers['x-role'] === 'sales' ? salesCtx : adminCtx) },
      service,
    );

    const lead = await pilotLoop.ingestScenario({
      workspaceId: ws, ownerUserId: salesCtx.userId, displayName: 'Exact Attribution Lead',
      utterance: 'Want IELTS course', speaker: 'customer', connection: 'meta_ads',
      externalRecordId: `ext-w0506-${randomUUID()}`, isSynthetic: false,
    });
    await db.query(`UPDATE lead SET conversation_source = 'meta_ads' WHERE workspace_id = $1 AND id = $2::uuid`, [ws, lead.lead.id]);

    const { order } = await ctrl.createOrder({ 'x-role': 'sales' }, {
      leadId: lead.lead.id, externalOrderRef: 'ORD-EXACT-1', sourceSystem: 'native_crm',
      grossAmountMinor: 8_000_000, currency: 'VND',
    });
    const { payment } = await ctrl.recordPayment({ 'x-role': 'sales' }, order.id, {
      entryKind: 'payment', amountMinor: 8_000_000, currency: 'VND',
      paymentMethod: 'bank_transfer', evidenceRef: 'bank-exact-1',
    });
    // Live corroboratePaymentEvidence triggers PgExactAttributionStore write path automatically!
    const corr = await ctrl.corroboratePayment({ 'x-role': 'admin' }, payment.id, {
      evidenceRef: 'stmt-exact-1', windowDays: 30,
    });
    expect(corr.order.latestAttribution?.modelVersion).toBe(EXACT_ATTRIBUTION_MODEL_VERSION);
    expect(corr.order.latestAttribution?.lastQualifyingChannel).toBe('meta_ads');
    expect(corr.order.latestAttribution?.corroboratedRevenueMinor).toBe(8_000_000);

    // Partial refund corroboration appends new revision with exact conservation (6_000_000 net)
    const { payment: refPay } = await ctrl.recordPayment({ 'x-role': 'sales' }, order.id, {
      entryKind: 'refund', amountMinor: 2_000_000, currency: 'VND',
      paymentMethod: 'bank_transfer', evidenceRef: 'bank-refund-exact-1',
    });
    const corrRef = await ctrl.corroboratePayment({ 'x-role': 'admin' }, refPay.id, {
      evidenceRef: 'stmt-refund-exact-1', windowDays: 30,
    });
    expect(corrRef.order.latestAttribution?.modelVersion).toBe(EXACT_ATTRIBUTION_MODEL_VERSION);
    expect(corrRef.order.latestAttribution?.corroboratedRevenueMinor).toBe(6_000_000);

    // Product readbacks (GET /v1/revenue/orders, /intelligence, /attribution) + RBAC (403 for sales)
    const snap = await ctrl.getExactAttribution({ 'x-role': 'admin' });
    expect(snap.totalsByCurrency.VND).toMatchObject({ attributedMinor: '6000000', unattributedMinor: '0', totalMinor: '6000000' });
    const recomputed = await ctrl.recomputeExactAttribution({ 'x-role': 'admin' }, { windowDays: 30 });
    expect(recomputed.persistedCount).toBe(1);
    expect(recomputed.totalsByCurrency.VND?.attributedMinor).toBe('6000000');
    const intel = await ctrl.getIntelligence({ 'x-role': 'admin' }, { window: '30d' });
    expect(intel.acquisitionToRevenue.find((r) => r.channel === 'meta_ads')?.lastTouchVerifiedByCurrency.VND).toBe(6_000_000);
    await expect(ctrl.getExactAttribution({ 'x-role': 'sales' })).rejects.toMatchObject({ status: 403 });
    await expect(ctrl.recomputeExactAttribution({ 'x-role': 'sales' }, {})).rejects.toMatchObject({ status: 403 });
  });
});
