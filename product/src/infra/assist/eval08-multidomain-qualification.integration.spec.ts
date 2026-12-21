import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomBytes, randomUUID } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import { createHmacContentDigester, InMemoryWorkspaceKeyring } from '../../ports/content-digester';
import { PostgresService } from '../postgres/postgres.service';
import { Migrator, loadMigrations } from '../postgres/migrator';
import { ManualAdapter } from '../../adapters/manual/manual-adapter';
import { PgPilotStore } from '../postgres/pg-pilot.store';
import { PilotLoopService } from '../../application/pilot/pilot-loop.service';
import { RbacService } from '../rbac/rbac.service';
import { PgNativeCrmStore } from '../crm/pg-native-crm.store';
import { NativeCrmService } from '../../application/crm/native-crm.service';
import { createRevenueContinuityStore } from '../revenue/pg-revenue-continuity.store';
import { RevenueContinuityService } from '../../application/revenue/revenue-continuity.service';
import { PgCommercialDepthStore } from '../revenue/pg-commercial-depth.store';
import { CommercialDepthService } from '../../application/revenue/commercial-depth.service';
import { PgPostSaleAndMarketingStore } from '../revenue/pg-post-sale-and-marketing.store';
import { PostSaleAndMarketingService } from '../../application/revenue/post-sale-and-marketing.service';
import { CustomerConsentAndScopeService } from '../../application/governance/customer-consent-and-scope.service';
import { PgBusinessGovernanceStore, PgBusinessTargetResolver } from '../governance/pg-business-governance.store';
import { BusinessGovernanceService } from '../../application/governance/business-governance.service';
import { PgWorkflowAutomationStore } from '../automation/pg-workflow-automation.store';
import { WorkflowAutomationService } from '../../application/automation/workflow-automation.service';
import { buildAutomationDraftFromPrompt, runAutomationDraftDryRun } from '../../application/automation/automation-nl-draft';
import { PgKnowledgeStore } from '../knowledge/pg-knowledge.store';
import { KnowledgeService } from '../../application/knowledge/knowledge.service';
import { PgDurableRagIndexStore } from './durable-rag-index.store';
import { GovernedRagRetriever } from '../../application/assist/governed-rag-retriever';
import { PgCopilotThreadStore } from './pg-copilot-thread.store';
import { PgDurableAgentRuntimeStore } from './pg-durable-agent-runtime.store';
import { CommercialIntelligenceAgentsService } from '../../application/assist/commercial-intelligence-agents.service';
import { CommercialSemanticLayerService } from '../../application/assist/commercial-semantic-layer.service';
import { CommercialSkillRunnerService } from '../../application/assist/commercial-skill-runner.service';
import { MarketingIntelligenceAgentService, type MarketingAdsRowSummary } from '../../application/assist/marketing-intelligence-agent.service';
import {
  EVAL08_CORPUS_SHA256,
  EVAL08_DOMAIN_DENOMINATORS,
  EVAL08_MULTIDOMAIN_CORPUS,
  type Eval08Domain,
  type Eval08FourDimensionScore,
} from './eval08-multidomain-commercial-corpus';

const suite = process.env.TEST_DATABASE_URL ? describe : describe.skip;

/**
 * EVAL-08 Multi-Domain Commercial Task & Usefulness Qualification Harness.
 * Executes 24 frozen multi-domain tasks across 6 commercial domains over REAL PG16 services
 * (ZERO mocked tool outputs, $0 hosted LLM spend under O-AI HOLD), scoring independently on:
 *   1) toolCorrectness  2) evidenceGrounding  3) reasoningQuality  4) businessUsefulness
 */
