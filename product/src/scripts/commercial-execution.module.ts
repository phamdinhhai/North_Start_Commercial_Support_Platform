import { Module } from '@nestjs/common';
import { CommercialExecutionController } from '../api/commercial-execution.controller';
import { PostSaleAndMarketingController } from '../api/post-sale-and-marketing.controller';
import { CommercialExecutionService } from '../application/operations/commercial-execution.service';
import { ConversationQualificationProposalService } from '../application/assist/conversation-qualification-proposal.service';
import { requirePilotLeadAccess } from '../application/pilot/lead-access';
import { PilotLoopService } from '../application/pilot/pilot-loop.service';
import { PostSaleAndMarketingService } from '../application/revenue/post-sale-and-marketing.service';
import type { LeadId } from '../domain/lead/lead';
import { InMemoryCommercialExecutionStore } from '../infra/operations/in-memory-commercial-execution.store';
import { PgCommercialExecutionStore } from '../infra/operations/pg-commercial-execution.store';
import { attachPromotedCandidateLineage, queryAuthoritativeLeadReclaimContext } from '../infra/operations/pg-lead-reclaim-context';
import { PgLifecycleSuppressionHook } from '../infra/operations/pg-lifecycle-suppression.hook';
import { PostgresModule } from '../infra/postgres/postgres.module';
import { PostgresService, resolvePilotStoreMode } from '../infra/postgres/postgres.service';
import { RbacService } from '../infra/rbac/rbac.service';
import { InMemoryPostSaleAndMarketingStore } from '../infra/revenue/in-memory-post-sale-and-marketing.store';
import { PgPostSaleAndMarketingStore } from '../infra/revenue/pg-post-sale-and-marketing.store';
import { COMMERCIAL_EXECUTION_STORE, type CommercialExecutionStore } from '../ports/commercial-execution';
import { POST_SALE_MARKETING_STORE, type PostSaleAndMarketingStore } from '../ports/post-sale-and-marketing';
import { LEAD_ACCESS_POLICY, type LeadAccessPolicy } from '../ports/rbac';
import { PilotLoopModule } from './pilot-loop.module';

/**
 * Self-contained NestJS module wiring persistent Waves B/C/D/E execution lifecycles:
 * - BG-04 Qualification Candidate Queue -> canonical Lead promotion via PilotLoopService
 * - BG-07 Lead Pool, Reclaim Protection & Assignment History
 * - BG-09 Nurture Enrollment & Stop Triggers
 * - BG-13 Versioned Workflow Template & Bounded DAG Instances
 * - BG-17 Persistent Pricing Policies
 * - BG-21 Customer Onboarding Plans & Steps
 * - BG-23 Retention Schedules (auto-suppressed on open Service Case / opt-out)
 * - BG-24 Marketing Initiatives & BG-28 Optimization Experiments
 */
