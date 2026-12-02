import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPlan } from './synthetic-seed.mjs';

test('synthetic seed plan is deterministic and uses only supported states', () => {
  const workspace = 'synthetic-0123456789abcdef0123456789abcdef';
  const first = buildPlan(workspace);
  assert.deepEqual(first, buildPlan(workspace));
  assert.deepEqual(first.map(x => x.key), ['handoff-open', 'external-awaiting', 'accepted-work']);
  assert.equal(first.every(x => x.handoff.recipientUserId === 'recipient'), true);
  assert.equal(first[1].markExternalUnobserved, true);
  assert.equal(first[2].accept, true);
  assert.equal(first[1].handoff.recipientUserId, 'recipient'); // plan label is replaced by the authenticated session userId at runtime
  assert.match(first[1].handoff.recipientUserId, /^recipient$/); // runtime replaces this label with active membership.userId
  assert.equal(first[1].handoff.recipientUserId, first[2].handoff.recipientUserId);
  assert.equal(first[1].markExternalUnobserved, true);
  assert.equal(first[1].accept, true);
});

test('seed rejects non-private workspace names', () => {
  assert.throws(() => buildPlan('production'), /synthetic-/);
});
