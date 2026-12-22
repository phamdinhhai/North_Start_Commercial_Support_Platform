import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { configuredContentDigester } from './configured-content-digester';
import { createHmacContentDigester, InMemoryWorkspaceKeyring } from '../../ports/content-digester';
import { installContentDigester } from '../../ports/content-digester-runtime';
import { createEnvelope, hashRawPayload } from '../../domain/envelope/envelope';
import { ManualAdapter } from '../../adapters/manual/manual-adapter';
import { argumentsIntact, freezeArguments } from '../../domain/governed-action/canonical-json';
import { previewDigestOf } from '../../domain/governed-action/action-lifecycle';
import { decodeDigest } from '../../ports/versioned-content-digest';

const input = { workspaceId: 'ws', connection: 'manual', externalRecordId: '1', externalEventType: 'message', sourceCapturedAt: '2026-11-19T00:00:00Z', rawPayload: { utterance: 'ok' } };

describe('R4 server-held digest configuration', () => {
  it('fails closed in production/pilot and never prints secrets on malformed config', () => {
    for (const env of [{ NODE_ENV: 'production' }, { DEPLOYMENT_MODE: 'production', NODE_ENV: 'test' }, { DEPLOYMENT_MODE: 'pilot', NODE_ENV: 'test' }, { NODE_ENV: 'pilot', CONTENT_DIGEST_EPHEMERAL: 'true' }, {}]) {
      expect(() => configuredContentDigester(env)).toThrow('content_digest_keys_required');
    }
    for (const mode of ['local', 'test', 'demo']) {
      expect(() => configuredContentDigester({ NODE_ENV: 'production', DEPLOYMENT_MODE: mode, CONTENT_DIGEST_EPHEMERAL: 'true' }))
        .toThrow('content_digest_keys_required');
    }
    expect(() => configuredContentDigester({ CONTENT_DIGEST_KEYS_JSON: 'secret-not-json' })).toThrow('invalid_content_digest_key_configuration');
  });
  it('requires explicit development opt-in, while test keys stay stable within a process instance', () => {
    expect(() => configuredContentDigester({ NODE_ENV: 'development' })).toThrow();
    const d = configuredContentDigester({ NODE_ENV: 'development', CONTENT_DIGEST_EPHEMERAL: 'true' });
    expect(d.digest('a', 'message', 'ok')).toEqual(d.digest('a', 'message', 'ok'));
    expect(d.digest('a', 'message', 'ok').value).not.toEqual(d.digest('b', 'message', 'ok').value);
  });
  it('loads active + retired keys and refuses missing active, duplicate tenant and short keys', () => {
    const entry = { workspaceId: 'ws', activeKid: 'new', keys: [{ kid: 'old', secretBase64: randomBytes(32).toString('base64') }, { kid: 'new', secretBase64: randomBytes(32).toString('base64') }] };
    const env = (rows: unknown) => ({ CONTENT_DIGEST_KEYS_JSON: JSON.stringify(rows) });
    const d = configuredContentDigester(env([entry]));
    expect(d.digest('ws', 'message', 'ok').kid).toBe('new');
    expect(() => d.digest('foreign', 'message', 'ok')).toThrow('digest_key_unavailable');
    for (const rows of [[{ ...entry, activeKid: 'absent' }], [entry, entry], [{ ...entry, keys: [{ kid: 'new', secretBase64: 'YQ==' }] }]]) expect(() => configuredContentDigester(env(rows))).toThrow('invalid_content_digest_key_configuration');
  });

  it('rejects CONTENT_DIGEST_EPHEMERAL=true whenever PROVIDER_EXECUTION_MODE=live or deployment is pilot/staging/production (§3.2)', () => {
    const durableEntry = {
      workspaceId: 'ws-live',
      activeKid: 'k2',
      keys: [
        { kid: 'k1', secretBase64: randomBytes(32).toString('base64') },
        { kid: 'k2', secretBase64: randomBytes(32).toString('base64') },
      ],
    };
    const durableJson = JSON.stringify([durableEntry]);

    for (const env of [
      { NODE_ENV: 'development', DEPLOYMENT_MODE: 'local', PROVIDER_EXECUTION_MODE: 'live', CONTENT_DIGEST_EPHEMERAL: 'true' },
      { NODE_ENV: 'development', DEPLOYMENT_MODE: 'local', PROVIDER_EXECUTION_MODE: 'live' },
      { NODE_ENV: 'development', DEPLOYMENT_MODE: 'local', PROVIDER_EXECUTION_MODE: 'live', CONTENT_DIGEST_EPHEMERAL: 'true', CONTENT_DIGEST_KEYS_JSON: durableJson },
      { NODE_ENV: 'development', DEPLOYMENT_MODE: 'pilot', CONTENT_DIGEST_EPHEMERAL: 'true' },
      { NODE_ENV: 'development', DEPLOYMENT_MODE: 'staging', CONTENT_DIGEST_EPHEMERAL: 'true' },
      { NODE_ENV: 'development', DEPLOYMENT_MODE: 'production', CONTENT_DIGEST_EPHEMERAL: 'true' },
      { NODE_ENV: 'development', DEPLOYMENT_MODE: 'staging', CONTENT_DIGEST_EPHEMERAL: 'true', CONTENT_DIGEST_KEYS_JSON: durableJson },
    ]) {
      expect(() => configuredContentDigester(env)).toThrow('content_digest_keys_required');
    }
  });

  it('verifies both current and rotated historical kid receipts in live mode and preserves UNKNOWN when key is absent', () => {
    const k1Secret = randomBytes(32).toString('base64');
    const k2Secret = randomBytes(32).toString('base64');
    // Process 1: initially running on k1
    const process1 = configuredContentDigester({
      DEPLOYMENT_MODE: 'local',
      PROVIDER_EXECUTION_MODE: 'live',
      CONTENT_DIGEST_KEYS_JSON: JSON.stringify([
        { workspaceId: 'ws-live', activeKid: 'k1', keys: [{ kid: 'k1', secretBase64: k1Secret }] },
      ]),
    });
    const historicalReceipt = process1.digest('ws-live', 'receipt', 'live-receipt-payload-v1');
    expect(historicalReceipt.kid).toBe('k1');

    // Process 2 (after restart + key rotation): k2 active, k1 retained for verification
    const process2 = configuredContentDigester({
      DEPLOYMENT_MODE: 'local',
      PROVIDER_EXECUTION_MODE: 'live',
      CONTENT_DIGEST_KEYS_JSON: JSON.stringify([
        {
          workspaceId: 'ws-live',
          activeKid: 'k2',
          keys: [
            { kid: 'k1', secretBase64: k1Secret },
            { kid: 'k2', secretBase64: k2Secret },
          ],
        },
      ]),
    });
    const currentReceipt = process2.digest('ws-live', 'receipt', 'live-receipt-payload-v2');
    expect(currentReceipt.kid).toBe('k2');
    expect(process2.matches('ws-live', 'receipt', 'live-receipt-payload-v1', historicalReceipt)).toBe(true);
    expect(process2.matches('ws-live', 'receipt', 'tampered', historicalReceipt)).toBe(false);
    expect(process2.matches('ws-live', 'receipt', 'live-receipt-payload-v2', currentReceipt)).toBe(true);
    expect(process2.matches('ws-live', 'receipt', 'live-receipt-payload-v1', { ...historicalReceipt, kid: 'k0-retired' })).toBe('UNKNOWN');
    expect(process2.matches('ws-other', 'receipt', 'live-receipt-payload-v1', historicalReceipt)).toBe('UNKNOWN');
  });

  it('Wave J: rotates HKDF master keys without invalidating historical hkdf-v1 digests and preserves explicit workspace keys', () => {
    const masterV1 = randomBytes(32).toString('base64');
    const masterV2 = randomBytes(32).toString('base64');
    const explicitSecret = randomBytes(32).toString('base64');

    const beforeRotation = configuredContentDigester({
      DEPLOYMENT_MODE: 'production',
      CONTENT_DIGEST_MASTER_KEY_BASE64: masterV1,
    });
    const historicalDigest = beforeRotation.digest('ws-losa247', 'receipt', 'pancake-msg-001');
    expect(historicalDigest.kid).toBe('hkdf-v1');

    const afterRotation = configuredContentDigester({
      DEPLOYMENT_MODE: 'production',
      CONTENT_DIGEST_MASTER_KEYS_JSON: JSON.stringify({
        activeKid: 'hkdf-v2',
        keys: [
          { kid: 'hkdf-v1', secretBase64: masterV1 },
          { kid: 'hkdf-v2', secretBase64: masterV2 },
        ],
      }),
      CONTENT_DIGEST_KEYS_JSON: JSON.stringify([
        { workspaceId: 'ws-explicit', activeKid: 'hkdf-v1', keys: [{ kid: 'hkdf-v1', secretBase64: explicitSecret }] },
      ]),
    });

    const newDigest = afterRotation.digest('ws-losa247', 'receipt', 'pancake-msg-002');
    expect(newDigest.kid).toBe('hkdf-v2');
    expect(afterRotation.matches('ws-losa247', 'receipt', 'pancake-msg-001', historicalDigest)).toBe(true);
    expect(afterRotation.matches('ws-losa247', 'receipt', 'tampered', historicalDigest)).toBe(false);
    expect(afterRotation.matches('ws-losa247', 'receipt', 'pancake-msg-002', newDigest)).toBe(true);

    // Explicit per-workspace key named 'hkdf-v1' must NEVER be shadowed by HKDF derivation
    const explicitOnly = configuredContentDigester({
      DEPLOYMENT_MODE: 'production',
      CONTENT_DIGEST_KEYS_JSON: JSON.stringify([
        { workspaceId: 'ws-explicit', activeKid: 'hkdf-v1', keys: [{ kid: 'hkdf-v1', secretBase64: explicitSecret }] },
      ]),
    });
    const explicitDigest = explicitOnly.digest('ws-explicit', 'receipt', 'explicit-payload');
    expect(afterRotation.matches('ws-explicit', 'receipt', 'explicit-payload', explicitDigest)).toBe(true);
  });
});

