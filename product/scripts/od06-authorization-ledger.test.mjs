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

test('rejects journal corruption, incomplete writes, non-monotonic sequences, and unknown events', t => {
  const f1 = fixture(t);
  writeFileSync(join(f1.directory, expected.credentialSha256 + '.jsonl'), '{"grantId":"' + id + '"}'); // no trailing newline
  assert.throws(f1.open, /incomplete write/);

  const f2 = fixture(t);
  const validHeader = JSON.stringify({ issuedAt, expiresAt, model: expected.model, corpusSha256: expected.corpusSha256, maxRequests: 50, budgetMicroUsd: 2_000_000, concurrency: 4, grantId: id });
  writeFileSync(join(f2.directory, expected.credentialSha256 + '.jsonl'), validHeader + '\n{not-json\n');
  assert.throws(f2.open);

  const f3 = fixture(t);
  writeFileSync(join(f3.directory, expected.credentialSha256 + '.jsonl'), validHeader + '\n{"type":"reserve","sequence":2}\n');
  assert.throws(f3.open, /invalid events/);

  const f4 = fixture(t);
  writeFileSync(join(f4.directory, expected.credentialSha256 + '.jsonl'), validHeader + '\n{"type":"refund","sequence":1}\n');
  assert.throws(f4.open, /invalid events/);
});

test('rejects grant/expiry manipulation, over-ceiling bounds, concurrency cap, and tight budget caps', t => {
  const f = fixture(t, 150_000); // allows exactly 3 * 50_000 micro-USD
  assert.throws(() => openOd06Grant(f.directory, 'not-a-uuid', expected, () => now), /lowercase UUID/);
  assert.throws(() => f.open({ ...expected, expiresAtMs: Date.parse(expiresAt) + 1000 }), /mismatch/);
  assert.throws(() => f.open(expected, () => Date.parse(issuedAt) - 1), /mismatch/); // before issuedAt
  assert.throws(() => f.open(expected, () => Date.parse(expiresAt) + 1), /mismatch/); // after expiresAt

  // Over-24h window manipulation
  const longDir = fixture(t);
  const over24h = new Date(Date.parse(issuedAt) + 25 * 3600 * 1000).toISOString();
  writeFileSync(join(longDir.directory, id + '.json'), JSON.stringify({ ...longDir.grant, expiresAt: over24h }));
  assert.throws(() => openOd06Grant(longDir.directory, id, { ...expected, expiresAtMs: Date.parse(over24h) }, () => now), /mismatch/);

  // Tight budget ceiling (3 allowed, 4th blocked) + concurrency cap
  const g = f.open();
  const s1 = g.reserve();
  const s2 = g.reserve();
  const s3 = g.reserve();
  assert.throws(() => g.reserve(), /ceiling reached/);
  g.settle(s1); g.settle(s2); g.settle(s3);
  assert.throws(() => g.reserve(), /ceiling reached/); // aggregate budget exhausted even after settle
  g.close();

  // Concurrency limit enforced before budget ceiling
  const fc = fixture(t, 2_000_000);
  const gc = fc.open();
  const c1 = gc.reserve(), c2 = gc.reserve(), c3 = gc.reserve(), c4 = gc.reserve();
  assert.throws(() => gc.reserve(), /ceiling reached/); // concurrency === 4
  gc.settle(c1); gc.settle(c2); gc.settle(c3); gc.settle(c4);
  gc.close();
});
