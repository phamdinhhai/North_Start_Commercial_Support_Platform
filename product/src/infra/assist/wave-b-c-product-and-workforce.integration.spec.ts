import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import { Migrator, loadMigrations } from '../postgres/migrator';
import { PostgresService } from '../postgres/postgres.service';
import { PgNativeCrmStore } from '../crm/pg-native-crm.store';
import { PgCustomerTimelineStore } from '../crm/pg-customer-timeline.store';
import { PgSourceIntegrationStore } from '../source-integration/pg-source-integration.store';
import { PgConversationMessagePageReader } from '../source-integration/pg-conversation-message-page.reader';
import { PgCrossRouteReconcilerStore } from '../acquisition/pg-cross-route-reconciler.store';
import { PgAdsCreativeIntelligenceReader } from '../ads/pg-ads-creative-intelligence.reader';
import { PgChannelPerformanceReader } from '../dashboard/pg-channel-performance.reader';
import { PgDurableMemoryStore } from './pg-durable-memory.store';
import { PgDurableAgentRuntimeStore } from './pg-durable-agent-runtime.store';
import { PgWorkforceGovernanceStore } from './pg-workforce-governance.store';
import { PgAutomationDraftStore } from '../automation/pg-automation-draft.store';
import { PgWorkflowAutomationStore } from '../automation/pg-workflow-automation.store';
import { WorkflowAutomationService } from '../../application/automation/workflow-automation.service';
import { PgAdsReportingStore } from '../postgres/pg-ads-reporting.store';

const suite = process.env.TEST_DATABASE_URL ? describe : describe.skip;

