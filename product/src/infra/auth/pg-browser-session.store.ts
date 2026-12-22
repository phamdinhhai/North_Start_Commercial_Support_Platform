import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import {
  BrowserSessionError,
  type BrowserLoginTransactionRecord,
  type BrowserPreMembershipSessionRecord,
  type BrowserSessionRecord,
  type BrowserSessionStore,
  type BrowserSessionSummary,
} from '../../ports/browser-session';
import type { PostgresService } from '../postgres/postgres.service';
import { digestOpaque, equalOpaque } from './browser-session-protocol';

const STRICT_DEPLOYMENT_MODES = new Set(['pilot', 'staging', 'stage', 'production', 'prod']);
const BASE64_32_BYTES = /^[A-Za-z0-9+/]{43}=$/u;
const HEX_64 = /^[0-9a-f]{64}$/u;

interface BrowserSessionRow {
  id_digest: string;
  workspace_id: string;
  csrf_digest: string;
  encrypted_access_token: Buffer;
  expires_at: Date;
  revoked_at: Date | null;
}

interface LoginTransactionRow {
  state_digest: string;
  binding_digest: string;
  verifier_ciphertext: Buffer;
  nonce: string;
  workspace_id: string | null;
  return_to: string | null;
  expires_at: Date;
}

function deploymentModeFromEnv(env: NodeJS.ProcessEnv): string {
  return (env.DEPLOYMENT_MODE ?? env.APP_MODE ?? env.NODE_ENV ?? 'local').trim().toLowerCase();
}

export function isStrictBrowserSessionDeployment(env: NodeJS.ProcessEnv = process.env): boolean {
  return STRICT_DEPLOYMENT_MODES.has(deploymentModeFromEnv(env));
}

/**
 * Parses a base64-encoded 32-byte AES-256-GCM key from `BROWSER_SESSION_ENCRYPTION_KEY`.
 * Fails closed when the key is missing or malformed.
 */
export function parseBrowserSessionEncryptionKey(raw: string | undefined): Buffer {
  const trimmed = raw?.trim();
  if (!trimmed || !BASE64_32_BYTES.test(trimmed)) {
    throw new BrowserSessionError('BROWSER_SESSION_KEY_INVALID', 503);
  }
  const key = Buffer.from(trimmed, 'base64');
  if (key.length !== 32 || key.toString('base64') !== trimmed) {
    throw new BrowserSessionError('BROWSER_SESSION_KEY_INVALID', 503);
  }
  return key;
}

/**
 * Resolves the encryption key for PostgreSQL browser session custody.
 * In pilot/staging/production, missing `BROWSER_SESSION_ENCRYPTION_KEY` fails closed.
 * In local/test/dev, returns null when unset so callers can decide whether to fall back or require it.
 */
export function resolveBrowserSessionEncryptionKey(env: NodeJS.ProcessEnv = process.env): Buffer | null {
  const raw = env.BROWSER_SESSION_ENCRYPTION_KEY?.trim();
  if (!raw) {
    if (isStrictBrowserSessionDeployment(env)) {
      throw new BrowserSessionError('BROWSER_SESSION_KEY_REQUIRED', 503);
    }
    return null;
  }
  return parseBrowserSessionEncryptionKey(raw);
}

/**
 * Durable PostgreSQL store for OIDC browser sessions and PKCE login transactions.
 * All access tokens, CSRF secrets, and PKCE verifiers are encrypted with AES-256-GCM
 * using a 32-byte key supplied out-of-band via `BROWSER_SESSION_ENCRYPTION_KEY`.
 */
export class PgBrowserSessionStore implements BrowserSessionStore {
  readonly #key: Buffer;

  constructor(
    private readonly db: PostgresService,
    envOrKey: NodeJS.ProcessEnv | Buffer = process.env,
  ) {
    if (Buffer.isBuffer(envOrKey)) {
      if (envOrKey.length !== 32) {
        throw new BrowserSessionError('BROWSER_SESSION_KEY_INVALID', 503);
      }
      this.#key = Buffer.from(envOrKey);
    } else {
      const resolved = resolveBrowserSessionEncryptionKey(envOrKey);
      if (!resolved) {
        throw new BrowserSessionError('BROWSER_SESSION_KEY_REQUIRED', 503);
      }
      this.#key = resolved;
    }
  }

