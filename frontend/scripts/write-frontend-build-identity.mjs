import { createHash } from 'node:crypto';
import { execSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const distDir = resolve(root, 'dist');
const indexHtmlPath = resolve(distDir, 'index.html');
const outFile = resolve(distDir, 'build-identity.json');
const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'));

function gitSha() {
  try {
    return execSync('git rev-parse HEAD', { cwd: root, stdio: ['ignore', 'pipe', 'ignore'] }).toString('utf8').trim();
  } catch {
    return (process.env.APP_BUILD_SHA ?? process.env.GITHUB_SHA ?? '').trim() || null;
  }
}

function countAssets(dir) {
  if (!existsSync(dir)) return 0;
  let count = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = resolve(dir, entry.name);
    if (entry.isDirectory()) count += countAssets(full);
    else if (entry.isFile() && entry.name !== 'build-identity.json') count += 1;
  }
  return count;
}

if (!existsSync(indexHtmlPath)) {
  throw new Error(`Cannot write frontend build identity: missing ${indexHtmlPath}`);
}

const indexHtmlBuf = readFileSync(indexHtmlPath);
const indexHtmlSha256 = createHash('sha256').update(indexHtmlBuf).digest('hex');
const assetsDir = resolve(distDir, 'assets');
const assetCount = existsSync(assetsDir) ? countAssets(assetsDir) : countAssets(distDir);

const artifact = {
  version: String(pkg.version ?? '0.1.0'),
  buildSha: gitSha(),
  indexHtmlSha256,
  assetCount,
  builtAt: new Date().toISOString(),
  source: 'build-artifact',
};

mkdirSync(dirname(outFile), { recursive: true });
writeFileSync(outFile, JSON.stringify(artifact, null, 2) + '\n', 'utf8');
