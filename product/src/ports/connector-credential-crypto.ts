import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import type { AuthContext } from './auth';
import {
  CredentialBrokerError,
  type ConnectorCredentialBundle,
  type ConnectorCredentialMetadata,
  type CredentialAlgorithmVersion,
  type CredentialBrokerPort,
  type CredentialBrokerResolveRequest,
  type CredentialBrokerStoreInput,
  type ResolvedCredentialLease,
} from './connector-credential-bundle';

const BASE64_32_BYTES_RE = /^[A-Za-z0-9+/]{43}=$/u;
const KEY_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/u;

export const DEFAULT_CUSTODY_KEY_ID = 'k1';
export const CREDENTIAL_ALGORITHM_VERSION: CredentialAlgorithmVersion = 'aes-256-gcm-v1';

export interface DeriveCustodyKeyOptions {
  readonly allowEphemeralTestFallback?: boolean;
}

export interface CredentialKeyring {
  readonly activeKeyId: string;
  readonly keys: ReadonlyMap<string, Buffer>;
}

export function isCredentialKeyring(value: unknown): value is CredentialKeyring {
  if (!value || typeof value !== 'object' || Buffer.isBuffer(value)) return false;
  const candidate = value as Partial<CredentialKeyring>;
  return typeof candidate.activeKeyId === 'string' && candidate.keys instanceof Map;
}

export function validateCustodyKeyId(raw: string | undefined): string {
  const trimmed = raw?.trim() ?? '';
  if (!trimmed || !KEY_ID_RE.test(trimmed)) {
    throw new CredentialBrokerError('CREDENTIAL_UNAVAILABLE', 503, 'Custody key_id must be 1-64 safe identifier characters');
  }
  return trimmed;
}

export function parseStrictCustodyKey(raw: string | undefined): Buffer {
  const trimmed = raw?.trim() ?? '';
  if (!trimmed || !BASE64_32_BYTES_RE.test(trimmed)) {
    throw new CredentialBrokerError('CREDENTIAL_UNAVAILABLE', 503, 'Custody key must be a canonical base64-encoded 32-byte value');
  }
  const decoded = Buffer.from(trimmed, 'base64');
  if (decoded.length !== 32 || decoded.toString('base64') !== trimmed) {
    throw new CredentialBrokerError('CREDENTIAL_UNAVAILABLE', 503, 'Custody key must be a canonical base64-encoded 32-byte value');
  }
  return decoded;
}

export function createSingleKeyring(key: Buffer, keyId: string = DEFAULT_CUSTODY_KEY_ID): CredentialKeyring {
  const validId = validateCustodyKeyId(keyId);
  if (!Buffer.isBuffer(key) || key.length !== 32) {
    throw new CredentialBrokerError('CREDENTIAL_UNAVAILABLE', 503, 'AES-256-GCM custody key must be 32 bytes');
  }
  const keys = new Map<string, Buffer>([[validId, Buffer.from(key)]]);
  return Object.freeze({ activeKeyId: validId, keys });
}

export function normalizeCustodyKeyring(keyOrRing: Buffer | CredentialKeyring): CredentialKeyring {
  if (Buffer.isBuffer(keyOrRing)) {
    return createSingleKeyring(keyOrRing, DEFAULT_CUSTODY_KEY_ID);
  }
  if (!isCredentialKeyring(keyOrRing) || keyOrRing.keys.size === 0) {
    throw new CredentialBrokerError('CREDENTIAL_UNAVAILABLE', 503, 'Invalid custody keyring');
  }
  const activeKeyId = validateCustodyKeyId(keyOrRing.activeKeyId);
  const cloned = new Map<string, Buffer>();
  for (const [id, key] of keyOrRing.keys.entries()) {
    const validId = validateCustodyKeyId(id);
    if (!Buffer.isBuffer(key) || key.length !== 32) {
      throw new CredentialBrokerError('CREDENTIAL_UNAVAILABLE', 503, 'Every custody keyring entry must be 32 bytes');
    }
    if (cloned.has(validId)) {
      throw new CredentialBrokerError('CREDENTIAL_UNAVAILABLE', 503, 'Duplicate custody key_id in keyring');
    }
    cloned.set(validId, Buffer.from(key));
  }
  if (!cloned.has(activeKeyId)) {
    throw new CredentialBrokerError('CREDENTIAL_UNAVAILABLE', 503, 'Active custody key_id is missing from keyring');
  }
  return Object.freeze({ activeKeyId, keys: cloned });
}

