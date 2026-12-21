import { Module } from '@nestjs/common';
import { PilotLoopController } from '../api/pilot-loop.controller';
import { AuthService } from '../infra/auth/auth.service';
import { RbacService } from '../infra/rbac/rbac.service';
import { AUTH_CONTEXT_RESOLVER } from '../ports/auth';
import { LEAD_ACCESS_POLICY, type LeadAccessPolicy } from '../ports/rbac';
import { PilotLoopService } from '../application/pilot/pilot-loop.service';
import { ManualAdapter } from '../adapters/manual/manual-adapter';
import { AuditStore } from '../infra/audit/audit-store';
import { PostgresModule } from '../infra/postgres/postgres.module';
import { PgPilotStore } from '../infra/postgres/pg-pilot.store';
import { InMemoryPilotStore } from '../infra/pilot/in-memory-pilot.store';
import { PILOT_STORE, type PilotLoopStore } from '../ports/pilot-loop.store';
import { resolvePilotStoreMode } from '../infra/postgres/postgres.service';
import { FeedbackTelemetryController } from '../api/feedback-telemetry.controller';
import { FeedbackService } from '../infra/feedback/feedback.service';
import { TelemetryService } from '../infra/telemetry/telemetry.service';
import { FEEDBACK_SERVICE } from '../ports/feedback';
import { TELEMETRY_SERVICE, LEARNING_TELEMETRY_SERVICE } from '../ports/telemetry';
import { LearningController } from '../api/learning.controller';
import { PilotClosureController } from '../api/pilot-closure.controller';
import { PilotClosureService } from '../application/pilot/pilot-closure.service';
import { MEMBERSHIP_STORE, type MembershipStore } from '../ports/auth';
import { PILOT_ASSIGNEE_DIRECTORY, type PilotAssigneeDirectory } from '../ports/pilot-closure';
import { contentDigester } from '../ports/content-digester-runtime';
import { LeadExportController } from '../api/lead-export.controller';
import { LEAD_EXPORT_STORE, LeadExportError, type LeadExportStore } from '../ports/lead-export';
import { PgLeadExportStore } from '../infra/postgres/pg-lead-export.store';
import { PostgresService } from '../infra/postgres/postgres.service';
import { DURABILITY } from '../ports/durability';
import { DataLifecycleController } from '../api/data-lifecycle.controller';
import { DATA_LIFECYCLE_STORE, DataLifecycleError, type DataLifecycleStore } from '../ports/data-lifecycle';
import { PgDataLifecycleStore } from '../infra/data-lifecycle/pg-data-lifecycle.store';
import { ContactAttemptController } from '../api/contact-attempt.controller';
import { PgQualificationStore } from '../infra/postgres/pg-qualification.store';
import { PgMetaObservationAdmissionStore } from '../infra/postgres/pg-meta-observation-admission.store';
import { META_OBSERVATION_ADMISSION_STORE, type MetaObservationAdmissionStore } from '../ports/meta-observation-admission';
import { QUALIFICATION_STORE, type QualificationStore } from '../ports/qualification';
import { ContactAttemptService } from '../application/pilot/contact-attempt.service';
import { CONTACT_ATTEMPT_STORE, type ContactAttemptStore } from '../ports/contact-attempt';
import { PgContactAttemptStore } from '../infra/postgres/pg-contact-attempt.store';
import { InMemoryContactAttemptStore } from '../infra/pilot/in-memory-contact-attempt.store';
import { AssertionDeliveryController } from '../api/assertion-delivery.controller';
import { AssertionDeliveryOps } from '../infra/governed-action/assertion-delivery.ops';
import { ASSERTION_DELIVERY_OPS } from '../ports/assertion-delivery-ops';
import { ManagerExceptionsController } from '../api/manager-exceptions.controller';
import { ManagerExceptionsService } from '../application/pilot/manager-exceptions.service';
import { PgManagerExceptionsReader } from '../infra/postgres/pg-manager-exceptions';
import { ManagerExceptionsUnavailable } from '../ports/manager-exceptions';
import { SYNTHETIC_PILOT_MODE } from '../ports/pilot-mode';
import { syntheticPilotOnly } from '../infra/pilot/synthetic-pilot-mode';
import { SourceIntegrationService } from '../application/source-integration/source-integration.service';
import { PgSourceIntegrationStore } from '../infra/source-integration/pg-source-integration.store';
import { SourceIntegrationError, type SourceIntegrationStore } from '../ports/source-observation';
import { SOURCE_OPERATIONAL_MODE, SOURCE_SYNTHETIC_MODE } from '../ports/source-fixture-decoder';
import { syntheticSourceMode } from '../infra/source-integration/synthetic-source-mode';
import { liveSourceMode, operationalSourceMode } from '../application/runtime/runtime-policy';
import { requirePilotLeadAccess } from '../application/pilot/lead-access';
import type { LeadId } from '../domain/lead/lead';
import { SourceContinuityService } from '../application/source-continuity/source-continuity.service';
import { PgSourceEpisodeLinkStore } from '../infra/source-continuity/pg-source-episode-link.store';
import { requireOwner } from '../application/pilot/work-mutation-policy';
import { LinkedSourceEvidenceQuery } from '../application/source-continuity/linked-source-evidence';
import { PgLinkedSourceEvidenceReader } from '../infra/source-continuity/pg-linked-source-evidence.reader';
import type { SourceLinkAuthorization } from '../ports/source-episode-link';
import { AttentionController } from '../api/attention.controller';
import { ConversationAttentionService } from '../application/attention/conversation-attention.service';
import { PgAttentionStore } from '../infra/attention/pg-attention.store';
import { PgTimezoneValidator } from '../infra/attention/pg-timezone-validator';
import { ATTENTION_STORE, CONVERSATION_ATTENTION_SERVICE, TIMEZONE_CATALOG_PROBE } from '../ports/conversation-attention';
import { resolveAttentionWorkspaceGate } from '../infra/attention/attention-feature-mode';
import { createReceiptIntakeObserverWithNurture } from '../infra/attention/attention-receipt-intake-observer';
import { createAttentionSourceLinkReconciler } from '../infra/attention/attention-source-link-reconciler';
import { DistributionReadController } from '../api/distribution-read.controller';
import { DistributionProposalController } from '../api/distribution-proposal.controller';
import { DistributionReadError, DistributionReadService } from '../application/distribution/distribution-read.service';
import { PersistentDistributionProposalService } from '../application/distribution/persistent-distribution.service';
import { DistributionProposalCommandService } from '../application/distribution/distribution-proposal.command';
import { PgDistributionStore } from '../infra/distribution/pg-distribution.store';
import { resolveDistributionFeatureConfig } from '../infra/distribution/distribution-feature-config';
import {
  DISTRIBUTION_FEATURE_CONFIG,
  DISTRIBUTION_STORE,
  type DistributionPersistenceStore,
} from '../ports/distribution';
import type { DistributionFeatureConfig } from '../domain/distribution/distribution.types';
import { KnowledgeController } from '../api/knowledge.controller';
import { KnowledgeService } from '../application/knowledge/knowledge.service';
import { PgKnowledgeStore } from '../infra/knowledge/pg-knowledge.store';
import { InMemoryKnowledgeStore } from '../infra/knowledge/in-memory-knowledge.store';
import { resolveKnowledgeFeatureConfig } from '../infra/knowledge/knowledge-feature-config';
import {
  KNOWLEDGE_FEATURE_CONFIG,
  KNOWLEDGE_STORE,
  type KnowledgeFeatureConfig,
  type KnowledgeStore,
} from '../ports/knowledge';

