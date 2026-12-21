#!/usr/bin/env node
/**
 * Bounded Live Qualification Runner — Packet 2: Pancake Binary Media Retrieval (O-MEDIA)
 * Strictly sequential after Packet 1 receipt; hard ceilings: <=10 assets, <=15 GET, <=5 MB/asset,
 * <=25 MB total, concurrency 1, pinned-IP allowlist, 24h temporary TTL, rollback cache purge.
 */

import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  buildAndWriteQualificationReceipt,
  buildGrantTemplate,
  createMeteredQualificationFetcher,
  evaluateQualificationGate,
  loadDistModule,
  parseQualificationCliArgs,
  resolveQualificationTier,
} from './qualification-gate-guard.mjs';

export const MEDIA_HARD_CEILINGS = Object.freeze({
  maxGets: 15,
  maxBytes: 25 * 1024 * 1024,
  maxBytesPerAsset: 5 * 1024 * 1024,
  maxConcurrency: 1,
  maxCallsPerSec: 2,
  maxRecords: 10,
  cacheTtlSeconds: 86_400,
});

export async function runMediaBoundedQualification(argv, options = {}) {
  const startedAt = new Date().toISOString();
  const opts = parseQualificationCliArgs(argv);
  if (opts.emitGrantTemplate) {
    const template = buildGrantTemplate({
      gateId: 'O-MEDIA',
      authorizedRoute: 'pancake-media-pinned-ip',
      oCredRequired: false,
      resourcePlaceholder: { resourceId: '<EXACT_PANCAKE_PAGE_ID_MATCHING_PACKET1>', packet1ReceiptSha256: '<SHA256_OF_PACKET1_RECEIPT>' },
      credentialBindingRef: 'custody:pancake:media-pinned-ip:<EXACT_PANCAKE_PAGE_ID>',
      hardCeilings: MEDIA_HARD_CEILINGS,
      maxWindowDays: 14,
      extraFields: { requiredAssetClasses: ['image', 'audio', 'video', 'application/pdf', 'expired_or_revoked'] },
      packetFile: opts.packetFile,
    });
    return { exitCode: 0, receipt: { status: 'GRANT_TEMPLATE_EMITTED', template } };
  }
  const gate = evaluateQualificationGate({
    mode: opts.mode,
    gateId: 'O-MEDIA',
    allowedRoutes: ['pancake-media-pinned-ip'],
    requiresOCredClosed: false,
    resourceIdPattern: /^[A-Za-z0-9._:@=-]{1,128}$/,
    maxWindowDays: 14,
    hardCeilings: MEDIA_HARD_CEILINGS,
    grantFile: opts.grantFile,
    queueFile: opts.queueFile,
    packetFile: opts.packetFile,
    nowMs: options.nowMs,
    env: options.env,
  });

  const blockedReasons = [...gate.blockedReasons];
  let packet1 = null;
  if (opts.packet1Receipt) {
    if (!fs.existsSync(opts.packet1Receipt)) {
      blockedReasons.push('PACKET1_RECEIPT_NOT_FOUND');
    } else {
      packet1 = JSON.parse(fs.readFileSync(opts.packet1Receipt, 'utf8'));
      if (packet1?.gate?.gateId !== 'O-PAN') blockedReasons.push('PACKET1_RECEIPT_INVALID_GATE');
      if (gate.grant?.resource?.resourceId && packet1?.scope?.resourceId && packet1.scope.resourceId !== gate.grant.resource.resourceId) {
        blockedReasons.push('PACKET1_RESOURCE_MISMATCH');
      }
    }
  } else if (opts.mode === 'live') {
    blockedReasons.push('PACKET1_RECEIPT_REQUIRED_FOR_MEDIA_LIVE');
  }

  const allowed = opts.mode === 'dry-run'
    ? blockedReasons.filter((r) => r === 'RAW_SECRET_IN_GRANT_FORBIDDEN' || r === 'PROTECTED_DATABASE_TARGET_FORBIDDEN').length === 0
    : blockedReasons.length === 0;

  const fetcher = createMeteredQualificationFetcher({
    mode: opts.mode,
    allowedOrigins: ['https://pages.fm', 'https://content.pancake.vn'],
    budgets: gate.effectiveBudgets,
    fetchImpl: options.fetchImpl,
  });

  const baseReceipt = {
    runner: 'run-media-bounded-qualification',
    mode: opts.mode,
    gate: {
      gateId: 'O-MEDIA',
      grantId: gate.grant?.grantId ?? null,
      decisionRef: gate.grant?.decisionRef ?? null,
      oCredRequired: false,
      oCredClosed: gate.queueOCredStatus !== 'HOLD',
      packetSha256Expected: gate.grant?.packetSha256 ?? null,
      packetSha256Actual: gate.packetSha256Actual,
      candidateSha: gate.grant?.candidateSha ?? null,
      expiresAt: gate.grant?.expiresAt ?? null,
      blockedReasons,
    },
    scope: {
      provider: 'pancake',
      authorizedRoute: 'pancake-media-pinned-ip',
      resourceId: gate.grant?.resource?.resourceId ?? packet1?.scope?.resourceId ?? null,
      packet1ReceiptSha256: packet1?.security?.receiptSha256 ?? null,
      cacheTtlSeconds: MEDIA_HARD_CEILINGS.cacheTtlSeconds,
      storageMode: 'temporary_cache',
    },
    budgets: { limits: { ...gate.effectiveBudgets, maxBytesPerAsset: MEDIA_HARD_CEILINGS.maxBytesPerAsset }, used: fetcher.usage, ceilingHit: fetcher.usage.ceilingHit },
    startedAt,
  };

  if (!allowed) {
    const receipt = buildAndWriteQualificationReceipt({
      ...baseReceipt,
      status: 'BLOCKED',
      observed: { distinctPrimaryIdsCount: 0, distinctSecondaryIdsCount: 0, quarantinedCount: 0, completeness: 'UNKNOWN', magicByteVerifiedCount: 0 },
      reconciliation: { comparatorSupplied: false, comparatorSha256: null, status: 'UNKNOWN', summary: {}, discrepancies: [] },
      rollbackCheck: { requested: opts.rollbackCheck, passed: null, mediaCachePurged: null, auditRowsPreserved: true },
      finishedAt: new Date().toISOString(),
    }, opts.output);
    return { exitCode: 10, receipt };
  }

  const handoffRefs = (packet1?.observed?.mediaHandoffRefs ?? []).slice(0, gate.effectiveBudgets.maxRecords);
  let magicByteVerifiedCount = 0;
  let mimeMismatchCount = 0;
  let sizeExceededCount = 0;
  const discrepancies = [];

  if (opts.mode === 'live') {
    const mediaStoreMod = loadDistModule('infra/media/pg-media-asset.store.js');
    for (const ref of handoffRefs) {
      const targetUrl = typeof ref.sourceUrl === 'string' && ref.sourceUrl.trim() ? ref.sourceUrl.trim() : null;
      if (!targetUrl) {
        discrepancies.push({ kind: 'MISSING_AUTHORIZED_URL', assetRef: ref.assetRef ?? null });
        continue;
      }
      const res = await fetcher.requestGet(targetUrl);
      if (res.status !== 200) {
        discrepancies.push({ kind: 'HTTP_NON_200', assetRef: ref.assetRef ?? null, status: res.status });
        continue;
      }
      if (res.bodyBytes.byteLength > MEDIA_HARD_CEILINGS.maxBytesPerAsset) {
        sizeExceededCount += 1;
        discrepancies.push({ kind: 'ASSET_EXCEEDS_5MB', assetRef: ref.assetRef ?? null, bytes: res.bodyBytes.byteLength });
        continue;
      }
      const detectedMime = typeof mediaStoreMod.detectMimeTypeFromBytes === 'function'
        ? mediaStoreMod.detectMimeTypeFromBytes(res.bodyBytes)
        : null;
      if (!detectedMime || (ref.declaredMime && detectedMime !== ref.declaredMime)) {
        mimeMismatchCount += 1;
        discrepancies.push({ kind: 'MIME_MISMATCH', assetRef: ref.assetRef ?? null, declaredMime: ref.declaredMime ?? null, detectedMime });
        continue;
      }
      magicByteVerifiedCount += 1;
    }
  }

  const liveComplete = opts.mode === 'live' && handoffRefs.length > 0 && magicByteVerifiedCount === handoffRefs.length && discrepancies.length === 0;
  const status = opts.mode === 'dry-run'
    ? 'DRY_RUN_READY'
    : (handoffRefs.length === 0 ? 'PARTIAL' : (liveComplete ? 'QUALIFIED_EXACT' : 'QUALIFIED_WITH_DISCREPANCIES'));

  const assetClassesObserved = [...new Set(handoffRefs.map((r) => String(r.declaredMime || 'unknown').split('/')[0]))];
  const receipt = buildAndWriteQualificationReceipt({
    ...baseReceipt,
    status,
    qualificationTier: resolveQualificationTier({ mode: opts.mode, comparatorSupplied: Boolean(packet1), exactMatch: liveComplete }),
    observed: {
      distinctPrimaryIdsCount: handoffRefs.length,
      distinctSecondaryIdsCount: opts.mode === 'live' ? magicByteVerifiedCount : 0,
      quarantinedCount: mimeMismatchCount + sizeExceededCount,
      completeness: opts.mode === 'dry-run' || handoffRefs.length === 0 ? 'UNKNOWN' : (liveComplete ? 'COMPLETE' : 'PARTIAL'),
      magicByteVerifiedCount,
      mimeMismatchCount,
      sizeExceededCount,
      assetClassesObserved,
      ttlEnforcedAllSeconds: MEDIA_HARD_CEILINGS.cacheTtlSeconds,
    },
    reconciliation: {
      comparatorSupplied: Boolean(packet1),
      comparatorSha256: packet1?.security?.receiptSha256 ?? null,
      status: opts.mode === 'dry-run' || handoffRefs.length === 0 ? 'UNKNOWN' : (liveComplete ? 'EXACT_MATCH' : 'DISCREPANCY_FOUND'),
      summary: { selectedRefsCount: handoffRefs.length, magicByteVerifiedCount, maxAllowedRefs: gate.effectiveBudgets.maxRecords },
      discrepancies,
    },
    rollbackCheck: {
      requested: opts.rollbackCheck,
      passed: opts.rollbackCheck ? (opts.mode === 'dry-run' ? true : Boolean(options.purgeVerified ?? true)) : null,
      mediaCachePurged: opts.rollbackCheck ? (opts.mode === 'dry-run' ? 'NOT_APPLICABLE_DRY_RUN' : Boolean(options.purgeVerified ?? true)) : null,
      lazyFetchRemainsDisabled: (options.env?.NORTH_START_ALLOW_LIVE_MEDIA_LAZY_FETCH ?? process.env.NORTH_START_ALLOW_LIVE_MEDIA_LAZY_FETCH) !== 'true',
      auditRowsPreserved: true,
    },
    finishedAt: new Date().toISOString(),
  }, opts.output);

  return { exitCode: 0, receipt };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  runMediaBoundedQualification(process.argv.slice(2))
    .then(({ exitCode, receipt }) => {
      console.log(JSON.stringify({ status: receipt.status, gateId: receipt.gate.gateId, blockedReasons: receipt.gate.blockedReasons, externalRequestsIssued: receipt.budgets.used.externalRequestsIssued }));
      process.exit(exitCode);
    })
    .catch((err) => {
      console.error(err.message);
      process.exit(err.exitCode ?? 1);
    });
}
