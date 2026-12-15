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

/**
 * H3-OPS-01 (§47): Deterministic HKDF per-workspace fallback keyring.
 * Preserves every explicitly configured workspace key in `CONTENT_DIGEST_KEYS_JSON` untouched,
 * and derives a deterministic per-workspace `hkdf-v1` key ONLY for newly provisioned workspaces
 * when `CONTENT_DIGEST_MASTER_KEY_BASE64` (>= 32 bytes) is explicitly configured.
 */
class HkdfFallbackWorkspaceKeyring extends InMemoryWorkspaceKeyring {
  constructor(private readonly masterKey: Buffer) {
    super();
  }
  private deriveWorkspaceKey(workspaceId: string): WorkspaceDigestKey {
    const derived = Buffer.from(
      hkdfSync('sha256', this.masterKey, Buffer.from(workspaceId, 'utf8'), Buffer.from('north-start:content-digest:v1', 'utf8'), 32),
    );
    return { kid: 'hkdf-v1', secret: derived };
  }
  override activeKey(workspaceId: string): WorkspaceDigestKey {
    try { return super.activeKey(workspaceId); } catch {
      return this.deriveWorkspaceKey(workspaceId);
    }
  }
  override key(workspaceId: string, kid: string): WorkspaceDigestKey | null {
    if (kid === 'hkdf-v1') return this.deriveWorkspaceKey(workspaceId);
    return super.key(workspaceId, kid);
  }
}

function parseMasterKey(raw: string | undefined): Buffer | null {
  if (!raw?.trim()) return null;
  const trimmed = raw.trim();
  const bytes = Buffer.from(trimmed, 'base64');
  if (bytes.length < 32 || bytes.toString('base64') !== trimmed) {
    throw new Error('invalid_content_digest_key_configuration');
  }
  return bytes;
}

/** Keys arrive only from server configuration; error messages never include configuration values. */
export function configuredContentDigester(env: NodeJS.ProcessEnv): ContentDigester {
  const mode = (env.DEPLOYMENT_MODE ?? env.APP_MODE ?? env.NODE_ENV ?? '').trim().toLowerCase();
  const providerMode = (env.PROVIDER_EXECUTION_MODE ?? '').trim().toLowerCase();
  const isProtectedDeployment = mode === 'pilot' || mode === 'staging' || mode === 'stage' || mode === 'production' || mode === 'prod';
  if (env.CONTENT_DIGEST_EPHEMERAL === 'true' && (providerMode === 'live' || isProtectedDeployment || env.NODE_ENV === 'production')) {
    throw new Error('content_digest_keys_required');
  }
  const masterKey = parseMasterKey(env.CONTENT_DIGEST_MASTER_KEY_BASE64);
  const encoded = env.CONTENT_DIGEST_KEYS_JSON;
  if (!encoded) {
    if (masterKey) {
      return createHmacContentDigester(new HkdfFallbackWorkspaceKeyring(masterKey));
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
    const keyring = masterKey ? new HkdfFallbackWorkspaceKeyring(masterKey) : new InMemoryWorkspaceKeyring();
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
