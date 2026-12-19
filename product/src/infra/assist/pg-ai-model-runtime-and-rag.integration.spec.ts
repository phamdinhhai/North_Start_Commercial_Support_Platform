import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomBytes, randomUUID } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import { createHmacContentDigester, InMemoryWorkspaceKeyring } from '../../ports/content-digester';
import type { CommercialToolRegistry } from '../../ports/commercial-tool-registry';
import type { ModelProvider } from '../../ports/model-provider';
import { PostgresService } from '../postgres/postgres.service';
import { Migrator, loadMigrations } from '../postgres/migrator';
import { AesGcmModelCredentialCustody } from '../../application/assist/model-credential-custody';
import { ModelManagementService } from '../../application/assist/model-management.service';
import { CoreBrainService } from '../../application/assist/core-brain.service';
import { CORE_BRAIN_AGENT_ID } from '../../application/assist/core-brain.helpers';
import { CommercialIntelligenceAgentsService } from '../../application/assist/commercial-intelligence-agents.service';
import { GovernedRagRetriever } from '../../application/assist/governed-rag-retriever';
import { PgDurableAgentRuntimeStore } from './pg-durable-agent-runtime.store';
import { chunkKnowledgeText } from '../../domain/knowledge/knowledge';
import { PgKnowledgeStore } from '../knowledge/pg-knowledge.store';
import { LocalPythonSemanticBridge, PgDurableRagIndexStore } from './durable-rag-index.store';
import type { ModelManagementStore } from '../../ports/model-management-store';

const suite = process.env.TEST_DATABASE_URL ? describe : describe.skip;

const stubTelemetry = (providerId: string, modelId: string) => Object.freeze({
  providerId, modelId, promptTokens: 10, completionTokens: 10, totalTokens: 20,
  applicationEstimatedBudgetMicroUsd: 2, postCallObservedCostMicroUsd: 1, configuredMaxCostMicroUsd: 100,
  estimatedCostMicroUsd: 1, vendorBillingCapEnforced: false as const, budgetDisclosure: 'test',
  latencyMs: 1, timedOut: false,
});

