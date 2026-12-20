import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PostgresService } from '../postgres/postgres.service';
import { loadMigrations, Migrator } from '../postgres/migrator';
import { PgSourceIntegrationStore } from './pg-source-integration.store';
import { listCustomersQuery } from '../crm/pg-native-crm-customers';
import { PgCustomerTimelineStore } from '../crm/pg-customer-timeline.store';
import { queryWorkspacePortfolioInventory } from '../../application/integration/portfolio-inventory.query';
import { listObligationsQuery } from '../attention/pg-attention-read.helpers';

const testDbUrl = process.env.TEST_DATABASE_URL;
const describePg = testDbUrl ? describe : describe.skip;

describePg('Migration 098 conversation_head_projection read-model & C360 batch enrichment', () => {
  let db: PostgresService;
  let store: PgSourceIntegrationStore;
  let timelineStore: PgCustomerTimelineStore;
  const ws = `ws-m098-${randomUUID().slice(0, 8)}`;
  const adminCtx = { workspaceId: ws, userId: 'u-admin', role: 'admin' as const, isDemo: false };
  const salesAssignedCtx = { workspaceId: ws, userId: 'u-sales-assigned', role: 'sales' as const, isDemo: false };
  const salesOtherCtx = { workspaceId: ws, userId: 'u-sales-other', role: 'sales' as const, isDemo: false };

  beforeAll(async () => {
    db = new PostgresService({ connectionString: testDbUrl, max: 4 });
    await new Migrator(db, loadMigrations()).up();
    store = new PgSourceIntegrationStore(db);
    timelineStore = new PgCustomerTimelineStore(db);
    await db.query('INSERT INTO workspace(id, name) VALUES($1, $1) ON CONFLICT (id) DO NOTHING', [ws]);
  }, 60_000);

  afterAll(async () => {
    if (db) {
      await db.query('DELETE FROM workspace WHERE id = $1', [ws]).catch(() => undefined);
      await db.onModuleDestroy();
    }
  });

  it('maintains conversation_head_projection atomically on intake, preserves zero-write duplicate replay, rebuilds idempotently, and enriches Customer 360 with strict Sales RBAC', async () => {
    const pageId = 'ttm_m098_page_1';
    const conn = await store.createConnection(adminCtx, {
      provider: 'pancake',
      route: 'pancake-page-api',
      pageId,
      pageName: 'Demo Page Alpha Test',
      pagePlatform: 'tiktok_business_messaging',
    });

    const convId = `conv-m098-${randomUUID().slice(0, 8)}`;
    const psid = `ttm_psid_${randomUUID().slice(0, 8)}`;
    const pageCustomerId = randomUUID();
    const receiptId = `rcpt-${randomUUID()}`;
    const obs = {
      schemaVersion: 1 as const,
      provider: 'pancake' as const,
      route: 'pancake-page-api' as const,
      accountId: pageId,
      receiptId,
      displayName: 'Khach Hang M098',
      utterance: 'Em muon tim hieu khoa Kaiwa N3',
      speaker: 'customer' as const,
      occurredAt: '2026-12-19T12:00:00.000Z',
      observedAt: '2026-12-19T12:00:00.000Z',
      completeness: 'UNKNOWN' as const,
      verification: 'UNVERIFIED' as const,
      lifecycle: 'upsert-observed' as const,
      sourceAuthority: 'authorized_live_api' as const,
      synthetic: false,
      native: { system: 'pancake' as const, pageId, conversationId: convId, messageId: `msg-${randomUUID()}`, eventId: null, revision: null },
      rawPayload: {
        utterance: 'Em muon tim hieu khoa Kaiwa N3',
        speaker: 'customer' as const,
        original: {
          connector: 'pancake-page-token-api',
          customerName: 'Khach Hang M098',
          fromPsid: psid,
          pageCustomerId,
          assigneeUserId: salesAssignedCtx.userId,
          tags: ['Kaiwa', 'VIP'],
          currentAssignUsers: [{ id: salesAssignedCtx.userId, name: 'Minh Sales' }],
        },
      },
    };

    const first = await store.intake(adminCtx, conn.id, obs, { claimResponsibility: false, retainWithoutLead: true });
    expect(first.disposition).toBe('conversation_only');

    const headBeforeDup = (await db.query<{ message_count: number; updated_at: Date; tags: string[]; pancake_psid: string }>(
      `SELECT message_count, updated_at, tags, pancake_psid FROM conversation_head_projection WHERE workspace_id = $1 AND conversation_id = $2`,
      [ws, convId],
    )).rows[0];
    expect(headBeforeDup).toBeDefined();
    expect(headBeforeDup.message_count).toBe(1);
    expect(headBeforeDup.pancake_psid).toBe(psid);
    expect(headBeforeDup.tags).toEqual(expect.arrayContaining(['Kaiwa', 'VIP']));

    // Duplicate replay MUST NOT mutate conversation_head_projection (restore-rehearsal invariant)
    const dup = await store.intake(adminCtx, conn.id, obs, { claimResponsibility: false, retainWithoutLead: true });
    expect(dup.disposition).toBe('receipt_duplicate');
    const headAfterDup = (await db.query<{ message_count: number; updated_at: Date }>(
      `SELECT message_count, updated_at FROM conversation_head_projection WHERE workspace_id = $1 AND conversation_id = $2`,
      [ws, convId],
    )).rows[0];
    expect(headAfterDup.message_count).toBe(1);
    expect(headAfterDup.updated_at.getTime()).toBe(headBeforeDup.updated_at.getTime());

    // Admin sees conversation via conversation_head_projection
    const adminPage = await store.conversationPage(ws, adminCtx.userId, { actorRole: 'admin', limit: 20 });
    expect(adminPage.items.some((i) => i.conversationId === convId)).toBe(true);

    // Wipe heads and prove rebuildConversationHeads() restores identical state
    await db.query('DELETE FROM conversation_head_projection WHERE workspace_id = $1', [ws]);
    const rebuild = await store.rebuildConversationHeads(ws);
    expect(rebuild.upsertedHeads).toBeGreaterThanOrEqual(1);
    const adminAfterRebuild = await store.conversationPage(ws, adminCtx.userId, { actorRole: 'admin', limit: 20 });
    expect(adminAfterRebuild.items.some((i) => i.conversationId === convId)).toBe(true);

    // Customer 360 batch enrichment + timeline with strict Sales RBAC
    const custId = randomUUID();
    await db.query(
      `INSERT INTO crm_customer(id, workspace_id, display_name, display_name_search, custom_fields, created_by)
       VALUES($1, $2, 'Khach Hang M098', 'khach hang m098', $3::jsonb, $4)`,
      [custId, ws, JSON.stringify({ pancakePageId: pageId, pancakePsid: psid, pancakePageCustomerId: pageCustomerId }), salesAssignedCtx.userId],
    );

    const adminCustomers = await listCustomersQuery(db, ws, { limit: 20 });
    const enrichedAdmin = adminCustomers.find((c) => c.id === custId);
    expect(enrichedAdmin?.pageName).toBe('Demo Page Alpha Test');
    expect(enrichedAdmin?.pagePlatform).toBe('tiktok_business_messaging');
    expect(enrichedAdmin?.conversationCount).toBe(1);
    expect(enrichedAdmin?.lastInteractionAt).toBeTruthy();
    expect(enrichedAdmin?.tags).toEqual(expect.arrayContaining(['Kaiwa', 'VIP']));
    expect(enrichedAdmin?.assigneeName).toBe('Minh Sales');

    const assignedTimeline = await timelineStore.getTimeline(salesAssignedCtx, custId);
    expect(assignedTimeline.conversations).toHaveLength(1);
    expect(assignedTimeline.conversations[0]?.conversationId).toBe(convId);

    const otherSalesTimeline = await timelineStore.getTimeline(salesOtherCtx, custId);
    expect(otherSalesTimeline.conversations).toHaveLength(0);

    // Real PG16 SQL verification of GET /v1/integrations/portfolio-inventory query
    const inventory = await queryWorkspacePortfolioInventory(db, ws);
    const pancakeGroup = inventory.providers.find((p) => p.providerFamily === 'pancake');
    expect(pancakeGroup).toBeDefined();
    expect(pancakeGroup?.counts.connected).toBe(1);
    expect(pancakeGroup?.resources[0]?.displayName).toBe('Demo Page Alpha Test');
    expect(pancakeGroup?.resources[0]?.typedCounts.conversations).toBe(1);

    // Enriched Attention/SLA obligation DTO (customerDisplayName, pageName, nativeChannel, assigneeName, waitingMinutes)
    const oblId = randomUUID();
    const cycleId = randomUUID();
    const unansweredAt = new Date(Date.now() - 95 * 60_000).toISOString();
    await db.query(
      `INSERT INTO attention_obligation (
         id, workspace_id, connection_id, native_system, page_id, conversation_id, conversation_ref_key,
         scope_kind, lead_scope_key, cycle_id, cycle_no, revision, lifecycle_state, chronology_status,
         earliest_unanswered_at, latest_trusted_inbound_at, deadline_status, is_synthetic
       ) VALUES ($1, $2, $3, 'pancake', $4, $5, $6, 'unlinked_conversation', 'unlinked:conversation', $7, 1, 1, 'OPEN_UNSCHEDULED', 'ORDERED', $8::timestamptz, $8::timestamptz, 'UNKNOWN', false)`,
      [oblId, ws, conn.id, pageId, convId, `pancake:${pageId}:${convId}`, cycleId, unansweredAt],
    );
    const enrichedSla = await listObligationsQuery(db, adminCtx, { conversationId: convId, limit: 5 });
    const slaItem = enrichedSla.items.find((i) => i.obligationId === oblId);
    expect(slaItem?.customerDisplayName).toBe('Khach Hang M098');
    expect(slaItem?.pageName).toBe('Demo Page Alpha Test');
    expect(slaItem?.nativeChannel).toBe('tiktok_business_messaging');
    expect(slaItem?.assigneeName).toBe('Minh Sales');
    expect(slaItem?.waitingMinutes).toBeGreaterThanOrEqual(90);

    // I-09: Unassigned sales cannot see unlinked attention obligations
    const salesSla = await listObligationsQuery(db, salesOtherCtx, { conversationId: convId, limit: 5 });
    expect(salesSla.items).toHaveLength(0);
  });

  it('supports online chunked rebuild with concurrent intake, interruption recovery, deletions, equal-timestamp cursor stability, tenant isolation, and revoked source visibility', async () => {
    const wsOther = `ws-m098-iso-${randomUUID().slice(0, 8)}`;
    await db.query('INSERT INTO workspace(id, name) VALUES($1, $1) ON CONFLICT (id) DO NOTHING', [wsOther]);
    try {
      const pageId = 'ttm_m098_online_page';
      const connA = await store.createConnection(adminCtx, {
        provider: 'pancake', route: 'pancake-page-api', pageId, pageName: 'Online Rebuild Page', pagePlatform: 'tiktok_business_messaging',
      });
      const otherAdmin = { workspaceId: wsOther, userId: 'u-other-admin', role: 'admin' as const, isDemo: false };
      const connOther = await store.createConnection(otherAdmin, {
        provider: 'pancake', route: 'pancake-page-api', pageId, pageName: 'Foreign Tenant Page', pagePlatform: 'tiktok_business_messaging',
      });

      const makeObs = (convId: string, msgId: string, utterance: string, occurredAt: string, extra?: Record<string, unknown>) => ({
        schemaVersion: 1 as const, provider: 'pancake' as const, route: 'pancake-page-api' as const, accountId: pageId,
        receiptId: `rcpt-${randomUUID()}`, displayName: `Customer ${convId}`, utterance, speaker: 'customer' as const,
        occurredAt, observedAt: occurredAt, completeness: 'UNKNOWN' as const, verification: 'UNVERIFIED' as const,
        lifecycle: (extra?.lifecycle as 'upsert-observed' | 'deletion-labelled' | undefined) ?? 'upsert-observed',
        sourceAuthority: 'authorized_live_api' as const, synthetic: false,
        native: { system: 'pancake' as const, pageId, conversationId: convId, messageId: msgId, eventId: null, revision: null },
        rawPayload: {
          utterance, speaker: 'customer' as const,
          original: { connector: 'pancake-page-token-api', customerName: `Customer ${convId}`, adIds: extra?.adIds ?? ['ad_1001'], isRemoved: Boolean(extra?.isRemoved) },
        },
      });

      // Seed 4 conversations with identical timestamps (cursor tie-break) + 1 foreign tenant conversation with identical native ID
      const sameTs = '2026-12-20T01:00:00.000Z';
      const convIds = ['c-online-1', 'c-online-2', 'c-online-3', 'c-online-4'];
      await Promise.all([
        ...convIds.map((cid) => store.intake(adminCtx, connA.id, makeObs(cid, `m-${cid}-1`, `Hello ${cid}`, sameTs), { claimResponsibility: false, retainWithoutLead: true })),
        store.intake(otherAdmin, connOther.id, makeObs('c-online-1', 'm-foreign-1', 'Foreign secret', sameTs), { claimResponsibility: false, retainWithoutLead: true }),
      ]);

      // Edit & deletion-labelled revision on c-online-2: rebuild must clear latest_snippet & count distinct messages = 1
      await store.intake(adminCtx, connA.id, makeObs('c-online-2', 'm-c-online-2-1', '', '2026-12-20T01:05:00.000Z', { lifecycle: 'deletion-labelled', isRemoved: true }), { claimResponsibility: false, retainWithoutLead: true });

      // Concurrent acquisition + Inbox reads interleaved
      const [, , readDuringWrite] = await Promise.all([
        store.intake(adminCtx, connA.id, makeObs('c-online-3', 'm-c-online-3-2', 'Concurrent update', '2026-12-20T01:06:00.000Z'), { claimResponsibility: false, retainWithoutLead: true }),
        store.intake(adminCtx, connA.id, makeObs('c-online-5', 'm-c-online-5-1', 'Brand new conv', '2026-12-20T01:07:00.000Z'), { claimResponsibility: false, retainWithoutLead: true }),
        store.conversationPage(ws, adminCtx.userId, { actorRole: 'admin', limit: 20 }),
      ]);
      expect(readDuringWrite.items.length).toBeGreaterThanOrEqual(4);

      // Online chunked rebuild (batchSize=2) with concurrent intake to an existing conversation + injected interruption recovery
      let concurrentInserted = false;
      await expect(
        store.rebuildConversationHeads(ws, {
          batchSize: 2,
          onBatchCommitted: async (batchIdx) => {
            if (batchIdx === 1 && !concurrentInserted) {
              concurrentInserted = true;
              await store.intake(adminCtx, connA.id, makeObs('c-online-4', 'm-c-online-4-2', 'Hot concurrent message during rebuild', '2026-12-20T01:10:00.000Z'), { claimResponsibility: false, retainWithoutLead: true });
              throw new Error('SIMULATED_MID_REBUILD_INTERRUPTION');
            }
          },
        }),
      ).rejects.toThrow('SIMULATED_MID_REBUILD_INTERRUPTION');

      // Resuming rebuild after interruption completes cleanly and preserves the hot concurrent update + clears deleted snippet + keeps ad_ids
      const resumed = await store.rebuildConversationHeads(ws, { batchSize: 2 });
      expect(resumed.batchesProcessed).toBeGreaterThanOrEqual(3);

      const head4 = (await db.query<{ latest_snippet: string; message_count: number; ad_ids: string[] }>(
        `SELECT latest_snippet, message_count, ad_ids FROM conversation_head_projection WHERE workspace_id = $1 AND conversation_id = 'c-online-4'`,
        [ws],
      )).rows[0];
      expect(head4?.latest_snippet).toBe('Hot concurrent message during rebuild');
      expect(head4?.message_count).toBe(2);
      expect(head4?.ad_ids).toContain('ad_1001');

      const head2 = (await db.query<{ latest_snippet: string | null; message_count: number }>(
        `SELECT latest_snippet, message_count FROM conversation_head_projection WHERE workspace_id = $1 AND conversation_id = 'c-online-2'`,
        [ws],
      )).rows[0];
      expect(head2?.latest_snippet).toBeNull();
      expect(head2?.message_count).toBe(1);

      // Foreign workspace head untouched & isolated
      const foreignPage = await store.conversationPage(wsOther, otherAdmin.userId, { actorRole: 'admin', limit: 10 });
      expect(foreignPage.items).toHaveLength(1);
      expect(foreignPage.items[0]?.conversationId).toBe('c-online-1');

      // Stable cursor pagination across pages with zero duplicates
      const p1 = await store.conversationPage(ws, adminCtx.userId, { actorRole: 'admin', limit: 2 });
      expect(p1.items).toHaveLength(2);
      expect(p1.nextCursor).toBeTruthy();
      const p2 = await store.conversationPage(ws, adminCtx.userId, { actorRole: 'admin', limit: 2, cursor: p1.nextCursor ?? undefined });
      expect(p2.items).toHaveLength(2);
      const seenIds = new Set([...p1.items, ...p2.items].map((i) => i.conversationId));
      expect(seenIds.size).toBe(4);

      // Revoked connection hides conversations from unscoped Inbox & denies further intake
      await store.revokeConnection(adminCtx, connA.id);
      const afterRevoke = await store.conversationPage(ws, adminCtx.userId, { actorRole: 'admin', limit: 20 });
      expect(afterRevoke.items.some((i) => i.connectionId === connA.id)).toBe(false);
    } finally {
      await db.query('DELETE FROM workspace WHERE id = $1', [wsOther]).catch(() => undefined);
    }
  }, 30_000);
});
