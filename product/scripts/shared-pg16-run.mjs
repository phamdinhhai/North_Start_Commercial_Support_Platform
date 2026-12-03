import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import net from 'node:net';

const productRoot = fileURLToPath(new URL('../', import.meta.url));
const lane = join(productRoot, 'scripts/shared-pg16-lane.mjs');
const focused = join(productRoot, 'scripts/external-focused-pg.mjs');
const pgRoot = process.env.NS_PG16_LANE_ROOT ?? 'D:/AI-for-Enterprise/ns-ep-pg16-1202';
const pgCtl = join(pgRoot, 'package/native/bin/pg_ctl.exe');
const pgData = join(pgRoot, 'data');
const suites = process.argv.slice(2);
const owner = process.env.NS_PG16_LANE_OWNER ?? `core-run-${randomBytes(6).toString('hex')}`;
const candidateSha = process.env.NS_PG16_LANE_CANDIDATE_SHA;
if (!candidateSha || !/^[0-9a-f]{40}$/u.test(candidateSha)) throw new Error('NS_PG16_LANE_CANDIDATE_SHA must be an immutable full SHA');
if (!suites.length) throw new Error('Pass PostgreSQL integration suite paths');
const runId = randomUUID();
const cleanupOutcome = join(pgRoot, `shared-pg16-${candidateSha}-${runId}-cleanup.json`);
const baseEnv = { ...process.env, NS_PG16_LANE_ROOT: pgRoot, NS_PG16_LANE_OWNER: owner, NS_PG16_LANE_CANDIDATE_SHA: candidateSha, NS_PG16_RUN_ID: runId, NS_PG16_CLEANUP_OUTCOME: cleanupOutcome };
function exec(file, args, env = baseEnv) { const result = spawnSync(file, args, { cwd: productRoot, env, stdio: 'inherit', windowsHide: true }); if (result.error) throw result.error; return result.status ?? 1; }
function git(args) { const result = spawnSync('git', args, { cwd: productRoot, encoding: 'utf8', windowsHide: true }); if (result.status !== 0) throw new Error('Git candidate verification failed'); return result.stdout.trim(); }
function portBusy(port) { return new Promise(resolve => { const socket = net.createConnection({ host: '127.0.0.1', port }); socket.once('connect', () => { socket.destroy(); resolve(true); }); socket.once('error', () => resolve(false)); }); }
function readPid() { try { return readFileSync(join(pgData, 'postmaster.pid'), 'utf8').split(/\r?\n/u)[0]?.trim() || undefined; } catch { return undefined; } }
const actual = git(['rev-parse', 'HEAD']);
if (actual !== candidateSha) throw new Error(`Candidate mismatch: expected ${candidateSha}, checkout is ${actual}`);
if (git(['status', '--porcelain'])) throw new Error('Candidate checkout is dirty');
if (exec(process.execPath, [lane, 'acquire']) !== 0) throw new Error('Failed to acquire shared verification lane');
let token = '';
let started = false;
let lifecycleSafe = false;
let testPassed = false;
let cleanupVerified = false;
let shutdownVerified = false;
let startedPid;
let fatalError;
try {
  if (existsSync(join(pgData, 'postmaster.pid')) || await portBusy(55445)) throw new Error('Foreign or pre-existing PostgreSQL instance detected');
  const state = JSON.parse(readFileSync(join(pgRoot, '.shared-pg16-verification-lane', 'owner.json'), 'utf8'));
  token = state.token;
  const env = { ...baseEnv, NS_PG16_LANE_TOKEN: token };
  if (exec(pgCtl, ['-D', pgData, '-l', join(pgRoot, `shared-pg16-${candidateSha}.log`), '-o', '-p 55445 -h 127.0.0.1', '-w', 'start'], env) !== 0) throw new Error('PG16 startup failed; reservation retained for recovery');
  started = true;
  startedPid = readPid();
  if (!startedPid || !(await portBusy(55445))) { started = false; throw new Error('PG16 startup identity is uncertain; reservation retained'); }
  const focusedResult = exec(process.execPath, [focused, ...suites], { ...env, CI: 'true', NS_EXTERNAL_PG_ADMIN_URL: 'postgresql://postgres@127.0.0.1:55445/postgres', NS_PG16_CLEANUP_OUTCOME: cleanupOutcome, NS_PG16_RUN_ID: runId });
  testPassed = focusedResult === 0;
  let outcome;
  try { outcome = existsSync(cleanupOutcome) ? JSON.parse(readFileSync(cleanupOutcome, 'utf8')) : undefined; } catch { outcome = undefined; }
  const expectedTokenDigest = createHash('sha256').update(token).digest('hex');
  cleanupVerified = Boolean(outcome && outcome.version === 2 && outcome.runId === runId &&
    outcome.owner === owner && outcome.candidateSha === candidateSha &&
    outcome.tokenDigest === expectedTokenDigest && outcome.cleanupVerified === true &&
    outcome.testPassed === (focusedResult === 0));
  if (!testPassed) console.error('PRODUCT_TEST_FAILED: teardown will still be verified before release');
} catch (error) {
  fatalError = error;
  console.error('RUNNER_ERROR:', error);
} finally {
  if (started) {
    if (readPid() !== startedPid) {
      console.error('RECOVERY_REQUIRED: PostgreSQL process identity changed; refusing stop');
    } else {
      const stop = exec(pgCtl, ['-D', pgData, '-w', 'stop', '-m', 'fast'], { ...baseEnv, NS_PG16_LANE_TOKEN: token });
      shutdownVerified = stop === 0 && !existsSync(join(pgData, 'postmaster.pid')) && !(await portBusy(55445));
    }
  }
  lifecycleSafe = !fatalError && cleanupVerified && shutdownVerified;
  if (lifecycleSafe && token) {
    const released = exec(process.execPath, [lane, 'release'], { ...baseEnv, NS_PG16_LANE_TOKEN: token });
    if (released !== 0) { lifecycleSafe = false; console.error('RECOVERY_REQUIRED: reservation release failed'); }
  } else console.error('RECOVERY_REQUIRED: reservation retained because lifecycle cleanup is uncertain');
}
if (!lifecycleSafe) process.exitCode = 2;
if (!testPassed && lifecycleSafe) process.exitCode = 1;
if (lifecycleSafe && existsSync(cleanupOutcome)) unlinkSync(cleanupOutcome);
