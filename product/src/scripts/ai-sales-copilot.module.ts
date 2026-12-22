import { Module } from '@nestjs/common';
import { ManualAdapter } from '../adapters/manual/manual-adapter';
import { AiCenterController } from '../api/ai-center.controller';
import { AiSalesCopilotController } from '../api/ai-sales-copilot.controller';
import { AiModelGatewayService } from '../application/assist/ai-model-gateway.service';
import { AiSalesCopilotService } from '../application/assist/ai-sales-copilot.service';
import { CommercialIntelligenceAgentsService } from '../application/assist/commercial-intelligence-agents.service';
import { CommercialSemanticLayerService } from '../application/assist/commercial-semantic-layer.service';
import { CommercialSkillRunnerService } from '../application/assist/commercial-skill-runner.service';
import { DurableAgentRuntimeService } from '../application/assist/durable-agent-runtime.service';
import { MarketingIntelligenceAgentService } from '../application/assist/marketing-intelligence-agent.service';
import { UniversalCopilotService } from '../application/assist/universal-copilot.service';
import { MultimodalVisionService } from '../application/assist/multimodal-vision.service';
import { ModelManagementService } from '../application/assist/model-management.service';
import { CoreBrainService } from '../application/assist/core-brain.service';
import { GovernedRagRetriever } from '../application/assist/governed-rag-retriever';
import { createMultiProviderModelAdapter } from '../infra/assist/multi-provider-model-adapters';
import { LocalPythonSemanticBridge, PgDurableRagIndexStore } from '../infra/assist/durable-rag-index.store';
import { HttpSemanticInferenceBridge } from '../infra/assist/http-semantic-bridge';
import { GOVERNED_RAG_SOURCE, type GovernedRagSource } from '../ports/governed-rag';
import { PgCopilotThreadStore } from '../infra/assist/pg-copilot-thread.store';
import { resolveAuthMode } from '../ports/auth-mode';
import { WorkflowAutomationService } from '../application/automation/workflow-automation.service';
import { NativeCrmService } from '../application/crm/native-crm.service';
import { KnowledgeService } from '../application/knowledge/knowledge.service';
import { PilotLoopService } from '../application/pilot/pilot-loop.service';
import { RevenueContinuityService } from '../application/revenue/revenue-continuity.service';
import { SourceIntegrationService } from '../application/source-integration/source-integration.service';
import { AuditStore } from '../infra/audit/audit-store';
import {
  InMemoryCopilotCorrectionStore,
  PgCopilotCorrectionStore,
} from '../infra/assist/copilot-correction-audit.store';
import { createConfiguredModelProvider } from '../infra/assist/http-model-provider';
import {
  InMemoryModelBudgetLedger,
  PgModelBudgetLedger,
} from '../infra/assist/pg-model-budget-ledger';
import {
  InMemoryDurableAgentRuntimeStore,
  PgDurableAgentRuntimeStore,
} from '../infra/assist/pg-durable-agent-runtime.store';
import { InMemoryPilotStore } from '../infra/pilot/in-memory-pilot.store';
import { PgPilotStore } from '../infra/postgres/pg-pilot.store';
import { PostgresModule } from '../infra/postgres/postgres.module';
import { PostgresService, resolvePilotStoreMode } from '../infra/postgres/postgres.service';
import type { ModelManagementStore } from '../ports/model-management-store';
import { PgAdsReportingStore } from '../infra/postgres/pg-ads-reporting.store';
import { EnterprisePermissionsAndWorkhubService } from '../application/governance/enterprise-permissions-and-workhub.service';
import { PgWorkforceGovernanceStore } from '../infra/assist/pg-workforce-governance.store';
import { PgDurableMemoryStore } from '../infra/assist/pg-durable-memory.store';
import { PgConnectedDataQualityReader } from '../infra/integration/pg-connected-data-quality.reader';
import { PgMediaAssetStore } from '../infra/media/pg-media-asset.store';
import { createPgInboxSummaryReader, createPgMarketingAdsReader } from '../infra/assist/pg-marketing-ads-reader';
import { CommercialDepthService } from '../application/revenue/commercial-depth.service';
import { CustomerConsentAndScopeService } from '../application/governance/customer-consent-and-scope.service';
import { RbacService } from '../infra/rbac/rbac.service';
import {
  DURABLE_AGENT_RUNTIME_STORE,
  type DurableAgentRuntimeStore,
} from '../ports/durable-agent-runtime';
import {
  COPILOT_CORRECTION_STORE,
  MODEL_BUDGET_LEDGER,
  MODEL_PROVIDER,
  type CopilotCorrectionStore,
  type ModelBudgetLedger,
  type ModelProvider,
} from '../ports/model-provider';
import { PILOT_STORE, type PilotLoopStore } from '../ports/pilot-loop.store';
import { SYNTHETIC_PILOT_MODE } from '../ports/pilot-mode';
import { createConfiguredLoopbackModelProvider } from '../infra/assist/configured-loopback-model-provider';
import { LEAD_ACCESS_POLICY, type LeadAccessPolicy } from '../ports/rbac';
import { BusinessGovernanceModule } from './business-governance.module';
import { CommercialDepthModule } from './commercial-depth.module';
import { NativeCrmModule } from './native-crm.module';
import { PilotLoopModule } from './pilot-loop.module';
import { RevenueContinuityModule } from './revenue-continuity.module';
import { WorkflowAutomationModule } from './workflow-automation.module';

