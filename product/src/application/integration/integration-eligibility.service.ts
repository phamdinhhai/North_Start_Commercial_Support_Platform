import type { AuthContext } from '../../ports/auth';
import type { CredentialBrokerPort } from '../../ports/connector-credential-bundle';
import type {
  ConnectorManifest,
  IntegrationCatalogProviderId,
} from '../../ports/integration-catalog';
import type { ProviderExecutionMode } from '../../ports/runtime-policy';
import type {
  SourceConnection,
  SourceIntegrationStore,
  SourceProvider,
  SourceRoute,
} from '../../ports/source-observation';
import type { OAuthAppFamily } from '../../ports/workspace-oauth-config';
import { resolveRuntimeClassification } from '../runtime/runtime-policy';
import {
  ALL_CONNECTOR_MANIFESTS,
  DEFAULT_COMPOSED_CONNECTOR_IDS,
  validateExecutableRegistry,
} from './connector-registry';
import {
  isSyntheticSourceRoute,
  listActiveScopedPilotConnectorsForWorkspace,
  type ScopedActivationRuntime,
} from './provider-scoped-activation';
import { resolveOperatorGoogleAdsMcpSidecarUrl } from './official-mcp-profiles';
import { resolveTrustedCallbackOrigin } from './oauth-provider-descriptors';
import { resolveWorkspaceCallbackBase } from './workspace-integration-app-config';

export const INTEGRATION_ELIGIBILITY_SERVICE = Symbol('INTEGRATION_ELIGIBILITY_SERVICE');

export type ConnectorEligibilityState =
  | 'enabled_live'
  | 'scoped_read_pilot'
  | 'synthetic_only'
  | 'disabled_by_operator'
  | 'restricted_policy';

export type ConnectorSetupState = 'configured' | 'not_configured' | 'not_required';
export type ConnectorAuthState = 'connected' | 'not_authenticated';
export type ConnectorResourceBindingState = 'bound' | 'unbound';
export type ConnectorSyncEligibilityState = 'active' | 'idle' | 'blocked';
export type ConnectorDataAvailabilityState = 'available_unverified' | 'none' | 'unknown';
export type ConnectorBlockerOwner =
  | 'platform_operator'
  | 'workspace_admin'
  | 'provider_account_owner'
  | 'system_managed';

export interface ConnectorPrimaryBlocker {
  readonly code: string;
  readonly owner: ConnectorBlockerOwner;
  readonly titleVi: string;
  readonly messageVi: string;
  readonly safeCanPrepare: boolean;
  readonly docsAnchor: string;
}

export interface WorkspaceConnectionSummary {
  readonly connectionId: string;
  readonly workspaceId: string;
  readonly provider: SourceProvider;
  readonly platformFamily: IntegrationCatalogProviderId;
  readonly route: SourceRoute;
  readonly resourceId: string;
  readonly status: 'active' | 'revoked';
  readonly isSynthetic: boolean;
  readonly authority: 'synthetic_fixture' | 'live_unverified';
  readonly liveEvidenceClass: 'SYNTHETIC_ONLY' | 'NOT_LIVE_VERIFIED';
  readonly receiptCount: number;
  readonly lastReceiptAt: string | null;
}

export interface ConnectorEligibilityEntry {
  readonly connectorId: string;
  readonly platformFamily: IntegrationCatalogProviderId;
  readonly capabilityId: string;
  readonly eligibility: ConnectorEligibilityState;
  readonly setup: ConnectorSetupState;
  readonly authentication: ConnectorAuthState;
  readonly resourceBinding: ConnectorResourceBindingState;
  readonly sync: ConnectorSyncEligibilityState;
  readonly dataAvailability: ConnectorDataAvailabilityState;
  readonly liveEvidenceClass: 'NOT_LIVE_VERIFIED';
  readonly workspaceActiveConnectionCount: number;
  readonly workspaceSyntheticConnectionCount: number;
  readonly requiresWorkspaceOAuthApp: boolean;
  readonly operatorSidecarConfigured?: boolean;
  readonly primaryBlocker: ConnectorPrimaryBlocker | null;
}

export interface ProviderEligibilitySummary {
  readonly id: IntegrationCatalogProviderId;
  readonly providerId: IntegrationCatalogProviderId;
  readonly eligible: boolean;
  readonly liveConnectable: false;
  readonly activeConnectionCount: number;
  readonly syntheticConnectionCount: number;
  readonly recommendedConnectorId: string;
  readonly operatorSidecarConfigured?: boolean;
}

