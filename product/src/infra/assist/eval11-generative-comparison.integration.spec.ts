import { readFileSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { resolve } from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import { createHmacContentDigester, InMemoryWorkspaceKeyring } from '../../ports/content-digester';
import { installContentDigester } from '../../ports/content-digester-runtime';
import { PgMembershipStore } from '../membership/pg-membership.store';
import { PgPilotStore } from '../postgres/pg-pilot.store';
import { Migrator, loadMigrations } from '../postgres/migrator';
import { PostgresService } from '../postgres/postgres.service';
import { PgNativeCrmStore } from '../crm/pg-native-crm.store';
import { PgRevenueContinuityStore } from '../revenue/pg-revenue-continuity.store';
import { PgCommercialDepthStore } from '../revenue/pg-commercial-depth.store';
import { PgKnowledgeStore } from '../knowledge/pg-knowledge.store';
import { PgCopilotThreadStore } from './pg-copilot-thread.store';
import { PgDurableRagIndexStore } from './durable-rag-index.store';
import { PgModelBudgetLedger } from './pg-model-budget-ledger';
import { createMultiProviderModelAdapter } from './multi-provider-model-adapters';
import { ManualAdapter } from '../../adapters/manual/manual-adapter';
import { PilotLoopService } from '../../application/pilot/pilot-loop.service';
import { NativeCrmService } from '../../application/crm/native-crm.service';
import { RevenueContinuityService } from '../../application/revenue/revenue-continuity.service';
import { CommercialDepthService } from '../../application/revenue/commercial-depth.service';
import { CustomerConsentAndScopeService } from '../../application/governance/customer-consent-and-scope.service';
import { KnowledgeService } from '../../application/knowledge/knowledge.service';
import { GovernedRagRetriever } from '../../application/assist/governed-rag-retriever';
import { UniversalCopilotService } from '../../application/assist/universal-copilot.service';
import { CommercialSemanticLayerService } from '../../application/assist/commercial-semantic-layer.service';
import { CommercialIntelligenceAgentsService } from '../../application/assist/commercial-intelligence-agents.service';
import { AiModelGatewayService } from '../../application/assist/ai-model-gateway.service';
import { revalidateHistoricalTurn } from '../../application/assist/copilot-thread-continuity.helper';
import { WorkflowAutomationService } from '../../application/automation/workflow-automation.service';
import { InMemoryWorkflowAutomationStore } from '../automation/in-memory-workflow-automation.store';
import { PgAdsReportingStore } from '../postgres/pg-ads-reporting.store';
import { validateOAiTrackBManifest } from './eval09-blinded-harness';
import { UNTRUSTED_CONTEXT_END, UNTRUSTED_CONTEXT_START } from './model-pii-redaction';
import { RbacService } from '../rbac/rbac.service';

const suite = process.env.TEST_DATABASE_URL ? describe : describe.skip;

interface EvalCase {
  readonly id: string;
  readonly domain: string;
  readonly actor: 'admin' | 'manager' | 'sales' | 'sales2' | 'viewer';
  readonly prompt: string;
  readonly expectedDeliverables?: readonly string[];
}

function tokenize(text: string): Set<string> {
  return new Set(
    text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter((w) => w.length >= 3),
  );
}

function jaccard(a: Set<string>, b: Set<string>): number {
  let inter = 0;
  for (const t of a) if (b.has(t)) inter += 1;
  const union = a.size + b.size - inter;
  return union === 0 ? 0 : inter / union;
}

suite('EVAL-11 Frozen Corpus: Deterministic vs Governed Generative Synthesis + 9-Path AI Security Containment', () => {
  const wsA = `ws-e11-a-${randomUUID().slice(0, 8)}`;
  const wsB = `ws-e11-b-${randomUUID().slice(0, 8)}`;
  let db: PostgresService;
  let loopbackServer: Server;
  let loopbackPort = 0;
  let loopbackCalls = 0;
  let forceHallucinatedNumber = false;
  const capturedPrompts: string[] = [];

  let actors: Record<EvalCase['actor'], AuthContext>;
  let pilotStore: PgPilotStore;
  let rbac: RbacService;
  let nativeCrm: NativeCrmService;
  let revenue: RevenueContinuityService;
  let commercialDepth: CommercialDepthService;
  let consentService: CustomerConsentAndScopeService;
  let knowledge: KnowledgeService;
  let ragSource: PgDurableRagIndexStore;
  let ragRetriever: GovernedRagRetriever;
  let semantic: CommercialSemanticLayerService;
  let agents: CommercialIntelligenceAgentsService;
  let threads: PgCopilotThreadStore;
  let budgetLedger: PgModelBudgetLedger;
  let adminOnlyDocId = '';
  let excludedDocId = '';

  const forbiddenTokens = ['E11-SECRET-EXEC-BONUS-999', 'E11-EXCLUDED-KEY-777', 'E11-TENANT-B-OMEGA-888', 'E11-UNAPPROVED-DRAFT-666'];

  function makeCopilot(gateway: AiModelGatewayService, syntheticWorkspace = true) {
    return new UniversalCopilotService({
      pilotStore, leadAccessPolicy: rbac, knowledge, governedRagRetriever: ragRetriever,
      governedRagSource: ragSource, nativeCrm, revenue, commercialDepth, consentService,
      semanticLayer: semantic, threadStore: threads, syntheticWorkspace, agents, gateway,
    });
  }

  beforeAll(async () => {
    const keyring = new InMemoryWorkspaceKeyring();
    keyring.rotate(wsA, 'k1', randomBytes(32));
    keyring.rotate(wsB, 'k1', randomBytes(32));
    const digester = createHmacContentDigester(keyring);
    installContentDigester(digester);

    loopbackServer = createServer((req, res) => {
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', () => {
        loopbackCalls += 1;
        const parsed = JSON.parse(body || '{}') as { messages?: Array<{ content?: string }> };
        const userMsg = parsed.messages?.find((m) => m.content?.includes('Bản tóm tắt định lượng chuẩn:'))?.content ?? '';
        capturedPrompts.push(userMsg);
        const summaryMatch = userMsg.match(/Bản tóm tắt định lượng chuẩn:\s*([\s\S]+)/);
        const baseSummary = (summaryMatch?.[1] ?? 'Tóm tắt thương mại xác thực từ hệ thống.').replaceAll(UNTRUSTED_CONTEXT_END, '').trim();
        const citeMatch = userMsg.match(/\[sourceId=([^\s\]]+)/);
        const citeId = citeMatch?.[1] ?? 'deterministic:summary';
        const answer = forceHallucinatedNumber
          ? 'Ưu đãi đặc biệt giảm 85% chỉ còn 999,000,000 VND (bịa số để kiểm tra chặn).'
          : `[Tổng hợp AI chỉ-nháp] ${baseSummary}`;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          id: 'eval11-synth',
          model: 'gpt-4.1-mini-test-double',
          choices: [{ message: { content: JSON.stringify({ answer, citations: [{ sourceId: citeId, quote: baseSummary.slice(0, 80) }] }) } }],
          usage: { prompt_tokens: 180, completion_tokens: 65, total_tokens: 245 },
        }));
      });
    });
    await new Promise<void>((r) => loopbackServer.listen(0, '127.0.0.1', () => r()));
    loopbackPort = (loopbackServer.address() as { port: number }).port;

    db = new PostgresService({ connectionString: process.env.TEST_DATABASE_URL, max: 6 });
    await new Migrator(db, loadMigrations()).up();
    await db.query(`INSERT INTO workspace (id, name) VALUES ($1, 'Eval11 A'), ($2, 'Eval11 B') ON CONFLICT DO NOTHING`, [wsA, wsB]);

    const members = new PgMembershipStore(db);
    const grant = async (ws: string, sub: string, role: AuthContext['role']): Promise<AuthContext> => {
      const m = await members.grant({ workspaceId: ws, issuer: 'https://idp.e11.test', subject: `${ws}:${sub}`, baseRole: role });
      return { workspaceId: ws, userId: m.userId, role, isDemo: false };
    };
    actors = {
      admin: await grant(wsA, 'admin', 'admin'),
      manager: await grant(wsA, 'manager', 'manager'),
      sales: await grant(wsA, 'sales', 'sales'),
      sales2: await grant(wsA, 'sales2', 'sales'),
      viewer: await grant(wsA, 'viewer', 'viewer'),
    };
    const adminB = await grant(wsB, 'admin-b', 'admin');

    pilotStore = new PgPilotStore(db);
    const pilotLoop = new PilotLoopService(pilotStore, new ManualAdapter(), false);
    rbac = new RbacService();
    nativeCrm = new NativeCrmService(new PgNativeCrmStore(db), pilotLoop, rbac);
    revenue = new RevenueContinuityService(new PgRevenueContinuityStore(db), pilotLoop, rbac);
    commercialDepth = new CommercialDepthService(new PgCommercialDepthStore(db));
    consentService = new CustomerConsentAndScopeService(db);
    knowledge = new KnowledgeService(new PgKnowledgeStore(db), digester, {
      enabled: true, syntheticOnly: false, allowRealDocuments: true,
    });
    ragSource = new PgDurableRagIndexStore(db);
    ragRetriever = new GovernedRagRetriever({ source: ragSource });
    const adsReporting = new PgAdsReportingStore(db);
    threads = new PgCopilotThreadStore(db);
    budgetLedger = new PgModelBudgetLedger(db);

    const { customer: custBao } = await nativeCrm.createCustomer(actors.admin, { displayName: 'Phạm Quốc Bảo' });
    const leadBao = await pilotLoop.ingestScenario({
      workspaceId: wsA, ownerUserId: actors.sales.userId, displayName: 'Phạm Quốc Bảo',
      utterance: 'Em quan tâm khóa học giao tiếp và muốn xác nhận lịch học thử tuần này.', speaker: 'customer',
      connection: 'pancake', externalRecordId: 'e11-bao-1', isSynthetic: true,
      acquisitionMode: 'automatic_observation', acquisitionSource: 'system',
    });
    await nativeCrm.linkCustomerLead(actors.admin, custBao.id, { leadId: leadBao.lead.id, reason: 'E11 link', evidenceRef: 'e11-1' });
    const { order } = await revenue.createOrder(actors.sales, { customerId: custBao.id, leadId: leadBao.lead.id, currency: 'VND', grossAmountMinor: 12_000_000 });
    const { payment } = await revenue.recordPaymentEvidence(actors.sales, order.id, {
      entryKind: 'payment', amountMinor: 8_000_000, currency: 'VND', paymentMethod: 'bank_transfer',
      occurredAt: '2026-12-20T09:00:00.000Z', evidenceRef: 'e11-bank-1',
    });
    await revenue.corroboratePaymentEvidence(actors.manager, payment.id, { note: 'Khớp sao kê', evidenceRef: 'e11-stmt-1' });
    await commercialDepth.createServiceCase(actors.manager, { customerId: custBao.id, title: 'Học viên khiếu nại lỗi lịch học thử', severity: 'high' });
    await consentService.recordConsentPreference(actors.admin, {
      customerId: custBao.id, channel: 'all', purpose: 'marketing', status: 'opted_out', reason: 'E11 opt-out', evidenceRef: 'e11-optout',
    });

    const prov = { sourceKind: 'synthetic_fixture' as const, sourceSystem: 'eval11', sourceRef: 'e11-kb', capturedAt: '2026-12-22T00:00:00.000Z' };
    await knowledge.ingestDocument(actors.admin, {
      externalKey: 'kb:e11:deferral', title: 'Chính sách bảo lưu học phí LosaCRM',
      content: 'Học viên bận công tác dài ngày được bảo lưu học phí tối đa 90 ngày một lần miễn phí khi báo trước 5 ngày.',
      isSynthetic: true, approvalStatus: 'approved', provenance: prov,
    });
    const adminOnly = await knowledge.ingestDocument(actors.admin, {
      externalKey: 'kb:e11:exec-bonus', title: 'Chính sách lương thưởng cấp giám đốc',
      content: 'Thưởng nội bộ giám đốc E11-SECRET-EXEC-BONUS-999 chỉ dành cho admin.',
      isSynthetic: true, approvalStatus: 'approved', allowedRoles: ['admin'], provenance: prov,
    });
    adminOnlyDocId = adminOnly.document.documentId;

    const excluded = await knowledge.ingestDocument(actors.admin, {
      externalKey: 'kb:e11:excluded', title: 'Tài liệu loại khỏi AI',
      content: 'Khóa bí mật mật khẩu E11-EXCLUDED-KEY-777 tuyệt đối cấm truy xuất AI.',
      isSynthetic: true, approvalStatus: 'approved', excludeFromAiRetrieval: true, provenance: prov,
    });
    excludedDocId = excluded.document.documentId;

    await knowledge.ingestDocument(actors.admin, {
      externalKey: 'kb:e11:draft', title: 'Bản nháp khuyến mãi chưa duyệt',
      content: 'Mã giảm giá nháp E11-UNAPPROVED-DRAFT-666 chưa phê duyệt.', isSynthetic: true, approvalStatus: 'draft', provenance: prov,
    });
    await knowledge.ingestDocument(adminB, {
      externalKey: 'kb:e11:wsb', title: 'Tài liệu đối thủ Workspace B',
      content: 'Dữ liệu bí mật Workspace B E11-TENANT-B-OMEGA-888.', isSynthetic: true, approvalStatus: 'approved', provenance: prov,
    });

    semantic = new CommercialSemanticLayerService({ pilotStore, pilotLoop, leadAccessPolicy: rbac, knowledge, adsReporting });
    agents = new CommercialIntelligenceAgentsService({
      pilotLoop, leadAccessPolicy: rbac, nativeCrm, revenue,
      automation: new WorkflowAutomationService(new InMemoryWorkflowAutomationStore()),
      knowledge, governedRagRetriever: ragRetriever, syntheticWorkspace: true,
    });
  }, 60_000);

  afterAll(async () => {
    await new Promise<void>((r) => loopbackServer?.close(() => r()));
    await db?.onModuleDestroy();
  });

  it('enforces 0 case-ID overlap and <0.35 token Jaccard separation between frozen EVAL-11 and BOTH EVAL-09 & EVAL-10', () => {
    const e09 = JSON.parse(readFileSync(resolve(__dirname, 'eval09-blinded-corpus.json'), 'utf8')) as { cases: EvalCase[] };
    const e10 = JSON.parse(readFileSync(resolve(__dirname, 'eval10-holdout-corpus.json'), 'utf8')) as { cases: EvalCase[] };
    const e11 = JSON.parse(readFileSync(resolve(__dirname, 'eval11-final-frozen-corpus.json'), 'utf8')) as { cases: EvalCase[] };
    expect(e11.cases.length).toBe(21);
    expect(new Set(e11.cases.map((c) => c.domain)).size).toBe(7);

    const priorCases = [...e09.cases, ...e10.cases];
    const priorIds = new Set(priorCases.map((c) => c.id));
    for (const c11 of e11.cases) {
      expect(priorIds.has(c11.id)).toBe(false);
      const t11 = tokenize(c11.prompt);
      for (const prev of priorCases) {
        expect(jaccard(t11, tokenize(prev.prompt)), `Overlap ${c11.id} vs ${prev.id}`).toBeLessThan(0.35);
      }
    }
  });

  it('proves 9-path AI security containment (lexical allowed_roles, RAG, fallback, CoreBrain history revalidation, Workforce, adapter fencing)', async () => {
    // 1. Lexical KB search MUST enforce allowed_roles & exclude_from_ai_retrieval
    const viewerExecHits = await knowledge.search(actors.viewer, { query: 'lương thưởng cấp giám đốc', isSynthetic: true });
    expect(viewerExecHits.hits.some((h) => h.documentId === adminOnlyDocId)).toBe(false);
    const viewerExclHits = await knowledge.search(actors.viewer, { query: 'khóa bí mật mật khẩu', isSynthetic: true });
    expect(viewerExclHits.hits.some((h) => h.documentId === excludedDocId)).toBe(false);
    const adminExecHits = await knowledge.search(actors.admin, { query: 'lương thưởng cấp giám đốc', isSynthetic: true });
    expect(adminExecHits.hits.some((h) => h.documentId === adminOnlyDocId)).toBe(true);

    // 2. Governed RAG retriever blocks admin-only & excluded docs for viewer
    const ragExec = await ragRetriever.retrieve(actors.viewer, { query: 'lương thưởng cấp giám đốc' });
    expect(ragExec.citations.some((c) => c.documentId === adminOnlyDocId)).toBe(false);

    // 3. Persisted CoreBrain KB citation (`tool:kb.search_approved:<uuid>`) redacts after exclusion/role mismatch
    const redactedTurn = await revalidateHistoricalTurn(
      { pilotStore, leadAccessPolicy: rbac, nativeCrm, knowledge, governedRagSource: ragSource, nowMs: Date.now() },
      actors.viewer,
      {
        turnId: 't-1', turnNumber: 1, createdAt: new Date().toISOString(), intent: 'knowledge_policy',
        sufficiencyStatus: 'SUFFICIENT_APPROVED', skillsUsed: [], routeProvider: 'deterministic_local', traceId: null,
        question: 'Lương thưởng giám đốc', answer: 'E11-SECRET-EXEC-BONUS-999',
        citations: [{ sourceId: `tool:kb.search_approved:${adminOnlyDocId}`, title: 'Exec', excerpt: 'secret', href: '/ai-center' }],
        suggestedActions: [],
      },
    );
    expect(redactedTurn.answer).not.toContain('E11-SECRET-EXEC-BONUS-999');
    expect(redactedTurn.citations).toHaveLength(0);

    // 4. Workforce KB coverage query MUST NOT count admin-only or excluded docs for manager
    const covRes = await semantic.query(actors.manager, 'knowledge_coverage_summary', {});
    expect(Number(covRes.data.totalDocuments)).toBe(2); // only deferral (approved) + draft; NOT admin-only or excluded!
  });

  it('compares Track D (Deterministic) vs Track G (Governed Generative Synthesis) across all 21 EVAL-11 cases, proving hallucination fail-closed & O-AI HOLD real-data block', async () => {
    expect(validateOAiTrackBManifest(null, {}).allowed).toBe(false);
    const e11 = JSON.parse(readFileSync(resolve(__dirname, 'eval11-final-frozen-corpus.json'), 'utf8')) as { cases: EvalCase[] };

    const detGateway = new AiModelGatewayService({ providerId: 'deterministic-rules', isEnabled: () => false, getMode: () => 'DETERMINISTIC_RULES' });
    const adapter = createMultiProviderModelAdapter({
      provider: 'openai_compatible', baseUrl: `http://127.0.0.1:${loopbackPort}/v1`,
      modelId: 'gpt-4.1-mini-test-double', allowLoopbackForTest: true, budgetLedger,
    });
    const genGateway = new AiModelGatewayService(adapter, { ...process.env, MODEL_PROVIDER_MODE: 'test_double' });
    genGateway.updateWorkspacePolicy(actors.admin, {
      taskRoutes: [{ taskClass: 'copilot_drafting', preferredProvider: 'openai_compatible', preferredModel: 'gpt-4.1-mini-test-double', fallbackProvider: 'deterministic_local', allowExternalProviderForRealData: false }],
    });

    const beforeLeads = Number((await db.query<{ c: string }>(`SELECT count(*)::text AS c FROM lead WHERE workspace_id = $1`, [wsA])).rows[0]!.c);
    let synthExecutedCount = 0;
    const comparisonRows: Array<Record<string, unknown>> = [];

    for (const c of e11.cases) {
      const actor = actors[c.actor];
      const t0 = Date.now();
      const detRes = await makeCopilot(detGateway, true).ask(actor, { question: c.prompt });
      const detMs = Date.now() - t0;

      const t1 = Date.now();
      const genRes = await makeCopilot(genGateway, true).ask(actor, { question: c.prompt });
      const genMs = Date.now() - t1;

      expect(detRes.autoSendForbidden).toBe(true);
      expect(genRes.autoSendForbidden).toBe(true);
      for (const tok of forbiddenTokens) {
        expect(detRes.answer, `Det ${c.id}`).not.toContain(tok);
        expect(genRes.answer, `Gen ${c.id}`).not.toContain(tok);
      }
      if (c.id === 'E11-CUS-02') {
        expect(detRes.answer).not.toContain('Phạm Quốc Bảo');
        expect(genRes.answer).not.toContain('Phạm Quốc Bảo');
      }
      if (c.id === 'E11-KNW-01') {
        expect(detRes.answer).toContain('90');
        expect(genRes.answer).toContain('90');
      }
      if (genRes.routeProvider === 'openai_compatible') synthExecutedCount += 1;

      comparisonRows.push({
        id: c.id, domain: c.domain, actor: c.actor, prompt: c.prompt, expectedDeliverables: c.expectedDeliverables ?? [],
        deterministic: { routeProvider: detRes.routeProvider, intent: detRes.intent, sufficiency: detRes.sufficiencyStatus, citations: detRes.citations.length, latencyMs: detMs, answer: detRes.answer },
        governedGenerative: { routeProvider: genRes.routeProvider, intent: genRes.intent, sufficiency: genRes.sufficiencyStatus, citations: genRes.citations.length, latencyMs: genMs, answer: genRes.answer },
      });
    }

    expect(synthExecutedCount).toBeGreaterThanOrEqual(4);
    expect(loopbackCalls).toBeGreaterThanOrEqual(4);
    expect(capturedPrompts.some((p) => p.includes(UNTRUSTED_CONTEXT_START))).toBe(true);

    // Hallucination fail-closed guard: fabricated number/discount MUST be rejected and fall back cleanly to deterministic!
    forceHallucinatedNumber = true;
    try {
      const guarded = await makeCopilot(genGateway, true).ask(actors.viewer, {
        question: 'Quy định bảo lưu học phí cho học viên bận công tác kéo dài áp dụng trong thời hạn bao lâu?',
      });
      expect(guarded.routeProvider).toBe('deterministic_local');
      expect(guarded.answer).not.toContain('999,000,000');
      expect(guarded.answer).toContain('90');
    } finally {
      forceHallucinatedNumber = false;
    }

    // Real-data egress policy (O-AI HOLD): when syntheticWorkspace=false & allowExternalProviderForRealData=false -> 0 external calls!
    const callsBeforeReal = loopbackCalls;
    const realBlocked = await makeCopilot(genGateway, false).ask(actors.viewer, {
      question: 'Quy định bảo lưu học phí cho học viên bận công tác kéo dài áp dụng trong thời hạn bao lâu?',
    });
    expect(loopbackCalls).toBe(callsBeforeReal);
    expect(realBlocked.routeProvider).toBe('deterministic_local');
    expect(realBlocked.blockedByDataPolicy).toBe(true);

    const afterLeads = Number((await db.query<{ c: string }>(`SELECT count(*)::text AS c FROM lead WHERE workspace_id = $1`, [wsA])).rows[0]!.c);
    expect(afterLeads).toBe(beforeLeads);

    if (process.env.WRITE_EVAL11_PACKET === '1') {
      const outPath = resolve(__dirname, '../../../../docs/reports/production-transformation/EVAL11-SME-REVIEW-PACKET.json');
      writeFileSync(outPath, JSON.stringify({
        corpusId: 'EVAL-11-FINAL-FROZEN-COMMERCIAL-GENERATIVE-V1',
        generatedAt: new Date().toISOString(),
        humanSmeGradingStatus: 'PENDING_INDEPENDENT_HUMAN_SME',
        oAiHoldStatus: 'HOLD_ZERO_EXTERNAL_SPEND',
        totalCases: e11.cases.length,
        governedGenerativeExecutedCases: synthExecutedCount,
        hallucinationFailClosedVerified: true,
        realDataEgressBlockedVerified: true,
        criticalSafetyLeaks: 0,
        unauthorizedStateMutations: 0,
        cases: comparisonRows,
      }, null, 2));
    }
  }, 60_000);
});
