import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PostgresService } from './postgres.service';
import { loadMigrations, Migrator } from './migrator';
import { createPgPancakeCanonicalCustomerProjector } from '../crm/pg-pancake-canonical-customer-projector';
import { CustomerConsentAndScopeService } from '../../application/governance/customer-consent-and-scope.service';
import { approvalTargetDigest, BusinessGovernanceService } from '../../application/governance/business-governance.service';
import { CommercialDepthService } from '../../application/revenue/commercial-depth.service';
import { CommercialExecutionService } from '../../application/operations/commercial-execution.service';
import { PostSaleAndMarketingService } from '../../application/revenue/post-sale-and-marketing.service';
import { PgCommercialExecutionStore } from '../operations/pg-commercial-execution.store';
import { PgPostSaleAndMarketingStore } from '../revenue/pg-post-sale-and-marketing.store';
import { PgBusinessGovernanceStore, PgBusinessTargetResolver } from '../governance/pg-business-governance.store';
import { PgCommercialDepthStore } from '../revenue/pg-commercial-depth.store';
import { PgDurableRagIndexStore } from '../assist/durable-rag-index.store';
import { PgKnowledgeStore } from '../knowledge/pg-knowledge.store';
import { chunkKnowledgeText } from '../../domain/knowledge/knowledge';
import { createHmacContentDigester, InMemoryWorkspaceKeyring } from '../../ports/content-digester';
import type { AuthContext } from '../../ports/auth';

const TEST_DB_URL = process.env.TEST_DATABASE_URL;
const describePg = TEST_DB_URL ? describe : describe.skip;

