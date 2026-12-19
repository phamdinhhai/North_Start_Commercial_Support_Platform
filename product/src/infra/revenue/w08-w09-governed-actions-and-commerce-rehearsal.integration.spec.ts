import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ManualAdapter } from '../../adapters/manual/manual-adapter';
import { PilotLoopService } from '../../application/pilot/pilot-loop.service';
import { GovernedActionService } from '../../application/governed-action/governed-action.service';
import { PancakePosDestinationBridge } from '../../application/integration/pancake-pos-destination.bridge';
import { PgActionStore } from '../governed-action/pg-action.store';
import { createHmacContentDigester, InMemoryWorkspaceKeyring } from '../../ports/content-digester';
import { createCapabilityCatalog } from '../../domain/governed-action/capability-catalog';
import { PgMembershipStore } from '../membership/pg-membership.store';
import { PgNativeCrmStore } from '../crm/pg-native-crm.store';
import { PgPosOrderObservationStore } from '../crm/pg-pos-order-observation.store';
import { PgSourceIntegrationStore } from '../source-integration/pg-source-integration.store';
import { PgConnectorCheckpointStore } from '../sync/pg-connector-checkpoint.store';
import { Migrator, loadMigrations } from '../postgres/migrator';
import { PgPilotStore } from '../postgres/pg-pilot.store';
import { PostgresService } from '../postgres/postgres.service';
import { PgRevenueContinuityStore } from './pg-revenue-continuity.store';

const suite = process.env.TEST_DATABASE_URL ? describe : describe.skip;