describe('R4 customer-content digests and immutable compatibility', () => {
  it('keys all new envelopes by workspace; retries after rotation preserve original evidence bytes', () => {
    const ring = new InMemoryWorkspaceKeyring(); ring.rotate('ws', 'old', randomBytes(32)); ring.rotate('other', 'old', randomBytes(32));
    installContentDigester(createHmacContentDigester(ring));
    const adapter = new ManualAdapter(); const old = adapter.ingest(input);
    expect(old.rawPayloadHash).not.toBe(hashRawPayload(input.rawPayload));
    expect(old.rawPayloadDigest?.algorithm_version).toBe('hmac-sha256-v1');
    expect(createEnvelope({ ...input, workspaceId: 'other' }).rawPayloadHash).not.toBe(old.rawPayloadHash);
    ring.rotate('ws', 'new', randomBytes(32));
    expect(adapter.ingest(input)).toBe(old);
    expect(createEnvelope(input).rawPayloadDigest?.kid).toBe('new');
    expect(() => adapter.ingest({ ...input, rawPayload: { utterance: 'changed' } })).toThrow('different immutable fields');
  });
  it('retains legacy argument verification and verifies keyed arguments/preview with their own retired kid', () => {
    const ring = new InMemoryWorkspaceKeyring(); ring.rotate('ws', 'old', randomBytes(32));
    installContentDigester(createHmacContentDigester(ring));
    const frozen = freezeArguments({ phone: '0123' }, 'ws');
    const argument = { workspaceId: 'ws', arguments: frozen.arguments, canonicalArguments: frozen.canonical, argumentDigest: frozen.digest };
    const before = { status: 'UNKNOWN' as const, reason: 'fixture' };
    const preview = previewDigestOf(frozen.digest, before, [], undefined, 'ws');
    ring.rotate('ws', 'new', randomBytes(32));
    expect(argumentsIntact(argument)).toBe(true);
    expect(argumentsIntact({ ...argument, workspaceId: 'other' })).toBe(false);
    expect(previewDigestOf(frozen.digest, before, [], undefined, 'ws', preview)).toBe(preview);
    expect(() => previewDigestOf(frozen.digest, before, [{ path: 'x', before: null, after: 'changed', beforeKnown: false }], undefined, 'ws', preview)).toThrow('preview digest mismatch');
    const legacy = freezeArguments({ phone: '0123' });
    expect(argumentsIntact({ arguments: legacy.arguments, canonicalArguments: legacy.canonical, argumentDigest: legacy.digest })).toBe(true);
    expect(decodeDigest(frozen.digest)?.kid).toBe('old');
    expect(decodeDigest('hmac-sha256-v1:bad:kid:' + 'a'.repeat(64))).toBeUndefined();
  });
});
