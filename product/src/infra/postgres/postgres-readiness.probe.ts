import { Inject, Injectable, Optional, ServiceUnavailableException } from '@nestjs/common';
import { PostgresService, resolvePilotStoreMode } from './postgres.service';
import { loadMigrations } from './migrator';
import type { ReadinessProbe, ReadinessResponse } from '../../ports/readiness';

export function resolveRequiredMigrations(): readonly string[] {
  return loadMigrations().map((migration) => migration.version);
}

@Injectable()
export class PostgresReadinessProbe implements ReadinessProbe {
  private readonly requiredMigrations: readonly string[];

  constructor(
    @Inject(PostgresService) private readonly postgres: PostgresService,
    @Optional() requiredMigrations?: readonly string[],
  ) {
    this.requiredMigrations = requiredMigrations ?? resolveRequiredMigrations();
  }

  async readiness(): Promise<ReadinessResponse> {
    const timestamp = new Date().toISOString();
    const version = process.env.npm_package_version ?? '0.1.0';
    let mode: 'postgres' | 'memory';
    try {
      mode = resolvePilotStoreMode();
    } catch {
      throw new ServiceUnavailableException({
        status: 'not_ready', version, timestamp,
        checks: {
          store: { status: 'not_ready', mode: null, durable: false },
          database: { status: 'not_ready' }, migrations: { status: 'not_ready' },
        },
      });
    }
    const store = { status: 'ok' as const, mode, durable: mode === 'postgres' };
    if (mode === 'memory') {
      return { status: 'ok', version, timestamp, checks: { store, database: { status: 'not_applicable' }, migrations: { status: 'not_applicable' } } };
    }
    const checks: ReadinessResponse['checks'] = { store, database: { status: 'not_ready' }, migrations: { status: 'not_ready' } };
    try {
      const check = await this.withTimeout(this.postgres.healthCheck(), 1_000);
      checks.database = { status: 'ok', latencyMs: check.latencyMs };
      if (this.requiredMigrations.length === 0) {
        throw new Error('No required migrations discovered');
      }
      const versions = await this.withTimeout(
        this.postgres.query<{ version: string }>('SELECT version FROM schema_migrations WHERE version = ANY($1::text[])', [this.requiredMigrations]),
        1_000,
      );
      if (this.requiredMigrations.every((requiredVersion) => versions.rows.some((row) => row.version === requiredVersion))) {
        checks.migrations = { status: 'ok' };
        return { status: 'ok', version, timestamp, checks };
      }
    } catch {
      // A missing migrations table, unavailable database or timeout is not ready.
    }
    throw new ServiceUnavailableException({ status: 'not_ready', version, timestamp, checks });
  }

  private async withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        promise,
        new Promise<T>((_, reject) => { timer = setTimeout(() => reject(new Error('readiness timeout')), timeoutMs); }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
}
