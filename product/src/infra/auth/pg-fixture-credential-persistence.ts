import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import { ProviderCredentialError, type FixtureCredentialEntry, type FixtureCredentialPersistence, type ProviderConnectionIdentity, type ProviderCredentialMetadata } from '../../ports/provider-credentials';
import { SyntheticOAuthError } from '../../ports/synthetic-provider-oauth';
import type { PostgresService, SqlExecutor } from '../postgres/postgres.service';

interface CredentialRow {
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
  ciphertext: Buffer | null;
}

const ACCESS = /^oauth-fixture-[A-Za-z0-9_-]{32,256}$/u;
const REFRESH = /^oauth-fixture-refresh-[A-Za-z0-9_-]{32,256}$/u;
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u;
const ADS_PROVIDERS = new Set<FixtureCredentialEntry['provider']>(['google-ads', 'tiktok-ads', 'meta-ads']);
const ADS_REPORTING_PURPOSE = 'acquisition-reporting';
const isAdsProvider = (provider: FixtureCredentialEntry['provider']): boolean => ADS_PROVIDERS.has(provider);
const unavailable = () => new ProviderCredentialError('CREDENTIAL_UNAVAILABLE', 503);

export class PgFixtureCredentialPersistence implements FixtureCredentialPersistence {
  readonly #key: Buffer;

