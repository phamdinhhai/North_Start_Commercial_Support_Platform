import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { PostgresService } from '../postgres/postgres.service';
import { Migrator, loadMigrations } from '../postgres/migrator';
import { PgSourceIntegrationStore } from './pg-source-integration.store';
import { SourceIntegrationService } from '../../application/source-integration/source-integration.service';
import { ZaloPersonalConnectionService } from '../../application/source-integration/zalo-personal-connection';
import { decodeZaloPersonalSynthetic, ZALO_PERSONAL_SYNTHETIC_FIXTURE } from '../../adapters/zalo-personal-synthetic/zalo-personal-fixture';
import { projectSyntheticZcaMessage } from '../../adapters/zalo-personal-synthetic/zca-message.fixture';
import { zcaUserMessage } from '../../adapters/zalo-personal-synthetic/zca-message.test-support';
import { installContentDigester } from '../../ports/content-digester-runtime';
import { configuredContentDigester } from '../crypto/configured-content-digester';
import type { AuthContext } from '../../ports/auth';

const suite = process.env.TEST_DATABASE_URL ? describe : describe.skip;

suite('durable synthetic Zalo Personal connection slice (PostgreSQL)', () => {
  let db: PostgresService;
  let store: PgSourceIntegrationStore;
  let sourceService: SourceIntegrationService;
  let zaloService: ZaloPersonalConnectionService;

  const admin: AuthContext = {
    workspaceId: `zalo-pg-${randomUUID()}`,
    userId: 'zalo-admin',
    role: 'admin',
    isDemo: false,
  };
  const salesOwner: AuthContext = {
    workspaceId: admin.workspaceId,
    userId: 'zalo-sales-owner',
    role: 'sales',
    isDemo: false,
  };
  const salesOther: AuthContext = {
    workspaceId: admin.workspaceId,
    userId: 'zalo-sales-other',
    role: 'sales',
    isDemo: false,
  };

  beforeAll(async () => {
    db = new PostgresService({ connectionString: process.env.TEST_DATABASE_URL });
    await new Migrator(db, loadMigrations()).up();
    await db.query('INSERT INTO workspace(id,name) VALUES($1,$1)', [admin.workspaceId]);
    installContentDigester(configuredContentDigester({ NODE_ENV: 'test' }));
    store = new PgSourceIntegrationStore(db);
    sourceService = new SourceIntegrationService(store, async () => undefined, true);
    zaloService = new ZaloPersonalConnectionService(sourceService, {
      example: ZALO_PERSONAL_SYNTHETIC_FIXTURE,
      decode: decodeZaloPersonalSynthetic,
    });
  });

  afterAll(async () => {
    await db?.onModuleDestroy();
  });

  it('persists zalo-personal connection, deduplicates receipts, isolates namespaces, enforces RBAC and supports protected readback', async () => {
    const conn = await zaloService.createConnection(admin, 'zalo-personal-acct-1');
    expect(conn).toMatchObject({
      provider: 'zalo-personal',
      route: 'zalo-personal-synthetic',
      pageId: 'zalo-personal-acct-1',
      status: 'active',
      health: 'SYNTHETIC_ONLY',
    });

    const fixture = structuredClone(ZALO_PERSONAL_SYNTHETIC_FIXTURE) as Record<string, any>;
    fixture.receiptId = `zalo-rcpt-${randomUUID()}`;
    fixture.payload.accountId = 'zalo-personal-acct-1';
    fixture.payload.threadId = 'zalo-thread-shared';
    fixture.payload.message.senderId = 'zalo-thread-shared';
    fixture.payload.message.msgId = `zalo-msg-${randomUUID()}`;
    fixture.payload.message.recipientId = 'zalo-personal-acct-1';

    const first = await zaloService.intakeIncomingMessage(admin, conn.id, {
      fixture,
      claimResponsibility: false,
    });
    expect(first).toMatchObject({
      disposition: 'stored',
      quarantineReason: null,
      verification: 'UNVERIFIED',
      completeness: 'UNKNOWN',
    });
    expect(first.leadId).toBeTruthy();

    // Verify seeded lead has distinct zalo-personal:account conversationSource and unassigned ownership.
    const leadRow = (
      await db.query<{ conversation_source: string; owner_user_id: string | null; attribution: string }>(
        'SELECT conversation_source, owner_user_id, attribution FROM lead WHERE id=$1',
        [first.leadId],
      )
    ).rows[0];
    expect(leadRow).toEqual({
      conversation_source: 'zalo-personal:account',
      owner_user_id: null,
      attribution: 'unknown',
    });

    // Exact replay deduplicates cleanly.
    const dup = await zaloService.intakeIncomingMessage(admin, conn.id, {
      fixture,
      claimResponsibility: false,
    });
    expect(dup).toMatchObject({ disposition: 'receipt_duplicate', leadId: first.leadId });

    // Tampered replay with same receiptId fails with RECEIPT_COLLISION.
    const tampered = structuredClone(fixture);
    tampered.payload.message.text = 'Tampered Zalo Personal text';
    await expect(
      zaloService.intakeIncomingMessage(admin, conn.id, {
        fixture: tampered,
        claimResponsibility: false,
      }),
    ).rejects.toMatchObject({ code: 'RECEIPT_COLLISION', status: 409 });

    // Exercise the original zca-js UserMessage model on the existing native
    // identity; this intake must link a receipt without creating another Lead.
    const donorReceiptId = `zalo-zca-${randomUUID()}`;
    const message = fixture.payload.message;
    const donorEvent = zcaUserMessage(conn.pageId, {
      uidFrom: message.senderId, idTo: '0', msgType: 'webchat',
      msgId: message.msgId, cliMsgId: message.cliMsgId,
      ts: String(message.sentAtMs), content: message.text,
    });
    const donorFixture = projectSyntheticZcaMessage(donorEvent, {
      synthetic: true, accountId: conn.pageId, receiptId: donorReceiptId,
      displayName: fixture.displayName, observedAt: fixture.observedAt,
    });
    const aligned = await zaloService.intakeIncomingMessage(admin, conn.id, {
      fixture: donorFixture,
      claimResponsibility: false,
    });
    expect(aligned).toMatchObject({ disposition: 'object_aligned', leadId: first.leadId });
    const storedDonor = await db.query(
      'SELECT 1 FROM source_receipt WHERE workspace_id=$1 AND receipt_id=$2',
      [admin.workspaceId, donorReceiptId],
    );
    expect(storedDonor.rowCount).toBe(1);
    const leads = await db.query('SELECT id FROM lead WHERE workspace_id=$1', [admin.workspaceId]);
    expect(leads.rows).toEqual([{ id: first.leadId }]);

    // Missing native messageId quarantines without retaining raw text.
    const quarantinedFixture = structuredClone(fixture) as Record<string, any>;
    quarantinedFixture.receiptId = `zalo-rcpt-q-${randomUUID()}`;
    quarantinedFixture.payload.message.msgId = null;
    quarantinedFixture.payload.message.text = 'Quarantined secret utterance';
    const quarantined = await zaloService.intakeIncomingMessage(admin, conn.id, {
      fixture: quarantinedFixture,
      claimResponsibility: false,
    });
    expect(quarantined).toMatchObject({
      leadId: null,
      envelopeId: null,
      disposition: 'unknown',
      quarantineReason: 'UNKNOWN_NATIVE_ID',
    });
    const qRow = (
      await db.query('SELECT observation FROM source_receipt WHERE workspace_id=$1 AND receipt_id=$2', [
        admin.workspaceId,
        quarantinedFixture.receiptId,
      ])
    ).rows[0];
    expect(JSON.stringify(qRow)).not.toContain('Quarantined secret utterance');

    // Health reflects local receipts and quarantine honestly.
    const health = await zaloService.connectionHealth(admin, conn.id);
    expect(health).toMatchObject({
      provider: 'zalo-personal',
      route: 'zalo-personal-synthetic',
      health: 'SYNTHETIC_ONLY',
      delivery: { receiptCount: 3, quarantineCount: 1 },
      capabilities: {
        incomingFixtureIntake: true,
        outboundMessaging: false,
        friendRequests: false,
        bulkCollection: false,
        sessionScraping: false,
      },
    });

    // Assign lead to salesOwner and verify lead-scoped RBAC on Inbox and protected context.
    await db.query('UPDATE lead SET owner_user_id=$1 WHERE id=$2', [salesOwner.userId, first.leadId]);

    const ownerInbox = await zaloService.listConversations(salesOwner, { connectionId: conn.id });
    expect(ownerInbox.items).toHaveLength(1);
    expect(ownerInbox.items[0]).toMatchObject({
      provider: 'zalo-personal',
      conversationId: 'zalo-thread-shared',
      connectionId: conn.id,
      pageId: 'zalo-personal-acct-1',
    });

    const ownerContext = await zaloService.readProtectedContext(salesOwner, 'zalo-thread-shared', {
      connectionId: conn.id,
      accountId: 'zalo-personal-acct-1',
    });
    expect(ownerContext).toMatchObject({
      item: {
        provider: 'zalo-personal',
        conversationId: 'zalo-thread-shared',
        connectionId: conn.id,
      },
      verification: 'UNVERIFIED',
      completeness: 'UNKNOWN',
    });

    // Unassigned sales user cannot see the conversation or protected context.
    const otherInbox = await zaloService.listConversations(salesOther, { connectionId: conn.id });
    expect(otherInbox.items).toHaveLength(0);
    await expect(
      zaloService.readProtectedContext(salesOther, 'zalo-thread-shared', { connectionId: conn.id }),
    ).rejects.toMatchObject({ code: 'CONVERSATION_NOT_FOUND', status: 404 });

    // Namespace isolation: a second Zalo Personal connection with the same native threadId causes 409 ambiguity
    // when queried without connectionId, and resolves cleanly when scoped.
    const conn2 = await zaloService.createConnection(admin, 'zalo-personal-acct-2');
    const fixture2 = structuredClone(fixture) as Record<string, any>;
    fixture2.receiptId = `zalo-rcpt-2-${randomUUID()}`;
    fixture2.payload.accountId = 'zalo-personal-acct-2';
    fixture2.payload.message.recipientId = 'zalo-personal-acct-2';
    fixture2.payload.message.msgId = `zalo-msg-2-${randomUUID()}`;
    await zaloService.intakeIncomingMessage(admin, conn2.id, {
      fixture: fixture2,
      claimResponsibility: false,
    });
    await expect(zaloService.readProtectedContext(admin, 'zalo-thread-shared')).rejects.toMatchObject({
      code: 'CONVERSATION_SCOPE_AMBIGUOUS',
      status: 409,
    });
    const scoped2 = await zaloService.readProtectedContext(admin, 'zalo-thread-shared', {
      connectionId: conn2.id,
      accountId: 'zalo-personal-acct-2',
    });
    expect(scoped2.item.connectionId).toBe(conn2.id);

    // Revocation hides active reads and blocks subsequent intake.
    await zaloService.revokeConnection(admin, conn2.id);
    await expect(
      zaloService.intakeIncomingMessage(admin, conn2.id, {
        fixture: fixture2,
        claimResponsibility: false,
      }),
    ).rejects.toMatchObject({ code: 'CONNECTION_REVOKED', status: 403 });
    await expect(
      zaloService.readProtectedContext(admin, 'zalo-thread-shared', { connectionId: conn2.id }),
    ).rejects.toMatchObject({ code: 'CONVERSATION_NOT_FOUND', status: 404 });
  });
});
