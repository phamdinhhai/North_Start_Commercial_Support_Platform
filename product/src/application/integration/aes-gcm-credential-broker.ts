import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import {
  CredentialBrokerError,
  type ConnectorCredentialBundle,
  type ConnectorCredentialMetadata,
  type CredentialBrokerPort,
  type CredentialBrokerResolveRequest,
  type CredentialBrokerStoreInput,
  type ResolvedCredentialLease,
} from '../../ports/connector-credential-bundle';

const BASE64_32_BYTES_RE = /^[A-Za-z0-9+/]{43}=$/u;

export interface DeriveCustodyKeyOptions {
  /**
   * Explicitly allow generating an ephemeral 32-byte key when no custody key env var is set.
   * Only honored in `test` deployment mode; non-test modes always fail closed.
   */
  readonly allowEphemeralTestFallback?: boolean;
}

/**
 * Computes canonical AES-256-GCM AAD binding ciphertext to credential metadata.
 * Shared across in-memory and PostgreSQL credential brokers.
 */
export function buildCredentialAad(metadata: ConnectorCredentialMetadata): Buffer {
  return Buffer.from(
    JSON.stringify([
      'connector-credential-bundle/v1',
      metadata.workspaceId,
      metadata.connectionId,
      metadata.connectorId,
      metadata.authStrategy,
      metadata.resourceId,
      metadata.credentialVersion,
    ]),
    'utf8',
  );
}

/** Seals a credential bundle with AES-256-GCM using a 96-bit random nonce and metadata AAD. */
export function sealCredentialBundle(
  key: Buffer,
  metadata: ConnectorCredentialMetadata,
  bundle: ConnectorCredentialBundle,
): Buffer {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  cipher.setAAD(buildCredentialAad(metadata));
  const plaintext = Buffer.from(JSON.stringify(bundle), 'utf8');
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return Buffer.concat([nonce, authTag, ciphertext]);
}

/** Opens an AES-256-GCM sealed credential bundle, failing closed on any tamper or mismatch. */
export function openCredentialBundle(
  key: Buffer,
  metadata: ConnectorCredentialMetadata,
  sealed: Buffer,
): ConnectorCredentialBundle {
  try {
    if (sealed.length < 29) {
      throw new Error('sealed payload truncated');
    }
    const nonce = sealed.subarray(0, 12);
    const authTag = sealed.subarray(12, 28);
    const ciphertext = sealed.subarray(28);
    const decipher = createDecipheriv('aes-256-gcm', key, nonce);
    decipher.setAAD(buildCredentialAad(metadata));
    decipher.setAuthTag(authTag);
    const raw = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
    return JSON.parse(raw) as ConnectorCredentialBundle;
  } catch {
    throw new CredentialBrokerError('CREDENTIAL_UNAVAILABLE', 503);
  }
}

interface SealedCredentialRecord {
  metadata: ConnectorCredentialMetadata;
  sealed: Buffer | null;
}

/**
 * AES-256-GCM encrypted CredentialBrokerPort implementation.
 * Seals every credential bundle with a random 96-bit nonce and metadata AAD.
 * Never returns raw secrets in metadata or error messages (ADR-006 / ADR-009).
 */
export class AesGcmCredentialBroker implements CredentialBrokerPort {
  readonly #key: Buffer;
  readonly #records = new Map<string, SealedCredentialRecord>();

  constructor(
    key: Buffer = randomBytes(32),
    private readonly now: () => Date = () => new Date(),
  ) {
    if (!Buffer.isBuffer(key) || key.length !== 32) {
      throw new CredentialBrokerError('CREDENTIAL_UNAVAILABLE', 503, 'AES-256-GCM custody key must be 32 bytes');
    }
    this.#key = Buffer.from(key);
  }