export function parseCustodyKeyringFromEnv(
  env: NodeJS.ProcessEnv = process.env,
  options: DeriveCustodyKeyOptions = {},
): CredentialKeyring {
  const rawRing = env.CREDENTIAL_CUSTODY_KEYRING;
  if (rawRing !== undefined && rawRing.trim().length > 0) {
    const entries = rawRing.split(',');
    const keys = new Map<string, Buffer>();
    let activeKeyId: string | null = null;
    for (const rawEntry of entries) {
      const entry = rawEntry.trim();
      if (!entry) {
        throw new CredentialBrokerError('CREDENTIAL_UNAVAILABLE', 503, 'Malformed empty entry in CREDENTIAL_CUSTODY_KEYRING');
      }
      const sep = entry.indexOf(':');
      if (sep <= 0) {
        throw new CredentialBrokerError('CREDENTIAL_UNAVAILABLE', 503, 'CREDENTIAL_CUSTODY_KEYRING entries must use <keyId>:<base64Key> format');
      }
      const keyId = validateCustodyKeyId(entry.slice(0, sep));
      if (keys.has(keyId)) {
        throw new CredentialBrokerError('CREDENTIAL_UNAVAILABLE', 503, 'Duplicate key_id in CREDENTIAL_CUSTODY_KEYRING');
      }
      const key = parseStrictCustodyKey(entry.slice(sep + 1));
      if (activeKeyId === null) activeKeyId = keyId;
      keys.set(keyId, key);
    }
    if (!activeKeyId || keys.size === 0) {
      throw new CredentialBrokerError('CREDENTIAL_UNAVAILABLE', 503, 'CREDENTIAL_CUSTODY_KEYRING must contain at least one key');
    }
    return Object.freeze({ activeKeyId, keys });
  }

  const configured = env.PANCAKE_TOKEN_CUSTODY_KEY ?? env.CREDENTIAL_CUSTODY_KEY;
  if (configured !== undefined && configured.trim().length > 0) {
    const key = parseStrictCustodyKey(configured);
    const configuredKeyId = env.CREDENTIAL_CUSTODY_KEY_ID?.trim();
    const keyId = configuredKeyId ? validateCustodyKeyId(configuredKeyId) : DEFAULT_CUSTODY_KEY_ID;
    return createSingleKeyring(key, keyId);
  }

  const mode = (env.DEPLOYMENT_MODE ?? env.APP_MODE ?? env.NODE_ENV ?? '').trim().toLowerCase();
  if (options.allowEphemeralTestFallback && mode === 'test') {
    return createSingleKeyring(randomBytes(32), DEFAULT_CUSTODY_KEY_ID);
  }
  throw new CredentialBrokerError('CREDENTIAL_UNAVAILABLE', 503, 'Missing required 32-byte base64 custody key');
}

export function deriveCustodyKeyFromEnv(env: NodeJS.ProcessEnv = process.env, options: DeriveCustodyKeyOptions = {}): Buffer {
  const ring = parseCustodyKeyringFromEnv(env, options);
  const active = ring.keys.get(ring.activeKeyId);
  if (!active) throw new CredentialBrokerError('CREDENTIAL_UNAVAILABLE', 503, 'Active custody key unavailable');
  return Buffer.from(active);
}

export function resolveCustodyKeyringInput(
  keyOrRingOrEnv: Buffer | CredentialKeyring | NodeJS.ProcessEnv,
  options: DeriveCustodyKeyOptions = { allowEphemeralTestFallback: false },
): CredentialKeyring {
  if (Buffer.isBuffer(keyOrRingOrEnv)) {
    return createSingleKeyring(keyOrRingOrEnv, DEFAULT_CUSTODY_KEY_ID);
  }
  if (isCredentialKeyring(keyOrRingOrEnv)) {
    return normalizeCustodyKeyring(keyOrRingOrEnv);
  }
  return parseCustodyKeyringFromEnv(keyOrRingOrEnv, options);
}

export function buildCredentialAadV1(metadata: ConnectorCredentialMetadata): Buffer {
  return Buffer.from(JSON.stringify([
    'connector-credential-bundle/v1',
    metadata.workspaceId,
    metadata.connectionId,
    metadata.connectorId,
    metadata.authStrategy,
    metadata.resourceId,
    metadata.credentialVersion,
  ]), 'utf8');
}