suite('§9 AI Per-Connection Encrypted Custody, Pre-Step Core Brain Persistence & Durable PG16 RAG + E5/mMARCO (PG16)', () => {
  let db: PostgresService;
  const wsA = `ai-runtime-a-${randomUUID()}`;
  const wsB = `ai-runtime-b-${randomUUID()}`;
  const adminA: AuthContext = { workspaceId: wsA, userId: 'ai-admin-a', role: 'admin', isDemo: false };
  const salesA: AuthContext = { workspaceId: wsA, userId: 'ai-sales-a', role: 'sales', isDemo: false };
  const adminB: AuthContext = { workspaceId: wsB, userId: 'ai-admin-b', role: 'admin', isDemo: false };
  const keyring = new InMemoryWorkspaceKeyring();
  keyring.rotate(wsA, 'k-rag-a', randomBytes(32));
  keyring.rotate(wsB, 'k-rag-b', randomBytes(32));
  const digester = createHmacContentDigester(keyring);

  beforeAll(async () => {
    db = new PostgresService({ connectionString: process.env.TEST_DATABASE_URL, max: 6 });
    await new Migrator(db, loadMigrations()).up();
    await db.query('INSERT INTO workspace(id,name) VALUES($1,$1),($2,$2)', [wsA, wsB]);
  });

  afterAll(async () => {
    await db?.onModuleDestroy();
  });

  it('enforces per-connection AES-256-GCM+HKDF+AAD credential custody in PG16 (zero plaintext, zero shared env fallback, RBAC & tamper-proof)', async () => {
    const custody = new AesGcmModelCredentialCustody({ masterKey: randomBytes(32), activeKid: 'k-ai-test-1' });
    const capturedKeys: string[] = [];
    const stubProvider = (apiKey: string | undefined): ModelProvider => {
      if (apiKey) capturedKeys.push(apiKey);
      return {
        providerId: 'openai-test-double',
        isEnabled: () => true,
        generateStructured: async (req) => {
          const parsed = JSON.parse(req.userPrompt) as { modelId: string; nonce: string; probeSourceId: string };
          return Object.freeze({
            generationMode: 'MODEL_ASSISTED_TEST_DOUBLE' as const,
            output: req.outputContract.parse({ status: 'ok', qualifiedModelId: parsed.modelId, echoNonce: parsed.nonce }),
            citations: Object.freeze([{ sourceId: parsed.probeSourceId, quote: parsed.nonce }]),
            telemetry: stubTelemetry('openai-test-double', parsed.modelId),
            review: 'REQUIRES_HUMAN_REVIEW' as const,
            autoSendForbidden: true as const,
            draftOnly: true as const,
          });
        },
      };
    };

    const mgmt = new ModelManagementService(
      db as unknown as ModelManagementStore,
      ({ apiKey }) => stubProvider(apiKey),
      fetch,
      { credentialCustody: custody },
    );

    const secretA = 'sk-proj-connection-A-secret-' + randomBytes(8).toString('hex');
    const secretB = 'sk-ant-connection-B-secret-' + randomBytes(8).toString('hex');
    const connA = await mgmt.addConnection(adminA, { provider: 'openai', displayName: 'OpenAI Prod Hosted', baseUrl: 'https://api.openai.com/v1' });
    const connB = await mgmt.addConnection(adminA, { provider: 'anthropic', displayName: 'Anthropic Hosted', baseUrl: 'https://api.anthropic.com/v1' });

    // Non-admin CANNOT store or revoke credentials
    await expect(mgmt.setConnectionCredential(salesA, connA.connectionId, { apiKey: secretA })).rejects.toMatchObject({ status: 403 });

    // Store per-connection encrypted credentials -> raw PG column stores ONLY enc:v1:..., NEVER plaintext!
    const updatedA = await mgmt.setConnectionCredential(adminA, connA.connectionId, { apiKey: secretA });
    await mgmt.setConnectionCredential(adminA, connB.connectionId, { apiKey: secretB });
    expect(updatedA.credentialConfigured).toBe(true);
    expect(JSON.stringify(updatedA)).not.toContain(secretA);

    const rawRowA = (await db.query<{ credential_ref: string }>('SELECT credential_ref FROM ai_model_connection WHERE id=$1', [connA.connectionId])).rows[0]!;
    expect(rawRowA.credential_ref.startsWith('enc:v1:k-ai-test-1:')).toBe(true);
    expect(rawRowA.credential_ref).not.toContain(secretA);

    // Register, qualify `structured_output` ONLY & assign Connection A -> per-capability enforcement!
    await mgmt.registerModel(adminA, connA.connectionId, { modelId: 'gpt-4o-mini', displayName: 'GPT-4o Mini' });
    const qualRes = await mgmt.qualifyModel(adminA, connA.connectionId, 'gpt-4o-mini', { capability: 'structured_output' });
    expect(qualRes.verifiedCapability).toBe('structured_output');
    expect(qualRes.connection.models[0]!.qualifiedCapabilities).toEqual(['structured_output']);
    await mgmt.assign(adminA, { task: 'complex_reasoning', connectionId: connA.connectionId, modelId: 'gpt-4o-mini' });
    capturedKeys.length = 0;
    const resolved = await mgmt.resolveProvider(adminA, 'complex_reasoning', 'structured_output');
    expect(resolved).not.toBeNull();
    expect(capturedKeys).toEqual([secretA]);
    // Unqualified `tool_calling` capability MUST fail closed (no blanket qualification!)
    await expect(mgmt.resolveProvider(adminA, 'complex_reasoning', 'tool_calling')).rejects.toMatchObject({ status: 403 });
    await mgmt.qualifyModel(adminA, connA.connectionId, 'gpt-4o-mini', { capability: 'tool_calling' });
    expect(await mgmt.resolveProvider(adminA, 'complex_reasoning', 'tool_calling')).not.toBeNull();

    // Copying Connection B's encrypted ciphertext into Connection A fails AAD verification!
    const rawRowB = (await db.query<{ credential_ref: string }>('SELECT credential_ref FROM ai_model_connection WHERE id=$1', [connB.connectionId])).rows[0]!;
    await db.query('UPDATE ai_model_connection SET credential_ref=$1 WHERE id=$2', [rawRowB.credential_ref, connA.connectionId]);
    await expect(mgmt.resolveProvider(adminA, 'complex_reasoning')).rejects.toThrow();

    // Revoking Connection A credential fails closed (NO shared env fallback!)
    const revoked = await mgmt.revokeConnectionCredential(adminA, connA.connectionId);
    expect(revoked.credentialConfigured).toBe(false);
    await expect(mgmt.resolveProvider(adminA, 'complex_reasoning')).rejects.toThrow();
  });

  it('persists Core Brain run as running BEFORE tool calls, records step-by-step trace, handles cancellation & enforces RBAC on listRuns/getRun', async () => {
    const runtimeStore = new PgDurableAgentRuntimeStore(db);
    let observedRunningRowDuringTool: { status: string; stepCount: number } | null = null;

    const tools: CommercialToolRegistry = {
      listAuthorizedTools: () => [{
        toolId: 'crm.read_lead_context', version: '1.0', description: 'Read lead',
        effectClass: 'R0_READ', allowedRoles: ['admin', 'manager', 'sales'],
        maxOutputBytes: 4096, timeoutMs: 5000, draftOnly: true, requiresHumanReviewForEffect: true,
      }],
      executeTool: async (actor, toolId) => {
        if (!actor) throw new Error('UNAUTHORIZED');
        // Prove run is ALREADY persisted in PG16 as `running` with plan step #1 BEFORE tool returns!
        const running = await runtimeStore.listRuns(actor.workspaceId, { limit: 5 });
        const active = running.find((r) => r.status === 'running');
        if (active) {
          const detail = await runtimeStore.getRun(actor.workspaceId, active.id);
          observedRunningRowDuringTool = { status: active.status, stepCount: detail?.steps.length ?? 0 };
        }
        return Object.freeze({
          toolId, version: '1.0', effectClass: 'R0_READ' as const, workspaceId: actor.workspaceId,
          actorUserId: actor.userId, executedAt: new Date().toISOString(), durationMs: 5,
          data: { openLeads: 14, responseRate: 0.85 },
          provenance: { source: 'test-stub', readOnly: true },
          autoSendForbidden: true as const, commercialStateMutated: false as const,
        }) as never;
      },
    };

    const makeStubModel = (): ModelProvider => ({
      providerId: 'core-brain-test-double',
      isEnabled: () => true,
      generateStructured: async (req) => {
        const isPlan = req.outputContract.schemaId === 'north_start_core_brain_plan';
        const output = isPlan
          ? req.outputContract.parse({ goal: 'Inspect open leads', toolId: 'crm.read_lead_context', toolInput: {}, completionCriteria: ['Cite openLeads'] })
          : req.outputContract.parse({ answer: 'Workspace has 14 open leads with 85% response rate.' });
        return Object.freeze({
          generationMode: 'MODEL_ASSISTED_TEST_DOUBLE' as const,
          output,
          citations: Object.freeze(req.evidence.map((e) => ({ sourceId: e.sourceId, quote: 'openLeads:14' }))),
          telemetry: stubTelemetry('core-brain-test-double', 'stub'),
          review: 'REQUIRES_HUMAN_REVIEW' as const,
          autoSendForbidden: true as const,
          draftOnly: true as const,
        });
      },
    });

    const coreBrain = new CoreBrainService({ tools, fallbackProvider: makeStubModel(), durableRuntimeStore: runtimeStore });
    const res = await coreBrain.ask(adminA, { question: 'Bao nhieu lead dang mo?', maxToolSteps: 1 });
    expect(res.persistedReceipt).toBe(true);
    expect(res.runId).toBeTruthy();
    expect(res.numericVerification.verified).toBe(true);
    expect(observedRunningRowDuringTool).toEqual({ status: 'running', stepCount: 1 });

    // Fresh service instance reads durable run + step-by-step trace after restart!
    const afterRestart = new CoreBrainService({ tools, fallbackProvider: makeStubModel(), durableRuntimeStore: runtimeStore });
    const runs = await afterRestart.listRuns(adminA, { limit: 10 });
    expect(runs.some((r) => r.id === res.runId && r.status === 'completed')).toBe(true);
    const detail = await afterRestart.getRun(adminA, res.runId!);
    expect(detail.steps.map((s) => s.toolId)).toEqual(['core_brain.plan', 'crm.read_lead_context', 'core_brain.verify']);

    // RBAC: sales CANNOT inspect admin's run (`403 FORBIDDEN`) and sees empty list for own runs!
    expect(await afterRestart.listRuns(salesA, { limit: 10 })).toHaveLength(0);
    await expect(afterRestart.getRun(salesA, res.runId!)).rejects.toMatchObject({ status: 403 });

    // Cancellation mid-run persists terminal status = 'cancelled' with pre-cancel step preserved!
    const ac = new AbortController();
    const cancelTools: CommercialToolRegistry = {
      listAuthorizedTools: tools.listAuthorizedTools,
      executeTool: async (actor, toolId, input) => {
        ac.abort();
        return tools.executeTool(actor, toolId, input);
      },
    };
    const cancelBrain = new CoreBrainService({ tools: cancelTools, fallbackProvider: makeStubModel(), durableRuntimeStore: runtimeStore });
    await expect(cancelBrain.ask(adminA, { question: 'Test cancel mid run', maxToolSteps: 1, signal: ac.signal })).rejects.toMatchObject({ status: 409 });
    const latestRuns = await afterRestart.listRuns(adminA, { limit: 5 });
    expect(latestRuns.some((r) => r.status === 'cancelled')).toBe(true);

    // §7 Interrupted-run recovery: orphaned `running` Core Brain run is fenced to `failed` with INTERRUPTED_RUN_RECOVERED (admin/manager only)
    const orphaned = await runtimeStore.createRun({
      workspaceId: wsA, agentId: CORE_BRAIN_AGENT_ID, agentVersion: '1.0', triggerKind: 'manual',
      generationMode: 'MODEL_ASSISTED_TEST_DOUBLE', actorUserId: adminA.userId, actorRole: 'admin',
      inputSummary: { requestId: 'orphan-req', question: 'Orphaned run' }, budgetTokensMax: 1000, timeoutMs: 30_000,
    });
    await expect(afterRestart.recoverInterruptedRuns(salesA, { staleAfterMs: 0 })).rejects.toMatchObject({ status: 403 });
    const recovered = await afterRestart.recoverInterruptedRuns(adminA, { staleAfterMs: 0 });
    expect(recovered.recoveredRunIds).toContain(orphaned.id);
    const orphanDetail = await afterRestart.getRun(adminA, orphaned.id);
    expect(orphanDetail.run.status).toBe('failed');
    expect(orphanDetail.run.errorCode).toBe('INTERRUPTED_RUN_RECOVERED');
    expect(orphanDetail.steps.some((s) => s.toolId === 'core_brain.recover')).toBe(true);
  });

  it('retrieves ONLY approved active workspace chunks from PG16 PgDurableRagIndexStore, survives restart & revokes immediately, and runs offline local E5/mMARCO bridge', async () => {
    const knowledgeStore = new PgKnowledgeStore(db);
    const seedDoc = async (actor: AuthContext, key: string, title: string, content: string, approve: boolean) => {
      const res = await knowledgeStore.ingestRevision({
        workspaceId: actor.workspaceId,
        actorId: actor.userId,
        externalKey: key,
        title,
        content,
        contentDigest: digester.digest(actor.workspaceId, 'envelope', content),
        isSynthetic: true,
        category: 'tuition_policy',
        approvalStatus: 'draft',
        approvedBy: null,
        approvedAt: null,
        effectiveFrom: null,
        effectiveUntil: null,
        provenance: {
          sourceKind: 'policy_doc',
          sourceSystem: 'north-start',
          sourceRef: key,
          capturedAt: '2026-12-18T08:00:00.000Z',
        },
        retention: { mode: 'retain_indefinitely' },
        chunks: chunkKnowledgeText(content),
      });
      if (approve) {
        await knowledgeStore.approveDocument({
          workspaceId: actor.workspaceId,
          documentId: res.document.documentId,
          actorId: actor.userId,
          expectedRevision: res.revision.revisionNumber,
          approvedAtIso: '2026-12-18T08:01:00.000Z',
          note: 'Approved for RAG test',
        });
      }
      return res.document;
    };

    const approvedDoc = await seedDoc(
      adminA,
      'tuition-ielts-2026',
      'Chinh sach hoc phi IELTS 2026',
      'Hoc phi khoa IELTS Intensive 2026 la 12.500.000 VND cho 48 buoi hoc. Hoan 100% hoc phi trong 7 ngay dau.',
      true,
    );
    await seedDoc(
      adminA,
      'schedule-sat-2026',
      'Lich khai giang khoa SAT Foundation 2026',
      'Khoa SAT Foundation 2026 gom 60 buoi hoc, khai giang vao thu Hai tuan dau thang 9 tai co so quan 3.',
      true,
    );
    await seedDoc(
      adminA,
      'attendance-rules-2026',
      'Quy dinh diem danh va bao luu',
      'Hoc vien duoc bao luu toi da 30 ngay voi don xac nhan cua co van hoc tap.',
      true,
    );
    await seedDoc(
      adminA,
      'draft-secret-discount',
      'Du thao giam gia bi mat',
      'Hoc phi giam 90% chi con 1.000.000 VND (chua duyet).',
      false,
    );
    await seedDoc(
      adminB,
      'wsb-tuition-2026',
      'Workspace B hoc phi IELTS',
      'Hoc phi Workspace B IELTS la 99.000.000 VND.',
      true,
    );

    // Fresh store instance (simulating restart) + GovernedRagRetriever + offline local E5/mMARCO bridge!
    const ragSource = new PgDurableRagIndexStore(db);
    const localBridge = new LocalPythonSemanticBridge({ timeoutMs: 60_000 });
    try {
      const retriever = new GovernedRagRetriever({
        source: ragSource,
        embeddingProvider: localBridge,
        reranker: localBridge.asReranker(),
      });
      const ragStarted = Date.now();
      const result = await retriever.retrieve(adminA, { query: 'Hoc phi khoa IELTS 2026 va chinh sach hoan phi?', limit: 5 });
      const ragLatencyMs = Date.now() - ragStarted;
      expect(result.status).toBe('GROUNDED');
      expect(result.citations.length).toBeGreaterThanOrEqual(1);
      // Top-1 ranking accuracy across 3 approved docs: IELTS doc MUST rank #1!
      expect(result.citations[0]!.documentId).toBe(approvedDoc.documentId);
      expect(result.citations[0]!.excerpt).toContain('12.500.000');
      expect(result.citations.some((h) => h.excerpt.includes('chua duyet') || h.excerpt.includes('99.000.000'))).toBe(false);
      expect(ragLatencyMs).toBeLessThan(60_000);
      // W07-04 AC1: When REQUIRE_LOCAL_SEMANTIC_RAG=1 (cached-weight host with HF_HUB_OFFLINE=1), strictly assert hybrid_e5_semantic + rerankerUsed=true (ZERO silent fallback!).
      const requireSemantic = process.env.REQUIRE_LOCAL_SEMANTIC_RAG === '1';
      if (requireSemantic) {
        expect(result.retrievalMode).toBe('hybrid_e5_semantic');
      } else {
        expect(['hybrid_e5_semantic', 'lexical_vietnamese_fallback']).toContain(result.retrievalMode);
      }

      // §7 Composed CoreBrain -> CommercialIntelligenceAgentsService (`kb.search_approved`) -> GovernedRagRetriever -> PgDurableRagIndexStore + LocalPythonSemanticBridge!
      const agentsWithSemantic = new CommercialIntelligenceAgentsService({
        pilotLoop: { get: async () => undefined },
        leadAccessPolicy: { canAccessLead: () => true } as never,
        nativeCrm: { getCustomer: async () => ({} as never), getProfile: async () => ({} as never) },
        revenue: { listOrders: async () => ({ items: [] } as never), listQuotes: async () => ({ items: [] } as never) },
        automation: { getRules: async () => [], listActions: async () => [], listRuns: async () => [] } as never,
        knowledge: { listDocuments: async () => [], search: async () => ({ hits: [], totalCandidates: 0 }) } as never,
        governedRagRetriever: retriever,
        syntheticWorkspace: true,
      });
      const ragToolOut = await agentsWithSemantic.toolRegistry.executeTool(adminA, 'kb.search_approved', { query: 'Hoc phi khoa IELTS 2026', limit: 5 });
      const ragData = ragToolOut.data as { status: string; retrievalMode: string; rerankerUsed: boolean; citations: Array<{ documentId: string }> };
      expect(ragData.status).toBe('GROUNDED');
      expect(ragData.citations[0]!.documentId).toBe(approvedDoc.documentId);
      if (requireSemantic) {
        expect(ragData.retrievalMode).toBe('hybrid_e5_semantic');
        expect(ragData.rerankerUsed).toBe(true);
      } else {
        expect(['hybrid_e5_semantic', 'lexical_vietnamese_fallback']).toContain(ragData.retrievalMode);
        expect(ragData.rerankerUsed).toBe(ragData.retrievalMode === 'hybrid_e5_semantic');
      }
      console.log('[§7-COMPOSED-RAG-PROOF]', JSON.stringify({ retrievalMode: ragData.retrievalMode, rerankerUsed: ragData.rerankerUsed, status: ragData.status, citations: ragData.citations.length }));

      // Separate explicit fallback verification when semantic bridge is disabled/absent: honest lexical_vietnamese_fallback + rerankerUsed=false!
      const lexicalOnlyAgents = new CommercialIntelligenceAgentsService({
        pilotLoop: { get: async () => undefined },
        leadAccessPolicy: { canAccessLead: () => true } as never,
        nativeCrm: { getCustomer: async () => ({} as never), getProfile: async () => ({} as never) },
        revenue: { listOrders: async () => ({ items: [] } as never), listQuotes: async () => ({ items: [] } as never) },
        automation: { getRules: async () => [], listActions: async () => [], listRuns: async () => [] } as never,
        knowledge: { listDocuments: async () => [], search: async () => ({ hits: [], totalCandidates: 0 }) } as never,
        governedRagRetriever: new GovernedRagRetriever({ source: ragSource }),
        syntheticWorkspace: true,
      });
      const lexOut = (await lexicalOnlyAgents.toolRegistry.executeTool(adminA, 'kb.search_approved', { query: 'Hoc phi khoa IELTS 2026', limit: 5 })).data as { retrievalMode: string; rerankerUsed: boolean };
      expect(lexOut.retrievalMode).toBe('lexical_vietnamese_fallback');
      expect(lexOut.rerankerUsed).toBe(false);

      // W07-04 AC3: Invoke CoreBrainService.ask() end-to-end through kb.search_approved -> PG16 -> E5/mMARCO!
      let brainStep = 0;
      const ragBrain = new CoreBrainService({
        tools: agentsWithSemantic.toolRegistry,
        durableRuntimeStore: new PgDurableAgentRuntimeStore(db),
        fallbackProvider: {
          providerId: 'rag-brain-test',
          isEnabled: () => true,
          generateStructured: async (req) => {
            brainStep += 1;
            const out = brainStep === 1
              ? {
                goal: 'Lookup approved IELTS 2026 tuition policy',
                toolId: 'kb.search_approved',
                toolInput: { query: 'Hoc phi khoa IELTS 2026', limit: 3 },
                completionCriteria: ['Return approved tuition amount with citation'],
              }
              : { answer: 'Hoc phi IELTS Intensive 2026 la 12.500.000 VND theo tai lieu da duyet.' };
            return Object.freeze({
              generationMode: 'MODEL_ASSISTED_TEST_DOUBLE' as const,
              output: req.outputContract.parse(out),
              citations: Object.freeze([{ sourceId: approvedDoc.documentId, quote: '12.500.000 VND' }]),
              telemetry: stubTelemetry('rag-brain-test', 'rag-m'),
              review: 'REQUIRES_HUMAN_REVIEW' as const, autoSendForbidden: true as const, draftOnly: true as const,
            });
          },
        },
      });
      const brainAsk = await ragBrain.ask(adminA, { question: 'Hoc phi khoa IELTS 2026 la bao nhieu?', maxToolSteps: 2 });
      expect(brainAsk.toolsInvoked).toContain('kb.search_approved');
      expect(brainAsk.answer).toContain('12.500.000');

      // W07-04 AC2: Explicit runtime bridge-crash degradation test -> honest lexical_vietnamese_fallback + rerankerUsed=false!
      const crashingRetriever = new GovernedRagRetriever({
        source: ragSource,
        embeddingProvider: {
          modelId: 'crashing-embedder',
          dimension: 384,
          embedQuery: async () => { throw new Error('INJECTED_EMBEDDING_BRIDGE_CRASH'); },
          embedPassages: async () => { throw new Error('INJECTED_EMBEDDING_BRIDGE_CRASH'); },
        },
        reranker: {
          modelId: 'crashing-reranker',
          score: async () => { throw new Error('INJECTED_RERANKER_CRASH'); },
        },
      });
      const crashDegraded = await crashingRetriever.retrieve(adminA, { query: 'Hoc phi khoa IELTS 2026', limit: 3 });
      expect(crashDegraded.status).toBe('GROUNDED');
      expect(crashDegraded.retrievalMode).toBe('lexical_vietnamese_fallback');
      expect(crashDegraded.rerankerUsed).toBe(false);

      // Tombstone the approved doc -> fetch-time authorization IMMEDIATELY excludes it with ZERO stale cache!
      await knowledgeStore.tombstoneDocument({
        workspaceId: adminA.workspaceId,
        documentId: approvedDoc.documentId,
        actorId: adminA.userId,
        reason: 'Policy revoked by owner',
      });
      const afterRevoke = await retriever.retrieve(adminA, { query: 'Hoc phi khoa IELTS 2026', limit: 5 });
      expect(afterRevoke.citations.some((c) => c.documentId === approvedDoc.documentId)).toBe(false);
    } finally {
      localBridge.close();
    }
  }, 120_000);
});