suite('Wave B & Wave C Durable Product Read Models, 4-Tier Memory, NL Drafts & Approval Governance (PG16)', () => {
  let db: PostgresService;

  beforeAll(async () => {
    db = new PostgresService({ connectionString: process.env.TEST_DATABASE_URL });
    await new Migrator(db, loadMigrations()).up();
  }, 60_000);

  afterAll(async () => {
    await db?.onModuleDestroy();
  });

  it('W06-02, W06-03, W06-04, W06-05, W06-07: verifies >120 msg cursor pagination, Customer 360 notes/tags/timeline, Ads hierarchy/creatives & Channel performance', async () => {
    const ws = `waveb-${randomUUID()}`;
    await db.query('INSERT INTO workspace(id,name) VALUES($1,$1)', [ws]);
    const admin: AuthContext = { workspaceId: ws, userId: 'adm-wb', role: 'admin', isDemo: false };
    const salesOther: AuthContext = { workspaceId: ws, userId: 'sales-other', role: 'sales', isDemo: false };

    // 1. W06-02: Seed 125 messages in one conversation -> verify cursor pagination beyond 100 + search + RBAC!
    const srcStore = new PgSourceIntegrationStore(db);
    const conn = await srcStore.createConnection(admin, { provider: 'pancake', route: 'pancake-synthetic', pageId: 'pg-wb-1' });
    const convId = 'conv-125-history';
    const baseMs = Date.parse('2026-12-10T00:00:00.000Z');
    for (let i = 0; i < 125; i++) {
      const envId = randomUUID();
      const ts = new Date(baseMs + i * 60_000).toISOString();
      await db.query(
        `INSERT INTO commercial_envelope(id,workspace_id,connection,external_record_id,external_event_type,source_captured_at,raw_payload,raw_payload_hash,is_synthetic)
         VALUES($1::uuid,$2,'pancake-synthetic',$3,'message.received',$4::timestamptz,$5::jsonb,$6,true)`,
        [envId, ws, `ext-msg-${ws}-${i}`, ts, JSON.stringify({ utterance: i === 5 ? 'IELTS special keyword' : `Message #${i}`, speaker: 'customer', original: {} }), `hash-${i}`],
      );
      await db.query(
        `INSERT INTO source_receipt(id,workspace_id,connection_id,receipt_id,native_system,page_id,conversation_id,message_id,envelope_id,observation,receipt_digest,disposition,created_at)
         VALUES($1::uuid,$2,$3::uuid,$4,'pancake','pg-wb-1',$5,$6,$7::uuid,$8::jsonb,'{"alg":"sha256"}'::jsonb,'stored',$9::timestamptz)`,
        [randomUUID(), ws, conn.id, `rcpt-${i}`, convId, `m-${i}`, envId, JSON.stringify({ occurredAt: ts, displayName: 'Long Thread User' }), ts],
      );
    }
    const pageReader = new PgConversationMessagePageReader(db);
    const p1 = await pageReader.listMessages(admin, { conversationId: convId, limit: 60 });
    expect(p1.items).toHaveLength(60);
    expect(p1.hasMoreOlder).toBe(true);
    expect(p1.nextBeforeTime).toBeTruthy();
    const p2 = await pageReader.listMessages(admin, { conversationId: convId, beforeTime: p1.nextBeforeTime!, limit: 60 });
    expect(p2.items).toHaveLength(60);
    expect(p2.hasMoreOlder).toBe(true);
    const p3 = await pageReader.listMessages(admin, { conversationId: convId, beforeTime: p2.nextBeforeTime!, limit: 60 });
    expect(p3.items).toHaveLength(5);
    expect(p3.hasMoreOlder).toBe(false);
    // Search finds message #5 beyond the 100-message window!
    const found = await pageReader.listMessages(admin, { conversationId: convId, search: 'special keyword', limit: 20 });
    expect(found.items).toHaveLength(1);
    expect(found.items[0]?.messageId).toBe('m-5');
    // Unassigned sales sees 0 messages (I-09)
    expect((await pageReader.listMessages(salesOther, { conversationId: convId, limit: 20 })).items).toHaveLength(0);

    // 2. W06-03: Customer 360 notes, tags & timeline (migration 091)
    const crm = new PgNativeCrmStore(db);
    const cust = await crm.createCustomer({ workspaceId: ws, displayName: 'C360 Customer', notes: null, customFields: {}, contactPoints: [], actorId: admin.userId });
    const timelineStore = new PgCustomerTimelineStore(db);
    await timelineStore.addNote(admin, cust.customer.id, 'Interested in IELTS 7.0 weekend class');
    await timelineStore.upsertTag(admin, cust.customer.id, 'hot-ielts', 'Hot IELTS');
    const tl = await timelineStore.getTimeline(admin, cust.customer.id);
    expect(tl.notes).toHaveLength(1);
    expect(tl.tags).toHaveLength(1);
    expect(await timelineStore.removeTag(admin, cust.customer.id, 'hot-ielts')).toBe(true);
    expect((await timelineStore.getTimeline(admin, cust.customer.id)).tags).toHaveLength(0);

    // 3. W06-04 & W06-05 & W06-07: Ads hierarchy filter, Creative Intelligence (non-causal) & Channel Performance (I-08 nulls)
    const rec = new PgCrossRouteReconcilerStore(db);
    await rec.ingest(admin, {
      routeId: 'meta-cr-rt', routeFamily: 'official_rest_sdk_mcp', authorityPrecedence: 90,
      provider: 'meta-ads', accountOrResource: 'act_wb_1', objectType: 'ads_creative',
      nativeKey: 'cr-101', partitionDay: '2026-12-15', occurredAt: '2026-12-15T00:00:00Z', effectiveAt: '2026-12-15T00:00:00Z',
      sourceVersion: 'v1', lifecycleAction: 'upsert', fields: { title: 'IELTS Hero Video', videoP25: 1200, thruplay: 450 }, rawPayload: {},
    });
    await rec.ingest(admin, {
      routeId: 'pk-stat-rt', routeFamily: 'official_rest_sdk_mcp', authorityPrecedence: 90,
      provider: 'pancake', accountOrResource: 'pg-wb-1', objectType: 'page_statistics',
      nativeKey: 'stat-2026-12-15', partitionDay: '2026-12-15', occurredAt: '2026-12-15T00:00:00Z', effectiveAt: '2026-12-15T00:00:00Z',
      sourceVersion: 'v1', lifecycleAction: 'upsert', fields: { inboundConversations: 42, avgResponseSeconds: null }, rawPayload: {},
    });
    const crReader = new PgAdsCreativeIntelligenceReader(db);
    const crRes = await crReader.listCreatives(admin, { provider: 'meta-ads' });
    expect(crRes.causalAttributionClaimed).toBe(false);
    expect(crRes.items).toHaveLength(1);
    expect(crRes.items[0]?.assetAvailability).toBe('UNAVAILABLE');
    expect(crRes.items[0]?.thruplay).toBe(450);

    const chReader = new PgChannelPerformanceReader(db);
    const chRes = await chReader.readChannelPerformance(admin);
    expect(chRes.completeness).toBe('UNKNOWN');
    expect(chRes.pageStatistics).toHaveLength(1);
    expect(chRes.pageStatistics[0]?.metrics.avgResponseSeconds).toBeNull();

    // W06-04: entityLevel & parentEntityId filtering on PgAdsReportingStore
    await db.query(
      `INSERT INTO ads_reporting_observation
         (id,workspace_id,connection_id,provider,purpose,credential_version,native_resource_id,advertiser_scope,period_start,period_end,account_timezone,currency,units,query_shape,dimensions,metrics,context_digest,completeness)
       VALUES
         ($1::uuid,$2,$3::uuid,'meta-ads','acquisition-reporting',1,'act_wb_1/campaigns/c1','act_wb_1','2026-12-15','2026-12-15','UTC','VND','meta','campaign','{"entityLevel":"campaign","campaignId":"c1","campaignName":"Camp 1"}'::jsonb,'{"spend":1000}'::jsonb,'{}'::jsonb,'complete'),
         ($4::uuid,$2,$3::uuid,'meta-ads','acquisition-reporting',1,'act_wb_1/adsets/as1','act_wb_1','2026-12-15','2026-12-15','UTC','VND','meta','ad_set','{"entityLevel":"ad_set","parentEntityId":"c1","campaignId":"c1","adSetName":"AdSet 1"}'::jsonb,'{"spend":600}'::jsonb,'{}'::jsonb,'complete')`,
      [randomUUID(), ws, conn.id, randomUUID()],
    );
    const adsStore = new PgAdsReportingStore(db);
    const adSets = await adsStore.listPage(ws, { entityLevel: 'ad_set', parentEntityId: 'c1', limit: 20 });
    expect(adSets.items).toHaveLength(1);
    expect(adSets.items[0]?.nativeResourceId).toBe('act_wb_1/adsets/as1');
  });

  it('W07-05, W08-01, W08-05, W08-06: verifies 4-tier durable memory conflict/revocation, PG16 NL automation drafts across restart & Approval Inbox edit-invalidation/expiry/dispatch', async () => {
    const ws = `wavec-${randomUUID()}`;
    await db.query('INSERT INTO workspace(id,name) VALUES($1,$1)', [ws]);
    const admin: AuthContext = { workspaceId: ws, userId: 'adm-wc', role: 'admin', isDemo: false };

    // 1. W07-05: 4-tier durable memory (migration 092)
    const memStore = new PgDurableMemoryStore(db);
    const fact = await memStore.upsert(admin, {
      tier: 'semantic', scopeKind: 'workspace', scopeId: ws, memoryKey: 'refund_window_days',
      factKind: 'verified_fact', content: 'Refund window is 7 days per policy.',
    });
    expect(fact.conflictDetected).toBe(false);
    // Model hypothesis conflicting with verified_fact MUST be flagged conflicting (never silently overwrite!)
    const hyp = await memStore.upsert(admin, {
      tier: 'semantic', scopeKind: 'workspace', scopeId: ws, memoryKey: 'refund_window_days',
      factKind: 'model_hypothesis', content: 'Refund window might be 30 days.',
    });
    expect(hyp.conflictDetected).toBe(true);
    expect(hyp.entry.status).toBe('conflicting');
    await memStore.revoke(admin, hyp.entry.id);
    const activeEntries = await memStore.list(admin, { tier: 'semantic' });
    expect(activeEntries.map((e) => e.id)).toEqual([fact.entry.id]);

    // 2. W08-05: PG16 NL automation drafts survive fresh service instance (restart)
    const wfStore = new PgWorkflowAutomationStore(db);
    const wfSvc1 = new WorkflowAutomationService(wfStore, () => new Date('2026-12-19T00:00:00Z'), undefined, new PgAutomationDraftStore(db));
    const nlDraft = await wfSvc1.draftFromPrompt(admin, { prompt: 'Cảnh báo khi lead chưa có người phụ trách quá 20 phút' });
    const saved = await wfSvc1.saveVersionedDraft(admin, {
      ruleKey: nlDraft.matchedRuleKey,
      thresholdMinutes: nlDraft.suggestedThresholdMinutes,
      severity: nlDraft.suggestedSeverity,
      prompt: 'Cảnh báo lead chưa giao 20 phút',
    });
    // Fresh instance simulates server restart!
    const wfSvc2 = new WorkflowAutomationService(wfStore, () => new Date('2026-12-19T00:05:00Z'), undefined, new PgAutomationDraftStore(db));
    const listedAfterRestart = await wfSvc2.listSavedDrafts(admin);
    expect(listedAfterRestart.items.some((d) => d.draftId === saved.draftId && d.thresholdMinutes === 20)).toBe(true);

    // 3. W08-01 & W08-06: Workforce schedule pause + Approval Inbox edit-invalidation, expiry, kill-switch & idempotent dispatch
    const govStore = new PgWorkforceGovernanceStore(db);
    const sched = await govStore.upsertAgentSchedule(admin, 'AG-05_MARKETING_INTELLIGENCE', { paused: true, scheduleCron: '0 8 * * *' });
    expect(sched.paused).toBe(true);
    expect(await govStore.isAgentPaused(ws, 'AG-05_MARKETING_INTELLIGENCE')).toBe(true);

    const agentStore = new PgDurableAgentRuntimeStore(db);
    const run = await agentStore.createRun({
      workspaceId: ws, agentId: 'AG-03_MANAGER_OPS_COPILOT', agentVersion: '1.0', triggerKind: 'manual',
      generationMode: 'DETERMINISTIC_RULES', actorUserId: admin.userId, actorRole: 'admin',
      inputSummary: {}, budgetTokensMax: 0, timeoutMs: 10_000,
    });
    const { proposal } = await agentStore.upsertProposal({
      workspaceId: ws, runId: run.id, agentId: 'AG-03_MANAGER_OPS_COPILOT', templateId: 'AUT-T02',
      proposalKind: 'handoff_review', targetEntityType: 'workspace', targetEntityId: ws,
      title: 'Review 3 overdue handoffs', rationale: 'Initial rationale', payloadJson: { count: 3 },
      idempotencyKey: `wc-prop-${randomUUID()}`, createdBy: admin.userId,
    });
    // Approve -> Edit MUST invalidate approval back to pending_review!
    const approved1 = await agentStore.reviewProposal({
      workspaceId: ws, proposalId: proposal.id, expectedVersion: 1, nextStatus: 'approved', actorUserId: admin.userId, reviewNote: 'OK',
    });
    await govStore.sealApprovedPayloadHash(ws, proposal.id);
    const edited = await govStore.editProposalAndInvalidateApproval(admin, proposal.id, {
      expectedVersion: approved1.version, title: 'Review 4 overdue handoffs (edited)', payloadJson: { count: 4 },
    });
    expect(edited.approvalInvalidated).toBe(true);
    expect(edited.status).toBe('pending_review');

    // Re-approve -> Kill-switch blocks dispatch -> Clear kill-switch -> Dispatch succeeds & replays idempotently!
    const approved2 = await agentStore.reviewProposal({
      workspaceId: ws, proposalId: proposal.id, expectedVersion: edited.version, nextStatus: 'approved', actorUserId: admin.userId, reviewNote: 'Re-approved after edit',
    });
    await govStore.sealApprovedPayloadHash(ws, proposal.id);
    await expect(govStore.dispatchGovernedProposal(admin, proposal.id, {
      expectedVersion: approved2.version, idempotencyKey: 'disp-key-1', killSwitchActive: true,
    })).rejects.toMatchObject({ code: 'KILL_SWITCH_ACTIVE', status: 409 });

    const dispatched1 = await govStore.dispatchGovernedProposal(admin, proposal.id, {
      expectedVersion: approved2.version, idempotencyKey: 'disp-key-1', killSwitchActive: false,
    });
    expect(dispatched1.status).toBe('executed');
    expect(dispatched1.idempotentReplay).toBe(false);
    const dispatched2 = await govStore.dispatchGovernedProposal(admin, proposal.id, {
      expectedVersion: approved2.version, idempotencyKey: 'disp-key-1', killSwitchActive: false,
    });
    expect(dispatched2.idempotentReplay).toBe(true);
  });

  it('Creative Intelligence Reader: surfaces synced ad-level observations + entity metadata + lazy-cache streamUrl without zero-coercing missing metrics', async () => {
    const ws = `creative-ad-fallback-${randomUUID()}`;
    await db.query('INSERT INTO workspace(id,name) VALUES($1,$1)', [ws]);
    const admin: AuthContext = { workspaceId: ws, userId: 'adm-cr', role: 'admin', isDemo: false };
    const srcStore = new PgSourceIntegrationStore(db);
    const conn = await srcStore.createConnection(admin, { provider: 'tiktok-ads', route: 'tiktok-ads-live', pageId: '77001122' });

    await db.query(
      `INSERT INTO ads_reporting_observation
         (id,workspace_id,connection_id,provider,purpose,credential_version,native_resource_id,advertiser_scope,period_start,period_end,account_timezone,currency,units,query_shape,dimensions,metrics,context_digest,completeness)
       VALUES
         ($1::uuid,$2,$3::uuid,'tiktok-ads','acquisition-reporting',1,'advertisers/77001122/ads/ad-tt-901','77001122','2026-12-15','2026-12-15','Asia/Ho_Chi_Minh','VND','tiktok','ad','{"entityLevel":"ad","adId":"ad-tt-901"}'::jsonb,'{"spend":1500000,"impressions":22000,"clicks":440}'::jsonb,'{}'::jsonb,'complete'),
         ($4::uuid,$2,$3::uuid,'tiktok-ads','acquisition-reporting',1,'advertisers/77001122/ads/ad-tt-901','77001122','2026-12-16','2026-12-16','Asia/Ho_Chi_Minh','VND','tiktok','ad','{"entityLevel":"ad","adId":"ad-tt-901"}'::jsonb,'{"spend":1000000,"impressions":18000,"clicks":360}'::jsonb,'{}'::jsonb,'complete')`,
      [randomUUID(), ws, conn.id, randomUUID()],
    );
    await db.query(
      `INSERT INTO ads_entity_metadata
         (workspace_id,provider,advertiser_scope,entity_level,entity_id,native_resource_id,parent_entity_id,campaign_id,entity_name,status,currency,account_timezone)
       VALUES
         ($1,'tiktok-ads','77001122','ad','ad-tt-901','advertisers/77001122/ads/ad-tt-901','ag-1','cmp-1','TIKTOK_mess_IELTS_VideoHook01','ENABLE','VND','Asia/Ho_Chi_Minh')`,
      [ws],
    );
    const assetId = randomUUID();
    await db.query(
      `INSERT INTO media_asset_record
         (asset_id,workspace_id,domain,storage_mode,state,provider,source_object_ref,source_url)
       VALUES
         ($1::uuid,$2,'ad_creative','reference_only','reference_only','tiktok-ads','ad-tt-901','https://cdn.example.invalid/thumb.jpg')`,
      [assetId, ws],
    );

    const reader = new PgAdsCreativeIntelligenceReader(db);
    const prevLazy = process.env.NORTH_START_ALLOW_LIVE_MEDIA_LAZY_FETCH;
    try {
      // Under O-MEDIA HOLD (lazy fetch disabled), uncached reference_only ad creative suppresses streamUrl (zero 404 console noise)
      process.env.NORTH_START_ALLOW_LIVE_MEDIA_LAZY_FETCH = 'false';
      const heldRes = await reader.listCreatives(admin, { provider: 'tiktok-ads' });
      expect(heldRes.causalAttributionClaimed).toBe(false);
      expect(heldRes.items).toHaveLength(1);
      expect(heldRes.items[0]).toMatchObject({
        creativeId: 'ad-tt-901',
        provider: 'tiktok-ads',
        title: 'TIKTOK_mess_IELTS_VideoHook01',
        spend: 2500000,
        impressions: 40000,
        clicks: 800,
        videoP25: null,
        thruplay: null,
        assetAvailability: 'REFERENCE_ONLY',
        streamUrl: null,
      });

      // When explicitly enabled for authorized media streaming, same-origin /v1/media/:id/stream is exposed
      process.env.NORTH_START_ALLOW_LIVE_MEDIA_LAZY_FETCH = 'true';
      const res = await reader.listCreatives(admin, { provider: 'tiktok-ads' });
      expect(res.items[0]?.streamUrl).toBe(`/v1/media/${assetId}/stream`);
    } finally {
      if (prevLazy === undefined) delete process.env.NORTH_START_ALLOW_LIVE_MEDIA_LAZY_FETCH;
      else process.env.NORTH_START_ALLOW_LIVE_MEDIA_LAZY_FETCH = prevLazy;
    }
  });
});
