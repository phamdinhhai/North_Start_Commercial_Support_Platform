import { Module } from '@nestjs/common';
import { WorkflowAutomationController } from '../api/workflow-automation.controller';
import { WorkflowAutomationService } from '../application/automation/workflow-automation.service';
import { InMemoryWorkflowAutomationStore } from '../infra/automation/in-memory-workflow-automation.store';
import { PgWorkflowAutomationStore } from '../infra/automation/pg-workflow-automation.store';
import { PostgresModule } from '../infra/postgres/postgres.module';
import { PostgresService, resolvePilotStoreMode } from '../infra/postgres/postgres.service';
import {
  WORKFLOW_AUTOMATION_STORE,
  type WorkflowAutomationStore,
} from '../ports/workflow-automation';
import { PilotLoopModule } from './pilot-loop.module';

/**
 * Self-contained NestJS module for Bounded Internal Workflow Automation (NCB-WF-01).
 *
 * Leader Agent imports `WorkflowAutomationModule` cleanly into `AppModule.imports` and registers
 * `'scripts/workflow-automation.module.ts'` in `COMPOSITION_ROOTS`.
 * - Reuses `AUTH_CONTEXT_RESOLVER` exported by `PilotLoopModule` and global `PostgresService`.
 * - Uses `PgWorkflowAutomationStore` in PostgreSQL mode and `InMemoryWorkflowAutomationStore`
 *   in local/test DB-less mode (fail-closed in pilot/production via `resolvePilotStoreMode`).
 */
@Module({
  imports: [PostgresModule, PilotLoopModule],
  controllers: [WorkflowAutomationController],
  providers: [
    {
      provide: WORKFLOW_AUTOMATION_STORE,
      inject: [PostgresService],
      useFactory: (db: PostgresService): WorkflowAutomationStore =>
        resolvePilotStoreMode() === 'postgres'
          ? new PgWorkflowAutomationStore(db)
          : new InMemoryWorkflowAutomationStore(),
    },
    {
      provide: WorkflowAutomationService,
      inject: [WORKFLOW_AUTOMATION_STORE],
      useFactory: (store: WorkflowAutomationStore) => new WorkflowAutomationService(store),
    },
  ],
  exports: [WORKFLOW_AUTOMATION_STORE, WorkflowAutomationService],
})
export class WorkflowAutomationModule {}