  constructor(private readonly db: PostgresService, private readonly env: NodeJS.ProcessEnv = process.env) {
    this.guard();
    const encoded = env.EXTERNAL_OAUTH_FIXTURE_CUSTODY_KEY;
    let target: URL;
    try { target = new URL(env.DATABASE_URL ?? 'invalid:'); } catch { throw new SyntheticOAuthError('OAUTH_CONFIGURATION_INVALID', 503); }
    if (env.PILOT_STORE_MODE !== 'postgres' || !['postgres:', 'postgresql:'].includes(target.protocol) ||
        target.hostname !== '127.0.0.1' || !target.port || target.pathname === '/' || target.search || target.hash ||
        !encoded || !/^[A-Za-z0-9+/]{43}=$/u.test(encoded)) throw new SyntheticOAuthError('OAUTH_CONFIGURATION_INVALID', 503);
    this.#key = Buffer.from(encoded, 'base64');
    if (this.#key.length !== 32 || this.#key.toString('base64') !== encoded) throw new SyntheticOAuthError('OAUTH_CONFIGURATION_INVALID', 503);
  }

  byConnection(workspaceId: string, connectionId: string) {
    return this.find(workspaceId, connectionId, 'connection_id');
  }

  byId(workspaceId: string, credentialId: string, includeSecret = true) {
    return this.find(workspaceId, credentialId, 'credential_id', includeSecret);
  }

  async assertActiveConnection(binding: ProviderConnectionIdentity) {
    this.guard();
    await this.db.withTransaction(tx => this.requireSource(tx, binding));
  }

  private async requireSource(tx: SqlExecutor, binding: ProviderConnectionIdentity) {
    if (!UUID.test(binding.connectionId)) throw new ProviderCredentialError('CREDENTIAL_SCOPE_MISMATCH', 403);
    const expectedRoute = isAdsProvider(binding.provider) ? `${binding.provider}-reporting` : `${binding.provider}-synthetic`;
    const source = await tx.query(`SELECT id FROM source_connection WHERE workspace_id=$1 AND id=$2
      AND provider=$3 AND route=$4 AND page_id=$5 AND status='active' FOR SHARE`,
    [binding.workspaceId, binding.connectionId, binding.provider, expectedRoute, binding.accountId]);
    if (!source.rowCount) throw new ProviderCredentialError('CREDENTIAL_SCOPE_MISMATCH', 403);
  }

  private async syncAdsBinding(tx: SqlExecutor, next: FixtureCredentialEntry) {
    if (!isAdsProvider(next.provider) || next.state === 'REVOKED') return;
    if (!next.accountId || next.accountId.length > 256 || !Number.isSafeInteger(next.version) || next.version < 1) {
      throw new ProviderCredentialError('CREDENTIAL_SCOPE_MISMATCH', 403);
    }
    const existing = await tx.query<{ provider: string; purpose: string; advertiser_scope: string; credential_version: number }>(
      `SELECT provider, purpose, advertiser_scope, credential_version
        FROM ads_provider_binding
        WHERE workspace_id=$1 AND connection_id=$2
        FOR UPDATE`,
      [next.workspaceId, next.connectionId],
    );
    const row = existing.rows[0];
    if (!row) {
      const inserted = await tx.query(
        `INSERT INTO ads_provider_binding (workspace_id, connection_id, provider, purpose, advertiser_scope, credential_version)
          VALUES ($1, $2, $3, $4, $5, $6)
          ON CONFLICT (workspace_id, connection_id) DO NOTHING`,
        [next.workspaceId, next.connectionId, next.provider, ADS_REPORTING_PURPOSE, next.accountId, next.version],
      );
      if (inserted.rowCount !== 1) throw new ProviderCredentialError('CREDENTIAL_VERSION_CONFLICT', 409);
      return;
    }
    if (row.provider !== next.provider || row.purpose !== ADS_REPORTING_PURPOSE || row.advertiser_scope !== next.accountId) {
      throw new ProviderCredentialError('CREDENTIAL_SCOPE_MISMATCH', 403);
    }
    if (row.credential_version > next.version) {
      throw new ProviderCredentialError('CREDENTIAL_VERSION_CONFLICT', 409);
    }
    if (row.credential_version < next.version) {
      const updated = await tx.query(
        `UPDATE ads_provider_binding SET credential_version=$6
          WHERE workspace_id=$1 AND connection_id=$2 AND provider=$3 AND purpose=$4
            AND advertiser_scope=$5 AND credential_version=$7`,
        [next.workspaceId, next.connectionId, next.provider, ADS_REPORTING_PURPOSE, next.accountId, next.version, row.credential_version],
      );
      if (updated.rowCount !== 1) throw new ProviderCredentialError('CREDENTIAL_VERSION_CONFLICT', 409);
    }
  }

  private async find(workspaceId: string, id: string, column: 'connection_id' | 'credential_id', includeSecret = true): Promise<FixtureCredentialEntry | undefined> {
    this.guard();
    if (!UUID.test(id)) return undefined;
    const { rows: [row] } = await this.db.query<CredentialRow>(
      `SELECT * FROM synthetic_provider_credential WHERE workspace_id=$1 AND ${column}=$2`, [workspaceId, id],
    );
    if (!row) return undefined;
    const metadata = this.metadata(row);
    return { ...metadata, ...(includeSecret && row.ciphertext ? this.open(metadata, row.ciphertext) : { secret: '' }) };
  }

  private metadata(row: CredentialRow): ProviderCredentialMetadata {
    return {
      workspaceId: row.workspace_id, connectionId: row.connection_id, credentialId: row.credential_id,
      provider: row.provider, accountId: row.account_id, scopes: row.scopes, version: row.version,
      mode: 'TEST_ONLY', state: row.revoked_at ? 'REVOKED' : 'CONFIGURED',
      expiresAt: row.expires_at.toISOString(), rotatedAt: row.rotated_at.toISOString(), revokedAt: row.revoked_at?.toISOString() ?? null,
    };
  }

  async save(actor: AuthContext, next: FixtureCredentialEntry, previous: ProviderCredentialMetadata | undefined,
    action: 'configured' | 'rotated' | 'revoked', refreshLease?: string) {
    this.guard();
    if (actor.workspaceId !== next.workspaceId || actor.role !== 'admin' || actor.isDemo) throw new ProviderCredentialError('FORBIDDEN', 403);
    const sealed = next.state === 'REVOKED' ? null : this.seal(next);
    await this.db.withTransaction(async tx => {
      await this.requireActor(tx, actor);
      if (sealed) await this.requireSource(tx, next);
      const values = [next.workspaceId, next.connectionId, next.credentialId, next.provider, next.accountId,
        next.scopes, next.version, next.expiresAt, next.rotatedAt, next.revokedAt, sealed];
      const result = previous
        ? await tx.query(`UPDATE synthetic_provider_credential SET scopes=$6, version=$7, expires_at=$8,
          rotated_at=$9, revoked_at=$10, ciphertext=$11, refresh_lease_id=NULL, refresh_lease_until=NULL
          WHERE workspace_id=$1 AND connection_id=$2 AND credential_id=$3
          AND provider=$4 AND account_id=$5 AND version=$12 AND (revoked_at IS NOT NULL)=$13::boolean
          AND ($14::uuid IS NULL OR (refresh_lease_id=$14 AND refresh_lease_until>clock_timestamp()))`,
        [...values, previous.version, previous.revokedAt !== null, refreshLease ?? null])
        : await tx.query(`INSERT INTO synthetic_provider_credential (workspace_id,connection_id,credential_id,
          provider,account_id,scopes,version,expires_at,rotated_at,revoked_at,ciphertext)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT (workspace_id,connection_id) DO NOTHING`, values);
      if (!result.rowCount) {
        const current = await tx.query<{ revoked_at: Date | null }>(
          'SELECT revoked_at FROM synthetic_provider_credential WHERE workspace_id=$1 AND connection_id=$2',
          [next.workspaceId, next.connectionId],
        );
        if (current.rows[0]?.revoked_at) throw new ProviderCredentialError('CREDENTIAL_REVOKED', 403);
        throw new ProviderCredentialError('CREDENTIAL_VERSION_CONFLICT', 409);
      }
      if (sealed) await this.syncAdsBinding(tx, next);
      await this.audit(tx, actor, next, action);
    });
  }

  async reserveRefresh(credential: ProviderCredentialMetadata, leaseId: string) {
    this.guard();
    const saved = await this.db.query(`UPDATE synthetic_provider_credential SET refresh_lease_id=$4,
      refresh_lease_until=clock_timestamp()+interval '30 seconds'
      WHERE workspace_id=$1 AND credential_id=$2 AND version=$3 AND revoked_at IS NULL
      AND (refresh_lease_id IS NULL OR refresh_lease_until<=clock_timestamp())`,
    [credential.workspaceId, credential.credentialId, credential.version, leaseId]);
    return saved.rowCount === 1;
  }

  async releaseRefresh(credential: ProviderCredentialMetadata, leaseId: string) {
    this.guard();
    await this.db.query(`UPDATE synthetic_provider_credential SET refresh_lease_id=NULL, refresh_lease_until=NULL
      WHERE workspace_id=$1 AND credential_id=$2 AND refresh_lease_id=$3`,
    [credential.workspaceId, credential.credentialId, leaseId]);
  }

  async revoke(actor: AuthContext, credentialId: string): Promise<ProviderCredentialMetadata> {
    this.guard();
    if (!UUID.test(credentialId)) throw new ProviderCredentialError('CREDENTIAL_NOT_FOUND', 404);
    return this.db.withTransaction(async tx => {
      await this.requireActor(tx, actor);
      const result = await tx.query<CredentialRow>(`UPDATE synthetic_provider_credential SET revoked_at=clock_timestamp(),
        ciphertext=NULL, refresh_lease_id=NULL, refresh_lease_until=NULL
        WHERE workspace_id=$1 AND credential_id=$2 AND revoked_at IS NULL RETURNING *`,
      [actor.workspaceId, credentialId]);
      const row = result.rows[0];
      if (row) {
        const metadata = this.metadata(row);
        await this.audit(tx, actor, metadata, 'revoked');
        return metadata;
      }
      const { rows: [existing] } = await tx.query<CredentialRow>(
        'SELECT * FROM synthetic_provider_credential WHERE workspace_id=$1 AND credential_id=$2 AND revoked_at IS NOT NULL FOR SHARE',
        [actor.workspaceId, credentialId],
      );
      if (!existing) throw new ProviderCredentialError('CREDENTIAL_NOT_FOUND', 404);
      return this.metadata(existing);
    });
  }

  private async requireActor(tx: SqlExecutor, actor: AuthContext) {
    if (actor.role !== 'admin' || actor.isDemo) throw new ProviderCredentialError('FORBIDDEN', 403);
    const member = await tx.query(`SELECT m.id FROM memberships m JOIN platform_user u ON u.id=m.user_id
      WHERE m.workspace_id=$1 AND m.user_id::text=$2 AND m.base_role='admin' AND m.status='active'
      AND m.revoked_at IS NULL AND u.status='active' FOR SHARE OF m,u`, [actor.workspaceId, actor.userId]);
    if (!member.rowCount) throw new ProviderCredentialError('FORBIDDEN', 403);
  }

  private async audit(tx: SqlExecutor, actor: AuthContext, meta: ProviderCredentialMetadata, action: string) {
    const detail = { state: meta.state, connectionId: meta.connectionId, version: meta.version };
    await tx.query(`INSERT INTO audit_record (entity_type,entity_id,workspace_id,actor,new_value,event_type)
      VALUES ('synthetic-provider-credential',$1,$2,$3,$4::jsonb,$5)`, [
      meta.credentialId, meta.workspaceId, actor.userId, JSON.stringify(detail), `synthetic.credential.${action}`,
    ]);
  }

  private aad(metadata: ProviderCredentialMetadata): Buffer {
    return Buffer.from(JSON.stringify(['synthetic-provider-credential/v1', metadata.workspaceId,
      metadata.connectionId, metadata.credentialId, metadata.provider, metadata.accountId,
      metadata.version, metadata.scopes, metadata.expiresAt]));
  }

  private seal(entry: FixtureCredentialEntry): Buffer {
    if (!ACCESS.test(entry.secret) || REFRESH.test(entry.secret) ||
        (entry.refreshSecret !== undefined && !REFRESH.test(entry.refreshSecret))) throw unavailable();
    const nonce = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.#key, nonce);
    cipher.setAAD(this.aad(entry));
    const body = Buffer.concat([cipher.update(JSON.stringify([entry.secret, entry.refreshSecret ?? null])), cipher.final()]);
    return Buffer.concat([nonce, cipher.getAuthTag(), body]);
  }

  private open(metadata: ProviderCredentialMetadata, sealed: Buffer): Pick<FixtureCredentialEntry, 'secret' | 'refreshSecret'> {
    try {
      const decipher = createDecipheriv('aes-256-gcm', this.#key, sealed.subarray(0, 12));
      decipher.setAAD(this.aad(metadata));
      decipher.setAuthTag(sealed.subarray(12, 28));
      const [secret, refreshSecret] = JSON.parse(Buffer.concat([decipher.update(sealed.subarray(28)), decipher.final()]).toString('utf8'));
      if (typeof secret !== 'string' || !ACCESS.test(secret) || REFRESH.test(secret) ||
          (refreshSecret !== null && (typeof refreshSecret !== 'string' || !REFRESH.test(refreshSecret)))) throw unavailable();
      return { secret, refreshSecret: refreshSecret ?? undefined };
    } catch {
      throw unavailable();
    }
  }

  private guard() {
    if (this.env.EXTERNAL_OAUTH_FIXTURE_ENABLED !== 'true' || !['local', 'test'].includes(this.env.DEPLOYMENT_MODE ?? '') ||
        ['DEPLOYMENT_MODE', 'APP_MODE', 'NODE_ENV'].some(key => ['production', 'prod', 'pilot'].includes((process.env[key] ?? '').trim().toLowerCase()))) {
      throw new ProviderCredentialError('CREDENTIALS_TEST_ONLY', 503);
    }
  }
}
