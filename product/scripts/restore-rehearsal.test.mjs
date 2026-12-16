import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';
import {
  RESEARCH_CAPTURE_SCOPE,
  RESTORE_TABLES,
  buildAttentionRestoreObservation,
  seedAttentionFixtures,
  seedDistributionFixtures,
  seedOperationalRestoreFixtures,
  seedAndVerifyOperationalRestoreFixtures,
  seedResearchCaptureFixtures,
  validateRestoreTarget,
  verifyOperationalRestoreFixtures,
  verifyRestoredAttention,
  verifyRestoredDistribution,
  verifyRestoredResearchCapture,
} from './restore-rehearsal.mjs';

const require = createRequire(import.meta.url);

describe('restore-rehearsal migration 024 safeguards', () => {
  it('includes all migration 024 research capture and 025/026 attention tables in RESTORE_TABLES', () => {
    for (const table of [
      'research_capture_receipt',
      'research_capture_audit',
      'research_capture_failure',
      'attention_obligation',
      'attention_event',
      'attention_command',
      'attention_sla_policy_revision',
      'attention_sla_policy',
    ]) {
      assert.ok(RESTORE_TABLES.includes(table), `Missing ${table} in RESTORE_TABLES`);
    }
    assert.equal(typeof seedAttentionFixtures, 'function');
    assert.equal(typeof verifyRestoredAttention, 'function');
  });

  it('refuses non-local, missing, query-overridden, or DATABASE_URL-polluted targets', () => {
    assert.throws(() => validateRestoreTarget({}), /TEST_DATABASE_URL/);
    assert.throws(() => validateRestoreTarget({ TEST_DATABASE_URL: 'postgresql://db.example/north_start_ci' }), /TEST_DATABASE_URL/);
    assert.throws(() => validateRestoreTarget({ TEST_DATABASE_URL: 'postgresql://127.0.0.1:55432/prod_db' }), /TEST_DATABASE_URL/);
    assert.throws(() => validateRestoreTarget({
      TEST_DATABASE_URL: 'postgresql://127.0.0.1:55432/north_start_ci',
      DATABASE_URL: 'postgresql://127.0.0.1:55432/other',
    }), /TEST_DATABASE_URL/);
    assert.throws(() => validateRestoreTarget({
      TEST_DATABASE_URL: 'postgresql://127.0.0.1:55432/north_start_ci?sslmode=disable',
    }), /TEST_DATABASE_URL/);
    const ok = validateRestoreTarget({ TEST_DATABASE_URL: 'postgresql://127.0.0.1:55432/north_start_ci' });
    assert.equal(ok.pathname, '/north_start_ci');
  });

  it('seeds and verifies migration 024 encrypted receipt, trigger guards, and quarantined purge on isolated PostgreSQL', async (t) => {
    const dbUrl = process.env.TEST_DATABASE_URL;
    if (!dbUrl) {
      t.skip('TEST_DATABASE_URL not set');
      return;
    }
    const { PostgresService } = require('../dist/infra/postgres/postgres.service.js');
    const { Migrator, loadMigrations } = require('../dist/infra/postgres/migrator.js');
    const { configuredContentDigester } = require('../dist/infra/crypto/configured-content-digester.js');
    const { configuredResearchCipher } = require('../dist/infra/crypto/configured-research-cipher.js');

    const schema = `restore_024_test_${randomUUID().replaceAll('-', '')}`;
    const bootstrap = new PostgresService({ connectionString: dbUrl });
    try {
      await bootstrap.query(`CREATE SCHEMA ${schema}`);
    } finally {
      await bootstrap.onModuleDestroy();
    }

    const db = new PostgresService({ connectionString: dbUrl, options: `-c search_path=${schema}` });
    try {
      await new Migrator(db, loadMigrations()).up();
      await db.query('INSERT INTO workspace(id, name) VALUES ($1, $2)', [RESEARCH_CAPTURE_SCOPE.workspaceId, 'Restore 024 unit test']);

      const digestKeysJson = JSON.stringify([
        { workspaceId: RESEARCH_CAPTURE_SCOPE.workspaceId, activeKid: 'test-dig-v1', keys: [{ kid: 'test-dig-v1', secretBase64: randomBytes(32).toString('base64') }] },
      ]);
      const encryptionKeysJson = JSON.stringify([
        { workspaceId: RESEARCH_CAPTURE_SCOPE.workspaceId, activeKid: 'test-enc-v1', keys: [{ kid: 'test-enc-v1', secretBase64: randomBytes(32).toString('base64') }] },
      ]);
      const digester = configuredContentDigester({ CONTENT_DIGEST_KEYS_JSON: digestKeysJson });
      const cipher = configuredResearchCipher({
        CONTENT_DIGEST_KEYS_JSON: digestKeysJson,
        RESEARCH_CAPTURE_ENCRYPTION_KEYS_JSON: encryptionKeysJson,
      });

      const fixture = await seedResearchCaptureFixtures(db, { digester, cipher });
      const result = await verifyRestoredResearchCapture(db, { digester, cipher, ...fixture });

      assert.deepEqual(result, {
        liveDecrypted: true,
        expiredReadDenied: true,
        triggersEnforced: true,
        purgedCount: 1,
        remainingExpiredCount: 0,
      });

      // Confirm live receipt survived quarantine purge while expired receipt was removed.
      const remaining = await db.query('SELECT receipt_id FROM research_capture_receipt WHERE workspace_id = $1', [RESEARCH_CAPTURE_SCOPE.workspaceId]);
      assert.deepEqual(remaining.rows.map((r) => r.receipt_id), ['restore-research-live']);
    } finally {
      await db.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      await db.onModuleDestroy();
    }
  });

  it('builds a synthetic attention restore observation with valid native conversationId and ConversationRef fields', () => {
    const { decodeMetaSynthetic, META_SYNTHETIC_FIXTURE } = require('../dist/adapters/meta-synthetic/meta-page-fixture.js');
    const obs = buildAttentionRestoreObservation(decodeMetaSynthetic, META_SYNTHETIC_FIXTURE);
    assert.equal(obs.synthetic, true);
    assert.equal(obs.receiptId, 'restore-attention-receipt');
    assert.equal(obs.native.system, 'meta');
    assert.equal(obs.native.pageId, 'synthetic-page');
    assert.equal(obs.native.conversationId, 'restore-attention-conv');
    assert.equal(obs.native.messageId, 'restore-attention-message');
  });

  it('verifies Attention observation and resolution replay, duplicate guard, and history protections on isolated PostgreSQL', async (t) => {
    const dbUrl = process.env.TEST_DATABASE_URL;
    if (!dbUrl) {
      t.skip('TEST_DATABASE_URL not set');
      return;
    }
    const { PostgresService } = require('../dist/infra/postgres/postgres.service.js');
    const { Migrator, loadMigrations } = require('../dist/infra/postgres/migrator.js');
    const { PgSourceIntegrationStore } = require('../dist/infra/source-integration/pg-source-integration.store.js');
    const { decodeMetaSynthetic, META_SYNTHETIC_FIXTURE } = require('../dist/adapters/meta-synthetic/meta-page-fixture.js');
    const { installContentDigester } = require('../dist/ports/content-digester-runtime.js');
    const { configuredContentDigester } = require('../dist/infra/crypto/configured-content-digester.js');

    const schema = `restore_025_026_test_${randomUUID().replaceAll('-', '')}`;
    const bootstrap = new PostgresService({ connectionString: dbUrl });
    try {
      await bootstrap.query(`CREATE SCHEMA ${schema}`);
    } finally {
      await bootstrap.onModuleDestroy();
    }

    const db = new PostgresService({ connectionString: dbUrl, options: `-c search_path=${schema}` });
    try {
      await new Migrator(db, loadMigrations()).up();
      const workspaceId = RESEARCH_CAPTURE_SCOPE.workspaceId;
      await db.query('INSERT INTO workspace(id, name) VALUES ($1, $2)', [workspaceId, 'Restore 025/026 attention test']);

      const digestKeysJson = JSON.stringify([
        { workspaceId, activeKid: 'test-att-v1', keys: [{ kid: 'test-att-v1', secretBase64: randomBytes(32).toString('base64') }] },
      ]);
      const digester = configuredContentDigester({ CONTENT_DIGEST_KEYS_JSON: digestKeysJson });
      installContentDigester(digester);
      const ctx = { workspaceId, userId: 'synthetic-restore-admin', role: 'admin', isDemo: false };
      const sourceStore = new PgSourceIntegrationStore(db);
      const connection = await sourceStore.createConnection(ctx, {
        provider: 'meta-page',
        route: 'meta-page-synthetic',
        pageId: 'synthetic-page',
      });
      const attentionObservation = buildAttentionRestoreObservation(decodeMetaSynthetic, META_SYNTHETIC_FIXTURE);
      const accepted = await sourceStore.intake(ctx, connection.id, attentionObservation, { claimResponsibility: true });
      assert.ok(accepted.envelopeId, 'Expected synthetic attention receipt to create an envelope');

      const fixture = await seedAttentionFixtures(db, {
        ctx,
        connectionId: connection.id,
        receiptId: accepted.receiptId,
        envelopeId: accepted.envelopeId,
        digester,
      });
      const result = await verifyRestoredAttention(db, { ctx, digester, ...fixture });
      assert.deepEqual(result, {
        observeReplayIdempotent: true,
        resolutionReplayIdempotent: true,
        resolutionHistoryPreserved: true,
        duplicateReceiptRejected: true,
        appendOnlyTriggersEnforced: true,
        truncateTriggersEnforced: true,
        obligationId: fixture.observed.obligation.obligationId,
      });
    } finally {
      await db.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      await db.onModuleDestroy();
    }
  });
});

