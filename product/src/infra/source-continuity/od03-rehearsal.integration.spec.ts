import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomBytes, randomUUID } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import { createHmacContentDigester, InMemoryWorkspaceKeyring } from '../../ports/content-digester';
import { createEnvelope } from '../../domain/envelope/envelope';
import { Migrator, loadMigrations } from '../postgres/migrator';
import { PostgresService } from '../postgres/postgres.service';
import { PgSourceIntegrationStore } from '../source-integration/pg-source-integration.store';
import { PgSourceEpisodeLinkStore } from './pg-source-episode-link.store';

const suite = process.env.TEST_DATABASE_URL ? describe : describe.skip;

/**
 * §8 / Part B §12 Full-Topology OD-03 Rehearsal on Isolated PG16.
 * Mirrors the exact reconciled topology of `owner-demo-education-telesales` in `north_start_op`:
 * - 31 SINGLE_LEAD_NO_ACTION conversations (31 Leads)
 * - 21 MULTI_LEAD_SAFE_APPEND_ONLY_CONSOLIDATION_CANDIDATE conversations (318 Leads -> 297 surplus)
 * - 8 MULTI_LEAD_WITH_WORKITEMS_REPARENT_REVIEW conversations (113 Leads -> 105 surplus, 100 pilot_work_items)
 * - 6 Native CRM Leads with 6 crm_customer_lead_link rows (468 total workspace Leads!)
 */