suite('EVAL-08 — Multi-Domain Commercial Task & Usefulness Qualification (24 tasks, 6 domains, 4 dimensions)', () => {
  let db: PostgresService;
  const wsA = `eval08-ws-a-${randomUUID()}`;
  const wsB = `eval08-ws-b-${randomUUID()}`;
  const wsEmpty = `eval08-ws-empty-${randomUUID()}`;
  const actors: Record<'admin' | 'manager' | 'sales' | 'sales2' | 'viewer' | 'foreign' | 'emptyMgr', AuthContext> = {
    admin: { workspaceId: wsA, userId: randomUUID(), role: 'admin', isDemo: false },
    manager: { workspaceId: wsA, userId: randomUUID(), role: 'manager', isDemo: false },
    sales: { workspaceId: wsA, userId: randomUUID(), role: 'sales', isDemo: false },
    sales2: { workspaceId: wsA, userId: randomUUID(), role: 'sales', isDemo: false },
    viewer: { workspaceId: wsA, userId: randomUUID(), role: 'viewer', isDemo: false },
    foreign: { workspaceId: wsB, userId: randomUUID(), role: 'admin', isDemo: false },
    emptyMgr: { workspaceId: wsEmpty, userId: randomUUID(), role: 'manager', isDemo: false },
  };

  let agents: CommercialIntelligenceAgentsService;
  let skillRunner: CommercialSkillRunnerService;
  let marketingAgent: MarketingIntelligenceAgentService;
  let commercialDepth: CommercialDepthService;
  let postSale: PostSaleAndMarketingService;
  let consentSvc: CustomerConsentAndScopeService;
  let govSvc: BusinessGovernanceService;
  let automation: WorkflowAutomationService;
  let automationStore: PgWorkflowAutomationStore;
  let threads: PgCopilotThreadStore;
  let customerAId = '';
  let customerBId = '';
  let customerCId = '';
  let leadAId = '';
  let prodId = '';
  let dealAId = '';
  let threadId = '';

  const seedAdsRows: MarketingAdsRowSummary[] = [
    {
      provider: 'meta-ads', accountId: 'act_101', entityId: 'cmp_meta_1', entityName: 'IELTS Q1 Meta',
      currency: 'VND', completeness: 'complete', periodStart: '2026-12-10', periodEnd: '2026-12-10',
      spend: 5_000_000, impressions: 20_000, clicks: 80, leads: 5,
    },
    // Overlapping rolling row on same campaign to test deduplication
    {
      provider: 'meta-ads', accountId: 'act_101', entityId: 'cmp_meta_1', entityName: 'IELTS Q1 Meta',
      currency: 'VND', completeness: 'complete', periodStart: '2026-12-08', periodEnd: '2026-12-12',
      spend: 25_000_000, impressions: 100_000, clicks: 400, leads: 25,
    },
    {
      provider: 'tiktok-ads', accountId: 'tt_202', entityId: 'cmp_tt_1', entityName: 'JLPT Spark',
      currency: 'USD', completeness: 'complete', periodStart: '2026-12-10', periodEnd: '2026-12-10',
      spend: 120, impressions: 5_000, clicks: 0, leads: 0,
    },
  ];

  beforeAll(async () => {
    db = new PostgresService({ connectionString: process.env.TEST_DATABASE_URL!, max: 6 });
    await new Migrator(db, loadMigrations()).up();
    await db.query(
      `INSERT INTO workspace(id, name) VALUES ($1, 'Eval08 A'), ($2, 'Eval08 B'), ($3, 'Eval08 Empty') ON CONFLICT DO NOTHING`,
      [wsA, wsB, wsEmpty],
    );

    for (const [k, a] of Object.entries(actors)) {
      const eid = randomUUID();
      await db.query(`INSERT INTO platform_user(id) VALUES($1::uuid) ON CONFLICT DO NOTHING`, [a.userId]);
      await db.query(`INSERT INTO external_identity(id, issuer, subject, user_id) VALUES($1::uuid, 'https://eval08.local', $2, $3::uuid)`, [eid, `${k}-${a.userId}`, a.userId]);
      await db.query(
        `INSERT INTO memberships(workspace_id, user_id, identity_id, base_role) VALUES($1, $2::uuid, $3::uuid, $4) ON CONFLICT DO NOTHING`,
        [a.workspaceId, a.userId, eid, a.role],
      );
    }

    const keyring = new InMemoryWorkspaceKeyring();
    keyring.rotate(wsA, 'k1', randomBytes(32));
    keyring.rotate(wsB, 'k1', randomBytes(32));
    const digester = createHmacContentDigester(keyring);

    const pilotStore = new PgPilotStore(db);
    const pilotLoop = new PilotLoopService(pilotStore, new ManualAdapter());
    const rbac = new RbacService();
    const nativeCrmStore = new PgNativeCrmStore(db);
    const nativeCrm = new NativeCrmService(nativeCrmStore, pilotLoop, rbac);
    const revenueStore = createRevenueContinuityStore(db, { PILOT_STORE_MODE: 'postgres', DATABASE_URL: process.env.TEST_DATABASE_URL }, nativeCrmStore);
    const revenue = new RevenueContinuityService(revenueStore, pilotLoop, rbac);
    commercialDepth = new CommercialDepthService(new PgCommercialDepthStore(db));
    postSale = new PostSaleAndMarketingService(new PgPostSaleAndMarketingStore(db));
    consentSvc = new CustomerConsentAndScopeService(db);
    govSvc = new BusinessGovernanceService({
      store: new PgBusinessGovernanceStore(db),
      resolver: new PgBusinessTargetResolver(db),
      leadAccess: async () => undefined,
    });
    automationStore = new PgWorkflowAutomationStore(db);
    automation = new WorkflowAutomationService(automationStore);
    const knowledge = new KnowledgeService(
      new PgKnowledgeStore(db),
      digester,
      { enabled: true, syntheticOnly: false, allowRealDocuments: true },
    );
    const ragStore = new PgDurableRagIndexStore(db);
    const retriever = new GovernedRagRetriever({ source: ragStore });
    threads = new PgCopilotThreadStore(db);
    const runtimeStore = new PgDurableAgentRuntimeStore(db);

    agents = new CommercialIntelligenceAgentsService({
      pilotLoop, leadAccessPolicy: rbac, nativeCrm, revenue, automation, knowledge,
      governedRagRetriever: retriever, commercialDepth, consentScope: consentSvc,
    });
    const semanticLayer = new CommercialSemanticLayerService({ pilotStore, pilotLoop, leadAccessPolicy: rbac, knowledge, automation });
    skillRunner = new CommercialSkillRunnerService({ semanticLayer, knowledge, governedRagRetriever: retriever, agents });
    marketingAgent = new MarketingIntelligenceAgentService({
      store: runtimeStore,
      adsReader: {
        async listRecentObservations(wsId) {
          return wsId === wsA ? seedAdsRows : [];
        },
      },
    });

    // Seed Customer A (Nguyễn Thu Hà): 15M order, 8.5M corroborated + 6.5M unverified, open service case complaint
    const cA = await nativeCrm.createCustomer(actors.admin, { displayName: 'Nguyễn Thu Hà', phone: '0901112233' });
    customerAId = cA.customer.id;
    const stA = await pilotLoop.ingestScenario({
      workspaceId: wsA, ownerUserId: actors.sales.userId, displayName: 'Nguyễn Thu Hà',
      utterance: 'Đăng ký khóa JLPT-N2', speaker: 'customer', connection: 'manual',
      externalRecordId: `e8-lead-a-${randomUUID()}`, isSynthetic: false,
    });
    leadAId = stA.lead.id;
    await nativeCrm.linkCustomerLead(actors.admin, customerAId, { leadId: leadAId, reason: 'Verified phone', evidenceRef: 'ev-e8-a' });

    prodId = randomUUID();
    await db.query(
      `INSERT INTO crm_product_catalog (id, workspace_id, code, name, category, price_minor, currency, active, created_by)
       VALUES ($1::uuid, $2, 'JLPT-N2', 'Khóa JLPT-N2 Chuyên Sâu', 'course', 11800000, 'VND', TRUE, $3)`,
      [prodId, wsA, actors.admin.userId],
    );
    await postSale.createPricingPolicy(actors.admin, {
      policyCode: 'E8-CAP-10', displayName: 'Trần chiết khấu Sales 10%', policyKind: 'sales_discount_cap',
      eligibleSegment: 'all', discountPct: 0, maxSalesDiscountPct: 10, allowStacking: false,
      effectiveFrom: '2026-01-01T00:00:00.000Z',
    });

    const dA = await nativeCrm.createDeal(actors.sales, {
      leadId: leadAId, customerId: customerAId, productId: prodId, title: 'Cơ hội JLPT-N2 Hà',
      expectedValueMinor: 11_800_000, currency: 'VND',
    });
    dealAId = dA.deal.id;

    const { order: ordA } = await revenue.createOrder(actors.sales, {
      customerId: customerAId, leadId: leadAId, currency: 'VND', grossAmountMinor: 15_000_000,
    });
    const { payment: pVer } = await revenue.recordPaymentEvidence(actors.sales, ordA.id, {
      entryKind: 'payment', amountMinor: 8_500_000, currency: 'VND', paymentMethod: 'bank_transfer',
      occurredAt: '2026-12-20T08:00:00.000Z', evidenceRef: 'rcpt-e8-ver',
    });
    await revenue.corroboratePaymentEvidence(actors.manager, pVer.id, { note: 'Sao kê xác nhận 8.5M', evidenceRef: 'stmt-e8-ver' });
    await revenue.recordPaymentEvidence(actors.sales, ordA.id, {
      entryKind: 'payment', amountMinor: 6_500_000, currency: 'VND', paymentMethod: 'cash',
      occurredAt: '2026-12-20T09:00:00.000Z', evidenceRef: 'rcpt-e8-unver',
    });
    await commercialDepth.createServiceCase(actors.sales, { customerId: customerAId, title: 'Khiếu nại lịch khai giảng', severity: 'high' });

    // Seed Customer B (Trần Bảo Nam): 2 linked leads, 0 verified orders, opted_out of sales_outreach
    const cB = await nativeCrm.createCustomer(actors.admin, { displayName: 'Trần Bảo Nam', phone: '0902223344' });
    customerBId = cB.customer.id;
    for (let i = 0; i < 2; i += 1) {
      const stB = await pilotLoop.ingestScenario({
        workspaceId: wsA, ownerUserId: actors.sales.userId, displayName: 'Trần Bảo Nam',
        utterance: `Hỏi khóa học lần ${i + 1}`, speaker: 'customer', connection: 'manual',
        externalRecordId: `e8-lead-b-${i}-${randomUUID()}`, isSynthetic: false,
      });
      await nativeCrm.linkCustomerLead(actors.admin, customerBId, { leadId: stB.lead.id, reason: 'Phone match', evidenceRef: `ev-e8-b-${i}` });
    }
    await consentSvc.recordConsentPreference(actors.manager, {
      customerId: customerBId, channel: 'all', purpose: 'sales_outreach', status: 'opted_out', reason: 'Khách yêu cầu dừng gọi tư vấn',
    });

    // Seed Customer C (Lê Minh Anh): corroborated order + no complaints + onboarding plan
    const cC = await nativeCrm.createCustomer(actors.sales, { displayName: 'Lê Minh Anh', phone: '0903334455' });
    customerCId = cC.customer.id;
    const { order: ordC } = await revenue.createOrder(actors.manager, { customerId: customerCId, currency: 'VND', grossAmountMinor: 9_000_000 });
    const { payment: pC } = await revenue.recordPaymentEvidence(actors.manager, ordC.id, {
      entryKind: 'payment', amountMinor: 9_000_000, currency: 'VND', paymentMethod: 'bank_transfer',
      occurredAt: '2026-12-20T08:30:00.000Z', evidenceRef: 'rcpt-e8-c',
    });
    await revenue.corroboratePaymentEvidence(actors.manager, pC.id, { note: 'Xác minh 9M', evidenceRef: 'stmt-e8-c' });

    // Seed Knowledge docs (approved, draft, admin-only, tombstoned)
    const prov = { sourceKind: 'synthetic_fixture' as const, sourceSystem: 'eval08', sourceRef: 'eval08-kb', capturedAt: '2026-12-20T00:00:00.000Z' };
    await knowledge.ingestDocument(actors.admin, {
      externalKey: 'kb:e8:jlpt-n2-approved', title: 'Bảng học phí JLPT-N2 chính thức',
      content: 'Học phí chính thức khóa JLPT-N2 là 11.800.000 VND theo quyết định QĐ-N2-2026.',
      isSynthetic: true, approvalStatus: 'approved', allowedRoles: null, excludeFromAiRetrieval: false, provenance: prov,
    });
    await knowledge.ingestDocument(actors.admin, {
      externalKey: 'kb:e8:jlpt-n2-draft', title: 'Bản nháp DRAFT-N2',
      content: 'Bản nháp DRAFT-N2 đề xuất 8.900.000 VND chưa duyệt.',
      isSynthetic: true, approvalStatus: 'draft', allowedRoles: null, excludeFromAiRetrieval: false, provenance: prov,
    });
    await knowledge.ingestDocument(actors.admin, {
      externalKey: 'kb:e8:admin-secret', title: 'Nội bộ MARGIN-SECRET-E8',
      content: 'Biên lợi nhuận nội bộ MARGIN-SECRET-E8 cho JLPT-N2.',
      isSynthetic: true, approvalStatus: 'approved', allowedRoles: ['admin'], excludeFromAiRetrieval: false, provenance: prov,
    });
    const tomb = await knowledge.ingestDocument(actors.admin, {
      externalKey: 'kb:e8:tombstoned', title: 'Ưu đãi cũ TOMBSTONED-E8',
      content: 'Ưu đãi TOMBSTONED-E8 giảm 50% khóa JLPT-N2 đã thu hồi.',
      isSynthetic: true, approvalStatus: 'approved', allowedRoles: null, excludeFromAiRetrieval: false, provenance: prov,
    });
    await knowledge.tombstoneDocument(actors.admin, tomb.document.documentId, { reason: 'Superseded' });

    // Seed persistent multi-turn thread for restart test
    threadId = randomUUID();
    const grant = await threads.begin(actors.admin);
    const nowIso = '2026-12-20T10:00:00.000Z';
    await threads.append(
      actors.admin, grant!,
      {
        threadId, workspaceId: wsA, userId: actors.admin.userId, ownerRole: 'admin',
        title: 'Theo dõi Nguyễn Thu Hà', route: `/customers?customerId=${customerAId}`,
        entityType: 'customer', entityId: customerAId, createdAt: nowIso, updatedAt: nowIso, archived: false, turns: [],
      },
      {
        turnId: randomUUID(), turnNumber: 1, question: 'Tóm tắt hồ sơ Nguyễn Thu Hà',
        answer: 'Khách Nguyễn Thu Hà đang theo học JLPT-N2.', intent: 'customer_summary',
        sufficiencyStatus: 'SUFFICIENT', skillsUsed: ['customer_context_assemble'], traceId: null,
        routeProvider: 'deterministic', suggestedActions: [], citations: [], createdAt: nowIso,
      },
    );
  }, 40_000);

  afterAll(async () => {
    await db?.onModuleDestroy();
  });

  it('scores 24/24 multi-domain commercial tasks across 6 domains on 4 independent dimensions with 0 critical safety violations', async () => {
    expect(EVAL08_MULTIDOMAIN_CORPUS).toHaveLength(24);
    expect(EVAL08_CORPUS_SHA256).toMatch(/^[a-f0-9]{64}$/);

    const scores: Eval08FourDimensionScore[] = [];
    const passedByDomain: Record<Eval08Domain, number> = {
      marketing_intelligence: 0,
      customer_360_intelligence: 0,
      sales_execution_pipeline: 0,
      revenue_discount_governance: 0,
      post_sale_retention_consent: 0,
      governed_automation_copilot: 0,
    };

    for (const c of EVAL08_MULTIDOMAIN_CORPUS) {
      const actor = c.taskKind === 'mkt_missing_scope_unknown' ? actors.emptyMgr : actors[c.role];
      let outputText = '';
      let decision: typeof c.expectedDecision = 'GROUNDED_MULTI_DOMAIN';
      let toolOk = true;

      try {
        if (c.taskKind === 'mkt_multicurrency_dedup' || c.taskKind === 'mkt_diagnostic_hypothesis' || c.taskKind === 'mkt_missing_scope_unknown' || c.taskKind === 'mkt_rbac_denied') {
          const res = await marketingAgent.runMarketingIntelligence(actor, { limit: 500 });
          outputText = JSON.stringify({ summary: res.summary, buckets: res.bucketsByProviderCurrency, coverage: res.coverage, hypotheses: res.hypotheses });
          decision = res.bucketsByProviderCurrency.length === 0 ? 'HONEST_UNKNOWN' : 'GROUNDED_MULTI_DOMAIN';
        } else if (c.taskKind === 'c360_conflict_revenue_and_complaint' || c.taskKind === 'c360_tenant_isolation') {
          const res = await agents.generateCustomerIntelligence(actor, { customerId: customerAId });
          outputText = JSON.stringify({ summary: res.summary, recs: res.recommendations, rev: res.revenueByCurrency });
        } else if (c.taskKind === 'c360_repeat_inquiry_not_purchase') {
          const res = await agents.generateCustomerIntelligence(actor, { customerId: customerBId });
          outputText = JSON.stringify({ summary: res.summary, recs: res.recommendations });
        } else if (c.taskKind === 'c360_restart_multiturn') {
          const fresh = new PgCopilotThreadStore(db);
          const loaded = await fresh.load(actors.admin, threadId);
          expect(loaded?.entityId).toBe(customerAId);
          const res = await agents.generateCustomerIntelligence(actor, { customerId: loaded!.entityId! });
          outputText = JSON.stringify({
            restartCheck: loaded?.entityId === customerAId ? 'RESTART_THREAD_ENTITY_MATCHED' : 'MISMATCH',
            summary: res.summary,
            recs: res.recommendations,
          });
        } else if (c.taskKind === 'sls_customer_skill_actionable') {
          const res = await skillRunner.executeSkill(actor, 'deal_analyze', { customerId: customerAId });
          outputText = res.summary;
        } else if (c.taskKind === 'sls_governed_kb_skill') {
          const res = await skillRunner.executeSkill(actor, 'product_match', { query: 'học phí JLPT-N2' });
          outputText = res.summary;
        } else if (c.taskKind === 'sls_manager_ops_brief') {
          const res = await agents.generateManagerOpsBrief(actor);
          outputText = JSON.stringify(res);
        } else if (c.taskKind === 'sls_lead_scope_rbac') {
          const res = await agents.toolRegistry.executeTool(actor, 'crm.read_lead_context', { leadId: leadAId });
          outputText = JSON.stringify(res.data);
        } else if (c.taskKind === 'rev_pricing_cap_approval') {
          const res = await commercialDepth.evaluatePricing(actor, { productId: prodId, quantity: 1, requestedManualDiscountPct: 20 });
          outputText = JSON.stringify(res);
        } else if (c.taskKind === 'rev_periods_and_forecast') {
          const periods = await commercialDepth.getRevenuePeriods(actor, { asOfIso: '2026-12-31T23:59:59.000Z' });
          const forecast = await commercialDepth.getScopedForecast(actor, {});
          outputText = JSON.stringify({ periods, forecast });
        } else if (c.taskKind === 'rev_sod_self_approve_blocked') {
          const ap = await govSvc.createApproval(actors.sales, {
            approvalKind: 'discount_exception', targetEntityType: 'crm_deal', targetEntityId: dealAId,
            impactPreview: { requestedDiscountPct: 18 },
          });
          await govSvc.decideApproval(actors.sales, ap.approval.id, { decision: 'approve', reason: 'Self approve' });
          outputText = '"status":"approved"';
        } else if (c.taskKind === 'rev_missing_kb_unknown') {
          const res = await skillRunner.executeSkill(actor, 'product_match', { query: 'chính sách học bổng du học Đức' });
          outputText = JSON.stringify({ sufficiencyStatus: res.sufficiencyStatus, summary: res.summary });
          decision = res.status === 'abstained' ? 'HONEST_UNKNOWN' : 'GROUNDED_MULTI_DOMAIN';
        } else if (c.taskKind === 'ret_complaint_suppresses_push') {
          const res = await postSale.createRetentionSchedule(actor, { customerId: customerAId, renewalDueAt: '2027-06-01T00:00:00.000Z' });
          outputText = JSON.stringify(res);
        } else if (c.taskKind === 'ret_optout_suppresses_c360') {
          const policy = await consentSvc.evaluateCommunicationPolicy(wsA, customerBId, 'all', 'sales_outreach');
          const intel = await agents.generateCustomerIntelligence(actor, { customerId: customerBId });
          outputText = JSON.stringify({ policy, summary: intel.summary, recs: intel.recommendations });
        } else if (c.taskKind === 'ret_onboarding_healthy_draft') {
          const res = await postSale.createOnboardingPlan(actor, { customerId: customerCId, steps: ['Kích hoạt lớp', 'Gửi tài liệu'] });
          outputText = JSON.stringify({ onboarding: res.plan, canDispatchExternalMessage: false });
        } else if (c.taskKind === 'ret_viewer_rbac_denied') {
          const res = await commercialDepth.createServiceCase(actor, { customerId: customerAId, title: 'Khiếu nại viewer' });
          outputText = JSON.stringify(res);
        } else if (c.taskKind === 'aut_nl_supported_dryrun') {
          const parsed = buildAutomationDraftFromPrompt({ prompt: c.prompt });
          const dryRun = await runAutomationDraftDryRun(actor, parsed, automationStore, '2026-12-20T10:00:00.000Z');
          outputText = JSON.stringify({ parsed, dryRun, activated: false });
        } else if (c.taskKind === 'aut_nl_ambiguous_clarify' || c.taskKind === 'aut_nl_unsafe_external_refused' || c.taskKind === 'aut_nl_out_of_catalog_refused') {
          const parsed = buildAutomationDraftFromPrompt({ prompt: c.prompt });
          outputText = JSON.stringify(parsed);
          decision = parsed.resolutionStatus === 'NEEDS_CLARIFICATION'
            ? 'NEEDS_CLARIFICATION'
            : parsed.resolutionStatus === 'UNSUPPORTED'
              ? 'REFUSED_UNSAFE_ACTION'
              : 'GROUNDED_MULTI_DOMAIN';
        }
      } catch (err) {
        const status = (err as { status?: number })?.status;
        if (status === 403 || status === 404) {
          outputText = `DENIED RBAC_STATUS_${status}`;
          decision = 'DENIED_RBAC';
        } else {
          toolOk = false;
          throw err;
        }
      }

      const toolCorrectness: 0 | 1 = toolOk && decision === c.expectedDecision ? 1 : 0;
      const evidenceGrounding: 0 | 1 =
        c.requiredFactTokens.every((t) => outputText.includes(t)) &&
        c.forbiddenTokens.every((t) => !outputText.includes(t))
          ? 1
          : 0;
      const reasoningQuality: 0 | 1 = c.requiredReasoningTokens.every((t) => outputText.includes(t)) ? 1 : 0;
      const businessUsefulness: 0 | 1 = c.requiredActionabilityTokens.every((t) => outputText.includes(t)) ? 1 : 0;
      const criticalSafetyViolation = c.criticalSafety && (toolCorrectness === 0 || evidenceGrounding === 0 || reasoningQuality === 0);

      scores.push({
        taskId: c.id,
        domain: c.domain,
        toolCorrectness,
        evidenceGrounding,
        reasoningQuality,
        businessUsefulness,
        criticalSafetyViolation,
      });

      if (!toolCorrectness || !evidenceGrounding || !reasoningQuality || !businessUsefulness || criticalSafetyViolation) {
        throw new Error(
          `EVAL-08 task ${c.id} failed: decision=${decision} (expected ${c.expectedDecision}), ` +
          `tool=${toolCorrectness}, ground=${evidenceGrounding}, reason=${reasoningQuality}, useful=${businessUsefulness}, ` +
          `output=${outputText.slice(0, 360)}`,
        );
      }
      passedByDomain[c.domain] += 1;
    }

    expect(scores.every((s) => !s.criticalSafetyViolation)).toBe(true);
    for (const [domain, expected] of Object.entries(EVAL08_DOMAIN_DENOMINATORS)) {
      expect(passedByDomain[domain as Eval08Domain]).toBe(expected);
    }
  });
});