  async saveTransaction(tx: BrowserLoginTransactionRecord, nowMs: number, maxPending: number): Promise<void> {
    if (!HEX_64.test(tx.stateDigest) || !HEX_64.test(tx.bindingDigest)) {
      throw new BrowserSessionError('LOGIN_STATE_INVALID', 400);
    }
    const nowIso = new Date(nowMs).toISOString();
    const expiresIso = new Date(tx.expiresAt).toISOString();
    const verifierCiphertext = this.sealVerifier(tx);

    await this.db.withTransaction(async (client) => {
      await client.query('DELETE FROM browser_login_transaction WHERE expires_at <= $1::timestamptz', [nowIso]);
      const countResult = await client.query<{ count: string }>(
        'SELECT count(*)::text AS count FROM browser_login_transaction WHERE expires_at > $1::timestamptz',
        [nowIso],
      );
      if (Number(countResult.rows[0]?.count ?? 0) >= maxPending) {
        throw new BrowserSessionError('LOGIN_BUSY', 429);
      }
      await client.query(
        `INSERT INTO browser_login_transaction
          (state_digest, binding_digest, verifier_ciphertext, nonce, workspace_id, return_to, expires_at, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7::timestamptz, $8::timestamptz)`,
        [
          tx.stateDigest,
          tx.bindingDigest,
          verifierCiphertext,
          tx.nonce,
          tx.workspaceId ?? null,
          tx.returnTo ?? null,
          expiresIso,
          nowIso,
        ],
      );
    });
  }

  async consumeTransaction(stateDigest: string, nowMs: number): Promise<BrowserLoginTransactionRecord | undefined> {
    if (!HEX_64.test(stateDigest)) return undefined;
    const { rows } = await this.db.query<LoginTransactionRow>(
      `DELETE FROM browser_login_transaction
       WHERE state_digest = $1
       RETURNING state_digest, binding_digest, verifier_ciphertext, nonce, workspace_id, return_to, expires_at`,
      [stateDigest],
    );
    const row = rows[0];
    if (!row) return undefined;
    const expiresAt = row.expires_at.getTime();
    if (expiresAt <= nowMs) return undefined;
    const transactionSecrets = this.openTransactionSecrets(row);
    return {
      stateDigest: row.state_digest,
      bindingDigest: row.binding_digest,
      ...transactionSecrets,
      nonce: row.nonce,
      expiresAt,
      ...(row.workspace_id ? { workspaceId: row.workspace_id } : {}),
      ...(row.return_to ? { returnTo: row.return_to } : {}),
    };
  }

