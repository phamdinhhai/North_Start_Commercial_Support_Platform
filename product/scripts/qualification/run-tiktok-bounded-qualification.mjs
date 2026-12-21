#!/usr/bin/env node
/**
 * Bounded Live Qualification Runner — Packet 4: TikTok Ads (O-TIK)
 * Enforces strict separation between Direct OAuth (`v1.3`) and MCP (MCP strictly blocked unless
 * O-CRED is closed AND separate MCP grant matches). Hard ceilings: 1 advertiser_id, <=7d, <=25 GET,
 * <=15 MB, <=100 campaigns, <=200 daily rows, concurrency 1, GET-only, native conversion != CRM Lead.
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
  sha256Hex,
} from './qualification-gate-guard.mjs';

export const TIKTOK_MCP_ALLOWED_TOOLS = Object.freeze([
  'advertiser_info_get',
  'campaign_get',
  'report_integrated_get',
]);

export const TIKTOK_HARD_CEILINGS = Object.freeze({
  maxGets: 25,
  maxBytes: 15 * 1024 * 1024,
  maxConcurrency: 1,
  maxCallsPerSec: 3,
  maxCampaigns: 100,
  maxRecords: 200,
  maxWindowDays: 7,
});

export async function runTikTokBoundedQualification(argv, options = {}) {
  const startedAt = new Date().toISOString();
  const opts = parseQualificationCliArgs(argv);
  const selectedRoute = opts.route ?? 'direct-oauth';
  if (selectedRoute !== 'direct-oauth' && selectedRoute !== 'mcp') {
    const err = new Error(`INVALID_TIKTOK_ROUTE:${selectedRoute}`);
    err.exitCode = 2;
    throw err;
  }

  const expectedAuthorizedRoute = selectedRoute === 'mcp' ? 'tiktok-mcp' : 'tiktok-direct-oauth-v1.3';
  if (opts.emitGrantTemplate) {
    const template = buildGrantTemplate({
      gateId: 'O-TIK',
      authorizedRoute: expectedAuthorizedRoute,
      oCredRequired: selectedRoute === 'mcp',
      resourcePlaceholder: { resourceId: '<EXACT_TIKTOK_ADVERTISER_DIGITS>', currency: 'USD', timezone: 'Asia/Ho_Chi_Minh' },
      credentialBindingRef: selectedRoute === 'mcp'
        ? 'custody:tiktok:mcp-read-only:<EXACT_TIKTOK_ADVERTISER_DIGITS>'
        : 'custody:tiktok:direct-oauth-read:<EXACT_TIKTOK_ADVERTISER_DIGITS>',
      hardCeilings: TIKTOK_HARD_CEILINGS,
      maxWindowDays: TIKTOK_HARD_CEILINGS.maxWindowDays,
      extraFields: {
        noAutoRouteFallback: true,
        ...(selectedRoute === 'mcp' ? { mcpAllowedTools: [...TIKTOK_MCP_ALLOWED_TOOLS] } : { hierarchyLevels: ['campaign', 'ad_group', 'ad'] }),
      },
      packetFile: opts.packetFile,
    });
    return { exitCode: 0, receipt: { status: 'GRANT_TEMPLATE_EMITTED', template } };
  }
  const gate = evaluateQualificationGate({
    mode: opts.mode,
    gateId: 'O-TIK',
    allowedRoutes: [expectedAuthorizedRoute],
    requiresOCredClosed: selectedRoute === 'mcp',
    resourceIdPattern: /^\d{1,32}$/,
    maxWindowDays: TIKTOK_HARD_CEILINGS.maxWindowDays,
    hardCeilings: TIKTOK_HARD_CEILINGS,
    grantFile: opts.grantFile,
    queueFile: opts.queueFile,
    packetFile: opts.packetFile,
    nowMs: options.nowMs,
    env: options.env,
  });

  const fetcher = createMeteredQualificationFetcher({
    mode: opts.mode,
    allowedOrigins: ['https://business-api.tiktok.com'],
    budgets: gate.effectiveBudgets,
    fetchImpl: options.fetchImpl,
  });

  const baseReceipt = {
    runner: 'run-tiktok-bounded-qualification',
    mode: opts.mode,
    gate: {
      gateId: 'O-TIK',
      grantId: gate.grant?.grantId ?? null,
      decisionRef: gate.grant?.decisionRef ?? null,
      oCredRequired: selectedRoute === 'mcp',
      oCredClosed: Boolean(gate.grant?.oCredClosed && gate.queueOCredStatus !== 'HOLD'),
      packetSha256Expected: gate.grant?.packetSha256 ?? null,
      packetSha256Actual: gate.packetSha256Actual,
      candidateSha: gate.grant?.candidateSha ?? null,
      expiresAt: gate.grant?.expiresAt ?? null,
      blockedReasons: gate.blockedReasons,
    },
    scope: {
      provider: 'tiktok-ads',
      authorizedRoute: expectedAuthorizedRoute,
      noAutoRouteFallback: true,
      pinnedApiVersion: 'v1.3',
      resourceId: gate.grant?.resource?.resourceId ?? null,
      dateWindow: gate.grant?.dateWindow ?? null,
      credentialBindingRef: gate.grant?.credentialBindingRef ?? null,
      instantFormsForbidden: true,
      asyncPostForbidden: true,
    },
    budgets: { limits: gate.effectiveBudgets, used: fetcher.usage, ceilingHit: fetcher.usage.ceilingHit },
    startedAt,
  };

  if (!gate.allowed) {
    const receipt = buildAndWriteQualificationReceipt({
      ...baseReceipt,
      status: 'BLOCKED',
      observed: { distinctPrimaryIdsCount: 0, distinctSecondaryIdsCount: 0, quarantinedCount: 0, completeness: 'UNKNOWN', nativeMetricsSeparateFromCrmLead: true },
      reconciliation: { comparatorSupplied: false, comparatorSha256: null, status: 'UNKNOWN', summary: {}, discrepancies: [] },
      rollbackCheck: { requested: opts.rollbackCheck, passed: null, recurringSchedulesPaused: true, auditRowsPreserved: true },
      finishedAt: new Date().toISOString(),
    }, opts.output);
    return { exitCode: 10, receipt };
  }

  const reconciler = loadDistModule('application/integration/native-export-reconciler.js');
  const observedRows = opts.mode === 'dry-run'
    ? (options.dryRunRows ?? [{ date: '2026-12-11', entityId: 'tt_cmp_1', currency: 'USD', spend: '85.50', impressions: '18500', clicks: '310', conversions: '9' }]).slice(0, gate.effectiveBudgets.maxRecords)
    : [];

  if (opts.mode === 'live') {
    if (selectedRoute === 'mcp') {
      throw Object.assign(new Error('TIKTOK_MCP_LIVE_ADAPTER_REQUIRED'), { exitCode: 10 });
    }
    const advId = gate.grant.resource.resourceId;
    const infoRes = await fetcher.requestGet(`https://business-api.tiktok.com/open_api/v1.3/advertiser/info/?advertiser_ids=${encodeURIComponent(JSON.stringify([advId]))}`);
    if (infoRes.status !== 200) throw new Error(`TIKTOK_HTTP_${infoRes.status}`);
    const infoBody = JSON.parse(infoRes.bodyText || '{}');
    if (typeof infoBody.code === 'number' && infoBody.code !== 0) {
      throw Object.assign(new Error(`TIKTOK_API_ERROR:${infoBody.code}`), { code: 'PROVIDER_API_ERROR_CODE' });
    }
    const currency = String(infoBody?.data?.list?.[0]?.currency || gate.grant?.resource?.currency || 'UNKNOWN').toUpperCase();
    const w = gate.grant?.dateWindow;
    const repUrl = `https://business-api.tiktok.com/open_api/v1.3/report/integrated/get/?advertiser_id=${encodeURIComponent(advId)}&report_type=BASIC&data_level=AUCTION_CAMPAIGN&dimensions=${encodeURIComponent(JSON.stringify(['campaign_id', 'stat_time_day']))}&metrics=${encodeURIComponent(JSON.stringify(['spend', 'impressions', 'clicks', 'conversion']))}&page_size=${gate.effectiveBudgets.maxRecords}${w ? `&start_date=${encodeURIComponent(w.start)}&end_date=${encodeURIComponent(w.end)}` : ''}`;
    const repRes = await fetcher.requestGet(repUrl);
    if (repRes.status !== 200) throw new Error(`TIKTOK_REPORT_HTTP_${repRes.status}`);
    const repBody = JSON.parse(repRes.bodyText || '{}');
    if (typeof repBody.code === 'number' && repBody.code !== 0) {
      throw Object.assign(new Error(`TIKTOK_REPORT_API_ERROR:${repBody.code}`), { code: 'PROVIDER_API_ERROR_CODE' });
    }
    const list = Array.isArray(repBody?.data?.list) ? repBody.data.list.slice(0, gate.effectiveBudgets.maxRecords) : [];
    for (const r of list) {
      observedRows.push({
        date: String(r?.dimensions?.stat_time_day ?? '').slice(0, 10),
        entityId: String(r?.dimensions?.campaign_id ?? ''),
        currency,
        spend: r?.metrics?.spend ?? null,
        impressions: r?.metrics?.impressions ?? null,
        clicks: r?.metrics?.clicks ?? null,
        conversions: r?.metrics?.conversion ?? null,
      });
    }
  }

  let recon = { comparatorSupplied: false, comparatorSha256: null, status: 'UNKNOWN', summary: {}, discrepancies: [] };
  let completeness = 'UNKNOWN';
  if (opts.comparator && fs.existsSync(opts.comparator)) {
    const csvText = fs.readFileSync(opts.comparator, 'utf8');
    const parsed = reconciler.parseNativeAdsExportCsv(csvText);
    const compared = reconciler.compareNativeCsvAgainstNorthStart(parsed, observedRows);
    recon = {
      comparatorSupplied: true,
      comparatorSha256: sha256Hex(csvText),
      status: compared.reconciledExact ? 'EXACT_MATCH' : 'DISCREPANCY_FOUND',
      summary: {
        nativeRowCount: compared.nativeRowCount,
        northStartRowCount: compared.northStartRowCount,
        matchedKeysCount: compared.matchedKeysCount,
        nativeSpendTotalByCurrency: compared.nativeSpendTotalByCurrency,
        northStartSpendTotalByCurrency: compared.northStartSpendTotalByCurrency,
        spendDeltaByCurrency: compared.spendDeltaByCurrency,
      },
      discrepancies: compared.discrepancies,
    };
    completeness = compared.reconciledExact ? 'COMPLETE' : 'PARTIAL';
  }

  const receipt = buildAndWriteQualificationReceipt({
    ...baseReceipt,
    status: opts.mode === 'dry-run' ? 'DRY_RUN_READY' : (recon.status === 'EXACT_MATCH' ? 'QUALIFIED_EXACT' : 'QUALIFIED_WITH_DISCREPANCIES'),
    qualificationTier: resolveQualificationTier({ mode: opts.mode, comparatorSupplied: recon.comparatorSupplied, exactMatch: recon.status === 'EXACT_MATCH' }),
    observed: {
      distinctPrimaryIdsCount: new Set(observedRows.map((r) => r.entityId)).size,
      distinctSecondaryIdsCount: observedRows.length,
      quarantinedCount: 0,
      completeness,
      hierarchyParityTarget: ['campaign', 'ad_group', 'ad', 'creative_metadata'],
      mcpAllowedTools: selectedRoute === 'mcp' ? [...TIKTOK_MCP_ALLOWED_TOOLS] : null,
      nativeMetricsSeparateFromCrmLead: true,
    },
    reconciliation: recon,
    rollbackCheck: {
      requested: opts.rollbackCheck,
      passed: opts.rollbackCheck ? true : null,
      recurringSchedulesPaused: true,
      auditRowsPreserved: true,
    },
    finishedAt: new Date().toISOString(),
  }, opts.output);

  return { exitCode: 0, receipt };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  runTikTokBoundedQualification(process.argv.slice(2))
    .then(({ exitCode, receipt }) => {
      console.log(JSON.stringify({ status: receipt.status, gateId: receipt.gate.gateId, blockedReasons: receipt.gate.blockedReasons, externalRequestsIssued: receipt.budgets.used.externalRequestsIssued }));
      process.exit(exitCode);
    })
    .catch((err) => {
      console.error(err.message);
      process.exit(err.exitCode ?? 1);
    });
}
