/**
 * Connector Factory Composition Contract (§6).
 *
 * Enforces single-source-of-truth validation between declarative catalog
 * manifests and runtime-composed executable connector packages at startup so
 * catalog metadata and runtime dispatch handlers can never drift silently.
 */

import type {
  AuthStrategyType,
  ConnectorManifest,
  ConnectorProductDestination,
  IntegrationCatalogProviderId,
} from './integration-catalog';
import type { ConnectorSyncHandler } from './integration-sync';

export interface ExecutableConnectorPackage {
  readonly connectorId: string;
  readonly providerId: IntegrationCatalogProviderId;
  readonly authStrategy: AuthStrategyType;
  readonly connectEndpoint: string;
  readonly productDestination: ConnectorProductDestination;
  readonly syncHandler: ConnectorSyncHandler;
}

export type ConnectorCompositionErrorCode =
  | 'DUPLICATE_MANIFEST_ID'
  | 'DUPLICATE_CONNECTOR_ID'
  | 'UNKNOWN_CONNECTOR_ID'
  | 'CONNECTOR_NOT_IMPLEMENTED'
  | 'PROVIDER_MISMATCH'
  | 'AUTH_STRATEGY_MISMATCH'
  | 'CONNECT_ENDPOINT_MISMATCH'
  | 'PRODUCT_DESTINATION_MISMATCH'
  | 'SYNC_HANDLER_ID_MISMATCH';

export class ConnectorCompositionError extends Error {
  constructor(
    readonly code: ConnectorCompositionErrorCode,
    readonly connectorId: string,
    message: string,
  ) {
    super(`[${code}] ${connectorId}: ${message}`);
    this.name = 'ConnectorCompositionError';
  }
}

export interface ValidatedConnectorComposition {
  readonly composedConnectorIds: ReadonlySet<string>;
  readonly syncHandlers: readonly ConnectorSyncHandler[];
  readonly packages: readonly ExecutableConnectorPackage[];
}

/**
 * Validates that every executable connector package matches its declared
 * ConnectorManifest with zero drift. Fails closed by throwing
 * ConnectorCompositionError at application composition time.
 */
export function validateConnectorRegistryComposition(
  manifests: readonly ConnectorManifest[],
  packages: readonly ExecutableConnectorPackage[],
): ValidatedConnectorComposition {
  const manifestById = new Map<string, ConnectorManifest>();
  for (const manifest of manifests) {
    if (manifestById.has(manifest.connectorId)) {
      throw new ConnectorCompositionError(
        'DUPLICATE_MANIFEST_ID',
        manifest.connectorId,
        'Duplicate connectorId declared in connector manifests',
      );
    }
    manifestById.set(manifest.connectorId, manifest);
  }

  const seenPackageIds = new Set<string>();
  const syncHandlers: ConnectorSyncHandler[] = [];

  for (const pkg of packages) {
    if (seenPackageIds.has(pkg.connectorId)) {
      throw new ConnectorCompositionError(
        'DUPLICATE_CONNECTOR_ID',
        pkg.connectorId,
        'Duplicate connectorId registered in executable connector packages',
      );
    }
    seenPackageIds.add(pkg.connectorId);

    const manifest = manifestById.get(pkg.connectorId);
    if (!manifest) {
      throw new ConnectorCompositionError(
        'UNKNOWN_CONNECTOR_ID',
        pkg.connectorId,
        'Connector package is not declared in connector manifests',
      );
    }

    if (!manifest.implemented) {
      throw new ConnectorCompositionError(
        'CONNECTOR_NOT_IMPLEMENTED',
        pkg.connectorId,
        'Cannot compose connector package whose manifest marks implemented=false',
      );
    }

    if (pkg.providerId !== manifest.providerId) {
      throw new ConnectorCompositionError(
        'PROVIDER_MISMATCH',
        pkg.connectorId,
        `Expected providerId '${manifest.providerId}', received '${pkg.providerId}'`,
      );
    }

    if (!manifest.authStrategies.includes(pkg.authStrategy)) {
      throw new ConnectorCompositionError(
        'AUTH_STRATEGY_MISMATCH',
        pkg.connectorId,
        `Auth strategy '${pkg.authStrategy}' is not declared in manifest authStrategies [${manifest.authStrategies.join(', ')}]`,
      );
    }

    if (!pkg.connectEndpoint || !manifest.connectEndpoint || pkg.connectEndpoint !== manifest.connectEndpoint) {
      throw new ConnectorCompositionError(
        'CONNECT_ENDPOINT_MISMATCH',
        pkg.connectorId,
        `Expected connectEndpoint '${manifest.connectEndpoint ?? 'null'}', received '${pkg.connectEndpoint}'`,
      );
    }

    if (pkg.productDestination !== manifest.productDestination) {
      throw new ConnectorCompositionError(
        'PRODUCT_DESTINATION_MISMATCH',
        pkg.connectorId,
        `Expected productDestination '${manifest.productDestination}', received '${pkg.productDestination}'`,
      );
    }

    if (!pkg.syncHandler || pkg.syncHandler.connectorId !== pkg.connectorId) {
      throw new ConnectorCompositionError(
        'SYNC_HANDLER_ID_MISMATCH',
        pkg.connectorId,
        `syncHandler.connectorId '${pkg.syncHandler?.connectorId ?? 'undefined'}' does not match package connectorId`,
      );
    }

    syncHandlers.push(pkg.syncHandler);
  }

  return Object.freeze({
    composedConnectorIds: seenPackageIds,
    syncHandlers: Object.freeze(syncHandlers),
    packages: Object.freeze([...packages]),
  });
}
