import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createGuardedProvider, fetchWithUsage, parseArgs } from './run-od06-fabricated-benchmark.mjs';

const pathArgs = ['--output', 'new-report.json'];
const liveArgs = [...pathArgs, '--mode', 'live'];
const now = Date.parse('2026-12-17T00:00:00Z');

test('requires a new destination and explicit bounded UTC authority for the allowed alias', () => {
  assert.throws(() => parseArgs([]), /--output/);
  assert.throws(() => parseArgs(liveArgs, now), /explicit UTC/);
  assert.throws(() => parseArgs([...liveArgs, '--expires-at', '2026-12-18T00:00:01Z'], now), /exceeds/);
  assert.throws(() => parseArgs([...liveArgs, '--expires-at', '2026-12-17T00:00:00Z'], now), /expired/);
  const valid = [...liveArgs, '--expires-at', '2026-12-17T12:34:56Z'];
  assert.throws(() => parseArgs([...valid, '--model', 'unapproved'], now), /--model must be/);
  assert.throws(() => parseArgs(valid, now), /--grant is required/);
  assert.equal(parseArgs([...valid, '--grant', 'fixture-grant'], now).model, 'gpt-4o-mini');
});

const request = { systemPrompt: 'Fixture system prompt', userPrompt: 'Fixture question', evidence: [] };
const result = { telemetry: { promptTokens: 10, completionTokens: 10, totalTokens: 20, postCallObservedCostMicroUsd: 10, modelId: 'gpt-4o-mini' } };
const opts = { maxRequests: 50, expiresAtMs: Date.now() + 60_000 };

test('holds the cap across parallel requests and never reuses a reservation', async () => {
  let settle;
  const pending = new Promise(resolve => { settle = resolve; });
  const { provider, stats } = createGuardedProvider({ generateStructured: () => pending }, opts);
  const calls = Array.from({ length: 40 }, () => provider.generateStructured(request));
  assert.equal(stats.reservedMicroUsd, 2_000_000);
  await assert.rejects(provider.generateStructured(request), /budget exhausted/);
  settle(result);
  await Promise.all(calls);
  assert.equal(stats.requestsAttempted, 40);
  assert.equal(stats.observedMicroUsd, 400);
  await assert.rejects(provider.generateStructured(request), /budget exhausted/);
});

test('stops dispatch after ambiguous failures and rejects missing usage', async (t) => {
  const { provider, stats, checkCanSend } = createGuardedProvider({
    async generateStructured() { throw new Error('response lost'); },
  }, opts);
  await assert.rejects(provider.generateStructured(request), /response lost/);
  assert.equal(stats.reservedMicroUsd, 50_000);
  assert.equal(stats.uncertainCharge, true);
  assert.throws(checkCanSend, /egress stopped/);
  assert.throws(createGuardedProvider({}, { ...opts, expiresAtMs: 1 }).checkCanSend, /authority expired/);
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ model: 'gpt-4o-mini' })));
  await assert.rejects(fetchWithUsage('http://127.0.0.1/'), /lacked usable model and token accounting/);
});

test('preserves an existing evidence file before provider setup', () => {
  const dir = mkdtempSync(join(tmpdir(), 'od06-output-test-'));
  try {
    const output = join(dir, 'history.json');
    writeFileSync(output, 'locked report');
    const runner = fileURLToPath(new URL('./run-od06-fabricated-benchmark.mjs', import.meta.url));
    const run = spawnSync(process.execPath, [runner, '--mode', 'loopback', '--output', output], { encoding: 'utf8' });
    assert.equal(run.status, 1);
    assert.match(run.stderr, /EEXIST/);
    assert.equal(readFileSync(output, 'utf8'), 'locked report');
  } finally {
    rmSync(join(dir, 'history.json'));
    rmdirSync(dir);
  }
});