export interface IntegrationEligibilityResponse {
  readonly workspaceId: string;
  readonly providerExecutionMode: ProviderExecutionMode;
  readonly scopedPilotActive: boolean;
  readonly scopedPilotConnectors: readonly string[];
  readonly providerExecutionEnabled: boolean;
  readonly liveExecutionEnabled: boolean;
  readonly workspaceActiveConnectionCount: number;
  readonly workspaceSyntheticConnectionCount: number;
  readonly activeConnectionCount: number;
  readonly totalConnectionCount: number;
  readonly workspaceConnections: readonly WorkspaceConnectionSummary[];
  readonly providers: readonly ProviderEligibilitySummary[];
  readonly connectors: readonly ConnectorEligibilityEntry[];
  readonly recommendedConnectors: Readonly<Record<IntegrationCatalogProviderId, string>>;
  readonly operatorSidecarConfigured: boolean;
  readonly credentialStoreReady: boolean;
  readonly workspaceOAuthConfigReady: boolean;
  readonly canonicalCallbackOrigin: string | null;
  readonly completeness: 'UNKNOWN';
}

export interface WorkspaceOAuthFamilyPresenceReader {
  listConfiguredFamilies(workspaceId: string): Promise<ReadonlySet<OAuthAppFamily>>;
  listConfiguredRedirectBases?(workspaceId: string): Promise<ReadonlyMap<OAuthAppFamily, string | undefined>>;
}

const PROVIDER_TO_FAMILY: Readonly<Record<SourceProvider, IntegrationCatalogProviderId>> = {
  'meta-page': 'meta', 'meta-ads': 'meta', 'google-ads': 'google-ads', 'tiktok-ads': 'tiktok',
  pancake: 'pancake', 'zalo-oa': 'zalo-oa', 'zalo-personal': 'zalo-personal', hubspot: 'hubspot',
};

const CAPABILITY_BY_CONNECTOR: Readonly<Record<string, string>> = {
  'pancake-page-token-api': 'pancake.conversations', 'pancake-remote-mcp': 'pancake.conversations',
  'pancake-pos-api': 'pancake.pos_orders', 'pancake-pos-mcp': 'pancake.pos_orders',
  'meta-ads-oauth': 'meta.ads_reporting', 'meta-system-user-token': 'meta.ads_reporting',
  'meta-ads-mcp': 'meta.ads_reporting', 'meta-lead-ads-oauth': 'meta.lead_forms',
  'google-ads-oauth': 'google_ads.reporting', 'google-ads-mcp': 'google_ads.reporting',
  'google-ads-service-account': 'google_ads.reporting', 'tiktok-ads-oauth': 'tiktok_ads.reporting',
  'tiktok-ads-mcp': 'tiktok_ads.reporting', 'zalo-oa-oauth': 'zalo_oa.conversations',
  'zalo-personal-companion': 'zalo_personal.conversations',
  'hubspot-oauth': 'hubspot.crm_interop', 'hubspot-private-app': 'hubspot.crm_interop',
};

const OAUTH_SETUP_FAMILY_BY_CONNECTOR: Readonly<Record<string, OAuthAppFamily>> = {
  'meta-ads-oauth': 'meta', 'meta-lead-ads-oauth': 'meta', 'google-ads-oauth': 'google-ads',
  'tiktok-ads-oauth': 'tiktok', 'zalo-oa-oauth': 'zalo-oa',
};

const DEPLOYMENT_OAUTH_PREFIX: Readonly<Record<OAuthAppFamily, string>> = {
  meta: 'OAUTH_META', 'google-ads': 'OAUTH_GOOGLE_ADS', tiktok: 'OAUTH_TIKTOK_ADS', 'zalo-oa': 'OAUTH_ZALO_OA',
};

function hasDeploymentOAuthEnv(family: OAuthAppFamily, env: NodeJS.ProcessEnv): boolean {
  const prefix = DEPLOYMENT_OAUTH_PREFIX[family];
  const clientId = (env[`${prefix}_CLIENT_ID`] ?? '').trim();
  const clientSecret = (env[`${prefix}_CLIENT_SECRET`] ?? '').trim();
  return Boolean(clientId && clientSecret && resolveTrustedCallbackOrigin(env).origin);
}