suite('§8 OD-03 Full 60-Group / 462-Lead / 100-WorkItem Topology Rehearsal & Rollback (PG16)', () => {
  let db: PostgresService;
  const wsId = `od03-full60-${randomUUID()}`;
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

  it('rehearses full 60-group / 462-receipt-Lead / 6-native-Lead / 100-WorkItem topology: apply OD-03-SAFE-21 (297 relinks) + full reversible rollback', async () => {
    const sourceStore = new PgSourceIntegrationStore(db);
    const linkStore = new PgSourceEpisodeLinkStore(db);
    const conn = await sourceStore.createConnection(admin, {
      provider: 'pancake',
      route: 'pancake-synthetic',
      pageId: 'pg-od03-full-60',
    });

    // Helper: fast deterministic SQL seeding mirroring exact legacy source_receipt + lead + envelope topology
    const seedGroup = async (convId: string, leadCount: number): Promise<Array<{ receiptId: string; leadId: string; envelopeId: string }>> => {
      const created: Array<{ receiptId: string; leadId: string; envelopeId: string }> = [];
      for (let i = 0; i < leadCount; i += 1) {
        const leadId = randomUUID();
        const receiptId = `rcpt-${convId}-${i}`;
        const nowIso = new Date(Date.UTC(2026, 11, 10, 8, 0, i)).toISOString();
        const env = createEnvelope({
          workspaceId: wsId, connection: conn.id, externalRecordId: receiptId,
          externalEventType: 'upsert-observed', sourceCapturedAt: nowIso,
          rawPayload: { utterance: 'legacy', speaker: 'customer', original: {} },
          isSynthetic: true, acquisitionMode: 'imported_record', acquisitionSource: 'manual',
        });
        const envelopeId = env.envelopeId;
        const rcptDigest = JSON.stringify(digester.digest(wsId, 'receipt', receiptId));
        await db.query(
          `INSERT INTO commercial_envelope(id,schema_version,workspace_id,connection,external_record_id,external_event_type,source_captured_at,ingested_at,raw_payload,raw_payload_hash,raw_payload_digest,mapping_status,is_synthetic,acquisition_mode,acquisition_source)
           VALUES($1,1,$2,$3,$4,'upsert-observed',$5,$6,$7::jsonb,$8,$9::jsonb,'mapped',true,'imported_record','manual')`,
          [env.envelopeId, wsId, conn.id, receiptId, env.sourceCapturedAt, env.ingestedAt, JSON.stringify(env.rawPayload), env.rawPayloadHash, JSON.stringify(env.rawPayloadDigest)],
        );
        await db.query(
          `INSERT INTO lead(id,workspace_id,display_name,conversation_source,attribution,status,created_at,source_envelope_id)
           VALUES($1,$2,$3,'pancake:page','unknown','New',$4,$5)`,
          [leadId, wsId, `Legacy ${convId}`, nowIso, envelopeId],
        );
        await db.query(
          `INSERT INTO source_receipt(id,workspace_id,connection_id,receipt_id,native_system,page_id,conversation_id,message_id,lead_id,envelope_id,observation,receipt_digest,disposition)
           VALUES($1,$2,$3,$4,'pancake','pg-od03-full-60',$5,$6,$7,$8,$9::jsonb,$10::jsonb,'stored')`,
          [randomUUID(), wsId, conn.id, receiptId, convId, `msg-${convId}-${i}`, leadId, envelopeId, JSON.stringify({ occurredAt: nowIso, displayName: `Legacy ${convId}` }), rcptDigest],
        );
        created.push({ receiptId, leadId, envelopeId });
      }
      return created;
    };

    // 1. Seed 31 single-Lead groups (31 Leads)
    for (let g = 0; g < 31; g += 1) await seedGroup(`single-${g}`, 1);

    // 2. Seed 21 safe multi-Lead groups totaling EXACTLY 318 Leads (297 surplus): 18 groups of 15 + 3 groups of 16 = 270 + 48 = 318!
    const safeTargets: Array<{ canonicalLeadId: string; surplus: Array<{ receiptId: string; leadId: string; envelopeId: string }> }> = [];
    for (let g = 0; g < 21; g += 1) {
      const size = g < 18 ? 15 : 16;
      const rows = await seedGroup(`safe-${g}`, size);
      safeTargets.push({ canonicalLeadId: rows[0]!.leadId, surplus: rows.slice(1) });
    }

    // 3. Seed 8 WorkItem-attached multi-Lead groups totaling EXACTLY 113 Leads (105 surplus) & EXACTLY 100 pilot_work_item rows:
    //    7 groups of 14 + 1 group of 15 = 98 + 15 = 113! Attach 12 WorkItems to first 4 groups & 13 to last 4 groups = 48 + 52 = 100!
    for (let g = 0; g < 8; g += 1) {
      const size = g < 7 ? 14 : 15;
      const rows = await seedGroup(`work-${g}`, size);
      const wiTotal = g < 4 ? 12 : 13;
      for (let w = 0; w < wiTotal; w += 1) {
        const targetLead = rows[(w % (rows.length - 1)) + 1]!.leadId; // attached to surplus Leads!
        await db.query(
          `INSERT INTO pilot_work_item(id,lead_id,workspace_id,action,responsible_party,origin,status,completion_evidence,occurred_at,recorded_at,actor,reason)
           VALUES($1,$2,$3,'follow_up','internal','explicit-request','open','declared','unknown',now(),$4,'OD-03 topology WI')`,
          [randomUUID(), targetLead, wsId, admin.userId],
        );
      }
    }

    // 4. Seed 6 Native CRM Leads + 6 Customers + 6 crm_customer_lead_link rows (462 + 6 = 468 total workspace Leads!)
    for (let n = 0; n < 6; n += 1) {
      const nativeLeadId = randomUUID();
      const customerId = randomUUID();
      await db.query(
        `INSERT INTO lead(id,workspace_id,display_name,conversation_source,attribution,status,created_at)
         VALUES($1,$2,$3,'manual:crm','unknown','New',now())`,
        [nativeLeadId, wsId, `Native CRM Lead ${n}`],
      );
      await db.query(
        `INSERT INTO crm_customer(id,workspace_id,display_name,created_by,created_at,updated_at) VALUES($1,$2,$3,$4,now(),now())`,
        [customerId, wsId, `Native Customer ${n}`, admin.userId],
      );
      await db.query(
        `INSERT INTO crm_customer_lead_link(id,workspace_id,customer_id,lead_id,action,reason,evidence_ref,actor_id,recorded_at)
         VALUES($1,$2,$3,$4,'link','native crm link','native-crm-evidence',$5,now())`,
        [randomUUID(), wsId, customerId, nativeLeadId, admin.userId],
      );
    }

    const classify = async () =>
      (await db.query<{ od03_class: string; conv_groups: string; distinct_eff_leads: string; linked_work_items: string }>(
        `WITH effective_receipts AS (
           SELECT r.workspace_id, r.conversation_id, r.receipt_id,
                  COALESCE(
                    (SELECT l.effective_lead_id FROM source_episode_link l
                      WHERE l.workspace_id=r.workspace_id AND l.connection_id=r.connection_id AND l.receipt_id=r.receipt_id
                      ORDER BY l.version DESC LIMIT 1),
                    r.lead_id
                  ) AS eff_lead_id
             FROM source_receipt r WHERE r.workspace_id=$1 AND r.conversation_id IS NOT NULL
         ),
         grp AS (
           SELECT conversation_id, COUNT(DISTINCT eff_lead_id) AS distinct_eff_leads, ARRAY_AGG(DISTINCT eff_lead_id) AS lead_ids
             FROM effective_receipts GROUP BY conversation_id
         ),
         enriched AS (
           SELECT g.*, (SELECT COUNT(*) FROM pilot_work_item w WHERE w.workspace_id=$1 AND w.lead_id = ANY(g.lead_ids)) AS wi_cnt
             FROM grp g
         )
         SELECT CASE
                  WHEN distinct_eff_leads <= 1 THEN 'SINGLE_LEAD_NO_ACTION'
                  WHEN wi_cnt > 0 THEN 'MULTI_LEAD_WITH_WORKITEMS_REPARENT_REVIEW'
                  ELSE 'MULTI_LEAD_SAFE_APPEND_ONLY_CONSOLIDATION_CANDIDATE'
                END AS od03_class,
                COUNT(*)::text AS conv_groups,
                SUM(distinct_eff_leads)::text AS distinct_eff_leads,
                SUM(wi_cnt)::text AS linked_work_items
           FROM enriched GROUP BY 1 ORDER BY 1`,
        [wsId],
      )).rows;

    const countEffectiveActiveLeads = async (): Promise<number> => {
      const res = await db.query<{ c: string }>(
        `SELECT COUNT(*)::text AS c FROM lead l
         WHERE l.workspace_id = $1
           AND NOT EXISTS (
             SELECT 1 FROM source_receipt r
             JOIN LATERAL (
               SELECT sl.effective_lead_id, sl.action
               FROM source_episode_link sl
               WHERE sl.workspace_id = r.workspace_id AND sl.connection_id = r.connection_id AND sl.receipt_id = r.receipt_id
               ORDER BY sl.version DESC LIMIT 1
             ) eff ON TRUE
             WHERE r.workspace_id = l.workspace_id AND r.lead_id = l.id
               AND eff.action = 'link' AND eff.effective_lead_id <> l.id
           )`,
        [wsId],
      );
      return Number(res.rows[0]!.c);
    };

    // Verify exact 60-group / 462-receipt-Lead / 468-total-Lead / 100-WorkItem pre-apply baseline!
    const before = await classify();
    expect(before).toEqual([
      { od03_class: 'MULTI_LEAD_SAFE_APPEND_ONLY_CONSOLIDATION_CANDIDATE', conv_groups: '21', distinct_eff_leads: '318', linked_work_items: '0' },
      { od03_class: 'MULTI_LEAD_WITH_WORKITEMS_REPARENT_REVIEW', conv_groups: '8', distinct_eff_leads: '113', linked_work_items: '100' },
      { od03_class: 'SINGLE_LEAD_NO_ACTION', conv_groups: '31', distinct_eff_leads: '31', linked_work_items: '0' },
    ]);
    const totalLeadsBefore = Number((await db.query<{ c: string }>('SELECT COUNT(*)::text AS c FROM lead WHERE workspace_id=$1', [wsId])).rows[0]!.c);
    expect(totalLeadsBefore).toBe(468);
    expect(await countEffectiveActiveLeads()).toBe(468);

    // Execute OD-03-SAFE-21 append-only consolidation across all 21 safe groups (297 relinks)!
    let appliedCount = 0;
    for (const grp of safeTargets) {
      for (const s of grp.surplus) {
        const input = {
          connectionId: conn.id, receiptId: s.receiptId, evidenceEnvelopeId: s.envelopeId,
          expectedVersion: 0, action: 'link' as const, reason: 'OD-03-SAFE-21 rehearsal apply',
          idempotencyKey: `od03-safe21-apply:${s.receiptId}`,
        };
        await linkStore.command(admin, grp.canonicalLeadId, input, JSON.stringify(input), digester, allowAll);
        appliedCount += 1;
      }
    }
    expect(appliedCount).toBe(297);

    // Post-apply verification: 52 single-Lead groups (31 + 21), 8 untouched WorkItem groups (100 WorkItems intact), 468 Leads preserved (0 DELETE), 6 native CRM customer links untouched!
    const afterApply = await classify();
    expect(afterApply).toEqual([
      { od03_class: 'MULTI_LEAD_WITH_WORKITEMS_REPARENT_REVIEW', conv_groups: '8', distinct_eff_leads: '113', linked_work_items: '100' },
      { od03_class: 'SINGLE_LEAD_NO_ACTION', conv_groups: '52', distinct_eff_leads: '52', linked_work_items: '0' },
    ]);
    const totalLeadsAfterApply = Number((await db.query<{ c: string }>('SELECT COUNT(*)::text AS c FROM lead WHERE workspace_id=$1', [wsId])).rows[0]!.c);
    const nativeLinksAfterApply = Number((await db.query<{ c: string }>('SELECT COUNT(*)::text AS c FROM crm_customer_lead_link WHERE workspace_id=$1', [wsId])).rows[0]!.c);
    expect(totalLeadsAfterApply).toBe(468); // Raw immutable lead rows NEVER deleted (I-05/I-07)
    expect(nativeLinksAfterApply).toBe(6);
    // B.8 Effective Lead / Sales Pipeline / Reporting projection excludes all 297 superseded duplicates (468 - 297 = 171)!
    expect(await countEffectiveActiveLeads()).toBe(171);

    // Full reversible rollback of all 297 append-only relinks (version 2 -> origin_lead_id)!
    for (const grp of safeTargets) {
      for (const s of grp.surplus) {
        const rollback = {
          connectionId: conn.id, receiptId: s.receiptId, evidenceEnvelopeId: s.envelopeId,
          expectedVersion: 1, action: 'link' as const, reason: 'OD-03-SAFE-21 rehearsal rollback',
          idempotencyKey: `od03-safe21-rollback:${s.receiptId}`,
        };
        await linkStore.command(admin, s.leadId, rollback, JSON.stringify(rollback), digester, allowAll);
      }
    }

    // Post-rollback MUST equal pre-apply baseline 100% identically!
    const afterRollback = await classify();
    expect(afterRollback).toEqual(before);
    expect(await countEffectiveActiveLeads()).toBe(468);
    const auditTotal = Number((await db.query<{ c: string }>(`SELECT COUNT(*)::text AS c FROM audit_record WHERE workspace_id=$1 AND event_type='source.episode-link.appended'`, [wsId])).rows[0]!.c);
    expect(auditTotal).toBe(594); // 297 apply + 297 rollback
  }, 60_000);
});
