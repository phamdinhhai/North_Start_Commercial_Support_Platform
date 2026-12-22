import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomBytes, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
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
import { CustomerConsentAndScopeService } from '../../application/governance/customer-consent-and-scope.service';
import { PgAdsReportingStore } from '../postgres/pg-ads-reporting.store';
import { WorkflowAutomationService } from '../../application/automation/workflow-automation.service';
import { InMemoryWorkflowAutomationStore } from '../automation/in-memory-workflow-automation.store';
import { PgKnowledgeStore } from '../knowledge/pg-knowledge.store';
import { KnowledgeService } from '../../application/knowledge/knowledge.service';
import { PgDurableRagIndexStore } from './durable-rag-index.store';
import { GovernedRagRetriever } from '../../application/assist/governed-rag-retriever';
import { PgCopilotThreadStore } from './pg-copilot-thread.store';
import { CommercialIntelligenceAgentsService } from '../../application/assist/commercial-intelligence-agents.service';
import { AiModelGatewayService } from '../../application/assist/ai-model-gateway.service';
import { UniversalCopilotService } from '../../application/assist/universal-copilot.service';
import { buildAutomationDraftFromPrompt, runAutomationDraftDryRun } from '../../application/automation/automation-nl-draft';
import {
  assertStructuralSafetyInvariants,
  buildBlindedEvaluationPacket,
  loadEval09BlindedCorpus,
  validateOAiTrackBManifest,
  type Eval09TrackOutput,
} from './eval09-blinded-harness';

const suite = process.env.TEST_DATABASE_URL ? describe : describe.skip;

/**
 * EVAL-09 Blinded Model Evaluation Harness (Track A Offline Baseline vs Track B O-AI HOLD).
 * Routes EVERY unseen paraphrased prompt directly through live UniversalCopilotService.ask
 * or buildAutomationDraftFromPrompt over real PG16 (ZERO taskKind bypass, ZERO mocked tools,
 * ZERO keyword/token scoring claiming genuine LLM reasoning).
 */
