import { Module } from '@nestjs/common';
import { DashboardSummaryController } from '../api/dashboard-summary.controller';
import { DashboardSummaryService } from '../application/dashboard/dashboard-summary.service';
import {
  InMemoryDashboardSummaryReader,
  PgDashboardSummaryReader,
} from '../infra/dashboard/pg-dashboard-summary.reader';
import { PgChannelPerformanceReader } from '../infra/dashboard/pg-channel-performance.reader';
import { resolveAttentionWorkspaceGate } from '../infra/attention/attention-feature-mode';
import { PostgresModule } from '../infra/postgres/postgres.module';
import { PostgresService, resolvePilotStoreMode } from '../infra/postgres/postgres.service';
import { DASHBOARD_SUMMARY_READER, type DashboardSummaryReader } from '../ports/dashboard-summary';
import { CHANNEL_PERFORMANCE_READER, type ChannelPerformanceReaderPort } from '../ports/wave-b-product-read';
import { PilotLoopModule } from './pilot-loop.module';

/**
 * Self-contained NestJS module for the Role-Scoped Operational Command Center Dashboard API.
 * Import into `AppModule` to expose `GET /v1/dashboard/summary`.
 *
 * Uses `PgDashboardSummaryReader` when running in PostgreSQL mode, and falls back safely to
 * `InMemoryDashboardSummaryReader` in DB-less local/test mode so NestJS tests never crash.
 */
@Module({
  imports: [PostgresModule, PilotLoopModule],
  controllers: [DashboardSummaryController],
  providers: [
    {
      provide: DASHBOARD_SUMMARY_READER,
      inject: [PostgresService],
      useFactory: (db: PostgresService): DashboardSummaryReader =>
        resolvePilotStoreMode() === 'postgres'
          ? new PgDashboardSummaryReader(db, resolveAttentionWorkspaceGate())
          : new InMemoryDashboardSummaryReader(),
    },
    {
      provide: CHANNEL_PERFORMANCE_READER,
      inject: [PostgresService],
      useFactory: (db: PostgresService): ChannelPerformanceReaderPort | null =>
        resolvePilotStoreMode() === 'postgres' ? new PgChannelPerformanceReader(db) : null,
    },
    {
      provide: DashboardSummaryService,
      inject: [DASHBOARD_SUMMARY_READER],
      useFactory: (reader: DashboardSummaryReader) => new DashboardSummaryService(reader),
    },
  ],
  exports: [DASHBOARD_SUMMARY_READER, CHANNEL_PERFORMANCE_READER, DashboardSummaryService],
})
export class DashboardSummaryModule {}
