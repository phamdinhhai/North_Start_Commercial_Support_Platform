import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createMeteredQualificationFetcher, hasRawSecretsInObject, PACKET_DOC_REL, REPO_ROOT, sha256Hex } from './qualification-gate-guard.mjs';
import { runPancakeBoundedQualification } from './run-pancake-bounded-qualification.mjs';
import { runMediaBoundedQualification } from './run-media-bounded-qualification.mjs';
import { runMetaBoundedQualification } from './run-meta-bounded-qualification.mjs';
import { runTikTokBoundedQualification } from './run-tiktok-bounded-qualification.mjs';

const throwingFetch = async () => {
  throw new Error('EXTERNAL_NETWORK_MUST_NOT_BE_CALLED');
};

test('all 4 runners fail closed in --mode=live under held Owner Gates with ZERO network calls', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ns-qual-live-hold-'));
  try {
    const r1 = await runPancakeBoundedQualification([`--mode=live`, `--output=${path.join(tmp, 'p1.json')}`], { fetchImpl: throwingFetch });
    const r2 = await runMediaBoundedQualification([`--mode=live`, `--output=${path.join(tmp, 'p2.json')}`], { fetchImpl: throwingFetch });
    const r3 = await runMetaBoundedQualification([`--mode=live`, `--output=${path.join(tmp, 'p3.json')}`], { fetchImpl: throwingFetch });
    const r4 = await runTikTokBoundedQualification([`--mode=live`, `--route=mcp`, `--output=${path.join(tmp, 'p4.json')}`], { fetchImpl: throwingFetch });

    for (const r of [r1, r2, r3, r4]) {
      assert.equal(r.exitCode, 10);
      assert.equal(r.receipt.status, 'BLOCKED');
      assert.equal(r.receipt.budgets.used.externalRequestsIssued, 0);
      assert.ok(r.receipt.gate.blockedReasons.some((x) => x.startsWith('GATE_IN_HOLD:')));
    }
    assert.ok(r1.receipt.gate.blockedReasons.includes('O_CRED_NOT_CLOSED_IN_QUEUE'));
    assert.ok(r2.receipt.gate.blockedReasons.includes('PACKET1_RECEIPT_REQUIRED_FOR_MEDIA_LIVE'));
    assert.ok(r4.receipt.gate.blockedReasons.includes('O_CRED_NOT_CLOSED_IN_QUEUE'));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('all 4 runners reject raw secrets, wildcard resources, expired grants, and POST methods fail-closed', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ns-qual-sec-'));
  try {
    const badGrant = path.join(tmp, 'bad-grant.json');
    fs.writeFileSync(badGrant, JSON.stringify({
      gateId: 'O-META',
      decisionRef: 'DEC-1',
      packetSha256: '0'.repeat(64),
      authorizedRoute: 'meta-direct-graph',
      resource: { resourceId: 'act_*' },
      issuedAt: '2026-12-01T00:00:00.000Z',
      expiresAt: '2026-12-02T00:00:00.000Z',
      access_token: 'EAAB_LEAKED_TOKEN_SHOULD_FAIL_1234567890',
    }));
    const r = await runMetaBoundedQualification([`--mode=live`, `--grant-file=${badGrant}`], { fetchImpl: throwingFetch });
    assert.equal(r.exitCode, 10);
    assert.ok(r.receipt.gate.blockedReasons.includes('RAW_SECRET_IN_GRANT_FORBIDDEN'));
    assert.ok(r.receipt.gate.blockedReasons.includes('INVALID_SINGLE_RESOURCE_ID'));
    assert.ok(r.receipt.gate.blockedReasons.includes('PACKET_SHA256_MISMATCH'));
    assert.ok(r.receipt.gate.blockedReasons.includes('GRANT_EXPIRED_OR_NOT_YET_ACTIVE'));

    const fetcher = createMeteredQualificationFetcher({
      mode: 'live',
      allowedOrigins: ['https://graph.facebook.com'],
      budgets: { maxGets: 2, maxBytes: 1024, maxConcurrency: 1 },
      fetchImpl: throwingFetch,
    });
    await assert.rejects(() => fetcher.requestGet('https://graph.facebook.com/v25.0/act_1', { method: 'POST' }), /WRITE_METHOD_FORBIDDEN/);
    assert.equal(fetcher.usage.writeAttempted, true);
    assert.equal(fetcher.usage.externalRequestsIssued, 0);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('all 4 runners succeed in --mode=dry-run with exact reconciliation math, Packet 1->2 handoff, and UNKNOWN when comparator omitted', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ns-qual-dry-'));
  try {
    const p1Out = path.join(tmp, 'p1-receipt.json');
    const p1Comp = path.join(tmp, 'p1-comp.json');
    fs.writeFileSync(p1Comp, JSON.stringify({ conversationIds: ['conv-dry-01'], messageIds: ['msg-dry-01', 'msg-dry-02'] }));

    const r1 = await runPancakeBoundedQualification([`--mode=dry-run`, `--comparator=${p1Comp}`, `--output=${p1Out}`, '--rollback-check']);
    assert.equal(r1.exitCode, 0);
    assert.equal(r1.receipt.status, 'DRY_RUN_READY');
    assert.equal(r1.receipt.reconciliation.status, 'EXACT_MATCH');
    assert.equal(r1.receipt.observed.mediaHandoffRefs.length, 1);
    assert.equal(r1.receipt.rollbackCheck.passed, true);

    const r2 = await runMediaBoundedQualification([`--mode=dry-run`, `--packet1-receipt=${p1Out}`, '--rollback-check']);
    assert.equal(r2.exitCode, 0);
    assert.equal(r2.receipt.observed.distinctPrimaryIdsCount, 1);
    assert.equal(r2.receipt.rollbackCheck.mediaCachePurged, 'NOT_APPLICABLE_DRY_RUN');

    // Meta CSV exact match + TikTok omitted comparator -> UNKNOWN
    const metaCsv = path.join(tmp, 'meta.csv');
    fs.writeFileSync(metaCsv, 'date,entity_id,currency,spend,impressions,clicks,conversions\n2026-12-11,cmp_meta_1,VND,1500000,12000,240,12\n');
    const r3 = await runMetaBoundedQualification([`--mode=dry-run`, `--comparator=${metaCsv}`, '--rollback-check']);
    assert.equal(r3.exitCode, 0);
    assert.equal(r3.receipt.reconciliation.status, 'EXACT_MATCH');
    assert.equal(r3.receipt.observed.completeness, 'COMPLETE');

    const r4 = await runTikTokBoundedQualification([`--mode=dry-run`, '--route=direct-oauth', '--rollback-check']);
    assert.equal(r4.exitCode, 0);
    assert.equal(r4.receipt.reconciliation.status, 'UNKNOWN');
    assert.equal(r4.receipt.observed.completeness, 'UNKNOWN');
    assert.equal(r4.receipt.observed.nativeMetricsSeparateFromCrmLead, true);

    // Verify packet SHA matches live doc on disk
    const actualSha = sha256Hex(fs.readFileSync(path.join(REPO_ROOT, PACKET_DOC_REL)));
    assert.equal(r1.receipt.gate.packetSha256Actual, actualSha);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('P1-3 & P1-2 regressions: stateless secret check, mandatory HMAC when verify key set, and real live media byte inspection', async () => {
  // P1-3a: Sequential calls on identical raw Bearer token must ALWAYS return true (no /g lastIndex drift)
  const sample = { note: 'Bearer abcdef1234567890_secret_token' };
  for (let i = 0; i < 6; i += 1) {
    assert.equal(hasRawSecretsInObject(sample), true);
  }

  // P1-3b & P1-2: Missing HMAC fails closed; live media runner inspects real bytes and catches MIME spoofing
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ns-qual-p1-'));
  try {
    const packetSha = sha256Hex(fs.readFileSync(path.join(REPO_ROOT, PACKET_DOC_REL)));
    const openQueue = path.join(tmp, 'queue.json');
    fs.writeFileSync(openQueue, JSON.stringify({
      decisions: [
        { id: 'O-CRED', status: 'APPROVED', decision_ref: 'DEC-CRED' },
        { id: 'O-MEDIA', status: 'APPROVED', decision_ref: 'DEC-MEDIA' },
      ],
    }));
    const p1Receipt = path.join(tmp, 'p1.json');
    fs.writeFileSync(p1Receipt, JSON.stringify({
      gate: { gateId: 'O-PAN' },
      scope: { resourceId: 'page_123' },
      observed: { mediaHandoffRefs: [{ assetRef: 'a1', sourceUrl: 'https://content.pancake.vn/img1.jpg', declaredMime: 'image/jpeg' }] },
      security: { receiptSha256: 'a'.repeat(64) },
    }));
    const grantPath = path.join(tmp, 'grant.json');
    fs.writeFileSync(grantPath, JSON.stringify({
      gateId: 'O-MEDIA',
      decisionRef: 'DEC-MEDIA',
      packetSha256: packetSha,
      authorizedRoute: 'pancake-media-pinned-ip',
      resource: { resourceId: 'page_123' },
      issuedAt: new Date(Date.now() - 60_000).toISOString(),
      expiresAt: new Date(Date.now() + 3600_000).toISOString(),
    }));

    // Missing HMAC when NORTH_START_GRANT_VERIFY_KEY is set -> BLOCKED (MISSING_GRANT_HMAC)
    const missingHmac = await runMediaBoundedQualification(
      ['--mode=live', `--grant-file=${grantPath}`, `--packet1-receipt=${p1Receipt}`, `--queue-file=${openQueue}`],
      { env: { NORTH_START_GRANT_VERIFY_KEY: 'test-verify-key' }, fetchImpl: throwingFetch },
    );
    assert.equal(missingHmac.exitCode, 10);
    assert.ok(missingHmac.receipt.gate.blockedReasons.includes('MISSING_GRANT_HMAC'));

    // Spoofed HTML bytes returned for declared image/jpeg -> MUST catch MIME_MISMATCH (never fabricate QUALIFIED_EXACT!)
    let fetchCalls = 0;
    const spoofedFetch = async () => {
      fetchCalls += 1;
      return { status: 200, headers: new Headers(), arrayBuffer: async () => Buffer.from('<html>not-a-jpeg</html>') };
    };
    const spoofRes = await runMediaBoundedQualification(
      ['--mode=live', `--grant-file=${grantPath}`, `--packet1-receipt=${p1Receipt}`, `--queue-file=${openQueue}`],
      { env: {}, fetchImpl: spoofedFetch },
    );
    assert.equal(fetchCalls, 1);
    assert.equal(spoofRes.receipt.status, 'QUALIFIED_WITH_DISCREPANCIES');
    assert.equal(spoofRes.receipt.qualificationTier, 'LIVE_SUBSET_DISCREPANCY');
    assert.equal(spoofRes.receipt.observed.magicByteVerifiedCount, 0);
    assert.equal(spoofRes.receipt.observed.mimeMismatchCount, 1);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Workstream B hardening: rate throttle, 429 stop-condition, grant templates, mutable-context & 4-tier status', async () => {
  // 1. Grant template emission across all 4 runners (incl. TikTok MCP tool allowlist)
  const [tPan, tMed, tMeta, tTikDirect, tTikMcp] = await Promise.all([
    runPancakeBoundedQualification(['--emit-grant-template']),
    runMediaBoundedQualification(['--emit-grant-template']),
    runMetaBoundedQualification(['--emit-grant-template']),
    runTikTokBoundedQualification(['--emit-grant-template', '--route=direct-oauth']),
    runTikTokBoundedQualification(['--emit-grant-template', '--route=mcp']),
  ]);
  assert.equal(tPan.receipt.template.gateId, 'O-PAN');
  assert.equal(tMed.receipt.template.gateId, 'O-MEDIA');
  assert.equal(tMeta.receipt.template.gateId, 'O-META');
  assert.equal(tTikDirect.receipt.template.authorizedRoute, 'tiktok-direct-oauth-v1.3');
  assert.equal(tTikMcp.receipt.template.authorizedRoute, 'tiktok-mcp');
  assert.deepEqual(tTikMcp.receipt.template.mcpAllowedTools, ['advertiser_info_get', 'campaign_get', 'report_integrated_get']);

  // 2. Pancake dry-run preserves redacted-safe mediaHandoffRefs.sourceUrl + mutable context + FIXTURE_VERIFIED tier
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ns-wb-'));
  try {
    const compPath = path.join(tmp, 'pancake-comp.json');
    fs.writeFileSync(compPath, JSON.stringify({
      conversationIds: ['conv-dry-01'],
      messageIds: ['msg-dry-01', 'msg-dry-02'],
      customerIds: ['cust-dry-01'],
      tags: ['quan-tam-ielts'],
    }));
    const panDry = await runPancakeBoundedQualification(['--mode=dry-run', `--comparator=${compPath}`]);
    assert.equal(panDry.exitCode, 0);
    assert.equal(panDry.receipt.qualificationTier, 'FIXTURE_VERIFIED');
    assert.equal(panDry.receipt.observed.mediaHandoffRefs[0].sourceUrl, 'https://content.pancake.vn/dry/avatar-1.jpg');

    // 3. Rate throttle & HTTP 429 hard stop condition in metered fetcher
    let fakeNow = 1000;
    const sleeps = [];
    const fetcher = createMeteredQualificationFetcher({
      mode: 'live',
      allowedOrigins: ['https://graph.facebook.com'],
      budgets: { maxGets: 5, maxBytes: 1024 * 1024, maxConcurrency: 1, maxCallsPerSec: 2 },
      nowFn: () => fakeNow,
      sleepFn: async (ms) => { sleeps.push(ms); fakeNow += ms; },
      fetchImpl: async (url) => {
        if (url.includes('trigger429')) return { status: 429, headers: new Headers(), arrayBuffer: async () => Buffer.from('{}') };
        return { status: 200, headers: new Headers(), arrayBuffer: async () => Buffer.from('{"ok":true}') };
      },
    });
    await fetcher.requestGet('https://graph.facebook.com/v25.0/act_1');
    fakeNow += 100; // < 500ms interval for 2 req/s -> must sleep 400ms
    await fetcher.requestGet('https://graph.facebook.com/v25.0/act_1');
    assert.deepEqual(sleeps, [400]);
    assert.equal(fetcher.usage.throttleWaitMs, 400);
    await assert.rejects(() => fetcher.requestGet('https://graph.facebook.com/v25.0/trigger429'), /STOP_CONDITION_HTTP_429/);
    assert.equal(fetcher.usage.stopConditionTriggered, true);
    assert.equal(fetcher.usage.stopReason, 'STOP_CONDITION_HTTP_429');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
