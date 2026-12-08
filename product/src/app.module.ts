import { ConversationDraftController } from './api/conversation-draft.controller';
import { ConversationDraftService } from './application/assist/conversation-draft.service';
import { KnowledgeService } from './application/knowledge/knowledge.service';
import { IntegrationController } from './api/integration.controller';
import { isDeepStrictEqual } from 'node:util';
import { resolve } from 'node:path';
import { IntegrationIntake } from './application/integration/intake';
import { PgIntegrationStore } from './infra/integration/pg-integration.store';
import { PostgresService } from './infra/postgres/postgres.service';
import { Inject, Module, type NestModule } from '@nestjs/common';
import { APP_INTERCEPTOR, HttpAdapterHost } from '@nestjs/core';
import type { FastifyAdapter } from '@nestjs/platform-fastify';
import { Controller, Get, Header } from '@nestjs/common';
import { OPERATOR_CLIENT_HTML } from './api/operator-client';

@Controller()
class OperatorClientController {
  @Get('operator')
  @Header('content-type', 'text/html; charset=utf-8')
  operator(): string { return OPERATOR_CLIENT_HTML; }
}
import { HealthModule } from './scripts/health.module';
import { PilotLoopModule } from './scripts/pilot-loop.module';
import { NativeCrmModule } from './scripts/native-crm.module';
import { DashboardSummaryModule } from './scripts/dashboard-summary.module';
import { ConnectorHealthController } from './api/connector-health.controller';
import { ConnectorHealthQuery } from './application/observability/connector-health';
import { JsonLogger } from './infra/observability/json-logger';
import { HttpMetrics } from './infra/observability/http-metrics';
import { MetricsReporter, RequestContextInterceptor, registerHttpObservability, type HookHost } from './infra/observability/http-observability';
import { PgConnectorHealthReader } from './infra/observability/pg-connector-health.reader';
import { AlsRequestAnnotator } from './infra/observability/request-context';
import { CONNECTOR_HEALTH_READER, type ConnectorHealthReader } from './ports/connector-health';
import { REQUEST_ANNOTATOR } from './ports/request-context';
import { OidcAuthModule } from './infra/auth/oidc-auth.module';
import { MembershipController } from './api/membership.controller';
import { BrowserSessionController } from './api/browser-session.controller';
import { AssertionDeliveryRunner } from './infra/governed-action/assertion-delivery.runner';
import { SourceIntegrationController } from './api/source-integration.controller';
import { SourceIntegrationService } from './application/source-integration/source-integration.service';
import { SourceGovernedProposalService } from './application/source-integration/source-governed-proposal';
import { GovernedActionService } from './application/governed-action/governed-action.service';
import { OperatorTagFixtureController } from './api/operator-tag-fixture.controller';
import { createOperatorTagFixture } from './infra/governed-action/operator-tag-fixture';
import { OPERATOR_TAG_FIXTURE, type OperatorTagFixtureCommands } from './ports/operator-tag-fixture';
import { MEMBERSHIP_STORE, type MembershipReader } from './ports/auth';
import { PgSourceIntegrationStore } from './infra/source-integration/pg-source-integration.store';
import { SourceFixtureIntake } from './application/source-integration/fixture-intake';
import { SOURCE_FIXTURE_DECODER, type SourceFixtureDecoder } from './ports/source-fixture-decoder';
import { decodePancakeSynthetic, PANCAKE_SYNTHETIC_FIXTURE } from './adapters/pancake-synthetic/pancake-synthetic';
import { decodeMetaSynthetic, META_SYNTHETIC_FIXTURE } from './adapters/meta-synthetic/meta-page-fixture';
import { decodeZaloPersonalSynthetic, ZALO_PERSONAL_SYNTHETIC_FIXTURE } from './adapters/zalo-personal-synthetic/zalo-personal-fixture';
import { SourceContinuityController } from './api/source-continuity.controller';
import { OperatorSyncHealthController } from './api/operator-sync-health.controller';
import { OperatorSyncHealthQuery } from './application/operator-sync-health';
import { PgOperatorSyncHealthReader } from './infra/observability/pg-operator-sync-health.reader';
import { PgSyncCheckpointStore } from './infra/sync/pg-sync-checkpoint.store';
import { admitSyncObservation } from './application/durable-sync/admission';
import { SOURCE_SYNTHETIC_MODE } from './ports/source-fixture-decoder';
import { SourceIntegrationError } from './ports/source-observation';
import { PancakeWebhookController } from './api/pancake-webhook.controller';
import { HybridObservationController } from './api/hybrid-observation.controller';
import { HYBRID_FIXTURE_READER, type HybridFixtureReader } from './ports/hybrid-fixture-reader';
import { ConfiguredHybridFixtureReader } from './adapters/hybrid-sdk/fixture-reader';
import { MetaLeadAdsFixtureController } from './api/meta-lead-ads-fixture.controller';
import { MetaObservationAdmissionController } from './api/meta-observation-admission.controller';
import { META_LEAD_ADS_FIXTURE_FACTORY, type MetaLeadAdsFixtureFactory } from './ports/meta-lead-ads-fixture';
import { MetaLeadAdsConnector } from './adapters/meta-lead-ads/meta-lead-ads-connector';
import { SyntheticProviderOAuthController } from './api/synthetic-provider-oauth.controller';
import { SyntheticProviderOAuthService } from './application/provider-credentials/synthetic-provider-oauth.service';
import { TestOnlyProviderCredentialStore } from './application/provider-credentials/test-only-credential-store';
import { LoopbackSyntheticOAuthExchange } from './infra/auth/loopback-synthetic-oauth-exchange';
import { PgFixtureCredentialPersistence } from './infra/auth/pg-fixture-credential-persistence';
import { SYNTHETIC_PROVIDER_OAUTH, SyntheticOAuthError, type SyntheticOAuthConfig } from './ports/synthetic-provider-oauth';
import { ATTENTION_STORE } from './ports/conversation-attention';
import { PgAttentionStore } from './infra/attention/pg-attention.store';
import { attentionFeatureMode } from './infra/attention/attention-feature-mode';
import { createAttentionReceiptIntakeObserver } from './infra/attention/attention-receipt-intake-observer';
import { contentDigester } from './ports/content-digester-runtime';
import { AdsReportingController } from './api/ads-reporting.controller';
import { ADS_REPORTING_STORE } from './ports/ads-reporting-token';
import type { AdsReportingStore } from './ports/ads-reporting';
import { PgAdsReportingStore } from './infra/postgres/pg-ads-reporting.store';
import { GoogleAdsAcquisitionController } from './api/google-ads-acquisition.controller';
import { GoogleAdsReportingApplicationService } from './application/ads/google-ads-reporting-application';
import { MetaAdsAcquisitionController } from './api/meta-ads-acquisition.controller';
import { MetaAdsReportingApplicationService } from './application/ads/meta-ads-reporting-application';
import { TikTokAdsAcquisitionController } from './api/tiktok-ads-acquisition.controller';
import { TikTokAdsReportingApplicationService } from './application/ads/tiktok-ads-reporting-application';
import { AdsMcpController } from './api/ads-mcp.controller';
import { AdsMcpApplicationService } from './application/mcp/ads-mcp-application.service';
import { MCP_ADS_ADAPTERS, type AdsMcpProviderAdapter } from './ports/ads-mcp';
import { McpRuntimeError } from './ports/mcp-runtime';
import { PgAdsMcpAuthority } from './infra/mcp/pg-ads-mcp-authority';
import { McpRuntimeService } from './application/mcp/mcp-runtime.service';
import { BoundedJsonSchemaValidator, BoundedMcpTransportFactory, DonorMcpToolNameChecker } from './adapters/mcp-sdk/mcp-client-transport';
import { googleAdsDonorAdapter } from './adapters/mcp-sdk/google-ads-donor.adapter';
import { metaTikTokDonorAdapter } from './adapters/mcp-sdk/meta-tiktok-donor.adapter';
import { isSyntheticRuntimeAllowed, validateLoopbackEndpoint } from './application/mcp/mcp-policy';
import { IntegrationCatalogController } from './api/integration-catalog.controller';
import { IntegrationCatalogService } from './application/integration/integration-catalog.service';
import { INTEGRATION_CATALOG_SERVICE } from './ports/integration-catalog';
import { IntegrationSyncController } from './api/integration-sync.controller';
import { IntegrationSyncService } from './application/integration/integration-sync.service';
import {
  CompositeConnectorSyncDispatcher,
  PancakeTokenSyncHandler,
} from './application/integration/connector-sync-dispatcher';
import {
  CONNECTOR_SYNC_DISPATCHER,
  INTEGRATION_SYNC_JOB_STORE,
  INTEGRATION_SYNC_SERVICE,
  type ConnectorSyncDispatcherPort,
  type IntegrationSyncJobStorePort,
} from './ports/integration-sync';
import { ALL_CONNECTOR_MANIFESTS } from './application/integration/connector-registry';
import { validateConnectorRegistryComposition, type ValidatedConnectorComposition } from './ports/connector-factory';
import { LIVE_ADS_AUTHORITY, PgLiveAdsAuthority } from './infra/integration/pg-live-ads-authority';
import { PancakeTokenConnectorController } from './api/pancake-token-connector.controller';
import {
  PANCAKE_PAGE_TOKEN_CONNECTOR_ID,
  PANCAKE_TOKEN_CONNECTOR_SERVICE,
  PancakeTokenConnectorService,
} from './application/integration/pancake-token-connector.service';
import { PancakeMcpConnectorController } from './api/pancake-mcp-connector.controller';
import {
  PANCAKE_MCP_CONNECTOR_SERVICE,
  PANCAKE_REMOTE_MCP_CONNECTOR_ID,
  PancakeMcpConnectorService,
  PancakeMcpSyncHandler,
} from './application/integration/pancake-mcp-connector.service';
import { HubSpotPrivateAppConnectorController } from './api/hubspot-private-app-connector.controller';
import {
  HUBSPOT_PRIVATE_APP_CONNECTOR_ID,
  HUBSPOT_PRIVATE_APP_CONNECTOR_SERVICE,
  HubSpotPrivateAppConnectorService,
  HubSpotPrivateAppSyncHandler,
} from './application/integration/hubspot-private-app-connector.service';
import { PancakePosConnectorController } from './api/pancake-pos-connector.controller';
import {
  PANCAKE_POS_CONNECTOR_ID,
  PANCAKE_POS_CONNECTOR_SERVICE,
  PancakePosConnectorService,
  PancakePosSyncHandler,
} from './application/integration/pancake-pos-connector.service';
import { MetaSystemUserConnectorController } from './api/meta-system-user-connector.controller';
import {
  META_SYSTEM_USER_CONNECTOR_ID,
  META_SYSTEM_USER_CONNECTOR_SERVICE,
  MetaSystemUserConnectorService,
  MetaSystemUserSyncHandler,
} from './application/integration/meta-system-user-connector.service';
import { MetaAdsOAuthConnectorController } from './api/meta-ads-oauth-connector.controller';
import {
  META_ADS_OAUTH_CONNECTOR_ID,
  META_ADS_OAUTH_CONNECTOR_SERVICE,
  MetaAdsOAuthConnectorService,
  MetaAdsOAuthSyncHandler,
} from './application/integration/meta-ads-oauth-connector.service';
import { MetaLeadAdsConnectorController } from './api/meta-lead-ads-connector.controller';
import {
  META_LEAD_ADS_CONNECTOR_ID,
  META_LEAD_ADS_CONNECTOR_SERVICE,
  MetaLeadAdsConnectorService,
  MetaLeadAdsSyncHandler,
} from './application/integration/meta-lead-ads-connector.service';
import { TikTokAdsConnectorController } from './api/tiktok-ads-connector.controller';
import {
  TIKTOK_ADS_CONNECTOR_ID,
  TIKTOK_ADS_CONNECTOR_SERVICE,
  TikTokAdsConnectorService,
  TikTokAdsSyncHandler,
} from './application/integration/tiktok-ads-connector.service';
import { ZaloPersonalCompanionConnectorController } from './api/zalo-personal-companion-connector.controller';
import {
  ZALO_PERSONAL_COMPANION_CONNECTOR_ID,
  ZALO_PERSONAL_COMPANION_CONNECTOR_SERVICE,
  ZaloPersonalCompanionConnectorService,
  ZaloPersonalCompanionSyncHandler,
} from './application/integration/zalo-personal-companion-connector.service';
import { IntegrationSyncScheduleController } from './api/integration-sync-schedule.controller';
import { RecurringSyncWorkerService } from './application/integration/recurring-sync-worker.service';
import { createIntegrationSyncScheduleStore } from './infra/sync/pg-integration-sync-schedule.store';
import {
  INTEGRATION_SYNC_SCHEDULE_STORE,
  RECURRING_SYNC_WORKER_SERVICE,
  type IntegrationSyncScheduleStorePort,
} from './ports/integration-sync-schedule';
import { createCredentialBroker } from './infra/integration/credential-broker.factory';
import { createIntegrationSyncJobStore } from './infra/sync/sync-job-store.factory';
import { CREDENTIAL_BROKER, type CredentialBrokerPort } from './ports/connector-credential-bundle';