/**
 * P0 pilot loop module (PH3 T3-03/T3-04 wiring + education B2C candidate flow).
 *
 * Production/pilot store selection is fail-closed: those modes require PostgreSQL
 * and never silently fall back to in-memory storage. Local/demo/test preserve the
 * explicit in-memory path for unit tests and DB-less development.
 */
@Module({
  imports: [PostgresModule],
  controllers: [PilotLoopController, PilotClosureController, FeedbackTelemetryController, LearningController, LeadExportController, DataLifecycleController, ContactAttemptController, AssertionDeliveryController, ManagerExceptionsController, AttentionController, DistributionReadController, DistributionProposalController, KnowledgeController],
  providers: [
    { provide: TIMEZONE_CATALOG_PROBE, inject: [PostgresService], useFactory: (db: PostgresService) => new PgTimezoneValidator(db) },
    { provide: ATTENTION_STORE, inject: [PostgresService], useFactory: (db: PostgresService) => new PgAttentionStore(db) },
    { provide: CONVERSATION_ATTENTION_SERVICE, inject: [ATTENTION_STORE, PilotLoopService, LEAD_ACCESS_POLICY, TIMEZONE_CATALOG_PROBE],
      useFactory: (store: import('../ports/conversation-attention').AttentionStore, loop: PilotLoopService, policy: LeadAccessPolicy, timezoneProbe: import('../ports/conversation-attention').TimezoneCatalogProbe) =>
        new ConversationAttentionService(store, async (ctx, leadId) => {
          requirePilotLeadAccess(ctx, await loop.get(leadId as LeadId), policy);
        }, contentDigester(), timezoneProbe, resolveAttentionWorkspaceGate()) },
    {provide:SourceContinuityService,inject:[PostgresService,PilotLoopService,LEAD_ACCESS_POLICY,SOURCE_OPERATIONAL_MODE],
      useFactory:(db:PostgresService,loop:PilotLoopService,policy:LeadAccessPolicy,operationalEnabled:boolean)=>{
        const read=async(ctx:Parameters<typeof requirePilotLeadAccess>[0],id:string)=>{requirePilotLeadAccess(ctx,await loop.get(id as LeadId),policy);};
        const mutate:SourceLinkAuthorization=async(ctx,id,locked)=>{
          if(locked){
            if(locked.workspaceId!==ctx.workspaceId||!policy.canAccessLead(ctx,{id,workspaceId:locked.workspaceId,assignedTo:locked.ownerUserId??undefined}))throw new SourceIntegrationError('LEAD_ACCESS_DENIED',403);
            requireOwner({ownerUserId:locked.ownerUserId??undefined},ctx.userId,'associate source evidence');return;
          }
          const state=await loop.get(id as LeadId);requirePilotLeadAccess(ctx,state,policy);requireOwner(state!,ctx.userId,'associate source evidence');
        };
        const linkObserver = createAttentionSourceLinkReconciler({ enabled: resolveAttentionWorkspaceGate() });
        return new SourceContinuityService(new PgSourceEpisodeLinkStore(db, linkObserver),mutate,read,contentDigester(),operationalEnabled);
      }},
    {provide:LinkedSourceEvidenceQuery,inject:[SourceContinuityService,PostgresService],
      useFactory:(continuity:SourceContinuityService,db:PostgresService)=>new LinkedSourceEvidenceQuery(continuity,new PgLinkedSourceEvidenceReader(db))},
    { provide: SOURCE_SYNTHETIC_MODE, useFactory: () => syntheticSourceMode() },
    {
      provide: SOURCE_OPERATIONAL_MODE,
      inject: [SOURCE_SYNTHETIC_MODE],
      useFactory: (syntheticEnabled: boolean) => operationalSourceMode(syntheticEnabled, process.env),
    },
    { provide: SourceIntegrationService, inject: [PostgresService, PilotLoopService, LEAD_ACCESS_POLICY, SOURCE_SYNTHETIC_MODE, SOURCE_OPERATIONAL_MODE, ATTENTION_STORE],
      useFactory: (db: PostgresService, loop: PilotLoopService, policy: LeadAccessPolicy, syntheticEnabled: boolean, operationalEnabled: boolean, attentionStore: PgAttentionStore) => {
        const liveEnabled = liveSourceMode(process.env);
        const unavailable = async (): Promise<never> => { throw new SourceIntegrationError('DURABLE_STORAGE_REQUIRED', 503); };
        const receiptObserver = resolvePilotStoreMode() === 'postgres'
          ? createReceiptIntakeObserverWithNurture({
              enabled: resolveAttentionWorkspaceGate(),
              attentionStore,
              digester: () => contentDigester(),
            })
          : undefined;
        const store: SourceIntegrationStore = resolvePilotStoreMode() === 'postgres' ? new PgSourceIntegrationStore(db, receiptObserver) : {
          createConnection: unavailable, revokeConnection: unavailable, listConnections: unavailable, intake: unavailable, evidence: unavailable,
        };
        return new SourceIntegrationService(store, async (ctx, id) => {
          requirePilotLeadAccess(ctx, await loop.get(id as LeadId), policy);
        }, operationalEnabled, { synthetic: syntheticEnabled, live: liveEnabled });
      } },
    { provide: SYNTHETIC_PILOT_MODE, useFactory: () => syntheticPilotOnly() },
    { provide: ManagerExceptionsService, inject: [PostgresService], useFactory: (db: PostgresService) =>
      new ManagerExceptionsService(resolvePilotStoreMode() === 'postgres' ? new PgManagerExceptionsReader(db, { includeAttention: resolveAttentionWorkspaceGate() }) : {
        scan: async () => { throw new ManagerExceptionsUnavailable(); },
      }) },
    AssertionDeliveryOps,
    { provide: ASSERTION_DELIVERY_OPS, useExisting: AssertionDeliveryOps },
    { provide: CONTACT_ATTEMPT_STORE, inject: [PostgresService, PILOT_STORE],
      useFactory: (db: PostgresService, store: PilotLoopStore): ContactAttemptStore =>
        resolvePilotStoreMode() === 'postgres' ? new PgContactAttemptStore(db) : new InMemoryContactAttemptStore(store) },
    { provide: ContactAttemptService, inject: [PILOT_STORE, LEAD_ACCESS_POLICY, CONTACT_ATTEMPT_STORE],
      useFactory: (store: PilotLoopStore, policy: LeadAccessPolicy, attempts: ContactAttemptStore) =>
        new ContactAttemptService(store, policy, contentDigester(), attempts) },
    { provide: DATA_LIFECYCLE_STORE, inject: [PostgresService], useFactory: (db: PostgresService): DataLifecycleStore =>
      resolvePilotStoreMode() === 'postgres' ? new PgDataLifecycleStore(db) : {
        configure: async () => { throw new DataLifecycleError('DURABLE_STORAGE_REQUIRED', 503); },
        preview: async () => { throw new DataLifecycleError('DURABLE_STORAGE_REQUIRED', 503); },
      } },
    FeedbackService,
    TelemetryService,
    { provide: FEEDBACK_SERVICE, useExisting: FeedbackService },
    { provide: TELEMETRY_SERVICE, useExisting: TelemetryService },
    { provide: LEARNING_TELEMETRY_SERVICE, useExisting: TelemetryService },
    { provide: LEAD_EXPORT_STORE, inject: [PostgresService], useFactory: (db: PostgresService): LeadExportStore =>
      resolvePilotStoreMode() === 'postgres' ? new PgLeadExportStore(db) : {
        exportLead: async () => { throw new LeadExportError('DURABLE_STORAGE_REQUIRED', 503); },
      } },
    {
      provide: DURABILITY,
      useFactory: () => ({ durable: resolvePilotStoreMode() === 'postgres' }),
    },
    AuthService,
    RbacService,
    { provide: AUTH_CONTEXT_RESOLVER, useExisting: AuthService },
    { provide: LEAD_ACCESS_POLICY, useExisting: RbacService },
    { provide: PILOT_ASSIGNEE_DIRECTORY, inject: [MEMBERSHIP_STORE], useFactory: (memberships: MembershipStore): PilotAssigneeDirectory => ({
      list: async (workspaceId) => (await memberships.list(workspaceId, { status: 'active', limit: 500 }))
        .filter(member => member.status === 'active' && member.revokedAt === null && member.workspaceId === workspaceId)
        .map(member => ({ userId: member.userId, role: member.baseRole })),
    }) },
    AuditStore,
    ManualAdapter,
    {
      provide: PILOT_STORE,
      inject: [PgPilotStore, InMemoryPilotStore],
      useFactory: (pg: PgPilotStore, mem: InMemoryPilotStore): PilotLoopStore =>
        resolvePilotStoreMode() === 'postgres' ? pg : mem,
    },
    PgPilotStore,
    InMemoryPilotStore,
    { provide: QUALIFICATION_STORE, inject: [PostgresService], useFactory: (db: PostgresService): QualificationStore => new PgQualificationStore(db, contentDigester()) },
    { provide: META_OBSERVATION_ADMISSION_STORE, inject: [PostgresService], useFactory: (db: PostgresService): MetaObservationAdmissionStore => new PgMetaObservationAdmissionStore(db, contentDigester()) },
    {
      provide: PilotLoopService,
      inject: [PILOT_STORE, ManualAdapter, SYNTHETIC_PILOT_MODE],
      useFactory: (store: PilotLoopStore, adapter: ManualAdapter, syntheticOnly: boolean) => new PilotLoopService(store, adapter, syntheticOnly),
    },
    { provide: DISTRIBUTION_FEATURE_CONFIG, useFactory: (): DistributionFeatureConfig => resolveDistributionFeatureConfig() },
    {
      provide: DISTRIBUTION_STORE,
      inject: [PostgresService],
      useFactory: (db: PostgresService): DistributionPersistenceStore => {
        if (resolvePilotStoreMode() === 'postgres') return new PgDistributionStore(db);
        const unavailable = async (): Promise<never> => {
          throw new DistributionReadError('DURABLE_STORAGE_REQUIRED', 503);
        };
        return {
          withTransaction: unavailable,
          recordPolicyRevision: unavailable,
          listActivePolicies: unavailable,
          getPolicyRevision: unavailable,
          findProposalById: unavailable,
          listProposals: unavailable,
          listAuditForWorkspace: unavailable,
        };
      },
    },
    {
      provide: PersistentDistributionProposalService,
      inject: [DISTRIBUTION_FEATURE_CONFIG, MEMBERSHIP_STORE, DISTRIBUTION_STORE],
      useFactory: (
        config: DistributionFeatureConfig,
        membershipReader: MembershipStore,
        store: DistributionPersistenceStore,
      ) => new PersistentDistributionProposalService({
        config,
        membershipReader,
        store,
        contentDigester: contentDigester(),
      }),
    },
    {
      provide: DistributionReadService,
      inject: [DISTRIBUTION_STORE, DISTRIBUTION_FEATURE_CONFIG, LEAD_ACCESS_POLICY, PILOT_STORE],
      useFactory: (
        store: DistributionPersistenceStore,
        config: DistributionFeatureConfig,
        leadAccessPolicy: LeadAccessPolicy,
        pilotStore: PilotLoopStore,
      ) => new DistributionReadService({ store, config, leadAccessPolicy, pilotStore }),
    },
    {
      provide: DistributionProposalCommandService,
      inject: [PersistentDistributionProposalService, PILOT_STORE, DISTRIBUTION_FEATURE_CONFIG, QUALIFICATION_STORE, META_OBSERVATION_ADMISSION_STORE],
      useFactory: (
        proposals: PersistentDistributionProposalService,
        pilotStore: PilotLoopStore,
        config: DistributionFeatureConfig,
        qualificationStore: QualificationStore,
        admissions: MetaObservationAdmissionStore,
      ) => new DistributionProposalCommandService({ proposals, pilotStore, config, qualificationStore,
        qualificationRequired: process.env.J02_DISTRIBUTION_QUALIFICATION_REQUIRED === 'true',
        workflowAuthority: { isJ02Lead: (workspaceId, leadId) => admissions.hasLeadAdmission(workspaceId, leadId) } }),
    },
    { provide: PilotClosureService, inject: [PILOT_STORE, LEAD_ACCESS_POLICY, PILOT_ASSIGNEE_DIRECTORY],
      useFactory: (store: PilotLoopStore, policy: LeadAccessPolicy, directory: PilotAssigneeDirectory) =>
        new PilotClosureService(store, policy, contentDigester(), directory) },
    { provide: KNOWLEDGE_FEATURE_CONFIG, useFactory: (): KnowledgeFeatureConfig => resolveKnowledgeFeatureConfig() },
    {
      provide: KNOWLEDGE_STORE,
      inject: [PostgresService],
      useFactory: (db: PostgresService): KnowledgeStore =>
        resolvePilotStoreMode() === 'postgres' ? new PgKnowledgeStore(db) : new InMemoryKnowledgeStore(),
    },
    {
      provide: KnowledgeService,
      inject: [KNOWLEDGE_STORE, KNOWLEDGE_FEATURE_CONFIG],
      useFactory: (store: KnowledgeStore, config: KnowledgeFeatureConfig) =>
        new KnowledgeService(store, contentDigester(), config),
    },
  ],
  // Shared with the integration controller so enrollment issuance uses the same resolver
  // (whatever AuthContextResolver this module binds, e.g. a future OIDC resolver).
  exports: [PILOT_STORE, PilotLoopService, PilotClosureService, QUALIFICATION_STORE, AUTH_CONTEXT_RESOLVER, SYNTHETIC_PILOT_MODE, SOURCE_SYNTHETIC_MODE, SOURCE_OPERATIONAL_MODE, ATTENTION_STORE, DISTRIBUTION_FEATURE_CONFIG, DISTRIBUTION_STORE, PersistentDistributionProposalService, DistributionProposalCommandService, DistributionReadService, SourceIntegrationService, SourceContinuityService, LinkedSourceEvidenceQuery, META_OBSERVATION_ADMISSION_STORE, KNOWLEDGE_FEATURE_CONFIG, KNOWLEDGE_STORE, KnowledgeService],
})
export class PilotLoopModule {}