suite('W08-06 Governed Action Approval Safety & W09-02/W09-03/W09-04/W09-05 Finance/Fulfillment/Golden Journeys (PG16)', () => {
  let db: PostgresService;
  let revenueStore: PgRevenueContinuityStore;
  let crmStore: PgNativeCrmStore;
  let posBridge: PancakePosDestinationBridge;
  let sourceStore: PgSourceIntegrationStore;
  let pilotLoop: PilotLoopService;

  beforeAll(async () => {
    db = new PostgresService({ connectionString: process.env.TEST_DATABASE_URL, max: 6 });
    await new Migrator(db, loadMigrations()).up();
    revenueStore = new PgRevenueContinuityStore(db);
    crmStore = new PgNativeCrmStore(db);
    posBridge = new PancakePosDestinationBridge(new PgPosOrderObservationStore(db), new PgConnectorCheckpointStore(db));
    sourceStore = new PgSourceIntegrationStore(db);
    pilotLoop = new PilotLoopService(new PgPilotStore(db), new ManualAdapter(), false);
  });

  afterAll(async () => {
    await db?.onModuleDestroy();
  });

  it('W08-06: blocks AI self-approval, rejects tampered argument/preview digest fail-closed, and prevents double-click duplicate execution on real PG16 PgActionStore', async () => {
    const ws = `ws-w0806-${randomUUID()}`;
    await db.query('INSERT INTO workspace (id, name) VALUES ($1, $1)', [ws]);
    const keyring = new InMemoryWorkspaceKeyring();
    keyring.rotate(ws, 'k-ga-1', randomBytes(32));
    const digester = createHmacContentDigester(keyring);
    const store = new PgActionStore(db);
    let executorCalls = 0;

    const catalog = createCapabilityCatalog([
      {
        id: 'crm.followup.schedule',
        family: 'crm_internal',
        description: 'Schedule internal CRM follow-up task',
        riskClass: 'LOW',
        impact: ['external_record'],
        consequential: false,
        reversibility: 'COMPENSATION_ONLY',
        constraintKind: 'none',
        resourceType: 'lead',
        arguments: { draftRef: { kind: 'ref' } },
        enabledByDefault: false,
      },
    ]);

    const leadId = randomUUID();
    const ceId = randomUUID();
    const svc = new GovernedActionService({
      store,
      catalog,
      digester,
      policy: {
        constraintsFor: async () => ({ protectedAccountIds: [], approvalTtlMs: 300_000 }),
        mayPropose: async () => ({ allowed: true }),
        mayApprove: async (actor) => (actor.kind === 'human' ? { allowed: true } : { allowed: false, reason: 'AI_CANNOT_APPROVE' }),
        mayTriggerExecution: async (actor) => (actor.kind === 'human' ? { allowed: true } : { allowed: false, reason: 'HUMAN_REQUIRED' }),
        mayRead: async () => ({ allowed: true }),
        mayHousekeep: async () => ({ allowed: true }),
        mayAccessLead: async () => ({ allowed: true }),
        mayOperateKillSwitch: async () => ({ allowed: true }),
      },
      actors: {
        resolve: async (principal) => ({ id: principal.id, workspaceId: principal.workspaceId, kind: principal.id === 'ai-agent' ? 'ai' : 'human' }),
      },
      executor: {
        mode: 'synthetic',
        execute: async () => {
          executorCalls += 1;
          return { status: 'APPLIED', providerReference: `exec-${executorCalls}` };
        },
      },
      verifier: {
        readCurrentState: async () => ({ status: 'OBSERVED', value: { state: 'ready' }, synthetic: true }),
        readback: async () => ({ observation: 'EXECUTED', evidence: { state: 'scheduled' }, observedAt: new Date().toISOString(), reason: 'Synthetic readback verified' }),
      },
      killSwitch: { status: async () => ({ engaged: false }) },
      enablement: { isEnabled: async () => true },
      commercialEvents: {
        find: async () => ({
          id: ceId, workspaceId: ws, leadId,
          acquisitionMode: 'inferred', assertionStatus: 'draft', policyCheck: 'approved',
          evidencePointers: ['ev-ce-1'],
        }),
      },
      assertions: { emit: async () => undefined },
      outcomeAssertionsEnabled: false,
    });

    const aiPrincipal = { workspaceId: ws, id: 'ai-agent' };
    const managerPrincipal = { workspaceId: ws, id: 'mgr-1' };

    const proposed = await svc.propose(aiPrincipal, {
      requestKey: `req-${randomUUID()}`,
      capabilityId: 'crm.followup.schedule',
      target: { provider: 'native_crm', accountId: 'acct-crm-1', resourceType: 'lead', resourceId: leadId },
      arguments: { draftRef: 'draft-ielts-01' },
      rationale: 'Customer requested evening callback',
      leadId,
      commercialEventRef: ceId,
    });

    const previewed = await svc.preview(managerPrincipal, proposed.id);

    // 1. AI actor CANNOT self-approve
    await expect(svc.authorize(aiPrincipal, proposed.id, {
      reviewedArgumentDigest: previewed.argumentDigest,
      reviewedPreviewDigest: previewed.preview!.previewDigest,
      reason: 'AI self approve attempt',
    })).rejects.toThrow();

    // 2. Stale / tampered argument digest MUST be rejected fail-closed!
    await expect(svc.authorize(managerPrincipal, proposed.id, {
      reviewedArgumentDigest: 'tampered-digest-mismatch',
      reviewedPreviewDigest: previewed.preview!.previewDigest,
      reason: 'Tampered digest',
    })).rejects.toThrow();

    // 3. Valid human approval succeeds
    await svc.authorize(managerPrincipal, proposed.id, {
      reviewedArgumentDigest: previewed.argumentDigest,
      reviewedPreviewDigest: previewed.preview!.previewDigest,
      reason: 'Approved after review',
    });

    // 4. First execute runs once; second double-click/replay MUST NOT re-execute!
    const first = await svc.execute(managerPrincipal, proposed.id);
    expect(first.state).toBe('SUCCEEDED_VERIFIED');
    expect(executorCalls).toBe(1);
    await expect(svc.execute(managerPrincipal, proposed.id)).rejects.toThrow();
    expect(executorCalls).toBe(1);
  });

  it('W09-02, W09-03, W09-04 & W09-05: runs Finance W2 exact payment/refund conservation, Fulfillment W3 POS observation/cancel rollback, and same-name multi-opportunity Golden Journey on PG16', async () => {
    const ws = `ws-w09-${randomUUID()}`;
    await db.query('INSERT INTO workspace (id, name) VALUES ($1, $1)', [ws]);
    const adminGrant = await new PgMembershipStore(db).grant({ workspaceId: ws, issuer: 'https://fixture.invalid', subject: `adm-${randomUUID()}`, baseRole: 'admin' });
    const adminCtx = { workspaceId: ws, userId: adminGrant.userId, role: 'admin' as const, isDemo: false };
    const salesActor = 'u-sales-w09';
    const managerActor = 'u-mgr-w09';

    // Two distinct Customers with the SAME display name (I-06: never auto-merged!)
    const custA = await crmStore.createCustomer({ workspaceId: ws, displayName: 'Tran Minh Anh', notes: null, customFields: { branch: 'HN' }, contactPoints: [], actorId: salesActor });
    const custB = await crmStore.createCustomer({ workspaceId: ws, displayName: 'Tran Minh Anh', notes: null, customFields: { branch: 'HCM' }, contactPoints: [], actorId: salesActor });
    expect(custA.customer.id).not.toBe(custB.customer.id);

    // Legitimate multiple opportunities (2 Leads) for Customer A (I-01)
    const lead1 = (await pilotLoop.ingestScenario({
      workspaceId: ws, ownerUserId: salesActor, displayName: 'Tran Minh Anh — IELTS',
      utterance: 'Dang ky khoa IELTS 6.5', speaker: 'customer', connection: 'crm-manual',
      externalRecordId: randomUUID(), isSynthetic: true,
    })).lead.id;
    const lead2 = (await pilotLoop.ingestScenario({
      workspaceId: ws, ownerUserId: salesActor, displayName: 'Tran Minh Anh — SAT',
      utterance: 'Hoi them khoa SAT', speaker: 'customer', connection: 'crm-manual',
      externalRecordId: randomUUID(), isSynthetic: true,
    })).lead.id;
    await crmStore.linkCustomerLead({ workspaceId: ws, customerId: custA.customer.id, leadId: lead1, actorId: salesActor, reason: 'Primary IELTS inquiry', evidenceRef: 'ev-1' });
    await crmStore.linkCustomerLead({ workspaceId: ws, customerId: custA.customer.id, leadId: lead2, actorId: salesActor, reason: 'Second SAT inquiry', evidenceRef: 'ev-2' });

    const deal1 = await crmStore.createDeal({
      workspaceId: ws, leadId: lead1, customerId: custA.customer.id, productId: null,
      pipelineId: 'edu-admissions-default', stageKey: 'proposal_sent', title: 'IELTS Intensive Deal',
      expectedValueMinor: 12_500_000, currency: 'VND', customFieldValues: {}, actorId: salesActor,
    });

    // W09-02 Finance W2 synthetic rehearsal: Order -> Claimed Payment -> Corroborate (12.5M) -> Corroborated Partial Refund (2.5M) => exact net 10.0M VND!
    const order = await revenueStore.createOrder({
      workspaceId: ws, leadId: lead1, dealId: deal1.id, customerId: custA.customer.id,
      externalOrderRef: null, sourceSystem: 'native_crm', grossAmountMinor: 12_500_000, currency: 'VND',
      notes: 'W2 synthetic rehearsal', actorId: salesActor,
    });
    const payRec = await revenueStore.recordPaymentEvidence({
      workspaceId: ws, orderId: order.id, entryKind: 'payment', amountMinor: 12_500_000, currency: 'VND',
      paymentMethod: 'bank_transfer', evidenceRef: 'SYN-BANK-001', occurredAt: '2026-12-18T08:00:00.000Z', actorId: salesActor,
    });
    const corrPay = await revenueStore.corroboratePaymentEvidence({
      workspaceId: ws, paymentId: payRec.payment.id, evidenceRef: 'SYN-STMT-001', note: 'Treasury verified', windowDays: 30, actorId: managerActor,
    });
    expect(corrPay.order.verifiedRevenueMinor).toBe(12_500_000);
    const refundRec = await revenueStore.recordPaymentEvidence({
      workspaceId: ws, orderId: order.id, entryKind: 'refund', amountMinor: 2_500_000, currency: 'VND',
      paymentMethod: 'bank_transfer', evidenceRef: 'SYN-REFUND-001', occurredAt: '2026-12-18T10:00:00.000Z', actorId: salesActor,
    });
    const corrRefund = await revenueStore.corroboratePaymentEvidence({
      workspaceId: ws, paymentId: refundRec.payment.id, evidenceRef: 'SYN-REFUND-STMT-001', note: 'Partial schedule rebate', windowDays: 30, actorId: managerActor,
    });
    expect(corrRefund.order.verifiedRevenueMinor).toBe(10_000_000);
    expect(corrRefund.order.orderStatus).toBe('partially_paid');

    // W09-03 Fulfillment W3 synthetic rehearsal: POS SKU observation -> return/cancel state transition (zero external dispatch, verified_revenue_mutated=false)
    const posConn = await sourceStore.createConnection(adminCtx, { provider: 'pancake', route: 'pancake-pos-api', pageId: 'shop-w3-9001' });
    const posInit = await posBridge.persistOrderBatch({
      actor: adminCtx, connection: posConn, connectorId: 'pancake-pos-api', shopId: 'shop-w3-9001', executionMode: 'synthetic',
      orders: [{ id: 'POS-W3-001', status_name: 'confirmed', total_price: 12_500_000, currency: 'VND', customer_id: 'pos-c1', customer_name: 'Tran Minh Anh', line_items: [{ sku: 'SKU-IELTS-48', product_name: 'IELTS Intensive', quantity: 1, unit_price: 12_500_000 }], updated_at: '2026-12-18T08:05:00.000Z' }],
      customersCount: 1, syncedAt: '2026-12-18T08:06:00.000Z',
    });
    expect(posInit.recordsPersisted).toBe(1);
    const posReturn = await posBridge.persistOrderBatch({
      actor: adminCtx, connection: posConn, connectorId: 'pancake-pos-api', shopId: 'shop-w3-9001', executionMode: 'synthetic',
      orders: [{ id: 'POS-W3-001', status_name: 'returned', total_price: 12_500_000, currency: 'VND', customer_id: 'pos-c1', customer_name: 'Tran Minh Anh', line_items: [{ sku: 'SKU-IELTS-48', product_name: 'IELTS Intensive', quantity: 1, unit_price: 12_500_000 }], updated_at: '2026-12-18T10:05:00.000Z' }],
      customersCount: 1, syncedAt: '2026-12-18T10:06:00.000Z',
    });
    expect(posReturn.recordsPersisted).toBe(1);
    // Verify persisted POS order status readback in PG16 & that POS observation never mutates CRM verifiedRevenueMinor
    const persistedPos = await new PgPosOrderObservationStore(db).listOrders(ws, { limit: 10 });
    expect(persistedPos.find((p) => p.externalOrderId === 'POS-W3-001')?.orderStatus).toBe('returned');
    const afterPos = await revenueStore.getOrder(ws, order.id);
    expect(afterPos?.verifiedRevenueMinor).toBe(10_000_000);
  });
});