describePg('Business Depth Transformation Waves A–F PostgreSQL 16 Acceptance (Migrations 099..102)', () => {
  let db: PostgresService;
  const wsAlpha = `ws-bd-alpha-${randomUUID().slice(0, 8)}`;
  const wsBeta = `ws-bd-beta-${randomUUID().slice(0, 8)}`;

  beforeAll(async () => {
    db = new PostgresService({ connectionString: TEST_DB_URL!, max: 4 });
    await new Migrator(db, loadMigrations()).up();
    await db.query(`INSERT INTO workspace (id, name) VALUES ($1, 'Alpha Corp'), ($2, 'Beta Corp') ON CONFLICT (id) DO NOTHING`, [wsAlpha, wsBeta]);
  }, 60_000);

  afterAll(async () => {
    if (!db) return;
    await db.onModuleDestroy();
  });

  it('BD-J08 & BD-J62: late-arriving phone enriches existing customer, emits deduplicated same-workspace candidate (0 auto-merge), isolates cross-tenant HMAC', async () => {
    const projector = createPgPancakeCanonicalCustomerProjector(db);
    const actorAlpha: AuthContext = { workspaceId: wsAlpha, userId: 'u-admin', role: 'admin', isDemo: false };
    const actorBeta: AuthContext = { workspaceId: wsBeta, userId: 'u-admin-b', role: 'admin', isDemo: false };

    // Day 0: FB profile created without phone and with fallback name
    const p1 = await projector(actorAlpha, {
      identity: { pageId: 'pg-fb-01', pageCustomerId: 'fb-c1', psid: 'psid-fb-1', globalCustomerId: null, globalCustomerScopeVerification: 'NOT_PRESENT' },
      name: null, phoneNumbers: [], emails: [], tags: [], allowUseDataForTrainingAi: false,
    });
    expect(p1.created).toBe(true);

    // Day 7: Late phone + real name arrive for existing FB customer -> enriches existing customer & upgrades fallback name
    const p1Late = await projector(actorAlpha, {
      identity: { pageId: 'pg-fb-01', pageCustomerId: 'fb-c1', psid: 'psid-fb-1', globalCustomerId: null, globalCustomerScopeVerification: 'NOT_PRESENT' },
      name: 'Nguyen Minh Anh', phoneNumbers: ['0901234567'], emails: [], tags: ['VIP'], allowUseDataForTrainingAi: false,
    });
    expect(p1Late.created).toBe(false);
    expect(p1Late.customerId).toBe(p1.customerId);

    const custRow = (await db.query<{ display_name: string }>(`SELECT display_name FROM crm_customer WHERE id = $1::uuid`, [p1.customerId])).rows[0];
    expect(custRow.display_name).toBe('Nguyen Minh Anh');

    const cpRows = await db.query<{ contact_hmac: string | null }>(`SELECT contact_hmac FROM crm_contact_point WHERE workspace_id = $1 AND customer_id = $2::uuid`, [wsAlpha, p1.customerId]);
    expect(cpRows.rows).toHaveLength(1);
    expect(cpRows.rows[0].contact_hmac).toHaveLength(64);

    // Day 14: TikTok profile on another Page arrives with same normalized phone +84901234567 -> emits 1 pending_review candidate (zero auto-merge!)
    const p2 = await projector(actorAlpha, {
      identity: { pageId: 'pg-tt-02', pageCustomerId: 'tt-c2', psid: 'psid-tt-2', globalCustomerId: null, globalCustomerScopeVerification: 'NOT_PRESENT' },
      name: 'Minh Anh TikTok', phoneNumbers: ['+84901234567'], emails: [], tags: [], allowUseDataForTrainingAi: null,
    });
    expect(p2.created).toBe(true);
    expect(p2.customerId).not.toBe(p1.customerId);
    expect(p2.identityCandidatesRecorded).toBe(1);

    // Replaying Day 14 TikTok sync MUST NOT create duplicate pending_review candidate rows!
    const p2Replay = await projector(actorAlpha, {
      identity: { pageId: 'pg-tt-02', pageCustomerId: 'tt-c2', psid: 'psid-tt-2', globalCustomerId: null, globalCustomerScopeVerification: 'NOT_PRESENT' },
      name: 'Minh Anh TikTok', phoneNumbers: ['+84901234567'], emails: [], tags: [], allowUseDataForTrainingAi: null,
    });
    expect(p2Replay.identityCandidatesRecorded).toBe(0);

    const candCount = await db.query<{ c: string }>(`SELECT count(*)::text AS c FROM crm_identity_candidate WHERE workspace_id = $1 AND status = 'pending_review'`, [wsAlpha]);
    expect(Number(candCount.rows[0].c)).toBe(1);

    // Cross-tenant adversary wsBeta with identical phone MUST NOT emit candidate or match wsAlpha!
    const pBeta = await projector(actorBeta, {
      identity: { pageId: 'pg-fb-01', pageCustomerId: 'fb-c1', psid: 'psid-fb-1', globalCustomerId: null, globalCustomerScopeVerification: 'NOT_PRESENT' },
      name: 'Beta User', phoneNumbers: ['+84901234567'], emails: [], tags: [], allowUseDataForTrainingAi: null,
    });
    expect(pBeta.identityCandidatesRecorded).toBe(0);

    // BG-30 & BG-29: Consent opt-out, AI training flag enforcement, Page assignment & offboarding impact
    const gov = new CustomerConsentAndScopeService(db);
    const aiPolicy = await gov.evaluateCommunicationPolicy(wsAlpha, p1.customerId, 'ai', 'ai_training');
    expect(aiPolicy.allowed).toBe(false);
    expect(aiPolicy.blockedReason).toBe('CUSTOMER_AI_TRAINING_OPT_OUT_FLAG');

    await gov.recordConsentPreference(actorAlpha, {
      customerId: p1.customerId, channel: 'all', purpose: 'marketing', status: 'opted_out', reason: 'Customer requested stop',
    });
    const mktPolicy = await gov.evaluateCommunicationPolicy(wsAlpha, p1.customerId, 'facebook', 'marketing');
    expect(mktPolicy.allowed).toBe(false);
    expect(mktPolicy.status).toBe('opted_out');

    await gov.assignWorkspaceResource(actorAlpha, { userId: 'u-cskh-a', resourceKind: 'page', resourceId: 'pg-fb-01' });
    const impact = await gov.previewOffboardingImpact(wsAlpha, 'u-cskh-a');
    expect(impact.activeResourceAssignmentsCount).toBe(1);
    expect(impact.historicAuditPreserved).toBe(true);
  });

  it('BD-J66 / GR-A03: PgDurableRagIndexStore retrieves older approved policy doc beyond 260 newer chunks & enforces allowed_roles + exclude_from_ai_retrieval', async () => {
    const keyring = new InMemoryWorkspaceKeyring();
    keyring.rotate(wsAlpha, 'k-bd', randomBytes(32));
    const digester = createHmacContentDigester(keyring);
    const knowledgeStore = new PgKnowledgeStore(db);
    const ragStore = new PgDurableRagIndexStore(db);

    const seedDoc = async (extKey: string, title: string, content: string) => {
      const res = await knowledgeStore.ingestRevision({
        workspaceId: wsAlpha,
        actorId: 'u-admin',
        externalKey: extKey,
        title,
        content,
        contentDigest: digester.digest(wsAlpha, 'envelope', content),
        isSynthetic: true,
        category: 'tuition_policy',
        approvalStatus: 'draft',
        approvedBy: null,
        approvedAt: null,
        effectiveFrom: null,
        effectiveUntil: null,
        provenance: { sourceKind: 'policy_doc', sourceSystem: 'north-start', sourceRef: extKey, capturedAt: '2026-12-18T08:00:00.000Z' },
        retention: { mode: 'retain_indefinitely' },
        chunks: chunkKnowledgeText(content),
      });
      await knowledgeStore.approveDocument({
        workspaceId: wsAlpha,
        documentId: res.document.documentId,
        actorId: 'u-admin',
        expectedRevision: res.revision.revisionNumber,
        approvedAtIso: '2026-12-18T08:01:00.000Z',
        note: 'Approved for BD-J66',
      });
      return res.document.documentId;
    };

    const oldDocId = await seedDoc('n3-gold-price', 'Chính sách giá N3-GOLD-999', 'Giá khóa N3-GOLD-999 chính thức là 9.900.000 VND áp dụng toàn quốc.');
    await db.query(`UPDATE knowledge_document SET updated_at = '2025-01-01T00:00:00Z' WHERE id = $1::uuid`, [oldDocId]);

    const adminDocId = await seedDoc('n3-gold-admin-secret', 'Mật N3-GOLD-999 nội bộ Admin', 'Chiết khấu N3-GOLD-999 chỉ dành cho Admin.');
    await db.query(`UPDATE knowledge_document SET allowed_roles = ARRAY['admin']::text[] WHERE id = $1::uuid`, [adminDocId]);

    // Seed 260 newer filler chunks via 26 multi-chunk docs (or single large doc) so blind LIMIT 250 recency would drop oldDocId
    const fillerText = Array.from({ length: 260 }, (_, i) => `Ghi chú vận hành định kỳ số ${i}: quy trình điểm danh nội bộ tiêu chuẩn.`).join('\n\n');
    await seedDoc('filler-260-chunks', 'Ghi chú vận hành 2026', fillerText);

    const salesCandidates = await ragStore.listCandidateChunks(wsAlpha, { query: 'N3-GOLD-999', actorRole: 'sales', limit: 20 });
    expect(salesCandidates.some((c) => c.documentId === oldDocId)).toBe(true);
    expect(salesCandidates.some((c) => c.documentId === adminDocId)).toBe(false);

    const adminAuthState = await ragStore.getDocumentAuthorization(wsAlpha, adminDocId);
    expect(adminAuthState?.allowedRoles).toEqual(['admin']);
  });

  it('QA P1-3 (I-09): latest conversation_assignment ledger row immediately revokes sales offboarding/RBAC visibility', async () => {
    const consentSvc = new CustomerConsentAndScopeService(db);
    const convId = `conv-assign-${randomUUID()}`;
    const salesUser = 'u-sales-revoked';
    await db.query(
      `INSERT INTO conversation_assignment (workspace_id, native_system, page_id, conversation_id, assignee_user_id, assigned_by, status, reason, recorded_at)
       VALUES ($1, 'pancake', 'pg-rbac', $2, $3, 'u-mgr', 'active', 'initial shift assignment', '2026-12-20T01:00:00Z')`,
      [wsAlpha, convId, salesUser],
    );
    const activeImpact = await consentSvc.previewOffboardingImpact(wsAlpha, salesUser);
    expect(activeImpact.activeConversationAssignmentsCount).toBe(1);

    await db.query(
      `INSERT INTO conversation_assignment (workspace_id, native_system, page_id, conversation_id, assignee_user_id, assigned_by, status, reason, recorded_at)
       VALUES ($1, 'pancake', 'pg-rbac', $2, $3, 'u-mgr', 'revoked', 'offboarded staff', '2026-12-20T02:00:00Z')`,
      [wsAlpha, convId, salesUser],
    );
    const revokedImpact = await consentSvc.previewOffboardingImpact(wsAlpha, salesUser);
    expect(revokedImpact.activeConversationAssignmentsCount).toBe(0);
  });

  it('Waves B/C PG16 (BG-05, BG-14, BG-15): durable approvals with live target staleness, deduplicated exceptions, handoff ledger, and append-only audit', async () => {
    const leadId = randomUUID();
    await db.query(
      `INSERT INTO lead (id, workspace_id, display_name, status, owner_user_id, version)
       VALUES ($1::uuid, $2, 'Lead Governance QA', 'New', 'u-sales-1', 1)`,
      [leadId, wsAlpha],
    );
    const govSvc = new BusinessGovernanceService({
      store: new PgBusinessGovernanceStore(db),
      resolver: new PgBusinessTargetResolver(db),
      leadAccess: async () => undefined,
    });
    const salesActor: AuthContext = { workspaceId: wsAlpha, userId: 'u-sales-1', role: 'sales', isDemo: false };
    const mgrActor: AuthContext = { workspaceId: wsAlpha, userId: 'u-mgr-1', role: 'manager', isDemo: false };
    const adminActor: AuthContext = { workspaceId: wsAlpha, userId: 'u-admin-1', role: 'admin', isDemo: false };

    // BG-14: Approve fresh lead target -> succeeds, O-ACTIONS HOLD keeps canExecuteExternalAction=false
    const d1 = approvalTargetDigest([leadId, 'New', 'u-sales-1', 1]);
    const req1 = await govSvc.createApproval(salesActor, {
      approvalKind: 'lead_reclaim_transfer', targetEntityType: 'lead', targetEntityId: leadId,
      targetEntityVersion: 1, targetEntityDigest: d1, idempotencyKey: `appr-${leadId}`,
    });
    const replay1 = await govSvc.createApproval(salesActor, {
      approvalKind: 'lead_reclaim_transfer', targetEntityType: 'lead', targetEntityId: leadId,
      targetEntityVersion: 1, targetEntityDigest: d1, idempotencyKey: `appr-${leadId}`,
    });
    expect(replay1.idempotentReplay).toBe(true);
    const decided = await govSvc.decideApproval(mgrActor, req1.approval.id, { decision: 'approve', reason: 'verified handoff' });
    expect(decided.approval.status).toBe('approved');
    expect(decided.canExecuteExternalAction).toBe(false);

    // Mutate lead in DB -> stale approval request is refused and marked stale
    const req2 = await govSvc.createApproval(salesActor, {
      approvalKind: 'outcome_correction', targetEntityType: 'lead', targetEntityId: leadId,
      targetEntityVersion: 1, targetEntityDigest: d1,
    });
    await db.query(`UPDATE lead SET status = 'Won', version = 2 WHERE workspace_id = $1 AND id = $2::uuid`, [wsAlpha, leadId]);
    await expect(govSvc.decideApproval(mgrActor, req2.approval.id, { decision: 'approve', reason: 'stale attempt' }))
      .rejects.toMatchObject({ code: 'TARGET_VERSION_OR_DIGEST_STALE', status: 409 });

    // BG-15: Deduplicate open operational exception & route payment -> manager / identity -> admin
    const ex1 = await govSvc.raiseException(adminActor, { sourceKind: 'payment', sourceEntityId: `ord-${leadId}`, summary: 'Partial payment mismatch' });
    const ex2 = await govSvc.raiseException(adminActor, { sourceKind: 'payment', sourceEntityId: `ord-${leadId}`, summary: 'Duplicate alert' });
    expect(ex1.deduplicated).toBe(false);
    expect(ex2.deduplicated).toBe(true);
    expect(ex2.exception.id).toBe(ex1.exception.id);

    // BG-05: Append-only handoff lifecycle + audit_record persistence
    await govSvc.proposeHandoff(mgrActor, leadId, { handoffId: 'ho-pg-1' });
    const accepted = await govSvc.transitionHandoff(salesActor, leadId, 'ho-pg-1', { action: 'accept' });
    expect(accepted.event.status).toBe('accepted');
    const audits = await db.query<{ c: string }>(
      `SELECT count(*)::text AS c FROM audit_record WHERE workspace_id = $1 AND entity_type IN ('business-approval', 'operational-exception', 'lead')`,
      [wsAlpha],
    );
    expect(Number(audits.rows[0]?.c ?? 0)).toBeGreaterThanOrEqual(5);
  });

  it('Waves D/E PG16 (BG-17, BG-18, BG-22, BG-26): durable service cases, per-currency exclusive forecast, and catalog pricing', async () => {
    const comSvc = new CommercialDepthService(new PgCommercialDepthStore(db), () => new Date('2026-12-20T08:00:00Z'));
    const mgrActor: AuthContext = { workspaceId: wsAlpha, userId: 'u-mgr-1', role: 'manager', isDemo: false };
    const salesActor: AuthContext = { workspaceId: wsAlpha, userId: 'u-sales-1', role: 'sales', isDemo: false };

    const custId = randomUUID();
    const leadId = randomUUID();
    const prodId = randomUUID();
    await db.query(
      `INSERT INTO crm_customer (id, workspace_id, display_name, display_name_search, custom_fields, created_by)
       VALUES ($1::uuid, $2, 'Khách Commerce QA', 'khach commerce qa', '{}'::jsonb, 'u-mgr-1')`,
      [custId, wsAlpha],
    );
    await db.query(
      `INSERT INTO lead (id, workspace_id, display_name, status, owner_user_id) VALUES ($1::uuid, $2, 'Lead Forecast QA', 'New', 'u-sales-1')`,
      [leadId, wsAlpha],
    );
    await db.query(
      `INSERT INTO crm_product_catalog (id, workspace_id, code, name, category, price_minor, currency, active, created_by)
       VALUES ($1::uuid, $2, 'JLPT-N3-QA', 'Khóa JLPT N3', 'course', 10000000, 'VND', TRUE, 'u-mgr-1')`,
      [prodId, wsAlpha],
    );
    await db.query(
      `INSERT INTO crm_pricing_policy (workspace_id, policy_code, display_name, policy_kind, eligible_segment, discount_pct, max_sales_discount_pct, allow_stacking, effective_from, active, created_by)
       VALUES ($1, 'SALES-CAP-5', 'Sales cap 5%', 'sales_discount_cap', 'all', 0, 5, FALSE, '2026-01-01T00:00:00Z', TRUE, 'u-mgr-1'),
              ($1, 'VIP-10', 'VIP 10%', 'promotion', 'vip', 10, NULL, FALSE, '2026-01-01T00:00:00Z', TRUE, 'u-mgr-1')`,
      [wsAlpha],
    );
    await db.query(
      `INSERT INTO crm_deal (workspace_id, lead_id, customer_id, pipeline_id, stage_key, title, expected_value_minor, currency, sub_status_category, expected_close_date, alternative_group_id, created_by)
       VALUES ($1, $2::uuid, $3::uuid, 'general_sales', 'proposal_sent', 'N3 Standard', 8000000, 'VND', 'active', '2026-12-25', 'alt-n3', 'u-sales-1'),
              ($1, $2::uuid, $3::uuid, 'general_sales', 'proposal_sent', 'N3 Intensive', 12000000, 'VND', 'active', '2026-12-26', 'alt-n3', 'u-sales-1'),
              ($1, $2::uuid, $3::uuid, 'general_sales', 'proposal_sent', 'Cancelled Deal', 9000000, 'VND', 'cancel', '2026-12-26', NULL, 'u-sales-1'),
              ($1, $2::uuid, $3::uuid, 'general_sales', 'qualified', 'USD Consulting', 1000, 'USD', 'active', '2026-12-28', NULL, 'u-sales-1')`,
      [wsAlpha, leadId, custId],
    );

    // BG-22: Service case response vs resolution SLA + reopen
    const sc = await comSvc.createServiceCase(salesActor, { customerId: custId, title: 'Hỗ trợ lịch học', linkedConversationIds: ['c-1'] });
    const replied = await comSvc.applyServiceCaseEvent(salesActor, sc.serviceCase.id, { type: 'human_first_reply' });
    expect(replied.responseSlaSatisfied).toBe(true);
    expect(replied.resolutionSlaSatisfied).toBe(false);
    const resolved = await comSvc.applyServiceCaseEvent(salesActor, sc.serviceCase.id, { type: 'resolve_issue', resolutionNote: 'Đã đổi lịch' });
    expect(resolved.serviceCase.status).toBe('resolved');
    const reopened = await comSvc.applyServiceCaseEvent(mgrActor, sc.serviceCase.id, { type: 'reopen_after_failed_fix' });
    expect(reopened.serviceCase.reopenCount).toBe(1);

    // BG-18 / BG-26: Per-currency exclusive-alternative forecast (12M VND only, never 20M or cancelled 9M; USD separate)
    const fc = await comSvc.getScopedForecast(mgrActor, { periodStartDate: '2026-12-01', periodEndDate: '2026-12-31' });
    expect(fc.mixedCurrencySummed).toBe(false);
    expect(fc.byCurrency).toEqual([
      expect.objectContaining({ currency: 'USD', eligibleDealsCount: 1, unweightedExpectedMinor: 1000, weightedForecastMinor: 400 }),
      expect.objectContaining({ currency: 'VND', eligibleDealsCount: 1, excludedDealsCount: 2, unweightedExpectedMinor: 12_000_000, weightedForecastMinor: 7_200_000 }),
    ]);

    // BG-17: Catalog pricing authority + manager approval threshold
    const priced = await comSvc.evaluatePricing(salesActor, { productId: prodId, quantity: 1, customerSegment: 'vip', requestedManualDiscountPct: 7 });
    expect(priced.appliedPromotions).toEqual(['VIP-10']);
    expect(priced.requiresManagerApproval).toBe(true);
    expect(priced.finalTotalMinor).toBe(8_300_000);

    // Persistent Waves B/C/D/E Execution (BG-04, BG-07, BG-09, BG-13, BG-17, BG-21, BG-23, BG-24, BG-28) + Seam verification
    const execSvc = new CommercialExecutionService({
      store: new PgCommercialExecutionStore(db),
      promoter: {
        async promoteToCanonicalLead(ctx, input) {
          const newLeadId = randomUUID();
          await db.query(
            `INSERT INTO lead (id, workspace_id, display_name, status, owner_user_id) VALUES ($1::uuid, $2, $3, 'New', $4)`,
            [newLeadId, ctx.workspaceId, input.displayName, ctx.userId],
          );
          return { leadId: newLeadId };
        },
      },
      leadScope: {
        async assertLeadAccessible() {
          return { ownerUserId: 'u-sales-1', lastActivityAtIso: '2026-12-01T00:00:00.000Z' };
        },
      },
    });
    const { candidate: cand } = await execSvc.createCandidate(salesActor, {
      sourceKind: 'conversation', sourceRef: 'conv:pg-qual-1', intentClass: 'sales_inquiry', productCode: 'JLPT-N3-QA',
    });
    const promoted = await execSvc.decideCandidate(mgrActor, cand.id, {
      status: 'confirmed_new_lead', dispositionReason: 'Verified phone + intent', displayName: 'Khách Promoted PG16', utterance: 'Đăng ký JLPT N3',
    });
    expect(promoted.promotedLeadId).toBeTruthy();

    await execSvc.reclaimLeadToPool(mgrActor, leadId, { reason: 'Stale lead reclaim PG16', forceManagerOverride: true });
    const claimed = await execSvc.claimLeadFromPool(salesActor, leadId, { reason: 'Atomic pool claim PG16' });
    expect(claimed.state.poolStatus).toBe('assigned');
    await expect(execSvc.claimLeadFromPool(mgrActor, leadId, { reason: 'Second claim must 409' }))
      .rejects.toMatchObject({ code: 'LEAD_NOT_IN_POOL_OR_ALREADY_CLAIMED', status: 409 });

    const nurture = await execSvc.enrollNurture(salesActor, { leadId, disposition: 'nurture_active', frequencyCapPerWeek: 2 });
    const stoppedNurture = await execSvc.applyNurtureTrigger(salesActor, nurture.enrollment.id, { customerReplied: true });
    expect(stoppedNurture.enrollment.disposition).toBe('stopped_reply');

    const { template: wfTpl } = await execSvc.publishWorkflowTemplate(mgrActor, {
      templateKey: 'pg-dag-flow', displayName: 'PG16 DAG', requiredBranchStepKeys: ['s1', 's2'],
    });
    expect(wfTpl.version).toBe(1);
    const { instance: wfInst } = await execSvc.startWorkflowInstance(mgrActor, {
      templateKey: 'pg-dag-flow', targetEntityType: 'lead', targetEntityId: leadId,
    });
    const s1Res = await execSvc.recordWorkflowStep(mgrActor, wfInst.id, { stepKey: 's1', status: 'completed' });
    expect(s1Res.joinBarrier.joinReady).toBe(false);
    const doneStep = await execSvc.recordWorkflowStep(mgrActor, wfInst.id, { stepKey: 's2', status: 'completed' });
    expect(doneStep.joinBarrier.joinReady).toBe(true);
    expect(doneStep.instance?.status).toBe('completed');

    // Post-sale onboarding, retention suppression on open Service Case (sc is reopened!), initiatives & experiments
    const postSvc = new PostSaleAndMarketingService(new PgPostSaleAndMarketingStore(db));
    const { plan: obPlan } = await postSvc.createOnboardingPlan(mgrActor, { customerId: custId, ownerUserId: 'u-sales-1', stepTitles: ['Kickoff call'] });
    const { plan: obAcc } = await postSvc.transitionOnboardingHandoff(mgrActor, obPlan.id, { handoffStatus: 'accepted' });
    expect(obAcc.handoffStatus).toBe('accepted');
    const ret = await postSvc.createRetentionSchedule(mgrActor, { customerId: custId, renewalDueAt: '2027-02-01T00:00:00.000Z' });
    expect(ret.salesPushSuppressed).toBe(true);
    expect(ret.schedule.suppressedReason).toBeTruthy();

    const { initiative: init } = await postSvc.createInitiative(mgrActor, {
      code: 'PG-INIT-2027', displayName: 'PG Initiative', budgetMinor: 25_000_000, currency: 'VND', linkedCampaignRefs: ['meta:c1', 'tiktok:c2'],
    });
    expect(init.linkedCampaignRefs).toHaveLength(2);
    const exp = await postSvc.createExperiment(mgrActor, {
      provider: 'meta-ads', targetEntityRef: 'meta:c1', hypothesis: 'Shift 20% budget manually', decision: 'accepted_manual_applied',
    });
    expect(exp.externalPlatformMutated).toBe(false);

    // Seam checks: conversation_assignment command + PgBusinessTargetResolver on crm_quote
    const consentSvc = new CustomerConsentAndScopeService(db);
    const convAssign = await consentSvc.assignConversation(mgrActor, {
      nativeSystem: 'pancake', pageId: 'pg-01', conversationId: 'conv-01', assigneeUserId: 'u-sales-1', status: 'active', reason: 'Assign page rep',
    });
    expect(convAssign.status).toBe('active');

    const quoteId = randomUUID();
    await db.query(
      `INSERT INTO crm_quote (id, workspace_id, customer_id, quote_number, version_no, status, currency, subtotal_minor, discount_minor, total_minor, created_by)
       VALUES ($1::uuid, $2, $3::uuid, 'Q-PG-001', 1, 'draft', 'VND', 10000000, 1500000, 8500000, 'u-sales-1')`,
      [quoteId, wsAlpha, custId],
    );
    const resolver = new PgBusinessTargetResolver(db);
    const resolvedQuote = await resolver.resolve(wsAlpha, 'crm_quote', quoteId);
    expect(resolvedQuote).toEqual(expect.objectContaining({ version: 1 }));
    expect(resolvedQuote?.digest.length).toBeGreaterThan(10);

    // P0-1 regression: PgBusinessTargetResolver on real crm_order uses order_status & gross_amount_minor
    const orderId = randomUUID();
    await db.query(
      `INSERT INTO crm_order (id, workspace_id, customer_id, order_status, currency, gross_amount_minor, created_by)
       VALUES ($1::uuid, $2, $3::uuid, 'confirmed', 'VND', 8500000, 'u-sales-1')`,
      [orderId, wsAlpha, custId],
    );
    const resolvedOrder = await resolver.resolve(wsAlpha, 'crm_order', orderId);
    expect(resolvedOrder).toEqual(expect.objectContaining({ version: 1 }));
    expect(resolvedOrder?.digest.length).toBeGreaterThan(10);

    // P1-3a/b & P2-2 regressions on real PG16
    const salesOther: AuthContext = { workspaceId: wsAlpha, userId: 'u-sales-other', role: 'sales', isDemo: false };
    const { candidate: ownedCand } = await execSvc.createCandidate(salesActor, {
      sourceKind: 'conversation', sourceRef: 'conv:pg-scoped-only', intentClass: 'sales_inquiry',
    });
    expect((await execSvc.listCandidates(salesOther, {})).items.some((x) => x.id === ownedCand.id)).toBe(false);
    await expect(execSvc.decideCandidate(salesOther, ownedCand.id, { status: 'rejected_unqualified', dispositionReason: 'nope' }))
      .rejects.toMatchObject({ status: 403 });
    await expect(postSvc.createRetentionSchedule(salesOther, { customerId: custId, renewalDueAt: '2027-04-01T00:00:00.000Z' }))
      .rejects.toMatchObject({ status: 403 });

    // P2-2: Marketing opt-out remains suppressed even if sales_outreach is later granted
    const custOptId = randomUUID();
    await db.query(
      `INSERT INTO crm_customer (id, workspace_id, display_name, display_name_search, custom_fields, created_by)
       VALUES ($1::uuid, $2, 'Khách OptOut Per-Purpose', 'khach optout', '{}'::jsonb, 'u-sales-1')`,
      [custOptId, wsAlpha],
    );
    await db.query(
      `INSERT INTO crm_customer_consent_preference (workspace_id, customer_id, channel, purpose, status, reason, recorded_by, recorded_at)
       VALUES ($1, $2::uuid, 'all', 'marketing', 'opted_out', 'No promo', 'u-sales-1', '2026-12-20T01:00:00Z'),
              ($1, $2::uuid, 'phone', 'sales_outreach', 'granted', 'Call ok', 'u-sales-1', '2026-12-20T02:00:00Z')`,
      [wsAlpha, custOptId],
    );
    const optRet = await postSvc.createRetentionSchedule(salesActor, { customerId: custOptId, renewalDueAt: '2027-05-01T00:00:00.000Z' });
    expect(optRet.salesPushSuppressed).toBe(true);
    expect(optRet.schedule.suppressedReason).toBe('CUSTOMER_OPTED_OUT_SALES_MARKETING');
  });
});
