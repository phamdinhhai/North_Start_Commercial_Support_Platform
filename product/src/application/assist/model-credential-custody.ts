import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { DurableAgentRuntimeError } from '../../ports/durable-agent-runtime';
import { ModelProviderError } from '../../ports/model-provider';

const ENVELOPE_PREFIX = 'enc';
const ENVELOPE_VERSION = 'v1';
const KID_RE = /^[A-Za-z0-9._-]{1,64}$/;
const B64_RE = /^[A-Za-z0-9+/]+=*$/;
const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const DERIVED_KEY_BYTES = 32;

export interface ModelCredentialBinding {
  readonly workspaceId: string;
  readonly connectionId: string;
  readonly provider: string;
}

export interface ModelCredentialCustodyConfig {
  readonly activeKid?: string;
  readonly masterKey?: string | Buffer;
  readonly keyring?: Readonly<Record<string, string | Buffer>>;
  readonly allowEphemeralForNonProd?: boolean;
}

export interface ModelCredentialCustody {
  encrypt(plaintextApiKey: string, binding: ModelCredentialBinding): string;
  decrypt(credentialRef: string, binding: ModelCredentialBinding): string;
}

function buildAad(binding: ModelCredentialBinding): Buffer {
  if (!binding.workspaceId.trim() || !binding.connectionId.trim() || !binding.provider.trim()) {
    throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'Credential AAD binding requires workspaceId, connectionId, and provider');
  }
  return Buffer.from(`${binding.workspaceId}:${binding.connectionId}:${binding.provider}`, 'utf8');
}

function normalizeMasterKey(raw: string | Buffer): Buffer {
  if (Buffer.isBuffer(raw)) {
    if (raw.byteLength < 16) throw new Error('Model credential master key must be at least 16 bytes');
    return Buffer.from(raw);
  }
  const trimmed = raw.trim();
  if (!trimmed) throw new Error('Model credential master key cannot be empty');
  if (/^[0-9a-f]{64}$/i.test(trimmed)) return Buffer.from(trimmed, 'hex');
  const b64 = Buffer.from(trimmed, 'base64');
  if (b64.byteLength >= 32 && b64.toString('base64') === trimmed) return b64;
  const utf8 = Buffer.from(trimmed, 'utf8');
  if (utf8.byteLength < 16) throw new Error('Model credential master key must be at least 16 bytes');
  return utf8;
}

function deriveConnectionKey(masterKey: Buffer, kid: string, aad: Buffer): Buffer {
  const salt = Buffer.from(`north-start:ai-model-credential:${ENVELOPE_VERSION}:${kid}`, 'utf8');
  return Buffer.from(hkdfSync('sha256', masterKey, salt, aad, DERIVED_KEY_BYTES));
}

function parseKeyringFromEnv(env: NodeJS.ProcessEnv): { activeKid: string; keys: Map<string, Buffer> } | null {
  const keys = new Map<string, Buffer>();
  const activeKid = (env.AI_MODEL_CREDENTIAL_KEY_ID ?? 'v1').trim();
  if (!KID_RE.test(activeKid)) throw new Error('Invalid AI_MODEL_CREDENTIAL_KEY_ID');

  const rawJson = env.AI_MODEL_CREDENTIAL_KEYRING_JSON?.trim();
  if (rawJson) {
    const parsed = JSON.parse(rawJson) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Invalid AI_MODEL_CREDENTIAL_KEYRING_JSON');
    for (const [kid, secret] of Object.entries(parsed as Record<string, unknown>)) {
      if (!KID_RE.test(kid) || typeof secret !== 'string') throw new Error('Invalid keyring entry');
      keys.set(kid, normalizeMasterKey(secret));
    }
  }
  const singleKey = env.AI_MODEL_CREDENTIAL_ENCRYPTION_KEY?.trim();
  if (singleKey) keys.set(activeKid, normalizeMasterKey(singleKey));
  if (keys.size === 0) return null;
  if (!keys.has(activeKid)) throw new Error(`Active credential key id "${activeKid}" is not in keyring`);
  return { activeKid, keys };
}

export function validateApiKeyInput(raw: unknown): string {
  if (typeof raw !== 'string') throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'apiKey must be a string');
  const trimmed = raw.trim();
  if (trimmed.length < 4 || trimmed.length > 512 || CONTROL_CHAR_RE.test(trimmed)) {
    throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'apiKey must be 4..512 printable characters');
  }
  return trimmed;
}

export function isEncryptedCredentialRef(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const parts = value.split(':');
  return parts.length === 6
    && parts[0] === ENVELOPE_PREFIX
    && parts[1] === ENVELOPE_VERSION
    && KID_RE.test(parts[2])
    && B64_RE.test(parts[3])
    && B64_RE.test(parts[4])
    && B64_RE.test(parts[5]);
}

