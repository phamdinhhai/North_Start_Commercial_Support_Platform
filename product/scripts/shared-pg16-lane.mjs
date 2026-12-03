import { mkdir, readFile, rename, rm, rmdir, unlink, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';

const root = resolve(process.env.NS_PG16_LANE_ROOT ?? 'D:/AI-for-Enterprise/ns-ep-pg16-1202');
const lockDir = resolve(root, '.shared-pg16-verification-lane');
const stateFile = resolve(lockDir, 'owner.json');
const tokenFile = resolve(lockDir, 'reservation.token');
const command = process.argv[2];
const owner = process.env.NS_PG16_LANE_OWNER;
const candidateSha = process.env.NS_PG16_LANE_CANDIDATE_SHA;
const resource = process.env.NS_PG16_LANE_RESOURCE ?? 'retained-pg16.16@127.0.0.1:55445';
const leaseMs = Number(process.env.NS_PG16_LANE_LEASE_MS ?? 15 * 60_000);

if (!Number.isSafeInteger(leaseMs) || leaseMs < 60_000 || leaseMs > 60 * 60_000) throw new Error('Invalid lease duration');
if (!['acquire', 'heartbeat', 'release', 'status'].includes(command)) throw new Error('Usage: acquire|heartbeat|release|status');

async function readState() {
  try { return JSON.parse(await readFile(stateFile, 'utf8')); }
  catch (error) { if (error?.code === 'ENOENT') return undefined; throw error; }
}
async function requireOwner(state) {
  if (!owner || !candidateSha) throw new Error('Owner and candidate SHA are required');
  const token = process.env.NS_PG16_LANE_TOKEN;
  const stored = await readFile(tokenFile, 'utf8').catch(() => '');
  if (!token || !state || state.owner !== owner || state.candidateSha !== candidateSha || stored.trim() !== token) throw new Error('Verification lane is owned by another run');
}
async function writeState(state) {
  const temp = `${stateFile}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
  await writeFile(temp, JSON.stringify(state) + '\n', { flag: 'wx' });
  await rename(temp, stateFile);
}

if (command === 'status') {
  const state = await readState();
  process.stdout.write(JSON.stringify(state ?? { state: 'AVAILABLE' }) + '\n');
} else if (command === 'acquire') {
  if (!owner || !candidateSha) throw new Error('NS_PG16_LANE_OWNER and NS_PG16_LANE_CANDIDATE_SHA are required');
  if (existsSync(lockDir)) throw new Error('Verification lane is already reserved; missing heartbeat does not authorize termination');
  let created = false;
  const token = randomBytes(24).toString('hex');
  try {
    await mkdir(lockDir, { recursive: false });
    created = true;
    await writeFile(tokenFile, token + '\n', { flag: 'wx' });
    await writeState({ state: 'ACTIVE', owner, candidateSha, resource, pid: process.pid, token,
      acquiredAt: new Date().toISOString(), heartbeatAt: new Date().toISOString(),
      leaseExpiresAt: new Date(Date.now() + leaseMs).toISOString(), generatedDatabases: [], cleanupAuthority: owner });
  } catch (error) {
    // EEXIST means another run owns (or is initializing) the marker. Never remove it.
    // Only the creator may clean up a failure after mkdir succeeded.
    if (created) await rm(lockDir, { recursive: true, force: true }).catch(() => undefined);
    throw new Error('Verification lane acquisition lost atomic race', { cause: error });
  }
  process.stdout.write(`ACQUIRED ${owner} ${candidateSha}\n`);
} else {
  const state = await readState();
  await requireOwner(state);
  if (command === 'heartbeat') {
    await writeState({ ...state, heartbeatAt: new Date().toISOString(), leaseExpiresAt: new Date(Date.now() + leaseMs).toISOString() });
    process.stdout.write('HEARTBEAT\n');
  } else {
    await unlink(stateFile);
    await unlink(tokenFile);
    await rmdir(lockDir);
    process.stdout.write('RELEASED\n');
  }
}
