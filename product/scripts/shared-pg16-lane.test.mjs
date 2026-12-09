import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('./shared-pg16-lane.mjs', import.meta.url));
async function run(command, root, owner, candidateSha, token = '') {
  return await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [script, command], { env: { ...process.env,
      NS_PG16_LANE_ROOT: root, NS_PG16_LANE_OWNER: owner, NS_PG16_LANE_CANDIDATE_SHA: candidateSha, NS_PG16_LANE_TOKEN: token,
    }, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = ''; let stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.on('error', reject);
    child.on('close', code => code === 0 ? resolve(stdout.trim()) : reject(new Error(stderr || stdout)));
  });
}

test('shared PG16 lane atomically reserves ownership and refuses foreign release', async () => {
  const root = await mkdtemp(join(tmpdir(), 'north-pg-lane-'));
  try {
    assert.match(await run('acquire', root, 'core:test', 'candidate-sha'), /ACQUIRED/);
    const state = JSON.parse(await readFile(join(root, '.shared-pg16-verification-lane', 'owner.json'), 'utf8'));
    await assert.rejects(run('acquire', root, 'external:test', 'other-sha'), /already reserved/);
    await assert.rejects(run('release', root, 'external:test', 'other-sha', state.token), /owned by another run/);
    assert.match(await run('heartbeat', root, 'core:test', 'candidate-sha', state.token), /HEARTBEAT/);
    assert.equal(state.owner, 'core:test');
    assert.equal(state.candidateSha, 'candidate-sha');
    assert.match(await run('release', root, 'core:test', 'candidate-sha', state.token), /RELEASED/);
    assert.equal(await run('status', root, '', ''), '{"state":"AVAILABLE"}');
    await mkdir(join(root, '.shared-pg16-verification-lane'), { recursive: true });
    await writeFile(join(root, '.shared-pg16-verification-lane', 'owner.json'), JSON.stringify({ state: 'ACTIVE', owner: 'one', candidateSha: 'sha', token: 'a' }));
    await writeFile(join(root, '.shared-pg16-verification-lane', 'reservation.token'), 'b\n');
    const inconsistent = await new Promise(resolve => { const child = spawn(process.execPath, [script, 'status'], { env: { ...process.env, NS_PG16_LANE_ROOT: root }, stdio: ['ignore', 'pipe', 'ignore'] }); let output = ''; child.stdout.on('data', c => { output += c; }); child.on('close', code => resolve({ code, output })); });
    assert.equal(inconsistent.code, 2); assert.match(inconsistent.output, /BLOCKED/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('shared PG16 lane fails closed on incomplete markers', async () => {
  const root = await mkdtemp(join(tmpdir(), 'north-pg-lane-partial-'));
  try {
    await mkdir(join(root, '.shared-pg16-verification-lane'), { recursive: true });
    const status = await new Promise(resolve => {
      const child = spawn(process.execPath, [script, 'status'], { env: { ...process.env, NS_PG16_LANE_ROOT: root }, stdio: ['ignore', 'pipe', 'ignore'] });
      let output = ''; child.stdout.on('data', chunk => { output += chunk; }); child.on('close', code => resolve({ code, output }));
    });
    assert.equal(status.code, 2);
    assert.match(status.output, /BLOCKED/);
    await assert.rejects(run('acquire', root, 'new-owner', 'candidate-sha'), /already reserved or incomplete/);
  } finally { await rm(root, { recursive: true, force: true }); }
});
