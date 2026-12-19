import { Module } from '@nestjs/common';
import { ManualAdapter } from '../adapters/manual/manual-adapter';
import { CrmOperationsController } from '../api/crm-operations.controller';
import { CustomerTimelineController } from '../api/customer-timeline.controller';
import { IdentityGraphController } from '../api/identity-graph.controller';
import { NativeCrmController } from '../api/native-crm.controller';
import { CrmOperationsService } from '../application/crm/crm-operations.service';
import { NativeCrmService } from '../application/crm/native-crm.service';
import { DistributionProposalCommandService } from '../application/distribution/distribution-proposal.command';
import { IdentityGraphService } from '../application/identity/identity-graph.service';
import { PilotLoopService } from '../application/pilot/pilot-loop.service';
import { AuditStore } from '../infra/audit/audit-store';
import { createCrmOperationsStore } from '../infra/crm/pg-crm-operations.store';
import { createNativeCrmStore } from '../infra/crm/pg-native-crm.store';
import { PgCustomerTimelineStore } from '../infra/crm/pg-customer-timeline.store';
import { PgIdentityGraphStore } from '../infra/identity/pg-identity-graph.store';
import { InMemoryPilotStore } from '../infra/pilot/in-memory-pilot.store';
import { PgPilotStore } from '../infra/postgres/pg-pilot.store';
import { PostgresModule } from '../infra/postgres/postgres.module';
import { PostgresService, resolvePilotStoreMode } from '../infra/postgres/postgres.service';
import { RbacService } from '../infra/rbac/rbac.service';
import {
  CRM_OPERATIONS_SERVICE,
  CRM_OPERATIONS_STORE,
  type CrmOperationsStore,
} from '../ports/crm-operations';
import {
  IDENTITY_GRAPH_SERVICE,
  IDENTITY_GRAPH_STORE,
  type IdentityGraphStore,
} from '../ports/identity-graph';
import { NATIVE_CRM_SERVICE, NATIVE_CRM_STORE, type NativeCrmStore } from '../ports/native-crm';
import { CUSTOMER_TIMELINE_STORE, type CustomerTimelineStorePort } from '../ports/wave-b-product-read';
import { PILOT_STORE, type PilotLoopStore } from '../ports/pilot-loop.store';
import { SYNTHETIC_PILOT_MODE } from '../ports/pilot-mode';
import { LEAD_ACCESS_POLICY, type LeadAccessPolicy } from '../ports/rbac';
import { PilotLoopModule } from './pilot-loop.module';

/**
 * Self-contained NestJS module for Native CRM Core, Wave 7 CRM Operations & Governance,
 * and Education/Training Business Profile.
 *
 * - Reuses `AUTH_CONTEXT_RESOLVER` and `SYNTHETIC_PILOT_MODE` exported by `PilotLoopModule`
 *   and global `PostgresService` from `PostgresModule`.
 * - Fail-closed durable store selection: PostgreSQL in pilot/staging/production; in-memory
 *   only for local/test/sandbox runs.
 */
@Module({
  imports: [PostgresModule, PilotLoopModule],
  controllers: [NativeCrmController, CustomerTimelineController, CrmOperationsController, IdentityGraphController],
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
      provide: CUSTOMER_TIMELINE_STORE,
      inject: [PostgresService],
      useFactory: (db: PostgresService): CustomerTimelineStorePort | null =>
        resolvePilotStoreMode() === 'postgres' ? new PgCustomerTimelineStore(db) : null,
    },
    {
      provide: CRM_OPERATIONS_STORE,
      inject: [PostgresService, NATIVE_CRM_STORE],
      useFactory: (db: PostgresService, nativeStore: NativeCrmStore): CrmOperationsStore =>
        createCrmOperationsStore(db, nativeStore, process.env),
    },
    {
      provide: IDENTITY_GRAPH_STORE,
      inject: [PostgresService],
      useFactory: (db: PostgresService): IdentityGraphStore | null =>
        resolvePilotStoreMode() === 'postgres' ? new PgIdentityGraphStore(db) : null,
    },
    {
      provide: NativeCrmService,
      inject: [NATIVE_CRM_STORE, PilotLoopService, LEAD_ACCESS_POLICY, CRM_OPERATIONS_STORE, IDENTITY_GRAPH_STORE],
      useFactory: (
        store: NativeCrmStore,
        pilotLoop: PilotLoopService,
        rbac: LeadAccessPolicy,
        opsStore: CrmOperationsStore,
        identityGraphStore: IdentityGraphStore | null,
      ) => new NativeCrmService(store, pilotLoop, rbac, undefined, opsStore, undefined, identityGraphStore),
    },
    { provide: NATIVE_CRM_SERVICE, useExisting: NativeCrmService },
    {
      provide: CrmOperationsService,
      inject: [
        NATIVE_CRM_STORE,
        CRM_OPERATIONS_STORE,
        NativeCrmService,
        PilotLoopService,
        LEAD_ACCESS_POLICY,
        DistributionProposalCommandService,
      ],
      useFactory: (
        crmStore: NativeCrmStore,
        opsStore: CrmOperationsStore,
        nativeCrm: NativeCrmService,
        pilotLoop: PilotLoopService,
        rbac: LeadAccessPolicy,
        distributionCommands: DistributionProposalCommandService,
      ) => new CrmOperationsService(
        crmStore,
        opsStore,
        nativeCrm,
        pilotLoop,
        rbac,
        undefined,
        undefined,
        distributionCommands,
      ),
    },
    { provide: CRM_OPERATIONS_SERVICE, useExisting: CrmOperationsService },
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
    CRM_OPERATIONS_STORE,
    CRM_OPERATIONS_SERVICE,
    CrmOperationsService,
    IDENTITY_GRAPH_STORE,
    IDENTITY_GRAPH_SERVICE,
    IdentityGraphService,
  ],
})
export class NativeCrmModule {}
