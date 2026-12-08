import { Module } from '@nestjs/common';
import { ManualAdapter } from '../adapters/manual/manual-adapter';
import { AiSalesCopilotController } from '../api/ai-sales-copilot.controller';
import { AiSalesCopilotService } from '../application/assist/ai-sales-copilot.service';
import { KnowledgeService } from '../application/knowledge/knowledge.service';
import { PilotLoopService } from '../application/pilot/pilot-loop.service';
import { SourceIntegrationService } from '../application/source-integration/source-integration.service';
import { AuditStore } from '../infra/audit/audit-store';
import { InMemoryPilotStore } from '../infra/pilot/in-memory-pilot.store';
import { PgPilotStore } from '../infra/postgres/pg-pilot.store';
import { PostgresModule } from '../infra/postgres/postgres.module';
import { resolvePilotStoreMode } from '../infra/postgres/postgres.service';
import { RbacService } from '../infra/rbac/rbac.service';
import { PILOT_STORE, type PilotLoopStore } from '../ports/pilot-loop.store';
import { SYNTHETIC_PILOT_MODE } from '../ports/pilot-mode';
import { LEAD_ACCESS_POLICY, type LeadAccessPolicy } from '../ports/rbac';
import { PilotLoopModule } from './pilot-loop.module';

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
  imports: [PostgresModule, PilotLoopModule],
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
      provide: AiSalesCopilotService,
      inject: [
        SourceIntegrationService,
        KnowledgeService,
        PilotLoopService,
        LEAD_ACCESS_POLICY,
        SYNTHETIC_PILOT_MODE,
      ],
      useFactory: (
        source: SourceIntegrationService,
        knowledge: KnowledgeService,
        pilotLoop: PilotLoopService,
        leadAccessPolicy: LeadAccessPolicy,
        syntheticWorkspace: boolean,
      ) =>
        new AiSalesCopilotService(
          source,
          knowledge,
          pilotLoop,
          leadAccessPolicy,
          syntheticWorkspace,
        ),
    },
  ],
  exports: [AiSalesCopilotService],
})
export class AiSalesCopilotModule {}