const VALIDATED_CONNECTOR_COMPOSITION = Symbol('VALIDATED_CONNECTOR_COMPOSITION');
import { BUILD_IDENTITY } from './ports/runtime-policy';
import { resolveRuntimeClassification } from './application/runtime/runtime-policy';
import { loadBuildIdentity } from './infra/runtime/build-identity';
import { resolvePilotStoreMode } from './infra/postgres/postgres.service';

export function composeAdsMcp(
  db: PostgresService, membership: MembershipReader,
  oauth: SyntheticProviderOAuthService | null, adapters: readonly AdsMcpProviderAdapter[],
): AdsMcpApplicationService {
  const allowedStdioRoots = [resolve(process.cwd(), 'scripts', 'mcp-interop')];
  const transportFactory = new BoundedMcpTransportFactory({ allowedStdioRoots });
  const schemaValidator = new BoundedJsonSchemaValidator();
  const toolNameChecker = new DonorMcpToolNameChecker();
  const pg = new PgAdsMcpAuthority(db);
  return new AdsMcpApplicationService({
    adapters: oauth?.managedReader ? adapters : [], membership,
    binding: pg.binding.bind(pg),
    credential(scope, actor) {
      if (!oauth?.managedReader?.supports(scope)) throw new McpRuntimeError('MCP_FORBIDDEN', 403);
      return oauth.managedReader.resolve(scope, async () => actor);
    },
    runtime: authority => new McpRuntimeService({ authority, provenance: pg, transportFactory, schemaValidator, toolNameChecker, allowedStdioRoots }),
  });
}

