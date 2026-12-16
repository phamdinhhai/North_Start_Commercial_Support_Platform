import {
  CredentialBrokerError,
  type ConnectorCredentialBundle,
  type ConnectorCredentialMetadata,
  type CredentialBrokerPort,
  type CredentialBrokerResolveRequest,
  type CredentialBrokerStoreInput,
  type ResolvedCredentialLease,
} from '../../ports/connector-credential-bundle';

/**
 * Explicitly unavailable Connector custody capability (§5.1).
 * Returned ONLY in non-live local/dev PostgreSQL runs when no custody key is configured,
 * allowing unrelated platform capabilities to boot while failing every connector credential
 * operation closed with 503 CREDENTIAL_UNAVAILABLE (never downgrading to memory or random keys).
 */
export class UnavailableCredentialBroker implements CredentialBrokerPort {
  constructor(private readonly reason: string) {}
  private unavailable(): never {
    throw new CredentialBrokerError('CREDENTIAL_UNAVAILABLE', 503, this.reason);
  }
  async store(_ctx: never, _input: CredentialBrokerStoreInput): Promise<ConnectorCredentialMetadata> { return this.unavailable(); }
  async rotate(): Promise<ConnectorCredentialMetadata> { return this.unavailable(); }
  async revoke(): Promise<ConnectorCredentialMetadata> { return this.unavailable(); }
  async inspect(): Promise<ConnectorCredentialMetadata | null> { return this.unavailable(); }
  async resolve<T extends ConnectorCredentialBundle = ConnectorCredentialBundle>(
    _request: CredentialBrokerResolveRequest,
  ): Promise<ResolvedCredentialLease<T>> { return this.unavailable(); }
}

export function hasExplicitCustodyKeyEnv(env: NodeJS.ProcessEnv): boolean {
  return Boolean(
    env.CREDENTIAL_CUSTODY_KEYRING?.trim()
    || env.PANCAKE_TOKEN_CUSTODY_KEY?.trim()
    || env.CREDENTIAL_CUSTODY_KEY?.trim(),
  );
}
import {
  AesGcmCredentialBroker,
  parseCustodyKeyringFromEnv,
} from '../../ports/connector-credential-crypto';
import type { ProviderExecutionMode, RuntimeDeploymentMode } from '../../ports/runtime-policy';
import {
  resolvePilotStoreMode,
  type PilotStoreMode,
  type PostgresService,
} from '../postgres/postgres.service';
import { PgCredentialBroker } from './pg-credential-broker';

function hasConfiguredScopedReadPilotEnv(env: NodeJS.ProcessEnv): boolean {
  const raw = env.PROVIDER_READ_PILOT_ALLOWLIST_JSON?.trim();
  if (!raw) return false;
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.length > 0;
  } catch {
    return false;
  }
}

function parseDeploymentMode(env: NodeJS.ProcessEnv): RuntimeDeploymentMode {
  const raw = (env.DEPLOYMENT_MODE ?? env.APP_MODE ?? env.NODE_ENV ?? 'local').trim().toLowerCase();
  if (raw === 'prod' || raw === 'production') return 'production';
  if (raw === 'staging' || raw === 'stage') return 'staging';
  if (raw === 'pilot') return 'pilot';
  if (raw === 'sandbox' || raw === 'demo') return 'sandbox';
  if (raw === 'test') return 'test';
  if (raw === 'local' || raw === 'development' || raw === 'dev') return 'development';
  throw new CredentialBrokerError('CREDENTIAL_UNAVAILABLE', 503, `Unsupported deployment mode: ${raw}`);
}

function parseProviderExecutionMode(
  deploymentMode: RuntimeDeploymentMode,
  env: NodeJS.ProcessEnv,
): ProviderExecutionMode {
  const explicit = (env.PROVIDER_EXECUTION_MODE ?? '').trim().toLowerCase();
  const syntheticEnabled = env.SOURCE_INTEGRATION_SYNTHETIC_ENABLED === 'true'
    || env.EXTERNAL_OAUTH_FIXTURE_ENABLED === 'true';

  if (explicit) {
    if (explicit !== 'disabled' && explicit !== 'synthetic' && explicit !== 'live') {
      throw new CredentialBrokerError('CREDENTIAL_UNAVAILABLE', 503, `Unsupported PROVIDER_EXECUTION_MODE: ${explicit}`);
    }
    if (explicit === 'synthetic' && deploymentMode === 'production') {
      throw new CredentialBrokerError('CREDENTIAL_UNAVAILABLE', 503, 'Synthetic provider mode is forbidden in production');
    }
    if (explicit === 'live' && (deploymentMode === 'test' || deploymentMode === 'sandbox')) {
      throw new CredentialBrokerError('CREDENTIAL_UNAVAILABLE', 503, `Live provider execution is forbidden in ${deploymentMode} mode`);
    }
    if (explicit === 'live' && syntheticEnabled) {
      throw new CredentialBrokerError('CREDENTIAL_UNAVAILABLE', 503, 'Cannot combine PROVIDER_EXECUTION_MODE=live with synthetic fixtures');
    }
    return explicit;
  }

  if (syntheticEnabled) {
    if (deploymentMode === 'production') {
      throw new CredentialBrokerError('CREDENTIAL_UNAVAILABLE', 503, 'Synthetic provider fixtures are forbidden in production');
    }
    return 'synthetic';
  }

  return 'disabled';
}

