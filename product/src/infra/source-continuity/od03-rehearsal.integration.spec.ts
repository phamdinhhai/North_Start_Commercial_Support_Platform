import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomBytes, randomUUID } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import { createHmacContentDigester, InMemoryWorkspaceKeyring } from '../../ports/content-digester';
import { Migrator, loadMigrations } from '../postgres/migrator';
import { PostgresService } from '../postgres/postgres.service';
import { PgSourceIntegrationStore } from '../source-integration/pg-source-integration.store';
import { PgSourceEpisodeLinkStore } from './pg-source-episode-link.store';

const suite = process.env.TEST_DATABASE_URL ? describe : describe.skip;

suite('§8 OD-03 Isolated PG16 Dry-Run Classification, Append-Only Consolidation & Reversible Rollback Rehearsal', () => {
  let db: PostgresService;
  const wsId = `od03-rehearsal-${randomUUID()}`;
  const admin: AuthContext = { workspaceId: wsId, userId: 'od03-rehearsal-admin', role: 'admin', isDemo: false };
  const keyring = new InMemoryWorkspaceKeyring();
  keyring.rotate(wsId, 'k-rehearsal-1', randomBytes(32));
  const digester = createHmacContentDigester(keyring);
  const allowAll = async () => undefined;

  beforeAll(async () => {
    db = new PostgresService({ connectionString: process.env.TEST_DATABASE_URL });
    await new Migrator(db, loadMigrations()).up();
    await db.query('INSERT INTO workspace(id,name) VALUES($1,$1)', [wsId]);
  });

  afterAll(async () => {
    await db?.onModuleDestroy();
  });

  it('rehearses OD-03 classification, safe append-only consolidation, WorkItem hold protection & exact reversible rollback on isolated PG16', async () => {
    const sourceStore = new PgSourceIntegrationStore(db);
    const linkStore = new PgSourceEpisodeLinkStore(db);
    const conn = await sourceStore.createConnection(admin, {
      provider: 'pancake',
      route: 'pancake-synthetic',
      pageId: 'pg-od03-page-1',
    });

    // Seed exact historical topology mirroring north_start_op:
    // Group A (SAFE_CONSOLIDATION): 1 conversation with 3 legacy per-message Leads, 0 WorkItems, 0 Customer links.
    // Group B (WORKITEM_REVIEW_HOLD): 1 conversation with 2 legacy per-message Leads, where surplus Lead has an attached pilot_work_item.
    // Group C (SINGLE_LEAD_NO_ACTION): 1 conversation with 1 Lead.
    const seedLegacyReceipt = async (convId: string, msgId: string, receiptId: string) =>
      sourceStore.intake(admin, conn.id, {
        receiptId,
        schemaVersion: 1,
        completeness: 'UNKNOWN',
        verification: 'UNVERIFIED',
        provider: 'pancake',
        route: 'pancake-synthetic',
        accountId: 'pg-od03-page-1',
        sourceAuthority: 'synthetic_fixture',
        displayName: `Customer ${convId}`,
        lifecycle: 'upsert-observed',
        occurredAt: '2026-12-10T08:00:00.000Z',
        observedAt: '2026-12-10T08:00:01.000Z',
        synthetic: true, // forces distinct legacy per-message Lead seed (historical pre-PAN-02 state)
        native: { system: 'pancake', pageId: 'pg-od03-page-1', conversationId: convId, messageId: msgId, eventId: null, revision: null },
        rawPayload: { utterance: `Msg ${msgId}`, speaker: 'customer', original: { id: msgId } },
      });

    const a1 = await seedLegacyReceipt('conv-safe-A', 'm-a1', 'rcpt-a1');
    const a2 = await seedLegacyReceipt('conv-safe-A', 'm-a2', 'rcpt-a2');
    const a3 = await seedLegacyReceipt('conv-safe-A', 'm-a3', 'rcpt-a3');

    const b1 = await seedLegacyReceipt('conv-work-B', 'm-b1', 'rcpt-b1');
    const b2 = await seedLegacyReceipt('conv-work-B', 'm-b2', 'rcpt-b2');
    // Attach a real pilot_work_item to surplus Lead b2 (mirrors the 8 WorkItem groups in north_start_op)
    await db.query(
      `INSERT INTO pilot_work_item(id, lead_id, workspace_id, action, responsible_party, origin, status, completion_evidence, occurred_at, recorded_at, actor, reason)
       VALUES($1, $2, $3, 'follow_up_call', 'internal', 'explicit-request', 'open', 'declared', 'unknown', now(), $4, 'OD-03 rehearsal WorkItem')`,
      [randomUUID(), b2.leadId, wsId, admin.userId],
    );

    const c1 = await seedLegacyReceipt('conv-single-C', 'm-c1', 'rcpt-c1');

    // Sanity check pre-consolidation baseline
    expect(new Set([a1.leadId, a2.leadId, a3.leadId]).size).toBe(3);
    expect(new Set([b1.leadId, b2.leadId]).size).toBe(2);
    expect(c1.leadId).toBeTruthy();

    // 1. Run exact OD-03 classification query against isolated PG16 DB
    const classify = async () =>
      (await db.query<{ od03_class: string; conv_groups: string; distinct_effective_leads: string; linked_work_items: string }>(
        `WITH effective_receipts AS (
           SELECT r.workspace_id, r.conversation_id, r.receipt_id,
                  COALESCE(
                    (SELECT l.effective_lead_id FROM source_episode_link l
                      WHERE l.workspace_id=r.workspace_id AND l.connection_id=r.connection_id AND l.receipt_id=r.receipt_id
                      ORDER BY l.version DESC LIMIT 1),
                    r.lead_id
                  ) AS eff_lead_id
             FROM source_receipt r
            WHERE r.workspace_id=$1 AND r.conversation_id IS NOT NULL
         ),
         grp AS (
           SELECT conversation_id,
                  COUNT(DISTINCT eff_lead_id) AS distinct_eff_leads,
                  ARRAY_AGG(DISTINCT eff_lead_id) AS lead_ids
             FROM effective_receipts
            GROUP BY conversation_id
         ),
         enriched AS (
           SELECT g.*,
                  (SELECT COUNT(*) FROM pilot_work_item w WHERE w.workspace_id=$1 AND w.lead_id = ANY(g.lead_ids)) AS wi_cnt
             FROM grp g
         )
         SELECT CASE
                  WHEN distinct_eff_leads <= 1 THEN 'SINGLE_LEAD_NO_ACTION'
                  WHEN wi_cnt > 0 THEN 'MULTI_LEAD_WITH_WORKITEMS_REPARENT_REVIEW'
                  ELSE 'MULTI_LEAD_SAFE_APPEND_ONLY_CONSOLIDATION_CANDIDATE'
                END AS od03_class,
                COUNT(*)::text AS conv_groups,
                SUM(distinct_eff_leads)::text AS distinct_effective_leads,
                SUM(wi_cnt)::text AS linked_work_items
           FROM enriched
          GROUP BY 1 ORDER BY 1`,
        [wsId],
      )).rows;

    const before = await classify();
    expect(before).toEqual([
      { od03_class: 'MULTI_LEAD_SAFE_APPEND_ONLY_CONSOLIDATION_CANDIDATE', conv_groups: '1', distinct_effective_leads: '3', linked_work_items: '0' },
      { od03_class: 'MULTI_LEAD_WITH_WORKITEMS_REPARENT_REVIEW', conv_groups: '1', distinct_effective_leads: '2', linked_work_items: '1' },
      { od03_class: 'SINGLE_LEAD_NO_ACTION', conv_groups: '1', distinct_effective_leads: '1', linked_work_items: '0' },
    ]);

    // 2. Apply append-only consolidation ONLY to SAFE group A (relink a2 & a3 -> canonical a1.leadId).
    // Group B (WorkItem-attached) is intentionally held untouched for human review!
    const canonicalLeadA = a1.leadId!;
    for (const surplus of [a2, a3]) {
      const cmdInput = {
        connectionId: conn.id,
        receiptId: surplus.receiptId,
        evidenceEnvelopeId: surplus.envelopeId!,
        expectedVersion: 0,
        action: 'link' as const,
        reason: 'OD-03 rehearsed append-only consolidation to earliest conversation Lead',
        idempotencyKey: `od03-apply:${surplus.receiptId}`,
      };
      const applied = await linkStore.command(admin, canonicalLeadA, cmdInput, JSON.stringify(cmdInput), digester, allowAll);
      expect(applied.version).toBe(1);
      expect(applied.effectiveLeadId).toBe(canonicalLeadA);
      expect(applied.originLeadId).toBe(surplus.leadId); // immutable origin preserved (I-05/I-07)!
    }

    // Verify post-apply state: Group A now resolves to 1 effective Lead; Group B & WorkItem remain intact; zero Leads deleted!
    const afterApply = await classify();
    expect(afterApply).toEqual([
      { od03_class: 'MULTI_LEAD_WITH_WORKITEMS_REPARENT_REVIEW', conv_groups: '1', distinct_effective_leads: '2', linked_work_items: '1' },
      { od03_class: 'SINGLE_LEAD_NO_ACTION', conv_groups: '2', distinct_effective_leads: '2', linked_work_items: '0' },
    ]);
    const linked = await linkStore.linkedReceipts(wsId, canonicalLeadA);
    expect(linked.map((x) => x.receiptId).sort()).toEqual(['rcpt-a2', 'rcpt-a3']);
    const leadTableCount = Number((await db.query<{ c: string }>('SELECT COUNT(*)::text AS c FROM lead WHERE workspace_id=$1', [wsId])).rows[0]!.c);
    expect(leadTableCount).toBe(6); // I-05/I-07: zero destructive DELETE of Lead records!

    // 3. Execute FULL REVERSIBLE ROLLBACK via append-only version 2 pointing back to each receipt's originLeadId
    for (const surplus of [a2, a3]) {
      const rollbackInput = {
        connectionId: conn.id,
        receiptId: surplus.receiptId,
        evidenceEnvelopeId: surplus.envelopeId!,
        expectedVersion: 1,
        action: 'link' as const,
        reason: 'OD-03 rehearsed full rollback to original origin_lead_id',
        idempotencyKey: `od03-rollback:${surplus.receiptId}`,
      };
      const reverted = await linkStore.command(admin, surplus.leadId!, rollbackInput, JSON.stringify(rollbackInput), digester, allowAll);
      expect(reverted.version).toBe(2);
      expect(reverted.effectiveLeadId).toBe(surplus.leadId);
      expect(reverted.originLeadId).toBe(surplus.leadId);
    }

    // 4. Verify post-rollback parity matches pre-consolidation baseline 100% + full append-only audit trail
    const afterRollback = await classify();
    expect(afterRollback).toEqual(before);

    const workItemsAfter = Number((await db.query<{ c: string }>('SELECT COUNT(*)::text AS c FROM pilot_work_item WHERE workspace_id=$1 AND lead_id=$2', [wsId, b2.leadId])).rows[0]!.c);
    expect(workItemsAfter).toBe(1);

    const auditEvents = Number((await db.query<{ c: string }>(`SELECT COUNT(*)::text AS c FROM audit_record WHERE workspace_id=$1 AND event_type='source.episode-link.appended'`, [wsId])).rows[0]!.c);
    expect(auditEvents).toBe(4); // 2 apply + 2 rollback, strictly append-only!
  });
});
