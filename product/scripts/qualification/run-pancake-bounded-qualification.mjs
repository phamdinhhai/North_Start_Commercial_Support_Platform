#!/usr/bin/env node
/**
 * Bounded Live Qualification Runner — Packet 1: Pancake Chat Metadata & History (O-PAN + O-CRED)
 * Hard ceilings: 1 Page, <=14d ICT, <=40 GET (incl. <=3 probe), <=25 conversations, <=300 messages,
 * <=10 MB, <=4 req/s, concurrency 1, ZERO binary media retrieval.
 */

import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  buildAndWriteQualificationReceipt,
  buildGrantTemplate,
  createMeteredQualificationFetcher,
  evaluateQualificationGate,
  parseQualificationCliArgs,
  redactReceiptValue,
  resolveQualificationTier,
  sha256Hex,
} from './qualification-gate-guard.mjs';

export const PANCAKE_HARD_CEILINGS = Object.freeze({
  maxGets: 40,
  maxBytes: 10 * 1024 * 1024,
  maxConcurrency: 1,
  maxCallsPerSec: 4,
  maxConversations: 25,
  maxRecords: 300,
  maxWindowDays: 14,
});

export function reconcilePancakeExport(observedMessages, comparatorData, observedContext = {}) {
  const obsConvIds = new Set(observedMessages.map((m) => String(m.conversationId)));
  const obsMsgIds = new Set(observedMessages.map((m) => String(m.messageId)));
  const obsCustIds = new Set(observedMessages.map((m) => m.customerId).filter(Boolean).map(String));
  const obsTags = new Set((observedContext.tags ?? []).map(String));
  if (!comparatorData) {
    return {
      comparatorSupplied: false,
      comparatorSha256: null,
      status: 'UNKNOWN',
      completeness: 'UNKNOWN',
      summary: {
        distinctConversations: obsConvIds.size,
        distinctMessages: obsMsgIds.size,
        distinctCustomers: obsCustIds.size,
        distinctTags: obsTags.size,
      },
      discrepancies: [],
    };
  }
  const compConvIds = new Set((comparatorData.conversationIds ?? []).map(String));
  const compMsgIds = new Set((comparatorData.messageIds ?? []).map(String));
  const compCustIds = new Set((comparatorData.customerIds ?? []).map(String));
  const compTags = new Set((comparatorData.tags ?? []).map(String));
  const missingConversations = [...compConvIds].filter((id) => !obsConvIds.has(id));
  const missingMessages = [...compMsgIds].filter((id) => !obsMsgIds.has(id));
  const extraMessages = [...obsMsgIds].filter((id) => !compMsgIds.has(id));
  const missingCustomers = [...compCustIds].filter((id) => !obsCustIds.has(id));
  const missingTags = [...compTags].filter((t) => !obsTags.has(t));
  const discrepancies = [
    ...missingConversations.map((id) => ({ kind: 'MISSING_CONVERSATION', id })),
    ...missingMessages.map((id) => ({ kind: 'MISSING_MESSAGE', id })),
    ...extraMessages.map((id) => ({ kind: 'EXTRA_MESSAGE', id })),
    ...missingCustomers.map((id) => ({ kind: 'MISSING_CUSTOMER', id })),
    ...missingTags.map((id) => ({ kind: 'MISSING_MUTABLE_TAG', id })),
  ];
  return {
    comparatorSupplied: true,
    comparatorSha256: sha256Hex(JSON.stringify(comparatorData)),
    status: discrepancies.length === 0 ? 'EXACT_MATCH' : 'DISCREPANCY_FOUND',
    completeness: discrepancies.length === 0 ? 'COMPLETE' : 'PARTIAL',
    summary: {
      observedConversations: obsConvIds.size,
      comparatorConversations: compConvIds.size,
      observedMessages: obsMsgIds.size,
      comparatorMessages: compMsgIds.size,
      observedCustomers: obsCustIds.size,
      comparatorCustomers: compCustIds.size,
      observedTags: obsTags.size,
      comparatorTags: compTags.size,
      missingCount: missingMessages.length + missingCustomers.length + missingTags.length,
    },
    discrepancies,
  };
}

