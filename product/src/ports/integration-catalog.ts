/** Server-authoritative provider capability catalog contract (Wave 2 — Integration Center). */

export type IntegrationCatalogProviderId =
  | 'meta'
  | 'google-ads'
  | 'tiktok'
  | 'pancake'
  | 'zalo-oa'
  | 'zalo-personal'
  | 'hubspot';

export type ProviderAvailabilityStatus =
  | 'NOT_IMPLEMENTED'
  | 'CONFIGURATION_REQUIRED'
  | 'PROVIDER_APPROVAL_REQUIRED'
  | 'AVAILABLE'
  | 'AUTHORIZATION_REQUIRED'
  | 'TEMPORARILY_UNAVAILABLE'
  | 'RESTRICTED';

export type AuthStrategyType =
  | 'oauth2-auth-code'
  | 'oauth2-pkce'
  | 'api-key'
  | 'page-access-token'
  | 'system-user-token'
  | 'service-account'
  | 'developer-token-bundle'
  | 'private-app-token'
  | 'unofficial-session'
  | 'mcp-token';

export type ExecutionMechanism =
  | 'rest-api'
  | 'graph-api'
  | 'official-sdk'
  | 'community-sdk'
  | 'remote-mcp'
  | 'local-mcp'
  | 'browser-companion'
  | 'webhook';

export type ConnectorBlockerClass =
  | 'ENGINEERING_INCOMPLETE'
  | 'CONFIGURATION_REQUIRED'
  | 'PROVIDER_APPROVAL_REQUIRED'
  | 'OWNER_AUTHORIZATION_REQUIRED'
  | 'LIVE_VERIFICATION_REQUIRED'
  | 'OPERATIONALLY_READY';

export type ConnectorLifecycleStage =
  | 'research'
  | 'implemented'
  | 'composed'
  | 'configured'
  | 'authorized'
  | 'verified';

export type ConnectorProductDestination =
  | 'inbox'
  | 'ads'
  | 'leads'
  | 'crm-context';

export interface ConnectorFieldOption {
  readonly value: string;
  readonly label: string;
}

export interface ConnectorFieldSchema {
  readonly name: string;
  readonly label: string;
  readonly type: 'text' | 'secret' | 'url' | 'select';
  readonly required: boolean;
  readonly placeholder: string;
  readonly helperText: string;
  readonly options?: readonly ConnectorFieldOption[];
}

export interface ConnectorManifest {
  readonly connectorId: string;
  readonly providerId: IntegrationCatalogProviderId;
  readonly displayName: string;
  readonly version: string;
  readonly official: boolean;
  readonly authStrategies: readonly AuthStrategyType[];
  readonly executionMechanisms: readonly ExecutionMechanism[];
  readonly runtimeLocation: 'server' | 'local-companion';
  readonly fields: readonly ConnectorFieldSchema[];
  readonly status: ProviderAvailabilityStatus;
  readonly implemented: boolean;
  readonly syntheticVerified: boolean;
  readonly liveVerified: boolean;
  readonly blockerClass: ConnectorBlockerClass;
  readonly lifecycleStage: ConnectorLifecycleStage;
  readonly productDestination: ConnectorProductDestination;
  readonly connectEndpoint: string | null;
  readonly syncExecutable: boolean;
  readonly officialAdminUrl: string;
  readonly capabilities: ProviderCapabilities;
  readonly prerequisites: readonly string[];
}

export interface ProviderCapabilities {
  readonly authMethod: 'oauth2' | 'provider-api-key' | 'unofficial-session';
  readonly accountDiscovery: boolean;
  readonly resourceDiscovery: boolean;
  readonly initialSync: boolean;
  readonly incrementalSync: boolean;
  readonly webhooks: boolean;
  readonly historicalBackfill: boolean;
  readonly read: boolean;
  readonly write: boolean;
  readonly reauthorization: boolean;
  readonly disconnection: boolean;
  readonly credentialRefresh: boolean;
}

export interface ProviderCatalogEntry {
  readonly id: IntegrationCatalogProviderId;
  readonly name: string;
  readonly scopeSummary: string;
  readonly status: ProviderAvailabilityStatus;
  readonly liveConnectable: boolean;
  readonly syntheticVerified: boolean;
  readonly activeConnectionCount: number;
  readonly destinationModules: readonly string[];
  readonly capabilities: ProviderCapabilities;
  readonly requirementsSummary: string;
  readonly missingPrerequisites: readonly string[];
  readonly nextAction: string;
  readonly connectors: readonly ConnectorManifest[];
}

export interface IntegrationCatalogResponse {
  readonly workspaceId: string;
  readonly environment: 'isolated-synthetic' | 'pilot' | 'production';
  readonly providers: readonly ProviderCatalogEntry[];
  readonly completeness: 'UNKNOWN';
}

export const INTEGRATION_CATALOG_SERVICE = Symbol('INTEGRATION_CATALOG_SERVICE');