/**
 * Per-connection AES-256-GCM credential custody with HKDF key derivation and strict AAD binding.
 * Envelope format: `enc:v1:<kid>:<iv_b64>:<tag_b64>:<ct_b64>`
 * AAD binding: `${workspaceId}:${connectionId}:${provider}`
 */
export class AesGcmModelCredentialCustody implements ModelCredentialCustody {
  private readonly activeKid: string;
  private readonly keys: Map<string, Buffer>;

  constructor(config?: ModelCredentialCustodyConfig, env: NodeJS.ProcessEnv = process.env) {
    const keys = new Map<string, Buffer>();
    let activeKid = config?.activeKid?.trim() || 'v1';
    if (!KID_RE.test(activeKid)) throw new Error('Invalid model credential activeKid');

    if (config?.keyring) {
      for (const [kid, secret] of Object.entries(config.keyring)) {
        if (!KID_RE.test(kid)) throw new Error('Invalid model credential kid');
        keys.set(kid, normalizeMasterKey(secret));
      }
    }
    if (config?.masterKey !== undefined) {
      keys.set(activeKid, normalizeMasterKey(config.masterKey));
    }

    if (keys.size === 0) {
      const fromEnv = parseKeyringFromEnv(env);
      if (fromEnv) {
        activeKid = fromEnv.activeKid;
        for (const [kid, key] of fromEnv.keys) keys.set(kid, key);
      }
    }

    if (keys.size === 0) {
      const deployMode = (env.DEPLOYMENT_MODE ?? env.APP_MODE ?? env.NODE_ENV ?? 'local').trim().toLowerCase();
      const isProd = env.NODE_ENV === 'production' || deployMode === 'production' || deployMode === 'prod';
      const allowEphemeral = config?.allowEphemeralForNonProd ?? !isProd;
      if (!allowEphemeral || isProd) {
        throw new ModelProviderError('MODEL_CREDENTIAL_MISSING', 503, 'Model credential encryption key is not configured');
      }
      // Non-production process-local ephemeral key (never hardcoded; lost on restart unless env key configured).
      keys.set(activeKid, randomBytes(32));
    }

    if (!keys.has(activeKid)) {
      throw new ModelProviderError('MODEL_CREDENTIAL_MISSING', 503, 'Configured active model credential key is missing');
    }
    this.activeKid = activeKid;
    this.keys = keys;
  }

  encrypt(plaintextApiKey: string, binding: ModelCredentialBinding): string {
    const cleanKey = validateApiKeyInput(plaintextApiKey);
    const masterKey = this.keys.get(this.activeKid);
    if (!masterKey) throw new ModelProviderError('MODEL_CREDENTIAL_MISSING', 503, 'Active credential encryption key unavailable');
    const aad = buildAad(binding);
    const derived = deriveConnectionKey(masterKey, this.activeKid, aad);
    const iv = randomBytes(IV_BYTES);
    try {
      const cipher = createCipheriv('aes-256-gcm', derived, iv, { authTagLength: TAG_BYTES });
      cipher.setAAD(aad);
      const ciphertext = Buffer.concat([cipher.update(cleanKey, 'utf8'), cipher.final()]);
      const tag = cipher.getAuthTag();
      return `${ENVELOPE_PREFIX}:${ENVELOPE_VERSION}:${this.activeKid}:${iv.toString('base64')}:${tag.toString('base64')}:${ciphertext.toString('base64')}`;
    } finally {
      derived.fill(0);
    }
  }

  decrypt(credentialRef: string, binding: ModelCredentialBinding): string {
    if (!isEncryptedCredentialRef(credentialRef)) {
      throw new ModelProviderError('MODEL_CREDENTIAL_MISSING', 503, 'Stored model credential envelope is invalid');
    }
    const [, , kid, ivB64, tagB64, ctB64] = credentialRef.split(':');
    const masterKey = this.keys.get(kid);
    if (!masterKey) {
      throw new ModelProviderError('MODEL_CREDENTIAL_MISSING', 503, 'Model credential decryption key is unavailable');
    }
    const iv = Buffer.from(ivB64, 'base64');
    const tag = Buffer.from(tagB64, 'base64');
    const ciphertext = Buffer.from(ctB64, 'base64');
    if (iv.byteLength !== IV_BYTES || tag.byteLength !== TAG_BYTES || ciphertext.byteLength === 0) {
      throw new ModelProviderError('MODEL_CREDENTIAL_MISSING', 503, 'Stored model credential envelope lengths are invalid');
    }
    const aad = buildAad(binding);
    const derived = deriveConnectionKey(masterKey, kid, aad);
    try {
      const decipher = createDecipheriv('aes-256-gcm', derived, iv, { authTagLength: TAG_BYTES });
      decipher.setAAD(aad);
      decipher.setAuthTag(tag);
      const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
      if (!plaintext) throw new Error('empty');
      return plaintext;
    } catch {
      throw new ModelProviderError('MODEL_CREDENTIAL_MISSING', 503, 'Model credential authentication failed for connection binding');
    } finally {
      derived.fill(0);
    }
  }
}
