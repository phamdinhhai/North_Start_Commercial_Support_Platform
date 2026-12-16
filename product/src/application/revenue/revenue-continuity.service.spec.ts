import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { ManualAdapter } from '../../adapters/manual/manual-adapter';
import {
  ATTRIBUTION_MODEL_VERSION,
  CHANNEL_NOT_OBSERVED_REASON,
  PAYMENT_NOT_CORROBORATED_REASON,
  VERIFIED_REVENUE_RULE,
} from '../../domain/revenue/revenue.types';
import { AuditStore } from '../../infra/audit/audit-store';
import { InMemoryNativeCrmStore } from '../../infra/crm/in-memory-native-crm.store';
import { InMemoryPilotStore } from '../../infra/pilot/in-memory-pilot.store';
import { RbacService } from '../../infra/rbac/rbac.service';
import { InMemoryRevenueContinuityStore } from '../../infra/revenue/in-memory-revenue-continuity.store';
import type { AuthContext } from '../../ports/auth';
import { RevenueContinuityError } from '../../ports/revenue-continuity';
import { PilotLoopService } from '../pilot/pilot-loop.service';
import { RevenueContinuityService } from './revenue-continuity.service';

const ADMIN: AuthContext = { workspaceId: 'ws-rev', userId: 'u-admin', role: 'admin', isDemo: false };
const MANAGER: AuthContext = { workspaceId: 'ws-rev', userId: 'u-manager', role: 'manager', isDemo: false };
const SALES_1: AuthContext = { workspaceId: 'ws-rev', userId: 'u-sales-1', role: 'sales', isDemo: false };
const SALES_2: AuthContext = { workspaceId: 'ws-rev', userId: 'u-sales-2', role: 'sales', isDemo: false };
const VIEWER: AuthContext = { workspaceId: 'ws-rev', userId: 'u-viewer', role: 'viewer', isDemo: false };
const OTHER_WS_ADMIN: AuthContext = { workspaceId: 'ws-other', userId: 'u-other', role: 'admin', isDemo: false };

function makeHarness(crm?: InMemoryNativeCrmStore) {
  const store = new InMemoryRevenueContinuityStore(crm);
  const pilotLoop = new PilotLoopService(
    new InMemoryPilotStore(new AuditStore()),
    new ManualAdapter(),
    false,
  );
  const service = new RevenueContinuityService(store, pilotLoop, new RbacService());
  return { store, pilotLoop, service };
}

async function seedLead(pilotLoop: PilotLoopService, workspaceId: string, ownerUserId: string, name: string) {
  return pilotLoop.ingestScenario({
    workspaceId,
    ownerUserId,
    displayName: name,
    utterance: 'Cho mình đăng ký khóa học',
    speaker: 'customer',
    connection: 'crm-pancake',
    externalRecordId: `ext-${randomUUID()}`,
    isSynthetic: false,
  });
}

