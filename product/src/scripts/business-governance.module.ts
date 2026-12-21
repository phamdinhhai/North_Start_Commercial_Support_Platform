import { Module } from '@nestjs/common';
import { BusinessGovernanceController } from '../api/business-governance.controller';
import { EnterpriseGovernanceController } from '../api/enterprise-governance.controller';
import { GovernanceConsentController } from '../api/governance-consent.controller';
import { BusinessGovernanceService } from '../application/governance/business-governance.service';
import { CustomerConsentAndScopeService } from '../application/governance/customer-consent-and-scope.service';
import { EnterpriseGovernanceService } from '../application/governance/enterprise-governance.service';
import { requirePilotLeadAccess } from '../application/pilot/lead-access';
import { PilotLoopService } from '../application/pilot/pilot-loop.service';
import {
  InMemoryBusinessGovernanceStore,
  InMemoryBusinessTargetResolver,
} from '../infra/governance/in-memory-business-governance.store';
import { PgBusinessGovernanceStore, PgBusinessTargetResolver } from '../infra/governance/pg-business-governance.store';
import { PgLifecycleSuppressionHook } from '../infra/operations/pg-lifecycle-suppression.hook';
import { PostgresModule } from '../infra/postgres/postgres.module';
import { PostgresService, resolvePilotStoreMode } from '../infra/postgres/postgres.service';
import { RbacService } from '../infra/rbac/rbac.service';
import {
  BUSINESS_GOVERNANCE_STORE,
  BUSINESS_TARGET_RESOLVER,
  type BusinessGovernanceStore,
  type BusinessTargetResolver,
} from '../ports/business-governance';
import { LEAD_ACCESS_POLICY } from '../ports/rbac';
import { PilotLoopModule } from './pilot-loop.module';

/**
 * Business governance module (Waves A/B/C: BG-05, BG-14, BG-15, BG-29, BG-30).
 * Reuses `PilotLoopService` and `AUTH_CONTEXT_RESOLVER` exported by `PilotLoopModule`.
 */
@Module({
  imports: [PostgresModule, PilotLoopModule],
  controllers: [BusinessGovernanceController, GovernanceConsentController, EnterpriseGovernanceController],
  providers: [
    RbacService,
    { provide: LEAD_ACCESS_POLICY, useExisting: RbacService },
    {
      provide: EnterpriseGovernanceService,
      inject: [PostgresService],
      useFactory: (db: PostgresService): EnterpriseGovernanceService | null =>
        resolvePilotStoreMode() === 'postgres' ? new EnterpriseGovernanceService(db) : null,
    },
    {
      provide: CustomerConsentAndScopeService,
      inject: [PostgresService],
      useFactory: (db: PostgresService): CustomerConsentAndScopeService | null =>
        resolvePilotStoreMode() === 'postgres'
          ? new CustomerConsentAndScopeService(db, new PgLifecycleSuppressionHook(db))
          : null,
    },
    {
      provide: BUSINESS_GOVERNANCE_STORE,
      inject: [PostgresService],
      useFactory: (db: PostgresService): BusinessGovernanceStore =>
        resolvePilotStoreMode() === 'postgres' ? new PgBusinessGovernanceStore(db) : new InMemoryBusinessGovernanceStore(),
    },
    {
      provide: BUSINESS_TARGET_RESOLVER,
      inject: [PostgresService],
      useFactory: (db: PostgresService): BusinessTargetResolver =>
        resolvePilotStoreMode() === 'postgres' ? new PgBusinessTargetResolver(db) : new InMemoryBusinessTargetResolver(),
    },
    {
      provide: BusinessGovernanceService,
      inject: [BUSINESS_GOVERNANCE_STORE, BUSINESS_TARGET_RESOLVER, PilotLoopService, LEAD_ACCESS_POLICY],
      useFactory: (
        store: BusinessGovernanceStore,
        resolver: BusinessTargetResolver,
        pilot: PilotLoopService,
        rbac: RbacService,
      ) =>
        new BusinessGovernanceService({
          store,
          resolver,
          leadAccess: async (ctx, leadId) => {
            const state = await pilot.get(leadId as never);
            requirePilotLeadAccess(ctx, state, rbac);
          },
        }),
    },
  ],
  exports: [BusinessGovernanceService, BUSINESS_GOVERNANCE_STORE, CustomerConsentAndScopeService, EnterpriseGovernanceService],
})
export class BusinessGovernanceModule {}