  async store(ctx: AuthContext, input: CredentialBrokerStoreInput): Promise<ConnectorCredentialMetadata> {
    this.assertAdmin(ctx, input.workspaceId);
    const key = this.recordKey(input.workspaceId, input.connectionId);
    const existing = this.#records.get(key);
    const timestamp = this.now().toISOString();
    const version = existing ? existing.metadata.credentialVersion + 1 : 1;

    const metadata: ConnectorCredentialMetadata = Object.freeze({
      workspaceId: input.workspaceId,
      connectionId: input.connectionId,
      connectorId: input.connectorId,
      authStrategy: input.bundle.strategy,
      resourceId: input.resourceId,
      credentialVersion: version,
      state: 'active',
      allowedCapabilities: Object.freeze([...input.allowedCapabilities]),
      allowedExecutionModes: Object.freeze([...input.allowedExecutionModes]),
      createdAt: existing?.metadata.createdAt ?? timestamp,
      rotatedAt: timestamp,
      revokedAt: null,
      expiresAt: input.expiresAt ?? null,
    });

    const sealed = this.seal(metadata, input.bundle);
    this.#records.set(key, { metadata, sealed });
    return metadata;
  }

  async rotate(
    ctx: AuthContext,
    connectionId: string,
    bundle: ConnectorCredentialBundle,
    expectedVersion?: number,
  ): Promise<ConnectorCredentialMetadata> {
    this.assertAdmin(ctx, ctx.workspaceId);
    const key = this.recordKey(ctx.workspaceId, connectionId);
    const existing = this.#records.get(key);
    if (!existing) {
      throw new CredentialBrokerError('CREDENTIAL_NOT_FOUND', 404);
    }
    if (existing.metadata.state === 'revoked' || existing.metadata.revokedAt !== null) {
      throw new CredentialBrokerError('CREDENTIAL_REVOKED', 403);
    }
    if (expectedVersion !== undefined && existing.metadata.credentialVersion !== expectedVersion) {
      throw new CredentialBrokerError('CREDENTIAL_VERSION_CONFLICT', 409);
    }
    if (existing.metadata.authStrategy !== bundle.strategy) {
      throw new CredentialBrokerError('CREDENTIAL_SCOPE_MISMATCH', 403);
    }

    const timestamp = this.now().toISOString();
    const metadata: ConnectorCredentialMetadata = Object.freeze({
      ...existing.metadata,
      credentialVersion: existing.metadata.credentialVersion + 1,
      state: 'active',
      rotatedAt: timestamp,
    });

    const sealed = this.seal(metadata, bundle);
    this.#records.set(key, { metadata, sealed });
    return metadata;
  }

  async revoke(ctx: AuthContext, connectionId: string): Promise<ConnectorCredentialMetadata> {
    this.assertAdmin(ctx, ctx.workspaceId);
    const key = this.recordKey(ctx.workspaceId, connectionId);
    const existing = this.#records.get(key);
    if (!existing) {
      throw new CredentialBrokerError('CREDENTIAL_NOT_FOUND', 404);
    }
    if (existing.metadata.state === 'revoked') {
      return existing.metadata;
    }

    const timestamp = this.now().toISOString();
    const metadata: ConnectorCredentialMetadata = Object.freeze({
      ...existing.metadata,
      state: 'revoked',
      revokedAt: timestamp,
    });
    this.#records.set(key, { metadata, sealed: null });
    return metadata;
  }

  async inspect(ctx: AuthContext, connectionId: string): Promise<ConnectorCredentialMetadata | null> {
    this.assertAdmin(ctx, ctx.workspaceId);
    const existing = this.#records.get(this.recordKey(ctx.workspaceId, connectionId));
    return existing?.metadata ?? null;
  }

  async resolve<T extends ConnectorCredentialBundle = ConnectorCredentialBundle>(
    request: CredentialBrokerResolveRequest,
  ): Promise<ResolvedCredentialLease<T>> {
    if (request.connectionStatus !== 'active') {
      throw new CredentialBrokerError('CREDENTIAL_CONNECTION_INACTIVE', 403);
    }
    if (request.executionMode === 'disabled') {
      throw new CredentialBrokerError('CREDENTIAL_EXECUTION_MODE_DENIED', 403);
    }

    const record = this.#records.get(this.recordKey(request.workspaceId, request.connectionId));
    if (!record) {
      throw new CredentialBrokerError('CREDENTIAL_NOT_FOUND', 404);
    }

    const { metadata, sealed } = record;
    if (metadata.state === 'revoked' || metadata.revokedAt !== null || sealed === null) {
      throw new CredentialBrokerError('CREDENTIAL_REVOKED', 403);
    }
    if (metadata.expiresAt !== null && Date.parse(metadata.expiresAt) <= this.now().getTime()) {
      throw new CredentialBrokerError('CREDENTIAL_EXPIRED', 403);
    }
    if (
      metadata.workspaceId !== request.workspaceId ||
      metadata.connectorId !== request.connectorId ||
      metadata.resourceId !== request.resourceId
    ) {
      throw new CredentialBrokerError('CREDENTIAL_SCOPE_MISMATCH', 403);
    }
    if (!metadata.allowedCapabilities.includes(request.capability)) {
      throw new CredentialBrokerError('CREDENTIAL_CAPABILITY_DENIED', 403);
    }
    if (!metadata.allowedExecutionModes.includes(request.executionMode)) {
      throw new CredentialBrokerError('CREDENTIAL_EXECUTION_MODE_DENIED', 403);
    }

    const bundle = this.open(metadata, sealed) as T;
    return { metadata, bundle };
  }

