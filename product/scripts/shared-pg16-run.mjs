import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';

const productRoot = fileURLToPath(new URL('../', import.meta.url));
const lane = join(productRoot, 'scripts/shared-pg16-lane.mjs');
const pgRoot = process.env.NS_PG16_LANE_ROOT ?? 'D:/AI-for-Enterprise/ns-ep-pg16-1202';
const pgCtl = join(pgRoot, 'package/native/bin/pg_ctl.exe');
const pgData = join(pgRoot, 'data');
const suites = process.argv.slice(2);
if (!suites.length) throw new Error('Pass PostgreSQL integration suite paths');
const owner = process.env.NS_PG16_LANE_OWNER ?? `core-run-${randomBytes(6).toString('hex')}`;
const candidateSha = process.env.NS_PG16_LANE_CANDIDATE_SHA ?? process.env.GIT_COMMIT ?? 'unknown-candidate';
const env = { ...process.env, NS_PG16_LANE_ROOT: pgRoot, NS_PG16_LANE_OWNER: owner, NS_PG16_LANE_CANDIDATE_SHA: candidateSha };
let token = '';
function run(command, extra = {}) {
  const result = spawnSync(process.execPath, [lane, command], { cwd: productRoot, env: { ...env, ...extra, ...(token ? { NS_PG16_LANE_TOKEN: token } : {}) }, stdio: 'inherit', windowsHide: true });
  if (result.error) throw result.error;
  return result.status ?? 1;
}
if (run('acquire') !== 0) throw new Error('Failed to acquire shared verification lane');
try {
  const statePath = join(pgRoot, '.shared-pg16-verification-lane', 'owner.json');
  const state = JSON.parse(readFileSync(statePath, 'utf8'));
  token = state.token;
  const start = spawnSync(pgCtl, ['-D', pgData, '-l', join(pgRoot, `shared-pg16-${candidateSha}.log`), '-o', '-p 55445 -h 127.0.0.1', '-w', 'start'], { cwd: productRoot, env, stdio: 'inherit', windowsHide: true });
  if (start.status !== 0) throw new Error('PG16 startup failed');
  try {
    const focused = spawnSync(process.execPath, [join(productRoot, 'scripts/external-focused-pg.mjs'), ...suites], { cwd: productRoot, env: { ...env, NS_EXTERNAL_PG_ADMIN_URL: 'postgresql://postgres@127.0.0.1:55445/postgres' }, stdio: 'inherit', windowsHide: true, timeout: 300_000 });
    if (focused.error) throw focused.error;
    if (focused.status !== 0) throw new Error('Focused PostgreSQL runner failed');
  } finally {
    const stop = spawnSync(pgCtl, ['-D', pgData, '-w', 'stop', '-m', 'fast'], { cwd: productRoot, env, stdio: 'inherit', windowsHide: true });
    if (stop.status !== 0) throw new Error('PG16 shutdown failed');
  }
} finally {
  run('release');
}