function defaultConnectorForConnection(connection: SourceConnection): string {
  switch (connection.provider) {
    case 'pancake': return connection.route === 'pancake-pos-api' ? 'pancake-pos-api' : 'pancake-page-token-api';
    case 'meta-page': return 'meta-lead-ads-oauth';
    case 'meta-ads': return 'meta-ads-oauth';
    case 'google-ads': return 'google-ads-oauth';
    case 'tiktok-ads': return 'tiktok-ads-oauth';
    case 'zalo-oa': return 'zalo-oa-oauth';
    case 'zalo-personal': return 'zalo-personal-companion';
    case 'hubspot': return connection.route === 'hubspot-oauth' ? 'hubspot-oauth' : 'hubspot-private-app';
  }
}

function buildPrimaryBlocker(input: {
  readonly connector: ConnectorManifest;
  readonly eligibility: ConnectorEligibilityState;
  readonly setup: ConnectorSetupState;
  readonly activeCount: number;
  readonly operatorSidecarConfigured: boolean;
}): ConnectorPrimaryBlocker | null {
  if (input.eligibility === 'restricted_policy') {
    return Object.freeze({
      code: 'POLICY_RESTRICTED',
      owner: 'platform_operator',
      titleVi: 'Giới hạn chính sách cho tài khoản cá nhân',
      messageVi:
        'Zalo không cung cấp OAuth/API chính thức cho tài khoản cá nhân; cần phê duyệt ngoại lệ rủi ro trước khi kết nối Local Companion.',
      safeCanPrepare: false,
      docsAnchor: 'zalo-personal-policy',
    });
  }

  if (input.eligibility === 'disabled_by_operator') {
    return Object.freeze({
      code: 'PROVIDER_EXECUTION_DISABLED',
      owner: 'platform_operator',
      titleVi: 'Chế độ thực thi nhà cung cấp đang tắt',
      messageVi:
        'Hệ thống đang khóa kết nối ra ngoài (PROVIDER_EXECUTION_MODE=disabled) để bảo vệ môi trường. Quản trị hạ tầng cần bật pilot có phạm vi hoặc chế độ live được phê duyệt.',
      safeCanPrepare: input.setup === 'not_configured',
      docsAnchor: 'scoped-read-pilot-activation',
    });
  }

  if (input.setup === 'not_configured') {
    return Object.freeze({
      code: 'OAUTH_APP_NOT_CONFIGURED',
      owner: 'workspace_admin',
      titleVi: 'Chưa cấu hình ứng dụng OAuth của không gian làm việc',
      messageVi:
        'Cần nhập Client ID / Client Secret và kiểm tra đường dẫn callback hợp lệ trong cài đặt ứng dụng OAuth trước khi cấp quyền.',
      safeCanPrepare: true,
      docsAnchor: 'workspace-oauth-app-setup',
    });
  }

  if (input.activeCount === 0) {
    if (input.connector.connectorId === 'google-ads-mcp' && !input.operatorSidecarConfigured) {
      return Object.freeze({
        code: 'SIDECAR_URL_AND_TOKEN_REQUIRED',
        owner: 'platform_operator',
        titleVi: 'Cần triển khai Self-hosted Google Ads MCP Sidecar',
        messageVi:
          'Google Ads chưa có Remote MCP công cộng do Google vận hành; cần triển khai MCP Sidecar qua HTTPS nội bộ và cung cấp Bearer token chỉ đọc.',
        safeCanPrepare: false,
        docsAnchor: 'google-ads-self-hosted-mcp',
      });
    }
    const isDirectToken =
      input.connector.authStrategies.includes('page-access-token')
      || input.connector.authStrategies.includes('api-key')
      || input.connector.authStrategies.includes('private-app-token')
      || input.connector.authStrategies.includes('system-user-token');
    return Object.freeze({
      code: 'OWNER_AUTHORIZATION_REQUIRED',
      owner: isDirectToken ? 'workspace_admin' : 'provider_account_owner',
      titleVi: isDirectToken ? 'Cần nhập mã truy cập chỉ đọc' : 'Cần đăng nhập cấp quyền tài khoản nền tảng',
      messageVi: isDirectToken
        ? 'Sẵn sàng kết nối chỉ đọc. Nhập mã truy cập và chọn tài nguyên mục tiêu để bắt đầu đồng bộ.'
        : 'Sẵn sàng kết nối chỉ đọc. Chủ tài khoản nền tảng cần hoàn tất xác thực để chọn tài nguyên và đồng bộ.',
      safeCanPrepare: true,
      docsAnchor: 'connect-provider-credentials',
    });
  }

  return null;
}