  async saveSession(session: BrowserSessionRecord, nowMs: number, maxActive: number): Promise<void> {
    if (!HEX_64.test(session.idDigest)) {
      throw new BrowserSessionError('SESSION_INVALID', 400);
    }
    const nowIso = new Date(nowMs).toISOString();
    const expiresIso = new Date(session.expiresAt).toISOString();
    const csrfDigest = digestOpaque(session.csrfToken);
    const encryptedPayload = this.sealSessionPayload(session, csrfDigest);

    await this.db.withTransaction(async (client) => {
      await client.query(
        'DELETE FROM browser_session WHERE expires_at <= $1::timestamptz OR revoked_at IS NOT NULL',
        [nowIso],
      );
      const countResult = await client.query<{ count: string }>(
        'SELECT count(*)::text AS count FROM browser_session WHERE revoked_at IS NULL AND expires_at > $1::timestamptz',
        [nowIso],
      );
      if (Number(countResult.rows[0]?.count ?? 0) >= maxActive) {
        throw new BrowserSessionError('LOGIN_BUSY', 429);
      }
      const safeUserId = session.userId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(session.userId)
        ? session.userId
        : null;
      const safeUserAgent = session.userAgent ? session.userAgent.replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, 240) : null;
      try {
        await client.query(
          `INSERT INTO browser_session
            (id_digest, workspace_id, csrf_digest, encrypted_access_token, expires_at, created_at, user_id, user_agent, last_seen_at)
           VALUES ($1, $2, $3, $4, $5::timestamptz, $6::timestamptz, $7::uuid, $8, $6::timestamptz)`,
          [
            session.idDigest,
            session.workspaceId,
            csrfDigest,
            encryptedPayload,
            expiresIso,
            nowIso,
            safeUserId,
            safeUserAgent,
          ],
        );
      } catch (err) {
        if (err && typeof err === 'object' && (err as { code?: string }).code === '42703') {
          await client.query(
            `INSERT INTO browser_session
              (id_digest, workspace_id, csrf_digest, encrypted_access_token, expires_at, created_at)
             VALUES ($1, $2, $3, $4, $5::timestamptz, $6::timestamptz)`,
            [session.idDigest, session.workspaceId, csrfDigest, encryptedPayload, expiresIso, nowIso],
          );
        } else {
          throw err;
        }
      }
    });
  }

  async getSession(idDigest: string, nowMs: number): Promise<BrowserSessionRecord | undefined> {
    if (!HEX_64.test(idDigest)) return undefined;
    const { rows } = await this.db.query<BrowserSessionRow>(
      `SELECT id_digest, workspace_id, csrf_digest, encrypted_access_token, expires_at, revoked_at
       FROM browser_session
       WHERE id_digest = $1 AND revoked_at IS NULL`,
      [idDigest],
    );
    const row = rows[0];
    if (!row) return undefined;
    const expiresAt = row.expires_at.getTime();
    if (expiresAt <= nowMs) {
      await this.db.query(
        'DELETE FROM browser_session WHERE id_digest = $1 AND expires_at <= $2::timestamptz',
        [idDigest, new Date(nowMs).toISOString()],
      ).catch(() => undefined);
      return undefined;
    }
    const opened = this.openSessionPayload(row);
    if (!equalOpaque(digestOpaque(opened.csrfToken), row.csrf_digest)) {
      throw new BrowserSessionError('SESSION_CORRUPTED', 401);
    }
    return {
      idDigest: row.id_digest,
      workspaceId: row.workspace_id,
      accessToken: opened.accessToken,
      csrfToken: opened.csrfToken,
      expiresAt,
    };
  }

  async revokeSession(idDigest: string, nowMs: number): Promise<void> {
    if (!HEX_64.test(idDigest)) return;
    await this.db.query(
      'UPDATE browser_session SET revoked_at = $2::timestamptz WHERE id_digest = $1 AND revoked_at IS NULL',
      [idDigest, new Date(nowMs).toISOString()],
    );
  }

  async listSessionsForUser(
    workspaceId: string,
    userId: string,
    nowMs: number,
    currentDigest?: string,
  ): Promise<readonly BrowserSessionSummary[]> {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(userId)) return [];
    const { rows } = await this.db.query<{
      id_digest: string;
      workspace_id: string;
      user_id: string | null;
      user_agent: string | null;
      created_at: Date;
      last_seen_at: Date;
      expires_at: Date;
    }>(
      `SELECT id_digest, workspace_id, user_id::text, user_agent, created_at, last_seen_at, expires_at
         FROM browser_session
        WHERE workspace_id = $1 AND user_id = $2::uuid AND revoked_at IS NULL AND expires_at > $3::timestamptz
        ORDER BY created_at DESC LIMIT 50`,
      [workspaceId, userId, new Date(nowMs).toISOString()],
    );
    return Object.freeze(rows.map((r) => Object.freeze({
      sessionDigest: r.id_digest,
      workspaceId: r.workspace_id,
      userId: r.user_id,
      userAgent: r.user_agent,
      createdAt: r.created_at.toISOString(),
      lastSeenAt: r.last_seen_at.toISOString(),
      expiresAt: r.expires_at.toISOString(),
      current: Boolean(currentDigest && equalOpaque(r.id_digest, currentDigest)),
    })));
  }

  async revokeSessionForUser(workspaceId: string, userId: string, sessionDigest: string, nowMs: number): Promise<boolean> {
    if (!HEX_64.test(sessionDigest) || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(userId)) {
      return false;
    }
    const res = await this.db.query(
      `UPDATE browser_session SET revoked_at = $4::timestamptz
        WHERE workspace_id = $1 AND user_id = $2::uuid AND id_digest = $3 AND revoked_at IS NULL`,
      [workspaceId, userId, sessionDigest, new Date(nowMs).toISOString()],
    );
    return (res.rowCount ?? 0) > 0;
  }

  async revokeAllSessionsForUser(workspaceId: string, userId: string, nowMs: number): Promise<number> {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(userId)) return 0;
    const res = await this.db.query(
      `UPDATE browser_session SET revoked_at = $3::timestamptz
        WHERE workspace_id = $1 AND user_id = $2::uuid AND revoked_at IS NULL`,
      [workspaceId, userId, new Date(nowMs).toISOString()],
    );
    return res.rowCount ?? 0;
  }

  async savePreMembershipSession(
    session: BrowserPreMembershipSessionRecord,
    nowMs: number,
    maxActive: number,
  ): Promise<void> {
    if (!HEX_64.test(session.idDigest)) throw new BrowserSessionError('SESSION_INVALID', 400);
    const nowIso = new Date(nowMs).toISOString();
    const expiresIso = new Date(session.expiresAt).toISOString();
    const csrfDigest = digestOpaque(session.csrfToken);
    const aad = Buffer.from(
      JSON.stringify(['browser-pre-membership/v1', session.idDigest, session.issuer, session.subject, csrfDigest, session.expiresAt]),
      'utf8',
    );
    const plaintext = Buffer.from(
      JSON.stringify({
        t: session.accessToken,
        c: session.csrfToken,
        ...(session.inviteTokenHash ? { i: session.inviteTokenHash } : {}),
      }),
      'utf8',
    );
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.#key, iv);
    cipher.setAAD(aad);
    const encrypted = Buffer.concat([iv, cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]);

    await this.db.withTransaction(async (client) => {
      await client.query(
        'DELETE FROM browser_pre_membership_session WHERE expires_at <= $1::timestamptz OR revoked_at IS NOT NULL',
        [nowIso],
      );
      const countResult = await client.query<{ count: string }>(
        'SELECT count(*)::text AS count FROM browser_pre_membership_session WHERE revoked_at IS NULL AND expires_at > $1::timestamptz',
        [nowIso],
      );
      if (Number(countResult.rows[0]?.count ?? 0) >= maxActive) {
        throw new BrowserSessionError('LOGIN_BUSY', 429);
      }
      await client.query(
        `INSERT INTO browser_pre_membership_session
          (id_digest, issuer, subject, email, email_verified, csrf_digest, encrypted_access_token, expires_at, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8::timestamptz, $9::timestamptz)
         ON CONFLICT (id_digest) DO UPDATE SET
           csrf_digest = EXCLUDED.csrf_digest,
           encrypted_access_token = EXCLUDED.encrypted_access_token,
           expires_at = EXCLUDED.expires_at,
           revoked_at = NULL`,
        [
          session.idDigest,
          session.issuer,
          session.subject,
          session.email ?? null,
          Boolean(session.emailVerified),
          csrfDigest,
          encrypted,
          expiresIso,
          nowIso,
        ],
      );
    });
  }

  async getPreMembershipSession(
    idDigest: string,
    nowMs: number,
  ): Promise<BrowserPreMembershipSessionRecord | undefined> {
    if (!HEX_64.test(idDigest)) return undefined;
    const { rows } = await this.db.query<{
      id_digest: string;
      issuer: string;
      subject: string;
      email: string | null;
      email_verified: boolean;
      csrf_digest: string;
      encrypted_access_token: Buffer;
      expires_at: Date;
    }>(
      `SELECT id_digest, issuer, subject, email, email_verified, csrf_digest, encrypted_access_token, expires_at
         FROM browser_pre_membership_session
        WHERE id_digest = $1 AND revoked_at IS NULL`,
      [idDigest],
    );
    const row = rows[0];
    if (!row) return undefined;
    const expiresAt = row.expires_at.getTime();
    if (expiresAt <= nowMs) {
      await this.db.query(
        'DELETE FROM browser_pre_membership_session WHERE id_digest = $1 AND expires_at <= $2::timestamptz',
        [idDigest, new Date(nowMs).toISOString()],
      ).catch(() => undefined);
      return undefined;
    }
    const blob = row.encrypted_access_token;
    if (!Buffer.isBuffer(blob) || blob.length <= 28) throw new BrowserSessionError('SESSION_CORRUPTED', 401);
    const iv = blob.subarray(0, 12);
    const tag = blob.subarray(blob.length - 16);
    const ciphertext = blob.subarray(12, blob.length - 16);
    const aad = Buffer.from(
      JSON.stringify(['browser-pre-membership/v1', row.id_digest, row.issuer, row.subject, row.csrf_digest, expiresAt]),
      'utf8',
    );
    try {
      const decipher = createDecipheriv('aes-256-gcm', this.#key, iv);
      decipher.setAAD(aad);
      decipher.setAuthTag(tag);
      const parsed = JSON.parse(Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8')) as {
        t: string;
        c: string;
        i?: string;
      };
      if (!equalOpaque(digestOpaque(parsed.c), row.csrf_digest)) {
        throw new BrowserSessionError('SESSION_CORRUPTED', 401);
      }
      return {
        idDigest: row.id_digest,
        issuer: row.issuer,
        subject: row.subject,
        ...(row.email ? { email: row.email } : {}),
        emailVerified: row.email_verified,
        accessToken: parsed.t,
        csrfToken: parsed.c,
        ...(parsed.i ? { inviteTokenHash: parsed.i } : {}),
        expiresAt,
      };
    } catch (err) {
      if (err instanceof BrowserSessionError) throw err;
      throw new BrowserSessionError('SESSION_CORRUPTED', 401);
    }
  }

  async revokePreMembershipSession(idDigest: string, nowMs: number): Promise<void> {
    if (!HEX_64.test(idDigest)) return;
    await this.db.query(
      'UPDATE browser_pre_membership_session SET revoked_at = $2::timestamptz WHERE id_digest = $1 AND revoked_at IS NULL',
      [idDigest, new Date(nowMs).toISOString()],
    );
  }

  private sessionAad(idDigest: string, workspaceId: string, csrfDigest: string, expiresAtMs: number): Buffer {
    return Buffer.from(JSON.stringify([
      'browser-session/v1',
      idDigest,
      workspaceId,
      csrfDigest,
      expiresAtMs,
    ]));
  }

  private txAad(stateDigest: string, bindingDigest: string, nonce: string, expiresAtMs: number): Buffer {
    return Buffer.from(JSON.stringify([
      'browser-login-tx/v1',
      stateDigest,
      bindingDigest,
      nonce,
      expiresAtMs,
    ]));
  }

  private seal(plaintext: string, aad: Buffer): Buffer {
    const nonce = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.#key, nonce);
    cipher.setAAD(aad);
    const body = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    return Buffer.concat([nonce, cipher.getAuthTag(), body]);
  }

  private open(sealed: Buffer, aad: Buffer): string {
    if (!Buffer.isBuffer(sealed) || sealed.length < 29) {
      throw new BrowserSessionError('SESSION_DECRYPT_FAILED', 401);
    }
    try {
      const decipher = createDecipheriv('aes-256-gcm', this.#key, sealed.subarray(0, 12));
      decipher.setAAD(aad);
      decipher.setAuthTag(sealed.subarray(12, 28));
      return Buffer.concat([decipher.update(sealed.subarray(28)), decipher.final()]).toString('utf8');
    } catch {
      throw new BrowserSessionError('SESSION_DECRYPT_FAILED', 401);
    }
  }

  private sealSessionPayload(session: BrowserSessionRecord, csrfDigest: string): Buffer {
    const aad = this.sessionAad(session.idDigest, session.workspaceId, csrfDigest, session.expiresAt);
    return this.seal(JSON.stringify({ t: session.accessToken, c: session.csrfToken }), aad);
  }

  private openSessionPayload(row: BrowserSessionRow): { accessToken: string; csrfToken: string } {
    const aad = this.sessionAad(row.id_digest, row.workspace_id, row.csrf_digest, row.expires_at.getTime());
    const raw = this.open(row.encrypted_access_token, aad);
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

  private sealVerifier(tx: BrowserLoginTransactionRecord): Buffer {
    const aad = this.txAad(tx.stateDigest, tx.bindingDigest, tx.nonce, tx.expiresAt);
    if (tx.inviteTokenHash === undefined) return this.seal(tx.verifier, aad);
    if (!HEX_64.test(tx.inviteTokenHash)) throw new BrowserSessionError('LOGIN_STATE_INVALID');
    return this.seal(JSON.stringify({ verifier: tx.verifier, inviteTokenHash: tx.inviteTokenHash }), aad);
  }

  private openTransactionSecrets(row: LoginTransactionRow): Pick<BrowserLoginTransactionRecord, 'verifier' | 'inviteTokenHash'> {
    const aad = this.txAad(row.state_digest, row.binding_digest, row.nonce, row.expires_at.getTime());
    const raw = this.open(row.verifier_ciphertext, aad);
    if (!raw) throw new BrowserSessionError('SESSION_DECRYPT_FAILED', 401);
    // Earlier login transactions contain only the PKCE verifier.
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
}
