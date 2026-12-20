import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PostgresService } from '../postgres/postgres.service';
import { loadMigrations, Migrator } from '../postgres/migrator';
import { PgSourceIntegrationStore } from './pg-source-integration.store';
import { listCustomersQuery } from '../crm/pg-native-crm-customers';
import { PgCustomerTimelineStore } from '../crm/pg-customer-timeline.store';
import { queryWorkspacePortfolioInventory } from '../../application/integration/portfolio-inventory.query';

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
      pageName: 'Hoc tieng Nhat Yoko Test',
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
    expect(enrichedAdmin?.pageName).toBe('Hoc tieng Nhat Yoko Test');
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
    expect(pancakeGroup?.resources[0]?.displayName).toBe('Hoc tieng Nhat Yoko Test');
    expect(pancakeGroup?.resources[0]?.typedCounts.conversations).toBe(1);
  });
});
