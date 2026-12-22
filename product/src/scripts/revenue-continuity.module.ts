import { Module } from '@nestjs/common';
import { ManualAdapter } from '../adapters/manual/manual-adapter';
import { RevenueContinuityController } from '../api/revenue-continuity.controller';
import { PilotLoopService } from '../application/pilot/pilot-loop.service';
import { RevenueContinuityService } from '../application/revenue/revenue-continuity.service';
import { AuditStore } from '../infra/audit/audit-store';
import { InMemoryPilotStore } from '../infra/pilot/in-memory-pilot.store';
import { PgPilotStore } from '../infra/postgres/pg-pilot.store';
import { PostgresModule } from '../infra/postgres/postgres.module';
import { PostgresService, resolvePilotStoreMode } from '../infra/postgres/postgres.service';
import { RbacService } from '../infra/rbac/rbac.service';
import { PgLifecycleSuppressionHook } from '../infra/operations/pg-lifecycle-suppression.hook';
import { createRevenueContinuityStore } from '../infra/revenue/pg-revenue-continuity.store';
import { PgExactAttributionStore } from '../infra/revenue/pg-exact-attribution.store';
import { PgPricingApprovalGuard } from '../infra/revenue/pg-pricing-approval.guard';
import { NATIVE_CRM_STORE, type NativeCrmStore } from '../ports/native-crm';
import { PILOT_STORE, type PilotLoopStore } from '../ports/pilot-loop.store';
import { SYNTHETIC_PILOT_MODE } from '../ports/pilot-mode';
import { LEAD_ACCESS_POLICY, type LeadAccessPolicy } from '../ports/rbac';
import {
  EXACT_ATTRIBUTION_STORE,
  MARKETING_ATTRIBUTION_CONTINUITY_READER,
  REVENUE_CONTINUITY_SERVICE,
  REVENUE_CONTINUITY_STORE,
  type ExactAttributionStorePort,
  type RevenueContinuityStore,
} from '../ports/revenue-continuity';
import { PgMarketingAttributionContinuityReader } from '../infra/revenue/pg-marketing-attribution-continuity.reader';
import { PilotLoopModule } from './pilot-loop.module';
import { NativeCrmModule } from './native-crm.module';
import { BusinessGovernanceModule } from './business-governance.module';
import { EnterpriseGovernanceService } from '../application/governance/enterprise-governance.service';
import { resolveEffectivePermissions } from '../domain/governance/enterprise-permission-bundles';

/**
 * Self-contained NestJS module for Closed-Loop Revenue Continuity,
 * Order/Payment Evidence & Multi-Model Attribution (M4 / J08).
 *
 * Leader Agent imports `RevenueContinuityModule` into `AppModule.imports` and registers
 * `'scripts/revenue-continuity.module.ts'` in `COMPOSITION_ROOTS` of `scripts/check-architecture.mjs`.
 * - Reuses `AUTH_CONTEXT_RESOLVER` and `SYNTHETIC_PILOT_MODE` exported by `PilotLoopModule`
 *   and global `PostgresService` from `PostgresModule`.
 * - Fail-closed durable store selection: PostgreSQL in pilot/staging/production; in-memory
 *   only for local/test/sandbox runs.
 */
@Module({
  imports: [PostgresModule, PilotLoopModule, NativeCrmModule, BusinessGovernanceModule],
  controllers: [RevenueContinuityController],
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
      provide: REVENUE_CONTINUITY_STORE,
      inject: [PostgresService, NATIVE_CRM_STORE],
      useFactory: (db: PostgresService, crm: NativeCrmStore): RevenueContinuityStore =>
        createRevenueContinuityStore(db, process.env, crm),
    },
    {
      provide: EXACT_ATTRIBUTION_STORE,
      inject: [PostgresService],
      useFactory: (db: PostgresService): ExactAttributionStorePort | null =>
        resolvePilotStoreMode() === 'postgres' ? new PgExactAttributionStore(db) : null,
    },
    {
      provide: RevenueContinuityService,
      inject: [REVENUE_CONTINUITY_STORE, PilotLoopService, LEAD_ACCESS_POLICY, EXACT_ATTRIBUTION_STORE, PostgresService, EnterpriseGovernanceService],
      useFactory: (
        store: RevenueContinuityStore,
        pilotLoop: PilotLoopService,
        rbac: LeadAccessPolicy,
        exactAttribution: ExactAttributionStorePort | null,
        db: PostgresService,
        enterprise: EnterpriseGovernanceService | null,
      ) => {
        const usePg = resolvePilotStoreMode() === 'postgres';
        const permEvaluator = enterprise
          ? {
              evaluate: (ctx: { workspaceId: string; userId: string; role: 'admin' | 'manager' | 'sales' | 'viewer' }) =>
                enterprise.getEffectivePermissionsForUser(ctx.workspaceId, ctx.userId, ctx.role),
            }
          : {
              evaluate: (ctx: { role: 'admin' | 'manager' | 'sales' | 'viewer' }) =>
                Promise.resolve(resolveEffectivePermissions({ baseRole: ctx.role, activeBundles: [] })),
            };
        return new RevenueContinuityService(
          store,
          pilotLoop,
          rbac,
          () => new Date(),
          exactAttribution,
          usePg ? new PgPricingApprovalGuard(db, permEvaluator) : null,
          usePg ? new PgLifecycleSuppressionHook(db) : null,
        );
      },
    },
    { provide: REVENUE_CONTINUITY_SERVICE, useExisting: RevenueContinuityService },
    {
      provide: MARKETING_ATTRIBUTION_CONTINUITY_READER,
      inject: [PostgresService],
      useFactory: (db: PostgresService) => new PgMarketingAttributionContinuityReader(db),
    },
  ],
  exports: [REVENUE_CONTINUITY_STORE, EXACT_ATTRIBUTION_STORE, REVENUE_CONTINUITY_SERVICE, RevenueContinuityService, MARKETING_ATTRIBUTION_CONTINUITY_READER],
})
export class RevenueContinuityModule {}
