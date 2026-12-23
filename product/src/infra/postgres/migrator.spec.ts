import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, expect } from 'vitest';
import {
  Migrator,
  loadMigrations,
  resolveMigrationsDir,
  verifyMigrationsManifest,
  type MigrationFile,
  type TransactionRunner,
} from './migrator';
import type { QueryResult, QueryResultRow } from 'pg';
import type { SqlExecutor } from './postgres.service';

class FakeDb implements SqlExecutor, TransactionRunner {
  readonly queries: string[] = [];
  readonly appliedVersions = new Set<string>();
  /**
   * Serialized transaction tail. Postgres serializes two migrators racing the SAME version
   * through `pg_advisory_xact_lock`; the fake approximates that by running one transaction at
   * a time, which is what distinguishes "re-check inside the transaction" (correct) from the
   * old "read the pending set once, outside" (double DDL under concurrency).
   */
  private tail: Promise<unknown> = Promise.resolve();

  async query<T extends QueryResultRow>(text: string, params?: unknown[]): Promise<QueryResult<T>> {
    this.queries.push(text);
    if (text.startsWith('SELECT version FROM schema_migrations WHERE version')) {
      const hit = this.appliedVersions.has(String(params?.[0]));
      const rows = hit ? [{ version: String(params?.[0]) }] : [];
      return { rows: rows as unknown as T[], rowCount: rows.length, command: 'SELECT', oid: 0, fields: [] };
    }
    if (text.startsWith('SELECT version')) {
      return { rows: [...this.appliedVersions].map((version) => ({ version })) as unknown as T[], rowCount: this.appliedVersions.size, command: 'SELECT', oid: 0, fields: [] };
    }
    if (text.startsWith('INSERT INTO schema_migrations')) {
      this.appliedVersions.add(String(params?.[0]));
    }
    if (text.startsWith('DELETE FROM schema_migrations')) {
      this.appliedVersions.delete(String(params?.[0]));
    }
    return { rows: [], rowCount: 0, command: 'OK', oid: 0, fields: [] };
  }

  async withTransaction<T>(fn: (tx: SqlExecutor) => Promise<T>): Promise<T> {
    const run = this.tail.then(() => fn(this));
    // keep the chain alive even if a transaction rejects
    this.tail = run.catch(() => undefined);
    return run;
  }
}

const migrations: MigrationFile[] = [
  { version: '001_domain', up: 'CREATE TABLE domain;', down: 'DROP TABLE domain;' },
  { version: '002_telemetry_feedback', up: 'CREATE TABLE telemetry;', down: 'DROP TABLE telemetry;' },
];