  private assertAdmin(ctx: AuthContext, workspaceId: string): void {
    if (!ctx || !ctx.userId || !ctx.workspaceId) {
      throw new CredentialBrokerError('UNAUTHORIZED', 401);
    }
    if (ctx.isDemo || ctx.role !== 'admin' || ctx.workspaceId !== workspaceId) {
      throw new CredentialBrokerError('FORBIDDEN', 403);
    }
  }

  private recordKey(workspaceId: string, connectionId: string): string {
    return `${workspaceId}:${connectionId}`;
  }

  private seal(metadata: ConnectorCredentialMetadata, bundle: ConnectorCredentialBundle): Buffer {
    return sealCredentialBundle(this.#key, metadata, bundle);
  }

  private open(metadata: ConnectorCredentialMetadata, sealed: Buffer): ConnectorCredentialBundle {
    return openCredentialBundle(this.#key, metadata, sealed);
  }
}

function isTestDeploymentMode(env: NodeJS.ProcessEnv): boolean {
  const mode = (env.DEPLOYMENT_MODE ?? env.APP_MODE ?? env.NODE_ENV ?? '').trim().toLowerCase();
  return mode === 'test';
}

/**
 * Parses a strict canonical base64-encoded 32-byte AES-256-GCM custody key.
 * Rejects non-canonical base64, wrong lengths, and arbitrary passphrases (no silent SHA-256).
 */
export function parseStrictCustodyKey(raw: string | undefined): Buffer {
  const trimmed = raw?.trim() ?? '';
  if (!trimmed || !BASE64_32_BYTES_RE.test(trimmed)) {
    throw new CredentialBrokerError(
      'CREDENTIAL_UNAVAILABLE',
      503,
      'Custody key must be a canonical base64-encoded 32-byte value',
    );
  }
  const decoded = Buffer.from(trimmed, 'base64');
  if (decoded.length !== 32 || decoded.toString('base64') !== trimmed) {
    throw new CredentialBrokerError(
      'CREDENTIAL_UNAVAILABLE',
      503,
      'Custody key must be a canonical base64-encoded 32-byte value',
    );
  }
  return decoded;
}

/**
 * Resolves the 32-byte AES-256-GCM custody key from `PANCAKE_TOKEN_CUSTODY_KEY` or `CREDENTIAL_CUSTODY_KEY`.
 * Fails closed when unset or malformed, unless `allowEphemeralTestFallback: true` is explicitly passed
 * AND the runtime is in `test` mode.
 */
export function deriveCustodyKeyFromEnv(
  env: NodeJS.ProcessEnv = process.env,
  options: DeriveCustodyKeyOptions = {},
): Buffer {
  const configured = env.PANCAKE_TOKEN_CUSTODY_KEY ?? env.CREDENTIAL_CUSTODY_KEY;
  if (configured !== undefined && configured.trim().length > 0) {
    return parseStrictCustodyKey(configured);
  }
  if (options.allowEphemeralTestFallback && isTestDeploymentMode(env)) {
    return randomBytes(32);
  }
  throw new CredentialBrokerError(
    'CREDENTIAL_UNAVAILABLE',
    503,
    'Missing required 32-byte base64 custody key (PANCAKE_TOKEN_CUSTODY_KEY or CREDENTIAL_CUSTODY_KEY)',
  );
}
