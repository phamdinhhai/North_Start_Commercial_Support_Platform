import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import type { SourceObservation } from '../../ports/source-observation';
import { installContentDigester } from '../../ports/content-digester-runtime';
import { configuredContentDigester } from '../crypto/configured-content-digester';
import { Migrator, loadMigrations } from '../postgres/migrator';
import { PostgresService } from '../postgres/postgres.service';
import { PgSourceIntegrationStore } from './pg-source-integration.store';

const suite = process.env.TEST_DATABASE_URL ? describe : describe.skip;

suite('PgSourceIntegrationStore Pancake PAN-01..04 PostgreSQL verification', () => {
  let db: PostgresService;
  let store: PgSourceIntegrationStore;
  const ctx: AuthContext = {
    workspaceId: `pan-pg-${randomUUID()}`,
    userId: 'pan-pg-admin',
    role: 'admin',
    isDemo: false,
  };

  beforeAll(async () => {
    db = new PostgresService({ connectionString: process.env.TEST_DATABASE_URL });
    await new Migrator(db, loadMigrations()).up();
    await db.query('INSERT INTO workspace(id,name) VALUES($1,$1)', [ctx.workspaceId]);
    installContentDigester(configuredContentDigester({ NODE_ENV: 'test' }));
    store = new PgSourceIntegrationStore(db);
  });

  afterAll(async () => {
    await db?.onModuleDestroy();
  });

  it('prevents per-message Lead amplification (PAN-02), orders by occurredAt (PAN-03), and projects sanitized HTML + attachments + metadata (PAN-01/04)', async () => {
    const conn = await store.createConnection(ctx, {
      provider: 'pancake',
      route: 'pancake-page-api',
      pageId: 'pg-pan-1',
    });

    const mkObs = (
      messageId: string,
      conversationId: string,
      occurredAt: string,
      utterance: string,
      displayName: string,
      originalExtra: Record<string, unknown> = {},
    ): SourceObservation => ({
      schemaVersion: 1,
      provider: 'pancake',
      route: 'pancake-page-api',
      accountId: 'pg-pan-1',
      synthetic: false,
      sourceAuthority: 'authorized_live_api',
      completeness: 'UNKNOWN',
      verification: 'UNVERIFIED',
      receiptId: `rcpt-${randomUUID()}`,
      native: {
        system: 'pancake',
        pageId: 'pg-pan-1',
        conversationId,
        messageId,
        eventId: null,
        revision: null,
      },
      observedAt: '2026-12-18T00:00:00.000Z',
      occurredAt,
      lifecycle: 'upsert-observed',
      displayName,
      rawPayload: {
        utterance,
        speaker: 'customer',
        original: {
          connector: 'pancake-page-token-api',
          conversationId,
          messageId,
          commercialTriggerVerified: true,
          ...originalExtra,
        },
      },
    });

    // Ingest 10 messages out-of-order (including concurrent batch) on conv-1 + 1 message on conv-2 with identical displayName
    const laterMsg = mkObs(
      'm-later',
      'conv-1',
      '2026-12-10T10:30:00.000Z',
      '<div>Tin nhắn <b>sau</b>&nbsp;&amp;&nbsp;có <script>evil()</script></div>',
      'Trần Thu Hà',
      {
        channel: 'INBOX',
        tags: ['IELTS', 'Quan tâm'],
        customerAvatarUrl: 'https://cdn.pages.fm/ha.jpg',
        referral: { adId: 'ad_777', postId: null, source: 'ADS', ref: null, ctwaClid: null },
        attachments: [{ id: 'a1', kind: 'image', url: 'https://cdn.pages.fm/img.jpg', previewUrl: null, mimeType: 'image/jpeg', fileName: null, sizeBytes: null, width: 640, height: 480, stickerId: null, assetState: 'reference_only' }],
        contentType: 'mixed',
      },
    );
    const earlierMsg = mkObs(
      'm-earlier',
      'conv-1',
      '2026-12-10T09:00:00.000Z',
      '<p>Tin nhắn đầu tiên</p>',
      'Trần Thu Hà',
    );
    const concurrentBatch = Array.from({ length: 8 }, (_, idx) =>
      mkObs(
        `m-mid-${idx + 1}`,
        'conv-1',
        `2026-12-10T09:${String(10 + idx).padStart(2, '0')}:00.000Z`,
        `Tin nhắn giữa #${idx + 1}`,
        'Trần Thu Hà',
      ),
    );
    const distinctPersonSameName = mkObs(
      'm-other-1',
      'conv-2',
      '2026-12-10T11:00:00.000Z',
      'Mình là khách khác trùng tên',
      'Trần Thu Hà',
    );

    const first = await store.intake(ctx, conn.id, laterMsg);
    const concurrentResults = await Promise.all(concurrentBatch.map((obs) => store.intake(ctx, conn.id, obs)));
    const second = await store.intake(ctx, conn.id, earlierMsg);
    const otherConv = await store.intake(ctx, conn.id, distinctPersonSameName);

    // PAN-02: All 10 messages on conv-1 share EXACTLY 1 Lead; conv-2 has its own separate Lead (I-06)
    expect(second.leadId).toBe(first.leadId);
    expect(second.disposition).toBe('object_aligned');
    for (const r of concurrentResults) {
      expect(r.leadId).toBe(first.leadId);
    }
    expect(otherConv.leadId).not.toBe(first.leadId);

    const leadCountRow = (await db.query<{ n: number }>('SELECT count(*)::int AS n FROM lead WHERE workspace_id=$1', [ctx.workspaceId])).rows[0]!;
    expect(leadCountRow.n).toBe(2);

    // PAN-01 / PAN-03 / PAN-04: Read projection orders by occurredAt (m-earlier BEFORE m-later!), sanitizes HTML on read, and exposes metadata
    const page = await store.conversationPage(ctx.workspaceId, ctx.userId, { actorRole: 'admin', conversationId: 'conv-1' });
    expect(page.items).toHaveLength(1);
    const conv = page.items[0]!;
    expect(conv.displayName).toBe('Trần Thu Hà');
    expect(conv.channel).toBe('INBOX');
    expect(conv.tags).toEqual(['IELTS', 'Quan tâm']);
    expect(conv.customerAvatarUrl).toBe('https://cdn.pages.fm/ha.jpg');
    expect(conv.referral).toMatchObject({ adId: 'ad_777', source: 'ADS' });
    expect(conv.associatedLeads).toHaveLength(1);
    expect(conv.historicalLeadAmplificationCount).toBe(0);
    expect(conv.messages).toHaveLength(10);
    expect(conv.messages[0]!.messageId).toBe('m-earlier');
    expect(conv.messages[0]!.observedAt).toBe('2026-12-10T09:00:00.000Z');
    expect(conv.messages[0]!.timeSource).toBe('source_message_time');
    expect(conv.messages[0]!.utterance).toBe('Tin nhắn đầu tiên');

    const lastMsg = conv.messages[9]!;
    expect(lastMsg.messageId).toBe('m-later');
    expect(lastMsg.observedAt).toBe('2026-12-10T10:30:00.000Z');
    expect(lastMsg.utterance).toBe('Tin nhắn sau & có');
    expect(lastMsg.hadHtml).toBe(true);
    expect(lastMsg.attachments).toHaveLength(1);
    expect(lastMsg.attachments?.[0]?.kind).toBe('image');

    // ID01 live ingress enforcement: caller-supplied sales_inquiry/hasExplicitCommercialTrigger MUST NOT seed a Lead without commercialTriggerVerified=true.
    const unverifiedLive = mkObs(
      'm-unverified-live',
      'conv-live-support',
      '2026-12-10T12:00:00.000Z',
      'Khách hỏi bảo hành không có trigger server',
      'Nguyễn Hỗ Trợ',
      {
        commercialTriggerVerified: false,
        commercialIntakePolicy: 'strict',
        interactionCategory: 'sales_inquiry',
        hasExplicitCommercialTrigger: true,
      },
    );
    const unverifiedReceipt = await store.intake(ctx, conn.id, unverifiedLive);
    expect(unverifiedReceipt.leadId).toBeNull();
    expect(unverifiedReceipt.disposition).toBe('conversation_only');
    const finalLeadCount = (await db.query<{ n: number }>('SELECT count(*)::int AS n FROM lead WHERE workspace_id=$1', [ctx.workspaceId])).rows[0]!;
    expect(finalLeadCount.n).toBe(2);
  });
});
