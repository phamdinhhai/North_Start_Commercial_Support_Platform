import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { openOd06Grant } from './od06-authorization-ledger.mjs';

const id = 'aaaaaaaa-bbbb-4444-8888-aaaaaaaaaaaa';
const issuedAt = '2026-12-17T00:00:00.000Z';
const expiresAt = '2026-12-17T01:00:00.000Z';
const now = Date.parse(issuedAt) + 1000;
const expected = {
  credentialSha256: 'a'.repeat(64), corpusSha256: 'b'.repeat(64),
  model: 'gpt-4o-mini', expiresAtMs: Date.parse(expiresAt), concurrency: 4, maxRequests: 50,
};

function fixture(t, budgetMicroUsd = 2_000_000) {
  const directory = mkdtempSync(join(tmpdir(), 'od06-ledger-test-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const grant = { ...expected, id, issuedAt, expiresAt, budgetMicroUsd };
  const { id: grantId, credentialSha256, expiresAtMs, ...scope } = grant;
  writeFileSync(join(directory, grantId + '.json'), JSON.stringify(grant));
  writeFileSync(join(directory, credentialSha256 + '.jsonl'), JSON.stringify({ ...scope, grantId }) + '\n');
  return { directory, grant, open: (options = expected, clock = () => now) => openOd06Grant(directory, id, options, clock) };
}

test('counts dispatch reservations across completed runs and rejects a fresh grant with the same key', t => {
  const { directory, grant, open } = fixture(t);
  const first = open();
  for (let i = 0; i < 25; i += 1) first.settle(first.reserve());
  first.close();

  const second = open();
  for (let i = 0; i < 15; i += 1) second.settle(second.reserve());
  assert.throws(() => second.reserve(), /ceiling reached/);
  assert.equal(second.snapshot().aggregateReservedMicroUsd, 2_000_000);
  second.close();
  const changedId = 'bbbbbbbb-bbbb-4444-8888-aaaaaaaaaaaa';
  writeFileSync(join(directory, changedId + '.json'), JSON.stringify({ ...grant, id: changedId }));
  assert.throws(() => openOd06Grant(directory, changedId, expected, () => now), /different authority/);
});

test('serializes processes and keeps a crashed invocation closed to egress', t => {
  const { directory, open } = fixture(t);
  const moduleUrl = new URL('./od06-authorization-ledger.mjs', import.meta.url).href;
  const child = spawnSync(process.execPath, [
    '--input-type=module', '--eval',
    'import { openOd06Grant } from ' + JSON.stringify(moduleUrl) + '; openOd06Grant(...JSON.parse(process.argv[1]), () => Number(process.argv[2])).reserve();',
    JSON.stringify([directory, id, expected]), String(now),
  ], { encoding: 'utf8' });
  assert.equal(child.status, 0, child.stderr);
  assert.throws(open, { code: 'EEXIST' });

  const result = spawnSync(process.execPath, [
    '--input-type=module', '--eval',
    'import { openOd06Grant } from ' + JSON.stringify(moduleUrl) + '; openOd06Grant(...JSON.parse(process.argv[1]), () => Number(process.argv[2])).reserve();',
    JSON.stringify([directory, id, expected]), String(now),
  ], { encoding: 'utf8' });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /EEXIST/);
});

test('keeps explicit and pending stops across restarts and applies absolute expiry during a run', t => {
  const { open } = fixture(t);
  let clock = now;
  const active = open(expected, () => clock);
  const first = active.reserve();
  clock = Date.parse(expiresAt);
  assert.throws(active.check, /inactive/);
  assert.throws(active.reserve, /inactive/);
  active.settle(first);
  active.stop();
  active.close();
  assert.throws(open, /pending charges|stopped/);

  const pending = fixture(t);
  const interrupted = pending.open();
  interrupted.reserve();
  interrupted.close();
  assert.throws(pending.open, /pending charges/);
});
