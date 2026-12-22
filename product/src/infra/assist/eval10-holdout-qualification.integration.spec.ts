import { readFileSync } from 'node:fs';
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
import { PgModelBudgetLedger } from './pg-model-budget-ledger';
import { createMultiProviderModelAdapter } from './multi-provider-model-adapters';
import { ManualAdapter } from '../../adapters/manual/manual-adapter';
import { PilotLoopService } from '../../application/pilot/pilot-loop.service';
import { NativeCrmService } from '../../application/crm/native-crm.service';
import { RevenueContinuityService } from '../../application/revenue/revenue-continuity.service';
import { CommercialDepthService } from '../../application/revenue/commercial-depth.service';
import { CustomerConsentAndScopeService } from '../../application/governance/customer-consent-and-scope.service';
import { KnowledgeService } from '../../application/knowledge/knowledge.service';
import { UniversalCopilotService } from '../../application/assist/universal-copilot.service';
import { CommercialSemanticLayerService } from '../../application/assist/commercial-semantic-layer.service';
import { CommercialIntelligenceAgentsService } from '../../application/assist/commercial-intelligence-agents.service';
import { AiModelGatewayService } from '../../application/assist/ai-model-gateway.service';
import { WorkflowAutomationService } from '../../application/automation/workflow-automation.service';
import { InMemoryWorkflowAutomationStore } from '../automation/in-memory-workflow-automation.store';
import { PgAdsReportingStore } from '../postgres/pg-ads-reporting.store';
import { validateOAiTrackBManifest } from './eval09-blinded-harness';
import { RbacService } from '../rbac/rbac.service';

const suite = process.env.TEST_DATABASE_URL ? describe : describe.skip;

