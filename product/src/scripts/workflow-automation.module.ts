import { Module } from '@nestjs/common';
import { WorkflowAutomationController } from '../api/workflow-automation.controller';
import { PilotWorkItemExecutor } from '../application/automation/pilot-work-item-executor';
import { WorkflowAutomationService } from '../application/automation/workflow-automation.service';
import { InMemoryWorkflowAutomationStore } from '../infra/automation/in-memory-workflow-automation.store';
import { PgAutomationDraftStore } from '../infra/automation/pg-automation-draft.store';
import { PgAutomationDeadLetterStore } from '../infra/automation/pg-automation-dead-letter.store';
import { PgWorkflowAutomationStore } from '../infra/automation/pg-workflow-automation.store';
import { PostgresModule } from '../infra/postgres/postgres.module';
import { PostgresService, resolvePilotStoreMode } from '../infra/postgres/postgres.service';
import { PILOT_STORE, type PilotLoopStore } from '../ports/pilot-loop.store';
import {
  AUTOMATION_DEAD_LETTER_STORE,
  WORKFLOW_AUTOMATION_STORE,
  WORKFLOW_WORK_ITEM_EXECUTOR,
  type AutomationDeadLetterStore,
  type WorkflowAutomationStore,
  type WorkflowWorkItemExecutor,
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
      provide: WORKFLOW_WORK_ITEM_EXECUTOR,
      inject: [PILOT_STORE],
      useFactory: (pilotStore: PilotLoopStore): WorkflowWorkItemExecutor =>
        new PilotWorkItemExecutor(pilotStore),
    },
    {
      provide: AUTOMATION_DEAD_LETTER_STORE,
      inject: [PostgresService],
      useFactory: (db: PostgresService): AutomationDeadLetterStore | null =>
        resolvePilotStoreMode() === 'postgres' ? new PgAutomationDeadLetterStore(db) : null,
    },
    {
      provide: WorkflowAutomationService,
      inject: [WORKFLOW_AUTOMATION_STORE, WORKFLOW_WORK_ITEM_EXECUTOR, PostgresService, AUTOMATION_DEAD_LETTER_STORE],
      useFactory: (
        store: WorkflowAutomationStore,
        workItemExecutor: WorkflowWorkItemExecutor,
        db: PostgresService,
        deadLetter: AutomationDeadLetterStore | null,
      ) => new WorkflowAutomationService(
        store,
        () => new Date(),
        workItemExecutor,
        resolvePilotStoreMode() === 'postgres' ? new PgAutomationDraftStore(db) : undefined,
        deadLetter,
      ),
    },
  ],
  exports: [WORKFLOW_AUTOMATION_STORE, WORKFLOW_WORK_ITEM_EXECUTOR, WorkflowAutomationService, AUTOMATION_DEAD_LETTER_STORE],
})
export class WorkflowAutomationModule {}
