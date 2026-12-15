import { Module } from '@nestjs/common';
import { ManualAdapter } from '../adapters/manual/manual-adapter';
import { AiSalesCopilotController } from '../api/ai-sales-copilot.controller';
import { AiSalesCopilotService } from '../application/assist/ai-sales-copilot.service';
import { CommercialIntelligenceAgentsService } from '../application/assist/commercial-intelligence-agents.service';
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
import { InMemoryPilotStore } from '../infra/pilot/in-memory-pilot.store';
import { PgPilotStore } from '../infra/postgres/pg-pilot.store';
import { PostgresModule } from '../infra/postgres/postgres.module';
import { PostgresService, resolvePilotStoreMode } from '../infra/postgres/postgres.service';
import { RbacService } from '../infra/rbac/rbac.service';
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
  controllers: [AiSalesCopilotController],
  providers: [
    RbacService,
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
      inject: [MODEL_BUDGET_LEDGER],
      useFactory: (ledger: ModelBudgetLedger): ModelProvider =>
        createConfiguredModelProvider(process.env, ledger),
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
      provide: AiSalesCopilotService,
      inject: [
        SourceIntegrationService,
        KnowledgeService,
        PilotLoopService,
        LEAD_ACCESS_POLICY,
        SYNTHETIC_PILOT_MODE,
        MODEL_PROVIDER,
        COPILOT_CORRECTION_STORE,
      ],
      useFactory: (
        source: SourceIntegrationService,
        knowledge: KnowledgeService,
        pilotLoop: PilotLoopService,
        leadAccessPolicy: LeadAccessPolicy,
        syntheticWorkspace: boolean,
        modelProvider: ModelProvider,
        correctionStore: CopilotCorrectionStore,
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
        SYNTHETIC_PILOT_MODE,
      ],
      useFactory: (
        pilotLoop: PilotLoopService,
        leadAccessPolicy: LeadAccessPolicy,
        nativeCrm: NativeCrmService,
        revenue: RevenueContinuityService,
        automation: WorkflowAutomationService,
        knowledge: KnowledgeService,
        syntheticWorkspace: boolean,
      ) =>
        new CommercialIntelligenceAgentsService({
          pilotLoop,
          leadAccessPolicy,
          nativeCrm,
          revenue,
          automation,
          knowledge,
          syntheticWorkspace,
        }),
    },
  ],
  exports: [AiSalesCopilotService, CommercialIntelligenceAgentsService, MODEL_PROVIDER, MODEL_BUDGET_LEDGER, COPILOT_CORRECTION_STORE],
})
export class AiSalesCopilotModule {}
