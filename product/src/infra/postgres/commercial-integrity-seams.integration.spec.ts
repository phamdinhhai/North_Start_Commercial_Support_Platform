import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import type { LeadId } from '../../domain/lead/lead';
import { PostgresService } from './postgres.service';
import { Migrator, loadMigrations } from './migrator';
import { ManualAdapter } from '../../adapters/manual/manual-adapter';
import { PgPilotStore } from './pg-pilot.store';
import { PilotLoopService } from '../../application/pilot/pilot-loop.service';
import { RbacService } from '../rbac/rbac.service';
import { requirePilotLeadAccess } from '../../application/pilot/lead-access';
import { CommercialExecutionService } from '../../application/operations/commercial-execution.service';
import { PgCommercialExecutionStore } from '../operations/pg-commercial-execution.store';
import { attachPromotedCandidateLineage, queryAuthoritativeLeadReclaimContext } from '../operations/pg-lead-reclaim-context';
import { PgLifecycleSuppressionHook } from '../operations/pg-lifecycle-suppression.hook';
import { suppressNurtureOnCustomerReplyInTx } from '../attention/attention-receipt-intake-observer';
import { BusinessGovernanceService } from '../../application/governance/business-governance.service';
import { PgBusinessGovernanceStore, PgBusinessTargetResolver } from '../governance/pg-business-governance.store';
import { CustomerConsentAndScopeService } from '../../application/governance/customer-consent-and-scope.service';
import { CommercialDepthService } from '../../application/revenue/commercial-depth.service';
import { PgCommercialDepthStore } from '../revenue/pg-commercial-depth.store';
import { RevenueContinuityService } from '../../application/revenue/revenue-continuity.service';
import { createRevenueContinuityStore } from '../revenue/pg-revenue-continuity.store';
import { PgNativeCrmStore } from '../crm/pg-native-crm.store';
import { PgPricingApprovalGuard } from '../revenue/pg-pricing-approval.guard';
import { PostSaleAndMarketingService } from '../../application/revenue/post-sale-and-marketing.service';
import { PgPostSaleAndMarketingStore } from '../revenue/pg-post-sale-and-marketing.store';

const suite = process.env.TEST_DATABASE_URL ? describe : describe.skip;

