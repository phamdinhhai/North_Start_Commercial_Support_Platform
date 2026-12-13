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
});
