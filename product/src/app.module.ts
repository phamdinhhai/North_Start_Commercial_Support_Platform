import { ConversationDraftController } from './api/conversation-draft.controller';
import { ConversationDraftService } from './application/assist/conversation-draft.service';
import { commercialStableEnabled } from './infra/runtime/runtime-capability-profile';
import { KnowledgeService } from './application/knowledge/knowledge.service';
import { IntegrationController } from './api/integration.controller';
import { isDeepStrictEqual } from 'node:util';
import { resolve } from 'node:path';
import { IntegrationIntake } from './application/integration/intake';
import { PgIntegrationStore } from './infra/integration/pg-integration.store';
import { PostgresService } from './infra/postgres/postgres.service';
import { Inject, Module, type NestModule } from '@nestjs/common';
import { APP_GUARD, APP_INTERCEPTOR, HttpAdapterHost } from '@nestjs/core';
import { EFFECTIVE_PERMISSION_EVALUATOR, type EffectivePermissionEvaluator } from './ports/effective-permissions';
import { EffectivePermissionGuard } from './infra/auth/effective-permission.guard';
import { EnterpriseGovernanceService } from './application/governance/enterprise-governance.service';
import { resolveEffectivePermissions } from './domain/governance/enterprise-permission-bundles';
import type { FastifyAdapter } from '@nestjs/platform-fastify';
import { Controller, Get, Header } from '@nestjs/common';
import { OPERATOR_CLIENT_HTML } from './api/operator-client';

export const OPERATOR_CLIENT_CSP =
  "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'self'; form-action 'self'";

@Controller()
export class OperatorClientController {
  @Get('operator')
  @Header('content-type', 'text/html; charset=utf-8')
  @Header('cache-control', 'no-store')
  @Header('x-content-type-options', 'nosniff')
  @Header('x-frame-options', 'DENY')
  @Header('referrer-policy', 'no-referrer')
  @Header('content-security-policy', OPERATOR_CLIENT_CSP)
  operator(): string { return OPERATOR_CLIENT_HTML; }
}
import { HealthModule } from './scripts/health.module';
import { PilotLoopModule } from './scripts/pilot-loop.module';
import { NativeCrmModule } from './scripts/native-crm.module';
import { DashboardSummaryModule } from './scripts/dashboard-summary.module';
import { AiSalesCopilotModule } from './scripts/ai-sales-copilot.module';
import { WorkflowAutomationModule } from './scripts/workflow-automation.module';
import { RevenueContinuityModule } from './scripts/revenue-continuity.module';
import { ConnectorsModule } from './scripts/connectors.module';
import { HumanOutboundReplyModule } from './scripts/human-outbound-reply.module';
import { BusinessGovernanceModule } from './scripts/business-governance.module';
import { CommercialDepthModule } from './scripts/commercial-depth.module';
import { CommercialExecutionModule } from './scripts/commercial-execution.module';
import { WaveBAiMemoryModule, WaveBProductReadModule } from './scripts/wave-b-product-read.module';
import { ConnectorHealthController } from './api/connector-health.controller';
import { MetricsController } from './api/metrics.controller';
import { ConnectorHealthQuery } from './application/observability/connector-health';
import { JsonLogger } from './infra/observability/json-logger';
import { HttpMetrics } from './infra/observability/http-metrics';
import { MetricsReporter, RequestContextInterceptor, registerHttpObservability, type HookHost } from './infra/observability/http-observability';
import { PgConnectorHealthReader } from './infra/observability/pg-connector-health.reader';
import { AlsRequestAnnotator } from './infra/observability/request-context';
import { CONNECTOR_HEALTH_READER, type ConnectorHealthReader } from './ports/connector-health';
import { HTTP_METRICS_READER } from './ports/http-metrics';
import { REQUEST_ANNOTATOR } from './ports/request-context';
import { OidcAuthModule } from './infra/auth/oidc-auth.module';
import { MembershipController } from './api/membership.controller';
import { WorkspaceInvitationController } from './api/workspace-invitation.controller';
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
import { BUILD_IDENTITY } from './ports/runtime-policy';
import { loadBuildIdentity } from './infra/runtime/build-identity';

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

const includeAi = !commercialStableEnabled(process.env);

/** Composition root for the manual pilot loop and health delivery. */
@Module({
  imports: [HealthModule, PilotLoopModule, OidcAuthModule, NativeCrmModule, DashboardSummaryModule, WaveBProductReadModule, ...(includeAi ? [AiSalesCopilotModule, WaveBAiMemoryModule, WorkflowAutomationModule] : []), RevenueContinuityModule, ConnectorsModule, HumanOutboundReplyModule, BusinessGovernanceModule, CommercialDepthModule, CommercialExecutionModule],
  controllers: [...(includeAi ? [ConversationDraftController] : []), OperatorClientController, IntegrationController, HybridObservationController, PancakeWebhookController, MetaLeadAdsFixtureController, MetaObservationAdmissionController, SyntheticProviderOAuthController, ConnectorHealthController, MetricsController, MembershipController, WorkspaceInvitationController, BrowserSessionController, SourceIntegrationController, SourceContinuityController, OperatorTagFixtureController, AdsReportingController, GoogleAdsAcquisitionController, MetaAdsAcquisitionController, TikTokAdsAcquisitionController, AdsMcpController],
  providers: [
    { provide: BUILD_IDENTITY, useFactory: () => loadBuildIdentity(process.env) },
    ...(includeAi ? [{ provide: ConversationDraftService, inject: [SourceIntegrationService, KnowledgeService],
      useFactory: (source: SourceIntegrationService, knowledge: KnowledgeService) =>
        new ConversationDraftService(source, knowledge, process.env.CONVERSATION_DRAFT_FIXTURE_ENABLED === 'true'
          && process.env.AUTH_MODE === 'oidc' && isSyntheticRuntimeAllowed()) }] : []),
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
    ...(includeAi ? [AssertionDeliveryRunner] : []),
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
    { provide: HTTP_METRICS_READER, useExisting: HttpMetrics },
    { provide: MetricsReporter, inject: [JsonLogger, HttpMetrics], useFactory: (logger: JsonLogger, metrics: HttpMetrics) => new MetricsReporter(logger, metrics) },
    { provide: APP_INTERCEPTOR, useClass: RequestContextInterceptor },
    {
      provide: EFFECTIVE_PERMISSION_EVALUATOR,
      inject: [EnterpriseGovernanceService],
      useFactory: (enterprise: EnterpriseGovernanceService | null): EffectivePermissionEvaluator => ({
        evaluate: (ctx) => enterprise
          ? enterprise.getEffectivePermissionsForUser(ctx.workspaceId, ctx.userId, ctx.role)
          : Promise.resolve(resolveEffectivePermissions({ baseRole: ctx.role, activeBundles: [] })),
      }),
    },
    { provide: APP_GUARD, useClass: EffectivePermissionGuard },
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