const OPERATOR_TAG_COMPOSITION = Symbol('OPERATOR_TAG_COMPOSITION');

function operatorTagComposition(db: PostgresService, members: MembershipReader, source: SourceIntegrationService, enabled: boolean) {
  const fixture = createOperatorTagFixture(db, members, new PgSourceIntegrationStore(db), enabled);
  if (!fixture) return null;
  const actions = new GovernedActionService(fixture.deps);
  const commands: OperatorTagFixtureCommands = {
    discover: fixture.discover,
    async get(ctx, connectionId, proposalId) {
      await fixture.assertOperator(ctx, connectionId);
      const proposal = await actions.get({ id: ctx.userId, workspaceId: ctx.workspaceId }, proposalId);
      if (proposal.capabilityId !== fixture.capabilityId || !fixture.isScoped(ctx.workspaceId, proposal.target) ||
          !await fixture.admitsEvidence(proposal.evidenceRefs)) {
        throw new SourceIntegrationError('SOURCE_GOVERNED_PROPOSAL_DISABLED', 404);
      }
      return { proposal, active: await fixture.sourceActive() };
    },
    preview: actions.preview.bind(actions),
    authorize: actions.authorize.bind(actions),
    execute: actions.execute.bind(actions),
    verify: actions.verify.bind(actions),
  };
  const proposals = new SourceGovernedProposalService(source, actions, async (ctx, connectionId, observation, tagRef) => {
    await fixture.authorizeProposal(ctx, connectionId, observation, tagRef);
    const { originalMeta: _originalMeta, ...sample } = structuredClone(PANCAKE_SYNTHETIC_FIXTURE);
    sample.payload.page_id = observation.accountId;
    sample.payload.data.message.page_id = observation.accountId;
    sample.payload.data.conversation.id = observation.native.conversationId!;
    sample.payload.data.message.conversation_id = observation.native.conversationId!;
    if (!isDeepStrictEqual(decodePancakeSynthetic(sample), observation)) {
      throw new SourceIntegrationError('SOURCE_SCHEMA_INVALID', 400);
    }
  });
  return { commands, proposals };
}

