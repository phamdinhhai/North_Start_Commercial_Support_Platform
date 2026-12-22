import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import {
  BrowserSessionError,
  type BrowserLoginTransactionRecord,
  type BrowserSessionRecord,
} from '../../ports/browser-session';

const HEX_64 = /^[0-9a-f]{64}$/u;

export interface BrowserSessionCryptoRow {
  readonly id_digest: string;
  readonly workspace_id: string;
  readonly csrf_digest: string;
  readonly encrypted_access_token: Buffer;
  readonly expires_at: Date;
}

export interface LoginTransactionCryptoRow {
  readonly state_digest: string;
  readonly binding_digest: string;
  readonly verifier_ciphertext: Buffer;
  readonly nonce: string;
  readonly expires_at: Date;
}

function sessionAad(idDigest: string, workspaceId: string, csrfDigest: string, expiresAtMs: number): Buffer {
  return Buffer.from(JSON.stringify(['browser-session/v1', idDigest, workspaceId, csrfDigest, expiresAtMs]));
}

function txAad(stateDigest: string, bindingDigest: string, nonce: string, expiresAtMs: number): Buffer {
  return Buffer.from(JSON.stringify(['browser-login-tx/v1', stateDigest, bindingDigest, nonce, expiresAtMs]));
}

function sealWithKey(key: Buffer, plaintext: string, aad: Buffer): Buffer {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  cipher.setAAD(aad);
  const body = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), body]);
}

function openWithKey(key: Buffer, sealed: Buffer, aad: Buffer): string {
  if (!Buffer.isBuffer(sealed) || sealed.length < 29) {
    throw new BrowserSessionError('SESSION_DECRYPT_FAILED', 401);
  }
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, sealed.subarray(0, 12));
    decipher.setAAD(aad);
    decipher.setAuthTag(sealed.subarray(12, 28));
    return Buffer.concat([decipher.update(sealed.subarray(28)), decipher.final()]).toString('utf8');
  } catch {
    throw new BrowserSessionError('SESSION_DECRYPT_FAILED', 401);
  }
}

export function sealSessionPayload(key: Buffer, session: BrowserSessionRecord, csrfDigest: string): Buffer {
  const aad = sessionAad(session.idDigest, session.workspaceId, csrfDigest, session.expiresAt);
  return sealWithKey(key, JSON.stringify({ t: session.accessToken, c: session.csrfToken }), aad);
}

export function openSessionPayload(key: Buffer, row: BrowserSessionCryptoRow): { accessToken: string; csrfToken: string } {
  const aad = sessionAad(row.id_digest, row.workspace_id, row.csrf_digest, row.expires_at.getTime());
  const raw = openWithKey(key, row.encrypted_access_token, aad);
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new BrowserSessionError('SESSION_DECRYPT_FAILED', 401);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new BrowserSessionError('SESSION_DECRYPT_FAILED', 401);
  }
  const record = parsed as Record<string, unknown>;
  if (typeof record.t !== 'string' || !record.t || typeof record.c !== 'string' || !record.c) {
    throw new BrowserSessionError('SESSION_DECRYPT_FAILED', 401);
  }
  return { accessToken: record.t, csrfToken: record.c };
}

export function sealVerifierPayload(key: Buffer, tx: BrowserLoginTransactionRecord): Buffer {
  const aad = txAad(tx.stateDigest, tx.bindingDigest, tx.nonce, tx.expiresAt);
  if (tx.inviteTokenHash === undefined) return sealWithKey(key, tx.verifier, aad);
  if (!HEX_64.test(tx.inviteTokenHash)) throw new BrowserSessionError('LOGIN_STATE_INVALID');
  return sealWithKey(key, JSON.stringify({ verifier: tx.verifier, inviteTokenHash: tx.inviteTokenHash }), aad);
}

export function openTransactionSecretsPayload(
  key: Buffer,
  row: LoginTransactionCryptoRow,
): Pick<BrowserLoginTransactionRecord, 'verifier' | 'inviteTokenHash'> {
  const aad = txAad(row.state_digest, row.binding_digest, row.nonce, row.expires_at.getTime());
  const raw = openWithKey(key, row.verifier_ciphertext, aad);
  if (!raw) throw new BrowserSessionError('SESSION_DECRYPT_FAILED', 401);
  if (!raw.startsWith('{')) return { verifier: raw };
  try {
    const value = JSON.parse(raw) as Record<string, unknown>;
    if (typeof value.verifier === 'string' && value.verifier && typeof value.inviteTokenHash === 'string' && HEX_64.test(value.inviteTokenHash)) {
      return { verifier: value.verifier, inviteTokenHash: value.inviteTokenHash };
    }
  } catch {
    throw new BrowserSessionError('SESSION_DECRYPT_FAILED', 401);
  }
  throw new BrowserSessionError('SESSION_DECRYPT_FAILED', 401);
}
