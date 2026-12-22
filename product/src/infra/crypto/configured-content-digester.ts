import { hkdfSync, randomBytes } from 'node:crypto';
import { createHmacContentDigester, InMemoryWorkspaceKeyring, type ContentDigester, type WorkspaceDigestKey } from '../../ports/content-digester';

/** Process-local test keys are never a deployment fallback. Restarts deliberately lose these keys. */
class EphemeralKeyring extends InMemoryWorkspaceKeyring {
  override activeKey(workspaceId: string): WorkspaceDigestKey {
    try { return super.activeKey(workspaceId); } catch {
      this.rotate(workspaceId, `ephemeral-${randomBytes(12).toString('hex')}`, randomBytes(32));
      return super.activeKey(workspaceId);
    }
  }
}

interface VersionedMasterKeyConfig {
  readonly activeKid: string;
  readonly keys: ReadonlyMap<string, Buffer>;
}

/**
 * H3-OPS-01 (§47) + Wave J Sec 2: Versioned HKDF per-workspace fallback keyring.
 * - Preserves every explicitly configured workspace key in `CONTENT_DIGEST_KEYS_JSON` untouched
 *   (checked FIRST on both `activeKey` and `key` lookups so explicit keys are never shadowed).
 * - Supports versioned master-key rotation via `CONTENT_DIGEST_MASTER_KEYS_JSON` while keeping
 *   100% backward compatibility with single-key `CONTENT_DIGEST_MASTER_KEY_BASE64` (`hkdf-v1`).
 * - Rotating `activeKid` signs new content digests with the new master kid while retaining
 *   retired master kids in `keys` so historical content digests continue to verify without loss.
 */
class HkdfFallbackWorkspaceKeyring extends InMemoryWorkspaceKeyring {
  constructor(private readonly masterConfig: VersionedMasterKeyConfig) {
    super();
  }

  private deriveWorkspaceKey(workspaceId: string, kid: string): WorkspaceDigestKey | null {
    const masterSecret = this.masterConfig.keys.get(kid);
    if (!masterSecret) return null;
    const info = kid === 'hkdf-v1'
      ? 'north-start:content-digest:v1'
      : `north-start:content-digest:${kid}`;
    const derived = Buffer.from(
      hkdfSync('sha256', masterSecret, Buffer.from(workspaceId, 'utf8'), Buffer.from(info, 'utf8'), 32),
    );
    return { kid, secret: derived };
  }

  override activeKey(workspaceId: string): WorkspaceDigestKey {
    try { return super.activeKey(workspaceId); } catch {
      const derived = this.deriveWorkspaceKey(workspaceId, this.masterConfig.activeKid);
      if (!derived) throw new Error('invalid_content_digest_key_configuration');
      return derived;
    }
  }

  override key(workspaceId: string, kid: string): WorkspaceDigestKey | null {
    const explicit = super.key(workspaceId, kid);
    if (explicit) return explicit;
    return this.deriveWorkspaceKey(workspaceId, kid);
  }
}

function parseMasterKeyBytes(raw: string | undefined): Buffer | null {
  if (!raw?.trim()) return null;
  const trimmed = raw.trim();
  const bytes = Buffer.from(trimmed, 'base64');
  if (bytes.length < 32 || bytes.toString('base64') !== trimmed) {
    throw new Error('invalid_content_digest_key_configuration');
  }
  return bytes;
}

