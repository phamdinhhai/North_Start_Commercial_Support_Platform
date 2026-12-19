import { Global, Module } from '@nestjs/common';
import { AdsCreativesController } from '../api/ads-creatives.controller';
import { AiMemoryAndStreamController } from '../api/ai-memory-and-stream.controller';
import { WorkforceGovernanceController } from '../api/workforce-governance.controller';
import { PgAdsCreativeIntelligenceReader } from '../infra/ads/pg-ads-creative-intelligence.reader';
import { PgDurableMemoryStore } from '../infra/assist/pg-durable-memory.store';
import { PgWorkforceGovernanceStore } from '../infra/assist/pg-workforce-governance.store';
import { PostgresModule } from '../infra/postgres/postgres.module';
import { PostgresService, resolvePilotStoreMode } from '../infra/postgres/postgres.service';
import { PgConversationMessagePageReader } from '../infra/source-integration/pg-conversation-message-page.reader';
import {
  ADS_CREATIVE_INTELLIGENCE_READER,
  CONVERSATION_MESSAGE_PAGE_READER,
  DURABLE_MEMORY_STORE,
} from '../ports/wave-b-product-read';
import { WORKFORCE_GOVERNANCE_STORE } from '../ports/wave-c-workforce-governance';
import { AiSalesCopilotModule } from './ai-sales-copilot.module';
import { PilotLoopModule } from './pilot-loop.module';
import { WorkflowAutomationModule } from './workflow-automation.module';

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

/** AI Wave B 4-tier durable memory, SSE streaming & Wave C Workforce governance (gated strictly behind `includeAi`). */
@Module({
  imports: [PostgresModule, PilotLoopModule, AiSalesCopilotModule, WorkflowAutomationModule],
  controllers: [AiMemoryAndStreamController, WorkforceGovernanceController],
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
  ],
  exports: [DURABLE_MEMORY_STORE, WORKFORCE_GOVERNANCE_STORE],
})
export class WaveBAiMemoryModule {}
