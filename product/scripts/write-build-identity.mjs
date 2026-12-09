import { execSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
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

const artifact = {
  version: String(pkg.version ?? '0.1.0'),
  buildSha: gitSha(),
  builtAt: new Date().toISOString(),
  source: 'build-artifact',
};

const outFile = resolve(root, 'dist', 'build-identity.json');
mkdirSync(dirname(outFile), { recursive: true });
writeFileSync(outFile, JSON.stringify(artifact, null, 2) + '\n', 'utf8');
