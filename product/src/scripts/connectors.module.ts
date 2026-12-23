import { Module } from '@nestjs/common';
import { PostgresModule } from '../infra/postgres/postgres.module';
import { PostgresService, resolvePilotStoreMode } from '../infra/postgres/postgres.service';
import { EXCHANGED_OAUTH_GRANT_STORE, type ExchangedOAuthGrantStore } from '../ports/exchanged-oauth-grant';
import { createExchangedOAuthGrantStore } from '../infra/integration/in-memory-exchanged-oauth-grant.store';
import { PilotLoopModule } from './pilot-loop.module';
import { SourceIntegrationService } from '../application/source-integration/source-integration.service';
import { PgSourceIntegrationStore } from '../infra/source-integration/pg-source-integration.store';
import { OperatorSyncHealthQuery } from '../application/operator-sync-health';
import { PgOperatorSyncHealthReader } from '../infra/observability/pg-operator-sync-health.reader';
import { PgSyncCheckpointStore } from '../infra/sync/pg-sync-checkpoint.store';
import { admitSyncObservation } from '../application/durable-sync/admission';
import { SOURCE_OPERATIONAL_MODE } from '../ports/source-fixture-decoder';
import { SourceIntegrationError } from '../ports/source-observation';
import { ATTENTION_STORE } from '../ports/conversation-attention';
import { PgAttentionStore } from '../infra/attention/pg-attention.store';
import { resolveAttentionWorkspaceGate } from '../infra/attention/attention-feature-mode';
import { createReceiptIntakeObserverWithNurture } from '../infra/attention/attention-receipt-intake-observer';
import { contentDigester } from '../ports/content-digester-runtime';
import { IntegrationCatalogController } from '../api/integration-catalog.controller';
import { IntegrationCatalogService } from '../application/integration/integration-catalog.service';
import { IntegrationEligibilityController } from '../api/integration-eligibility.controller';
import { INTEGRATION_ELIGIBILITY_SERVICE, IntegrationEligibilityService } from '../application/integration/integration-eligibility.service';
import { INTEGRATION_CATALOG_SERVICE } from '../ports/integration-catalog';
import { CONNECTED_DATA_QUALITY_READER } from '../ports/connected-data-quality';
import { PgConnectedDataQualityReader } from '../infra/integration/pg-connected-data-quality.reader';
import { IntegrationSyncController } from '../api/integration-sync.controller';
import { IntegrationSyncService } from '../application/integration/integration-sync.service';
import { IntegrationSyncScheduleController } from '../api/integration-sync-schedule.controller';
import { RecurringSyncWorkerService } from '../application/integration/recurring-sync-worker.service';
import { createIntegrationSyncScheduleStore } from '../infra/sync/pg-integration-sync-schedule.store';
import { INTEGRATION_SYNC_SCHEDULE_STORE, RECURRING_SYNC_WORKER_SERVICE,
  type IntegrationSyncScheduleStorePort,
} from '../ports/integration-sync-schedule';
import {
  CompositeConnectorSyncDispatcher,
  PancakeTokenSyncHandler,
} from '../application/integration/connector-sync-dispatcher';
import {
  CONNECTOR_SYNC_DISPATCHER,
  INTEGRATION_SYNC_JOB_STORE,
  INTEGRATION_SYNC_SERVICE,
  type ConnectorSyncDispatcherPort,
  type IntegrationSyncJobStorePort,
} from '../ports/integration-sync';
import { ALL_CONNECTOR_MANIFESTS } from '../application/integration/connector-registry';
import { validateConnectorRegistryComposition, type ValidatedConnectorComposition } from '../ports/connector-factory';
import { LIVE_ADS_AUTHORITY, PgLiveAdsAuthority } from '../infra/integration/pg-live-ads-authority';
import { PgLiveAdsReportingAdapter } from '../infra/integration/pg-live-ads-reporting.adapter';
import { PgConnectorCheckpointStore } from '../infra/sync/pg-connector-checkpoint.store';
import { PgPosOrderObservationStore } from '../infra/crm/pg-pos-order-observation.store';
import {
  InMemoryPosOrderObservationStore,
  POS_ORDER_OBSERVATION_STORE,
  type PosOrderObservationStorePort,
} from '../ports/pos-order-observation';
import { PosOrderContextController } from '../api/pos-order-context.controller';
import { createCredentialBroker, hasExplicitCustodyKeyEnv } from '../infra/integration/credential-broker.factory';
import { createIntegrationSyncJobStore } from '../infra/sync/sync-job-store.factory';
import { CREDENTIAL_BROKER, type CredentialBrokerPort } from '../ports/connector-credential-bundle';
import type { AdsReportingStore } from '../ports/ads-reporting';
import {
  ADS_CONNECTOR_DESTINATION_BRIDGE,
  CONNECTOR_CHECKPOINT_STORE,
  InMemoryConnectorCheckpointStore,
  LIVE_ADS_REPORTING_STORE,
  PANCAKE_POS_DESTINATION_BRIDGE,
  type ConnectorCheckpointStorePort,
} from '../ports/connector-destination';
import { AdsConnectorDestinationBridge } from '../application/integration/ads-connector-destination.bridge';
import { PancakePosDestinationBridge } from '../application/integration/pancake-pos-destination.bridge';
import { resolveRuntimeClassification } from '../application/runtime/runtime-policy';
import { PancakeTokenConnectorController } from '../api/pancake-token-connector.controller';
import { PANCAKE_PAGE_TOKEN_CONNECTOR_ID, PANCAKE_TOKEN_CONNECTOR_SERVICE, PancakeTokenConnectorService } from '../application/integration/pancake-token-connector.service';
import { callStreamableHttpMcp, createGovernedMcpReader } from '../adapters/mcp-sdk/governed-mcp-read';
import { UniversalMcpController } from '../api/universal-mcp.controller';
import {
  UNIVERSAL_REMOTE_MCP_SERVICE,
  UniversalMcpSyncHandler,
  UniversalRemoteMcpService,
} from '../application/integration/universal-remote-mcp.service';
import { PancakeMcpConnectorController } from '../api/pancake-mcp-connector.controller';
import { ALLOWED_PANCAKE_MCP_READ_ONLY_TOOLS, PANCAKE_MCP_ORIGINS, PANCAKE_MCP_CONNECTOR_SERVICE, PANCAKE_REMOTE_MCP_CONNECTOR_ID, PancakeMcpConnectorService, PancakeMcpSyncHandler } from '../application/integration/pancake-mcp-connector.service';
import { PANCAKE_CHAT_MCP_HEADERS } from '../application/integration/official-mcp-profiles';
import { PancakePosConnectorController } from '../api/pancake-pos-connector.controller';
import { PANCAKE_POS_CONNECTOR_ID, PANCAKE_POS_CONNECTOR_SERVICE, PancakePosConnectorService, PancakePosSyncHandler } from '../application/integration/pancake-pos-connector.service';
import { HubSpotPrivateAppConnectorController } from '../api/hubspot-private-app-connector.controller';
import { HUBSPOT_PRIVATE_APP_CONNECTOR_ID, HUBSPOT_PRIVATE_APP_CONNECTOR_SERVICE, HubSpotPrivateAppConnectorService, HubSpotPrivateAppSyncHandler } from '../application/integration/hubspot-private-app-connector.service';
import { HubSpotOAuthConnectorController } from '../api/hubspot-oauth-connector.controller';
import { HUBSPOT_OAUTH_CONNECTOR_ID, HUBSPOT_OAUTH_CONNECTOR_SERVICE, HubSpotOAuthConnectorService, HubSpotOAuthSyncHandler } from '../application/integration/hubspot-oauth-connector.service';
import { MetaSystemUserConnectorController } from '../api/meta-system-user-connector.controller';
import { META_SYSTEM_USER_CONNECTOR_ID, META_SYSTEM_USER_CONNECTOR_SERVICE, MetaSystemUserConnectorService, MetaSystemUserSyncHandler } from '../application/integration/meta-system-user-connector.service';
import { MetaAdsOAuthConnectorController } from '../api/meta-ads-oauth-connector.controller';
import { META_ADS_OAUTH_CONNECTOR_ID, META_ADS_OAUTH_CONNECTOR_SERVICE, MetaAdsOAuthConnectorService, MetaAdsOAuthSyncHandler } from '../application/integration/meta-ads-oauth-connector.service';
import { MetaLeadAdsConnectorController } from '../api/meta-lead-ads-connector.controller';
import { META_LEAD_ADS_CONNECTOR_ID, META_LEAD_ADS_CONNECTOR_SERVICE, MetaLeadAdsConnectorService, MetaLeadAdsSyncHandler } from '../application/integration/meta-lead-ads-connector.service';
import { TikTokAdsConnectorController } from '../api/tiktok-ads-connector.controller';
import { TIKTOK_ADS_CONNECTOR_ID, TIKTOK_ADS_CONNECTOR_SERVICE, TikTokAdsConnectorService, TikTokAdsSyncHandler } from '../application/integration/tiktok-ads-connector.service';
import { ZaloPersonalCompanionConnectorController } from '../api/zalo-personal-companion-connector.controller';
import { ZALO_PERSONAL_COMPANION_CONNECTOR_ID, ZALO_PERSONAL_COMPANION_CONNECTOR_SERVICE, ZaloPersonalCompanionConnectorService, ZaloPersonalCompanionSyncHandler } from '../application/integration/zalo-personal-companion-connector.service';
import { ZaloOaConnectorController } from '../api/zalo-oa-connector.controller';
import { ZALO_OA_CONNECTOR_ID, ZALO_OA_CONNECTOR_SERVICE, ZaloOaConnectorService, ZaloOaSyncHandler } from '../application/integration/zalo-oa-connector.service';
import { GoogleAdsOAuthConnectorController } from '../api/google-ads-oauth-connector.controller';
import { GOOGLE_ADS_OAUTH_CONNECTOR_ID, GOOGLE_ADS_OAUTH_CONNECTOR_SERVICE, GoogleAdsOAuthConnectorService, GoogleAdsOAuthSyncHandler } from '../application/integration/google-ads-oauth-connector.service';
import { GoogleAdsMcpConnectorController } from '../api/google-ads-mcp-connector.controller';
import { ALLOWED_GOOGLE_ADS_MCP_READ_ONLY_TOOLS, GOOGLE_ADS_MCP_ORIGINS, GOOGLE_ADS_MCP_CONNECTOR_ID, GOOGLE_ADS_MCP_CONNECTOR_SERVICE, GoogleAdsMcpConnectorService, GoogleAdsMcpSyncHandler } from '../application/integration/google-ads-mcp-connector.service';
import { GoogleAdsServiceAccountConnectorController } from '../api/google-ads-service-account-connector.controller';
import { GOOGLE_ADS_SA_CONNECTOR_ID, GOOGLE_ADS_SA_CONNECTOR_SERVICE, GoogleAdsServiceAccountConnectorService, GoogleAdsServiceAccountSyncHandler } from '../application/integration/google-ads-service-account-connector.service';
import { OperatorSyncHealthController } from '../api/operator-sync-health.controller';
import { OAuthAuthorizationFlowController } from '../api/oauth-authorization-flow.controller';
import { WorkspaceIntegrationAppConfigController } from '../api/workspace-integration-app-config.controller';
import { WORKSPACE_OAUTH_CONFIG_STORE, type WorkspaceOAuthConfigStore } from '../application/integration/workspace-integration-app-config';
import { PgWorkspaceIntegrationAppConfig } from '../infra/integration/pg-workspace-integration-app-config';
import {
  OAUTH_AUTHORIZATION_FLOW_SERVICE,
  OAuthAuthorizationFlowService,
} from '../application/integration/oauth-authorization-flow';
import { AccountFirstIntegrationController } from '../api/account-first-integration.controller';
import {
  ACCOUNT_FIRST_INTEGRATION_SERVICE,
  AccountFirstIntegrationService,
} from '../application/integration/account-first-integration.service';
import {
  PROVIDER_TOKEN_REFRESH_SERVICE,
  ProviderTokenRefreshService,
} from '../application/integration/provider-token-refresh.service';
import {
  ADAPTIVE_ACQUISITION_STORE,
  ADAPTIVE_CONNECTOR_DISPATCHER,
  ADAPTIVE_GOVERNANCE_STORE,
  ADAPTIVE_RECONCILER_STORE,
  ADAPTIVE_RUNTIME_EXTENSIONS,
  LEAD_FORM_INTAKE_STORE,
  MEDIA_ASSET_STORE,
} from '../ports/adaptive-runtime-ports';
import { AdaptiveConnectorDispatcherService } from '../application/integration/adaptive-connector-dispatcher.service';
import { AdaptiveRuntimeExtensionsService } from '../application/integration/adaptive-runtime-extensions.service';
import { createPgPancakeCanonicalCustomerProjector } from '../infra/crm/pg-pancake-canonical-customer-projector';
import { AdaptiveAcquisitionController } from '../api/adaptive-acquisition.controller';
import { MediaAssetController } from '../api/media-asset.controller';
import { PgAdaptiveAcquisitionStore } from '../infra/acquisition/pg-adaptive-acquisition.store';
import { PgAdaptiveGovernanceStore } from '../infra/acquisition/pg-adaptive-governance.store';
import { PgCrossRouteReconcilerStore } from '../infra/acquisition/pg-cross-route-reconciler.store';
import { PgMediaAssetStore } from '../infra/media/pg-media-asset.store';
import { PgLeadFormIntakeStore } from '../infra/integration/pg-lead-form-intake.store';
import { PgPancakeWebhookAdmissionStore } from '../infra/integration/pg-pancake-webhook-admission.store';
import { createPgAdaptiveQueuedJobDrainer, createPgMediaReferenceRegistrar } from '../infra/integration/adaptive-worker-drainer';
import { PANCAKE_CHAT_WEBHOOK_ADMISSION_STORE } from '../api/pancake-webhook.controller';
import { PancakeWebhookAdminController } from '../api/pancake-webhook-admin.controller';