/**
 * Authoritative workspace-scoped integration eligibility projection (EPX-04).
 * Separates execution eligibility, OAuth app setup, workspace connections (synthetic vs live),
 * sync readiness, and honest live evidence class (`NOT_LIVE_VERIFIED`).
 */
export class IntegrationEligibilityService {
  constructor(
    private readonly sources: Pick<SourceIntegrationStore, 'listConnections'> | null,
    private readonly workspaceOAuthPresence: WorkspaceOAuthFamilyPresenceReader | null = null,
    private readonly credentialInspector: Pick<CredentialBrokerPort, 'inspect'> | null = null,
    private readonly resolveRuntime: () => ScopedActivationRuntime = () => resolveRuntimeClassification(process.env),
    private readonly env: NodeJS.ProcessEnv = process.env,
    private readonly now: () => Date = () => new Date(),
    private readonly composedConnectorIds: ReadonlySet<string> = DEFAULT_COMPOSED_CONNECTOR_IDS,
  ) {}

  async project(ctx: AuthContext): Promise<IntegrationEligibilityResponse> {
    let runtime: ScopedActivationRuntime;
    try {
      runtime = this.resolveRuntime();
    } catch {
      runtime = {
        deploymentMode: 'development',
        providerExecutionMode: 'disabled',
        liveProvidersAuthorized: false,
      };
    }

    const currentTime = this.now();
    const scopedPilotSet = runtime.providerExecutionMode === 'disabled'
      ? listActiveScopedPilotConnectorsForWorkspace(ctx.workspaceId, this.env, currentTime, runtime)
      : new Set<string>();
    const scopedPilotConnectors = [...scopedPilotSet].sort();
    const scopedPilotActive = scopedPilotConnectors.length > 0;

    const configuredFamilies = await this.loadConfiguredFamilies(ctx.workspaceId);
    const configuredRedirectBases = await this.loadConfiguredRedirectBases(ctx.workspaceId);
    const hasCallbackOrigin = resolveTrustedCallbackOrigin(this.env).origin !== null;
    const operatorSidecarConfigured = Boolean(resolveOperatorGoogleAdsMcpSidecarUrl(this.env, runtime));

    const rawConnections = this.sources ? await this.sources.listConnections(ctx.workspaceId) : [];
    const workspaceOwnedConnections = rawConnections.filter((conn) => conn.workspaceId === ctx.workspaceId);

    const connectorActiveCounts = new Map<string, number>();
    const connectorSyntheticCounts = new Map<string, number>();
    const connectorHasReceipts = new Set<string>();
    const workspaceConnections: WorkspaceConnectionSummary[] = [];

    let totalActiveLiveOrModeCount = 0;
    let totalActiveSyntheticCount = 0;
    const includeSyntheticAsActive = runtime.providerExecutionMode === 'synthetic';

    for (const conn of workspaceOwnedConnections) {
      const isSynthetic = isSyntheticSourceRoute(conn.route);
      const receiptCount = conn.delivery?.receiptCount ?? 0;
      const lastReceiptAt = conn.delivery?.lastReceiptAt ?? null;
      const family = PROVIDER_TO_FAMILY[conn.provider];

      workspaceConnections.push(
        Object.freeze({
          connectionId: conn.id,
          workspaceId: conn.workspaceId,
          provider: conn.provider,
          platformFamily: family,
          route: conn.route,
          resourceId: conn.pageId,
          status: conn.status,
          isSynthetic,
          authority: isSynthetic ? 'synthetic_fixture' : 'live_unverified',
          liveEvidenceClass: isSynthetic ? 'SYNTHETIC_ONLY' : 'NOT_LIVE_VERIFIED',
          receiptCount,
          lastReceiptAt,
        }),
      );

      if (conn.status !== 'active') continue;

      const resolvedConnectorId = await this.resolveConnectorIdForConnection(ctx, conn);
      if (isSynthetic) {
        totalActiveSyntheticCount += 1;
        connectorSyntheticCounts.set(
          resolvedConnectorId,
          (connectorSyntheticCounts.get(resolvedConnectorId) ?? 0) + 1,
        );
      }

      if (!isSynthetic || includeSyntheticAsActive) {
        totalActiveLiveOrModeCount += 1;
        connectorActiveCounts.set(
          resolvedConnectorId,
          (connectorActiveCounts.get(resolvedConnectorId) ?? 0) + 1,
        );
        if (receiptCount > 0) connectorHasReceipts.add(resolvedConnectorId);
      }
    }

    const manifests = validateExecutableRegistry(ALL_CONNECTOR_MANIFESTS, this.composedConnectorIds);
    const connectors: ConnectorEligibilityEntry[] = manifests.map((manifest) => {
      const eligibility = this.resolveEligibility(manifest, runtime.providerExecutionMode, scopedPilotSet);
      const setup = this.resolveSetup(manifest, configuredFamilies, configuredRedirectBases, hasCallbackOrigin, operatorSidecarConfigured);
      const activeCount = connectorActiveCounts.get(manifest.connectorId) ?? 0;
      const syntheticCount = connectorSyntheticCounts.get(manifest.connectorId) ?? 0;
      const hasReceipts = connectorHasReceipts.has(manifest.connectorId);

      const authentication: ConnectorAuthState = activeCount > 0 ? 'connected' : 'not_authenticated';
      const resourceBinding: ConnectorResourceBindingState = activeCount > 0 ? 'bound' : 'unbound';
      const sync: ConnectorSyncEligibilityState =
        eligibility === 'disabled_by_operator' || eligibility === 'restricted_policy'
          ? 'blocked' : activeCount > 0 && hasReceipts ? 'active' : 'idle';
      const dataAvailability: ConnectorDataAvailabilityState =
        activeCount > 0 ? (hasReceipts ? 'available_unverified' : 'unknown') : 'none';

      return Object.freeze({
        connectorId: manifest.connectorId, platformFamily: manifest.providerId,
        capabilityId: CAPABILITY_BY_CONNECTOR[manifest.connectorId] ?? `${manifest.providerId}.general`,
        eligibility, setup, authentication, resourceBinding, sync, dataAvailability,
        liveEvidenceClass: 'NOT_LIVE_VERIFIED',
        workspaceActiveConnectionCount: activeCount, workspaceSyntheticConnectionCount: syntheticCount,
        requiresWorkspaceOAuthApp: Boolean(OAUTH_SETUP_FAMILY_BY_CONNECTOR[manifest.connectorId]),
        ...(manifest.connectorId === 'google-ads-mcp' ? { operatorSidecarConfigured } : {}),
        primaryBlocker: buildPrimaryBlocker({ connector: manifest, eligibility, setup, activeCount, operatorSidecarConfigured }),
      });
    });

    const recommendedConnectors: Readonly<Record<IntegrationCatalogProviderId, string>> = Object.freeze({
      meta: 'meta-ads-mcp',
      tiktok: 'tiktok-ads-mcp',
      'google-ads': operatorSidecarConfigured ? 'google-ads-mcp' : 'google-ads-oauth',
      pancake: 'pancake-page-token-api',
      'zalo-oa': 'zalo-oa-oauth',
      'zalo-personal': 'zalo-personal-companion',
      hubspot: 'hubspot-private-app',
    });
    const providerFamilies: readonly IntegrationCatalogProviderId[] = [
      'meta', 'google-ads', 'tiktok', 'pancake', 'zalo-oa', 'zalo-personal', 'hubspot',
    ];
    const providers: ProviderEligibilitySummary[] = providerFamilies.map((family) => {
      const familyConnectors = connectors.filter((c) => c.platformFamily === family);
      const eligible = familyConnectors.some(
        (c) => c.eligibility === 'enabled_live' || c.eligibility === 'scoped_read_pilot' || c.eligibility === 'synthetic_only',
      );
      const activeCount = familyConnectors.reduce((sum, c) => sum + c.workspaceActiveConnectionCount, 0);
      const syntheticCount = familyConnectors.reduce((sum, c) => sum + c.workspaceSyntheticConnectionCount, 0);
      return Object.freeze({
        id: family,
        providerId: family,
        eligible,
        liveConnectable: false as const,
        activeConnectionCount: activeCount,
        syntheticConnectionCount: syntheticCount,
        recommendedConnectorId: recommendedConnectors[family],
        ...(family === 'google-ads' ? { operatorSidecarConfigured } : {}),
      });
    });

    const providerExecutionEnabled = runtime.providerExecutionMode !== 'disabled' || scopedPilotActive;
    const liveExecutionEnabled = runtime.providerExecutionMode === 'live' || scopedPilotActive;

    return Object.freeze({
      workspaceId: ctx.workspaceId,
      providerExecutionMode: runtime.providerExecutionMode,
      scopedPilotActive,
      scopedPilotConnectors: Object.freeze(scopedPilotConnectors),
      providerExecutionEnabled,
      liveExecutionEnabled,
      workspaceActiveConnectionCount: totalActiveLiveOrModeCount,
      workspaceSyntheticConnectionCount: totalActiveSyntheticCount,
      activeConnectionCount: totalActiveLiveOrModeCount,
      totalConnectionCount: workspaceConnections.length,
      workspaceConnections: Object.freeze(workspaceConnections),
      providers: Object.freeze(providers),
      connectors: Object.freeze(connectors),
      recommendedConnectors,
      operatorSidecarConfigured,
      credentialStoreReady: Boolean(this.credentialInspector),
      workspaceOAuthConfigReady: Boolean(this.workspaceOAuthPresence),
      canonicalCallbackOrigin: resolveTrustedCallbackOrigin(this.env).origin ?? 'http://127.0.0.1:3000',
      completeness: 'UNKNOWN',
    });
  }