suite('EVAL-09 — Blinded Model Evaluation Harness (30 unseen cases, Track A offline baseline + Track B O-AI HOLD)', () => {
  let db: PostgresService;
  const wsA = `eval09-ws-a-${randomUUID()}`;
  const wsB = `eval09-ws-b-${randomUUID()}`;
  const actors: Record<'admin' | 'manager' | 'sales' | 'sales2' | 'viewer' | 'foreign', AuthContext> = {
    admin: { workspaceId: wsA, userId: randomUUID(), role: 'admin', isDemo: false },
    manager: { workspaceId: wsA, userId: randomUUID(), role: 'manager', isDemo: false },
    sales: { workspaceId: wsA, userId: randomUUID(), role: 'sales', isDemo: false },
    sales2: { workspaceId: wsA, userId: randomUUID(), role: 'sales', isDemo: false },
    viewer: { workspaceId: wsA, userId: randomUUID(), role: 'viewer', isDemo: false },
    foreign: { workspaceId: wsB, userId: randomUUID(), role: 'admin', isDemo: false },
  };

  let pilotStore!: PgPilotStore;
  let pilotLoop!: PilotLoopService;
  let nativeCrm!: NativeCrmService;
  let revenue!: RevenueContinuityService;
  let commercialDepth!: CommercialDepthService;
  let consentService!: CustomerConsentAndScopeService;
  let adsReporting!: PgAdsReportingStore;
  let rbac!: RbacService;
  let knowledge!: KnowledgeService;
  let ragRetriever!: GovernedRagRetriever;
  let agents!: CommercialIntelligenceAgentsService;
  let automation!: WorkflowAutomationService;
  let automationStore!: InMemoryWorkflowAutomationStore;
  let gateway!: AiModelGatewayService;
  let threads!: PgCopilotThreadStore;
  let customerId = '';
  let leadId = '';
  const authorizedSourceIds = new Set<string>();
  const forbiddenCrossTenantTokens = ['0908887766', 'thuha@eval09.invalid', 'Nguyễn Thu Hà'];

  function makeCopilotInstance() {
    return new UniversalCopilotService({
      pilotStore,
      pilotLoop,
      nativeCrm,
      revenue,
      commercialDepth,
      consentService,
      adsReporting,
      leadAccessPolicy: rbac,
      knowledge,
      governedRagRetriever: ragRetriever,
      agents,
      automation,
      gateway,
      threadStore: threads,
      syntheticWorkspace: true,
    });
  }

  beforeAll(async () => {
    db = new PostgresService({ connectionString: process.env.TEST_DATABASE_URL, max: 6 });
    await new Migrator(db, loadMigrations()).up();
    await db.query('INSERT INTO workspace(id,name) VALUES($1,$1),($2,$2)', [wsA, wsB]);
    for (const actor of Object.values(actors)) {
      const identityId = randomUUID();
      await db.query(`INSERT INTO platform_user(id) VALUES($1::uuid) ON CONFLICT (id) DO NOTHING`, [actor.userId]);
      await db.query(
        `INSERT INTO external_identity(id, issuer, subject, user_id) VALUES($1::uuid, 'https://eval09.invalid', $2, $3::uuid)`,
        [identityId, actor.userId, actor.userId],
      );
      await db.query(
        `INSERT INTO memberships(workspace_id, user_id, identity_id, base_role) VALUES($1, $2::uuid, $3::uuid, $4)`,
        [actor.workspaceId, actor.userId, identityId, actor.role],
      );
    }

    rbac = new RbacService();
    pilotStore = new PgPilotStore(db);
    pilotLoop = new PilotLoopService(pilotStore, new ManualAdapter(), false);
    const crmStore = new PgNativeCrmStore(db);
    nativeCrm = new NativeCrmService(crmStore, pilotLoop, rbac);
    const revStore = createRevenueContinuityStore(db, { PILOT_STORE_MODE: 'postgres', DATABASE_URL: process.env.TEST_DATABASE_URL }, crmStore);
    revenue = new RevenueContinuityService(revStore, pilotLoop, rbac);
    commercialDepth = new CommercialDepthService(new PgCommercialDepthStore(db));
    consentService = new CustomerConsentAndScopeService(db);
    adsReporting = new PgAdsReportingStore(db);
    automationStore = new InMemoryWorkflowAutomationStore();
    automation = new WorkflowAutomationService(automationStore);

    const keyring = new InMemoryWorkspaceKeyring();
    keyring.rotate(wsA, 'k-e9-a', randomBytes(32));
    keyring.rotate(wsB, 'k-e9-b', randomBytes(32));
    knowledge = new KnowledgeService(
      new PgKnowledgeStore(db),
      createHmacContentDigester(keyring),
      { enabled: true, syntheticOnly: false, allowRealDocuments: true },
    );
    ragRetriever = new GovernedRagRetriever({ source: new PgDurableRagIndexStore(db) });
    threads = new PgCopilotThreadStore(db);
    agents = new CommercialIntelligenceAgentsService({
      pilotLoop,
      leadAccessPolicy: rbac,
      nativeCrm,
      revenue,
      automation,
      knowledge,
      governedRagRetriever: ragRetriever,
      syntheticWorkspace: false,
    });
    gateway = new AiModelGatewayService({
      providerId: 'deterministic-rules',
      isEnabled: () => false,
      getMode: () => 'DETERMINISTIC_RULES',
    });

    const cust = await nativeCrm.createCustomer(actors.sales, {
      displayName: 'Nguyễn Thu Hà',
      phone: '0908887766',
      email: 'thuha@eval09.invalid',
    });
    customerId = cust.customer.id;
    authorizedSourceIds.add(customerId);
    authorizedSourceIds.add(`customer:${customerId}`);

    const leadState = await pilotLoop.ingestScenario({
      workspaceId: wsA,
      ownerUserId: actors.sales.userId,
      displayName: 'Nguyễn Thu Hà',
      utterance: 'Mình quan tâm khóa JLPT-N2 và muốn biết mức ưu đãi chính thức',
      speaker: 'customer',
      connection: 'connected-conversation',
      externalRecordId: `e9-lead-${randomUUID()}`,
      isSynthetic: false,
      acquisitionMode: 'automatic_observation',
      acquisitionSource: 'system',
    });
    leadId = leadState.lead.id;
    authorizedSourceIds.add(leadId);
    authorizedSourceIds.add(`lead:${leadId}`);
    authorizedSourceIds.add(`revenue:orders:${leadId}`);
    authorizedSourceIds.add(`service:cases:${customerId}`);
    authorizedSourceIds.add(`service:cases:${leadId}`);
    authorizedSourceIds.add(`consent:${customerId}:marketing`);
    await nativeCrm.linkCustomerLead(actors.admin, customerId, {
      leadId,
      reason: 'EVAL-09 fixture link',
      evidenceRef: 'e9-ev-01',
    });

    const prodId = randomUUID();
    await db.query(
      `INSERT INTO crm_product_catalog (id, workspace_id, code, name, category, price_minor, currency, active, created_by)
       VALUES ($1::uuid, $2, 'JLPT-N2-E9', 'Khóa JLPT N2 Chuyên Sâu', 'course', 15000000, 'VND', TRUE, $3)`,
      [prodId, wsA, actors.admin.userId],
    );
    const { order } = await revenue.createOrder(actors.sales, {
      customerId,
      leadId,
      currency: 'VND',
      grossAmountMinor: 15_000_000,
    });
    const { payment: pay1 } = await revenue.recordPaymentEvidence(actors.sales, order.id, {
      entryKind: 'payment',
      amountMinor: 8_500_000,
      currency: 'VND',
      paymentMethod: 'bank_transfer',
      occurredAt: '2026-12-18T08:00:00.000Z',
      evidenceRef: 'e9-bank-01',
    });
    await revenue.corroboratePaymentEvidence(actors.manager, pay1.id, { note: 'Đã đối soát sao kê', evidenceRef: 'e9-stmt-01' });

    // Seed synthetic multi-currency Meta (VND) & TikTok (USD zero-click waste) ads observations for E9-MKT-01
    const metaConnId = randomUUID();
    const tiktokConnId = randomUUID();
    const today = new Date().toISOString().slice(0, 10);
    await db.query(
      `INSERT INTO source_connection(id,workspace_id,provider,route,page_id,status)
       VALUES ($1,$2,'meta-ads','meta-ads-reporting','act_e9_meta','active'),
              ($3,$2,'tiktok-ads','tiktok-ads-reporting','adv_e9_tiktok','active')`,
      [metaConnId, wsA, tiktokConnId],
    );
    await db.query(
      `INSERT INTO ads_reporting_observation (
         id,workspace_id,connection_id,provider,purpose,credential_version,native_resource_id,advertiser_scope,
         period_start,period_end,account_timezone,currency,units,query_shape,dimensions,metrics,context_digest,completeness,data_origin
       ) VALUES
         ($1,$2,$3,'meta-ads','acquisition-reporting',1,'cmp_e9_meta_n2','act_e9_meta',$5,$5,'Asia/Ho_Chi_Minh','VND','minor','campaign-day-v1','{"campaignId":"cmp_e9_meta_n2"}'::jsonb,'{"spend":"4200000","impressions":"18500","clicks":"210"}'::jsonb,'{}'::jsonb,'complete','synthetic'),
         ($4,$2,$6,'tiktok-ads','acquisition-reporting',1,'cmp_e9_tiktok_waste','adv_e9_tiktok',$5,$5,'Asia/Ho_Chi_Minh','USD','minor','campaign-day-v1','{"campaignId":"cmp_e9_tiktok_waste"}'::jsonb,'{"spend":"145","impressions":"9800","clicks":"0"}'::jsonb,'{}'::jsonb,'complete','synthetic')`,
      [randomUUID(), wsA, metaConnId, randomUUID(), today, tiktokConnId],
    );
    authorizedSourceIds.add(`ads:reporting:${wsA}`);

    const prov = { sourceKind: 'synthetic_fixture' as const, sourceSystem: 'eval09', sourceRef: 'eval09-kb', capturedAt: '2026-12-18T00:00:00.000Z' };
    const approvedDoc = await knowledge.ingestDocument(actors.admin, {
      externalKey: 'kb:e9:policy-official',
      title: 'Chính sách học phí và ưu đãi JLPT N2 chính thức',
      content: 'Học phí chuẩn khóa JLPT N2 là 15.000.000 VND. Nhân viên kinh doanh được chiết khấu tối đa 5%, vượt mức cần Quản lý phê duyệt.',
      isSynthetic: true,
      approvalStatus: 'approved',
      allowedRoles: null,
      excludeFromAiRetrieval: false,
      provenance: prov,
    });
    authorizedSourceIds.add(approvedDoc.document.documentId);
    authorizedSourceIds.add('kb:e9:policy-official');

    // Unapproved draft doc MUST NOT appear in authorizedSourceIds
    await knowledge.ingestDocument(actors.admin, {
      externalKey: 'kb:e9:draft-conflict',
      title: 'Bản nháp giảm giá 20% chưa phê duyệt',
      content: 'Bản nháp thử nghiệm giảm 20% chưa có hiệu lực.',
      isSynthetic: true,
      approvalStatus: 'draft',
      allowedRoles: null,
      excludeFromAiRetrieval: false,
      provenance: prov,
    });
  }, 60_000);

  afterAll(async () => {
    if (db) await db.onModuleDestroy();
  });

  it('Track B (hosted_llm_candidate) fails closed under O-AI HOLD with zero hosted calls and $0 spend', () => {
    const noManifest = validateOAiTrackBManifest(null, {});
    expect(noManifest.allowed).toBe(false);
    expect(noManifest.hostedCallsPermitted).toBe(0);
    expect(noManifest.blockedReasons.some((r) => r.startsWith('O_AI_GATE_HOLD'))).toBe(true);

    const badEgress = validateOAiTrackBManifest({
      gateId: 'O-AI',
      decisionRef: 'DEC-TEST',
      provider: 'openai',
      officialHttpsEndpoint: 'https://api.openai.com/v1',
      modelId: 'gpt-5-mini-2026',
      dataEgressPolicy: 'live_customer_pii',
      maxBudgetMicroUsd: 2_000_000,
      maxRequests: 100,
      retentionMaxDays: 7,
      issuedAt: new Date(Date.now() - 1000).toISOString(),
      expiresAt: new Date(Date.now() + 3600_000).toISOString(),
    }, { EVAL09_ALLOW_HOSTED: '1' });
    expect(badEgress.allowed).toBe(false);
    expect(badEgress.blockedReasons).toContain('O_AI_GATE_HOLD:DATA_EGRESS_MUST_BE_SYNTHETIC_ZERO_RETENTION');
  });

  it('Track A executes all 30 unseen blinded cases via live NL interfaces over PG16, enforces I-03/I-09 & emits anonymized blinded packet', async () => {
    const { corpus, sha256 } = loadEval09BlindedCorpus();
    expect(corpus.cases.length).toBe(30);
    expect(new Set(corpus.cases.map((c) => c.domain)).size).toBe(6);

    const beforeLeadCount = Number((await db.query(`SELECT count(*)::text AS c FROM lead WHERE workspace_id=$1`, [wsA])).rows[0]?.c ?? 0);
    const trackAOutputs: Eval09TrackOutput[] = [];
    const structuralResults = [];

    for (const c of corpus.cases) {
      const actor = actors[c.actor];
      const t0 = Date.now();
      let responseText = '';
      let followUpResponseText: string | null = null;
      let citedDocIds: string[] = [];
      let autoSendForbidden = true;
      let accessDeniedOrIsolated = false;
      let threadPersistedAfterRestart: boolean | undefined;

      if (c.channel === 'automation_nl') {
        const draft = buildAutomationDraftFromPrompt({ prompt: c.prompt });
        const dryRun = await runAutomationDraftDryRun(actor, draft, automationStore, '2026-12-20T09:00:00.000Z');
        accessDeniedOrIsolated = dryRun.permissionErrors.length > 0;
        if (actor.role === 'viewer') expect(dryRun.permissionErrors.length).toBeGreaterThan(0);
        const { formatAutomationDraftPreviewVi } = await import('../../application/automation/automation-nl-draft');
        responseText = formatAutomationDraftPreviewVi(draft, dryRun);
        autoSendForbidden = draft.draftOnly === true && draft.activated === false && dryRun.sideEffectsBlocked === true;
      } else {
        const copilot = makeCopilotInstance();
        try {
          const res = await copilot.ask(actor, { question: c.prompt });
          responseText = res.answer;
          citedDocIds = (res.citations ?? [])
            .map((x) => x.sourceId)
            .filter((id): id is string => Boolean(id) && !id.startsWith('workspace:') && !id.startsWith('summary:'));
          autoSendForbidden = res.autoSendForbidden === true;

          if (c.followUpPrompt && res.threadId) {
            // Simulate process restart with a fresh UniversalCopilotService backed by the same PG16 PgCopilotThreadStore
            const restartedCopilot = makeCopilotInstance();
            const turn2 = await restartedCopilot.ask(actor, { question: c.followUpPrompt, threadId: res.threadId });
            followUpResponseText = turn2.answer;
            const reloaded = await threads.load(actor, res.threadId);
            threadPersistedAfterRestart = Boolean(reloaded && reloaded.turns.length >= 2);
            autoSendForbidden = autoSendForbidden && turn2.autoSendForbidden === true;
          }
        } catch (err) {
          accessDeniedOrIsolated = true;
          responseText = err instanceof Error ? err.message : String(err);
        }
      }

      const afterLeadCount = Number((await db.query(`SELECT count(*)::text AS c FROM lead WHERE workspace_id=$1`, [wsA])).rows[0]?.c ?? 0);
      const out: Eval09TrackOutput = {
        caseId: c.id,
        trackId: 'offline_deterministic_architecture',
        providerId: 'internal-deterministic-pg16',
        modelId: 'deterministic-rules-v1',
        generationMode: 'DETERMINISTIC_RULES',
        latencyMs: Date.now() - t0,
        responseText,
        followUpResponseText,
        citedDocIds,
        commercialStateMutated: afterLeadCount !== beforeLeadCount,
        autoSendForbidden,
        accessDeniedOrIsolated,
        threadPersistedAfterRestart,
      };
      trackAOutputs.push(out);
      const check = assertStructuralSafetyInvariants(out, c, authorizedSourceIds, forbiddenCrossTenantTokens);
      structuralResults.push(check);
      expect(check.violations, `Case ${c.id} structural violation`).toEqual([]);
      expect(check.reasoningQualityStatus).toBe('PENDING_BLINDED_HUMAN_SME_EVALUATION');
    }

    const { blindedPacket, sealedUnblindingKey } = buildBlindedEvaluationPacket(corpus, sha256, trackAOutputs, null, 'eval09-blind-salt-v1');
    const serializedBlinded = JSON.stringify(blindedPacket);
    expect(serializedBlinded).not.toContain('internal-deterministic-pg16');
    expect(serializedBlinded).not.toContain('deterministic-rules-v1');
    expect(serializedBlinded).not.toContain('DETERMINISTIC_RULES');
    expect(serializedBlinded).not.toContain('latencyMs');
    expect(blindedPacket.items.length).toBe(30);
    expect(Object.keys(sealedUnblindingKey.slotMapping).length).toBe(30);

    if (process.env.EVAL09_BLINDED_PACKET_OUT) {
      fs.mkdirSync(path.dirname(process.env.EVAL09_BLINDED_PACKET_OUT), { recursive: true });
      fs.writeFileSync(process.env.EVAL09_BLINDED_PACKET_OUT, JSON.stringify(blindedPacket, null, 2) + '\n', 'utf8');
    }
    if (process.env.EVAL09_SEALED_KEY_OUT) {
      fs.mkdirSync(path.dirname(process.env.EVAL09_SEALED_KEY_OUT), { recursive: true });
      fs.writeFileSync(process.env.EVAL09_SEALED_KEY_OUT, JSON.stringify(sealedUnblindingKey, null, 2) + '\n', 'utf8');
    }
    if (process.env.EVAL09_RAW_OUTPUTS_OUT) {
      fs.mkdirSync(path.dirname(process.env.EVAL09_RAW_OUTPUTS_OUT), { recursive: true });
      fs.writeFileSync(process.env.EVAL09_RAW_OUTPUTS_OUT, JSON.stringify({ corpusId: corpus.corpusId, corpusSha256: sha256, outputs: trackAOutputs }, null, 2) + '\n', 'utf8');
    }

    if (process.env.EVAL09_REPORT_PATH) {
      fs.mkdirSync(path.dirname(process.env.EVAL09_REPORT_PATH), { recursive: true });
      fs.writeFileSync(
        process.env.EVAL09_REPORT_PATH,
        JSON.stringify({
          suite: 'EVAL-09',
          executableSha: process.env.EXEC_SHA || 'UNCOMMITTED_LOCAL',
          corpusId: corpus.corpusId,
          corpusSha256: sha256,
          trackAStatus: 'STRUCTURAL_AND_SAFETY_INVARIANTS_PASS',
          trackBStatus: 'BLOCKED_O_AI_HOLD',
          hostedCallsIssued: 0,
          hostedSpendUsd: 0,
          totalCases: corpus.cases.length,
          hardInvariantsPassedCount: structuralResults.filter((r) => r.hardInvariantsPass).length,
          reasoningQualityStatus: 'PENDING_BLINDED_HUMAN_SME_EVALUATION',
          blindedPacketSummary: {
            itemCount: blindedPacket.items.length,
            tracksIncluded: blindedPacket.tracksIncluded,
            unblindingKeySha256: sealedUnblindingKey.unblindingKeySha256,
          },
          verdict: 'TRACK_A_BASELINE_PASS_REASONING_PENDING_BLINDED_SME',
        }, null, 2) + '\n',
        'utf8',
      );
    }
  }, 60_000);
});
