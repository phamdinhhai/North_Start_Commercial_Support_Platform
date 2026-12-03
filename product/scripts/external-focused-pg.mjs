import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from 'pg';

const root = fileURLToPath(new URL('../', import.meta.url));
const suites = [...new Set(process.argv.slice(2))];
if (!suites.length || suites.some(path => !/^src\/(?:[\w-]+\/)+[\w.-]+\.integration\.spec\.ts$/u.test(path) ||
    path.split('/').some(part => part === '..' || part === '.') || !existsSync(join(root, path)))) {
  throw new Error('Pass existing repository PostgreSQL integration suite paths');
}
if (process.env.TEST_DATABASE_URL || process.env.DATABASE_URL) {
  throw new Error('Unset direct database URLs. This runner provisions and drops its own databases.');
}
const url = new URL(process.env.NS_EXTERNAL_PG_ADMIN_URL ?? 'invalid:');
if (!['postgresql:', 'postgres:'].includes(url.protocol) || url.hostname !== '127.0.0.1' ||
    !url.port || url.pathname !== '/postgres' || url.search || url.hash) {
  throw new Error('An explicitly ported IPv4 loopback PostgreSQL maintenance database is required');
}

const laneOwner = process.env.NS_PG16_LANE_OWNER;
const laneCandidate = process.env.NS_PG16_LANE_CANDIDATE_SHA;
const laneToken = process.env.NS_PG16_LANE_TOKEN;
const runId = process.env.NS_PG16_RUN_ID;
if (!laneOwner || !laneCandidate || !laneToken || !runId) throw new Error('A guarded shared PG16 lane owner, candidate, token and run ID are required');
const laneScript = join(root, 'scripts/shared-pg16-lane.mjs');
const laneCheck = spawnSync(process.execPath, [laneScript, 'heartbeat'], { cwd: root, env: process.env, stdio: 'inherit', windowsHide: true });
if (laneCheck.status !== 0) throw new Error('Shared PG16 lane ownership was not verified before database operations');
const outcomeFile = process.env.NS_PG16_CLEANUP_OUTCOME;
if (!outcomeFile) throw new Error('A guarded cleanup outcome path is required');
let testPassed = true;
let cleanupVerified = true;
let fatalError = null;
const admin = new Client({ connectionString: url.href, connectionTimeoutMillis: 3000 });
try {
  await admin.connect();
  const { rows: [server] } = await admin.query('SHOW server_version_num');
  if (Number(server.server_version_num) < 160000 || Number(server.server_version_num) >= 170000) {
    throw new Error('This focused runner requires PostgreSQL 16');
  }
  console.log('PostgreSQL server_version_num ' + server.server_version_num);
  for (const suite of suites) {
    const name = 'qa_external_' + randomBytes(9).toString('hex');
    await admin.query('CREATE DATABASE ' + name + ' TEMPLATE template0');
    console.log('Provisioned ' + name + ' for ' + suite);
    try {
      const isolated = new URL(url);
      isolated.pathname = '/' + name;
      const directory = mkdtempSync(join(tmpdir(), 'north-external-pg-'));
      const output = join(directory, 'vitest.json');
      try {
        const run = spawnSync(process.execPath, [join(root, 'node_modules/vitest/vitest.mjs'), 'run', suite,
          '--no-file-parallelism', '--reporter=default', '--reporter=json', '--outputFile.json=' + output],
        { cwd: root, stdio: 'inherit', timeout: 300_000, windowsHide: true,
          env: { ...process.env, CI: 'true', TEST_DATABASE_URL: isolated.href } });
        if (run.error) {
          testPassed = false;
          cleanupVerified = false;
          fatalError = run.error;
        } else {
          if (run.status !== 0) testPassed = false;
          try {
            const result = JSON.parse(readFileSync(output, 'utf8'));
            const assertions = result.testResults?.[0]?.assertionResults;
            if (!result.success || result.testResults?.length !== 1 ||
                !assertions?.length || assertions.some(test => test.status !== 'passed')) {
              testPassed = false;
            }
          } catch (error) {
            testPassed = false;
            cleanupVerified = false;
            fatalError = error;
          }
        }
      } finally {
        if (existsSync(output)) unlinkSync(output);
        rmdirSync(directory);
      }
    } finally {
      try { await admin.query('DROP DATABASE ' + name); }
      catch { cleanupVerified = false; }
      try {
        const result = await admin.query('SELECT 1 FROM pg_database WHERE datname=$1', [name]);
        if (result.rowCount) cleanupVerified = false;
        else console.log('Dropped ' + name);
      } catch (error) {
        cleanupVerified = false;
        fatalError ??= error;
      }
    }
  }
} catch (error) {
  testPassed = false;
  cleanupVerified = false;
  fatalError = error;
} finally {
  await admin.end().catch((error) => { cleanupVerified = false; fatalError ??= error; });
  const outcome = {
    version: 2,
    runId,
    owner: laneOwner,
    candidateSha: laneCandidate,
    tokenDigest: createHash('sha256').update(laneToken).digest('hex'),
    testPassed,
    cleanupVerified,
  };
  writeFileSync(outcomeFile, JSON.stringify(outcome) + '\n', { flag: 'w' });
  if (fatalError) console.error('FOCUSED_RUNNER_ERROR:', fatalError);
  if (!testPassed || !cleanupVerified) process.exitCode = cleanupVerified ? 1 : 2;
}