function parseMasterKeyConfig(env: NodeJS.ProcessEnv): VersionedMasterKeyConfig | null {
  const versionedRaw = env.CONTENT_DIGEST_MASTER_KEYS_JSON?.trim();
  const legacyRaw = env.CONTENT_DIGEST_MASTER_KEY_BASE64?.trim();
  if (!versionedRaw && !legacyRaw) return null;

  const keys = new Map<string, Buffer>();
  let activeKid = 'hkdf-v1';

  if (legacyRaw) {
    const bytes = parseMasterKeyBytes(legacyRaw);
    if (bytes) keys.set('hkdf-v1', bytes);
  }

  if (versionedRaw) {
    try {
      const parsed: unknown = JSON.parse(versionedRaw);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error();
      const obj = parsed as { activeKid?: unknown; keys?: unknown };
      if (typeof obj.activeKid !== 'string' || !obj.activeKid.trim() || !Array.isArray(obj.keys) || obj.keys.length === 0) {
        throw new Error();
      }
      activeKid = obj.activeKid.trim();
      for (const item of obj.keys) {
        if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Error();
        const k = item as { kid?: unknown; secretBase64?: unknown };
        if (typeof k.kid !== 'string' || !k.kid.trim() || typeof k.secretBase64 !== 'string') throw new Error();
        const bytes = parseMasterKeyBytes(k.secretBase64);
        if (!bytes) throw new Error();
        keys.set(k.kid.trim(), bytes);
      }
      if (!keys.has(activeKid)) throw new Error();
    } catch {
      throw new Error('invalid_content_digest_key_configuration');
    }
  }

  return { activeKid, keys };
}

/** Keys arrive only from server configuration; error messages never include configuration values. */
export function configuredContentDigester(env: NodeJS.ProcessEnv): ContentDigester {
  const mode = (env.DEPLOYMENT_MODE ?? env.APP_MODE ?? env.NODE_ENV ?? '').trim().toLowerCase();
  const providerMode = (env.PROVIDER_EXECUTION_MODE ?? '').trim().toLowerCase();
  const isProtectedDeployment = mode === 'pilot' || mode === 'staging' || mode === 'stage' || mode === 'production' || mode === 'prod';
  if (env.CONTENT_DIGEST_EPHEMERAL === 'true' && (providerMode === 'live' || isProtectedDeployment || env.NODE_ENV === 'production')) {
    throw new Error('content_digest_keys_required');
  }
  const masterConfig = parseMasterKeyConfig(env);
  const encoded = env.CONTENT_DIGEST_KEYS_JSON;
  if (!encoded) {
    if (masterConfig) {
      return createHmacContentDigester(new HkdfFallbackWorkspaceKeyring(masterConfig));
    }
    if (providerMode === 'live' || isProtectedDeployment) {
      throw new Error('content_digest_keys_required');
    }
    if (env.NODE_ENV !== 'production' && (mode === 'test' ||
        (['local', 'development', 'dev', 'demo'].includes(mode) && env.CONTENT_DIGEST_EPHEMERAL === 'true'))) {
      return createHmacContentDigester(new EphemeralKeyring());
    }
    throw new Error('content_digest_keys_required');
  }
  try {
    const config: unknown = JSON.parse(encoded);
    if (!Array.isArray(config) || config.length === 0) throw new Error();
    const keyring = masterConfig ? new HkdfFallbackWorkspaceKeyring(masterConfig) : new InMemoryWorkspaceKeyring();
    const workspaces = new Set<string>();
    for (const entry of config) {
      if (!entry || typeof entry !== 'object' || Object.keys(entry).sort().join() !== 'activeKid,keys,workspaceId' ||
          typeof entry.workspaceId !== 'string' || !entry.workspaceId || workspaces.has(entry.workspaceId) ||
          !Array.isArray(entry.keys) || !entry.keys.length || typeof entry.activeKid !== 'string') throw new Error();
      workspaces.add(entry.workspaceId);
      const keys = entry.keys as { kid: string; secretBase64: string }[];
      if (!keys.some((key) => key.kid === entry.activeKid)) throw new Error();
      // Rotate active last; retired keys are retained for verification without rewriting history.
      for (const key of [...keys.filter((k) => k.kid !== entry.activeKid), ...keys.filter((k) => k.kid === entry.activeKid)]) {
        if (!key || Object.keys(key).sort().join() !== 'kid,secretBase64' || typeof key.secretBase64 !== 'string') throw new Error();
        const bytes = Buffer.from(key.secretBase64, 'base64');
        if (bytes.toString('base64') !== key.secretBase64) throw new Error();
        keyring.rotate(entry.workspaceId, key.kid, bytes);
      }
    }
    return createHmacContentDigester(keyring);
  } catch { throw new Error('invalid_content_digest_key_configuration'); }
}
