import { Module } from '@nestjs/common';
import { ManualAdapter } from '../adapters/manual/manual-adapter';
import { IdentityGraphController } from '../api/identity-graph.controller';
import { NativeCrmController } from '../api/native-crm.controller';
import { IdentityGraphService } from '../application/identity/identity-graph.service';
import { NativeCrmService } from '../application/crm/native-crm.service';
import { PilotLoopService } from '../application/pilot/pilot-loop.service';
import { AuditStore } from '../infra/audit/audit-store';
import { createNativeCrmStore } from '../infra/crm/pg-native-crm.store';
import { PgIdentityGraphStore } from '../infra/identity/pg-identity-graph.store';
import { InMemoryPilotStore } from '../infra/pilot/in-memory-pilot.store';
import { PgPilotStore } from '../infra/postgres/pg-pilot.store';
import { PostgresModule } from '../infra/postgres/postgres.module';
import { PostgresService, resolvePilotStoreMode } from '../infra/postgres/postgres.service';
import { RbacService } from '../infra/rbac/rbac.service';
import {
  IDENTITY_GRAPH_SERVICE,
  IDENTITY_GRAPH_STORE,
  type IdentityGraphStore,
} from '../ports/identity-graph';
import { NATIVE_CRM_SERVICE, NATIVE_CRM_STORE, type NativeCrmStore } from '../ports/native-crm';
import { PILOT_STORE, type PilotLoopStore } from '../ports/pilot-loop.store';
import { SYNTHETIC_PILOT_MODE } from '../ports/pilot-mode';
import { LEAD_ACCESS_POLICY, type LeadAccessPolicy } from '../ports/rbac';
import { PilotLoopModule } from './pilot-loop.module';

/**
 * Self-contained NestJS module for Native CRM Core & Education/Training Business Profile.
 *
 * Leader Agent imports `NativeCrmModule` cleanly into `AppModule.imports`.
 * - Reuses `AUTH_CONTEXT_RESOLVER` and `SYNTHETIC_PILOT_MODE` exported by `PilotLoopModule`
 *   and global `PostgresService` from `PostgresModule`.
 * - Fail-closed durable store selection: PostgreSQL in pilot/staging/production; in-memory
 *   only for local/test/sandbox runs.
 */
@Module({
  imports: [PostgresModule, PilotLoopModule],
  controllers: [NativeCrmController, IdentityGraphController],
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
      provide: NATIVE_CRM_STORE,
      inject: [PostgresService],
      useFactory: (db: PostgresService): NativeCrmStore => createNativeCrmStore(db, process.env),
    },
    {
      provide: NativeCrmService,
      inject: [NATIVE_CRM_STORE, PilotLoopService, LEAD_ACCESS_POLICY],
      useFactory: (store: NativeCrmStore, pilotLoop: PilotLoopService, rbac: LeadAccessPolicy) =>
        new NativeCrmService(store, pilotLoop, rbac),
    },
    { provide: NATIVE_CRM_SERVICE, useExisting: NativeCrmService },
    {
      provide: IDENTITY_GRAPH_STORE,
      inject: [PostgresService],
      useFactory: (db: PostgresService): IdentityGraphStore | null =>
        resolvePilotStoreMode() === 'postgres' ? new PgIdentityGraphStore(db) : null,
    },
    {
      provide: IDENTITY_GRAPH_SERVICE,
      inject: [IDENTITY_GRAPH_STORE],
      useFactory: (store: IdentityGraphStore | null) => new IdentityGraphService(store),
    },
    { provide: IdentityGraphService, useExisting: IDENTITY_GRAPH_SERVICE },
  ],
  exports: [
    NATIVE_CRM_STORE,
    NATIVE_CRM_SERVICE,
    NativeCrmService,
    IDENTITY_GRAPH_STORE,
    IDENTITY_GRAPH_SERVICE,
    IdentityGraphService,
  ],
})
export class NativeCrmModule {}
