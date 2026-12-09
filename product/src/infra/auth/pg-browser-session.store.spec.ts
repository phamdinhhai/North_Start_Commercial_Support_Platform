import { describe, expect, it } from 'vitest';
import { randomBytes } from 'node:crypto';
import type { QueryResult, QueryResultRow } from 'pg';
import type { PostgresService, SqlExecutor } from '../postgres/postgres.service';
import { digestOpaque } from './browser-session-protocol';
import {
  PgBrowserSessionStore,
  parseBrowserSessionEncryptionKey,
  resolveBrowserSessionEncryptionKey,
} from './pg-browser-session.store';

const validKey = () => randomBytes(32).toString('base64');

interface StoredSessionRow {
  id_digest: string;
  workspace_id: string;
  csrf_digest: string;
  encrypted_access_token: Buffer;
  expires_at: Date;
  revoked_at: Date | null;
}

interface StoredTxRow {
  state_digest: string;
  binding_digest: string;
  verifier_ciphertext: Buffer;
  nonce: string;
  workspace_id: string | null;
  return_to: string | null;
  expires_at: Date;
}

class FakeBrowserSessionDb implements SqlExecutor {
  readonly sessions = new Map<string, StoredSessionRow>();
  readonly transactions = new Map<string, StoredTxRow>();

  async query<T extends QueryResultRow>(text: string, params: unknown[] = []): Promise<QueryResult<T>> {
    const sql = text.replace(/\s+/g, ' ').trim();
    if (sql.startsWith('DELETE FROM browser_login_transaction WHERE expires_at <=')) {
      const now = Date.parse(String(params[0]));
      for (const [k, v] of this.transactions) if (v.expires_at.getTime() <= now) this.transactions.delete(k);
      return this.empty();
    }
    if (sql.startsWith('SELECT count(*)::text AS count FROM browser_login_transaction')) {
      const now = Date.parse(String(params[0]));
      const count = [...this.transactions.values()].filter((v) => v.expires_at.getTime() > now).length;
      return this.rows([{ count: String(count) }]);
    }
    if (sql.startsWith('INSERT INTO browser_login_transaction')) {
      const row: StoredTxRow = {
        state_digest: String(params[0]),
        binding_digest: String(params[1]),
        verifier_ciphertext: params[2] as Buffer,
        nonce: String(params[3]),
        workspace_id: (params[4] as string | null) ?? null,
        return_to: (params[5] as string | null) ?? null,
        expires_at: new Date(String(params[6])),
      };
      this.transactions.set(row.state_digest, row);
      return this.empty();
    }
    if (sql.startsWith('DELETE FROM browser_login_transaction WHERE state_digest = $1 RETURNING')) {
      const key = String(params[0]);
      const row = this.transactions.get(key);
      this.transactions.delete(key);
      return this.rows(row ? [row] : []);
    }
    if (sql.startsWith('DELETE FROM browser_session WHERE expires_at <= $1::timestamptz OR revoked_at IS NOT NULL')) {
      const now = Date.parse(String(params[0]));
      for (const [k, v] of this.sessions) {
        if (v.expires_at.getTime() <= now || v.revoked_at !== null) this.sessions.delete(k);
      }
      return this.empty();
    }
    if (sql.startsWith('SELECT count(*)::text AS count FROM browser_session')) {
      const now = Date.parse(String(params[0]));
      const count = [...this.sessions.values()].filter((v) => v.revoked_at === null && v.expires_at.getTime() > now).length;
      return this.rows([{ count: String(count) }]);
    }
    if (sql.startsWith('INSERT INTO browser_session')) {
      const row: StoredSessionRow = {
        id_digest: String(params[0]),
        workspace_id: String(params[1]),
        csrf_digest: String(params[2]),
        encrypted_access_token: params[3] as Buffer,
        expires_at: new Date(String(params[4])),
        revoked_at: null,
      };
      this.sessions.set(row.id_digest, row);
      return this.empty();
    }
    if (sql.startsWith('SELECT id_digest, workspace_id, csrf_digest, encrypted_access_token, expires_at, revoked_at FROM browser_session')) {
      const row = this.sessions.get(String(params[0]));
      return this.rows(row && row.revoked_at === null ? [row] : []);
    }
    if (sql.startsWith('DELETE FROM browser_session WHERE id_digest = $1')) {
      this.sessions.delete(String(params[0]));
      return this.empty();
    }
    if (sql.startsWith('UPDATE browser_session SET revoked_at')) {
      const row = this.sessions.get(String(params[0]));
      if (row && row.revoked_at === null) row.revoked_at = new Date(String(params[1]));
      return this.empty();
    }
    throw new Error(`Unexpected SQL in fake DB: ${sql}`);
  }

