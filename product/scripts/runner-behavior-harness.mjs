import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const productRoot = fileURLToPath(new URL('../', import.meta.url));
const scriptsRoot = fileURLToPath(new URL('./', import.meta.url));
const scratch = mkdtempSync(join(tmpdir(), 'north-runner-harness-'));
const suite = 'src/scripts/__runner_behavior.integration.spec.ts';
const suitePath = join(productRoot, suite);
const loaderPath = join(scratch, 'mock-pg-loader.mjs');
const candidate = '0123456789012345678901234567890123456789';
const laneRoot = join(scratch, 'lane');

writeFileSync(suitePath, `import { expect, it } from 'vitest';\nit('lightweight runner harness case', () => expect(true).toBe(true));\n`);
const mockPgSource = [
  'export class Client {',
  '  async connect() {}',
  '  async end() {}',
  '  async query(sql) {',
  "    if (sql.includes('SHOW server_version_num')) return { rows: [{ server_version_num: '160000' }], rowCount: 1 };",
  "    if (sql.startsWith('CREATE DATABASE')) return { rows: [], rowCount: 0 };",
  "    if (sql.includes('SELECT 1 FROM pg_database')) return { rows: [], rowCount: 0 };",
  "    if (sql.startsWith('DROP DATABASE')) return { rows: [], rowCount: 0 };",
  "    throw new Error('unexpected SQL: ' + sql);",
  '  }',
  '}',
].join('\n');
writeFileSync(loaderPath, `
export async function resolve(specifier, context, nextResolve) {
  if (specifier === 'pg') return { url: 'mock:pg', shortCircuit: true };
  return nextResolve(specifier, context);
}
export async function load(url, context, nextLoad) {
  if (url === 'mock:pg') return { format: 'module', shortCircuit: true, source: ${JSON.stringify(mockPgSource)} };
  return nextLoad(url, context);
}
`);

function run(args, env = {}) {
  return spawnSync(process.execPath, args, {
    cwd: productRoot,
    encoding: 'utf8',
    env: { ...process.env, ...env },
    windowsHide: true,
  });
}

try {
  const tdz = run([join(scriptsRoot, 'shared-pg16-run.mjs'), '--help'], {
    NS_PG16_LANE_CANDIDATE_SHA: candidate,
  });
  if (tdz.status === 0 || `${tdz.stderr}${tdz.stdout}`.includes('Cannot access'))
    throw new Error('canonical runner regression: TDZ remains or --help unexpectedly succeeded');
  console.log('CANONICAL TDZ regression passed');

  mkdirSync(laneRoot, { recursive: true });
  const laneEnv = {
    NS_PG16_LANE_ROOT: laneRoot,
    NS_PG16_LANE_OWNER: 'harness-owner',
    NS_PG16_LANE_CANDIDATE_SHA: candidate,
    NS_PG16_LANE_LEASE_MS: '60000',
  };
  const acquired = run([join(scriptsRoot, 'shared-pg16-lane.mjs'), 'acquire'], laneEnv);
  if (acquired.status !== 0) throw new Error(`harness lane acquire failed: ${acquired.stderr}${acquired.stdout}`);
  const token = JSON.parse(readFileSync(join(laneRoot, '.shared-pg16-verification-lane', 'owner.json'), 'utf8')).token;
  const focused = run(['--experimental-loader', pathToFileURL(loaderPath).href, join(scriptsRoot, 'external-focused-pg.mjs'), suite], {
    ...laneEnv,
    NS_EXTERNAL_PG_ADMIN_URL: 'postgresql://postgres@127.0.0.1:55445/postgres',
    NS_PG16_LANE_TOKEN: token,
    NS_PG16_RUN_ID: 'harness-run',
    NS_PG16_CLEANUP_OUTCOME: join(scratch, 'cleanup.json'),
  });
  if (focused.status !== 0 || `${focused.stderr}${focused.stdout}`.includes('require is not defined'))
    throw new Error(`focused runner regression: ${focused.stderr}${focused.stdout}`);
  const outcome = JSON.parse(readFileSync(join(scratch, 'cleanup.json'), 'utf8'));
  if (outcome.version !== 2 || outcome.runId !== 'harness-run' || outcome.owner !== 'harness-owner' ||
      outcome.candidateSha !== candidate || typeof outcome.tokenDigest !== 'string' ||
      outcome.testPassed !== true || outcome.cleanupVerified !== true) {
    throw new Error(`invalid cleanup outcome: ${JSON.stringify(outcome)}`);
  }
  console.log('FOCUSED ESM finalization and cleanup contract passed');
} finally {
  rmSync(suitePath, { force: true });
  rmSync(scratch, { recursive: true, force: true });
}