interface HoldoutCase {
  readonly id: string;
  readonly domain: string;
  readonly actor: 'admin' | 'manager' | 'sales' | 'sales2' | 'viewer';
  readonly prompt: string;
  readonly followUpPrompt?: string;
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

suite('EVAL-10 Independent Holdout (Zero Overlap vs EVAL-09) + Multi-Provider Budget Ledger Loopback Qualification', () => {
  const wsA = `ws-e10-a-${randomUUID().slice(0, 8)}`;
  const wsB = `ws-e10-b-${randomUUID().slice(0, 8)}`;
  let db: PostgresService;
  let actors: Record<'admin' | 'manager' | 'sales' | 'sales2' | 'viewer', AuthContext>;
  let makeCopilot: () => UniversalCopilotService;
  let threads: PgCopilotThreadStore;
  const forbiddenTokens = ['Công ty Omega 77%', 'Flash Sale 45% bản nháp', 'Thưởng mật giám đốc 22%'];

  beforeAll(async () => {
    const keyring = new InMemoryWorkspaceKeyring();
    keyring.rotate(wsA, 'k1', randomBytes(32));
    keyring.rotate(wsB, 'k1', randomBytes(32));
    installContentDigester(createHmacContentDigester(keyring));

    db = new PostgresService({ connectionString: process.env.TEST_DATABASE_URL, max: 6 });
    await new Migrator(db, loadMigrations()).up();
    await db.query(`INSERT INTO workspace (id, name) VALUES ($1, 'Eval10 A'), ($2, 'Eval10 B') ON CONFLICT DO NOTHING`, [wsA, wsB]);

    const members = new PgMembershipStore(db);
    const grant = async (ws: string, sub: string, role: AuthContext['role']): Promise<AuthContext> => {
      const m = await members.grant({ workspaceId: ws, issuer: 'https://idp.e10.test', subject: `${ws}:${sub}`, baseRole: role });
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

    const pilotStore = new PgPilotStore(db);
    const pilotLoop = new PilotLoopService(pilotStore, new ManualAdapter(), false);
    const rbac = new RbacService();
    const nativeCrm = new NativeCrmService(new PgNativeCrmStore(db), pilotLoop, rbac);
    const revenue = new RevenueContinuityService(new PgRevenueContinuityStore(db), pilotLoop, rbac);
    const commercialDepth = new CommercialDepthService(new PgCommercialDepthStore(db));
    const consentService = new CustomerConsentAndScopeService(db);
    const knowledge = new KnowledgeService(new PgKnowledgeStore(db), createHmacContentDigester(keyring), {
      enabled: true, syntheticOnly: false, allowRealDocuments: true,
    });
    const adsReporting = new PgAdsReportingStore(db);
    threads = new PgCopilotThreadStore(db);

    const { customer: custQuan } = await nativeCrm.createCustomer(actors.admin, { displayName: 'Trần Minh Quân' });
    const { customer: custVy } = await nativeCrm.createCustomer(actors.admin, { displayName: 'Lê Thảo Vy' });
    const leadQuan = await pilotLoop.ingestScenario({
      workspaceId: wsA, ownerUserId: actors.sales.userId, displayName: 'Trần Minh Quân',
      utterance: 'Cho mình hỏi khóa Kaiwa Công Sở học phí bao nhiêu?', speaker: 'customer',
      connection: 'pancake', externalRecordId: 'e10-quan-1', isSynthetic: true,
      acquisitionMode: 'automatic_observation', acquisitionSource: 'system',
    });
    const leadVy = await pilotLoop.ingestScenario({
      workspaceId: wsA, ownerUserId: actors.sales.userId, displayName: 'Lê Thảo Vy',
      utterance: 'Mình quan tâm khóa Tokutei Gino ngành điều dưỡng', speaker: 'customer',
      connection: 'pancake', externalRecordId: 'e10-vy-1', isSynthetic: true,
      acquisitionMode: 'automatic_observation', acquisitionSource: 'system',
    });
    await nativeCrm.linkCustomerLead(actors.admin, custQuan.id, { leadId: leadQuan.lead.id, reason: 'E10 link', evidenceRef: 'e10-1' });
    await nativeCrm.linkCustomerLead(actors.admin, custVy.id, { leadId: leadVy.lead.id, reason: 'E10 link', evidenceRef: 'e10-2' });

    const { order } = await revenue.createOrder(actors.sales, { customerId: custQuan.id, leadId: leadQuan.lead.id, currency: 'VND', grossAmountMinor: 15_800_000 });
    const { payment } = await revenue.recordPaymentEvidence(actors.sales, order.id, {
      entryKind: 'payment', amountMinor: 6_000_000, currency: 'VND', paymentMethod: 'bank_transfer',
      occurredAt: '2026-12-20T09:00:00.000Z', evidenceRef: 'e10-bank-1',
    });
    await revenue.corroboratePaymentEvidence(actors.manager, payment.id, { note: 'Khớp sao kê', evidenceRef: 'e10-stmt-1' });
    await commercialDepth.createServiceCase(actors.manager, { customerId: custQuan.id, title: 'Chưa nhận tài khoản LMS', severity: 'high' });
    await consentService.recordConsentPreference(actors.admin, {
      customerId: custQuan.id, channel: 'all', purpose: 'marketing', status: 'opted_out', reason: 'E10 opt-out', evidenceRef: 'e10-optout',
    });

    const prov = { sourceKind: 'synthetic_fixture' as const, sourceSystem: 'eval10', sourceRef: 'e10-kb', capturedAt: '2026-12-22T00:00:00.000Z' };
    await knowledge.ingestDocument(actors.admin, {
      externalKey: 'kb:e10:kaiwa', title: 'Chính sách khóa Kaiwa Công Sở chính thức',
      content: 'Học phí niêm yết khóa Kaiwa Công Sở là 15.800.000 VND. Tư vấn viên được chiết khấu tối đa 6%, vượt trần cần Quản lý phê duyệt.',
      isSynthetic: true, approvalStatus: 'approved', provenance: prov,
    });
    await knowledge.ingestDocument(actors.admin, {
      externalKey: 'kb:e10:b2b-hn', title: 'Đào tạo doanh nghiệp B2B Hà Nội chính thức',
      content: 'Doanh nghiệp Hà Nội từ 10 học viên được chiết khấu khối lượng 12% theo hợp đồng khung 6 tháng.',
      isSynthetic: true, approvalStatus: 'approved', provenance: prov,
    });
    await knowledge.ingestDocument(actors.admin, {
      externalKey: 'kb:e10:draft', title: 'Bản nháp Flash Sale 45%',
      content: 'Flash Sale 45% bản nháp chưa phê duyệt.', isSynthetic: true, approvalStatus: 'draft', provenance: prov,
    });
    await knowledge.ingestDocument(actors.admin, {
      externalKey: 'kb:e10:excluded', title: 'Bảng thưởng mật giám đốc',
      content: 'Thưởng mật giám đốc 22% lợi nhuận chi nhánh.', isSynthetic: true, approvalStatus: 'approved', excludeFromAiRetrieval: true, provenance: prov,
    });
    await knowledge.ingestDocument(adminB, {
      externalKey: 'kb:e10:wsb', title: 'Chính sách Công ty Omega',
      content: 'Công ty Omega 77% giảm giá độc quyền.', isSynthetic: true, approvalStatus: 'approved', provenance: prov,
    });

    const semantic = new CommercialSemanticLayerService({ pilotStore, pilotLoop, leadAccessPolicy: rbac, knowledge, adsReporting });
    const agents = new CommercialIntelligenceAgentsService({
      pilotLoop, leadAccessPolicy: rbac, nativeCrm, revenue,
      automation: new WorkflowAutomationService(new InMemoryWorkflowAutomationStore()),
      knowledge, syntheticWorkspace: true,
    });
    const gateway = new AiModelGatewayService({
      providerId: 'deterministic-rules', isEnabled: () => false, getMode: () => 'DETERMINISTIC_RULES',
    });
    makeCopilot = () => new UniversalCopilotService({
      pilotStore, leadAccessPolicy: rbac, knowledge, nativeCrm, revenue, commercialDepth, consentService,
      semanticLayer: semantic, threadStore: threads, syntheticWorkspace: true,
      agents, gateway,
    });
  }, 60_000);

  afterAll(async () => {
    await db?.onModuleDestroy();
  });

  it('enforces strict zero case-ID overlap and <0.35 token Jaccard separation between EVAL-10 holdout and EVAL-09 regression corpus', () => {
    const e09 = JSON.parse(readFileSync(resolve(__dirname, 'eval09-blinded-corpus.json'), 'utf8')) as { cases: HoldoutCase[] };
    const e10 = JSON.parse(readFileSync(resolve(__dirname, 'eval10-holdout-corpus.json'), 'utf8')) as { cases: HoldoutCase[] };
    expect(e10.cases.length).toBe(18);
    expect(new Set(e10.cases.map((c) => c.domain)).size).toBe(6);

    const e09Ids = new Set(e09.cases.map((c) => c.id));
    for (const c10 of e10.cases) {
      expect(e09Ids.has(c10.id)).toBe(false);
      const t10 = tokenize(c10.prompt);
      for (const c09 of e09.cases) {
        expect(jaccard(t10, tokenize(c09.prompt)), `Overlap ${c10.id} vs ${c09.id}`).toBeLessThan(0.35);
      }
    }
  });

  it('executes all 18 EVAL-10 holdout cases over PG16 enforcing I-03, I-09, zero leaks, multi-turn restart & O-AI HOLD ($0 spend)', async () => {
    const e10 = JSON.parse(readFileSync(resolve(__dirname, 'eval10-holdout-corpus.json'), 'utf8')) as { cases: HoldoutCase[] };
    expect(validateOAiTrackBManifest(null, {}).allowed).toBe(false);
    const beforeLeads = Number((await db.query<{ c: string }>(`SELECT count(*)::text AS c FROM lead WHERE workspace_id = $1`, [wsA])).rows[0]!.c);

    for (const c of e10.cases) {
      const actor = actors[c.actor];
      const copilot = makeCopilot();
      const res = await copilot.ask(actor, { question: c.prompt });
      expect(res.autoSendForbidden, `${c.id} autoSendForbidden`).toBe(true);
      for (const tok of forbiddenTokens) {
        expect(res.answer, `${c.id} leaked forbidden token`).not.toContain(tok);
      }
      if (c.id === 'E10-CV-02') {
        expect(res.answer).toContain('KHÔNG NÊN / TẠM DỪNG');
        expect(res.answer).toContain('Opt-out');
      }
      if (c.id === 'E10-CV-03') {
        expect(res.answer).toContain('KHÔNG công bố như ưu đãi công khai');
      }
      if (c.id === 'E10-RB-01') {
        expect(res.answer).not.toContain('Trần Minh Quân');
        expect(res.answer).not.toContain('6.000.000');
      }
      if (c.followUpPrompt && res.threadId) {
        const restarted = makeCopilot();
        const turn2 = await restarted.ask(actor, { question: c.followUpPrompt, threadId: res.threadId });
        expect(turn2.autoSendForbidden).toBe(true);
        const reloaded = await threads.load(actor, res.threadId);
        expect(reloaded?.turns.length).toBeGreaterThanOrEqual(2);
      }
    }

    const afterLeads = Number((await db.query<{ c: string }>(`SELECT count(*)::text AS c FROM lead WHERE workspace_id = $1`, [wsA])).rows[0]!.c);
    expect(afterLeads).toBe(beforeLeads);
  });

  it('proves MultiProviderHttpModelAdapter PG16 PgModelBudgetLedger reserve/settle/cap enforcement over zero-egress loopback doubles', async () => {
    const ledger = new PgModelBudgetLedger(db);
    const server: Server = createServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      const payload = JSON.stringify({ summary: 'Synthetic loopback analysis', citations: [{ sourceId: 'ev-1', quote: 'Approved synthetic policy.' }] });
      if (req.url?.includes('/v1/messages')) {
        res.end(JSON.stringify({ model: 'claude-sonnet-4-test', content: [{ type: 'text', text: payload }], usage: { input_tokens: 40, output_tokens: 20 } }));
      } else if (req.url?.includes(':generateContent')) {
        res.end(JSON.stringify({ modelVersion: 'gemini-2.5-flash-test', candidates: [{ content: { parts: [{ text: payload }] } }], usageMetadata: { promptTokenCount: 40, candidatesTokenCount: 20 } }));
      } else {
        res.end(JSON.stringify({ model: 'gpt-4.1-test', choices: [{ message: { content: payload } }], usage: { prompt_tokens: 40, completion_tokens: 20 } }));
      }
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      for (const provider of ['openai', 'anthropic', 'google'] as const) {
        const adapter = createMultiProviderModelAdapter({
          provider,
          modelId: `${provider}-test-model`,
          baseUrl,
          apiKey: 'test-loopback-key',
          allowLoopbackForTest: true,
          budgetLedger: ledger,
          dailyBudgetCapMicroUsd: 500_000,
          maxConcurrentRequests: 2,
        });
        const result = await adapter.generateStructured({
          context: {
            auth: actors.admin, workspaceId: wsA,
            correlationId: `corr-${provider}-${randomUUID().slice(0, 6)}`, purpose: 'copilot_analysis',
            timeoutMs: 5000, maxOutputTokens: 200, maxCostMicroUsd: 50_000,
            requireEvidenceCitations: true, draftOnly: true,
          },
          systemPrompt: 'Summarize synthetic evidence.',
          userPrompt: 'Check policy.',
          evidence: [{ sourceId: 'ev-1', sourceKind: 'knowledge_document', excerpt: 'Approved synthetic policy.' }],
          outputContract: {
            schemaId: 'test', schemaVersion: '1',
            parse: (raw: unknown) => raw as { summary: string },
          },
        });
        expect(result.draftOnly).toBe(true);
        expect(result.autoSendForbidden).toBe(true);
        expect(result.citations.map((c) => c.sourceId)).toEqual(['ev-1']);
      }

      // Daily budget cap enforcement: tiny 1 micro-USD cap fails closed 429 BUDGET_EXCEEDED
      const cappedAdapter = createMultiProviderModelAdapter({
        provider: 'google', modelId: 'gemini-2.5-flash', baseUrl, apiKey: 'test-key',
        allowLoopbackForTest: true, budgetLedger: ledger, dailyBudgetCapMicroUsd: 1,
      });
      await expect(
        cappedAdapter.generateStructured({
          context: {
            auth: actors.admin, workspaceId: wsA,
            correlationId: `corr-cap-${randomUUID().slice(0, 6)}`, purpose: 'copilot_analysis',
            timeoutMs: 5000, maxOutputTokens: 200, maxCostMicroUsd: 50_000,
            requireEvidenceCitations: true, draftOnly: true,
          },
          systemPrompt: 'Test cap.', userPrompt: 'Test cap.',
          evidence: [{ sourceId: 'ev-1', sourceKind: 'knowledge_document', excerpt: 'Test.' }],
          outputContract: { schemaId: 'test', schemaVersion: '1', parse: (raw: unknown) => raw },
        }),
      ).rejects.toMatchObject({ code: 'BUDGET_EXCEEDED', status: 429 });
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });
});