suite('Commercial Integrity Seams 1-6 (PG16 fault injection, bypass tests & event suppression)', () => {
  let db: PostgresService;
  const ws = `ws-seams-${randomUUID()}`;
  const admin: AuthContext = { workspaceId: ws, userId: 'u-admin-1', role: 'admin', isDemo: false };
  const manager: AuthContext = { workspaceId: ws, userId: 'u-mgr-1', role: 'manager', isDemo: false };
  const sales1: AuthContext = { workspaceId: ws, userId: 'u-sales-1', role: 'sales', isDemo: false };
  const sales2: AuthContext = { workspaceId: ws, userId: 'u-sales-2', role: 'sales', isDemo: false };

  let pilotLoop: PilotLoopService;
  let rbac: RbacService;
  let suppression: PgLifecycleSuppressionHook;

  beforeAll(async () => {
    db = new PostgresService({ connectionString: process.env.TEST_DATABASE_URL, max: 6 });
    await new Migrator(db, loadMigrations()).up();
    await db.query('INSERT INTO workspace(id,name) VALUES($1,$1)', [ws]);
    const pilotStore = new PgPilotStore(db);
    pilotLoop = new PilotLoopService(pilotStore, new ManualAdapter(), false);
    rbac = new RbacService();
    suppression = new PgLifecycleSuppressionHook(db);
  }, 30_000);

  afterAll(async () => {
    await db?.onModuleDestroy();
  });

  it('Seam 1 & 2: preserves connected provenance & customer link and recovers idempotently across mid-promotion crashes', async () => {
    const custId = randomUUID();
    await db.query(
      `INSERT INTO crm_customer (id, workspace_id, display_name, display_name_search, custom_fields, created_by)
       VALUES ($1::uuid, $2, 'Khách Kết Nối Pancake', 'khach ket noi pancake', '{}'::jsonb, $3)`,
      [custId, ws, sales1.userId],
    );

    let failMode: 'before_lead' | 'after_lead_before_attach' | 'none' = 'before_lead';
    const execStore = new PgCommercialExecutionStore(db);
    const execSvc = new CommercialExecutionService({
      store: execStore,
      lifecycleSuppression: suppression,
      promoter: {
        async promoteToCanonicalLead(ctx, input) {
          if (failMode === 'before_lead') throw new Error('INJECTED_CRASH_BEFORE_LEAD_CREATE');
          const isConnected = input.sourceKind === 'conversation' || input.sourceKind === 'lead_form';
          const state = await pilotLoop.ingestScenario({
            workspaceId: ctx.workspaceId,
            ownerUserId: ctx.userId,
            displayName: input.displayName,
            utterance: input.utterance,
            speaker: 'customer',
            connection: isConnected ? 'connected-conversation' : 'manual',
            externalRecordId: `cand-promo:${input.candidateId}:${input.sourceRef}`,
            conversationSource: input.sourceRef,
            isSynthetic: false,
            acquisitionMode: isConnected ? 'automatic_observation' : 'imported_record',
            acquisitionSource: input.sourceKind === 'manual' ? 'manual' : 'system',
          });
          await attachPromotedCandidateLineage(db, ctx, {
            candidateId: input.candidateId,
            leadId: state.lead.id,
            customerId: input.customerId,
            sourceKind: input.sourceKind,
            sourceRef: input.sourceRef,
            productCode: input.productCode,
            intentClass: input.intentClass,
            evidenceRefs: input.evidenceRefs,
          });
          if (failMode === 'after_lead_before_attach') {
            throw new Error('INJECTED_CRASH_AFTER_LEAD_BEFORE_ATTACH');
          }
          return { leadId: state.lead.id };
        },
      },
      leadScope: {
        async assertLeadAccessible(ctx, leadId) {
          const state = await pilotLoop.get(leadId as LeadId);
          requirePilotLeadAccess(ctx, state, rbac);
          return queryAuthoritativeLeadReclaimContext(db, ctx.workspaceId, leadId, state!.lead.createdAt)
            .then((c) => ({ ownerUserId: state?.ownerUserId ?? null, ...c }));
        },
      },
    });

    const { candidate } = await execSvc.createCandidate(sales1, {
      sourceKind: 'conversation',
      sourceRef: 'pancake:page-01:conv-seam-01',
      customerId: custId,
      intentClass: 'sales_inquiry',
      productCode: 'IELTS-800',
      evidenceRefs: ['receipt-pk-001'],
    });

    // Crash #1: process dies after transitioning candidate status, before Lead creation
    await expect(execSvc.decideCandidate(sales1, candidate.id, {
      status: 'confirmed_new_lead', dispositionReason: 'Verified Pancake buyer',
    })).rejects.toThrow('INJECTED_CRASH_BEFORE_LEAD_CREATE');

    // Crash #2: Lead IS created in PG16, but process dies before attaching promoted_lead_id
    failMode = 'after_lead_before_attach';
    await expect(execSvc.decideCandidate(sales1, candidate.id, {
      status: 'confirmed_new_lead', dispositionReason: 'Verified Pancake buyer',
    })).rejects.toThrow('INJECTED_CRASH_AFTER_LEAD_BEFORE_ATTACH');

    // Recovery retry: MUST recover the EXACT SAME Lead without creating a duplicate!
    failMode = 'none';
    const recovered = await execSvc.decideCandidate(sales1, candidate.id, {
      status: 'confirmed_new_lead', dispositionReason: 'Verified Pancake buyer',
    });
    expect(recovered.recoveredFromCrash).toBe(true);
    expect(recovered.promotedLeadId).toBeTruthy();

    // Subsequent duplicate call after full attachment MUST fail 409
    await expect(execSvc.decideCandidate(manager, candidate.id, {
      status: 'confirmed_new_lead', dispositionReason: 'Late duplicate',
    })).rejects.toMatchObject({ code: 'CANDIDATE_ALREADY_DECIDED', status: 409 });

    // Verify zero orphaned Leads + connected acquisition provenance (NOT manual!) + canonical customer link
    const envRow = await db.query<{ acquisition_mode: string; acquisition_source: string; c: string }>(
      `SELECT acquisition_mode, acquisition_source, count(*) OVER ()::text AS c
         FROM commercial_envelope
        WHERE workspace_id=$1 AND external_record_id=$2`,
      [ws, `cand-promo:${candidate.id}:pancake:page-01:conv-seam-01`],
    );
    expect(Number(envRow.rows[0]?.c)).toBe(1);
    expect(envRow.rows[0]?.acquisition_mode).toBe('automatic_observation');
    expect(envRow.rows[0]?.acquisition_source).toBe('system');

    const linkRow = await db.query<{ c: string }>(
      `SELECT count(*)::text AS c FROM crm_customer_lead_link
        WHERE workspace_id=$1 AND customer_id=$2::uuid AND lead_id=$3::uuid AND action='link'`,
      [ws, custId, recovered.promotedLeadId],
    );
    expect(Number(linkRow.rows[0]?.c)).toBe(1);
  });

  it('Seam 3 & 4: uses authoritative commercial activity for reclaim, audits manager overrides, and enforces cross-surface ownership after reclaim/claim', async () => {
    const state = await pilotLoop.ingestScenario({
      workspaceId: ws, ownerUserId: sales1.userId, displayName: 'Lead Reclaim Seam',
      utterance: 'Hỏi học phí N3', speaker: 'customer', connection: 'connected-conversation',
      externalRecordId: `reclaim-${randomUUID()}`, isSynthetic: false,
      acquisitionMode: 'automatic_observation', acquisitionSource: 'system',
    });
    const leadId = state.lead.id;
    // Backdate lead.created_at by 10 days, then insert a fresh contact_attempt 1 hour ago
    await db.query(`UPDATE lead SET created_at = now() - interval '10 days' WHERE workspace_id=$1 AND id=$2::uuid`, [ws, leadId]);
    await db.query(
      `INSERT INTO pilot_contact_attempt (id, workspace_id, lead_id, channel, claimed_result, occurred_at, recorded_at, actor, follow_up_implication, reason, acquisition_mode, assertion_status)
       VALUES ($1::uuid, $2, $3::uuid, 'phone', 'reached', 'unknown', now() - interval '1 hour', $4, 'Send pricing', 'Recent call', 'claimed', 'claimed')`,
      [randomUUID(), ws, leadId, sales1.userId],
    );

    const execSvc = new CommercialExecutionService({
      store: new PgCommercialExecutionStore(db),
      lifecycleSuppression: suppression,
      promoter: { async promoteToCanonicalLead() { throw new Error('unused'); } },
      leadScope: {
        async assertLeadAccessible(ctx, lid) {
          const st = await pilotLoop.get(lid as LeadId);
          requirePilotLeadAccess(ctx, st, rbac);
          const live = await queryAuthoritativeLeadReclaimContext(db, ctx.workspaceId, lid, st!.lead.createdAt);
          return { ownerUserId: st?.ownerUserId ?? null, ...live };
        },
      },
    });

    // Must be PROTECTED because authoritative pilot_contact_attempt was 1h ago (NOT lead.created_at 10 days ago!)
    const preNurtureCtx = await queryAuthoritativeLeadReclaimContext(db, ws, leadId, state.lead.createdAt);
    expect(preNurtureCtx.lastActivitySource).toBe('pilot_contact_attempt');
    await expect(execSvc.reclaimLeadToPool(manager, leadId, {
      reason: 'Check reclaim with fresh contact attempt', inactivityThresholdHours: 24,
    })).rejects.toMatchObject({ code: 'LEAD_RECLAIM_PROTECTED', status: 409 });

    // Enroll active nurture -> then Manager forces override with structured reason code
    const nurture = await execSvc.enrollNurture(sales1, { leadId, disposition: 'nurture_active', frequencyCapPerWeek: 2 });
    const overridden = await execSvc.reclaimLeadToPool(manager, leadId, {
      reason: 'Rep went on urgent leave',
      forceManagerOverride: true,
      overrideReasonCode: 'sla_escalation',
    });
    expect(overridden.lastActivitySource).toBe('lead_nurture_enrollment');
    expect(overridden.overrideReasonCode).toBe('sla_escalation');
    expect(overridden.state.poolStatus).toBe('in_pool');

    // Ownership cleared -> sales1 loses canonical access & nurture is automatically paused!
    const afterReclaimLead = await pilotLoop.get(leadId as LeadId);
    expect(afterReclaimLead?.ownerUserId).toBeUndefined();
    expect(() => requirePilotLeadAccess(sales1, afterReclaimLead, rbac)).toThrow();
    const pausedNurture = await execSvc.listNurtureEnrollments(manager, { leadId });
    expect(pausedNurture.items.find((n) => n.id === nurture.enrollment.id)?.disposition).toBe('paused');

    // sales2 claims from pool -> sales2 gains canonical access, sales1 remains denied!
    await execSvc.claimLeadFromPool(sales2, leadId, { reason: 'Sales 2 claims from pool' });
    const afterClaimLead = await pilotLoop.get(leadId as LeadId);
    expect(afterClaimLead?.ownerUserId).toBe(sales2.userId);
    expect(() => requirePilotLeadAccess(sales2, afterClaimLead, rbac)).not.toThrow();
    expect(() => requirePilotLeadAccess(sales1, afterClaimLead, rbac)).toThrow();
  });

  it('Seam 5: enforces command-boundary sales discount caps & version-bound approval staleness on Quote and Order commands', async () => {
    const custId = randomUUID();
    const prodId = randomUUID();
    const dealId = randomUUID();
    const state = await pilotLoop.ingestScenario({
      workspaceId: ws, ownerUserId: sales1.userId, displayName: 'Khách Pricing Bypass',
      utterance: 'Đăng ký IELTS', speaker: 'customer', connection: 'manual',
      externalRecordId: `price-${randomUUID()}`, isSynthetic: false,
    });
    const leadId = state.lead.id;
    await db.query(
      `INSERT INTO crm_customer (id, workspace_id, display_name, display_name_search, custom_fields, created_by)
       VALUES ($1::uuid, $2, 'Khách Pricing Bypass', 'khach pricing bypass', '{}'::jsonb, $3)`,
      [custId, ws, sales1.userId],
    );
    await db.query(
      `INSERT INTO crm_customer_lead_link (workspace_id, customer_id, lead_id, action, reason, evidence_ref, actor_id)
       VALUES ($1, $2::uuid, $3::uuid, 'link', 'pricing test setup', 'ev-price-1', $4)`,
      [ws, custId, leadId, sales1.userId],
    );
    await db.query(
      `INSERT INTO crm_product_catalog (id, workspace_id, code, name, category, price_minor, currency, active, created_by)
       VALUES ($1::uuid, $2, 'IELTS-CAP', 'IELTS Cap Course', 'course', 10000000, 'VND', TRUE, $3)`,
      [prodId, ws, admin.userId],
    );
    await db.query(
      `INSERT INTO crm_pricing_policy (workspace_id, policy_code, display_name, policy_kind, eligible_segment, discount_pct, max_sales_discount_pct, allow_stacking, effective_from, active, created_by)
       VALUES ($1, 'CAP-5', 'Sales 5% cap', 'sales_discount_cap', 'all', 0, 5, FALSE, '2026-01-01T00:00:00Z', TRUE, $2)`,
      [ws, admin.userId],
    );
    await db.query(
      `INSERT INTO crm_deal (id, workspace_id, lead_id, customer_id, pipeline_id, stage_key, title, expected_value_minor, currency, sub_status_category, created_by)
       VALUES ($1::uuid, $2, $3::uuid, $4::uuid, 'general_sales', 'proposal_sent', 'IELTS Deal', 10000000, 'VND', 'active', $5)`,
      [dealId, ws, leadId, custId, sales1.userId],
    );

    const revSvc = new RevenueContinuityService(
      createRevenueContinuityStore(db, { PILOT_STORE_MODE: 'postgres', DATABASE_URL: process.env.TEST_DATABASE_URL }, new PgNativeCrmStore(db)),
      pilotLoop,
      rbac,
      () => new Date(),
      null,
      new PgPricingApprovalGuard(db),
      suppression,
    );
    const govSvc = new BusinessGovernanceService({
      store: new PgBusinessGovernanceStore(db),
      resolver: new PgBusinessTargetResolver(db),
      leadAccess: async () => undefined,
    });

    // Negative bypass #1: Sales tries to create a 15% discounted Quote directly without approval -> 403!
    await expect(revSvc.createQuote(sales1, {
      customerId: custId, leadId, dealId, currency: 'VND',
      lines: [{ productId: prodId, quantity: 1, discountMinor: 0 }],
      discountMinor: 1_500_000,
    })).rejects.toMatchObject({ code: 'DISCOUNT_APPROVAL_REQUIRED', status: 403 });

    // Negative bypass #2: Sales tries to create a 15% discounted Direct Order without approval -> 403!
    await expect(revSvc.createOrder(sales1, {
      customerId: custId, leadId, dealId, currency: 'VND',
      lines: [{ productId: prodId, quantity: 1, discountMinor: 0 }],
      discountMinor: 1_500_000,
    })).rejects.toMatchObject({ code: 'DISCOUNT_APPROVAL_REQUIRED', status: 403 });

    // Approved version-bound discount_exception -> Quote create + issue + convert succeed!
    const apReq = await govSvc.createApproval(sales1, {
      approvalKind: 'discount_exception', targetEntityType: 'crm_deal', targetEntityId: dealId,
      impactPreview: { requestedDiscountPct: 15 },
    });
    await govSvc.decideApproval(manager, apReq.approval.id, { decision: 'approve', reason: 'VIP scholarship approved' });

    const { quote } = await revSvc.createQuote(sales1, {
      customerId: custId, leadId, dealId, currency: 'VND',
      lines: [{ productId: prodId, quantity: 1, discountMinor: 0 }],
      discountMinor: 1_500_000,
    });
    expect(quote.totalMinor).toBe(8_500_000);

    // Negative bypass #3 (P2-2): Approved 15% exception MUST NOT allow a 25% discount on the unchanged deal -> 403!
    await expect(revSvc.createQuote(sales1, {
      customerId: custId, leadId, dealId, currency: 'VND',
      lines: [{ productId: prodId, quantity: 1, discountMinor: 0 }],
      discountMinor: 2_500_000,
    })).rejects.toMatchObject({ code: 'DISCOUNT_APPROVAL_REQUIRED', status: 403 });
    await revSvc.issueQuote(sales1, quote.id);
    await revSvc.acceptQuote(sales1, quote.id);
    const conv = await revSvc.convertQuoteToOrder(sales1, quote.id);
    expect(conv.order.grossAmountMinor).toBe(8_500_000);

    // Mutate the deal in PG16 after approval -> stale approval MUST be rejected with 409 DISCOUNT_APPROVAL_STALE!
    await db.query(`UPDATE crm_deal SET expected_value_minor = 12000000 WHERE workspace_id=$1 AND id=$2::uuid`, [ws, dealId]);
    await expect(revSvc.createQuote(sales1, {
      customerId: custId, leadId, dealId, currency: 'VND',
      lines: [{ productId: prodId, quantity: 1, discountMinor: 0 }],
      discountMinor: 1_500_000,
    })).rejects.toMatchObject({ code: 'DISCOUNT_APPROVAL_STALE', status: 409 });
  });

  it('Seam 6: event-driven nurture & retention suppression triggers automatically on Service Case, Consent Opt-Out, Verified Purchase, and Customer Reply', async () => {
    const makePair = async (label: string) => {
      const custId = randomUUID();
      await db.query(
        `INSERT INTO crm_customer (id, workspace_id, display_name, display_name_search, custom_fields, created_by)
         VALUES ($1::uuid, $2, $3, lower($3), '{}'::jsonb, $4)`,
        [custId, ws, label, sales1.userId],
      );
      const st = await pilotLoop.ingestScenario({
        workspaceId: ws, ownerUserId: sales1.userId, displayName: label, utterance: 'Need course',
        speaker: 'customer', connection: 'manual', externalRecordId: `ev-${randomUUID()}`, isSynthetic: false,
      });
      await db.query(
        `INSERT INTO crm_customer_lead_link (workspace_id, customer_id, lead_id, action, reason, evidence_ref, actor_id)
         VALUES ($1, $2::uuid, $3::uuid, 'link', 'event suppression test setup', 'ev-sup-1', $4)`,
        [ws, custId, st.lead.id, sales1.userId],
      );
      const execSvc = new CommercialExecutionService({
        store: new PgCommercialExecutionStore(db),
        promoter: { async promoteToCanonicalLead() { throw new Error('unused'); } },
        leadScope: { async assertLeadAccessible() { return { ownerUserId: sales1.userId, lastActivityAtIso: new Date().toISOString() }; } },
      });
      const postSvc = new PostSaleAndMarketingService(new PgPostSaleAndMarketingStore(db));
      const { enrollment } = await execSvc.enrollNurture(sales1, { leadId: st.lead.id, customerId: custId, disposition: 'nurture_active', frequencyCapPerWeek: 2 });
      const { schedule } = await postSvc.createRetentionSchedule(sales1, { customerId: custId, renewalDueAt: '2027-06-01T00:00:00.000Z', healthStatus: 'healthy' });
      expect(schedule.suppressedReason).toBeNull();
      return { custId, leadId: st.lead.id, enrollmentId: enrollment.id, scheduleId: schedule.id };
    };

    // 1. Service Case creation automatically suppresses existing nurture + retention!
    const p1 = await makePair('Cust ServiceCase Trigger');
    const depthSvc = new CommercialDepthService(new PgCommercialDepthStore(db), undefined, suppression);
    await depthSvc.createServiceCase(sales1, { customerId: p1.custId, title: 'Khiếu nại hóa đơn' });
    const n1 = await db.query<{ disposition: string }>(`SELECT disposition FROM lead_nurture_enrollment WHERE id=$1::uuid`, [p1.enrollmentId]);
    const r1 = await db.query<{ suppressed_reason: string | null }>(`SELECT suppressed_reason FROM crm_retention_schedule WHERE id=$1::uuid`, [p1.scheduleId]);
    expect(n1.rows[0]?.disposition).toBe('stopped_complaint');
    expect(r1.rows[0]?.suppressed_reason).toBe('OPEN_SERVICE_CASE_SUPPRESSES_SALES_PUSH');

    // 2. Consent opt-out automatically suppresses existing nurture + retention!
    const p2 = await makePair('Cust OptOut Trigger');
    const consentSvc = new CustomerConsentAndScopeService(db, suppression);
    await consentSvc.recordConsentPreference(sales1, { customerId: p2.custId, channel: 'all', purpose: 'marketing', status: 'opted_out', reason: 'Stop promos' });
    const n2 = await db.query<{ disposition: string }>(`SELECT disposition FROM lead_nurture_enrollment WHERE id=$1::uuid`, [p2.enrollmentId]);
    const r2 = await db.query<{ suppressed_reason: string | null }>(`SELECT suppressed_reason FROM crm_retention_schedule WHERE id=$1::uuid`, [p2.scheduleId]);
    expect(n2.rows[0]?.disposition).toBe('stopped_opt_out');
    expect(r2.rows[0]?.suppressed_reason).toBe('CUSTOMER_OPTED_OUT_SALES_MARKETING');

    // 3. Corroborated payment automatically stops active nurture as stopped_won!
    const p3 = await makePair('Cust Purchase Trigger');
    const revSvc = new RevenueContinuityService(
      createRevenueContinuityStore(db, { PILOT_STORE_MODE: 'postgres', DATABASE_URL: process.env.TEST_DATABASE_URL }, new PgNativeCrmStore(db)),
      pilotLoop, rbac, () => new Date(), null, null, suppression,
    );
    const { order } = await revSvc.createOrder(sales1, { customerId: p3.custId, leadId: p3.leadId, grossAmountMinor: 5_000_000, currency: 'VND' });
    const { payment } = await revSvc.recordPaymentEvidence(sales1, order.id, {
      entryKind: 'payment', amountMinor: 5_000_000, currency: 'VND', paymentMethod: 'bank_transfer',
      occurredAt: '2026-12-20T09:00:00.000Z', evidenceRef: 'bank-003',
    });
    await revSvc.corroboratePaymentEvidence(manager, payment.id, { note: 'Verified', evidenceRef: 'stmt-003' });
    const n3 = await db.query<{ disposition: string }>(`SELECT disposition FROM lead_nurture_enrollment WHERE id=$1::uuid`, [p3.enrollmentId]);
    expect(n3.rows[0]?.disposition).toBe('stopped_won');

    // 4. Live inbound customer-speaker receipt observer automatically stops active nurture as stopped_reply!
    const p4 = await makePair('Cust Reply Trigger');
    const stoppedByObserver = await db.withTransaction((tx) => suppressNurtureOnCustomerReplyInTx(tx, {
      ctx: sales1,
      connectionId: randomUUID(),
      sameEventRedelivery: false,
      observation: {
        schemaVersion: 1, provider: 'pancake', route: 'pancake-synthetic', accountId: 'page-1',
        synthetic: true, sourceAuthority: 'synthetic_fixture', completeness: 'UNKNOWN', verification: 'UNVERIFIED',
        receiptId: `rcpt-reply-${randomUUID()}`,
        native: { system: 'pancake', pageId: 'page-1', conversationId: `conv-${p4.leadId}`, messageId: `msg-${randomUUID()}`, eventId: null, revision: null },
        observedAt: '2026-12-20T09:10:00.000Z', occurredAt: '2026-12-20T09:10:00.000Z', lifecycle: 'upsert-observed',
        displayName: 'Cust Reply Trigger', rawPayload: { utterance: 'Tôi muốn đăng ký ngay', speaker: 'customer', original: {} },
      },
      receipt: {
        receiptId: 'rcpt-reply-1', connectionId: randomUUID(), leadId: p4.leadId, envelopeId: randomUUID(),
        disposition: 'stored', quarantineReason: null, verification: 'UNVERIFIED', completeness: 'UNKNOWN',
      },
    }));
    expect(stoppedByObserver).toBe(1);
    const n4 = await db.query<{ disposition: string }>(`SELECT disposition FROM lead_nurture_enrollment WHERE id=$1::uuid`, [p4.enrollmentId]);
    expect(n4.rows[0]?.disposition).toBe('stopped_reply');
  });
});
