import { describe, expect, it } from 'vitest';
import type { ConnectorManifest } from './integration-catalog';
import type { ConnectorSyncHandler } from './integration-sync';
import {
  ConnectorCompositionError,
  validateConnectorRegistryComposition,
  type ExecutableConnectorPackage,
} from './connector-factory';

function makeHandler(connectorId: string): ConnectorSyncHandler {
  return {
    connectorId,
    canHandle: () => false,
    execute: async () => ({
      connectorId,
      state: 'COMPLETED',
      recordsAcquired: 0,
      nextAction: 'done',
    }),
  };
}

function makeManifest(overrides: Partial<ConnectorManifest> = {}): ConnectorManifest {
  return {
    connectorId: 'hubspot-private-app',
    providerId: 'hubspot',
    displayName: 'HubSpot CRM · Private App Token',
    version: '1.0.0',
    official: true,
    authStrategies: ['private-app-token'],
    executionMechanisms: ['rest-api'],
    runtimeLocation: 'server',
    fields: [],
    status: 'CONFIGURATION_REQUIRED',
    implemented: true,
    syntheticVerified: true,
    liveVerified: false,
    blockerClass: 'OWNER_AUTHORIZATION_REQUIRED',
    lifecycleStage: 'composed',
    productDestination: 'crm-context',
    connectEndpoint: '/v1/integrations/connectors/hubspot-private-app/connect',
    syncExecutable: true,
    officialAdminUrl: 'https://app.hubspot.com/',
    capabilities: {
      authMethod: 'provider-api-key',
      accountDiscovery: false,
      resourceDiscovery: true,
      initialSync: true,
      incrementalSync: true,
      webhooks: false,
      historicalBackfill: false,
      read: true,
      write: false,
      reauthorization: true,
      disconnection: true,
      credentialRefresh: false,
    },
    prerequisites: ['Provide private app token'],
    ...overrides,
  };
}

function makePackage(overrides: Partial<ExecutableConnectorPackage> = {}): ExecutableConnectorPackage {
  return {
    connectorId: 'hubspot-private-app',
    providerId: 'hubspot',
    authStrategy: 'private-app-token',
    connectEndpoint: '/v1/integrations/connectors/hubspot-private-app/connect',
    productDestination: 'crm-context',
    syncHandler: makeHandler('hubspot-private-app'),
    ...overrides,
  };
}

describe('validateConnectorRegistryComposition (§6)', () => {
  it('accepts valid matching packages and returns frozen composed ids and handlers', () => {
    const manifests = [makeManifest()];
    const pkg = makePackage();
    const result = validateConnectorRegistryComposition(manifests, [pkg]);

    expect([...result.composedConnectorIds]).toEqual(['hubspot-private-app']);
    expect(result.syncHandlers).toEqual([pkg.syncHandler]);
    expect(result.packages).toHaveLength(1);
  });

  it('rejects duplicate connectorId in packages', () => {
    const manifests = [makeManifest()];
    const pkg = makePackage();
    expect(() => validateConnectorRegistryComposition(manifests, [pkg, pkg])).toThrowError(ConnectorCompositionError);
    try {
      validateConnectorRegistryComposition(manifests, [pkg, pkg]);
    } catch (error) {
      expect(error).toMatchObject({ code: 'DUPLICATE_CONNECTOR_ID', connectorId: 'hubspot-private-app' });
    }
  });

  it('rejects unknown connectorId not present in manifests', () => {
    const pkg = makePackage({ connectorId: 'unknown-connector', syncHandler: makeHandler('unknown-connector') });
    expect(() => validateConnectorRegistryComposition([makeManifest()], [pkg])).toThrowError(
      expect.objectContaining({ code: 'UNKNOWN_CONNECTOR_ID', connectorId: 'unknown-connector' }),
    );
  });

  it('rejects authStrategy, connectEndpoint, productDestination, providerId, and handler mismatches', () => {
    const manifests = [makeManifest()];
    expect(() =>
      validateConnectorRegistryComposition(manifests, [makePackage({ authStrategy: 'api-key' })]),
    ).toThrowError(expect.objectContaining({ code: 'AUTH_STRATEGY_MISMATCH' }));

    expect(() =>
      validateConnectorRegistryComposition(manifests, [
        makePackage({ connectEndpoint: '/v1/integrations/connectors/wrong/connect' }),
      ]),
    ).toThrowError(expect.objectContaining({ code: 'CONNECT_ENDPOINT_MISMATCH' }));

    expect(() =>
      validateConnectorRegistryComposition(manifests, [makePackage({ productDestination: 'inbox' })]),
    ).toThrowError(expect.objectContaining({ code: 'PRODUCT_DESTINATION_MISMATCH' }));

    expect(() =>
      validateConnectorRegistryComposition(manifests, [makePackage({ providerId: 'pancake' })]),
    ).toThrowError(expect.objectContaining({ code: 'PROVIDER_MISMATCH' }));

    expect(() =>
      validateConnectorRegistryComposition(manifests, [makePackage({ syncHandler: makeHandler('other-id') })]),
    ).toThrowError(expect.objectContaining({ code: 'SYNC_HANDLER_ID_MISMATCH' }));

    expect(() =>
      validateConnectorRegistryComposition([makeManifest({ implemented: false })], [makePackage()]),
    ).toThrowError(expect.objectContaining({ code: 'CONNECTOR_NOT_IMPLEMENTED' }));
  });
});
