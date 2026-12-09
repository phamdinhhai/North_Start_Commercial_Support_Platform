import { randomBytes, randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { QueryResult, QueryResultRow } from 'pg';
import type { AuthContext } from '../../ports/auth';
import type { FixtureCredentialEntry, ProviderConnectionIdentity } from '../../ports/provider-credentials';
import { ProviderCredentialError } from '../../ports/provider-credentials';
import type { PostgresService, SqlExecutor } from '../postgres/postgres.service';
import { PgFixtureCredentialPersistence } from './pg-fixture-credential-persistence';

interface SourceConnectionRow {
  id: string;
  workspace_id: string;
  provider: string;
  route: string;
  page_id: string;
  status: 'active' | 'revoked';
}

interface CredentialDbRow {
  workspace_id: string;
  connection_id: string;
  credential_id: string;
  provider: FixtureCredentialEntry['provider'];
  account_id: string;
  scopes: string[];
  version: number;
  expires_at: Date;
  rotated_at: Date;
  revoked_at: Date | null;
  refresh_lease_id: string | null;
  refresh_lease_until: Date | null;
  ciphertext: Buffer | null;
}

interface AdsBindingRow {
  workspace_id: string;
  connection_id: string;
  provider: string;
  purpose: string;
  advertiser_scope: string;
  credential_version: number;
}

interface AuditRow {
  entity_type: string;
  entity_id: string;
  workspace_id: string;
  actor: string;
  new_value: Record<string, unknown>;
  event_type: string;
}

function makeResult<T extends QueryResultRow>(rows: unknown[], rowCount = rows.length): QueryResult<T> {
  return { rows: rows as T[], rowCount, command: 'SELECT', oid: 0, fields: [] };
}

function createFakeCustodyDb() {
  const admins = new Set<string>();
  const sources: SourceConnectionRow[] = [];
  const credentials: CredentialDbRow[] = [];
  const bindings: AdsBindingRow[] = [];
  const audits: AuditRow[] = [];
  const executedSql: string[] = [];
  let failNextBindingInsert = false;

  const execute = async <T extends QueryResultRow>(sql: string, params: unknown[] = []): Promise<QueryResult<T>> => {
    executedSql.push(sql);

    if (sql.includes('FROM memberships m JOIN platform_user u')) {
      const key = `${String(params[0])}:${String(params[1])}`;
      return makeResult<T>(admins.has(key) ? [{ id: 'member-1' }] : []);
    }

    if (sql.includes('SELECT id FROM source_connection')) {
      const [ws, id, provider, route, pageId] = params;
      const found = sources.find(
        row => row.workspace_id === ws && row.id === id && row.provider === provider && row.route === route
          && row.page_id === pageId && row.status === 'active',
      );
      return makeResult<T>(found ? [{ id: found.id }] : []);
    }

    if (sql.includes('SELECT * FROM synthetic_provider_credential')) {
      const [ws, id] = params;
      const byConnection = sql.includes('connection_id=$2');
      const revokedOnly = sql.includes('revoked_at IS NOT NULL');
      const found = credentials.find(
        row => row.workspace_id === ws
          && (byConnection ? row.connection_id === id : row.credential_id === id)
          && (!revokedOnly || row.revoked_at !== null),
      );
      return makeResult<T>(found ? [{ ...found, scopes: [...found.scopes] }] : []);
    }

    if (sql.includes('SELECT revoked_at FROM synthetic_provider_credential')) {
      const [ws, connId] = params;
      const found = credentials.find(row => row.workspace_id === ws && row.connection_id === connId);
      return makeResult<T>(found ? [{ revoked_at: found.revoked_at }] : []);
    }

    if (sql.includes('INSERT INTO synthetic_provider_credential')) {
      const [ws, connId, credId, provider, accountId, scopes, version, expiresAt, rotatedAt, revokedAt, ciphertext] = params;
      if (credentials.some(row => row.workspace_id === ws && row.connection_id === connId)) {
        return makeResult<T>([], 0);
      }
      credentials.push({
        workspace_id: String(ws),
        connection_id: String(connId),
        credential_id: String(credId),
        provider: provider as FixtureCredentialEntry['provider'],
        account_id: String(accountId),
        scopes: [...(scopes as string[])],
        version: Number(version),
        expires_at: new Date(String(expiresAt)),
        rotated_at: new Date(String(rotatedAt)),
        revoked_at: revokedAt ? new Date(String(revokedAt)) : null,
        refresh_lease_id: null,
        refresh_lease_until: null,
        ciphertext: (ciphertext as Buffer | null) ? Buffer.from(ciphertext as Buffer) : null,
      });
      return makeResult<T>([], 1);
    }

    if (sql.includes('UPDATE synthetic_provider_credential SET scopes=$6')) {
      const [ws, connId, credId, provider, accountId, scopes, version, expiresAt, rotatedAt, revokedAt, ciphertext, prevVer, prevRevoked, lease] = params;
      const row = credentials.find(
        c => c.workspace_id === ws && c.connection_id === connId && c.credential_id === credId
          && c.provider === provider && c.account_id === accountId && c.version === Number(prevVer)
          && (c.revoked_at !== null) === Boolean(prevRevoked)
          && (lease === null || (c.refresh_lease_id === lease && c.refresh_lease_until !== null && c.refresh_lease_until.getTime() > Date.now())),
      );
      if (!row) return makeResult<T>([], 0);
      row.scopes = [...(scopes as string[])];
      row.version = Number(version);
      row.expires_at = new Date(String(expiresAt));
      row.rotated_at = new Date(String(rotatedAt));
      row.revoked_at = revokedAt ? new Date(String(revokedAt)) : null;
      row.ciphertext = (ciphertext as Buffer | null) ? Buffer.from(ciphertext as Buffer) : null;
      row.refresh_lease_id = null;
      row.refresh_lease_until = null;
      return makeResult<T>([], 1);
    }

    if (sql.includes('UPDATE synthetic_provider_credential SET refresh_lease_id=$4')) {
      const [ws, credId, version, leaseId] = params;
      const row = credentials.find(
        c => c.workspace_id === ws && c.credential_id === credId && c.version === Number(version) && c.revoked_at === null
          && (c.refresh_lease_id === null || (c.refresh_lease_until !== null && c.refresh_lease_until.getTime() <= Date.now())),
      );
      if (!row) return makeResult<T>([], 0);
      row.refresh_lease_id = String(leaseId);
      row.refresh_lease_until = new Date(Date.now() + 30_000);
      return makeResult<T>([], 1);
    }

    if (sql.includes('UPDATE synthetic_provider_credential SET refresh_lease_id=NULL, refresh_lease_until=NULL')) {
      const [ws, credId, leaseId] = params;
      const row = credentials.find(c => c.workspace_id === ws && c.credential_id === credId && c.refresh_lease_id === leaseId);
      if (row) {
        row.refresh_lease_id = null;
        row.refresh_lease_until = null;
      }
      return makeResult<T>([], row ? 1 : 0);
    }

    if (sql.includes('UPDATE synthetic_provider_credential SET revoked_at=clock_timestamp()')) {
      const [ws, credId] = params;
      const row = credentials.find(c => c.workspace_id === ws && c.credential_id === credId && c.revoked_at === null);
      if (!row) return makeResult<T>([], 0);
      row.revoked_at = new Date();
      row.ciphertext = null;
      row.refresh_lease_id = null;
      row.refresh_lease_until = null;
      return makeResult<T>([{ ...row, scopes: [...row.scopes] }], 1);
    }

    if (sql.includes('FROM ads_provider_binding')) {
      const [ws, connId] = params;
      const row = bindings.find(b => b.workspace_id === ws && b.connection_id === connId);
      return makeResult<T>(row ? [{ ...row }] : []);
    }

    if (sql.includes('INSERT INTO ads_provider_binding')) {
      if (failNextBindingInsert) {
        failNextBindingInsert = false;
        return makeResult<T>([], 0);
      }
      const [ws, connId, provider, purpose, advertiserScope, version] = params;
      if (bindings.some(b => b.workspace_id === ws && b.connection_id === connId)) {
        return makeResult<T>([], 0);
      }
      bindings.push({
        workspace_id: String(ws),
        connection_id: String(connId),
        provider: String(provider),
        purpose: String(purpose),
        advertiser_scope: String(advertiserScope),
        credential_version: Number(version),
      });
      return makeResult<T>([], 1);
    }

    if (sql.includes('UPDATE ads_provider_binding SET credential_version=$6')) {
      const [ws, connId, provider, purpose, advertiserScope, nextVer, prevVer] = params;
      const row = bindings.find(
        b => b.workspace_id === ws && b.connection_id === connId && b.provider === provider
          && b.purpose === purpose && b.advertiser_scope === advertiserScope && b.credential_version === Number(prevVer),
      );
      if (!row) return makeResult<T>([], 0);
      row.credential_version = Number(nextVer);
      return makeResult<T>([], 1);
    }

    if (sql.includes('INSERT INTO audit_record')) {
      const [entityId, ws, actor, detailJson, eventType] = params;
      audits.push({
        entity_type: 'synthetic-provider-credential',
        entity_id: String(entityId),
        workspace_id: String(ws),
        actor: String(actor),
        new_value: JSON.parse(String(detailJson)),
        event_type: String(eventType),
      });
      return makeResult<T>([], 1);
    }

    throw new Error(`Unexpected SQL in fake custody DB: ${sql}`);
  };

  const tx: SqlExecutor = {
    query: vi.fn((sql: string, params?: unknown[]) => execute(sql, params)) as unknown as SqlExecutor['query'],
  };

  const db = {
    query: vi.fn((sql: string, params?: unknown[]) => execute(sql, params)),
    withTransaction: vi.fn(async <T>(fn: (executor: SqlExecutor) => Promise<T>) => {
      const snapCreds = credentials.map(c => ({ ...c, scopes: [...c.scopes], ciphertext: c.ciphertext ? Buffer.from(c.ciphertext) : null }));
      const snapBindings = bindings.map(b => ({ ...b }));
      const snapAudits = audits.map(a => ({ ...a, new_value: structuredClone(a.new_value) }));
      try {
        return await fn(tx);
      } catch (error) {
        credentials.splice(0, credentials.length, ...snapCreds);
        bindings.splice(0, bindings.length, ...snapBindings);
        audits.splice(0, audits.length, ...snapAudits);
        throw error;
      }
    }),
  } as unknown as PostgresService;

  const env: NodeJS.ProcessEnv = {
    DEPLOYMENT_MODE: 'test',
    PILOT_STORE_MODE: 'postgres',
    DATABASE_URL: 'postgres://postgres:postgres@127.0.0.1:5432/test',
    EXTERNAL_OAUTH_FIXTURE_ENABLED: 'true',
    EXTERNAL_OAUTH_FIXTURE_CUSTODY_KEY: randomBytes(32).toString('base64'),
  };

  return {
    db,
    env,
    admins,
    sources,
    credentials,
    bindings,
    audits,
    executedSql,
    persistence: new PgFixtureCredentialPersistence(db, env),
    setFailNextBindingInsert: (value: boolean) => { failNextBindingInsert = value; },
  };
}

const token = (suffix: string) => `oauth-fixture-${suffix}${'a'.repeat(40)}`;
const refresh = (suffix: string) => `oauth-fixture-refresh-${suffix}${'r'.repeat(40)}`;

describe('PgFixtureCredentialPersistence atomic Ads provider binding lifecycle', () => {
  it.each([
    { provider: 'google-ads' as const, route: 'google-ads-reporting', accountId: '1234567890', scope: 'ads.reporting.read' },
    { provider: 'tiktok-ads' as const, route: 'tiktok-ads-reporting', accountId: '1900000000000123456', scope: 'ads.reporting.read' },
    { provider: 'meta-ads' as const, route: 'meta-ads-reporting', accountId: 'act_1234567890', scope: 'ads_read' },
  ])('creates and rotates ads_provider_binding atomically for $provider and keeps binding intact on revoke and reconnect', async ({ provider, route, accountId, scope }) => {
    const fake = createFakeCustodyDb();
    const workspaceId = `ws-${provider}`;
    const connectionId = randomUUID();
    const credentialId = randomUUID();
    const actor: AuthContext = { workspaceId, userId: 'admin-1', role: 'admin', isDemo: false };
    fake.admins.add(`${workspaceId}:${actor.userId}`);
    fake.sources.push({ id: connectionId, workspace_id: workspaceId, provider, route, page_id: accountId, status: 'active' });

    const now = '2026-12-06T00:00:00.000Z';
    const expiresAt = '2099-01-01T00:00:00.000Z';
    const v1: FixtureCredentialEntry = {
      workspaceId, connectionId, credentialId, provider, accountId, scopes: [scope],
      mode: 'TEST_ONLY', state: 'CONFIGURED', version: 1, expiresAt, rotatedAt: now, revokedAt: null,
      secret: token('v1'), refreshSecret: refresh('v1'),
    };

    await fake.persistence.save(actor, v1, undefined, 'configured');
    expect(fake.bindings).toEqual([{
      workspace_id: workspaceId,
      connection_id: connectionId,
      provider,
      purpose: 'acquisition-reporting',
      advertiser_scope: accountId,
      credential_version: 1,
    }]);

    // Rotate / refresh from v1 -> v2 advances ads_provider_binding atomically in the same transaction.
    const leaseId = randomUUID();
    expect(await fake.persistence.reserveRefresh(v1, leaseId)).toBe(true);
    const v2: FixtureCredentialEntry = { ...v1, version: 2, secret: token('v2'), refreshSecret: refresh('v2') };
    await fake.persistence.save(actor, v2, v1, 'rotated', leaseId);
    expect(fake.bindings).toEqual([{
      workspace_id: workspaceId,
      connection_id: connectionId,
      provider,
      purpose: 'acquisition-reporting',
      advertiser_scope: accountId,
      credential_version: 2,
    }]);

    // Revocation clears ciphertext and sets revoked_at; binding remains pinned at v2.
    const revoked = await fake.persistence.revoke(actor, credentialId);
    expect(revoked.state).toBe('REVOKED');
    expect(fake.bindings[0].credential_version).toBe(2);

    // Reconnect after revocation advances credential and binding together to v3.
    const v3: FixtureCredentialEntry = {
      ...v2, version: 3, state: 'CONFIGURED', revokedAt: null, secret: token('v3'), refreshSecret: refresh('v3'),
    };
    await fake.persistence.save(actor, v3, revoked, 'configured');
    expect(fake.bindings[0]).toEqual({
      workspace_id: workspaceId,
      connection_id: connectionId,
      provider,
      purpose: 'acquisition-reporting',
      advertiser_scope: accountId,
      credential_version: 3,
    });
  });

  it('does not create ads_provider_binding rows for non-Ads providers (pancake, meta-page)', async () => {
    const fake = createFakeCustodyDb();
    const workspaceId = 'ws-non-ads';
    const actor: AuthContext = { workspaceId, userId: 'admin-1', role: 'admin', isDemo: false };
    fake.admins.add(`${workspaceId}:${actor.userId}`);

    for (const item of [
      { provider: 'pancake' as const, route: 'pancake-synthetic', accountId: 'page-1', scope: 'messages.read' },
      { provider: 'meta-page' as const, route: 'meta-page-synthetic', accountId: '81920', scope: 'pages_messaging' },
    ]) {
      const connectionId = randomUUID();
      fake.sources.push({ id: connectionId, workspace_id: workspaceId, provider: item.provider, route: item.route, page_id: item.accountId, status: 'active' });
      const entry: FixtureCredentialEntry = {
        workspaceId, connectionId, credentialId: randomUUID(), provider: item.provider, accountId: item.accountId,
        scopes: [item.scope], mode: 'TEST_ONLY', state: 'CONFIGURED', version: 1,
        expiresAt: '2099-01-01T00:00:00.000Z', rotatedAt: '2026-12-06T00:00:00.000Z', revokedAt: null,
        secret: token(item.provider),
      };
      await fake.persistence.save(actor, entry, undefined, 'configured');
    }

    expect(fake.bindings).toEqual([]);
  });

  it('fails closed when an Ads source_connection does not have the reporting route', async () => {
    const fake = createFakeCustodyDb();
    const workspaceId = 'ws-route-mismatch';
    const connectionId = randomUUID();
    const actor: AuthContext = { workspaceId, userId: 'admin-1', role: 'admin', isDemo: false };
    fake.admins.add(`${workspaceId}:${actor.userId}`);
    // Route is synthetic instead of reporting -> must fail closed on both assertActiveConnection and save.
    fake.sources.push({
      id: connectionId, workspace_id: workspaceId, provider: 'google-ads',
      route: 'google-ads-synthetic', page_id: '1234567890', status: 'active',
    });

    const identity: ProviderConnectionIdentity = {
      workspaceId, connectionId, provider: 'google-ads', accountId: '1234567890', scopes: ['ads.reporting.read'],
    };
    await expect(fake.persistence.assertActiveConnection(identity)).rejects.toThrowError(
      new ProviderCredentialError('CREDENTIAL_SCOPE_MISMATCH', 403),
    );

    const entry: FixtureCredentialEntry = {
      ...identity, credentialId: randomUUID(), mode: 'TEST_ONLY', state: 'CONFIGURED', version: 1,
      expiresAt: '2099-01-01T00:00:00.000Z', rotatedAt: '2026-12-06T00:00:00.000Z', revokedAt: null,
      secret: token('badroute'),
    };
    await expect(fake.persistence.save(actor, entry, undefined, 'configured')).rejects.toThrowError(
      new ProviderCredentialError('CREDENTIAL_SCOPE_MISMATCH', 403),
    );
    expect(fake.credentials).toHaveLength(0);
    expect(fake.bindings).toHaveLength(0);
  });

  it('rolls back credential mutation atomically if existing ads_provider_binding has mismatched scope, provider, purpose, or ahead version', async () => {
    const fake = createFakeCustodyDb();
    const workspaceId = 'ws-conflict';
    const actor: AuthContext = { workspaceId, userId: 'admin-1', role: 'admin', isDemo: false };
    fake.admins.add(`${workspaceId}:${actor.userId}`);

    const makeScenario = (drift: Partial<AdsBindingRow>) => {
      const connectionId = randomUUID();
      fake.sources.push({
        id: connectionId, workspace_id: workspaceId, provider: 'meta-ads',
        route: 'meta-ads-reporting', page_id: 'act_111', status: 'active',
      });
      fake.bindings.push({
        workspace_id: workspaceId, connection_id: connectionId, provider: 'meta-ads',
        purpose: 'acquisition-reporting', advertiser_scope: 'act_111', credential_version: 1,
        ...drift,
      });
      return {
        workspaceId, connectionId, credentialId: randomUUID(), provider: 'meta-ads' as const,
        accountId: 'act_111', scopes: ['ads_read'], mode: 'TEST_ONLY' as const, state: 'CONFIGURED' as const,
        version: 1, expiresAt: '2099-01-01T00:00:00.000Z', rotatedAt: '2026-12-06T00:00:00.000Z', revokedAt: null,
        secret: token('drift'),
      };
    };

    await expect(fake.persistence.save(actor, makeScenario({ advertiser_scope: 'act_999' }), undefined, 'configured'))
      .rejects.toMatchObject({ code: 'CREDENTIAL_SCOPE_MISMATCH', status: 403 });
    await expect(fake.persistence.save(actor, makeScenario({ provider: 'google-ads' }), undefined, 'configured'))
      .rejects.toMatchObject({ code: 'CREDENTIAL_SCOPE_MISMATCH', status: 403 });
    await expect(fake.persistence.save(actor, makeScenario({ purpose: 'other-purpose' }), undefined, 'configured'))
      .rejects.toMatchObject({ code: 'CREDENTIAL_SCOPE_MISMATCH', status: 403 });
    await expect(fake.persistence.save(actor, makeScenario({ credential_version: 2 }), undefined, 'configured'))
      .rejects.toMatchObject({ code: 'CREDENTIAL_VERSION_CONFLICT', status: 409 });

    // Every failed save rolled back synthetic_provider_credential and audit_record completely.
    expect(fake.credentials).toHaveLength(0);
    expect(fake.audits).toHaveLength(0);
  });

  it('rolls back credential insert if concurrent binding insert conflicts', async () => {
    const fake = createFakeCustodyDb();
    const workspaceId = 'ws-race';
    const connectionId = randomUUID();
    const actor: AuthContext = { workspaceId, userId: 'admin-1', role: 'admin', isDemo: false };
    fake.admins.add(`${workspaceId}:${actor.userId}`);
    fake.sources.push({
      id: connectionId, workspace_id: workspaceId, provider: 'tiktok-ads',
      route: 'tiktok-ads-reporting', page_id: '1900000000000123456', status: 'active',
    });
    fake.setFailNextBindingInsert(true);

    const entry: FixtureCredentialEntry = {
      workspaceId, connectionId, credentialId: randomUUID(), provider: 'tiktok-ads',
      accountId: '1900000000000123456', scopes: ['ads.reporting.read'], mode: 'TEST_ONLY', state: 'CONFIGURED',
      version: 1, expiresAt: '2099-01-01T00:00:00.000Z', rotatedAt: '2026-12-06T00:00:00.000Z', revokedAt: null,
      secret: token('race'),
    };
    await expect(fake.persistence.save(actor, entry, undefined, 'configured'))
      .rejects.toMatchObject({ code: 'CREDENTIAL_VERSION_CONFLICT', status: 409 });
    expect(fake.credentials).toHaveLength(0);
    expect(fake.bindings).toHaveLength(0);
    expect(fake.audits).toHaveLength(0);
  });
});
