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
import { ModelManagementService } from '../application/assist/model-management.service';
import { CoreBrainService } from '../application/assist/core-brain.service';
import { GovernedRagRetriever } from '../application/assist/governed-rag-retriever';
import { createMultiProviderModelAdapter } from '../infra/assist/multi-provider-model-adapters';
import { LocalPythonSemanticBridge, PgDurableRagIndexStore } from '../infra/assist/durable-rag-index.store';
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
import { effectiveDataOriginSql } from '../infra/postgres/pg-ads-reporting-entities.helper';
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
  imports: [PostgresModule, PilotLoopModule, NativeCrmModule, RevenueContinuityModule, WorkflowAutomationModule],
  controllers: [AiSalesCopilotController, AiCenterController],
  providers: [
    RbacService,
    {
      provide: ModelManagementService,
      inject: [PostgresService, MODEL_PROVIDER, MODEL_BUDGET_LEDGER, SYNTHETIC_PILOT_MODE],
      useFactory: (db: PostgresService, fallback: ModelProvider, ledger: ModelBudgetLedger, syntheticOnly: boolean) =>
        new ModelManagementService(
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
            });
          },
          fetch,
          { budgetLedger: ledger },
        ),
    },
    {
      provide: CoreBrainService,
      inject: [CommercialIntelligenceAgentsService, ModelManagementService, MODEL_PROVIDER, DURABLE_AGENT_RUNTIME_STORE, PostgresService],
      useFactory: (
        agents: CommercialIntelligenceAgentsService,
        modelManagement: ModelManagementService,
        fallback: ModelProvider,
        runtimeStore: DurableAgentRuntimeStore,
        db: PostgresService,
      ) => new CoreBrainService({
        tools: agents.toolRegistry,
        providerResolver: modelManagement,
        fallbackProvider: fallback,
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
      useFactory: (source: GovernedRagSource, bridge: LocalPythonSemanticBridge | null) =>
        new GovernedRagRetriever({
          source,
          embeddingProvider: bridge ?? undefined,
          reranker: bridge ? bridge.asReranker() : undefined,
        }),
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
      inject: [MODEL_PROVIDER],
      useFactory: (modelProvider: ModelProvider) => new AiModelGatewayService(modelProvider, process.env),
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
        LEAD_ACCESS_POLICY,
        NativeCrmService,
        RevenueContinuityService,
        WorkflowAutomationService,
        KnowledgeService,
        GovernedRagRetriever,
        SYNTHETIC_PILOT_MODE,
      ],
      useFactory: (
        pilotLoop: PilotLoopService,
        leadAccessPolicy: LeadAccessPolicy,
        nativeCrm: NativeCrmService,
        revenue: RevenueContinuityService,
        automation: WorkflowAutomationService,
        knowledge: KnowledgeService,
        governedRagRetriever: GovernedRagRetriever,
        syntheticWorkspace: boolean,
      ) =>
        new CommercialIntelligenceAgentsService({
          pilotLoop,
          leadAccessPolicy,
          nativeCrm,
          revenue,
          automation,
          knowledge,
          governedRagRetriever,
          syntheticWorkspace,
        }),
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
            const r = await db.query<{ paused: boolean }>('SELECT paused FROM agent_schedule_state WHERE workspace_id=$1 AND agent_id=$2 LIMIT 1', [ws, agentId]).catch(() => ({ rows: [] as { paused: boolean }[] }));
            return Boolean(r.rows[0]?.paused);
          },
          knowledge,
          modelProvider,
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
        CommercialIntelligenceAgentsService,
        AiSalesCopilotService,
        SYNTHETIC_PILOT_MODE,
      ],
      useFactory: (
        semanticLayer: CommercialSemanticLayerService,
        knowledge: KnowledgeService,
        agents: CommercialIntelligenceAgentsService,
        salesCopilot: AiSalesCopilotService,
        syntheticWorkspace: boolean,
      ) =>
        new CommercialSkillRunnerService({
          semanticLayer,
          knowledge,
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
      ) =>
        new UniversalCopilotService({
          pilotStore,
          pilotLoop,
          nativeCrm,
          leadAccessPolicy,
          knowledge,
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
          adsReader: {
            listRecentObservations: async (workspaceId: string, limit = 100) => {
              if (resolvePilotStoreMode() !== 'postgres') return [];
              const originSql = effectiveDataOriginSql('o', 'sc');
              const res = await db.query<{
                provider: string; advertiser_scope: string; native_resource_id: string; currency: string; completeness: string;
                period_start: Date | string; period_end: Date | string; resolved_name: string | null; effective_data_origin: string;
                dimensions: Record<string, unknown> | null; metrics: Record<string, unknown> | null;
              }>(
                `SELECT o.provider, o.advertiser_scope, o.native_resource_id, o.currency, o.completeness,
                        o.period_start, o.period_end, o.dimensions, COALESCE(r.metrics, o.metrics) AS metrics,
                        (${originSql}) AS effective_data_origin,
                        COALESCE(m.entity_name, d.provenance->>'campaignName', o.dimensions->>'campaignName') AS resolved_name
                   FROM ads_reporting_observation o
                   LEFT JOIN source_connection sc ON sc.workspace_id = o.workspace_id AND sc.id = o.connection_id
                   LEFT JOIN LATERAL (SELECT mr.metrics FROM ads_reporting_metric_revision mr WHERE mr.observation_id = o.id ORDER BY mr.revision DESC LIMIT 1) r ON true
                   LEFT JOIN LATERAL (SELECT dl.provenance FROM ads_reporting_delivery dl WHERE dl.observation_id = o.id ORDER BY dl.received_at DESC LIMIT 1) d ON true
                   LEFT JOIN LATERAL (SELECT em.entity_name FROM ads_entity_metadata em WHERE em.workspace_id = o.workspace_id AND em.provider = o.provider AND em.native_resource_id = o.native_resource_id ORDER BY em.updated_at DESC LIMIT 1) m ON true
                  WHERE o.workspace_id = $1 AND COALESCE(NULLIF(o.dimensions->>'entityLevel', ''), 'campaign') = 'campaign'
                  ORDER BY CASE WHEN (${originSql}) = 'live' THEN 0 ELSE 1 END, o.period_end DESC, o.id DESC LIMIT GREATEST($2, 5000)`,
                [workspaceId, limit],
              );
              const hasLive = res.rows.some((r) => r.effective_data_origin === 'live');
              const rows = hasLive ? res.rows.filter((r) => r.effective_data_origin === 'live') : res.rows;
              const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : null);
              return rows.map((r) => ({
                provider: r.provider, accountId: r.advertiser_scope, entityId: r.native_resource_id,
                entityName: r.resolved_name ?? (typeof r.dimensions?.campaignName === 'string' ? r.dimensions.campaignName : null),
                currency: r.currency, completeness: r.completeness, dataOrigin: r.effective_data_origin,
                periodStart: r.period_start instanceof Date ? r.period_start.toISOString().slice(0, 10) : String(r.period_start).slice(0, 10),
                periodEnd: r.period_end instanceof Date ? r.period_end.toISOString().slice(0, 10) : String(r.period_end).slice(0, 10),
                spend: num(r.metrics?.spend), impressions: num(r.metrics?.impressions), clicks: num(r.metrics?.clicks), leads: num(r.metrics?.leads),
              }));
            },
          },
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
    DURABLE_AGENT_RUNTIME_STORE,
    MODEL_PROVIDER,
    MODEL_BUDGET_LEDGER,
    COPILOT_CORRECTION_STORE,
  ],
})
export class AiSalesCopilotModule {}
