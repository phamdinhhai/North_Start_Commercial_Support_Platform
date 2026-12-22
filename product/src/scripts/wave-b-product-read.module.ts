import { Global, Module } from '@nestjs/common';
import { AdsCreativesController } from '../api/ads-creatives.controller';
import { AiMemoryAndStreamController } from '../api/ai-memory-and-stream.controller';
import { AiUltimateStudioController } from '../api/ai-ultimate-studio.controller';
import { WorkforceGovernanceController } from '../api/workforce-governance.controller';
import { AiModelGatewayService } from '../application/assist/ai-model-gateway.service';
import { AiStudioAndImprovementService } from '../application/assist/ai-studio-and-improvement.service';
import { CommercialIntelligenceAgentsService } from '../application/assist/commercial-intelligence-agents.service';
import { ExecutiveMultiAgentService } from '../application/assist/executive-multi-agent.service';
import { MultimodalTabularService } from '../application/assist/multimodal-tabular.service';
import { ProactivePredictiveIntelligenceService } from '../application/assist/proactive-predictive-intelligence.service';
import { PgAdsCreativeIntelligenceReader } from '../infra/ads/pg-ads-creative-intelligence.reader';
import { PgDurableMemoryStore } from '../infra/assist/pg-durable-memory.store';
import { PgWorkforceGovernanceStore } from '../infra/assist/pg-workforce-governance.store';
import { PostgresModule } from '../infra/postgres/postgres.module';
import { PostgresService, resolvePilotStoreMode } from '../infra/postgres/postgres.service';
import { PgConversationMessagePageReader } from '../infra/source-integration/pg-conversation-message-page.reader';
import { DURABLE_AGENT_RUNTIME_STORE, type DurableAgentRuntimeStore } from '../ports/durable-agent-runtime';
import { SYNTHETIC_PILOT_MODE } from '../ports/pilot-mode';
import {
  ADS_CREATIVE_INTELLIGENCE_READER,
  CONVERSATION_MESSAGE_PAGE_READER,
  DURABLE_MEMORY_STORE,
} from '../ports/wave-b-product-read';
import { WORKFORCE_GOVERNANCE_STORE } from '../ports/wave-c-workforce-governance';
import { AiSalesCopilotModule } from './ai-sales-copilot.module';
import { PilotLoopModule } from './pilot-loop.module';
import { WorkflowAutomationModule } from './workflow-automation.module';
import { WorkflowAutomationService } from '../application/automation/workflow-automation.service';

/** Non-AI Wave B product read models (always active, safe under commercial_stable). */
@Global()
@Module({
  imports: [PostgresModule, PilotLoopModule],
  controllers: [AdsCreativesController],
  providers: [
    {
      provide: CONVERSATION_MESSAGE_PAGE_READER,
      inject: [PostgresService],
      useFactory: (db: PostgresService) =>
        resolvePilotStoreMode() === 'postgres' ? new PgConversationMessagePageReader(db) : null,
    },
    {
      provide: ADS_CREATIVE_INTELLIGENCE_READER,
      inject: [PostgresService],
      useFactory: (db: PostgresService) =>
        resolvePilotStoreMode() === 'postgres' ? new PgAdsCreativeIntelligenceReader(db) : null,
    },
  ],
  exports: [CONVERSATION_MESSAGE_PAGE_READER, ADS_CREATIVE_INTELLIGENCE_READER],
})
export class WaveBProductReadModule {}

/** AI Wave B 6-tier durable memory, SSE streaming, Wave C Workforce governance & Ultimate AI Studio (gated strictly behind `includeAi`). */
@Module({
  imports: [PostgresModule, PilotLoopModule, AiSalesCopilotModule, WorkflowAutomationModule],
  controllers: [AiMemoryAndStreamController, WorkforceGovernanceController, AiUltimateStudioController],
  providers: [
    {
      provide: DURABLE_MEMORY_STORE,
      inject: [PostgresService],
      useFactory: (db: PostgresService) =>
        resolvePilotStoreMode() === 'postgres' ? new PgDurableMemoryStore(db) : null,
    },
    {
      provide: WORKFORCE_GOVERNANCE_STORE,
      inject: [PostgresService],
      useFactory: (db: PostgresService) =>
        resolvePilotStoreMode() === 'postgres' ? new PgWorkforceGovernanceStore(db) : null,
    },
    {
      provide: ExecutiveMultiAgentService,
      inject: [CommercialIntelligenceAgentsService, DURABLE_AGENT_RUNTIME_STORE, AiModelGatewayService, WorkflowAutomationService, PostgresService, SYNTHETIC_PILOT_MODE],
      useFactory: (
        agents: CommercialIntelligenceAgentsService,
        store: DurableAgentRuntimeStore,
        gateway: AiModelGatewayService,
        automation: WorkflowAutomationService,
        db: PostgresService,
        syntheticWorkspace: boolean,
      ) => new ExecutiveMultiAgentService({
        tools: agents.toolRegistry, store, gateway,
        automation: { isKillSwitchActive: (wsId) => automation.isKillSwitchActive(wsId) },
        isAgentPaused: async (wsId, agentId) => {
          if (resolvePilotStoreMode() !== 'postgres') return false;
          const res = await new PgWorkforceGovernanceStore(db).enforceAgentExecutionPolicy(wsId, agentId).catch(() => ({ allowed: false }));
          return !res.allowed;
        },
        syntheticWorkspace,
      }),
    },
    {
      provide: MultimodalTabularService,
      inject: [AiModelGatewayService, SYNTHETIC_PILOT_MODE],
      useFactory: (gateway: AiModelGatewayService, syntheticWorkspace: boolean) =>
        new MultimodalTabularService(gateway, syntheticWorkspace),
    },
    {
      provide: ProactivePredictiveIntelligenceService,
      inject: [PostgresService, DURABLE_AGENT_RUNTIME_STORE],
      useFactory: (db: PostgresService, store: DurableAgentRuntimeStore) =>
        new ProactivePredictiveIntelligenceService(
          resolvePilotStoreMode() === 'postgres'
            ? { query: <T = Record<string, unknown>>(sql: string, params?: unknown[]) => db.query(sql, params) as unknown as Promise<{ readonly rows: readonly T[] }> }
            : null,
          store,
        ),
    },
    {
      provide: AiStudioAndImprovementService,
      inject: [PostgresService],
      useFactory: (db: PostgresService) =>
        new AiStudioAndImprovementService(
          resolvePilotStoreMode() === 'postgres'
            ? { query: <T = Record<string, unknown>>(sql: string, params?: unknown[]) => db.query(sql, params) as unknown as Promise<{ readonly rows: readonly T[] }> }
            : null,
        ),
    },
  ],
  exports: [
    DURABLE_MEMORY_STORE,
    WORKFORCE_GOVERNANCE_STORE,
    ExecutiveMultiAgentService,
    MultimodalTabularService,
    ProactivePredictiveIntelligenceService,
    AiStudioAndImprovementService,
  ],
})
export class WaveBAiMemoryModule {}