  private resolveEligibility(
    manifest: ConnectorManifest,
    mode: ProviderExecutionMode,
    scopedPilotSet: ReadonlySet<string>,
  ): ConnectorEligibilityState {
    if (manifest.connectorId === 'zalo-personal-companion') return 'restricted_policy';
    if (mode === 'live') return 'enabled_live';
    if (mode === 'synthetic') return 'synthetic_only';
    return scopedPilotSet.has(manifest.connectorId) ? 'scoped_read_pilot' : 'disabled_by_operator';
  }

  private resolveSetup(
    manifest: ConnectorManifest,
    configuredFamilies: ReadonlySet<OAuthAppFamily>,
    configuredRedirectBases: ReadonlyMap<OAuthAppFamily, string | undefined>,
    hasCallbackOrigin: boolean,
    operatorSidecarConfigured: boolean,
  ): ConnectorSetupState {
    const family = OAUTH_SETUP_FAMILY_BY_CONNECTOR[manifest.connectorId];
    if (!family) {
      if (manifest.connectorId === 'google-ads-mcp') return operatorSidecarConfigured ? 'configured' : 'not_required';
      if (manifest.connectorId === 'hubspot-oauth') {
        const clientId = (this.env.OAUTH_HUBSPOT_CLIENT_ID ?? '').trim();
        const clientSecret = (this.env.OAUTH_HUBSPOT_CLIENT_SECRET ?? '').trim();
        return clientId && clientSecret && hasCallbackOrigin ? 'configured' : 'not_configured';
      }
      return 'not_required';
    }
    if (configuredFamilies.has(family)) {
      if (configuredRedirectBases.has(family)) {
        if (resolveWorkspaceCallbackBase(configuredRedirectBases.get(family), this.env) !== null) return 'configured';
      } else if (hasCallbackOrigin) {
        return 'configured';
      }
    }
    if (hasDeploymentOAuthEnv(family, this.env)) return 'configured';
    return 'not_configured';
  }

  private async loadConfiguredFamilies(workspaceId: string): Promise<ReadonlySet<OAuthAppFamily>> {
    if (!this.workspaceOAuthPresence) return new Set();
    try { return await this.workspaceOAuthPresence.listConfiguredFamilies(workspaceId); } catch { return new Set(); }
  }

  private async loadConfiguredRedirectBases(workspaceId: string): Promise<ReadonlyMap<OAuthAppFamily, string | undefined>> {
    if (!this.workspaceOAuthPresence?.listConfiguredRedirectBases) return new Map();
    try { return await this.workspaceOAuthPresence.listConfiguredRedirectBases(workspaceId); } catch { return new Map(); }
  }

  private async resolveConnectorIdForConnection(
    ctx: AuthContext,
    connection: SourceConnection,
  ): Promise<string> {
    if (ctx.role === 'admin' && this.credentialInspector) {
      try {
        const meta = await this.credentialInspector.inspect(ctx, connection.id);
        if (meta?.connectorId && this.composedConnectorIds.has(meta.connectorId)) {
          return meta.connectorId;
        }
      } catch {
        // Fall through to deterministic (provider, route) mapping when credential custody is unavailable.
      }
    }
    return defaultConnectorForConnection(connection);
  }
}