export function buildCredentialAad(metadata: ConnectorCredentialMetadata): Buffer {
  if (metadata.keyId !== undefined && metadata.algorithmVersion !== undefined) {
    return Buffer.from(JSON.stringify([
      'connector-credential-bundle/v2',
      metadata.workspaceId,
      metadata.connectionId,
      metadata.connectorId,
      metadata.authStrategy,
      metadata.resourceId,
      metadata.credentialVersion,
      metadata.keyId,
      metadata.algorithmVersion,
    ]), 'utf8');
  }
  return buildCredentialAadV1(metadata);
}

function selectSealKey(keyOrRing: Buffer | CredentialKeyring, metadata: ConnectorCredentialMetadata): Buffer {
  if (Buffer.isBuffer(keyOrRing)) return keyOrRing;
  const targetKeyId = metadata.keyId ?? keyOrRing.activeKeyId;
  const key = keyOrRing.keys.get(targetKeyId);
  if (!key) throw new CredentialBrokerError('CREDENTIAL_UNAVAILABLE', 503, 'Custody key_id unavailable for encryption');
  return key;
}

function selectOpenKey(keyOrRing: Buffer | CredentialKeyring, metadata: ConnectorCredentialMetadata): Buffer {
  if (Buffer.isBuffer(keyOrRing)) return keyOrRing;
  const targetKeyId = metadata.keyId ?? DEFAULT_CUSTODY_KEY_ID;
  const key = keyOrRing.keys.get(targetKeyId);
  if (!key) throw new CredentialBrokerError('CREDENTIAL_UNAVAILABLE', 503, 'Custody key_id unavailable for decryption');
  return key;
}

export function sealCredentialBundle(
  keyOrRing: Buffer | CredentialKeyring,
  metadata: ConnectorCredentialMetadata,
  bundle: ConnectorCredentialBundle,
): Buffer {
  const key = selectSealKey(keyOrRing, metadata);
  return sealJsonPayload(key, buildCredentialAad(metadata), bundle);
}

function sealJsonPayload(key: Buffer, aad: Buffer, payload: object): Buffer {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  cipher.setAAD(aad);
  const ciphertext = Buffer.concat([cipher.update(Buffer.from(JSON.stringify(payload), 'utf8')), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), ciphertext]);
}

function decryptWithAad<T = ConnectorCredentialBundle>(key: Buffer, aad: Buffer, sealed: Buffer): T {
  const decipher = createDecipheriv('aes-256-gcm', key, sealed.subarray(0, 12));
  decipher.setAAD(aad);
  decipher.setAuthTag(sealed.subarray(12, 28));
  return JSON.parse(Buffer.concat([decipher.update(sealed.subarray(28)), decipher.final()]).toString('utf8')) as T;
}

export function sealWorkspaceOAuthPayload(
  keyring: CredentialKeyring, scope: readonly string[], payload: object,
): { readonly keyId: string; readonly ciphertext: Buffer } {
  const keyId = keyring.activeKeyId;
  const key = keyring.keys.get(keyId);
  if (!key) throw new CredentialBrokerError('CREDENTIAL_UNAVAILABLE', 503);
  return { keyId, ciphertext: sealJsonPayload(key, workspaceOAuthAad(keyId, scope), payload) };
}

export function openWorkspaceOAuthPayload<T>(
  keyring: CredentialKeyring, scope: readonly string[], keyId: string, ciphertext: Buffer,
): T {
  const key = keyring.keys.get(keyId);
  if (!key || ciphertext.length < 29) throw new CredentialBrokerError('CREDENTIAL_UNAVAILABLE', 503);
  try {
    return decryptWithAad<T>(key, workspaceOAuthAad(keyId, scope), ciphertext);
  } catch {
    throw new CredentialBrokerError('CREDENTIAL_UNAVAILABLE', 503);
  }
}

function workspaceOAuthAad(keyId: string, scope: readonly string[]): Buffer {
  return Buffer.from(JSON.stringify(['workspace-oauth/v1', keyId, ...scope]), 'utf8');
}