function assertValidDatabaseUrlIfConfigured(env: NodeJS.ProcessEnv): void {
  const rawUrl = env.DATABASE_URL?.trim();
  if (!rawUrl) return;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new CredentialBrokerError('CREDENTIAL_UNAVAILABLE', 503, 'Malformed DATABASE_URL for PostgreSQL credential custody');
  }
  if (!['postgres:', 'postgresql:'].includes(parsed.protocol) || !parsed.hostname) {
    throw new CredentialBrokerError('CREDENTIAL_UNAVAILABLE', 503, 'DATABASE_URL must be a valid postgres:// or postgresql:// URI');
  }
}

function resolveStrictStoreMode(deploymentMode: RuntimeDeploymentMode, env: NodeJS.ProcessEnv): PilotStoreMode {
  assertValidDatabaseUrlIfConfigured(env);

  const normalizedEnv: NodeJS.ProcessEnv = { ...env };
  if (!normalizedEnv.PILOT_STORE_MODE && !normalizedEnv.STORE_MODE && normalizedEnv.PILOT_STORE) {
    normalizedEnv.PILOT_STORE_MODE = normalizedEnv.PILOT_STORE;
  }
  if (deploymentMode === 'staging') {
    normalizedEnv.DEPLOYMENT_MODE = 'production';
  } else if (deploymentMode === 'sandbox') {
    normalizedEnv.DEPLOYMENT_MODE = 'demo';
  }

  try {
    return resolvePilotStoreMode(normalizedEnv);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Invalid pilot store configuration';
    throw new CredentialBrokerError('CREDENTIAL_UNAVAILABLE', 503, message);
  }
}

/**
 * Fail-closed CredentialBrokerPort factory (§5.1).
 *
 * - Never silently downgrades PostgreSQL configuration errors to in-memory storage.
 * - Requires PostgreSQL (`PgCredentialBroker`) and an explicit strict custody keyring
 *   for live provider execution or durable deployments (`pilot`, `staging`, `production`).
 * - Permits in-memory `AesGcmCredentialBroker` ONLY when `storeMode === 'memory'`
 *   in `test` or `development` deployments with `providerExecutionMode !== 'live'`.
 */
export function createCredentialBroker(
  db: PostgresService,
  env: NodeJS.ProcessEnv = process.env,
): CredentialBrokerPort {
  const deploymentMode = parseDeploymentMode(env);
  const providerExecutionMode = parseProviderExecutionMode(deploymentMode, env);
  const storeMode = resolveStrictStoreMode(deploymentMode, env);

  const scopedPilotActive = providerExecutionMode === 'disabled'
    && deploymentMode !== 'test'
    && deploymentMode !== 'sandbox'
    && hasConfiguredScopedReadPilotEnv(env);

  const requiresDurableCustody = providerExecutionMode === 'live'
    || scopedPilotActive
    || deploymentMode === 'pilot'
    || deploymentMode === 'staging'
    || deploymentMode === 'production';

  if (requiresDurableCustody) {
    if (storeMode !== 'postgres') {
      throw new CredentialBrokerError(
        'CREDENTIAL_UNAVAILABLE',
        503,
        `Durable PostgreSQL credential custody is required for deployment=${deploymentMode} providerExecutionMode=${providerExecutionMode}`,
      );
    }
    const keyring = parseCustodyKeyringFromEnv(env, { allowEphemeralTestFallback: false });
    return new PgCredentialBroker(db, keyring);
  }

  if (storeMode === 'postgres') {
    if (!hasExplicitCustodyKeyEnv(env)) {
      return new UnavailableCredentialBroker(
        'Missing required 32-byte base64 custody key for PostgreSQL connector credential custody',
      );
    }
    const keyring = parseCustodyKeyringFromEnv(env, { allowEphemeralTestFallback: false });
    return new PgCredentialBroker(db, keyring);
  }

  if (deploymentMode !== 'test' && deploymentMode !== 'development') {
    throw new CredentialBrokerError(
      'CREDENTIAL_UNAVAILABLE',
      503,
      `In-memory credential custody is forbidden for deployment=${deploymentMode} providerExecutionMode=${providerExecutionMode}`,
    );
  }

  const keyring = parseCustodyKeyringFromEnv(env, {
    allowEphemeralTestFallback: deploymentMode === 'test',
  });
  return new AesGcmCredentialBroker(keyring);
}