@Module({
  imports: [PostgresModule, PilotLoopModule],
  controllers: [CommercialExecutionController, PostSaleAndMarketingController],
  providers: [
    RbacService,
    { provide: LEAD_ACCESS_POLICY, useExisting: RbacService },
    {
      provide: COMMERCIAL_EXECUTION_STORE,
      inject: [PostgresService],
      useFactory: (db: PostgresService): CommercialExecutionStore =>
        resolvePilotStoreMode() === 'postgres'
          ? new PgCommercialExecutionStore(db)
          : new InMemoryCommercialExecutionStore(),
    },
    {
      provide: CommercialExecutionService,
      inject: [COMMERCIAL_EXECUTION_STORE, PilotLoopService, LEAD_ACCESS_POLICY, PostgresService],
      useFactory: (
        store: CommercialExecutionStore,
        pilotLoop: PilotLoopService,
        policy: LeadAccessPolicy,
        db: PostgresService,
      ) => {
        const usePg = resolvePilotStoreMode() === 'postgres';
        const suppression = usePg ? new PgLifecycleSuppressionHook(db) : null;
        return new CommercialExecutionService({
          store,
          lifecycleSuppression: suppression,
          promoter: {
            async promoteToCanonicalLead(ctx, input) {
              const isConnected = input.sourceKind === 'conversation' || input.sourceKind === 'lead_form';
              const connection = input.sourceKind === 'conversation'
                ? 'connected-conversation'
                : input.sourceKind === 'lead_form'
                  ? 'connected-lead-form'
                  : input.sourceKind === 'csv_import'
                    ? 'csv-import'
                    : 'manual';
              const state = await pilotLoop.ingestScenario({
                workspaceId: ctx.workspaceId,
                ownerUserId: ctx.userId,
                displayName: input.displayName,
                utterance: input.utterance,
                speaker: 'customer',
                connection,
                externalRecordId: `cand-promo:${input.candidateId}:${input.sourceRef}`,
                ...(input.sourceKind === 'conversation' ? { conversationSource: input.sourceRef } : {}),
                isSynthetic: false,
                acquisitionMode: isConnected ? 'automatic_observation' : 'imported_record',
                acquisitionSource: input.sourceKind === 'manual' ? 'manual' : 'system',
              });
              if (usePg) {
                await attachPromotedCandidateLineage(db, ctx, {
                  candidateId: input.candidateId,
                  leadId: state.lead.id,
                  customerId: input.customerId,
                  sourceKind: input.sourceKind,
                  sourceRef: input.sourceRef,
                  productCode: input.productCode,
                  intentClass: input.intentClass,
                  evidenceRefs: input.evidenceRefs,
                });
              }
              // Complete operator journey: create initial governed Sales handoff + follow-up WorkItem + 4h SLA timer
              await pilotLoop.handoffToSales(state.lead.id, {
                context: `Lead tạo từ ứng viên sơ loại (${input.sourceKind}:${input.sourceRef})`,
                proposedAction: input.productCode ? `Liên hệ tư vấn ${input.productCode} và xác minh nhu cầu` : 'Liên hệ tư vấn và hoàn thiện thông tin Lead',
                responsibleParty: 'internal',
                origin: 'policy-sla',
                dueAt: new Date(Date.now() + 4 * 3600_000).toISOString(),
                actor: ctx.userId,
                recipientUserId: ctx.userId,
              }).catch(() => undefined);
              return { leadId: state.lead.id };
            },
          },
          leadScope: {
            async assertLeadAccessible(ctx, leadId) {
              const state = await pilotLoop.get(leadId as LeadId);
              requirePilotLeadAccess(ctx, state, policy);
              const fallbackIso = state?.lead.createdAt ?? new Date().toISOString();
              if (!usePg) {
                return { ownerUserId: state?.ownerUserId ?? null, lastActivityAtIso: fallbackIso, lastActivitySource: 'in_memory_fallback' };
              }
              const liveCtx = await queryAuthoritativeLeadReclaimContext(db, ctx.workspaceId, leadId, fallbackIso);
              return {
                ownerUserId: state?.ownerUserId ?? null,
                lastActivityAtIso: liveCtx.lastActivityAtIso,
                lastActivitySource: liveCtx.lastActivitySource,
                nextValidAppointmentIso: liveCtx.nextValidAppointmentIso,
                nurtureRevisitAtIso: liveCtx.nurtureRevisitAtIso,
                hasAcceptedHandoff: liveCtx.hasAcceptedHandoff,
              };
            },
          },
        });
      },
    },
    {
      provide: POST_SALE_MARKETING_STORE,
      inject: [PostgresService],
      useFactory: (db: PostgresService): PostSaleAndMarketingStore =>
        resolvePilotStoreMode() === 'postgres'
          ? new PgPostSaleAndMarketingStore(db)
          : new InMemoryPostSaleAndMarketingStore(),
    },
    {
      provide: ConversationQualificationProposalService,
      inject: [PostgresService],
      useFactory: (db: PostgresService) => new ConversationQualificationProposalService(db),
    },
    {
      provide: PostSaleAndMarketingService,
      inject: [POST_SALE_MARKETING_STORE],
      useFactory: (store: PostSaleAndMarketingStore) => new PostSaleAndMarketingService(store),
    },
  ],
  exports: [
    CommercialExecutionService,
    ConversationQualificationProposalService,
    COMMERCIAL_EXECUTION_STORE,
    PostSaleAndMarketingService,
    POST_SALE_MARKETING_STORE,
  ],
})
export class CommercialExecutionModule {}