  async withTransaction<T>(fn: (tx: SqlExecutor) => Promise<T>): Promise<T> {
    return fn(this);
  }

  private empty<T extends QueryResultRow>(): QueryResult<T> {
    return { rows: [], rowCount: 0, command: 'OK', oid: 0, fields: [] };
  }
  private rows<T extends QueryResultRow>(rows: unknown[]): QueryResult<T> {
    return { rows: rows as T[], rowCount: rows.length, command: 'SELECT', oid: 0, fields: [] };
  }
}

describe('PgBrowserSessionStore — AES-256-GCM custody & fail-closed key policy', () => {
  it('fails closed in pilot, staging, and production when BROWSER_SESSION_ENCRYPTION_KEY is missing', () => {
    for (const mode of ['pilot', 'staging', 'production', 'prod']) {
      expect(() => resolveBrowserSessionEncryptionKey({ DEPLOYMENT_MODE: mode })).toThrow('BROWSER_SESSION_KEY_REQUIRED');
      expect(() => new PgBrowserSessionStore(new FakeBrowserSessionDb() as unknown as PostgresService, { DEPLOYMENT_MODE: mode }))
        .toThrow('BROWSER_SESSION_KEY_REQUIRED');
    }
  });

  it('rejects malformed or wrong-length encryption keys across all environments', () => {
    for (const bad of ['', 'not-base64', Buffer.alloc(16, 1).toString('base64'), Buffer.alloc(64, 1).toString('base64')]) {
      expect(() => parseBrowserSessionEncryptionKey(bad)).toThrow('BROWSER_SESSION_KEY_INVALID');
      expect(() => resolveBrowserSessionEncryptionKey({ DEPLOYMENT_MODE: 'local', BROWSER_SESSION_ENCRYPTION_KEY: bad || 'bad' }))
        .toThrow('BROWSER_SESSION_KEY_INVALID');
    }
    expect(resolveBrowserSessionEncryptionKey({ DEPLOYMENT_MODE: 'local' })).toBeNull();
    expect(resolveBrowserSessionEncryptionKey({ DEPLOYMENT_MODE: 'test' })).toBeNull();
  });

  it('encrypts access tokens, CSRF tokens, and PKCE verifiers at rest with AES-256-GCM and binds AAD', async () => {
    const db = new FakeBrowserSessionDb();
    const store = new PgBrowserSessionStore(db as unknown as PostgresService, {
      DEPLOYMENT_MODE: 'pilot',
      BROWSER_SESSION_ENCRYPTION_KEY: validKey(),
    });
    const now = Date.parse('2026-12-07T00:00:00.000Z');
    const stateDigest = digestOpaque('state-opaque-token-123');
    const bindingDigest = digestOpaque('binding-opaque-token-123');
    const verifier = 'secret-pkce-verifier-value-xyz';

    await store.saveTransaction(
      {
        stateDigest,
        bindingDigest,
        verifier,
        nonce: 'nonce-1',
        workspaceId: 'ws-a',
        returnTo: '/v1/app/#/leads/lead-1%3A2/show?tab=history',
        expiresAt: now + 300_000,
      },
      now,
      200,
    );

    const rawTx = db.transactions.get(stateDigest)!;
    expect(rawTx.verifier_ciphertext.toString('utf8')).not.toContain(verifier);

    const consumed = await store.consumeTransaction(stateDigest, now + 1000);
    expect(consumed?.verifier).toBe(verifier);
    expect(consumed?.returnTo).toBe('/v1/app/#/leads/lead-1%3A2/show?tab=history');
    // One-time consumption
    expect(await store.consumeTransaction(stateDigest, now + 1000)).toBeUndefined();

    const idDigest = digestOpaque('session-opaque-id-123');
    const accessToken = 'eyJhbGciOiJSUzI1NiJ9.super-secret-access-token.sig';
    const csrfToken = 'csrf-secret-value-456';
    await store.saveSession(
      { idDigest, workspaceId: 'ws-a', accessToken, csrfToken, expiresAt: now + 600_000 },
      now,
      1000,
    );

    const rawSession = db.sessions.get(idDigest)!;
    expect(rawSession.encrypted_access_token.toString('utf8')).not.toContain(accessToken);
    expect(rawSession.encrypted_access_token.toString('utf8')).not.toContain(csrfToken);
    expect(rawSession.csrf_digest).toBe(digestOpaque(csrfToken));

    const loaded = await store.getSession(idDigest, now + 1000);
    expect(loaded).toEqual({
      idDigest,
      workspaceId: 'ws-a',
      accessToken,
      csrfToken,
      expiresAt: now + 600_000,
    });

    // Tampering workspace_id breaks AAD authentication
    rawSession.workspace_id = 'ws-evil';
    await expect(store.getSession(idDigest, now + 1000)).rejects.toThrow('SESSION_DECRYPT_FAILED');
    rawSession.workspace_id = 'ws-a';

    // Revocation hides the session
    await store.revokeSession(idDigest, now + 2000);
    expect(await store.getSession(idDigest, now + 2000)).toBeUndefined();
  });

  it('rejects decryption with a different key and enforces maxPending / maxActive limits', async () => {
    const db = new FakeBrowserSessionDb();
    const storeA = new PgBrowserSessionStore(db as unknown as PostgresService, {
      DEPLOYMENT_MODE: 'production',
      BROWSER_SESSION_ENCRYPTION_KEY: validKey(),
    });
    const storeB = new PgBrowserSessionStore(db as unknown as PostgresService, {
      DEPLOYMENT_MODE: 'production',
      BROWSER_SESSION_ENCRYPTION_KEY: validKey(),
    });
    const now = Date.parse('2026-12-07T00:00:00.000Z');
    const idDigest = digestOpaque('sess-1');

    await storeA.saveSession(
      { idDigest, workspaceId: 'ws-a', accessToken: 'tok-1', csrfToken: 'csrf-1', expiresAt: now + 60_000 },
      now,
      1,
    );
    await expect(storeB.getSession(idDigest, now + 1000)).rejects.toThrow('SESSION_DECRYPT_FAILED');
    await expect(
      storeA.saveSession(
        { idDigest: digestOpaque('sess-2'), workspaceId: 'ws-a', accessToken: 'tok-2', csrfToken: 'csrf-2', expiresAt: now + 60_000 },
        now,
        1,
      ),
    ).rejects.toThrow('LOGIN_BUSY');
  });

  it('recovers an encrypted invitation digest in another store instance and consumes it once', async () => {
    const db = new FakeBrowserSessionDb();
    const env = { DEPLOYMENT_MODE: 'pilot', BROWSER_SESSION_ENCRYPTION_KEY: validKey() };
    const started = new PgBrowserSessionStore(db as unknown as PostgresService, env);
    const callback = new PgBrowserSessionStore(db as unknown as PostgresService, env);
    const now = Date.parse('2026-12-07T00:00:00.000Z');
    const transaction = {
      stateDigest: digestOpaque('invitation-state'),
      bindingDigest: digestOpaque('invitation-binding'),
      inviteTokenHash: digestOpaque('example-invitation'),
      verifier: 'fixture-verifier',
      nonce: 'fixture-nonce',
      expiresAt: now + 300_000,
    };
    await started.saveTransaction(transaction, now, 200);
    const raw = db.transactions.get(transaction.stateDigest)!;
    expect(raw.verifier_ciphertext.toString('utf8')).not.toContain(transaction.inviteTokenHash);
    expect(await callback.consumeTransaction(transaction.stateDigest, now + 1000)).toEqual(transaction);
    expect(await callback.consumeTransaction(transaction.stateDigest, now + 1000)).toBeUndefined();
  });
});