describe('restore-rehearsal migration 027 distribution safeguards', () => {
  it('includes all migration 027 distribution tables in RESTORE_TABLES', () => {
    for (const table of [
      'distribution_policy_revision',
      'distribution_policy_active',
      'distribution_capacity_bucket',
      'distribution_proposal',
      'distribution_audit',
    ]) {
      assert.ok(RESTORE_TABLES.includes(table), `Missing ${table} in RESTORE_TABLES`);
    }
  });

  it('seeds and verifies migration 027 synthetic policy, proposal, capacity, idempotency, audit, and append-only guards on isolated PostgreSQL', async (t) => {
    const dbUrl = process.env.TEST_DATABASE_URL;
    if (!dbUrl) {
      t.skip('TEST_DATABASE_URL not set');
      return;
    }
    const { PostgresService } = require('../dist/infra/postgres/postgres.service.js');
    const { Migrator, loadMigrations } = require('../dist/infra/postgres/migrator.js');
    const { configuredContentDigester } = require('../dist/infra/crypto/configured-content-digester.js');

    const schema = `restore_027_test_${randomUUID().replaceAll('-', '')}`;
    const bootstrap = new PostgresService({ connectionString: dbUrl });
    try {
      await bootstrap.query(`CREATE SCHEMA ${schema}`);
    } finally {
      await bootstrap.onModuleDestroy();
    }

    const db = new PostgresService({ connectionString: dbUrl, options: `-c search_path=${schema}` });
    try {
      await new Migrator(db, loadMigrations()).up();
      await db.query('INSERT INTO workspace(id, name) VALUES ($1, $2)', [RESEARCH_CAPTURE_SCOPE.workspaceId, 'Restore 027 unit test']);

      const digestKeysJson = JSON.stringify([
        { workspaceId: RESEARCH_CAPTURE_SCOPE.workspaceId, activeKid: 'test-dig-v1', keys: [{ kid: 'test-dig-v1', secretBase64: randomBytes(32).toString('base64') }] },
      ]);
      const digester = configuredContentDigester({ CONTENT_DIGEST_KEYS_JSON: digestKeysJson });

      const fixture = await seedDistributionFixtures(db, { digester, workspaceId: RESEARCH_CAPTURE_SCOPE.workspaceId });
      const result = await verifyRestoredDistribution(db, { digester, ...fixture });

      assert.deepEqual(result, {
        policyAndProposalRestored: true,
        idempotencyReplayPreserved: true,
        idempotencyConflictRefused: true,
        appendOnlyGuardsEnforced: true,
        truncateTriggersEnforced: true,
        capacityPreserved: true,
      });
    } finally {
      await db.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      await db.onModuleDestroy();
    }
  });
});