/** Composition root for the manual pilot loop and health delivery. */
@Module({
  imports: [HealthModule, PilotLoopModule, OidcAuthModule, NativeCrmModule, DashboardSummaryModule],
  controllers: [ConversationDraftController, OperatorClientController, IntegrationController, IntegrationCatalogController, IntegrationSyncController, IntegrationSyncScheduleController, PancakeTokenConnectorController, PancakeMcpConnectorController, PancakePosConnectorController, HubSpotPrivateAppConnectorController, MetaSystemUserConnectorController, MetaAdsOAuthConnectorController, MetaLeadAdsConnectorController, TikTokAdsConnectorController, ZaloPersonalCompanionConnectorController, HybridObservationController, PancakeWebhookController, MetaLeadAdsFixtureController, MetaObservationAdmissionController, SyntheticProviderOAuthController, ConnectorHealthController, MembershipController, BrowserSessionController, SourceIntegrationController, SourceContinuityController, OperatorSyncHealthController, OperatorTagFixtureController, AdsReportingController, GoogleAdsAcquisitionController, MetaAdsAcquisitionController, TikTokAdsAcquisitionController, AdsMcpController],
  providers: [
    { provide: BUILD_IDENTITY, useFactory: () => loadBuildIdentity(process.env) },
    { provide: CREDENTIAL_BROKER, inject: [PostgresService], useFactory: (db: PostgresService): CredentialBrokerPort => createCredentialBroker(db, process.env) },
    { provide: LIVE_ADS_AUTHORITY, inject: [PostgresService], useFactory: (db: PostgresService) => new PgLiveAdsAuthority(db) },
    { provide: PANCAKE_TOKEN_CONNECTOR_SERVICE, inject: [SourceIntegrationService, CREDENTIAL_BROKER], useFactory: (s: SourceIntegrationService, b: CredentialBrokerPort) => new PancakeTokenConnectorService(s, b) },
    { provide: PANCAKE_MCP_CONNECTOR_SERVICE, inject: [SourceIntegrationService, CREDENTIAL_BROKER], useFactory: (s: SourceIntegrationService, b: CredentialBrokerPort) => new PancakeMcpConnectorService(s, b) },
    { provide: HUBSPOT_PRIVATE_APP_CONNECTOR_SERVICE, inject: [SourceIntegrationService, CREDENTIAL_BROKER], useFactory: (s: SourceIntegrationService, b: CredentialBrokerPort) => new HubSpotPrivateAppConnectorService(s, b) },
    { provide: PANCAKE_POS_CONNECTOR_SERVICE, inject: [SourceIntegrationService, CREDENTIAL_BROKER], useFactory: (s: SourceIntegrationService, b: CredentialBrokerPort) => new PancakePosConnectorService(s, b) },
    { provide: META_SYSTEM_USER_CONNECTOR_SERVICE, inject: [SourceIntegrationService, CREDENTIAL_BROKER, LIVE_ADS_AUTHORITY],
      useFactory: (s: SourceIntegrationService, b: CredentialBrokerPort, liveAds: PgLiveAdsAuthority) =>
        new MetaSystemUserConnectorService(s, b, undefined, undefined, undefined,
          resolvePilotStoreMode() === 'postgres' ? {
            bindReportingAccount: (ctx, input) => liveAds.bindReportingAccount(null, ctx, input),
            revokeBinding: (ctx, id) => liveAds.revokeBinding(ctx, id),
          } : null) },
    { provide: META_ADS_OAUTH_CONNECTOR_SERVICE, inject: [SourceIntegrationService, CREDENTIAL_BROKER, LIVE_ADS_AUTHORITY],
      useFactory: (s: SourceIntegrationService, b: CredentialBrokerPort, liveAds: PgLiveAdsAuthority) =>
        new MetaAdsOAuthConnectorService(s, b, undefined, undefined, undefined,
          resolvePilotStoreMode() === 'postgres' ? {
            bindReportingAccount: (ctx, input) => liveAds.bindReportingAccount(null, ctx, input),
            revokeBinding: (ctx, id) => liveAds.revokeBinding(ctx, id),
          } : null) },
    { provide: META_LEAD_ADS_CONNECTOR_SERVICE, inject: [SourceIntegrationService, CREDENTIAL_BROKER],
      useFactory: (s: SourceIntegrationService, b: CredentialBrokerPort) => new MetaLeadAdsConnectorService(s, b) },
    { provide: TIKTOK_ADS_CONNECTOR_SERVICE, inject: [SourceIntegrationService, CREDENTIAL_BROKER, LIVE_ADS_AUTHORITY],
      useFactory: (s: SourceIntegrationService, b: CredentialBrokerPort, liveAds: PgLiveAdsAuthority) =>
        new TikTokAdsConnectorService(s, b, undefined, undefined, undefined,
          resolvePilotStoreMode() === 'postgres' ? {
            bindReportingAccount: (ctx, input) => liveAds.bindReportingAccount(null, ctx, input),
            revokeBinding: (ctx, id) => liveAds.revokeBinding(ctx, id),
          } : null) },
    { provide: ZALO_PERSONAL_COMPANION_CONNECTOR_SERVICE, inject: [SourceIntegrationService, CREDENTIAL_BROKER],
      useFactory: (s: SourceIntegrationService, b: CredentialBrokerPort) => new ZaloPersonalCompanionConnectorService(s, b) },
    { provide: VALIDATED_CONNECTOR_COMPOSITION,
      inject: [PANCAKE_TOKEN_CONNECTOR_SERVICE, PANCAKE_MCP_CONNECTOR_SERVICE, PANCAKE_POS_CONNECTOR_SERVICE, HUBSPOT_PRIVATE_APP_CONNECTOR_SERVICE, META_SYSTEM_USER_CONNECTOR_SERVICE, META_ADS_OAUTH_CONNECTOR_SERVICE, META_LEAD_ADS_CONNECTOR_SERVICE, TIKTOK_ADS_CONNECTOR_SERVICE, ZALO_PERSONAL_COMPANION_CONNECTOR_SERVICE, CREDENTIAL_BROKER],
      useFactory: (pk: PancakeTokenConnectorService, pkMcp: PancakeMcpConnectorService, pkPos: PancakePosConnectorService, hs: HubSpotPrivateAppConnectorService, metaSu: MetaSystemUserConnectorService, metaAds: MetaAdsOAuthConnectorService, metaLead: MetaLeadAdsConnectorService, tiktokAds: TikTokAdsConnectorService, zaloCmp: ZaloPersonalCompanionConnectorService, b: CredentialBrokerPort): ValidatedConnectorComposition =>
        validateConnectorRegistryComposition(ALL_CONNECTOR_MANIFESTS, [
          { connectorId: PANCAKE_PAGE_TOKEN_CONNECTOR_ID, providerId: 'pancake', authStrategy: 'page-access-token', connectEndpoint: '/v1/integrations/connectors/pancake-token/connect', productDestination: 'inbox', syncHandler: new PancakeTokenSyncHandler(pk, b) },
          { connectorId: PANCAKE_REMOTE_MCP_CONNECTOR_ID, providerId: 'pancake', authStrategy: 'mcp-token', connectEndpoint: '/v1/integrations/pancake-mcp/connect', productDestination: 'inbox', syncHandler: new PancakeMcpSyncHandler(pkMcp, b) },
          { connectorId: PANCAKE_POS_CONNECTOR_ID, providerId: 'pancake', authStrategy: 'api-key', connectEndpoint: '/v1/integrations/connectors/pancake-pos/connect', productDestination: 'crm-context', syncHandler: new PancakePosSyncHandler(pkPos, b) },
          { connectorId: HUBSPOT_PRIVATE_APP_CONNECTOR_ID, providerId: 'hubspot', authStrategy: 'private-app-token', connectEndpoint: '/v1/integrations/connectors/hubspot-private-app/connect', productDestination: 'crm-context', syncHandler: new HubSpotPrivateAppSyncHandler(hs, b) },
          { connectorId: META_SYSTEM_USER_CONNECTOR_ID, providerId: 'meta', authStrategy: 'system-user-token', connectEndpoint: '/v1/integrations/connectors/meta-system-user/connect', productDestination: 'ads', syncHandler: new MetaSystemUserSyncHandler(metaSu, b) },
          { connectorId: META_ADS_OAUTH_CONNECTOR_ID, providerId: 'meta', authStrategy: 'oauth2-auth-code', connectEndpoint: '/v1/integrations/connectors/meta-ads/connect', productDestination: 'ads', syncHandler: new MetaAdsOAuthSyncHandler(metaAds, b) },
          { connectorId: META_LEAD_ADS_CONNECTOR_ID, providerId: 'meta', authStrategy: 'page-access-token', connectEndpoint: '/v1/integrations/connectors/meta-lead-ads/connect', productDestination: 'leads', syncHandler: new MetaLeadAdsSyncHandler(metaLead, b) },
          { connectorId: TIKTOK_ADS_CONNECTOR_ID, providerId: 'tiktok', authStrategy: 'oauth2-auth-code', connectEndpoint: '/v1/integrations/connectors/tiktok-ads/connect', productDestination: 'ads', syncHandler: new TikTokAdsSyncHandler(tiktokAds, b) },
          { connectorId: ZALO_PERSONAL_COMPANION_CONNECTOR_ID, providerId: 'zalo-personal', authStrategy: 'unofficial-session', connectEndpoint: '/v1/integrations/connectors/zalo-personal-companion/connect', productDestination: 'inbox', syncHandler: new ZaloPersonalCompanionSyncHandler(zaloCmp, b) },
        ]) },
    { provide: CONNECTOR_SYNC_DISPATCHER, inject: [VALIDATED_CONNECTOR_COMPOSITION], useFactory: (c: ValidatedConnectorComposition) => new CompositeConnectorSyncDispatcher(c.syncHandlers) },
    { provide: INTEGRATION_SYNC_JOB_STORE, inject: [PostgresService], useFactory: (db: PostgresService): IntegrationSyncJobStorePort => createIntegrationSyncJobStore(db, process.env) },
    { provide: INTEGRATION_SYNC_SCHEDULE_STORE, inject: [PostgresService], useFactory: (db: PostgresService): IntegrationSyncScheduleStorePort => createIntegrationSyncScheduleStore(db, process.env) },
    { provide: INTEGRATION_SYNC_SERVICE, inject: [SourceIntegrationService, OperatorSyncHealthQuery, CONNECTOR_SYNC_DISPATCHER, INTEGRATION_SYNC_JOB_STORE],
      useFactory: (s: SourceIntegrationService, h: OperatorSyncHealthQuery, d: ConnectorSyncDispatcherPort, j: IntegrationSyncJobStorePort) => new IntegrationSyncService(s, h, undefined, undefined, d, j) },
    { provide: RECURRING_SYNC_WORKER_SERVICE, inject: [SourceIntegrationService, CONNECTOR_SYNC_DISPATCHER, INTEGRATION_SYNC_JOB_STORE, INTEGRATION_SYNC_SCHEDULE_STORE, CREDENTIAL_BROKER],
      useFactory: (s: SourceIntegrationService, d: ConnectorSyncDispatcherPort, j: IntegrationSyncJobStorePort, sch: IntegrationSyncScheduleStorePort, b: CredentialBrokerPort) =>
        new RecurringSyncWorkerService(s, d, j, sch, b) },
    { provide: INTEGRATION_CATALOG_SERVICE, inject: [PostgresService, VALIDATED_CONNECTOR_COMPOSITION],
      useFactory: (db: PostgresService, composition: ValidatedConnectorComposition) => {
        let runtime;
        try { runtime = resolveRuntimeClassification(process.env); }
        catch { runtime = { deploymentMode: 'development' as const, providerExecutionMode: 'disabled' as const, liveProvidersAuthorized: false }; }
        return new IntegrationCatalogService(resolvePilotStoreMode() === 'postgres' ? new PgSourceIntegrationStore(db) : null, runtime, composition.composedConnectorIds);
      } },
    { provide: ConversationDraftService, inject: [SourceIntegrationService, KnowledgeService],
      useFactory: (source: SourceIntegrationService, knowledge: KnowledgeService) =>
        new ConversationDraftService(source, knowledge, process.env.CONVERSATION_DRAFT_FIXTURE_ENABLED === 'true'
          && process.env.AUTH_MODE === 'oidc' && isSyntheticRuntimeAllowed()) },
    { provide: MCP_ADS_ADAPTERS, useFactory: () => {
      if (!isSyntheticRuntimeAllowed() || process.env.AUTH_MODE !== 'oidc') return [];
      const google = process.env.NORTHSTAR_DONOR_GOOGLE_MCP_URL;
      const meta = process.env.NORTHSTAR_DONOR_META_MCP_URL;
      const tiktok = process.env.NORTHSTAR_DONOR_TIKTOK_MCP_URL;
      return [
        ...(google ? [googleAdsDonorAdapter(validateLoopbackEndpoint(google))] : []),
        ...(meta ? [metaTikTokDonorAdapter('meta-ads', validateLoopbackEndpoint(meta))] : []),
        ...(tiktok ? [metaTikTokDonorAdapter('tiktok-ads', validateLoopbackEndpoint(tiktok))] : []),
      ];
    } },
    { provide: AdsMcpApplicationService,
      inject: [PostgresService, MEMBERSHIP_STORE, SYNTHETIC_PROVIDER_OAUTH, MCP_ADS_ADAPTERS], useFactory: composeAdsMcp },
    { provide: ADS_REPORTING_STORE, inject: [PostgresService], useFactory: (db: PostgresService) => new PgAdsReportingStore(db) },
    { provide: GoogleAdsReportingApplicationService, inject: [HYBRID_FIXTURE_READER, ADS_REPORTING_STORE], useFactory: (reader: HybridFixtureReader, store: AdsReportingStore) => new GoogleAdsReportingApplicationService(reader, store) },
    { provide: MetaAdsReportingApplicationService, inject: [HYBRID_FIXTURE_READER, ADS_REPORTING_STORE], useFactory: (reader: HybridFixtureReader, store: AdsReportingStore) => new MetaAdsReportingApplicationService(reader, store) },
    { provide: TikTokAdsReportingApplicationService, inject: [HYBRID_FIXTURE_READER, ADS_REPORTING_STORE], useFactory: (reader: HybridFixtureReader, store: AdsReportingStore) => new TikTokAdsReportingApplicationService(reader, store) },
    {provide:OperatorSyncHealthQuery,inject:[PostgresService,SOURCE_SYNTHETIC_MODE,ATTENTION_STORE],useFactory:(db:PostgresService,enabled:boolean,attentionStore:PgAttentionStore)=>{
      const receiptObserver=createAttentionReceiptIntakeObserver({enabled:attentionFeatureMode(),attentionStore,digester:()=>contentDigester()});
      return new OperatorSyncHealthQuery(new PgOperatorSyncHealthReader(db),new PgSyncCheckpointStore(db,admitSyncObservation,async()=>{throw new SourceIntegrationError('WORKER_NOT_CONFIGURED',403);},receiptObserver),enabled);
    }},
    { provide: SOURCE_FIXTURE_DECODER, useValue: {
      decode: (provider, input) => {
        if (provider === 'pancake') return decodePancakeSynthetic(input);
        if (provider === 'meta-page') return decodeMetaSynthetic(input);
        if (provider === 'zalo-personal') return decodeZaloPersonalSynthetic(input);
        throw new SourceIntegrationError('SOURCE_SCHEMA_INVALID', 400);
      },
      example: provider => {
        if (provider === 'pancake') return structuredClone(PANCAKE_SYNTHETIC_FIXTURE);
        if (provider === 'meta-page') return structuredClone(META_SYNTHETIC_FIXTURE);
        if (provider === 'zalo-personal') return structuredClone(ZALO_PERSONAL_SYNTHETIC_FIXTURE);
        throw new SourceIntegrationError('SOURCE_SCHEMA_INVALID', 400);
      },
    } satisfies SourceFixtureDecoder },
    { provide: SourceFixtureIntake, inject: [SourceIntegrationService, SOURCE_FIXTURE_DECODER],
      useFactory: (service: SourceIntegrationService, decoder: SourceFixtureDecoder) => new SourceFixtureIntake(service, decoder) },
    { provide: OPERATOR_TAG_COMPOSITION, inject: [PostgresService, MEMBERSHIP_STORE, SourceIntegrationService, SOURCE_SYNTHETIC_MODE],
      useFactory: operatorTagComposition },
    { provide: OPERATOR_TAG_FIXTURE, inject: [OPERATOR_TAG_COMPOSITION],
      useFactory: (value: ReturnType<typeof operatorTagComposition>) => value?.commands ?? null },
    { provide: SourceGovernedProposalService, inject: [OPERATOR_TAG_COMPOSITION],
      useFactory: (value: ReturnType<typeof operatorTagComposition>) => value?.proposals ?? null },
    AssertionDeliveryRunner,
    { provide: IntegrationIntake, inject: [PostgresService], useFactory: (db: PostgresService) => new IntegrationIntake(new PgIntegrationStore(db)) },
    { provide: HYBRID_FIXTURE_READER, inject: [SYNTHETIC_PROVIDER_OAUTH],
      useFactory: (oauth: SyntheticProviderOAuthService | null) => new ConfiguredHybridFixtureReader(undefined, oauth?.managedReader) },
    { provide: META_LEAD_ADS_FIXTURE_FACTORY, useValue: (scope => new MetaLeadAdsConnector(scope)) satisfies MetaLeadAdsFixtureFactory },
    { provide: SYNTHETIC_PROVIDER_OAUTH, inject: [PostgresService], useFactory: (db: PostgresService) => {
      const { EXTERNAL_OAUTH_FIXTURE_ENABLED, EXTERNAL_OAUTH_FIXTURE_JSON, DEPLOYMENT_MODE, NODE_ENV, AUTH_MODE } = process.env;
      if (EXTERNAL_OAUTH_FIXTURE_ENABLED !== 'true' || !['local', 'test'].includes(DEPLOYMENT_MODE ?? '') ||
          NODE_ENV === 'production' || AUTH_MODE !== 'oidc') return null;
      let config: SyntheticOAuthConfig;
      try {
        if (!EXTERNAL_OAUTH_FIXTURE_JSON || Buffer.byteLength(EXTERNAL_OAUTH_FIXTURE_JSON) > 32_768) throw Error();
        config = JSON.parse(EXTERNAL_OAUTH_FIXTURE_JSON) as SyntheticOAuthConfig;
        if (!config || typeof config !== 'object') throw Error();
      } catch {
        throw new SyntheticOAuthError('OAUTH_CONFIGURATION_INVALID', 503);
      }
      const persistence = config.pancakeReadBaseUrl !== undefined || config.metaPageReadBaseUrl !== undefined || config.googleAdsReadBaseUrl !== undefined || config.metaAdsReadBaseUrl !== undefined || config.tiktokAdsReadBaseUrl !== undefined || process.env.EXTERNAL_OAUTH_FIXTURE_CUSTODY_KEY
        ? new PgFixtureCredentialPersistence(db)
        : undefined;
      return new SyntheticProviderOAuthService(config, new TestOnlyProviderCredentialStore(DEPLOYMENT_MODE!, true, persistence),
        new LoopbackSyntheticOAuthExchange(config));
    } },
    // Observability (operational telemetry only; never commercial evidence).
    { provide: JsonLogger, useFactory: () => new JsonLogger() },
    HttpMetrics,
    { provide: MetricsReporter, inject: [JsonLogger, HttpMetrics], useFactory: (logger: JsonLogger, metrics: HttpMetrics) => new MetricsReporter(logger, metrics) },
    { provide: APP_INTERCEPTOR, useClass: RequestContextInterceptor },
    { provide: REQUEST_ANNOTATOR, useClass: AlsRequestAnnotator },
    { provide: CONNECTOR_HEALTH_READER, inject: [PostgresService], useFactory: (db: PostgresService) => new PgConnectorHealthReader(db) },
    { provide: ConnectorHealthQuery, inject: [CONNECTOR_HEALTH_READER], useFactory: (reader: ConnectorHealthReader) => new ConnectorHealthQuery(reader) },
  ],
})
export class AppModule implements NestModule {
  constructor(
    @Inject(HttpAdapterHost) private readonly adapterHost: HttpAdapterHost<FastifyAdapter>,
    @Inject(JsonLogger) private readonly logger: JsonLogger,
    @Inject(HttpMetrics) private readonly metrics: HttpMetrics,
    @Inject(MetricsReporter) private readonly reporter: MetricsReporter,
  ) {}

  configure(): void {
    // Nest RouteConfig is custom metadata; Fastify only enforces its top-level
    // bodyLimit. Register before route discovery, including test applications.
    this.adapterHost.httpAdapter.getInstance().addHook('onRoute', (route) => {
      const config = route.config as { bodyLimit?: number } | undefined;
      if (typeof config?.bodyLimit === 'number') route.bodyLimit = config.bodyLimit;
    });
    // Correlation IDs, structured access log and bounded counters (infra/observability).
    registerHttpObservability(this.adapterHost.httpAdapter.getInstance() as unknown as HookHost, this.logger, this.metrics);
    this.reporter.start(MetricsReporter.intervalFrom(process.env.OBS_METRICS_LOG_INTERVAL_MS));
  }
}
