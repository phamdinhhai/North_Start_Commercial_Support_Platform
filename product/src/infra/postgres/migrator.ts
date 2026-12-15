import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { SqlExecutor } from './postgres.service';

/** Một migration gồm cặp file `<version>.up.sql` / `<version>.down.sql` (T3-02, T3-08). */
export interface MigrationFile {
  readonly version: string;
  readonly up: string;
  readonly down: string;
}

export interface MigrationManifestPairEntry {
  readonly version: string;
  readonly upSha256: string;
  readonly downSha256: string;
}

export interface MigrationsManifest {
  readonly schema?: string;
  readonly buildSha?: string | null;
  readonly builtAt?: string;
  readonly count: number;
  readonly head: string | null;
  readonly migrations: readonly MigrationManifestPairEntry[];
}

/** Transaction runner — PostgresService.withTransaction thỏa interface này. */
export interface TransactionRunner {
  withTransaction<T>(fn: (tx: SqlExecutor) => Promise<T>): Promise<T>;
}

export const DEFAULT_MIGRATIONS_DIR = path.resolve(__dirname, '..', '..', '..', 'migrations');

function sha256File(filePath: string): string {
  return createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function isSafeFilenameSegment(name: string): boolean {
  return name.length > 0 && !name.includes('/') && !name.includes('\\') && !name.includes('..');
}

/**
 * Verifies every migration file in `dir` against `manifestPath` (`north-start-migrations-manifest/v1` SHA-256).
 * Fails closed on malformed JSON, missing files, modified checksums, or unexpected extra `.sql` files (§3.2).
 */
export function verifyMigrationsManifest(dir: string, manifestPath: string): MigrationsManifest {
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`Immutable migration manifest missing: ${manifestPath}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch {
    throw new Error(`Immutable migration manifest invalid JSON: ${manifestPath}`);
  }
  if (!parsed || typeof parsed !== 'object' || !Array.isArray((parsed as MigrationsManifest).migrations)) {
    throw new Error(`Immutable migration manifest schema invalid: ${manifestPath}`);
  }
  const manifest = parsed as MigrationsManifest;
  const expectedFiles = new Map<string, string>();
  for (const entry of manifest.migrations) {
    if (
      !entry ||
      typeof entry.version !== 'string' ||
      typeof entry.upSha256 !== 'string' ||
      typeof entry.downSha256 !== 'string' ||
      !isSafeFilenameSegment(entry.version) ||
      !/^[a-f0-9]{64}$/i.test(entry.upSha256) ||
      !/^[a-f0-9]{64}$/i.test(entry.downSha256)
    ) {
      throw new Error(`Immutable migration manifest contains invalid entry: ${JSON.stringify(entry)}`);
    }
    expectedFiles.set(`${entry.version}.up.sql`, entry.upSha256.toLowerCase());
    expectedFiles.set(`${entry.version}.down.sql`, entry.downSha256.toLowerCase());
  }

  const actualSqlFiles = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  for (const actual of actualSqlFiles) {
    if (!expectedFiles.has(actual)) {
      throw new Error(`Unexpected migration file not present in manifest: ${actual}`);
    }
  }
  for (const [file, expectedHash] of expectedFiles.entries()) {
    const fullPath = path.join(dir, file);
    if (!fs.existsSync(fullPath)) {
      throw new Error(`Migration file declared in manifest is missing: ${file}`);
    }
    const actualHash = sha256File(fullPath).toLowerCase();
    if (actualHash !== expectedHash) {
      throw new Error(`Migration file checksum mismatch for ${file}: expected ${expectedHash}, got ${actualHash}`);
    }
  }
  return manifest;
}

/**
 * Resolves the authoritative migration directory for the running process (P0 §3 / §3.2):
 * 1. Explicit `NORTH_START_MIGRATIONS_DIR` override (validated for path existence; fail-closed if missing).
 * 2. Immutable build-bundled `dist/migrations/` alongside `dist/migrations-manifest.json`.
 * 3. Source-tree `product/migrations/` fallback during tests/dev UNLESS
 *    `NORTH_START_REQUIRE_IMMUTABLE_MANIFEST=true` (operational mode refuses mutable dev fallback).
 */
export function resolveMigrationsDir(env: Readonly<Record<string, string | undefined>> = process.env): string {
  const explicit = env.NORTH_START_MIGRATIONS_DIR?.trim();
  if (explicit) {
    const resolved = path.resolve(explicit);
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
      throw new Error(`NORTH_START_MIGRATIONS_DIR does not exist or is not a directory: ${resolved}`);
    }
    return resolved;
  }

  const distRoot = path.resolve(__dirname, '..', '..');
  const bundledDir = path.join(distRoot, 'migrations');
  const bundledManifest = path.join(distRoot, 'migrations-manifest.json');
  if (fs.existsSync(bundledDir) && fs.existsSync(bundledManifest)) {
    return bundledDir;
  }
  if (env.NORTH_START_REQUIRE_IMMUTABLE_MANIFEST === 'true') {
    throw new Error('Immutable migration manifest required (NORTH_START_REQUIRE_IMMUTABLE_MANIFEST=true) but dist/migrations-manifest.json was not found');
  }
  return DEFAULT_MIGRATIONS_DIR;
}

/** Đọc migrations theo thứ tự version; tự động xác thực SHA-256 nếu đi kèm `migrations-manifest.json` (§3.2). */
export function loadMigrations(
  dir: string = resolveMigrationsDir(),
  env: Readonly<Record<string, string | undefined>> = process.env,
): MigrationFile[] {
  const siblingManifest = path.join(path.dirname(dir), 'migrations-manifest.json');
  const requireManifest = env.NORTH_START_REQUIRE_IMMUTABLE_MANIFEST === 'true';
  if (fs.existsSync(siblingManifest) || requireManifest) {
    verifyMigrationsManifest(dir, siblingManifest);
  }
  const ups = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.up.sql'))
    .sort();
  return ups.map((file) => {
    const version = file.slice(0, -'.up.sql'.length);
    const downPath = path.join(dir, `${version}.down.sql`);
    if (!fs.existsSync(downPath)) {
      throw new Error(`Migration ${version} is missing ${version}.down.sql`);
    }
    return {
      version,
      up: fs.readFileSync(path.join(dir, file), 'utf8'),
      down: fs.readFileSync(downPath, 'utf8'),
    };
  });
}

/**
 * Forward/rollback migrator. Mỗi version chạy trong transaction riêng cùng bookkeeping
 * `schema_migrations` — lỗi giữa chừng → rollback, không để schema nửa vời.
 */
export class Migrator {
  constructor(
    private readonly db: TransactionRunner & SqlExecutor,
    private readonly migrations: readonly MigrationFile[],
  ) {}

  /**
   * `schema_migrations` bootstrap — also serialized: two processes running
   * `CREATE TABLE IF NOT EXISTS` concurrently can still collide on the catalog, so the
   * statement runs inside a transaction holding an advisory lock on the table name.
   */
  private async ensureTable(): Promise<void> {
    await this.db.withTransaction(async (tx) => {
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['schema_migrations']);
      await tx.query(
        `CREATE TABLE IF NOT EXISTS schema_migrations (
           version TEXT PRIMARY KEY,
           applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
         )`,
      );
    });
  }

  async applied(): Promise<string[]> {
    await this.ensureTable();
    const result = await this.db.query<{ version: string }>('SELECT version FROM schema_migrations ORDER BY version');
    return result.rows.map((r) => r.version);
  }

  /**
   * Áp dụng mọi migration chưa chạy, theo thứ tự. Trả về các version vừa áp dụng.
   *
   * Mỗi version chạy trong MỘT transaction cùng `pg_advisory_xact_lock(version)`:
   * vitest chạy các integration spec file SONG SONG trên cùng một dev DB, nên hai
   * migrator có thể cùng thấy "chưa chạy" và cùng ALTER — một bên nhận
   * `column/table already exists` hoặc unique violation trên `schema_migrations`,
   * transaction rollback và để lại schema nửa vời. Advisory lock + re-check BÊN TRONG
   * lock đảm bảo đúng một bên apply, bên kia thấy row bookkeeping đã có → skip.
   */
  async up(): Promise<string[]> {
    await this.ensureTable();
    const ran: string[] = [];
    for (const m of this.migrations) {
      const applied = await this.db.withTransaction(async (tx) => {
        await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [m.version]);
        const already = await tx.query<{ version: string }>('SELECT version FROM schema_migrations WHERE version = $1', [m.version]);
        if (already.rows.length > 0) return false;
        await tx.query(m.up);
        await tx.query('INSERT INTO schema_migrations (version) VALUES ($1)', [m.version]);
        return true;
      });
      if (applied) ran.push(m.version);
    }
    return ran;
  }

  /** Rollback `steps` migration gần nhất (mặc định 1). Trả về các version đã rollback. */
  async down(steps = 1): Promise<string[]> {
    const done = await this.applied();
    const targets = done.slice(-steps).reverse();
    const rolled: string[] = [];
    for (const version of targets) {
      const m = this.migrations.find((x) => x.version === version);
      if (!m) throw new Error(`No migration file for applied version ${version}`);
      await this.db.withTransaction(async (tx) => {
        await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [version]);
        await tx.query(m.down);
        await tx.query('DELETE FROM schema_migrations WHERE version = $1', [version]);
      });
      rolled.push(version);
    }
    return rolled;
  }
}