describe('restore-rehearsal operational custody & sync safeguards (§10)', () => {
  it('includes browser_session, browser_login_transaction, connector_credential, integration_sync_job, and integration_sync_schedule in RESTORE_TABLES', () => {
    for (const table of [
      'browser_session',
      'browser_login_transaction',
      'connector_credential',
      'integration_sync_job',
      'integration_sync_schedule',
    ]) {
      assert.ok(RESTORE_TABLES.includes(table), `Missing ${table} in RESTORE_TABLES`);
    }
    assert.equal(typeof seedOperationalRestoreFixtures, 'function');
    assert.equal(typeof verifyOperationalRestoreFixtures, 'function');
    assert.equal(typeof seedAndVerifyOperationalRestoreFixtures, 'function');
  });

  it('rejects backup archive containing any operational plaintext secret', async () => {
    const leaked = 'restore-page-tok-k1-leaked-plaintext';
    await assert.rejects(
      () => verifyOperationalRestoreFixtures(
        {},
        { sensitive: [leaked] },
        { archiveBytes: Buffer.from(`dump header ${leaked} trailer`, 'utf8') },
      ),
      /plaintext secret/i,
    );
  });

  it('seeds and verifies browser_session, rotated k2,k1 connector_credential, revocation, sync job idempotency/recovery, and paused schedule hold on isolated PostgreSQL', async (t) => {
    const dbUrl = process.env.TEST_DATABASE_URL;
    if (!dbUrl) {
      t.skip('TEST_DATABASE_URL not set');
      return;
    }
    const { PostgresService } = require('../dist/infra/postgres/postgres.service.js');
    const { Migrator, loadMigrations } = require('../dist/infra/postgres/migrator.js');
    const { PgMembershipStore } = require('../dist/infra/membership/pg-membership.store.js');

    const schema = `restore_ops_test_${randomUUID().replaceAll('-', '')}`;
    const bootstrap = new PostgresService({ connectionString: dbUrl });
    try {
      await bootstrap.query(`CREATE SCHEMA ${schema}`);
    } finally {
      await bootstrap.onModuleDestroy();
    }

    const db = new PostgresService({ connectionString: dbUrl, options: `-c search_path=${schema}` });
    try {
      await new Migrator(db, loadMigrations()).up();
      const workspaceId = RESEARCH_CAPTURE_SCOPE.workspaceId;
      await db.query('INSERT INTO workspace(id, name) VALUES ($1, $2)', [workspaceId, 'Restore operational §10 test']);
      const admin = await new PgMembershipStore(db).grant({
        workspaceId,
        issuer: 'https://synthetic.invalid',
        subject: 'restore-ops-admin',
        baseRole: 'admin',
      });
      const actor = { workspaceId, userId: admin.userId, role: 'admin', isDemo: false };
      const result = await seedAndVerifyOperationalRestoreFixtures(db, { workspaceId, actor });
      assert.deepEqual(result, {
        browserSessionDecrypted: true,
        wrongSessionKeyDenied: true,
        historicalK1DecryptedUnderK2K1: true,
        revokedCredentialPreserved: true,
        syncJobIdempotencyAndConflictPreserved: true,
        syncJobExpiredLeaseRecovered: true,
        syncScheduleHeldPausedPostRestore: true,
        plaintextAbsentFromArchive: true,
      });
    } finally {
      await db.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      await db.onModuleDestroy();
    }
  });
});