export function openCredentialBundle(
  keyOrRing: Buffer | CredentialKeyring,
  metadata: ConnectorCredentialMetadata,
  sealed: Buffer,
): ConnectorCredentialBundle {
  const key = selectOpenKey(keyOrRing, metadata);
  if (sealed.length < 29) {
    throw new CredentialBrokerError('CREDENTIAL_UNAVAILABLE', 503);
  }
  try {
    return decryptWithAad(key, buildCredentialAad(metadata), sealed);
  } catch {
    // Allow pre-041 legacy rows migrated with default (k1, aes-256-gcm-v1) to open with v1 AAD.
    if (metadata.keyId === DEFAULT_CUSTODY_KEY_ID && metadata.algorithmVersion === CREDENTIAL_ALGORITHM_VERSION) {
      try {
        return decryptWithAad(key, buildCredentialAadV1(metadata), sealed);
      } catch {
        throw new CredentialBrokerError('CREDENTIAL_UNAVAILABLE', 503);
      }
    }
    throw new CredentialBrokerError('CREDENTIAL_UNAVAILABLE', 503);
  }
}

interface SealedCredentialRecord {
  metadata: ConnectorCredentialMetadata;
  sealed: Buffer | null;
}

/**
 * In-memory AES-256-GCM encrypted CredentialBrokerPort implementation (test/local only).
 * Seals every credential bundle with a random 96-bit nonce and versioned metadata AAD.
 * Never returns raw secrets in metadata or error messages (ADR-006 / ADR-009).
 */
export class AesGcmCredentialBroker implements CredentialBrokerPort {
  readonly #keyring: CredentialKeyring;
  readonly #records = new Map<string, SealedCredentialRecord>();

  constructor(
    keyOrRingOrEnv: Buffer | CredentialKeyring | NodeJS.ProcessEnv = randomBytes(32),
    private readonly now: () => Date = () => new Date(),
  ) {
    this.#keyring = resolveCustodyKeyringInput(keyOrRingOrEnv, { allowEphemeralTestFallback: false });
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
      keyId: this.#keyring.activeKeyId,
      algorithmVersion: CREDENTIAL_ALGORITHM_VERSION,
    });

    const sealed = sealCredentialBundle(this.#keyring, metadata, input.bundle);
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
    if (!existing) throw new CredentialBrokerError('CREDENTIAL_NOT_FOUND', 404);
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
      keyId: this.#keyring.activeKeyId,
      algorithmVersion: CREDENTIAL_ALGORITHM_VERSION,
    });

    const sealed = sealCredentialBundle(this.#keyring, metadata, bundle);
    this.#records.set(key, { metadata, sealed });
    return metadata;
  }

  async revoke(ctx: AuthContext, connectionId: string): Promise<ConnectorCredentialMetadata> {
    this.assertAdmin(ctx, ctx.workspaceId);
    const key = this.recordKey(ctx.workspaceId, connectionId);
    const existing = this.#records.get(key);
    if (!existing) throw new CredentialBrokerError('CREDENTIAL_NOT_FOUND', 404);
    if (existing.metadata.state === 'revoked') return existing.metadata;

    const metadata: ConnectorCredentialMetadata = Object.freeze({
      ...existing.metadata,
      state: 'revoked',
      revokedAt: this.now().toISOString(),
    });
    this.#records.set(key, { metadata, sealed: null });
    return metadata;
  }

  async inspect(ctx: AuthContext, connectionId: string): Promise<ConnectorCredentialMetadata | null> {
    this.assertAdmin(ctx, ctx.workspaceId);
    return this.#records.get(this.recordKey(ctx.workspaceId, connectionId))?.metadata ?? null;
  }

  async resolve<T extends ConnectorCredentialBundle = ConnectorCredentialBundle>(
    request: CredentialBrokerResolveRequest,
  ): Promise<ResolvedCredentialLease<T>> {
    if (request.connectionStatus !== 'active') throw new CredentialBrokerError('CREDENTIAL_CONNECTION_INACTIVE', 403);
    if (request.executionMode === 'disabled') throw new CredentialBrokerError('CREDENTIAL_EXECUTION_MODE_DENIED', 403);

    const record = this.#records.get(this.recordKey(request.workspaceId, request.connectionId));
    if (!record) throw new CredentialBrokerError('CREDENTIAL_NOT_FOUND', 404);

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

    const bundle = openCredentialBundle(this.#keyring, metadata, sealed) as T;
    return { metadata, bundle };
  }

  private assertAdmin(ctx: AuthContext, workspaceId: string): void {
    if (!ctx || !ctx.userId || !ctx.workspaceId) throw new CredentialBrokerError('UNAUTHORIZED', 401);
    if (ctx.isDemo || ctx.role !== 'admin' || ctx.workspaceId !== workspaceId) {
      throw new CredentialBrokerError('FORBIDDEN', 403);
    }
  }

  private recordKey(workspaceId: string, connectionId: string): string {
    return `${workspaceId}:${connectionId}`;
  }
}