/**
 * Self-contained NestJS module for the 4-Tier AI Sales Copilot (J05).
 *
 * Leader Agent imports `AiSalesCopilotModule` cleanly into `AppModule.imports` and registers
 * `'scripts/ai-sales-copilot.module.ts'` in `COMPOSITION_ROOTS`.
 * - Reuses `AUTH_CONTEXT_RESOLVER`, `SourceIntegrationService`, `KnowledgeService`, and
 *   `SYNTHETIC_PILOT_MODE` exported by `PilotLoopModule`.
 * - Enforces I-03 draft-only (zero mutations) and I-09 Lead-scoped RBAC.
 */
@Module({
  imports: [PostgresModule, PilotLoopModule, NativeCrmModule, RevenueContinuityModule, WorkflowAutomationModule, CommercialDepthModule, BusinessGovernanceModule],
  controllers: [AiSalesCopilotController, AiCenterController],
  providers: [
    RbacService,
    {
      provide: ModelManagementService,
      inject: [PostgresService, MODEL_PROVIDER, MODEL_BUDGET_LEDGER, SYNTHETIC_PILOT_MODE],
      useFactory: (db: PostgresService, fallback: ModelProvider, ledger: ModelBudgetLedger, syntheticOnly: boolean) => {
        const dailyCap = Number(process.env.MODEL_PROVIDER_DAILY_CAP_MICRO_USD ?? process.env.MODEL_MAX_DAILY_COST_MICRO_USD ?? '5000000');
        const maxConcurrent = Number(process.env.MODEL_PROVIDER_MAX_CONCURRENT_REQUESTS ?? '4');
        const resolvedDailyCap = Number.isFinite(dailyCap) && dailyCap > 0 ? dailyCap : 5_000_000;
        const resolvedMaxConcurrent = Number.isFinite(maxConcurrent) && maxConcurrent > 0 ? maxConcurrent : 4;
        return new ModelManagementService(
          db as unknown as ModelManagementStore,
          ({ provider, baseUrl, modelId, apiKey }) => {
            if (provider === 'deterministic') return fallback;
            const isLoopback = /^http:\/\/(?:127\.0\.0\.1|localhost):\d{1,5}(?:\/|$)/.test(baseUrl);
            // §9 Per-connection encrypted custody ONLY — ZERO shared MODEL_PROVIDER_API_KEY env fallback!
            return createMultiProviderModelAdapter({
              provider,
              baseUrl,
              modelId,
              allowLoopbackForTest: isLoopback && (syntheticOnly || process.env.NODE_ENV !== 'production'),
              enableLocalOllama: provider === 'local_ollama' && isLoopback,
              apiKey,
              budgetLedger: ledger,
              dailyBudgetCapMicroUsd: resolvedDailyCap,
              maxConcurrentRequests: resolvedMaxConcurrent,
            });
          },
          fetch,
          {
            budgetLedger: ledger,
            dailyBudgetCapMicroUsd: resolvedDailyCap,
            maxConcurrentInFlight: resolvedMaxConcurrent,
          },
        );
      },
    },
    {
      provide: CoreBrainService,
      inject: [CommercialIntelligenceAgentsService, ModelManagementService, MODEL_PROVIDER, AiModelGatewayService, DURABLE_AGENT_RUNTIME_STORE, PostgresService, SYNTHETIC_PILOT_MODE],
      useFactory: (
        agents: CommercialIntelligenceAgentsService,
        modelManagement: ModelManagementService,
        fallback: ModelProvider,
        gateway: AiModelGatewayService,
        runtimeStore: DurableAgentRuntimeStore,
        db: PostgresService,
        syntheticWorkspace: boolean,
      ) => new CoreBrainService({
        tools: agents.toolRegistry,
        providerResolver: modelManagement,
        fallbackProvider: fallback,
        gateway,
        syntheticWorkspace,
        dataQualityReader: resolvePilotStoreMode() === 'postgres' ? new PgConnectedDataQualityReader(db) : null,
        memoryStore: resolvePilotStoreMode() === 'postgres' ? new PgDurableMemoryStore(db) : null,
        durableRuntimeStore: runtimeStore,
        revalidateActorScope: async (actor) => {
          if (resolvePilotStoreMode() !== 'postgres' || resolveAuthMode() !== 'oidc') return true;
          const r = await db.query<{ readonly n: string }>(
            `SELECT count(*)::text AS n FROM memberships m JOIN platform_user u ON u.id = m.user_id
              WHERE m.workspace_id = $1 AND m.user_id::text = $2 AND m.status = 'active' AND u.status = 'active'`,
            [actor.workspaceId, actor.userId],
          );
          return Number(r.rows[0]?.n ?? 0) > 0;
        },
      }),
    },
    {
      provide: GOVERNED_RAG_SOURCE,
      inject: [PostgresService],
      useFactory: (db: PostgresService): GovernedRagSource => new PgDurableRagIndexStore(db),
    },
    {
      provide: LocalPythonSemanticBridge,
      useFactory: (): LocalPythonSemanticBridge | null =>
        process.env.NORTH_START_SEMANTIC_LOCAL_ENABLED === 'false'
          ? null
          : new LocalPythonSemanticBridge({ timeoutMs: 45_000 }),
    },
    {
      provide: GovernedRagRetriever,
      inject: [GOVERNED_RAG_SOURCE, LocalPythonSemanticBridge],
      useFactory: (source: GovernedRagSource, localBridge: LocalPythonSemanticBridge | null) => {
        const httpUrl = process.env.NORTH_START_SEMANTIC_HTTP_URL?.trim();
        const activeBridge = httpUrl
          ? new HttpSemanticInferenceBridge({ baseUrl: httpUrl })
          : localBridge;
        return new GovernedRagRetriever({
          source,
          embeddingProvider: activeBridge ?? undefined,
          reranker: activeBridge ? activeBridge.asReranker() : undefined,
        });
      },
    },
    { provide: LEAD_ACCESS_POLICY, useExisting: RbacService },
    AuditStore,
    ManualAdapter,
    PgPilotStore,
    InMemoryPilotStore,
    {
      provide: PILOT_STORE,
      inject: [PgPilotStore, InMemoryPilotStore],
      useFactory: (pg: PgPilotStore, mem: InMemoryPilotStore): PilotLoopStore =>
        resolvePilotStoreMode() === 'postgres' ? pg : mem,
    },
    {
      provide: PilotLoopService,
      inject: [PILOT_STORE, ManualAdapter, SYNTHETIC_PILOT_MODE],
      useFactory: (store: PilotLoopStore, adapter: ManualAdapter, syntheticOnly: boolean) =>
        new PilotLoopService(store, adapter, syntheticOnly),
    },
    {
      provide: MODEL_BUDGET_LEDGER,
      inject: [PostgresService],
      useFactory: (db: PostgresService): ModelBudgetLedger =>
        resolvePilotStoreMode() === 'postgres'
          ? new PgModelBudgetLedger(db)
          : new InMemoryModelBudgetLedger(),
    },
    {
      provide: MODEL_PROVIDER,
      inject: [MODEL_BUDGET_LEDGER, SYNTHETIC_PILOT_MODE],
      useFactory: (ledger: ModelBudgetLedger, syntheticOnly: boolean): ModelProvider => {
        if (process.env.MODEL_PROVIDER_MODE === 'loopback_registry') {
          if (!syntheticOnly) throw new Error('Loopback model registry requires synthetic pilot mode');
          return createConfiguredLoopbackModelProvider(process.env.MODEL_PROVIDER_LOOPBACK_ENDPOINTS ?? '', ledger);
        }
        return createConfiguredModelProvider(process.env, ledger);
      },
    },
    {
      provide: COPILOT_CORRECTION_STORE,
      inject: [PostgresService],
      useFactory: (db: PostgresService): CopilotCorrectionStore =>
        resolvePilotStoreMode() === 'postgres'
          ? new PgCopilotCorrectionStore(db)
          : new InMemoryCopilotCorrectionStore(),
    },
    {
      provide: AiModelGatewayService,
      inject: [MODEL_PROVIDER, ModelManagementService, PostgresService],
      useFactory: (
        modelProvider: ModelProvider,
        modelMgmt: ModelManagementService,
        db: PostgresService,
      ) => {
        const workforceGov = resolvePilotStoreMode() === 'postgres' ? new PgWorkforceGovernanceStore(db) : null;
        return new AiModelGatewayService(modelProvider, process.env, () => new Date(), {
          resolveProvider: async (actor, taskClass) => {
            try {
              return await modelMgmt.resolveProvider(actor, taskClass, 'structured_output');
            } catch {
              return null;
            }
          },
          readEmergencyDisabled: async (workspaceId) => {
            if (!workforceGov) return false;
            try {
              const pol = await workforceGov.getAiWorkspaceRuntimePolicy(workspaceId);
              return Boolean(pol?.emergencyDisabled);
            } catch {
              return true; // Fail CLOSED on DB read error (matches P1-3)
            }
          },
          writeEmergencyDisabled: async (actor, disabled) => {
            if (!workforceGov) return;
            await workforceGov.upsertAiWorkspaceRuntimePolicy(actor, { emergencyDisabled: disabled });
          },
        });
      },
    },
    {
      provide: AiSalesCopilotService,
      inject: [
        SourceIntegrationService,
        KnowledgeService,
        PilotLoopService,
        LEAD_ACCESS_POLICY,
        SYNTHETIC_PILOT_MODE,
        MODEL_PROVIDER,
        COPILOT_CORRECTION_STORE,
        AiModelGatewayService,
      ],
      useFactory: (
        source: SourceIntegrationService,
        knowledge: KnowledgeService,
        pilotLoop: PilotLoopService,
        leadAccessPolicy: LeadAccessPolicy,
        syntheticWorkspace: boolean,
        modelProvider: ModelProvider,
        correctionStore: CopilotCorrectionStore,
        gateway: AiModelGatewayService,
      ) =>
        new AiSalesCopilotService(
          source,
          knowledge,
          pilotLoop,
          leadAccessPolicy,
          syntheticWorkspace,
          undefined,
          undefined,
          modelProvider,
          correctionStore,
          gateway,
        ),
    },
    {
      provide: CommercialIntelligenceAgentsService,
      inject: [
        PilotLoopService,
        PILOT_STORE,
        LEAD_ACCESS_POLICY,
        NativeCrmService,
        RevenueContinuityService,
        WorkflowAutomationService,
        KnowledgeService,
        GovernedRagRetriever,
        CommercialDepthService,
        CustomerConsentAndScopeService,
        PostgresService,
        SYNTHETIC_PILOT_MODE,
      ],
      useFactory: (
        pilotLoop: PilotLoopService,
        pilotStore: PilotLoopStore,
        leadAccessPolicy: LeadAccessPolicy,
        nativeCrm: NativeCrmService,
        revenue: RevenueContinuityService,
        automation: WorkflowAutomationService,
        knowledge: KnowledgeService,
        governedRagRetriever: GovernedRagRetriever,
        commercialDepth: CommercialDepthService,
        consentScope: CustomerConsentAndScopeService | null,
        db: PostgresService,
        syntheticWorkspace: boolean,
      ) => {
        const permSvc = resolvePilotStoreMode() === 'postgres' ? new EnterprisePermissionsAndWorkhubService(db) : null;
        const pgMode = resolvePilotStoreMode() === 'postgres';
        return new CommercialIntelligenceAgentsService({
          pilotLoop,
          pilotStore,
          leadAccessPolicy,
          nativeCrm,
          revenue,
          automation,
          knowledge,
          governedRagRetriever,
          commercialDepth,
          ...(consentScope ? { consentScope } : {}),
          ...(pgMode ? {
            adsReporting: new PgAdsReportingStore(db),
            inboxSummaryReader: createPgInboxSummaryReader(db),
            dataQualityReader: new PgConnectedDataQualityReader(db),
            orgTeamReader: async (wsId: string) => {
              const res = await db.query<{ readonly role: string; readonly active_count: string; readonly suspended_count: string }>(
                `SELECT base_role AS role,
                        COUNT(*) FILTER (WHERE status = 'active')::text AS active_count,
                        COUNT(*) FILTER (WHERE status <> 'active')::text AS suspended_count
                   FROM memberships WHERE workspace_id = $1 GROUP BY base_role ORDER BY base_role ASC`,
                [wsId],
              );
              return Object.freeze(res.rows.map((r) => Object.freeze({
                role: r.role, activeCount: Number(r.active_count ?? 0), suspendedCount: Number(r.suspended_count ?? 0),
              })));
            },
          } : {}),
          ...(permSvc
            ? {
                permissionEvaluator: (actor) =>
                  permSvc.getEffectivePermissionsForUser(actor.workspaceId, actor.userId, actor.role),
              }
            : {}),
          syntheticWorkspace,
        });
      },
    },
    {
      provide: MultimodalVisionService,
      inject: [PostgresService, AiModelGatewayService, SYNTHETIC_PILOT_MODE],
      useFactory: (db: PostgresService, gateway: AiModelGatewayService, syntheticWorkspace: boolean) =>
        new MultimodalVisionService(
          resolvePilotStoreMode() === 'postgres' ? new PgMediaAssetStore(db) : null,
          gateway,
          syntheticWorkspace,
        ),
    },
    {
      provide: DURABLE_AGENT_RUNTIME_STORE,
      inject: [PostgresService],
      useFactory: (db: PostgresService): DurableAgentRuntimeStore =>
        resolvePilotStoreMode() === 'postgres'
          ? new PgDurableAgentRuntimeStore(db)
          : new InMemoryDurableAgentRuntimeStore(),
    },
    {
      provide: DurableAgentRuntimeService,
      inject: [
        DURABLE_AGENT_RUNTIME_STORE,
        CommercialIntelligenceAgentsService,
        PILOT_STORE,
        PilotLoopService,
        LEAD_ACCESS_POLICY,
        WorkflowAutomationService,
        KnowledgeService,
        MODEL_PROVIDER,
        MODEL_BUDGET_LEDGER,
        AiModelGatewayService,
        SYNTHETIC_PILOT_MODE,
        PostgresService,
      ],
      useFactory: (
        store: DurableAgentRuntimeStore,
        agents: CommercialIntelligenceAgentsService,
        pilotStore: PilotLoopStore,
        pilotLoop: PilotLoopService,
        leadAccessPolicy: LeadAccessPolicy,
        automation: WorkflowAutomationService,
        knowledge: KnowledgeService,
        modelProvider: ModelProvider,
        budgetLedger: ModelBudgetLedger,
        gateway: AiModelGatewayService,
        syntheticWorkspace: boolean,
        db: PostgresService,
      ) =>
        new DurableAgentRuntimeService({
          store,
          agents,
          pilotStore,
          pilotLoop,
          leadAccessPolicy,
          automation,
          isAgentPaused: async (ws, agentId) => {
            if (resolvePilotStoreMode() !== 'postgres') return false;
            // P1-3: Fail CLOSED on DB/policy error so emergency pause or daily caps can never be bypassed
            const res = await new PgWorkforceGovernanceStore(db)
              .enforceAgentExecutionPolicy(ws, agentId)
              .catch(() => ({ allowed: false }));
            return !res.allowed;
          },
          sealApprovedPayloadHash: async (ws, proposalId) => {
            if (resolvePilotStoreMode() !== 'postgres') return;
            await new PgWorkforceGovernanceStore(db).sealApprovedPayloadHash(ws, proposalId);
          },
          knowledge,
          modelProvider,
          budgetLedger,
          gateway,
          syntheticWorkspace,
        }),
    },
    {
      provide: CommercialSemanticLayerService,
      inject: [
        PILOT_STORE,
        PilotLoopService,
        LEAD_ACCESS_POLICY,
        KnowledgeService,
        WorkflowAutomationService,
        DurableAgentRuntimeService,
        SYNTHETIC_PILOT_MODE,
        PostgresService,
      ],
      useFactory: (
        pilotStore: PilotLoopStore,
        pilotLoop: PilotLoopService,
        leadAccessPolicy: LeadAccessPolicy,
        knowledge: KnowledgeService,
        automation: WorkflowAutomationService,
        agentRuntime: DurableAgentRuntimeService,
        syntheticWorkspace: boolean,
        db: PostgresService,
      ) =>
        new CommercialSemanticLayerService({
          pilotStore,
          pilotLoop,
          leadAccessPolicy,
          knowledge,
          automation,
          agentRuntime,
          syntheticWorkspace,
          adsReporting: resolvePilotStoreMode() === 'postgres' ? new PgAdsReportingStore(db) : undefined,
        }),
    },
    {
      provide: CommercialSkillRunnerService,
      inject: [
        CommercialSemanticLayerService,
        KnowledgeService,
        GovernedRagRetriever,
        CommercialIntelligenceAgentsService,
        AiSalesCopilotService,
        SYNTHETIC_PILOT_MODE,
      ],
      useFactory: (
        semanticLayer: CommercialSemanticLayerService,
        knowledge: KnowledgeService,
        governedRagRetriever: GovernedRagRetriever,
        agents: CommercialIntelligenceAgentsService,
        salesCopilot: AiSalesCopilotService,
        syntheticWorkspace: boolean,
      ) =>
        new CommercialSkillRunnerService({
          semanticLayer,
          knowledge,
          governedRagRetriever,
          agents,
          salesCopilot,
          syntheticWorkspace,
        }),
    },
    {
      provide: UniversalCopilotService,
      inject: [
        PILOT_STORE,
        PilotLoopService,
        NativeCrmService,
        LEAD_ACCESS_POLICY,
        KnowledgeService,
        CommercialIntelligenceAgentsService,
        WorkflowAutomationService,
        AiModelGatewayService,
        CommercialSemanticLayerService,
        CommercialSkillRunnerService,
        SYNTHETIC_PILOT_MODE,
        PostgresService,
        CoreBrainService,
        RevenueContinuityService,
        CommercialDepthService,
        CustomerConsentAndScopeService,
        GovernedRagRetriever,
        GOVERNED_RAG_SOURCE,
      ],
      useFactory: (
        pilotStore: PilotLoopStore,
        pilotLoop: PilotLoopService,
        nativeCrm: NativeCrmService,
        leadAccessPolicy: LeadAccessPolicy,
        knowledge: KnowledgeService,
        agents: CommercialIntelligenceAgentsService,
        automation: WorkflowAutomationService,
        gateway: AiModelGatewayService,
        semanticLayer: CommercialSemanticLayerService,
        skillRunner: CommercialSkillRunnerService,
        syntheticWorkspace: boolean,
        db: PostgresService,
        coreBrain: CoreBrainService,
        revenue: RevenueContinuityService,
        commercialDepth: CommercialDepthService,
        consentService: CustomerConsentAndScopeService | null,
        governedRagRetriever: GovernedRagRetriever,
        governedRagSource: GovernedRagSource,
      ) =>
        new UniversalCopilotService({
          pilotStore,
          pilotLoop,
          nativeCrm,
          revenue,
          commercialDepth,
          ...(consentService ? { consentService } : {}),
          leadAccessPolicy,
          knowledge,
          governedRagRetriever,
          governedRagSource,
          agents,
          automation,
          gateway,
          semanticLayer,
          skillRunner,
          syntheticWorkspace,
          coreBrain,
          ...(resolvePilotStoreMode() === 'postgres' && resolveAuthMode() === 'oidc'
            ? { threadStore: new PgCopilotThreadStore(db) }
            : {}),
        }),
    },
    {
      provide: MarketingIntelligenceAgentService,
      inject: [DURABLE_AGENT_RUNTIME_STORE, PostgresService, AiModelGatewayService, WorkflowAutomationService],
      useFactory: (
        store: DurableAgentRuntimeStore,
        db: PostgresService,
        gateway: AiModelGatewayService,
        automation: WorkflowAutomationService,
      ) =>
        new MarketingIntelligenceAgentService({
          store,
          gateway,
          automation: { isKillSwitchActive: (wsId) => automation.isKillSwitchActive(wsId) },
          pauseCheck: async (wsId, agentId) => {
            if (resolvePilotStoreMode() !== 'postgres') return false;
            // P1-3: Fail CLOSED on DB/policy error
            const res = await new PgWorkforceGovernanceStore(db)
              .enforceAgentExecutionPolicy(wsId, agentId, ['ads.read_campaign_summary'])
              .catch(() => ({ allowed: false }));
            return !res.allowed;
          },
          adsReader: createPgMarketingAdsReader(db),
        }),
    },
  ],
  exports: [
    AiSalesCopilotService,
    AiModelGatewayService,
    CommercialSemanticLayerService,
    CommercialSkillRunnerService,
    UniversalCopilotService,
    CommercialIntelligenceAgentsService,
    DurableAgentRuntimeService,
    MarketingIntelligenceAgentService,
    CoreBrainService,
    MultimodalVisionService,
    DURABLE_AGENT_RUNTIME_STORE,
    MODEL_PROVIDER,
    MODEL_BUDGET_LEDGER,
    COPILOT_CORRECTION_STORE,
  ],
})
export class AiSalesCopilotModule {}
