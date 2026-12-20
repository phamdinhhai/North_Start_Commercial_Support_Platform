import { Module } from '@nestjs/common';
import { CommercialDepthController } from '../api/commercial-depth.controller';
import { CommercialDepthService } from '../application/revenue/commercial-depth.service';
import { PostgresModule } from '../infra/postgres/postgres.module';
import { PostgresService, resolvePilotStoreMode } from '../infra/postgres/postgres.service';
import { InMemoryCommercialDepthStore } from '../infra/revenue/in-memory-commercial-depth.store';
import { PgCommercialDepthStore } from '../infra/revenue/pg-commercial-depth.store';
import { COMMERCIAL_DEPTH_STORE, type CommercialDepthStore } from '../ports/commercial-depth';
import { PilotLoopModule } from './pilot-loop.module';

/**
 * Self-contained NestJS module wiring Waves B/D/E commercial depth engines to durable PostgreSQL.
 */
@Module({
  imports: [PostgresModule, PilotLoopModule],
  controllers: [CommercialDepthController],
  providers: [
    {
      provide: COMMERCIAL_DEPTH_STORE,
      inject: [PostgresService],
      useFactory: (db: PostgresService): CommercialDepthStore =>
        resolvePilotStoreMode() === 'postgres' ? new PgCommercialDepthStore(db) : new InMemoryCommercialDepthStore(),
    },
    {
      provide: CommercialDepthService,
      inject: [COMMERCIAL_DEPTH_STORE],
      useFactory: (store: CommercialDepthStore) => new CommercialDepthService(store),
    },
  ],
  exports: [CommercialDepthService, COMMERCIAL_DEPTH_STORE],
})
export class CommercialDepthModule {}
