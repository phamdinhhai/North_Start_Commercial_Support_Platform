import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const workspaceId = 'restore-synthetic';
const syntheticToken = (prefix) => prefix + randomBytes(32).toString('base64url');

function check(value, message) {
  if (!value) throw new Error(message);
}

async function expectCode(operation, code) {
  try {
    await operation();
  } catch (error) {
    if (error.code === code) return;
    throw new Error('Unexpected fixture custody failure');
  }
  throw new Error('Expected fixture custody denial: ' + code);
}

function custody(db, database, key, enabled = true) {
  const { PgFixtureCredentialPersistence } = require('../dist/infra/auth/pg-fixture-credential-persistence.js');
  const { TestOnlyProviderCredentialStore } = require('../dist/application/provider-credentials/test-only-credential-store.js');
  const url = new URL(database);
  if (url.hostname === 'localhost') url.hostname = '127.0.0.1';
  if (!url.port) url.port = '5432';
  const persistence = new PgFixtureCredentialPersistence(db, {
    DEPLOYMENT_MODE: 'test',
    PILOT_STORE_MODE: 'postgres',
    DATABASE_URL: url.href,
    EXTERNAL_OAUTH_FIXTURE_ENABLED: enabled ? 'true' : 'false',
    EXTERNAL_OAUTH_FIXTURE_CUSTODY_KEY: key,
  });
  return { persistence, store: new TestOnlyProviderCredentialStore('test', true, persistence) };
}

export async function seedFixtureCredentialArchive(db, database) {
  const { PgMembershipStore } = require('../dist/infra/membership/pg-membership.store.js');
  const { PgSourceIntegrationStore } = require('../dist/infra/source-integration/pg-source-integration.store.js');
  const membership = await new PgMembershipStore(db).grant({
    workspaceId, issuer: 'https://synthetic.invalid', subject: 'restore-custody-admin', baseRole: 'admin',
  });
  const actor = { workspaceId, userId: membership.userId, role: 'admin', isDemo: false };
  const key = randomBytes(32).toString('base64');
  const firstToken = syntheticToken('oauth-fixture-');
  const activeToken = syntheticToken('oauth-fixture-');
  const revokedToken = syntheticToken('oauth-fixture-');
  const refreshToken = syntheticToken('oauth-fixture-refresh-');
  const { store } = custody(db, database, key);

  const configure = async (accountId, token) => {
    const source = await new PgSourceIntegrationStore(db).createConnection(actor, {
      provider: 'pancake', route: 'pancake-synthetic', pageId: accountId,
    });
    return store.configure(actor, {
      workspaceId, connectionId: source.id, provider: source.provider, accountId,
      scopes: ['messages.read'], expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
    }, token, refreshToken);
  };

  const first = await configure('fixture-archive-configured', firstToken);
  const active = await store.refreshOAuth(actor, first.credentialId, first.version, async () => ({
    secret: activeToken, expiresAt: first.expiresAt,
  }));
  const prior = await configure('fixture-archive-revoked', revokedToken);
  const revoked = await store.revoke(actor, prior.credentialId);
  return { actor, key, store, active, revoked, activeToken, refreshToken,
    sensitive: [key, firstToken, activeToken, revokedToken, refreshToken] };
}

export async function verifyFixtureCredentialArchive(db, database, fixture) {
  const { actor, key, active, revoked, activeToken, refreshToken, sensitive } = fixture;
  await expectCode(() => custody(db, database, key, false), 'CREDENTIALS_TEST_ONLY');
  await expectCode(() => custody(db, database), 'OAUTH_CONFIGURATION_INVALID');
  const wrong = custody(db, database, randomBytes(32).toString('base64'));
  await expectCode(() => wrong.persistence.byId(workspaceId, active.credentialId), 'CREDENTIAL_UNAVAILABLE');
  const { store, persistence } = custody(db, database, key);

  const opened = await persistence.byId(workspaceId, active.credentialId);
  check(opened?.secret === activeToken && opened.refreshSecret === refreshToken && opened.version === 2 &&
    opened.state === 'CONFIGURED', 'Restored fixture credential did not authenticate');
  await expectCode(() => store.inspect({ ...actor, workspaceId: 'foreign-restore-workspace' }, active.credentialId), 'CREDENTIAL_NOT_FOUND');
  check(await persistence.byConnection('foreign-restore-workspace', active.connectionId) === undefined,
    'Restored credential crossed workspace boundary');
  const tombstone = await persistence.byId(workspaceId, revoked.credentialId);
  check(tombstone?.state === 'REVOKED' && tombstone.version === revoked.version &&
    tombstone.revokedAt === revoked.revokedAt && !tombstone.secret, 'Restored revocation tombstone changed');
  await expectCode(() => store.issuePrincipal(actor, revoked.credentialId), 'CREDENTIAL_REVOKED');

  const { rows } = await db.query(`SELECT entity_id,event_type,new_value,actor FROM audit_record
    WHERE entity_type='synthetic-provider-credential' ORDER BY timestamp,id`);
  const events = (credentialId) => rows.filter(row => row.entity_id === credentialId);
  check(events(active.credentialId).some(row => row.event_type === 'synthetic.credential.rotated' &&
    row.new_value?.version === 2 && row.actor === actor.userId) &&
    events(revoked.credentialId).some(row => row.event_type === 'synthetic.credential.revoked' &&
      row.new_value?.state === 'REVOKED' && row.actor === actor.userId), 'Restored custody audit history changed');
  const audit = JSON.stringify(rows);
  check(sensitive.every(value => !audit.includes(value)), 'Unexpected plaintext in restored custody audit');

  await db.query('UPDATE synthetic_provider_credential SET version=version+1 WHERE credential_id=$1', [active.credentialId]);
  try {
    await expectCode(() => persistence.byId(workspaceId, active.credentialId), 'CREDENTIAL_UNAVAILABLE');
  } finally {
    await db.query('UPDATE synthetic_provider_credential SET version=$2 WHERE credential_id=$1', [active.credentialId, active.version]);
  }

  // The backup preceded a source revocation. Keep application custody disabled while
  // inspecting the restored data, then revoke all configured grants before handoff.
  const cleared = await store.revoke(actor, active.credentialId);
  check(cleared.state === 'REVOKED' && cleared.version === active.version, 'Restored grant quarantine failed');
  await expectCode(() => store.issuePrincipal(actor, active.credentialId), 'CREDENTIAL_REVOKED');
  await expectCode(() => store.configure(actor, { workspaceId, connectionId: active.connectionId, provider: active.provider,
    accountId: active.accountId, scopes: active.scopes, expiresAt: active.expiresAt },
  syntheticToken('oauth-fixture-')), 'CREDENTIAL_REVOKED');
  const { rows: [remaining] } = await db.query(`SELECT count(*)::int AS n FROM synthetic_provider_credential
    WHERE ciphertext IS NOT NULL OR revoked_at IS NULL OR refresh_lease_id IS NOT NULL`);
  check(remaining.n === 0, 'Restored credential remains usable after quarantine');
  return { configuredCiphertextAuthenticated: true, versionPreserved: true, auditHistoryPreserved: true,
    wrongOrMissingKeyDenied: true, crossWorkspaceDenied: true, tamperedVersionDenied: true,
    revokedTombstonePreserved: true, olderGrantQuarantined: true };
}