describe('restore-rehearsal Wave 3–7 schema coverage (GR08-F03)', () => {
  const migrationsDir = resolve(import.meta.dirname, '..', 'migrations');

  function extractCreatedTables(minMigration = 1, maxMigration = Number.POSITIVE_INFINITY) {
    const tables = [];
    for (const file of readdirSync(migrationsDir).filter((f) => f.endsWith('.up.sql')).sort()) {
      const num = Number.parseInt(file.slice(0, 3), 10);
      if (Number.isNaN(num) || num < minMigration || num > maxMigration) continue;
      const sql = readFileSync(resolve(migrationsDir, file), 'utf8');
      for (const match of sql.matchAll(/CREATE\s+TABLE(?:\s+IF\s+NOT\s+EXISTS)?\s+(?:public\.)?"?([a-zA-Z0-9_]+)"?/gi)) {
        tables.push(match[1]);
      }
    }
    return tables;
  }

  it('includes every table created across all migration files dynamically in RESTORE_TABLES', () => {
    const allCreatedTables = extractCreatedTables();
    assert.ok(allCreatedTables.length >= 102, `Expected at least 102 created tables across migrations, got ${allCreatedTables.length}`);
    for (const table of allCreatedTables) {
      assert.ok(RESTORE_TABLES.includes(table), `Missing table ${table} in RESTORE_TABLES`);
    }
    const m055 = readFileSync(resolve(migrationsDir, '055_attention_exact_warning_seconds.up.sql'), 'utf8');
    assert.match(m055, /ALTER\s+TABLE\s+attention_sla_policy_revision\s+ADD\s+COLUMN\s+breach_warning_elapsed_seconds/i);
    assert.ok(RESTORE_TABLES.includes('attention_sla_policy_revision'));
    const m056 = readFileSync(resolve(migrationsDir, '056_automation_occurrence_integrity.up.sql'), 'utf8');
    assert.match(m056, /ALTER\s+TABLE\s+pilot_work_item\s+ADD\s+COLUMN\s+automation_occurrence_key/i);
    assert.match(m056, /idx_pilot_work_item_active_occurrence/i);
    assert.ok(RESTORE_TABLES.includes('audit_record'));
    assert.ok(RESTORE_TABLES.includes('crm_product_price_revision'));
    assert.ok(RESTORE_TABLES.includes('oauth_exchanged_grant'));
  });

  it('explicitly covers all CRM, knowledge, automation, revenue, identity graph, and Wave 7/8 tables without duplicates', () => {
    const expectedExplicit = [
      'pilot_lead_qualification',
      'pilot_meta_observation_admission',
      'ads_reporting_observation',
      'ads_reporting_delivery',
      'ads_reporting_metric_revision',
      'ads_reporting_context_conflict',
      'ads_provider_binding',
      'live_ads_provider_binding',
      'knowledge_document',
      'knowledge_revision',
      'knowledge_chunk',
      'crm_workspace_profile',
      'crm_product_catalog',
      'crm_customer',
      'crm_contact_point',
      'crm_customer_lead_link',
      'crm_lead_extension',
      'crm_deal',
      'crm_deal_stage_history',
      'workflow_automation_workspace_state',
      'workflow_automation_rule',
      'workflow_automation_run',
      'workflow_automation_finding',
      'crm_order',
      'crm_payment_evidence',
      'attribution_record',
      'crm_organization',
      'crm_customer_organization_link',
      'crm_identity_candidate',
      'crm_identity_link_record',
      'crm_identity_unlink_record',
      'crm_workspace_config_version',
      'crm_branch',
      'crm_smart_view',
      'connector_sync_checkpoint',
      'workspace_invitation',
      'pos_order_observation',
      'copilot_thread_history',
    ];
    for (const table of expectedExplicit) {
      assert.ok(RESTORE_TABLES.includes(table), `Missing ${table} in RESTORE_TABLES`);
    }
    assert.equal(new Set(RESTORE_TABLES).size, RESTORE_TABLES.length, 'RESTORE_TABLES must not contain duplicate table entries');
  });

  it('keeps RESTORE_TABLES frozen and valid SQL identifiers', () => {
    assert.ok(Object.isFrozen(RESTORE_TABLES), 'RESTORE_TABLES must be frozen');
    for (const table of RESTORE_TABLES) {
      assert.match(table, /^[a-z][a-z0-9_]*$/, `Invalid table identifier in RESTORE_TABLES: ${table}`);
    }
  });
});
