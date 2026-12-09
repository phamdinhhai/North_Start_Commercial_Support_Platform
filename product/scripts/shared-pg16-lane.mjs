import { mkdir, readFile, rename, rm, rmdir, unlink, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';

const root = resolve(process.env.NS_PG16_LANE_ROOT ?? 'D:/AI-for-Enterprise/ns-ep-pg16-1202');
const lockDir = resolve(root, '.shared-pg16-verification-lane');
const mutexDir = resolve(root, '.shared-pg16-verification-lifecycle');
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
async function withLifecycleMutex(fn) {
  const mutexToken = randomBytes(24).toString('hex');
  try { await mkdir(mutexDir, { recursive: false }); await writeFile(resolve(mutexDir, 'token'), mutexToken + '\n', { flag: 'wx' }); }
  catch { throw new Error('Verification lane lifecycle is BLOCKED by another or interrupted transition'); }
  try { return await fn(); }
  finally {
    const current = await readFile(resolve(mutexDir, 'token'), 'utf8').catch(() => '');
    if (current.trim() === mutexToken) {
      await unlink(resolve(mutexDir, 'token')).catch(() => undefined);
      await rmdir(mutexDir).catch(() => undefined);
    }
  }
}
async function requireOwner(state) {
  if (!owner || !candidateSha) throw new Error('Owner and candidate SHA are required');
  const token = process.env.NS_PG16_LANE_TOKEN;
  const stored = await readFile(tokenFile, 'utf8').catch(() => '');
  if (!token || !state || state.owner !== owner || state.candidateSha !== candidateSha || stored.trim() !== token || state.token !== token) throw new Error('Verification lane is owned by another run');
}
async function writeState(state) {
  const temp = `${stateFile}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
  await writeFile(temp, JSON.stringify(state) + '\n', { flag: 'wx' });
  await rename(temp, stateFile);
}

if (command === 'status') {
  if (existsSync(mutexDir)) { process.stdout.write(JSON.stringify({ state: 'BLOCKED', reason: 'lifecycle_transition_incomplete' }) + '\n'); process.exitCode = 2; }
  else if (!existsSync(lockDir)) process.stdout.write('{"state":"AVAILABLE"}\n');
  else await withLifecycleMutex(async () => {
    const state = await readState();
    const token = (await readFile(tokenFile, 'utf8').catch(() => '')).trim();
    if (!state || !token || state.token !== token || state.state !== 'ACTIVE' || typeof state.owner !== 'string' || typeof state.candidateSha !== 'string') {
      process.stdout.write('{"state":"BLOCKED","reason":"inconsistent_or_incomplete_reservation"}\n'); process.exitCode = 2;
    } else process.stdout.write(JSON.stringify(state) + '\n');
  });
} else if (command === 'acquire') {
  if (!owner || !candidateSha) throw new Error('NS_PG16_LANE_OWNER and NS_PG16_LANE_CANDIDATE_SHA are required');
  await withLifecycleMutex(async () => {
    if (existsSync(lockDir)) throw new Error('Verification lane is already reserved or incomplete');
    const token = randomBytes(24).toString('hex');
    await mkdir(lockDir, { recursive: false });
    try {
      await writeFile(tokenFile, token + '\n', { flag: 'wx' });
      await writeState({ state: 'ACTIVE', owner, candidateSha, resource, pid: process.pid, token,
        acquiredAt: new Date().toISOString(), heartbeatAt: new Date().toISOString(),
        leaseExpiresAt: new Date(Date.now() + leaseMs).toISOString(), generatedDatabases: [], cleanupAuthority: owner });
    } catch (error) {
      // The marker is now incomplete. Never remove it after an uncertain write failure.
      throw new Error('Verification lane initialization is INCOMPLETE; manual owner recovery required', { cause: error });
    }
    process.stdout.write(`ACQUIRED ${owner} ${candidateSha}\n`);
  });
} else {
  await withLifecycleMutex(async () => {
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
  });
}