const VALIDATED_CONNECTOR_COMPOSITION = Symbol('VALIDATED_CONNECTOR_COMPOSITION');

function liveAdsRecorder(liveAds: PgLiveAdsAuthority) {
  return resolvePilotStoreMode() === 'postgres'
    ? {
        bindReportingAccount: (ctx: Parameters<PgLiveAdsAuthority['bindReportingAccount']>[1], input: Parameters<PgLiveAdsAuthority['bindReportingAccount']>[2]) =>
          liveAds.bindReportingAccount(null, ctx, input),
        revokeBinding: (ctx: Parameters<PgLiveAdsAuthority['revokeBinding']>[0], id: string) =>
          liveAds.revokeBinding(ctx, id),
      }
    : null;
}

/** Composes all 17/17 executable connectors, credential custody, durable sync jobs, schedules, and catalog. */
@Module({
  imports: [PostgresModule, PilotLoopModule],
  controllers: [
    IntegrationCatalogController, IntegrationEligibilityController, IntegrationSyncController, IntegrationSyncScheduleController, OperatorSyncHealthController,
    OAuthAuthorizationFlowController, WorkspaceIntegrationAppConfigController, UniversalMcpController, AccountFirstIntegrationController, PosOrderContextController,
    PancakeTokenConnectorController, PancakeMcpConnectorController, PancakePosConnectorController,
    HubSpotPrivateAppConnectorController, HubSpotOAuthConnectorController,
    MetaSystemUserConnectorController, MetaAdsOAuthConnectorController, MetaLeadAdsConnectorController,
    TikTokAdsConnectorController, ZaloPersonalCompanionConnectorController, ZaloOaConnectorController,
    GoogleAdsOAuthConnectorController, GoogleAdsMcpConnectorController, GoogleAdsServiceAccountConnectorController,
    AdaptiveAcquisitionController, MediaAssetController, PancakeWebhookAdminController,
  ],
  providers: [
    {
      provide: WORKSPACE_OAUTH_CONFIG_STORE,
      inject: [PostgresService],
      useFactory: (db: PostgresService): WorkspaceOAuthConfigStore | null =>
        resolvePilotStoreMode() === 'postgres' && hasExplicitCustodyKeyEnv(process.env) ? new PgWorkspaceIntegrationAppConfig(db) : null,
    },
    {
      provide: EXCHANGED_OAUTH_GRANT_STORE,
      inject: [PostgresService],
      useFactory: (db: PostgresService): ExchangedOAuthGrantStore => createExchangedOAuthGrantStore(db, process.env),
    },
    { provide: CREDENTIAL_BROKER, inject: [PostgresService], useFactory: (db: PostgresService): CredentialBrokerPort => createCredentialBroker(db, process.env) },
    { provide: LIVE_ADS_AUTHORITY, inject: [PostgresService], useFactory: (db: PostgresService) => new PgLiveAdsAuthority(db) },
    { provide: CONNECTED_DATA_QUALITY_READER, inject: [PostgresService], useFactory: (db: PostgresService) => resolvePilotStoreMode() === 'postgres' ? new PgConnectedDataQualityReader(db) : null },
    {
      provide: OAUTH_AUTHORIZATION_FLOW_SERVICE,
      inject: [SourceIntegrationService, CREDENTIAL_BROKER, WORKSPACE_OAUTH_CONFIG_STORE, EXCHANGED_OAUTH_GRANT_STORE, LIVE_ADS_AUTHORITY, UNIVERSAL_REMOTE_MCP_SERVICE],
      useFactory: (
        sourceIntegration: SourceIntegrationService,
        credentialBroker: CredentialBrokerPort,
        workspaceConfig: WorkspaceOAuthConfigStore | null,
        exchangedGrantStore: ExchangedOAuthGrantStore,
        authority: PgLiveAdsAuthority,
        universalMcp: UniversalRemoteMcpService,
      ) =>
        new OAuthAuthorizationFlowService({
          env: process.env,
          sourceIntegration,
          credentialBroker,
          workspaceConfig,
          exchangedGrantStore,
          adsBindingRecorder: liveAdsRecorder(authority),
          mcpGrantBridge: universalMcp.createOAuthGrantBridge(),
        }),
    },
    {
      provide: CONNECTOR_CHECKPOINT_STORE,
      inject: [PostgresService],
      useFactory: (db: PostgresService): ConnectorCheckpointStorePort =>
        resolvePilotStoreMode() === 'postgres' ? new PgConnectorCheckpointStore(db) : new InMemoryConnectorCheckpointStore(),
    },
    {
      provide: POS_ORDER_OBSERVATION_STORE,
      inject: [PostgresService],
      useFactory: (db: PostgresService): PosOrderObservationStorePort =>
        resolvePilotStoreMode() === 'postgres' ? new PgPosOrderObservationStore(db) : new InMemoryPosOrderObservationStore(),
    },
    {
      provide: LIVE_ADS_REPORTING_STORE,
      inject: [PostgresService],
      useFactory: (db: PostgresService): AdsReportingStore | null =>
        resolvePilotStoreMode() === 'postgres' ? new PgLiveAdsReportingAdapter(db) : null,
    },
    {
      provide: ADS_CONNECTOR_DESTINATION_BRIDGE,
      inject: [LIVE_ADS_REPORTING_STORE, CONNECTOR_CHECKPOINT_STORE],
      useFactory: (store: AdsReportingStore | null, checkpoints: ConnectorCheckpointStorePort) =>
        new AdsConnectorDestinationBridge(store, checkpoints),
    },
    {
      provide: PANCAKE_POS_DESTINATION_BRIDGE,
      inject: [POS_ORDER_OBSERVATION_STORE, CONNECTOR_CHECKPOINT_STORE],
      useFactory: (posOrderStore: PosOrderObservationStorePort, checkpoints: ConnectorCheckpointStorePort) =>
        new PancakePosDestinationBridge(null, checkpoints, resolvePilotStoreMode() === 'postgres' ? posOrderStore : null),
    },
    { provide: OperatorSyncHealthQuery, inject: [PostgresService, SOURCE_OPERATIONAL_MODE, ATTENTION_STORE],
      useFactory: (db: PostgresService, enabled: boolean, attentionStore: PgAttentionStore) => {
        const receiptObserver = createReceiptIntakeObserverWithNurture({ enabled: resolveAttentionWorkspaceGate(), attentionStore, digester: () => contentDigester() });
        return new OperatorSyncHealthQuery(new PgOperatorSyncHealthReader(db), new PgSyncCheckpointStore(db, admitSyncObservation, async () => { throw new SourceIntegrationError('WORKER_NOT_CONFIGURED', 403); }, receiptObserver), enabled);
      } },
    {
      provide: PANCAKE_TOKEN_CONNECTOR_SERVICE,
      inject: [SourceIntegrationService, CREDENTIAL_BROKER, PostgresService, MEDIA_ASSET_STORE, CONNECTOR_CHECKPOINT_STORE],
      useFactory: (
        s: SourceIntegrationService, b: CredentialBrokerPort, db: PostgresService,
        media: PgMediaAssetStore, checkpoints: ConnectorCheckpointStorePort,
      ) =>
        new PancakeTokenConnectorService(
          s, b, undefined, undefined, undefined, process.env,
          resolvePilotStoreMode() === 'postgres' ? createPgPancakeCanonicalCustomerProjector(db) : null,
          resolvePilotStoreMode() === 'postgres' ? createPgMediaReferenceRegistrar(db, media) : null,
          checkpoints,
        ),
    },
    {
      provide: UNIVERSAL_REMOTE_MCP_SERVICE,
      inject: [SourceIntegrationService, CREDENTIAL_BROKER, WORKSPACE_OAUTH_CONFIG_STORE, EXCHANGED_OAUTH_GRANT_STORE, LIVE_ADS_AUTHORITY, ADS_CONNECTOR_DESTINATION_BRIDGE],
      useFactory: (
        source: SourceIntegrationService, broker: CredentialBrokerPort, workspaceConfig: WorkspaceOAuthConfigStore | null,
        exchangedGrantStore: ExchangedOAuthGrantStore, authority: PgLiveAdsAuthority, adsDestination: AdsConnectorDestinationBridge,
      ) => new UniversalRemoteMcpService({
        source, broker, workspaceConfig, exchangedGrantStore, adsDestination, adsBindingRecorder: liveAdsRecorder(authority),
        mcpCaller: callStreamableHttpMcp, env: process.env,
      }),
    },
    {
      provide: PROVIDER_TOKEN_REFRESH_SERVICE,
      inject: [CREDENTIAL_BROKER],
      useFactory: (broker: CredentialBrokerPort) => new ProviderTokenRefreshService(broker),
    },
    {
      provide: ACCOUNT_FIRST_INTEGRATION_SERVICE,
      inject: [
        PostgresService,
        EXCHANGED_OAUTH_GRANT_STORE,
        UNIVERSAL_REMOTE_MCP_SERVICE,
        OAUTH_AUTHORIZATION_FLOW_SERVICE,
        CREDENTIAL_BROKER,
        META_SYSTEM_USER_CONNECTOR_SERVICE,
        PANCAKE_TOKEN_CONNECTOR_SERVICE,
        PANCAKE_POS_CONNECTOR_SERVICE,
        INTEGRATION_SYNC_SERVICE,
        SourceIntegrationService,
        ADAPTIVE_ACQUISITION_STORE,
      ],
      useFactory: (
        db: PostgresService,
        grantStore: ExchangedOAuthGrantStore,
        universalMcp: UniversalRemoteMcpService,
        oauthFlow: OAuthAuthorizationFlowService,
        broker: CredentialBrokerPort,
        metaSystemUser: MetaSystemUserConnectorService,
        pancakeToken: PancakeTokenConnectorService,
        pancakePos: PancakePosConnectorService,
        syncService: IntegrationSyncService,
        sourceConnections: SourceIntegrationService,
        adaptiveRegistry: PgAdaptiveAcquisitionStore,
      ) => new AccountFirstIntegrationService(
        resolvePilotStoreMode() === 'postgres' ? db : null,
        grantStore,
        universalMcp,
        oauthFlow,
        broker,
        undefined,
        { metaSystemUser, pancakeToken, pancakePos, syncService, sourceConnections, adaptiveRegistry: resolvePilotStoreMode() === 'postgres' ? adaptiveRegistry : null },
      ),
    },
    {
      provide: PANCAKE_MCP_CONNECTOR_SERVICE,
      inject: [SourceIntegrationService, CREDENTIAL_BROKER],
      useFactory: (s: SourceIntegrationService, b: CredentialBrokerPort) => new PancakeMcpConnectorService(
        s, b, undefined, undefined, undefined,
        {
          'authorization-bearer': createGovernedMcpReader(PANCAKE_MCP_ORIGINS, ALLOWED_PANCAKE_MCP_READ_ONLY_TOOLS, {
            authHeaderMode: 'authorization-bearer', fixedHeaders: PANCAKE_CHAT_MCP_HEADERS,
          }),
          'x-pancake-page-access-token': createGovernedMcpReader(PANCAKE_MCP_ORIGINS, ALLOWED_PANCAKE_MCP_READ_ONLY_TOOLS, {
            authHeaderMode: 'x-pancake-page-access-token', fixedHeaders: PANCAKE_CHAT_MCP_HEADERS,
          }),
          'x-pancake-user-access-token': createGovernedMcpReader(PANCAKE_MCP_ORIGINS, ALLOWED_PANCAKE_MCP_READ_ONLY_TOOLS, {
            authHeaderMode: 'x-pancake-user-access-token', fixedHeaders: PANCAKE_CHAT_MCP_HEADERS,
          }),
        },
      ),
    },
    { provide: PANCAKE_POS_CONNECTOR_SERVICE, inject: [SourceIntegrationService, CREDENTIAL_BROKER, PANCAKE_POS_DESTINATION_BRIDGE], useFactory: (s: SourceIntegrationService, b: CredentialBrokerPort, posBridge: PancakePosDestinationBridge) => new PancakePosConnectorService(s, b, undefined, undefined, undefined, posBridge) },
    { provide: HUBSPOT_PRIVATE_APP_CONNECTOR_SERVICE, inject: [SourceIntegrationService, CREDENTIAL_BROKER], useFactory: (s: SourceIntegrationService, b: CredentialBrokerPort) => new HubSpotPrivateAppConnectorService(s, b) },
    { provide: HUBSPOT_OAUTH_CONNECTOR_SERVICE, inject: [SourceIntegrationService, CREDENTIAL_BROKER], useFactory: (s: SourceIntegrationService, b: CredentialBrokerPort) => new HubSpotOAuthConnectorService(s, b) },
    { provide: META_SYSTEM_USER_CONNECTOR_SERVICE, inject: [SourceIntegrationService, CREDENTIAL_BROKER, LIVE_ADS_AUTHORITY, ADS_CONNECTOR_DESTINATION_BRIDGE], useFactory: (s: SourceIntegrationService, b: CredentialBrokerPort, la: PgLiveAdsAuthority, adsBridge: AdsConnectorDestinationBridge) => new MetaSystemUserConnectorService(s, b, undefined, undefined, undefined, liveAdsRecorder(la), adsBridge) },
    { provide: META_ADS_OAUTH_CONNECTOR_SERVICE, inject: [SourceIntegrationService, CREDENTIAL_BROKER, LIVE_ADS_AUTHORITY, ADS_CONNECTOR_DESTINATION_BRIDGE], useFactory: (s: SourceIntegrationService, b: CredentialBrokerPort, la: PgLiveAdsAuthority, adsBridge: AdsConnectorDestinationBridge) => new MetaAdsOAuthConnectorService(s, b, undefined, undefined, undefined, liveAdsRecorder(la), adsBridge) },
    { provide: META_LEAD_ADS_CONNECTOR_SERVICE, inject: [SourceIntegrationService, CREDENTIAL_BROKER, CONNECTOR_CHECKPOINT_STORE], useFactory: (s: SourceIntegrationService, b: CredentialBrokerPort, cp: ConnectorCheckpointStorePort) => new MetaLeadAdsConnectorService(s, b, undefined, undefined, undefined, cp) },
    { provide: TIKTOK_ADS_CONNECTOR_SERVICE, inject: [SourceIntegrationService, CREDENTIAL_BROKER, LIVE_ADS_AUTHORITY, ADS_CONNECTOR_DESTINATION_BRIDGE], useFactory: (s: SourceIntegrationService, b: CredentialBrokerPort, la: PgLiveAdsAuthority, adsBridge: AdsConnectorDestinationBridge) => new TikTokAdsConnectorService(s, b, undefined, undefined, undefined, liveAdsRecorder(la), adsBridge) },
    { provide: ZALO_PERSONAL_COMPANION_CONNECTOR_SERVICE, inject: [SourceIntegrationService, CREDENTIAL_BROKER], useFactory: (s: SourceIntegrationService, b: CredentialBrokerPort) => new ZaloPersonalCompanionConnectorService(s, b) },
    { provide: ZALO_OA_CONNECTOR_SERVICE, inject: [SourceIntegrationService, CREDENTIAL_BROKER], useFactory: (s: SourceIntegrationService, b: CredentialBrokerPort) => new ZaloOaConnectorService(s, b) },
    { provide: GOOGLE_ADS_OAUTH_CONNECTOR_SERVICE, inject: [SourceIntegrationService, CREDENTIAL_BROKER, LIVE_ADS_AUTHORITY, ADS_CONNECTOR_DESTINATION_BRIDGE], useFactory: (s: SourceIntegrationService, b: CredentialBrokerPort, la: PgLiveAdsAuthority, adsBridge: AdsConnectorDestinationBridge) => new GoogleAdsOAuthConnectorService(s, b, undefined, undefined, undefined, liveAdsRecorder(la), adsBridge) },
    { provide: GOOGLE_ADS_MCP_CONNECTOR_SERVICE, inject: [SourceIntegrationService, CREDENTIAL_BROKER, LIVE_ADS_AUTHORITY, ADS_CONNECTOR_DESTINATION_BRIDGE], useFactory: (s: SourceIntegrationService, b: CredentialBrokerPort, la: PgLiveAdsAuthority, adsBridge: AdsConnectorDestinationBridge) => new GoogleAdsMcpConnectorService(s, b, undefined, undefined, undefined, liveAdsRecorder(la), adsBridge, createGovernedMcpReader(GOOGLE_ADS_MCP_ORIGINS, ALLOWED_GOOGLE_ADS_MCP_READ_ONLY_TOOLS, { allowSelfHostedHttps: true })) },
    { provide: GOOGLE_ADS_SA_CONNECTOR_SERVICE, inject: [SourceIntegrationService, CREDENTIAL_BROKER, LIVE_ADS_AUTHORITY, ADS_CONNECTOR_DESTINATION_BRIDGE], useFactory: (s: SourceIntegrationService, b: CredentialBrokerPort, la: PgLiveAdsAuthority, adsBridge: AdsConnectorDestinationBridge) => new GoogleAdsServiceAccountConnectorService(s, b, undefined, undefined, undefined, liveAdsRecorder(la), adsBridge) },
    {
      provide: VALIDATED_CONNECTOR_COMPOSITION,
      inject: [
        PANCAKE_TOKEN_CONNECTOR_SERVICE, PANCAKE_MCP_CONNECTOR_SERVICE, PANCAKE_POS_CONNECTOR_SERVICE,
        HUBSPOT_PRIVATE_APP_CONNECTOR_SERVICE, HUBSPOT_OAUTH_CONNECTOR_SERVICE,
        META_SYSTEM_USER_CONNECTOR_SERVICE, META_ADS_OAUTH_CONNECTOR_SERVICE, META_LEAD_ADS_CONNECTOR_SERVICE,
        TIKTOK_ADS_CONNECTOR_SERVICE, ZALO_PERSONAL_COMPANION_CONNECTOR_SERVICE, ZALO_OA_CONNECTOR_SERVICE,
        GOOGLE_ADS_OAUTH_CONNECTOR_SERVICE, GOOGLE_ADS_MCP_CONNECTOR_SERVICE, GOOGLE_ADS_SA_CONNECTOR_SERVICE,
        UNIVERSAL_REMOTE_MCP_SERVICE, CREDENTIAL_BROKER,
      ],
      useFactory: (
        pk: PancakeTokenConnectorService, pkMcp: PancakeMcpConnectorService, pkPos: PancakePosConnectorService,
        hs: HubSpotPrivateAppConnectorService, hsOAuth: HubSpotOAuthConnectorService,
        metaSu: MetaSystemUserConnectorService, metaAds: MetaAdsOAuthConnectorService, metaLead: MetaLeadAdsConnectorService,
        tiktokAds: TikTokAdsConnectorService, zaloCmp: ZaloPersonalCompanionConnectorService, zaloOa: ZaloOaConnectorService,
        gadsOAuth: GoogleAdsOAuthConnectorService, gadsMcp: GoogleAdsMcpConnectorService, gadsSa: GoogleAdsServiceAccountConnectorService,
        universalMcp: UniversalRemoteMcpService, b: CredentialBrokerPort,
      ): ValidatedConnectorComposition =>
        validateConnectorRegistryComposition(ALL_CONNECTOR_MANIFESTS, [
          { connectorId: PANCAKE_PAGE_TOKEN_CONNECTOR_ID, providerId: 'pancake', authStrategy: 'page-access-token', connectEndpoint: '/v1/integrations/connectors/pancake-token/connect', productDestination: 'inbox', syncHandler: new PancakeTokenSyncHandler(pk, b) },
          { connectorId: PANCAKE_REMOTE_MCP_CONNECTOR_ID, providerId: 'pancake', authStrategy: 'mcp-token', connectEndpoint: '/v1/integrations/pancake-mcp/connect', productDestination: 'inbox', syncHandler: new PancakeMcpSyncHandler(pkMcp, b) },
          { connectorId: PANCAKE_POS_CONNECTOR_ID, providerId: 'pancake', authStrategy: 'api-key', connectEndpoint: '/v1/integrations/connectors/pancake-pos/connect', productDestination: 'crm-context', syncHandler: new PancakePosSyncHandler(pkPos, b) },
          { connectorId: 'pancake-pos-mcp', providerId: 'pancake', authStrategy: 'mcp-token', connectEndpoint: '/v1/integrations/mcp/pancake-pos-mcp/connect', productDestination: 'crm-context', syncHandler: new UniversalMcpSyncHandler('pancake-pos-mcp', universalMcp, b) },
          { connectorId: HUBSPOT_PRIVATE_APP_CONNECTOR_ID, providerId: 'hubspot', authStrategy: 'private-app-token', connectEndpoint: '/v1/integrations/connectors/hubspot-private-app/connect', productDestination: 'crm-context', syncHandler: new HubSpotPrivateAppSyncHandler(hs, b) },
          { connectorId: HUBSPOT_OAUTH_CONNECTOR_ID, providerId: 'hubspot', authStrategy: 'oauth2-auth-code', connectEndpoint: '/v1/integrations/connectors/hubspot-oauth/connect', productDestination: 'crm-context', syncHandler: new HubSpotOAuthSyncHandler(hsOAuth, b) },
          { connectorId: META_SYSTEM_USER_CONNECTOR_ID, providerId: 'meta', authStrategy: 'system-user-token', connectEndpoint: '/v1/integrations/connectors/meta-system-user/connect', productDestination: 'ads', syncHandler: new MetaSystemUserSyncHandler(metaSu, b) },
          { connectorId: META_ADS_OAUTH_CONNECTOR_ID, providerId: 'meta', authStrategy: 'oauth2-auth-code', connectEndpoint: '/v1/integrations/connectors/meta-ads/connect', productDestination: 'ads', syncHandler: new MetaAdsOAuthSyncHandler(metaAds, b) },
          { connectorId: META_LEAD_ADS_CONNECTOR_ID, providerId: 'meta', authStrategy: 'page-access-token', connectEndpoint: '/v1/integrations/connectors/meta-lead-ads/connect', productDestination: 'leads', syncHandler: new MetaLeadAdsSyncHandler(metaLead, b) },
          { connectorId: 'meta-ads-mcp', providerId: 'meta', authStrategy: 'mcp-token', connectEndpoint: '/v1/integrations/mcp/meta-ads-mcp/connect', productDestination: 'ads', syncHandler: new UniversalMcpSyncHandler('meta-ads-mcp', universalMcp, b) },
          { connectorId: TIKTOK_ADS_CONNECTOR_ID, providerId: 'tiktok', authStrategy: 'oauth2-auth-code', connectEndpoint: '/v1/integrations/connectors/tiktok-ads/connect', productDestination: 'ads', syncHandler: new TikTokAdsSyncHandler(tiktokAds, b) },
          { connectorId: 'tiktok-ads-mcp', providerId: 'tiktok', authStrategy: 'mcp-token', connectEndpoint: '/v1/integrations/mcp/tiktok-ads-mcp/connect', productDestination: 'ads', syncHandler: new UniversalMcpSyncHandler('tiktok-ads-mcp', universalMcp, b) },
          { connectorId: ZALO_PERSONAL_COMPANION_CONNECTOR_ID, providerId: 'zalo-personal', authStrategy: 'unofficial-session', connectEndpoint: '/v1/integrations/connectors/zalo-personal-companion/connect', productDestination: 'inbox', syncHandler: new ZaloPersonalCompanionSyncHandler(zaloCmp, b) },
          { connectorId: ZALO_OA_CONNECTOR_ID, providerId: 'zalo-oa', authStrategy: 'oauth2-auth-code', connectEndpoint: '/v1/integrations/connectors/zalo-oa/connect', productDestination: 'inbox', syncHandler: new ZaloOaSyncHandler(zaloOa, b) },
          { connectorId: GOOGLE_ADS_OAUTH_CONNECTOR_ID, providerId: 'google-ads', authStrategy: 'oauth2-auth-code', connectEndpoint: '/v1/integrations/connectors/google-ads-oauth/connect', productDestination: 'ads', syncHandler: new GoogleAdsOAuthSyncHandler(gadsOAuth, b) },
          { connectorId: GOOGLE_ADS_MCP_CONNECTOR_ID, providerId: 'google-ads', authStrategy: 'mcp-token', connectEndpoint: '/v1/integrations/connectors/google-ads-mcp/connect', productDestination: 'ads', syncHandler: new GoogleAdsMcpSyncHandler(gadsMcp, b) },
          { connectorId: GOOGLE_ADS_SA_CONNECTOR_ID, providerId: 'google-ads', authStrategy: 'service-account', connectEndpoint: '/v1/integrations/connectors/google-ads-sa/connect', productDestination: 'ads', syncHandler: new GoogleAdsServiceAccountSyncHandler(gadsSa, b) },
        ]),
    },
    { provide: CONNECTOR_SYNC_DISPATCHER, inject: [VALIDATED_CONNECTOR_COMPOSITION], useFactory: (c: ValidatedConnectorComposition) => new CompositeConnectorSyncDispatcher(c.syncHandlers) },
    { provide: INTEGRATION_SYNC_JOB_STORE, inject: [PostgresService], useFactory: (db: PostgresService): IntegrationSyncJobStorePort => createIntegrationSyncJobStore(db, process.env) },
    { provide: INTEGRATION_SYNC_SCHEDULE_STORE, inject: [PostgresService], useFactory: (db: PostgresService): IntegrationSyncScheduleStorePort => createIntegrationSyncScheduleStore(db, process.env) },
    { provide: INTEGRATION_SYNC_SERVICE, inject: [SourceIntegrationService, OperatorSyncHealthQuery, CONNECTOR_SYNC_DISPATCHER, INTEGRATION_SYNC_JOB_STORE],
      useFactory: (s: SourceIntegrationService, h: OperatorSyncHealthQuery, d: ConnectorSyncDispatcherPort, j: IntegrationSyncJobStorePort) => new IntegrationSyncService(s, h, undefined, undefined, d, j) },
    { provide: RECURRING_SYNC_WORKER_SERVICE, inject: [SourceIntegrationService, CONNECTOR_SYNC_DISPATCHER, INTEGRATION_SYNC_JOB_STORE, INTEGRATION_SYNC_SCHEDULE_STORE, CREDENTIAL_BROKER, PostgresService, ADAPTIVE_ACQUISITION_STORE],
      useFactory: (s: SourceIntegrationService, d: ConnectorSyncDispatcherPort, j: IntegrationSyncJobStorePort, sch: IntegrationSyncScheduleStorePort, b: CredentialBrokerPort, db: PostgresService, acq: PgAdaptiveAcquisitionStore) =>
        new RecurringSyncWorkerService(s, d, j, sch, b, undefined, undefined, undefined, resolvePilotStoreMode() === 'postgres' ? {
          getBindingForConnection: async (workspaceId: string, connectionId: string) => {
            const r = (await db.query<{ sync_window_days: number; selected_datasets_json: unknown }>(`SELECT sync_window_days, selected_datasets_json FROM integration_resource_binding WHERE workspace_id=$1 AND source_connection_id=$2::uuid AND status='active' ORDER BY created_at DESC LIMIT 1`, [workspaceId, connectionId])).rows[0];
            if (!r) return null;
            const raw = r.selected_datasets_json;
            const selectedDatasets = Array.isArray(raw) ? raw.filter((v): v is string => typeof v === 'string') : [];
            return { syncWindowDays: Number(r.sync_window_days) || 30, selectedDatasets };
          },
        } : null, resolvePilotStoreMode() === 'postgres' ? createPgAdaptiveQueuedJobDrainer(db, acq, d, s) : null) },
    { provide: INTEGRATION_CATALOG_SERVICE, inject: [PostgresService, VALIDATED_CONNECTOR_COMPOSITION],
      useFactory: (db: PostgresService, composition: ValidatedConnectorComposition) => {
        let runtime;
        try { runtime = resolveRuntimeClassification(process.env); }
        catch { runtime = { deploymentMode: 'development' as const, providerExecutionMode: 'disabled' as const, liveProvidersAuthorized: false }; }
        return new IntegrationCatalogService(resolvePilotStoreMode() === 'postgres' ? new PgSourceIntegrationStore(db) : null, runtime, composition.composedConnectorIds);
      } },
    {
      provide: INTEGRATION_ELIGIBILITY_SERVICE,
      inject: [PostgresService, WORKSPACE_OAUTH_CONFIG_STORE, CREDENTIAL_BROKER, VALIDATED_CONNECTOR_COMPOSITION],
      useFactory: (
        db: PostgresService,
        workspaceConfig: WorkspaceOAuthConfigStore | null,
        broker: CredentialBrokerPort,
        composition: ValidatedConnectorComposition,
      ) => {
        const presence = workspaceConfig instanceof PgWorkspaceIntegrationAppConfig ? workspaceConfig : null;
        return new IntegrationEligibilityService(
          resolvePilotStoreMode() === 'postgres' ? new PgSourceIntegrationStore(db) : null,
          presence,
          broker,
          () => resolveRuntimeClassification(process.env),
          process.env,
          () => new Date(),
          composition.composedConnectorIds,
        );
      },
    },
    { provide: ADAPTIVE_GOVERNANCE_STORE, inject: [PostgresService], useFactory: (db: PostgresService) => new PgAdaptiveGovernanceStore(db) },
    { provide: ADAPTIVE_ACQUISITION_STORE, inject: [PostgresService, ADAPTIVE_GOVERNANCE_STORE], useFactory: (db: PostgresService, gov: PgAdaptiveGovernanceStore) => new PgAdaptiveAcquisitionStore(db, () => new Date(), 8, gov) },
    { provide: ADAPTIVE_RECONCILER_STORE, inject: [PostgresService], useFactory: (db: PostgresService) => new PgCrossRouteReconcilerStore(db) },
    {
      provide: ADAPTIVE_CONNECTOR_DISPATCHER,
      inject: [
        ADAPTIVE_ACQUISITION_STORE,
        ADAPTIVE_GOVERNANCE_STORE,
        ADAPTIVE_RECONCILER_STORE,
        PostgresService,
        CREDENTIAL_BROKER,
        LIVE_ADS_REPORTING_STORE,
        ADS_CONNECTOR_DESTINATION_BRIDGE,
      ],
      useFactory: (
        acq: PgAdaptiveAcquisitionStore,
        gov: PgAdaptiveGovernanceStore,
        rec: PgCrossRouteReconcilerStore,
        db: PostgresService,
        broker: CredentialBrokerPort,
        adsReportingStore: AdsReportingStore | null,
        adsDestinationBridge: AdsConnectorDestinationBridge,
      ) => new AdaptiveConnectorDispatcherService(acq, gov, rec, new PgSourceIntegrationStore(db), {
        credentialBroker: broker,
        adsReportingStore,
        adsDestinationBridge,
        projectCanonicalCustomer: createPgPancakeCanonicalCustomerProjector(db),
        maxRateLimitRetries: 2,
      }),
    },
    {
      provide: ADAPTIVE_RUNTIME_EXTENSIONS,
      inject: [
        ADAPTIVE_ACQUISITION_STORE,
        ADAPTIVE_GOVERNANCE_STORE,
        ADAPTIVE_RECONCILER_STORE,
        CREDENTIAL_BROKER,
        LIVE_ADS_REPORTING_STORE,
      ],
      useFactory: (
        acq: PgAdaptiveAcquisitionStore,
        gov: PgAdaptiveGovernanceStore,
        rec: PgCrossRouteReconcilerStore,
        broker: CredentialBrokerPort,
        adsReportingStore: AdsReportingStore | null,
      ) => new AdaptiveRuntimeExtensionsService(acq, gov, rec, {
        credentialBroker: broker,
        adsReportingStore,
      }),
    },
    { provide: MEDIA_ASSET_STORE, inject: [PostgresService], useFactory: (db: PostgresService) => new PgMediaAssetStore(db) },
    { provide: LEAD_FORM_INTAKE_STORE, inject: [PostgresService], useFactory: (db: PostgresService) => new PgLeadFormIntakeStore(db) },
    {
      provide: PANCAKE_CHAT_WEBHOOK_ADMISSION_STORE,
      inject: [PostgresService],
      useFactory: (db: PostgresService) => new PgPancakeWebhookAdmissionStore(db),
    },
  ],
  exports: [
    CREDENTIAL_BROKER, LIVE_ADS_AUTHORITY, LIVE_ADS_REPORTING_STORE,
    PANCAKE_TOKEN_CONNECTOR_SERVICE,
    CONNECTOR_CHECKPOINT_STORE, POS_ORDER_OBSERVATION_STORE,
    ADS_CONNECTOR_DESTINATION_BRIDGE, PANCAKE_POS_DESTINATION_BRIDGE,
    CONNECTOR_SYNC_DISPATCHER,
    INTEGRATION_SYNC_JOB_STORE, INTEGRATION_SYNC_SCHEDULE_STORE,
    INTEGRATION_SYNC_SERVICE, RECURRING_SYNC_WORKER_SERVICE,
    INTEGRATION_CATALOG_SERVICE, INTEGRATION_ELIGIBILITY_SERVICE, OAUTH_AUTHORIZATION_FLOW_SERVICE, UNIVERSAL_REMOTE_MCP_SERVICE, OperatorSyncHealthQuery,
    ADAPTIVE_GOVERNANCE_STORE, ADAPTIVE_ACQUISITION_STORE, ADAPTIVE_RECONCILER_STORE, ADAPTIVE_CONNECTOR_DISPATCHER, ADAPTIVE_RUNTIME_EXTENSIONS, MEDIA_ASSET_STORE, LEAD_FORM_INTAKE_STORE,
    PANCAKE_CHAT_WEBHOOK_ADMISSION_STORE,
  ],
})
export class ConnectorsModule {}
