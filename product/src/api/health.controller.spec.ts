import { afterEach, describe, expect, it, vi } from 'vitest';
import { HealthController } from './health.controller';
import { PostgresReadinessProbe } from '../infra/postgres/postgres-readiness.probe';

const originalEnv = { ...process.env };
afterEach(() => {
  process.env = { ...originalEnv };
});

const db = {
  healthCheck: vi.fn(async () => ({ ok: true, latencyMs: 3 })),
  query: vi.fn(async () => ({ rows: [
      { version: '001_domain' },
      { version: '002_telemetry_feedback' },
      { version: '003_pilot_loop' },
      { version: '004_envelope_workspace_scope' },
      { version: '005_workspace_consistency' },
      { version: '006_pilot_ingest_command' },
      { version: '007_evidence_acquisition' },
      { version: '008_integration_receipts' },
      { version: '009_work_completion_provenance' },
      { version: '010_workspace_membership' },
      { version: '011_governed_actions' },
      { version: '012_content_digest' },
      { version: '013_pilot_closure' },
      { version: '014_assertion_delivery' },
      { version: '015_data_lifecycle' },
      { version: '016_contact_attempt' },
      { version: '017_assertion_ops' },
      { version: '018_source_integration' },
      { version: '019_source_receipt_lookup_indexes' },
      { version: '020_source_episode_link' },
      { version: '021_source_link_receipt_guard' },
      { version: '022_sync_stream' },
      { version: '023_fabricated_delivery' },
      { version: '024_research_capture_receipts' },
      { version: '025_attention_obligation' },
      { version: '026_attention_sla_policy' },
      { version: '027_distribution_proposals' },
      { version: '028_attention_reconciliation_resolution' },
      { version: '029_synthetic_provider_credentials' },
  ] })),
};
const controller = new HealthController(new PostgresReadinessProbe(db as never));

describe('HealthController', () => {
  afterEach(() => vi.clearAllMocks());

  it('GET /health preserves its response shape without a database', () => {
    const res = controller.health();
    expect(res.status).toBe('ok');
    expect(res.version).toEqual(expect.any(String));
    expect(res.timestamp).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(new Date(res.timestamp).getTime()).not.toBeNaN();
    expect(res).toEqual({ status: 'ok', version: res.version, timestamp: res.timestamp });
  });

  it('is not ready without a selected store', async () => {
    process.env = { DEPLOYMENT_MODE: 'local' };
    await expect(controller.readiness()).rejects.toMatchObject({ status: 503 });
    expect(db.healthCheck).not.toHaveBeenCalled();
  });

  it('reports explicit memory mode ready without claiming database durability', async () => {
    process.env = { DEPLOYMENT_MODE: 'demo', PILOT_STORE_MODE: 'memory' };
    const ready = await controller.readiness();
    expect(ready.status).toBe('ok');
    expect(ready.checks).toEqual({
      store: { status: 'ok', mode: 'memory', durable: false },
      database: { status: 'not_applicable' },
      migrations: { status: 'not_applicable' },
    });
    expect(db.healthCheck).not.toHaveBeenCalled();
  });

  it('checks PostgreSQL connectivity and every migration required by the current application', async () => {
    process.env = { DEPLOYMENT_MODE: 'pilot', DATABASE_URL: 'postgres://local/db' };
    const ready = await controller.readiness();
    expect(ready.checks).toEqual({
      store: { status: 'ok', mode: 'postgres', durable: true },
      database: { status: 'ok', latencyMs: 3 },
      migrations: { status: 'ok' },
    });
    expect(db.query).toHaveBeenCalledWith(
      'SELECT version FROM schema_migrations WHERE version = ANY($1::text[])',
      [[
        '001_domain', '002_telemetry_feedback', '003_pilot_loop',
        '004_envelope_workspace_scope', '005_workspace_consistency',
        '006_pilot_ingest_command', '007_evidence_acquisition',
        '008_integration_receipts', '009_work_completion_provenance', '010_workspace_membership',
        '011_governed_actions', '012_content_digest', '013_pilot_closure', '014_assertion_delivery', '015_data_lifecycle', '016_contact_attempt', '017_assertion_ops',
        '018_source_integration', '019_source_receipt_lookup_indexes', '020_source_episode_link',
        '021_source_link_receipt_guard', '022_sync_stream', '023_fabricated_delivery', '024_research_capture_receipts',
        '025_attention_obligation', '026_attention_sla_policy', '027_distribution_proposals', '028_attention_reconciliation_resolution',
        '029_synthetic_provider_credentials',
      ]],
    );
  });

  it('returns 503 when a required migration is missing', async () => {
    process.env = { DEPLOYMENT_MODE: 'pilot', DATABASE_URL: 'postgres://local/db' };
    db.query.mockResolvedValueOnce({ rows: [] });
    await expect(controller.readiness()).rejects.toMatchObject({
      status: 503,
      response: { checks: { database: { status: 'ok' }, migrations: { status: 'not_ready' } } },
    });
  });

  it.each(['018_source_integration', '019_source_receipt_lookup_indexes', '020_source_episode_link',
    '021_source_link_receipt_guard', '022_sync_stream', '023_fabricated_delivery', '024_research_capture_receipts',
    '025_attention_obligation', '026_attention_sla_policy', '027_distribution_proposals', '028_attention_reconciliation_resolution',
    '029_synthetic_provider_credentials'])('refuses readiness when consolidated integration migration %s is absent', async missing => {
    process.env = { DEPLOYMENT_MODE: 'pilot', DATABASE_URL: 'postgres://local/db' };
    const complete=await db.query();
    db.query.mockResolvedValueOnce({rows:complete.rows.filter(row=>row.version!==missing)});
    await expect(controller.readiness()).rejects.toMatchObject({status:503,response:{checks:{migrations:{status:'not_ready'}}}});
  });

  it('does not accept the latest migration marker without its prerequisites', async () => {
    process.env = { DEPLOYMENT_MODE: 'pilot', DATABASE_URL: 'postgres://local/db' };
    db.query.mockResolvedValueOnce({ rows: [{ version: '007_evidence_acquisition' }] });
    await expect(controller.readiness()).rejects.toMatchObject({
      status: 503,
      response: { checks: { migrations: { status: 'not_ready' } } },
    });
  });

  it('returns 503 when schema_migrations is absent', async () => {
    process.env = { DEPLOYMENT_MODE: 'pilot', DATABASE_URL: 'postgres://local/db' };
    db.query.mockRejectedValueOnce(new Error('relation "schema_migrations" does not exist'));
    await expect(controller.readiness()).rejects.toMatchObject({ status: 503 });
  });

  it('returns 503 when the database is unreachable', async () => {
    process.env = { DEPLOYMENT_MODE: 'pilot', DATABASE_URL: 'postgres://local/db' };
    db.healthCheck.mockRejectedValueOnce(new Error('ECONNREFUSED'));
    await expect(controller.readiness()).rejects.toMatchObject({ status: 503 });
    expect(db.query).not.toHaveBeenCalled();
  });
});
