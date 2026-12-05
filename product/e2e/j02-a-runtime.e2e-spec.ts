import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { AppModule } from '../src/app.module';

type Check = { status: 'verified' | 'blocked'; detail: string };
export type J02ARuntimeReport = {
  runtime: 'started' | 'blocked';
  postgres: Check;
  oidc: Check;
  csrf: Check;
};

/**
 * Executable J02-A checkpoint. This deliberately reports only observations from
 * the running Nest process; it never fabricates Meta/receipt/Lead outcomes.
 *
 * The consolidated candidate does not yet ship the J02-A observation/admission
 * controllers, OIDC verifier, or CSRF hook. The harness therefore gives a
 * bounded blocker until those seams are present and a real PostgreSQL/OIDC
 * runtime is supplied.
 */
async function runJ02ARuntimeHarness(app: NestFastifyApplication): Promise<J02ARuntimeReport> {
  const server = app.getHttpAdapter().getInstance();
  const readiness = await server.inject({ method: 'GET', url: '/health/readiness' });
  let postgres: Check;
  try {
    const body = readiness.json() as { status?: string; checks?: { store?: { mode?: string; durable?: boolean }; database?: { status?: string } } };
    postgres = body.status === 'ok' && body.checks?.store?.mode === 'postgres' && body.checks.store.durable === true
      ? { status: 'verified', detail: 'PostgreSQL-backed readiness is healthy' }
      : { status: 'blocked', detail: `PostgreSQL readiness unavailable (HTTP ${readiness.statusCode})` };
  } catch {
    postgres = { status: 'blocked', detail: `Readiness returned non-JSON response (HTTP ${readiness.statusCode})` };
  }

  // AuthService currently accepts only a development unsigned token/bootstrap
  // stub. Treat that as a blocker rather than calling it OIDC verification.
  const oidc: Check = process.env.J02_A_OIDC_VERIFIED === 'true'
    ? { status: 'verified', detail: 'OIDC verification was explicitly supplied by the runtime' }
    : { status: 'blocked', detail: 'No OIDC verifier is wired into AppModule (development auth stub only)' };

  // There is no CSRF hook in the current Nest composition root. Keep this as
  // an explicit runtime blocker until a same-origin token guard is registered.
  const csrf: Check = process.env.J02_A_CSRF_VERIFIED === 'true'
    ? { status: 'verified', detail: 'CSRF protection was explicitly supplied by the runtime' }
    : { status: 'blocked', detail: 'No CSRF guard/hook is wired into AppModule' };

  return {
    runtime: postgres.status === 'verified' && oidc.status === 'verified' && csrf.status === 'verified' ? 'started' : 'blocked',
    postgres,
    oidc,
    csrf,
  };
}

let app: NestFastifyApplication;

describe('J02-A HTTP runtime checkpoint (Nest + PostgreSQL + OIDC + CSRF)', () => {
  beforeAll(async () => {
    process.env.DEPLOYMENT_MODE = process.env.DEPLOYMENT_MODE ?? 'test';
    process.env.PILOT_STORE_MODE = process.env.PILOT_STORE_MODE ?? 'memory';
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    app.setGlobalPrefix('v1', { exclude: ['health', 'health/readiness', 'v1/health', 'v1/health/readiness'] });
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => app?.close());

  it('emits a bounded, executable report instead of claiming a J02-A journey', async () => {
    const report = await runJ02ARuntimeHarness(app);
    expect(report.runtime).toBe('blocked');
    expect(report.oidc.status).toBe('blocked');
    expect(report.csrf.status).toBe('blocked');
    expect(report.postgres.status).toBe('blocked');
    expect(report.oidc.detail).toMatch(/OIDC/);
    expect(report.csrf.detail).toMatch(/CSRF/);
  });
});
