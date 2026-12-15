import { execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'));

function gitSha() {
  try {
    return execSync('git rev-parse HEAD', { cwd: root, stdio: ['ignore', 'pipe', 'ignore'] }).toString('utf8').trim();
  } catch {
    return (process.env.APP_BUILD_SHA ?? process.env.GITHUB_SHA ?? '').trim() || null;
  }
}

function sha256File(filePath) {
  return createHash('sha256').update(readFileSync(filePath)).digest('hex');
}

// Bundle an immutable migration snapshot + manifest inside `dist/` so a running release artifact
// is permanently decoupled from later migrations added to a mutable development worktree (P0 §3).
const srcMigrationsDir = resolve(root, 'migrations');
const distMigrationsDir = resolve(root, 'dist', 'migrations');
rmSync(distMigrationsDir, { recursive: true, force: true });
mkdirSync(distMigrationsDir, { recursive: true });

const upFiles = readdirSync(srcMigrationsDir).filter((f) => f.endsWith('.up.sql')).sort();
const migrationEntries = upFiles.map((upFile) => {
  const version = upFile.slice(0, -'.up.sql'.length);
  const downFile = `${version}.down.sql`;
  const upSrc = join(srcMigrationsDir, upFile);
  const downSrc = join(srcMigrationsDir, downFile);
  copyFileSync(upSrc, join(distMigrationsDir, upFile));
  copyFileSync(downSrc, join(distMigrationsDir, downFile));
  return {
    version,
    upSha256: sha256File(upSrc),
    downSha256: sha256File(downSrc),
  };
});

const buildSha = gitSha();
const builtAt = new Date().toISOString();
const manifestJson = JSON.stringify(
  {
    schema: 'north-start-migrations-manifest/v1',
    buildSha,
    builtAt,
    count: migrationEntries.length,
    head: migrationEntries.length > 0 ? migrationEntries[migrationEntries.length - 1].version : null,
    migrations: migrationEntries,
  },
  null,
  2,
) + '\n';

const manifestFile = resolve(root, 'dist', 'migrations-manifest.json');
writeFileSync(manifestFile, manifestJson, 'utf8');
const migrationsManifestSha256 = createHash('sha256').update(manifestJson, 'utf8').digest('hex');

const artifact = {
  version: String(pkg.version ?? '0.1.0'),
  buildSha,
  builtAt,
  source: 'build-artifact',
  migrationsCount: migrationEntries.length,
  migrationHead: migrationEntries.length > 0 ? migrationEntries[migrationEntries.length - 1].version : null,
  migrationsManifestSha256,
};

const outFile = resolve(root, 'dist', 'build-identity.json');
mkdirSync(dirname(outFile), { recursive: true });
writeFileSync(outFile, JSON.stringify(artifact, null, 2) + '\n', 'utf8');
