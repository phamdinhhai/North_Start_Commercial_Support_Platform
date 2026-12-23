import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import ts from 'typescript';

const frontendRoot = resolve(import.meta.dirname, '..');

function loadTsModule(relPath) {
  const source = readFileSync(resolve(frontendRoot, relPath), 'utf8');
  const transpiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const mod = { exports: {} };
  const fn = new Function('exports', 'module', transpiled);
  fn(mod.exports, mod);
  return mod.exports;
}

test('P0-1: classifyOutboundReplyError locks composer without rotating idempotencyKey on HttpError.body.code AMBIGUOUS, 5xx, 409, and network errors', () => {
  const { classifyOutboundReplyError } = loadTsModule('src/modules/inbox/outbound-reply-helpers.ts');

  // ra-core HttpError stores JSON payload on err.body (NOT top-level err.code).
  const ambig502 = Object.assign(new Error('Provider ambiguous'), {
    status: 502,
    body: { code: 'PROVIDER_AMBIGUOUS', message: 'Delivery state unknown', dispatchId: 'd-1' },
  });
  const res502 = classifyOutboundReplyError(ambig502);
  assert.equal(res502.kind, 'ambiguous');
  assert.equal(res502.shouldRotateKey, false);
  assert.equal(res502.code, 'PROVIDER_AMBIGUOUS');

  const conflict409 = Object.assign(new Error('Conflict'), {
    status: 409,
    body: { code: 'SEND_IN_FLIGHT_OR_AMBIGUOUS', message: 'In flight' },
  });
  const res409 = classifyOutboundReplyError(conflict409);
  assert.equal(res409.kind, 'ambiguous');
  assert.equal(res409.shouldRotateKey, false);

  const gateway504 = Object.assign(new Error('Gateway Timeout'), { status: 504, body: {} });
  const res504 = classifyOutboundReplyError(gateway504);
  assert.equal(res504.kind, 'ambiguous');
  assert.equal(res504.shouldRotateKey, false);

  const networkErr = new TypeError('Failed to fetch');
  const resNet = classifyOutboundReplyError(networkErr);
  assert.equal(resNet.kind, 'ambiguous');
  assert.equal(resNet.shouldRotateKey, false);

  // Deterministic 422 pre-delivery rejection allows rotating idempotencyKey.
  const reject422 = Object.assign(new Error('Rejected'), {
    status: 422,
    body: { code: 'PROVIDER_REJECTED', message: 'Outside 24h messaging window' },
  });
  const res422 = classifyOutboundReplyError(reject422);
  assert.equal(res422.kind, 'rejected');
  assert.equal(res422.shouldRotateKey, true);
  assert.equal(res422.message, 'Outside 24h messaging window');
});

test('P2-3: formatOutboundDispatchStateBadge separates in-flight states from FAILED', () => {
  const { formatOutboundDispatchStateBadge } = loadTsModule('src/modules/inbox/outbound-reply-helpers.ts');
  assert.deepEqual(formatOutboundDispatchStateBadge('CONFIRMED'), { label: 'Đã gửi', tone: 'confirmed' });
  assert.deepEqual(formatOutboundDispatchStateBadge('AMBIGUOUS'), { label: 'Cần đối soát', tone: 'ambiguous' });
  assert.deepEqual(formatOutboundDispatchStateBadge('MANUAL_REVIEW_REQUIRED'), { label: 'Cần đối soát', tone: 'ambiguous' });
  assert.deepEqual(formatOutboundDispatchStateBadge('RESERVED'), { label: 'Đang xử lý', tone: 'in_flight' });
  assert.deepEqual(formatOutboundDispatchStateBadge('DISPATCH_STARTED'), { label: 'Đang xử lý', tone: 'in_flight' });
  assert.deepEqual(formatOutboundDispatchStateBadge('FAILED'), { label: 'Thất bại', tone: 'failed' });
});
