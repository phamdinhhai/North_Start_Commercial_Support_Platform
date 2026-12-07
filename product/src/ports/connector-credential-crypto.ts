import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import {
  CredentialBrokerError,
  type ConnectorCredentialBundle,
  type ConnectorCredentialMetadata,
} from './connector-credential-bundle';

const BASE64_32_BYTES_RE = /^[A-Za-z0-9+/]{43}=$/u;

export interface DeriveCustodyKeyOptions {
  readonly allowEphemeralTestFallback?: boolean;
}

export function parseStrictCustodyKey(raw: string | undefined): Buffer {
  const trimmed = raw?.trim() ?? '';
  if (!trimmed || !BASE64_32_BYTES_RE.test(trimmed)) throw new CredentialBrokerError('CREDENTIAL_UNAVAILABLE', 503, 'Custody key must be a canonical base64-encoded 32-byte value');
  const decoded = Buffer.from(trimmed, 'base64');
  if (decoded.length !== 32 || decoded.toString('base64') !== trimmed) throw new CredentialBrokerError('CREDENTIAL_UNAVAILABLE', 503, 'Custody key must be a canonical base64-encoded 32-byte value');
  return decoded;
}

export function deriveCustodyKeyFromEnv(env: NodeJS.ProcessEnv = process.env, options: DeriveCustodyKeyOptions = {}): Buffer {
  const configured = env.PANCAKE_TOKEN_CUSTODY_KEY ?? env.CREDENTIAL_CUSTODY_KEY;
  if (configured !== undefined && configured.trim().length > 0) return parseStrictCustodyKey(configured);
  const mode = (env.DEPLOYMENT_MODE ?? env.APP_MODE ?? env.NODE_ENV ?? '').trim().toLowerCase();
  if (options.allowEphemeralTestFallback && mode === 'test') return randomBytes(32);
  throw new CredentialBrokerError('CREDENTIAL_UNAVAILABLE', 503, 'Missing required 32-byte base64 custody key');
}

export function buildCredentialAad(metadata: ConnectorCredentialMetadata): Buffer {
  return Buffer.from(JSON.stringify([
    'connector-credential-bundle/v1', metadata.workspaceId, metadata.connectionId,
    metadata.connectorId, metadata.authStrategy, metadata.resourceId, metadata.credentialVersion,
  ]), 'utf8');
}

export function sealCredentialBundle(key: Buffer, metadata: ConnectorCredentialMetadata, bundle: ConnectorCredentialBundle): Buffer {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  cipher.setAAD(buildCredentialAad(metadata));
  const ciphertext = Buffer.concat([cipher.update(Buffer.from(JSON.stringify(bundle), 'utf8')), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), ciphertext]);
}

export function openCredentialBundle(key: Buffer, metadata: ConnectorCredentialMetadata, sealed: Buffer): ConnectorCredentialBundle {
  try {
    if (sealed.length < 29) throw new Error('sealed payload truncated');
    const decipher = createDecipheriv('aes-256-gcm', key, sealed.subarray(0, 12));
    decipher.setAAD(buildCredentialAad(metadata));
    decipher.setAuthTag(sealed.subarray(12, 28));
    return JSON.parse(Buffer.concat([decipher.update(sealed.subarray(28)), decipher.final()]).toString('utf8')) as ConnectorCredentialBundle;
  } catch {
    throw new CredentialBrokerError('CREDENTIAL_UNAVAILABLE', 503);
  }
}
