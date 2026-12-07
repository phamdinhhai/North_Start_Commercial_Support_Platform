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
}

export interface IntegrationCatalogResponse {
  readonly workspaceId: string;
  readonly environment: 'isolated-synthetic' | 'pilot' | 'production';
  readonly providers: readonly ProviderCatalogEntry[];
  readonly completeness: 'UNKNOWN';
}

export const INTEGRATION_CATALOG_SERVICE = Symbol('INTEGRATION_CATALOG_SERVICE');