describe('RevenueContinuityService (ADR-008, I-05, I-08, I-09)', () => {
  it('admits the currently linked customer and rejects an unrelated customer in memory mode', async () => {
    const crm = new InMemoryNativeCrmStore();
    const { store, pilotLoop, service } = makeHarness(crm);
    const { workspaceId, userId: actorId } = SALES_1;
    const leadId = (await seedLead(pilotLoop, workspaceId, actorId, 'Order association lead')).lead.id;
    const { customer } = await crm.createCustomer({
      workspaceId, actorId, displayName: 'Order association customer',
      notes: null, customFields: {}, contactPoints: [],
    });
    const order = { leadId, customerId: customer.id, grossAmountMinor: 1000 };
    await expect(service.createOrder(SALES_1, order)).rejects.toMatchObject({ code: 'INPUT_INVALID', status: 400 });
    expect(await store.listOrders(workspaceId, { leadId })).toHaveLength(0);
    expect(store.getAuditLog()).toHaveLength(0);
    await crm.linkCustomerLead({
      workspaceId, leadId, customerId: customer.id, actorId, reason: 'Verified relationship', evidenceRef: 'fixture',
    });
    await expect(service.createOrder(SALES_1, order)).resolves.toMatchObject({
      order: { leadId, customerId: customer.id, verifiedRevenueStatus: 'UNKNOWN' },
    });
  });

  it('I-08 & ADR-008: claimed payments never become verified revenue; corroboration emits versioned attribution and keeps VND/USD separate', async () => {
    const { store, pilotLoop, service } = makeHarness();
    const leadVnd = await seedLead(pilotLoop, 'ws-rev', SALES_1.userId, 'Học viên VND');
    const leadUsd = await seedLead(pilotLoop, 'ws-rev', SALES_1.userId, 'Học viên USD');
    store.setLeadSourceChannel('ws-rev', leadVnd.lead.id, 'pancake');

    // 1. Create VND order -> verifiedRevenueMinor = 0, UNKNOWN
    const { order: vndOrder } = await service.createOrder(SALES_1, {
      leadId: leadVnd.lead.id,
      grossAmountMinor: 5_800_000,
      currency: 'VND',
      sourceSystem: 'native_crm',
    });
    expect(vndOrder.verifiedRevenueMinor).toBe(0);
    expect(vndOrder.verifiedRevenueStatus).toBe('UNKNOWN');
    expect(vndOrder.unknownReason).toBe(PAYMENT_NOT_CORROBORATED_REASON);

    // 2. Record claimed payment -> claimedNetMinor increases, verifiedRevenueMinor stays 0!
    const recordedVnd = await service.recordPaymentEvidence(SALES_1, vndOrder.id, {
      entryKind: 'payment',
      amountMinor: 3_000_000,
      currency: 'VND',
      paymentMethod: 'bank_transfer',
      evidenceRef: 'vcb-slip-001',
    });
    expect(recordedVnd.payment.verificationStatus).toBe('claimed');
    expect(recordedVnd.order.claimedNetMinor).toBe(3_000_000);
    expect(recordedVnd.order.verifiedRevenueMinor).toBe(0);
    expect(recordedVnd.order.verifiedRevenueStatus).toBe('UNKNOWN');

    // 3. Manager corroborates partial payment -> partially_paid + ADR-008 attribution record
    const corr1 = await service.corroboratePaymentEvidence(MANAGER, recordedVnd.payment.id, {
      evidenceRef: 'vcb-statement-2026-12-01-row-14',
      note: 'Matched bank statement',
      windowDays: 30,
    });
    expect(corr1.payment.verificationStatus).toBe('corroborated');
    expect(corr1.payment.verifiedBy).toBe(MANAGER.userId);
    expect(corr1.order.orderStatus).toBe('partially_paid');
    expect(corr1.order.verifiedRevenueMinor).toBe(3_000_000);
    expect(corr1.order.verifiedRevenueStatus).toBe('CORROBORATED');
    expect(corr1.attribution).toMatchObject({
      modelVersion: ATTRIBUTION_MODEL_VERSION,
      lastQualifyingChannel: 'pancake',
      firstTouchChannel: 'pancake',
      corroboratedRevenueMinor: 3_000_000,
      currency: 'VND',
      status: 'attributed',
      unknownReason: null,
    });

    // 4. Create USD order with claimed payment (uncorroborated) + no channel extension
    const { order: usdOrder } = await service.createOrder(ADMIN, {
      leadId: leadUsd.lead.id,
      grossAmountMinor: 40_000,
      currency: 'USD',
    });
    const recordedUsd = await service.recordPaymentEvidence(ADMIN, usdOrder.id, {
      entryKind: 'payment',
      amountMinor: 40_000,
      currency: 'USD',
      paymentMethod: 'card',
      evidenceRef: 'stripe-claim-1',
    });
    expect(recordedUsd.order.verifiedRevenueMinor).toBe(0);

    // 5. Revenue intelligence groups VND and USD separately and never sums them
    const intel = await service.getRevenueIntelligence(MANAGER, { window: '30d' });
    expect(intel.modelVersion).toBe(ATTRIBUTION_MODEL_VERSION);
    expect(intel.disclosures).toEqual({
      completeness: 'UNKNOWN',
      revenueRule: VERIFIED_REVENUE_RULE,
      mixedCurrencySummed: false,
    });
    expect(intel.currencyTotals).toEqual([
      {
        currency: 'USD',
        grossOrdersMinor: 40_000,
        claimedPaymentsMinor: 40_000,
        verifiedRevenueMinor: 0,
        refundedMinor: 0,
        corroboratedOrdersCount: 0,
        uncorroboratedOrdersCount: 1,
      },
      {
        currency: 'VND',
        grossOrdersMinor: 5_800_000,
        claimedPaymentsMinor: 0,
        verifiedRevenueMinor: 3_000_000,
        refundedMinor: 0,
        corroboratedOrdersCount: 1,
        uncorroboratedOrdersCount: 0,
      },
    ]);

    // Corroborate USD order with unknown channel -> emits status: 'unknown' attribution
    const corrUsd = await service.corroboratePaymentEvidence(ADMIN, recordedUsd.payment.id, {
      evidenceRef: 'stripe-settlement-1',
    });
    expect(corrUsd.order.orderStatus).toBe('paid');
    expect(corrUsd.attribution).toMatchObject({
      lastQualifyingChannel: 'unknown',
      firstTouchChannel: 'unknown',
      status: 'unknown',
      unknownReason: CHANNEL_NOT_OBSERVED_REASON,
    });
  });

  it('I-05: append-only refunds reduce net verified revenue without deleting original payment rows and append new attribution records', async () => {
    const { store, pilotLoop, service } = makeHarness();
    const lead = await seedLead(pilotLoop, 'ws-rev', SALES_1.userId, 'Học viên Refund');
    store.setLeadSourceChannel('ws-rev', lead.lead.id, 'zalo');

    const { order } = await service.createOrder(SALES_1, {
      leadId: lead.lead.id,
      grossAmountMinor: 5_000_000,
      currency: 'VND',
    });

    const pay = await service.recordPaymentEvidence(SALES_1, order.id, {
      entryKind: 'payment',
      amountMinor: 5_000_000,
      currency: 'VND',
      paymentMethod: 'bank_transfer',
      evidenceRef: 'tx-pay-1',
    });
    await service.corroboratePaymentEvidence(ADMIN, pay.payment.id, {
      evidenceRef: 'stmt-pay-1',
    });

    // Double corroboration must fail cleanly with 409
    await expect(
      service.corroboratePaymentEvidence(ADMIN, pay.payment.id, { evidenceRef: 'stmt-dup' }),
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof RevenueContinuityError && err.status === 409,
    );

    // Record separate refund row (claimed first -> does not alter verified revenue yet)
    const refund = await service.recordPaymentEvidence(SALES_1, order.id, {
      entryKind: 'refund',
      amountMinor: 5_000_000,
      currency: 'VND',
      paymentMethod: 'bank_transfer',
      evidenceRef: 'tx-refund-1',
    });
    expect(refund.order.payments).toHaveLength(2);
    expect(refund.order.verifiedRevenueMinor).toBe(5_000_000);

    // Corroborate refund -> net verified revenue drops to 0, status becomes 'refunded', both rows preserved!
    const corrRefund = await service.corroboratePaymentEvidence(MANAGER, refund.payment.id, {
      evidenceRef: 'stmt-refund-1',
      note: 'Learner withdrew before cohort start',
    });
    expect(corrRefund.order.payments).toHaveLength(2);
    expect(corrRefund.order.verifiedRevenueMinor).toBe(0);
    expect(corrRefund.order.orderStatus).toBe('refunded');

    // Append-only attribution history contains BOTH snapshots
    const history = await store.listAttributionRecords('ws-rev', order.id);
    expect(history).toHaveLength(2);
    expect(history[0]?.corroboratedRevenueMinor).toBe(5_000_000);
    expect(history[1]?.corroboratedRevenueMinor).toBe(0);
  });

  it('I-09: enforces lead-scoped RBAC for sales/viewer and restricts corroboration & intelligence to admin/manager', async () => {
    const { pilotLoop, service } = makeHarness();
    const lead1 = await seedLead(pilotLoop, 'ws-rev', SALES_1.userId, 'Lead Sales 1');
    const lead2 = await seedLead(pilotLoop, 'ws-rev', SALES_2.userId, 'Lead Sales 2');

    const { order: order1 } = await service.createOrder(SALES_1, {
      leadId: lead1.lead.id,
      grossAmountMinor: 4_500_000,
      currency: 'VND',
    });
    await service.createOrder(SALES_2, {
      leadId: lead2.lead.id,
      grossAmountMinor: 6_000_000,
      currency: 'VND',
    });

    // Unauthenticated rejected with 401
    await expect(service.listOrders(null)).rejects.toSatisfy(
      (err: unknown) => err instanceof RevenueContinuityError && err.status === 401,
    );

    // Sales-1 sees only their own lead's order; Admin sees both
    const sales1List = await service.listOrders(SALES_1);
    expect(sales1List.items.map((o) => o.id)).toEqual([order1.id]);
    const adminList = await service.listOrders(ADMIN);
    expect(adminList.items).toHaveLength(2);

    // Sales-2 blocked (403) from creating order or recording payment on Sales-1's lead/order
    await expect(
      service.createOrder(SALES_2, { leadId: lead1.lead.id, grossAmountMinor: 1000 }),
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof RevenueContinuityError && err.status === 403,
    );
    await expect(
      service.recordPaymentEvidence(SALES_2, order1.id, {
        entryKind: 'payment',
        amountMinor: 1000,
        currency: 'VND',
        paymentMethod: 'cash',
        evidenceRef: 'receipt-x',
      }),
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof RevenueContinuityError && err.status === 403,
    );

    // Cross-workspace admin gets 404 (never leaks existence)
    await expect(service.listOrders(OTHER_WS_ADMIN, { leadId: lead1.lead.id })).rejects.toSatisfy(
      (err: unknown) => err instanceof RevenueContinuityError && err.status === 404,
    );
    await expect(
      service.recordPaymentEvidence(OTHER_WS_ADMIN, order1.id, {
        entryKind: 'payment',
        amountMinor: 1000,
        currency: 'VND',
        paymentMethod: 'cash',
        evidenceRef: 'receipt-x',
      }),
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof RevenueContinuityError && err.status === 404,
    );

    // Viewer blocked from creating orders
    await expect(
      service.createOrder(VIEWER, { leadId: lead1.lead.id, grossAmountMinor: 1000 }),
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof RevenueContinuityError && err.status === 403,
    );

    // Sales & viewer blocked (403) from corroboration and revenue intelligence
    const pay = await service.recordPaymentEvidence(SALES_1, order1.id, {
      entryKind: 'payment',
      amountMinor: 1_000_000,
      currency: 'VND',
      paymentMethod: 'cash',
      evidenceRef: 'cash-001',
    });
    await expect(
      service.corroboratePaymentEvidence(SALES_1, pay.payment.id, { evidenceRef: 'self-approve' }),
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof RevenueContinuityError && err.status === 403,
    );
    await expect(
      service.corroboratePaymentEvidence(VIEWER, pay.payment.id, { evidenceRef: 'viewer-approve' }),
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof RevenueContinuityError && err.status === 403,
    );
    await expect(service.getRevenueIntelligence(SALES_1)).rejects.toSatisfy(
      (err: unknown) => err instanceof RevenueContinuityError && err.status === 403,
    );
    await expect(service.getRevenueIntelligence(VIEWER)).rejects.toSatisfy(
      (err: unknown) => err instanceof RevenueContinuityError && err.status === 403,
    );
  });

  it('rejects currency mismatch between payment evidence and parent order with 400', async () => {
    const { pilotLoop, service } = makeHarness();
    const lead = await seedLead(pilotLoop, 'ws-rev', ADMIN.userId, 'Currency Lead');
    const { order } = await service.createOrder(ADMIN, {
      leadId: lead.lead.id,
      grossAmountMinor: 5_000_000,
      currency: 'VND',
    });

    await expect(
      service.recordPaymentEvidence(ADMIN, order.id, {
        entryKind: 'payment',
        amountMinor: 200,
        currency: 'USD',
        paymentMethod: 'card',
        evidenceRef: 'usd-tx',
      }),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof RevenueContinuityError &&
        err.status === 400 &&
        err.code === 'CURRENCY_MISMATCH',
    );
  });
});
