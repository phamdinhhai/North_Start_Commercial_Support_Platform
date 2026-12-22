import { afterEach, describe, expect, it, vi } from 'vitest';
import { HealthController } from './health.controller';
import { PostgresReadinessProbe, resolveRequiredMigrations } from '../infra/postgres/postgres-readiness.probe';
import { loadMigrations } from '../infra/postgres/migrator';

const originalEnv = { ...process.env };
afterEach(() => {
  process.env = { ...originalEnv };
});

const allMigrationVersions = loadMigrations().map((m) => m.version);
const latestMigrationVersion = allMigrationVersions[allMigrationVersions.length - 1];

const db = {
  healthCheck: vi.fn(async () => ({ ok: true, latencyMs: 3 })),
  query: vi.fn(async () => ({
    rows: allMigrationVersions.map((version) => ({ version })),
  })),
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

  it('checks PostgreSQL connectivity and every migration up to full loadMigrations() head', async () => {
    process.env = { DEPLOYMENT_MODE: 'pilot', DATABASE_URL: 'postgres://local/db' };
    expect(resolveRequiredMigrations()).toEqual(allMigrationVersions);
    expect(allMigrationVersions.length).toBeGreaterThanOrEqual(56);
    expect(latestMigrationVersion).toBe('105_connected_data_quality_and_qualification_continuity');

    const ready = await controller.readiness();
    expect(ready.checks).toEqual({
      store: { status: 'ok', mode: 'postgres', durable: true },
      database: { status: 'ok', latencyMs: 3 },
      migrations: { status: 'ok' },
    });
    expect(db.query).toHaveBeenCalledWith(
      'SELECT version FROM schema_migrations WHERE version = ANY($1::text[])',
      [allMigrationVersions],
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

  it('returns 503 when database is only migrated through legacy 029 head (missing post-029 migrations)', async () => {
    process.env = { DEPLOYMENT_MODE: 'pilot', DATABASE_URL: 'postgres://local/db' };
    const through029 = allMigrationVersions.filter((v) => Number(v.slice(0, 3)) <= 29);
    db.query.mockResolvedValueOnce({ rows: through029.map((version) => ({ version })) });
    await expect(controller.readiness()).rejects.toMatchObject({
      status: 503,
      response: { checks: { database: { status: 'ok' }, migrations: { status: 'not_ready' } } },
    });
  });

  it.each([
    '018_source_integration',
    '029_synthetic_provider_credentials',
    '030_lead_qualification',
    '045_native_crm_core_and_education_profile',
    '051_adr012_organization_and_identity_graph',
    '052_wave7_crm_flexibility_and_governance',
  ])('refuses readiness when required migration %s is absent', async (missing) => {
    process.env = { DEPLOYMENT_MODE: 'pilot', DATABASE_URL: 'postgres://local/db' };
    const complete = await db.query();
    db.query.mockResolvedValueOnce({ rows: complete.rows.filter((row) => row.version !== missing) });
    await expect(controller.readiness()).rejects.toMatchObject({
      status: 503,
      response: { checks: { migrations: { status: 'not_ready' } } },
    });
  });

  it('does not accept the latest migration marker without its prerequisites', async () => {
    process.env = { DEPLOYMENT_MODE: 'pilot', DATABASE_URL: 'postgres://local/db' };
    db.query.mockResolvedValueOnce({ rows: [{ version: latestMigrationVersion }] });
    await expect(controller.readiness()).rejects.toMatchObject({
      status: 503,
      response: { checks: { migrations: { status: 'not_ready' } } },
    });
  });

  it('fails closed when no required migrations are discovered', async () => {
    process.env = { DEPLOYMENT_MODE: 'pilot', DATABASE_URL: 'postgres://local/db' };
    const emptyController = new HealthController(new PostgresReadinessProbe(db as never, []));
    await expect(emptyController.readiness()).rejects.toMatchObject({
      status: 503,
      response: { checks: { database: { status: 'ok' }, migrations: { status: 'not_ready' } } },
    });
    expect(db.query).not.toHaveBeenCalled();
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