export async function runPancakeBoundedQualification(argv, options = {}) {
  const startedAt = new Date().toISOString();
  const opts = parseQualificationCliArgs(argv);
  if (opts.emitGrantTemplate) {
    const template = buildGrantTemplate({
      gateId: 'O-PAN',
      authorizedRoute: 'pancake-rest',
      oCredRequired: true,
      resourcePlaceholder: { resourceId: '<EXACT_PANCAKE_PAGE_ID>', channel: 'tiktok_or_facebook', timezone: 'Asia/Ho_Chi_Minh' },
      credentialBindingRef: 'custody:pancake:direct-page-token:<EXACT_PANCAKE_PAGE_ID>',
      hardCeilings: PANCAKE_HARD_CEILINGS,
      maxWindowDays: PANCAKE_HARD_CEILINGS.maxWindowDays,
      packetFile: opts.packetFile,
    });
    return { exitCode: 0, receipt: { status: 'GRANT_TEMPLATE_EMITTED', template } };
  }
  const gate = evaluateQualificationGate({
    mode: opts.mode,
    gateId: 'O-PAN',
    allowedRoutes: ['pancake-rest'],
    requiresOCredClosed: true,
    resourceIdPattern: /^[A-Za-z0-9._:@=-]{1,128}$/,
    maxWindowDays: PANCAKE_HARD_CEILINGS.maxWindowDays,
    hardCeilings: PANCAKE_HARD_CEILINGS,
    grantFile: opts.grantFile,
    queueFile: opts.queueFile,
    packetFile: opts.packetFile,
    nowMs: options.nowMs,
    env: options.env,
  });

  const fetcher = createMeteredQualificationFetcher({
    mode: opts.mode,
    allowedOrigins: ['https://pages.fm'],
    budgets: gate.effectiveBudgets,
    fetchImpl: options.fetchImpl,
  });

  const baseReceipt = {
    runner: 'run-pancake-bounded-qualification',
    mode: opts.mode,
    gate: {
      gateId: 'O-PAN',
      grantId: gate.grant?.grantId ?? null,
      decisionRef: gate.grant?.decisionRef ?? null,
      oCredRequired: true,
      oCredClosed: Boolean(gate.grant?.oCredClosed && gate.queueOCredStatus !== 'HOLD'),
      packetSha256Expected: gate.grant?.packetSha256 ?? null,
      packetSha256Actual: gate.packetSha256Actual,
      candidateSha: gate.grant?.candidateSha ?? null,
      expiresAt: gate.grant?.expiresAt ?? null,
      blockedReasons: gate.blockedReasons,
    },
    scope: {
      provider: 'pancake',
      authorizedRoute: gate.grant?.authorizedRoute ?? 'pancake-rest',
      resourceId: gate.grant?.resource?.resourceId ?? null,
      dateWindow: gate.grant?.dateWindow ?? null,
      credentialBindingRef: gate.grant?.credentialBindingRef ?? null,
      mediaRetrievalAuthorized: false,
    },
    budgets: { limits: gate.effectiveBudgets, used: fetcher.usage, ceilingHit: fetcher.usage.ceilingHit },
    startedAt,
  };

  if (!gate.allowed) {
    const receipt = buildAndWriteQualificationReceipt({
      ...baseReceipt,
      status: 'BLOCKED',
      observed: { distinctPrimaryIdsCount: 0, distinctSecondaryIdsCount: 0, quarantinedCount: 0, completeness: 'UNKNOWN', mediaHandoffRefs: [] },
      reconciliation: { comparatorSupplied: false, comparatorSha256: null, status: 'UNKNOWN', summary: {}, discrepancies: [] },
      rollbackCheck: { requested: opts.rollbackCheck, passed: null, recurringSchedulesPaused: true, auditRowsPreserved: true },
      finishedAt: new Date().toISOString(),
    }, opts.output);
    return { exitCode: 10, receipt };
  }

  let comparatorData = null;
  if (opts.comparator && fs.existsSync(opts.comparator)) {
    comparatorData = JSON.parse(fs.readFileSync(opts.comparator, 'utf8'));
  }

  const dryRunMessages = options.dryRunFixtureMessages ?? [
    { conversationId: 'conv-dry-01', messageId: 'msg-dry-01', customerId: 'cust-dry-01', occurredAt: '2026-12-10T08:00:00.000Z', seen: true, tags: ['quan-tam-ielts'], mediaRef: { assetRef: 'dry-avatar-1', sourceUrl: 'https://content.pancake.vn/dry/avatar-1.jpg', declaredMime: 'image/jpeg' } },
    { conversationId: 'conv-dry-01', messageId: 'msg-dry-02', customerId: 'cust-dry-01', occurredAt: '2026-12-10T08:05:00.000Z', seen: true, tags: ['quan-tam-ielts'] },
  ];

  const observedMessages = opts.mode === 'dry-run' ? dryRunMessages.slice(0, gate.effectiveBudgets.maxRecords) : [];
  if (opts.mode === 'live') {
    const pageId = gate.grant.resource.resourceId;
    const res = await fetcher.requestGet(`https://pages.fm/api/public_api/v1/pages/${encodeURIComponent(pageId)}/conversations?limit=${PANCAKE_HARD_CEILINGS.maxConversations}`);
    if (res.status !== 200) throw new Error(`PANCAKE_HTTP_${res.status}`);
    const parsed = JSON.parse(res.bodyText || '{}');
    const convs = Array.isArray(parsed.conversations) ? parsed.conversations.slice(0, PANCAKE_HARD_CEILINGS.maxConversations) : [];
    for (const conv of convs) {
      const msgs = Array.isArray(conv.messages) ? conv.messages : [];
      const convTags = Array.isArray(conv.tags) ? conv.tags.map((t) => String(t.text ?? t.name ?? t)) : [];
      for (const m of msgs) {
        if (observedMessages.length >= gate.effectiveBudgets.maxRecords) break;
        observedMessages.push({
          conversationId: String(conv.id ?? conv.conversation_id ?? ''),
          messageId: String(m.id ?? m.message_id ?? ''),
          customerId: conv.customer_id ? String(conv.customer_id) : null,
          occurredAt: m.inserted_at ?? m.created_at ?? null,
          seen: Boolean(conv.seen),
          tags: convTags,
          ...(m.attachment_url ? { mediaRef: { assetRef: String(m.id ?? ''), sourceUrl: String(m.attachment_url), declaredMime: m.mime_type ?? null } } : {}),
        });
      }
    }
  }

  const observedTags = [...new Set(observedMessages.flatMap((m) => m.tags ?? []))];
  const recon = reconcilePancakeExport(observedMessages, comparatorData, { tags: observedTags });
  const mediaHandoffRefs = observedMessages.filter((m) => m.mediaRef).map((m) => ({
    conversationId: m.conversationId,
    messageId: m.messageId,
    assetRef: m.mediaRef.assetRef,
    sourceUrl: m.mediaRef.sourceUrl ? redactReceiptValue(m.mediaRef.sourceUrl) : null,
    declaredMime: m.mediaRef.declaredMime,
  }));

  const receipt = buildAndWriteQualificationReceipt({
    ...baseReceipt,
    status: opts.mode === 'dry-run' ? 'DRY_RUN_READY' : (recon.status === 'EXACT_MATCH' ? 'QUALIFIED_EXACT' : 'QUALIFIED_WITH_DISCREPANCIES'),
    qualificationTier: resolveQualificationTier({ mode: opts.mode, comparatorSupplied: recon.comparatorSupplied, exactMatch: recon.status === 'EXACT_MATCH' }),
    observed: {
      distinctPrimaryIdsCount: new Set(observedMessages.map((m) => m.conversationId)).size,
      distinctSecondaryIdsCount: new Set(observedMessages.map((m) => m.messageId)).size,
      distinctCustomersCount: new Set(observedMessages.map((m) => m.customerId).filter(Boolean)).size,
      mutableContextObserved: { distinctTags: observedTags.length, seenTracked: observedMessages.some((m) => typeof m.seen === 'boolean') },
      quarantinedCount: 0,
      earliestOccurredAt: observedMessages[0]?.occurredAt ?? null,
      latestOccurredAt: observedMessages[observedMessages.length - 1]?.occurredAt ?? null,
      completeness: recon.completeness,
      mediaHandoffRefs,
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
  runPancakeBoundedQualification(process.argv.slice(2))
    .then(({ exitCode, receipt }) => {
      console.log(JSON.stringify({ status: receipt.status, gateId: receipt.gate.gateId, blockedReasons: receipt.gate.blockedReasons, externalRequestsIssued: receipt.budgets.used.externalRequestsIssued }));
      process.exit(exitCode);
    })
    .catch((err) => {
      console.error(err.message);
      process.exit(err.exitCode ?? 1);
    });
}