describe('Migrator — PH3 T3-08', () => {
  it('loads ordered migration pairs from product/migrations', () => {
    const files = loadMigrations();
    expect(files.map((m) => m.version)).toEqual([
      '001_domain',
      '002_telemetry_feedback',
      '003_pilot_loop',
      '004_envelope_workspace_scope',
      '005_workspace_consistency',
      '006_pilot_ingest_command',
      '007_evidence_acquisition',
      '008_integration_receipts',
      '009_work_completion_provenance',
      '010_workspace_membership',
      '011_governed_actions',
      '012_content_digest',
      '013_pilot_closure',
      '014_assertion_delivery',
      '015_data_lifecycle',
      '016_contact_attempt',
      '017_assertion_ops',
      '018_source_integration',
      '019_source_receipt_lookup_indexes',
      '020_source_episode_link',
      '021_source_link_receipt_guard',
      '022_sync_stream',
      '023_fabricated_delivery',
      '024_research_capture_receipts',
      '025_attention_obligation',
      '026_attention_sla_policy',
      '027_distribution_proposals',
      '028_attention_reconciliation_resolution',
      '029_synthetic_provider_credentials',
      '030_lead_qualification',
      '031_meta_observation_admission',
      '032_typed_provider_reporting',
      '033_ads_provider_authority',
      '034_zalo_personal_source_authority',
      '035_workspace_knowledge',
      '036_ads_sync_stream',
      '037_meta_ads_sync_stream',
      '038_tiktok_ads_sync_stream',
      '039_browser_sessions',
      '040_connector_credentials',
      '041_live_source_authority_and_credential_keyring',
      '042_integration_sync_jobs',
      '043_live_ads_and_connector_authority',
      '044_integration_sync_schedules',
      '045_native_crm_core_and_education_profile',
      '046_priority_connectors_live_authority',
      '047_real_knowledge_governance_and_dashboard',
      '048_workflow_automation_and_copilot',
      '049_revenue_orders_payments_attribution',
      '050_full_catalog_connectors_authority',
      '051_adr012_organization_and_identity_graph',
      '052_wave7_crm_flexibility_and_governance',
      '053_wave8_batch3_checkpoints_invitations_pos_orders',
      '054_workspace_integration_app_config',
      '055_attention_exact_warning_seconds',
      '056_automation_occurrence_integrity',
      '057_crm_product_price_history',
      '059_crm_product_price_history_integrity',
      '060_oauth_exchanged_grant_custody',
      '061_oauth_exchanged_grant_hardening',
      '062_attribution_causal_revision_order',
      '063_crm_search_and_price_revision_order',
      '064_w1_direct_order_lines_and_quotes',
      '065_durable_oauth_activation_fence',
      '066_w1_quote_and_revision_integrity',
      '067_ai_budget_and_automation_action_index',
      '068_h2_durable_agent_runtime_and_proposals',
      '069_external_v2_account_first_connections',
      '070_copilot_thread_history',
      '071_durable_adaptive_acquisition_and_media',
      '072_adaptive_grants_and_proposals',
      '090_ai_model_management',
      '091_customer_notes_tags',
      '092_durable_4tier_memory',
      '093_agent_runtime_triggers_and_lease',
      '094_automation_nl_drafts',
      '095_proposal_integrity_and_dispatch',
      '096_connected_platform_product_closure',
      '097_pancake_scale_indexes',
      '098_conversation_head_read_model',
      '099_wave_a_identity_consent_intake_scope',
      '100_wave_f_rag_acl_embeddings_and_memory',
      '101_wave_bc_qualification_handoff_workflow_approval',
      '102_wave_de_commerce_service_initiatives_forecast',
      '103_wave_g_enterprise_governance_identity_ai_ops',
      '104_wave_j_capability_overrides_and_session_lifecycle',
      '105_connected_data_quality_and_qualification_continuity',
      '106_ultimate_ai_studio_6tier_memory_and_improvement',
      '107_pancake_human_outbound_reply_journal',
      '108_dedup_active_source_connection_and_indexes',
    ]);
    expect(files.every((m) => m.up.length > 0 && m.down.length > 0)).toBe(true);

    const consistency = files.find((m) => m.version === '005_workspace_consistency');
    expect(consistency?.up).toContain('workspace_consistency_quarantine');
    expect(consistency?.up.toLowerCase()).toContain('refusing to guess');
    expect(consistency?.up).toContain('ON DELETE SET NULL (lead_id) NOT VALID');
    expect(consistency?.up.match(/FOREIGN KEY \(lead_id, workspace_id\)/g)).toHaveLength(5);
    expect(consistency?.up.match(/\bNOT VALID;/g)).toHaveLength(5);
    expect(consistency?.up).not.toMatch(/\bDELETE\s+FROM\s+(?:commercial_event|handoff|pilot_work_item|outcome|feedback|audit_record)\b/i);
    expect(consistency?.down).not.toMatch(/\b(?:DELETE|INSERT)\s+(?:FROM|INTO)\s+(?:commercial_event|handoff|pilot_work_item|outcome|feedback|audit_record)\b/i);

    const attentionObligation = files.find((m) => m.version === '025_attention_obligation');
    const attentionSlaPolicy = files.find((m) => m.version === '026_attention_sla_policy');
    expect(attentionObligation?.up).toContain('CREATE FUNCTION attention_obligation_truncate_guard()');
    expect(attentionObligation?.up).toContain('FOR EACH STATEMENT EXECUTE FUNCTION attention_obligation_truncate_guard()');
    expect(attentionObligation?.up).not.toContain('FOR EACH STATEMENT EXECUTE FUNCTION attention_obligation_guard()');
    expect(attentionObligation?.down).toContain('DROP FUNCTION attention_obligation_truncate_guard();');
    expect(attentionSlaPolicy?.up).toContain('CREATE FUNCTION attention_sla_policy_pointer_truncate_guard()');
    expect(attentionSlaPolicy?.up).toContain('FOR EACH STATEMENT EXECUTE FUNCTION attention_sla_policy_pointer_truncate_guard()');
    expect(attentionSlaPolicy?.up).not.toContain('FOR EACH STATEMENT EXECUTE FUNCTION attention_sla_policy_pointer_guard()');
    expect(attentionSlaPolicy?.down).toContain('DROP FUNCTION attention_sla_policy_pointer_truncate_guard();');

    const distribution = files.find((m) => m.version === '027_distribution_proposals');
    expect(distribution?.up).toContain('CREATE FUNCTION distribution_policy_active_truncate_guard()');
    expect(distribution?.up).toContain('FOR EACH STATEMENT EXECUTE FUNCTION distribution_policy_active_truncate_guard()');
    expect(distribution?.up).not.toContain('FOR EACH STATEMENT EXECUTE FUNCTION distribution_policy_active_guard()');
    expect(distribution?.down).toContain('DROP FUNCTION distribution_policy_active_truncate_guard();');
    expect(distribution?.up).toContain('CREATE FUNCTION distribution_proposal_truncate_guard()');
    expect(distribution?.up).toContain('FOR EACH STATEMENT EXECUTE FUNCTION distribution_proposal_truncate_guard()');
    expect(distribution?.up).not.toContain('FOR EACH STATEMENT EXECUTE FUNCTION distribution_proposal_guard()');
    expect(distribution?.down).toContain('DROP FUNCTION distribution_proposal_truncate_guard();');

    const attentionExactWarn = files.find((m) => m.version === '055_attention_exact_warning_seconds');
    expect(attentionExactWarn?.up).toContain('breach_warning_elapsed_seconds');
    expect(attentionExactWarn?.down).toContain('DROP COLUMN IF EXISTS breach_warning_elapsed_seconds');

    const autoOccurrence = files.find((m) => m.version === '056_automation_occurrence_integrity');
    expect(autoOccurrence?.up).toContain('automation_occurrence_key');
    expect(autoOccurrence?.up).toContain('idx_pilot_work_item_active_occurrence');
    expect(autoOccurrence?.up).toContain('idx_audit_record_wf_action_occurrence');
    expect(autoOccurrence?.down).toContain('DROP COLUMN IF EXISTS automation_occurrence_key');
  });

  it('applies pending migrations in order and becomes idempotent', async () => {
    const db = new FakeDb();
    const migrator = new Migrator(db, migrations);
    expect(await migrator.up()).toEqual(['001_domain', '002_telemetry_feedback']);
    expect(await migrator.up()).toEqual([]);
    expect(db.appliedVersions).toEqual(new Set(['001_domain', '002_telemetry_feedback']));
  });

  it('rolls back latest migration first and can re-apply', async () => {
    const db = new FakeDb();
    const migrator = new Migrator(db, migrations);
    await migrator.up();
    expect(await migrator.down()).toEqual(['002_telemetry_feedback']);
    expect(await migrator.up()).toEqual(['002_telemetry_feedback']);
  });

  it('supports rolling back multiple migrations in reverse order', async () => {
    const db = new FakeDb();
    const migrator = new Migrator(db, migrations);
    await migrator.up();
    expect(await migrator.down(2)).toEqual(['002_telemetry_feedback', '001_domain']);
    expect(db.appliedVersions.size).toBe(0);
  });

  it('re-checks the version INSIDE the transaction and takes an advisory lock — concurrent migrators cannot both apply it', async () => {
    // Two spec files share one dev DB and run in parallel: without a lock + in-transaction
    // re-check, both see "pending", both ALTER, and the loser rolls back mid-schema.
    const db = new FakeDb();
    const a = new Migrator(db, migrations);
    const b = new Migrator(db, migrations);
    const [ranA, ranB] = await Promise.all([a.up(), b.up()]);

    expect(ranA).toEqual(['001_domain', '002_telemetry_feedback']);
    expect(ranB).toEqual([]); // second caller sees the bookkeeping row and skips

    // migration DDL (not the schema_migrations bootstrap) runs exactly once per version
    const ddl = db.queries.filter((q) => q.startsWith('CREATE TABLE domain') || q.startsWith('CREATE TABLE telemetry'));
    expect(ddl).toHaveLength(2); // each migration DDL exactly once, despite two migrators
    expect(db.queries.filter((q) => q.includes('pg_advisory_xact_lock')).length).toBeGreaterThanOrEqual(4); // 2 versions × 2 callers
    // the pending-check must happen after the lock is held, in the same transaction
    const order = db.queries.findIndex((q) => q.includes('pg_advisory_xact_lock'));
    const check = db.queries.findIndex((q) => q.startsWith('SELECT version FROM schema_migrations WHERE version'));
    expect(check).toBeGreaterThan(order);
  });

  it('down also locks the version it rolls back', async () => {
    const db = new FakeDb();
    const migrator = new Migrator(db, migrations);
    await migrator.up();
    db.queries.length = 0;
    await migrator.down(1);
    expect(db.queries[0]).toContain('pg_advisory_xact_lock');
  });

  it('resolveMigrationsDir prefers explicit NORTH_START_MIGRATIONS_DIR for isolated immutable release bundles (P0 §3)', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'ns-mig-isolated-'));
    try {
      const migDir = join(tmp, 'migrations');
      mkdirSync(migDir, { recursive: true });
      writeFileSync(join(migDir, '001_domain.up.sql'), 'SELECT 1;', 'utf8');
      writeFileSync(join(migDir, '001_domain.down.sql'), 'SELECT 1;', 'utf8');
      const resolved = resolveMigrationsDir({ NORTH_START_MIGRATIONS_DIR: migDir });
      expect(resolved).toBe(migDir);
      expect(loadMigrations(resolved).map((m) => m.version)).toEqual(['001_domain']);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('verifyMigrationsManifest enforces SHA-256 integrity and fails closed on missing, tampered, or unexpected files (§3.2)', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'ns-mig-manifest-'));
    try {
      const migDir = join(tmp, 'migrations');
      const manifestPath = join(tmp, 'migrations-manifest.json');
      mkdirSync(migDir, { recursive: true });
      const upSql = 'SELECT 1;';
      const downSql = 'SELECT 2;';
      writeFileSync(join(migDir, '001_domain.up.sql'), upSql, 'utf8');
      writeFileSync(join(migDir, '001_domain.down.sql'), downSql, 'utf8');
      const sha = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');
      const validManifest = {
        schema: 'north-start-migrations-manifest/v1',
        buildSha: 'test-sha',
        builtAt: '2026-12-15T06:00:00.000Z',
        count: 1,
        head: '001_domain',
        migrations: [
          { version: '001_domain', upSha256: sha(upSql), downSha256: sha(downSql) },
        ],
      };
      writeFileSync(manifestPath, JSON.stringify(validManifest), 'utf8');

      // 1. Valid manifest passes via loadMigrations() automatically
      expect(verifyMigrationsManifest(migDir, manifestPath).head).toBe('001_domain');
      expect(loadMigrations(migDir).map((m) => m.version)).toEqual(['001_domain']);

      // 2. Tampered file fails closed
      writeFileSync(join(migDir, '001_domain.up.sql'), 'SELECT 999;', 'utf8');
      expect(() => loadMigrations(migDir)).toThrow(/checksum mismatch/i);
      writeFileSync(join(migDir, '001_domain.up.sql'), upSql, 'utf8');

      // 3. Unexpected extra SQL file fails closed
      writeFileSync(join(migDir, '002_injected.up.sql'), 'SELECT 3;', 'utf8');
      expect(() => loadMigrations(migDir)).toThrow(/Unexpected migration file/i);
      rmSync(join(migDir, '002_injected.up.sql'));

      // 4. Missing declared file fails closed
      rmSync(join(migDir, '001_domain.down.sql'));
      expect(() => loadMigrations(migDir)).toThrow(/missing/i);

      // 5. Missing explicit NORTH_START_MIGRATIONS_DIR fails closed
      expect(() => resolveMigrationsDir({ NORTH_START_MIGRATIONS_DIR: join(tmp, 'does-not-exist') })).toThrow(/does not exist/i);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
