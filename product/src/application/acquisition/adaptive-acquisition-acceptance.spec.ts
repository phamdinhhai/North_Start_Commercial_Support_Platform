import { describe, expect, it } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import { AdaptiveRouteRegistry } from './adaptive-route-registry';
import { AdaptivePolicyEngine, detectMissingDatePartitions } from './adaptive-policy-engine';
import { CrossRouteReconciler, parseControlledAdsBulkCsvExport } from './cross-route-reconciler';

const adminA: AuthContext = { workspaceId: 'ws-adapt-a', userId: 'u-admin-a', role: 'admin', isDemo: false };
const adminB: AuthContext = { workspaceId: 'ws-adapt-b', userId: 'u-admin-b', role: 'admin', isDemo: false };

describe('Adaptive Data Acquisition & Synchronization Acceptance (§5 / §7)', () => {
  it('enforces ADR-009 browser privacy, rejects RESEARCH_ONLY private WebSocket, blocks AI privilege escalation, and isolates workspaces', () => {
    const registry = new AdaptiveRouteRegistry(() => new Date('2026-12-18T00:00:00Z'));
    registry.seedCanonicalCatalog(adminA, { pancakePageId: 'pg-1', metaAccountId: 'act_1', tiktokAdvertiserId: '7001' });

    // ADR-009: browser companion route MUST NOT register full_authorized_content capture
    expect(() =>
      registry.register(adminA, {
        routeId: 'bad-browser-scrape',
        provider: 'pancake',
        accountOrResource: 'pg-1',
        objectType: 'conversation_message',
        routeFamily: 'browser_assisted_export',
        acquisitionModes: ['backfill'],
        fieldCoverage: ['messageBody'],
        allowedScope: ['browser.dom'],
        qualificationState: 'QUALIFIED_OFFLINE',
        freshnessTargetMinutes: 5,
        retentionPolicy: 'none',
        costEstimate: 'zero_native',
        rateLimitBehavior: 'manual',
        replaySupport: 'none',
        authorityPrecedence: 5,
        lastSuccessAt: null,
        lastFailureReason: null,
        unavailableReason: null,
        contentPrivacyBoundary: 'full_authorized_content',
      }),
    ).toThrow(/ADR009_CONTENT_CAPTURE_FORBIDDEN/);

    const engine = new AdaptivePolicyEngine(registry, () => new Date('2026-12-18T00:00:00Z'));

    // AI agent requesting private WebSocket (RESEARCH_ONLY) is deterministically denied
    const wsDecision = engine.selectRoute(adminA, {
      provider: 'pancake',
      accountOrResource: 'pg-1',
      objectType: 'conversation_message',
      desiredMode: 'ongoing_events',
      requiredScopes: [],
      executionMode: 'offline_fixture',
      preferredRouteId: 'pancake-ws-private:pg-1',
      requestedBy: 'ai_agent_proposal',
    });
    expect(wsDecision.allowed).toBe(false);
    expect(wsDecision.selectedRoute).toBeNull();
    expect(wsDecision.reason).toContain('Private Phoenix WebSocket is research-only');
    expect(wsDecision.aiPermissionGrantForbidden).toBe(true);

    // Live execution fails closed when route is only QUALIFIED_OFFLINE (OD-04 gate)
    const liveDenied = engine.selectRoute(adminA, {
      provider: 'meta-ads',
      accountOrResource: 'act_1',
      objectType: 'ads_reporting_observation',
      desiredMode: 'backfill',
      requiredScopes: ['ads_read'],
      executionMode: 'live_authorized',
      requestedBy: 'ai_agent_proposal',
    });
    expect(liveDenied.allowed).toBe(false);
    expect(liveDenied.reason).toContain('QUALIFIED_LIVE');

    // Expired route fails closed cleanly
    registry.recordOutcome(adminA, 'pancake-webhook:pg-1', {
      ok: false,
      failureReason: 'TOKEN_EXPIRED',
      nextQualificationState: 'EXPIRED',
    });
    const expiredDecision = engine.selectRoute(adminA, {
      provider: 'pancake',
      accountOrResource: 'pg-1',
      objectType: 'conversation_message',
      desiredMode: 'ongoing_events',
      requiredScopes: ['messages.read'],
      executionMode: 'offline_fixture',
      requestedBy: 'system_scheduler',
    });
    expect(expiredDecision.allowed).toBe(false);
    expect(expiredDecision.rejectedCandidates.some((c) => c.qualificationState === 'EXPIRED')).toBe(true);

    // Cross-workspace isolation
    expect(registry.list(adminB)).toHaveLength(0);
    expect(() => registry.get(adminB, 'meta-rest:act_1')).toThrow(/ROUTE_NOT_FOUND/);
  });

  it('proves multi-route Pancake parity (Webhook + REST backfill + gap repair), zero double-counting, and restart lease recovery', () => {
    let clockMs = Date.parse('2026-12-18T00:05:00.000Z');
    const now = () => new Date(clockMs);
    const registry = new AdaptiveRouteRegistry(now);
    registry.seedCanonicalCatalog(adminA, { pancakePageId: 'pg-1' });
    const engine = new AdaptivePolicyEngine(registry, now, 2);
    const reconciler = new CrossRouteReconciler(now);

    // 1. Ongoing Webhook delivers msg-1 and msg-3 (msg-2 missed during brief outage!)
    const wh1 = reconciler.ingest(adminA, {
      routeId: 'pancake-webhook:pg-1', routeFamily: 'provider_webhook_push', authorityPrecedence: 2,
      provider: 'pancake', accountOrResource: 'pg-1', objectType: 'conversation_message',
      nativeKey: 'conv-1:msg-1', partitionDay: '2026-12-17', occurredAt: '2026-12-17T23:55:00.000Z',
      fields: { utterance: 'Xin chào shop', channel: 'INBOX', attachmentPresence: false },
    });
    reconciler.ingest(adminA, {
      routeId: 'pancake-webhook:pg-1', routeFamily: 'provider_webhook_push', authorityPrecedence: 2,
      provider: 'pancake', accountOrResource: 'pg-1', objectType: 'conversation_message',
      nativeKey: 'conv-1:msg-3', partitionDay: '2026-12-17', occurredAt: '2026-12-17T23:59:00.000Z',
      fields: { utterance: 'Gửi em báo giá nhé', channel: 'INBOX', attachmentPresence: false },
    });
    // Duplicate webhook replay of msg-1
    const wh1Dup = reconciler.ingest(adminA, {
      routeId: 'pancake-webhook:pg-1', routeFamily: 'provider_webhook_push', authorityPrecedence: 2,
      provider: 'pancake', accountOrResource: 'pg-1', objectType: 'conversation_message',
      nativeKey: 'conv-1:msg-1', partitionDay: '2026-12-17', occurredAt: '2026-12-17T23:55:00.000Z',
      fields: { utterance: 'Xin chào shop', channel: 'INBOX', attachmentPresence: false },
    });
    expect(wh1.receipt.disposition).toBe('admitted');
    expect(wh1Dup.receipt.disposition).toBe('duplicate_same_route');

    // 2. Schedule targeted REST reconciliation/gap-repair job, simulate worker crash + lease expiry + checkpoint resume!
    const enq = engine.enqueueJob(adminA, {
      provider: 'pancake', accountOrResource: 'pg-1', objectType: 'conversation_message',
      desiredMode: 'reconciliation', requiredScopes: ['messages.read', 'conversations.read'],
      executionMode: 'offline_fixture', requestedBy: 'ai_agent_proposal',
      partitionStart: '2026-12-17', partitionEnd: '2026-12-17',
    });
    expect(enq.decision.allowed).toBe(true);
    expect(enq.job?.routeId).toBe('pancake-rest:pg-1');

    // Duplicate enqueue is idempotent
    const enqDup = engine.enqueueJob(adminA, {
      provider: 'pancake', accountOrResource: 'pg-1', objectType: 'conversation_message',
      desiredMode: 'reconciliation', requiredScopes: ['messages.read', 'conversations.read'],
      executionMode: 'offline_fixture', requestedBy: 'ai_agent_proposal',
      partitionStart: '2026-12-17', partitionEnd: '2026-12-17',
    });
    expect(enqDup.deduplicated).toBe(true);
    expect(enqDup.job?.jobId).toBe(enq.job?.jobId);

    const leased = engine.acquireLease(adminA, enq.job!.jobId, 'worker-1', 60);
    engine.saveCheckpoint(adminA, leased.jobId, 'worker-1', 'offset:1', 'running');
    // Concurrent worker cannot steal active lease
    expect(() => engine.acquireLease(adminA, leased.jobId, 'worker-2', 60)).toThrow(/LEASE_HELD/);

    // Advance past lease TTL -> worker-1 crashed -> recoverExpiredLeases requeues keeping checkpointCursor!
    clockMs += 65_000;
    const recovered = engine.recoverExpiredLeases(adminA);
    expect(recovered).toHaveLength(1);
    expect(recovered[0]?.status).toBe('queued');
    expect(recovered[0]?.checkpointCursor).toBe('offset:1');

    // worker-2 resumes from checkpoint, repairs missing msg-2, and enriches msg-1 with displayName/tags from REST!
    const resumed = engine.acquireLease(adminA, leased.jobId, 'worker-2', 60);
    expect(resumed.attemptCount).toBe(2);

    const rest1 = reconciler.ingest(adminA, {
      routeId: 'pancake-rest:pg-1', routeFamily: 'official_rest_sdk_mcp', authorityPrecedence: 1,
      provider: 'pancake', accountOrResource: 'pg-1', objectType: 'conversation_message',
      nativeKey: 'conv-1:msg-1', partitionDay: '2026-12-17', occurredAt: '2026-12-17T23:55:00.000Z',
      fields: { utterance: 'Xin chào shop', displayName: 'Lê Thu Trang', tags: 'IELTS' },
    });
    const rest2Gap = reconciler.ingest(adminA, {
      routeId: 'pancake-rest:pg-1', routeFamily: 'official_rest_sdk_mcp', authorityPrecedence: 1,
      provider: 'pancake', accountOrResource: 'pg-1', objectType: 'conversation_message',
      nativeKey: 'conv-1:msg-2', partitionDay: '2026-12-17', occurredAt: '2026-12-17T23:57:00.000Z',
      fields: { utterance: 'Em hỏi khóa 7.0', displayName: 'Lê Thu Trang', tags: 'IELTS', channel: 'INBOX' },
    });
    engine.saveCheckpoint(adminA, leased.jobId, 'worker-2', 'offset:3', 'completed');

    expect(rest1.receipt.disposition).toBe('duplicate_cross_route');
    expect(rest1.record.observedViaFamilies).toEqual(['provider_webhook_push', 'official_rest_sdk_mcp']);
    expect(rest1.record.resolvedFields).toMatchObject({ utterance: 'Xin chào shop', displayName: 'Lê Thu Trang', tags: 'IELTS', channel: 'INBOX' });
    expect(rest1.record.fieldProvenance.displayName?.routeId).toBe('pancake-rest:pg-1');
    expect(rest1.record.fieldProvenance.channel?.routeId).toBe('pancake-webhook:pg-1');
    expect(rest2Gap.receipt.disposition).toBe('admitted');

    // ZERO double-counting: 5 deliveries -> exactly 3 canonical messages!
    const metrics = reconciler.computeMetrics(adminA, {
      requiredFields: ['utterance', 'channel'],
      upstreamDenominator: 3,
    });
    expect(metrics.totalDeliveries).toBe(5);
    expect(metrics.uniqueCanonicalRecords).toBe(3);
    expect(metrics.duplicateDeliveries).toBe(2);
    expect(metrics.backfillCoverage).toBe(1);
    expect(metrics.visibleConflictCount).toBe(0);

    // When upstream denominator is unknown -> explicitly reports 'UNKNOWN'
    const unknownMetrics = reconciler.computeMetrics(adminA, {
      requiredFields: ['utterance'],
      upstreamDenominator: null,
    });
    expect(unknownMetrics.backfillCoverage).toBe('UNKNOWN');
  });

  it('proves Meta/TikTok API + Bulk CSV parity, visible conflicts, schema-drift quarantine, emailed-link refusal, missing-partition detection & backpressure', () => {
    const now = () => new Date('2026-12-18T00:00:00.000Z');
    const registry = new AdaptiveRouteRegistry(now);
    registry.seedCanonicalCatalog(adminA, { metaAccountId: 'act_1', tiktokAdvertiserId: '7001' });
    const engine = new AdaptivePolicyEngine(registry, now, 1);
    const reconciler = new CrossRouteReconciler(now);

    // 1. Emailed download URL is NEVER treated as an accessible CSV attachment (§3.4)
    const linkAttempt = parseControlledAdsBulkCsvExport({
      csvText: 'https://ads.tiktok.com/report/download?token=abc123',
      provider: 'tiktok-ads',
      accountOrResource: '7001',
      routeId: 'tiktok-csv:7001',
    });
    expect(linkAttempt.ok).toBe(false);
    expect(linkAttempt.quarantineReason).toBe('EMAILED_LINK_NOT_FILE_ATTACHMENT');

    // 2. Schema drift (renamed column `cost_vnd` instead of `spend`) is quarantined explicitly
    const driftAttempt = parseControlledAdsBulkCsvExport({
      csvText: 'campaign_id,campaign_name,date,currency,impressions,clicks,cost_vnd\nc1,IELTS,2026-12-10,VND,1000,20,50000',
      provider: 'meta-ads',
      accountOrResource: 'act_1',
      routeId: 'meta-csv:act_1',
    });
    expect(driftAttempt.ok).toBe(false);
    expect(driftAttempt.quarantineReason).toBe('SCHEMA_DRIFT_QUARANTINED');
    expect(driftAttempt.missingColumns).toEqual(['spend']);
    expect(driftAttempt.unexpectedColumns).toEqual(['cost_vnd']);

    // 3. Valid CSV export + Official REST API ingestion:
    //    - 2026-12-10: exact match across REST + CSV -> zero double-counting
    //    - 2026-12-11: missing from REST -> CSV fills gap
    //    - 2026-12-12: conflicting spend (REST=300000 vs CSV=315000) -> REST wins by authorityPrecedence=1 AND conflict stays CONFLICT_VISIBLE!
    reconciler.ingest(adminA, {
      routeId: 'meta-rest:act_1', routeFamily: 'official_rest_sdk_mcp', authorityPrecedence: 1,
      provider: 'meta-ads', accountOrResource: 'act_1', objectType: 'ads_reporting_observation',
      nativeKey: 'act_1/campaigns/cmp-1:2026-12-10:VND', partitionDay: '2026-12-10', occurredAt: '2026-12-10T00:00:00.000Z',
      fields: { campaignId: 'cmp-1', campaignName: 'IELTS Q4', currency: 'VND', impressions: 10000, clicks: 200, spend: 500000 },
    });
    reconciler.ingest(adminA, {
      routeId: 'meta-rest:act_1', routeFamily: 'official_rest_sdk_mcp', authorityPrecedence: 1,
      provider: 'meta-ads', accountOrResource: 'act_1', objectType: 'ads_reporting_observation',
      nativeKey: 'act_1/campaigns/cmp-1:2026-12-12:VND', partitionDay: '2026-12-12', occurredAt: '2026-12-12T00:00:00.000Z',
      fields: { campaignId: 'cmp-1', campaignName: 'IELTS Q4', currency: 'VND', impressions: 8000, clicks: 150, spend: 300000 },
    });

    // Detect missing date partition before CSV reconciliation
    const restDays = new Set(reconciler.listCanonical(adminA).map((r) => r.partitionDay!).filter(Boolean));
    expect(detectMissingDatePartitions('2026-12-10', '2026-12-13', restDays)).toEqual(['2026-12-11', '2026-12-13']);

    const csvParsed = parseControlledAdsBulkCsvExport({
      csvText: [
        'campaign_id,campaign_name,date,currency,impressions,clicks,spend',
        'cmp-1,IELTS Q4,2026-12-10,VND,10000,200,500000',
        'cmp-1,IELTS Q4,2026-12-11,VND,9000,180,450000',
        'cmp-1,IELTS Q4,2026-12-12,VND,8000,150,315000',
      ].join('\n'),
      provider: 'meta-ads',
      accountOrResource: 'act_1',
      routeId: 'meta-csv:act_1',
    });
    expect(csvParsed.ok).toBe(true);
    expect(csvParsed.fileSha256).toMatch(/^[a-f0-9]{64}$/);

    const outcomes = csvParsed.rows.map((row) => reconciler.ingest(adminA, row));
    expect(outcomes[0]?.receipt.disposition).toBe('duplicate_cross_route');
    expect(outcomes[1]?.receipt.disposition).toBe('admitted');
    expect(outcomes[2]?.receipt.disposition).toBe('conflict_visible');
    expect(outcomes[2]?.record.resolvedFields.spend).toBe(300000); // REST authority precedence = 1 wins
    expect(outcomes[2]?.record.hasVisibleConflict).toBe(true);
    expect(outcomes[2]?.record.conflicts[0]).toMatchObject({
      field: 'spend',
      winningRouteId: 'meta-rest:act_1',
      winningValue: 300000,
      conflictingRouteId: 'meta-csv:act_1',
      conflictingValue: 315000,
      status: 'CONFLICT_VISIBLE',
    });

    // Missing partition 2026-12-11 repaired; only 2026-12-13 remains missing
    const afterDays = new Set(reconciler.listCanonical(adminA).map((r) => r.partitionDay!).filter(Boolean));
    expect(detectMissingDatePartitions('2026-12-10', '2026-12-13', afterDays)).toEqual(['2026-12-13']);

    // Backpressure test (workspace maxActiveJobsPerWorkspace = 1 -> 2nd concurrent job is backpressure_deferred)
    const j1 = engine.enqueueJob(adminA, {
      provider: 'meta-ads', accountOrResource: 'act_1', objectType: 'ads_reporting_observation',
      desiredMode: 'backfill', requiredScopes: ['ads_read'], executionMode: 'offline_fixture',
      requestedBy: 'system_scheduler', partitionStart: '2026-12-13', partitionEnd: '2026-12-13',
    });
    const j2 = engine.enqueueJob(adminA, {
      provider: 'tiktok-ads', accountOrResource: '7001', objectType: 'ads_reporting_observation',
      desiredMode: 'backfill', requiredScopes: ['campaign.read', 'report.read'], executionMode: 'offline_fixture',
      requestedBy: 'ai_agent_proposal', partitionStart: '2026-12-13', partitionEnd: '2026-12-13',
    });
    expect(j1.job?.status).toBe('queued');
    expect(j2.job?.status).toBe('backpressure_deferred');
  });
});
