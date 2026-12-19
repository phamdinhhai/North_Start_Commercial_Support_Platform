import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomBytes, randomUUID } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import { createHmacContentDigester, InMemoryWorkspaceKeyring } from '../../ports/content-digester';
import { createEnvelope } from '../../domain/envelope/envelope';
import { PostgresService } from '../postgres/postgres.service';
import { Migrator, loadMigrations } from '../postgres/migrator';
import { PgSourceIntegrationStore } from '../source-integration/pg-source-integration.store';
import { PgSourceEpisodeLinkStore } from './pg-source-episode-link.store';
import {
  assertOd03SnapshotDriftGuard,
  computeWorkspaceOd03SnapshotHash,
  countEffectiveWorkspaceLeads,
} from './effective-lead-projection';
import { PgManagerExceptionsReader } from '../postgres/pg-manager-exceptions';
import { PgPilotStore } from '../postgres/pg-pilot.store';
import { PgDashboardSummaryReader } from '../dashboard/pg-dashboard-summary.reader';
import { queryRevenueIntelligence } from '../revenue/pg-revenue-continuity.intelligence';
import { evaluateBoundedRule } from '../automation/pg-workflow-evaluators';
import { listCustomersQuery } from '../crm/pg-native-crm-customers';
import { PgExactAttributionStore } from '../revenue/pg-exact-attribution.store';

const suite = process.env.TEST_DATABASE_URL ? describe : describe.skip;

suite('§7 P03 Commercial Identity (ID01), OD-03 Effective Read-Model Parity & Durable PgExactAttributionStore (PG16)', () => {
  let db: PostgresService;
  const wsId = `p03-parity-${randomUUID()}`;
  const admin: AuthContext = { workspaceId: wsId, userId: 'p03-admin', role: 'admin', isDemo: false };
  const keyring = new InMemoryWorkspaceKeyring();
  keyring.rotate(wsId, 'k-p03', randomBytes(32));
  const digester = createHmacContentDigester(keyring);
  const allowAll = async () => undefined;

  beforeAll(async () => {
    db = new PostgresService({ connectionString: process.env.TEST_DATABASE_URL, max: 6 });
    await new Migrator(db, loadMigrations()).up();
    await db.query('INSERT INTO workspace(id,name) VALUES($1,$1)', [wsId]);
  });

  afterAll(async () => {
    await db?.onModuleDestroy();
  });

  it('ID01: enforces strict commercial identity across support, verified inquiry reuse, closed-Won new opportunity, replay idempotency & revoked connection', async () => {
    const source = new PgSourceIntegrationStore(db);
    const conn = await source.createConnection(admin, {
      provider: 'pancake',
      route: 'pancake-synthetic',
      pageId: 'pg-id01-page',
    });

    const mkObs = (
      receiptId: string,
      conversationId: string | null,
      messageId: string | null,
      opts: { category?: string; trigger?: boolean; displayName?: string; occurredAt?: string; noId?: boolean } = {},
    ) => ({
      schemaVersion: 1 as const,
      provider: 'pancake' as const,
      route: 'pancake-synthetic' as const,
      accountId: 'pg-id01-page',
      synthetic: true,
      sourceAuthority: 'synthetic_fixture' as const,
      receiptId,
      native: {
        system: opts.noId ? null : ('pancake' as const),
        pageId: opts.noId ? null : 'pg-id01-page',
        conversationId: opts.noId ? null : conversationId,
        messageId: opts.noId ? null : messageId,
        eventId: null,
        revision: null,
      },
      observedAt: '2026-12-18T08:00:00.000Z',
      occurredAt: opts.occurredAt ?? '2026-12-18T08:00:00.000Z',
      lifecycle: 'upsert-observed' as const,
      displayName: opts.displayName ?? 'Tran Minh',
      utterance: 'Xin tu van',
      speaker: 'customer' as const,
      verification: 'UNVERIFIED' as const,
      completeness: 'UNKNOWN' as const,
      rawPayload: {
        utterance: 'Xin tu van',
        speaker: 'customer' as const,
        original: {
          interactionCategory: opts.category ?? 'support',
          hasExplicitCommercialTrigger: opts.trigger === true,
          commercialTriggerVerified: opts.trigger === true,
        },
      },
    });

    // 0. Unidentifiable / no-ID observation -> quarantined (ZERO Leads!)
    const noId = await source.intake(admin, conn.id, mkObs('id01-r-noid', null, null, { noId: true, category: 'sales_inquiry', trigger: true }));
    expect(noId.leadId).toBeNull();
    expect(noId.disposition).not.toBe('stored');

    // 1. Pure support / general chat -> ZERO Leads created!
    const sup = await source.intake(admin, conn.id, mkObs('id01-r-sup', 'conv-sup-1', 'm-sup-1', { category: 'support', trigger: false }));
    expect(sup.disposition).toBe('conversation_only');
    expect(sup.leadId).toBeNull();

    // 2. Verified sales inquiry -> EXACTLY 1 Lead created; follow-up message reuses the SAME Lead ID!
    const inq1 = await source.intake(admin, conn.id, mkObs('id01-r-inq-1', 'conv-buy-1', 'm-buy-1', { category: 'sales_inquiry', trigger: true, occurredAt: '2026-12-18T08:01:00.000Z' }));
    expect(inq1.leadId).toBeTruthy();
    const inq2 = await source.intake(admin, conn.id, mkObs('id01-r-inq-2', 'conv-buy-1', 'm-buy-2', { category: 'sales_inquiry', trigger: true, occurredAt: '2026-12-18T08:02:00.000Z' }));
    expect(inq2.leadId).toBe(inq1.leadId);

    // 3. Replayed same receiptId with identical payload -> idempotent duplicate, 0 extra Leads; mutated payload -> RECEIPT_COLLISION!
    const dup = await source.intake(admin, conn.id, mkObs('id01-r-inq-2', 'conv-buy-1', 'm-buy-2', { category: 'sales_inquiry', trigger: true, occurredAt: '2026-12-18T08:02:00.000Z' }));
    expect(dup.leadId).toBe(inq1.leadId);
    await expect(
      source.intake(admin, conn.id, mkObs('id01-r-inq-2', 'conv-buy-1', 'm-buy-2', { category: 'sales_inquiry', trigger: true, occurredAt: '2026-12-18T08:09:00.000Z' })),
    ).rejects.toThrow(/RECEIPT_COLLISION/);

    // 4. Close the first Lead as Won -> new verified commercial purchase intent creates a DISTINCT second Lead!
    await db.query(`UPDATE lead SET status = 'Won' WHERE workspace_id = $1 AND id = $2::uuid`, [wsId, inq1.leadId]);
    const inq3 = await source.intake(admin, conn.id, mkObs('id01-r-inq-3', 'conv-buy-1', 'm-buy-3', { category: 'sales_inquiry', trigger: true, occurredAt: '2026-12-18T09:00:00.000Z' }));
    expect(inq3.leadId).toBeTruthy();
    expect(inq3.leadId).not.toBe(inq1.leadId);

    // 5. Revoked connection fails closed!
    await source.revokeConnection(admin, conn.id);
    await expect(
      source.intake(admin, conn.id, mkObs('id01-r-revoked', 'conv-buy-2', 'm-rev-1', { category: 'sales_inquiry', trigger: true })),
    ).rejects.toThrow();
  });

  it('OD-03 Effective Read-Model Parity: Lead API, Dashboard/Funnel, Revenue Intelligence, Workflow Automation & Customer 360 all agree on apply AND rollback without DELETE', async () => {
    const subWs = `od03-rm-${randomUUID()}`;
    const subAdmin: AuthContext = { workspaceId: subWs, userId: 'od03-rm-admin', role: 'admin', isDemo: false };
    keyring.rotate(subWs, 'k-sub', randomBytes(32));
    await db.query('INSERT INTO workspace(id,name) VALUES($1,$1)', [subWs]);

    const source = new PgSourceIntegrationStore(db);
    const linkStore = new PgSourceEpisodeLinkStore(db);
    const pilotStore = new PgPilotStore(db);
    const dashboard = new PgDashboardSummaryReader(db);
    const conn = await source.createConnection(subAdmin, { provider: 'pancake', route: 'pancake-synthetic', pageId: 'pg-rm-1' });

    const seedLead = async (convId: string, idx: number): Promise<{ receiptId: string; leadId: string; envelopeId: string }> => {
      const leadId = randomUUID();
      const receiptId = `rm-rcpt-${convId}-${idx}`;
      const ts = new Date(Date.UTC(2026, 11, 10, 8, 0, idx)).toISOString();
      const env = createEnvelope({
        workspaceId: subWs, connection: conn.id, externalRecordId: receiptId,
        externalEventType: 'upsert-observed', sourceCapturedAt: ts,
        rawPayload: { utterance: 'legacy', speaker: 'customer', original: {} },
        isSynthetic: true, acquisitionMode: 'imported_record', acquisitionSource: 'manual',
      });
      await db.query(
        `INSERT INTO commercial_envelope(id,schema_version,workspace_id,connection,external_record_id,external_event_type,source_captured_at,ingested_at,raw_payload,raw_payload_hash,raw_payload_digest,mapping_status,is_synthetic,acquisition_mode,acquisition_source)
         VALUES($1,1,$2,$3,$4,'upsert-observed',$5,$6,$7::jsonb,$8,$9::jsonb,'mapped',true,'imported_record','manual')`,
        [env.envelopeId, subWs, conn.id, receiptId, env.sourceCapturedAt, env.ingestedAt, JSON.stringify(env.rawPayload), env.rawPayloadHash, JSON.stringify(env.rawPayloadDigest)],
      );
      await db.query(
        `INSERT INTO lead(id,workspace_id,display_name,conversation_source,attribution,status,created_at,source_envelope_id)
         VALUES($1,$2,$3,'pancake:page','unknown','New',$4,$5)`,
        [leadId, subWs, `Lead ${convId}-${idx}`, ts, env.envelopeId],
      );
      await db.query(
        `INSERT INTO source_receipt(id,workspace_id,connection_id,receipt_id,native_system,page_id,conversation_id,message_id,lead_id,envelope_id,observation,receipt_digest,disposition)
         VALUES($1,$2,$3,$4,'pancake','pg-rm-1',$5,$6,$7,$8,$9::jsonb,$10::jsonb,'stored')`,
        [randomUUID(), subWs, conn.id, receiptId, convId, `m-${convId}-${idx}`, leadId, env.envelopeId, JSON.stringify({ occurredAt: ts }), JSON.stringify(digester.digest(subWs, 'receipt', receiptId))],
      );
      return { receiptId, leadId, envelopeId: env.envelopeId };
    };

    // Seed: 1 safe duplicate conversation (4 Leads -> 3 surplus) + 1 WorkItem-attached duplicate conversation (2 Leads, untouched) + 1 Customer linked to both canonical & surplus Lead
    const safeGroup = [await seedLead('conv-safe', 0), await seedLead('conv-safe', 1), await seedLead('conv-safe', 2), await seedLead('conv-safe', 3)];
    const wiGroup = [await seedLead('conv-wi', 0), await seedLead('conv-wi', 1)];
    await db.query(
      `INSERT INTO pilot_work_item(id,lead_id,workspace_id,action,responsible_party,origin,status,completion_evidence,occurred_at,recorded_at,actor,reason)
       VALUES($1,$2,$3,'follow_up','internal','explicit-request','open','declared','unknown',now(),$4,'WI dep')`,
      [randomUUID(), wiGroup[1]!.leadId, subWs, subAdmin.userId],
    );
    const customerId = randomUUID();
    await db.query(`INSERT INTO crm_customer(id,workspace_id,display_name,created_by,created_at,updated_at) VALUES($1,$2,'Cust Parity',$3,now(),now())`, [customerId, subWs, subAdmin.userId]);
    for (const lid of [safeGroup[0]!.leadId, safeGroup[1]!.leadId]) {
      await db.query(
        `INSERT INTO crm_customer_lead_link(id,workspace_id,customer_id,lead_id,action,reason,evidence_ref,actor_id,recorded_at)
         VALUES($1,$2,$3,$4,'link','parity test','ev-1',$5,now())`,
        [randomUUID(), subWs, customerId, lid, subAdmin.userId],
      );
    }

    const readAllSurfaces = async () => {
      const counts = await countEffectiveWorkspaceLeads(db, subWs);
      const leadApi = await pilotStore.leads({ workspaceId: subWs, actorId: subAdmin.userId, actorRole: 'admin', classification: 'synthetic', limit: 50 });
      const dash = await dashboard.readSummary({
        workspaceId: subWs,
        actorId: subAdmin.userId,
        scope: 'workspace',
        classification: 'synthetic',
        windowStartIso: null,
        nowIso: '2026-12-18T12:00:00.000Z',
        startOfTodayUtcIso: '2026-12-18T00:00:00.000Z',
        endOfTodayUtcIso: '2026-12-18T23:59:59.999Z',
        recentLeadsLimit: 10,
      });
      const rev = await queryRevenueIntelligence(db, { workspaceId: subWs, window: 'all' });
      const wf = await evaluateBoundedRule(db, subWs, {
        id: 'rule-unassigned', workspaceId: subWs, ruleKey: 'UNASSIGNED_LEAD_ALERT',
        displayName: 'Unassigned Lead', enabled: true, thresholdMinutes: 1, severity: 'warning',
        isCustomized: false, updatedBy: subAdmin.userId, updatedAt: '2026-12-18T12:00:00.000Z',
      }, '2026-12-18T12:00:00.000Z');
      const custs = await listCustomersQuery(db, subWs, { limit: 10 });
      const mgrEx = await new PgManagerExceptionsReader(db).scan({ workspaceId: subWs, classification: 'all', after: undefined, limit: 50 });
      return {
        rawTotal: counts.rawTotal,
        effectiveTotal: counts.effectiveTotal,
        leadApiCount: leadApi.items.length,
        dashboardTotal: dash.leads.total,
        revenueLeadsTotal: rev.acquisitionToRevenue.reduce((s, r) => s + r.leads, 0),
        automationFindings: wf.length,
        customerLinkedLeads: (custs[0]!.linkedLeadIds ?? []).length,
        managerExceptionsCount: mgrEx.length,
      };
    };

    // Baseline before OD-03 apply: all 6 Leads visible across every surface
    expect(await readAllSurfaces()).toEqual({
      rawTotal: 6, effectiveTotal: 6, leadApiCount: 6, dashboardTotal: 6,
      revenueLeadsTotal: 6, automationFindings: 6, customerLinkedLeads: 2, managerExceptionsCount: 6,
    });

    // Apply OD-03 append-only relink for the 3 surplus Leads in conv-safe
    for (const s of safeGroup.slice(1)) {
      const cmd = {
        connectionId: conn.id, receiptId: s.receiptId, evidenceEnvelopeId: s.envelopeId,
        expectedVersion: 0, action: 'link' as const, reason: 'OD-03 parity apply', idempotencyKey: `apply:${s.receiptId}`,
      };
      await linkStore.command(subAdmin, safeGroup[0]!.leadId, cmd, JSON.stringify(cmd), digester, allowAll);
    }

    // Post-apply: rawTotal stays 6 (ZERO DELETE!), EVERY read-model drops 6 -> 3 & Customer 360 linked leads drops 2 -> 1!
    expect(await readAllSurfaces()).toEqual({
      rawTotal: 6, effectiveTotal: 3, leadApiCount: 3, dashboardTotal: 3,
      revenueLeadsTotal: 3, automationFindings: 3, customerLinkedLeads: 1, managerExceptionsCount: 3,
    });

    // Edge guard: if a Lead with a relinked receipt STILL owns another un-relinked receipt, it MUST NOT be hidden!
    const extraRcptId = 'rm-rcpt-partial-own';
    const extraTs = '2026-12-10T08:10:00.000Z';
    const extraEnv = createEnvelope({
      workspaceId: subWs, connection: conn.id, externalRecordId: extraRcptId,
      externalEventType: 'upsert-observed', sourceCapturedAt: extraTs,
      rawPayload: { utterance: 'own receipt', speaker: 'customer', original: {} },
      isSynthetic: true, acquisitionMode: 'imported_record', acquisitionSource: 'manual',
    });
    await db.query(
      `INSERT INTO commercial_envelope(id,schema_version,workspace_id,connection,external_record_id,external_event_type,source_captured_at,ingested_at,raw_payload,raw_payload_hash,raw_payload_digest,mapping_status,is_synthetic,acquisition_mode,acquisition_source)
       VALUES($1,1,$2,$3,$4,'upsert-observed',$5,$6,$7::jsonb,$8,$9::jsonb,'mapped',true,'imported_record','manual')`,
      [extraEnv.envelopeId, subWs, conn.id, extraRcptId, extraEnv.sourceCapturedAt, extraEnv.ingestedAt, JSON.stringify(extraEnv.rawPayload), extraEnv.rawPayloadHash, JSON.stringify(extraEnv.rawPayloadDigest)],
    );
    await db.query(
      `INSERT INTO source_receipt(id,workspace_id,connection_id,receipt_id,native_system,page_id,conversation_id,message_id,lead_id,envelope_id,observation,receipt_digest,disposition)
       VALUES($1,$2,$3,$4,'pancake','pg-rm-1','conv-own-2','m-own-2',$5,$6,$7::jsonb,$8::jsonb,'stored')`,
      [randomUUID(), subWs, conn.id, extraRcptId, safeGroup[1]!.leadId, extraEnv.envelopeId, JSON.stringify({ occurredAt: extraTs }), JSON.stringify(digester.digest(subWs, 'receipt', extraRcptId))],
    );
    expect((await countEffectiveWorkspaceLeads(db, subWs)).effectiveTotal).toBe(4);
    expect((await pilotStore.leads({ workspaceId: subWs, actorId: subAdmin.userId, actorRole: 'admin', classification: 'synthetic', limit: 50 })).items.length).toBe(4);

    // Rollback append-only relinks (version 2 -> origin leadId) -> EVERY read-model restores identically!
    for (const s of safeGroup.slice(1)) {
      const rb = {
        connectionId: conn.id, receiptId: s.receiptId, evidenceEnvelopeId: s.envelopeId,
        expectedVersion: 1, action: 'link' as const, reason: 'OD-03 parity rollback', idempotencyKey: `rb:${s.receiptId}`,
      };
      await linkStore.command(subAdmin, s.leadId, rb, JSON.stringify(rb), digester, allowAll);
    }
    expect(await readAllSurfaces()).toEqual({
      rawTotal: 6, effectiveTotal: 6, leadApiCount: 6, dashboardTotal: 6,
      revenueLeadsTotal: 6, automationFindings: 6, customerLinkedLeads: 2, managerExceptionsCount: 6,
    });
  });

  it('PgExactAttributionStore: persists revisioned canonical attribution_record rows with exact per-currency conservation, cross-connection dedup, refunds/cancellations & evidence-only referrals', async () => {
    const attrWs = `exact-attr-${randomUUID()}`;
    const attrAdmin: AuthContext = { workspaceId: attrWs, userId: 'attr-admin', role: 'admin', isDemo: false };
    await db.query('INSERT INTO workspace(id,name) VALUES($1,$1)', [attrWs]);
    const custId = randomUUID();
    await db.query(`INSERT INTO crm_customer(id,workspace_id,display_name,created_by,created_at,updated_at) VALUES($1,$2,'Buyer A',$3,now(),now())`, [custId, attrWs, attrAdmin.userId]);

    const mkOrder = async (ref: string, grossMinor: string, currency: string, status: string, createdAt: string): Promise<string> => {
      const id = randomUUID();
      await db.query(
        `INSERT INTO crm_order(id,workspace_id,customer_id,external_order_ref,source_system,order_status,gross_amount_minor,currency,created_by,created_at,updated_at)
         VALUES($1,$2,$3,$4,'native_crm',$5,$6::bigint,$7,$8,$9,$9)`,
        [id, attrWs, custId, ref, status, grossMinor, currency, attrAdmin.userId, createdAt],
      );
      return id;
    };
    const mkPay = async (orderId: string, kind: 'payment' | 'refund', verif: 'corroborated' | 'claimed', minor: string, currency: string) => {
      await db.query(
        `INSERT INTO crm_payment_evidence(id,workspace_id,order_id,entry_kind,amount_minor,currency,payment_method,verification_status,evidence_ref,recorded_by,verified_by,verified_at)
         VALUES($1,$2,$3,$4,$5::bigint,$6,'bank_transfer',$7,$8,$9,$10,$11)`,
        [randomUUID(), attrWs, orderId, kind, minor, currency, verif, `ev-${randomUUID()}`, attrAdmin.userId, verif === 'corroborated' ? attrAdmin.userId : null, verif === 'corroborated' ? new Date().toISOString() : null],
      );
    };

    const ordVndAttr = await mkOrder('ORD-VND-1', '1000000', 'VND', 'paid', '2026-12-18T10:00:00.000Z');
    await mkPay(ordVndAttr, 'payment', 'corroborated', '1000000', 'VND');
    await mkPay(ordVndAttr, 'refund', 'corroborated', '200000', 'VND'); // net = 800,000 VND!

    const ordVndClaimed = await mkOrder('ORD-VND-2', '500000', 'VND', 'confirmed', '2026-12-18T10:05:00.000Z');
    await mkPay(ordVndClaimed, 'payment', 'claimed', '500000', 'VND'); // uncorroborated -> 0 attributed!

    const ordVndCancelled = await mkOrder('ORD-VND-3', '400000', 'VND', 'cancelled', '2026-12-18T10:10:00.000Z');
    await mkPay(ordVndCancelled, 'payment', 'corroborated', '400000', 'VND'); // cancelled -> 0 eligible!

    const ordUsdUnmatched = await mkOrder('ORD-USD-1', '12550', 'USD', 'paid', '2026-12-18T10:15:00.000Z'); // $125.50
    await mkPay(ordUsdUnmatched, 'payment', 'corroborated', '12550', 'USD');

    const store = new PgExactAttributionStore(db);
    const res1 = await store.computeAndPersist(attrAdmin, {
      accountNamespace: 'pancake:page-1',
      touchpoints: [
        // SAME native touchpoint observed via 2 DIFFERENT connectionIds -> MUST deduplicate into ONE canonical touchpoint!
        { workspaceId: attrWs, provider: 'meta-ads', accountNamespace: 'pancake:page-1', eventId: 'tp-conn-a', nativeEventId: 'native-tp-1', orderReference: 'ORD-VND-1', occurredAt: '2026-12-18T09:00:00.000Z', channel: 'meta_ads', connectionId: 'conn-A' },
        { workspaceId: attrWs, provider: 'meta-ads', accountNamespace: 'pancake:page-1', eventId: 'tp-conn-b', nativeEventId: 'native-tp-1', orderReference: 'ORD-VND-1', occurredAt: '2026-12-18T09:00:00.000Z', channel: 'meta_ads', connectionId: 'conn-B' },
        // Referral & Lead Form stay evidence_only (never auto-attributed as realized revenue or Leads!)
        { workspaceId: attrWs, provider: 'meta-ads', accountNamespace: 'pancake:page-1', eventId: 'ref-1', nativeEventId: 'native-ref-1', orderReference: 'ORD-USD-1', occurredAt: '2026-12-18T09:30:00.000Z', channel: 'meta_referral', kind: 'referral', connectionId: 'conn-A' },
        { workspaceId: attrWs, provider: 'meta-ads', accountNamespace: 'pancake:page-1', eventId: 'lf-1', nativeEventId: 'native-lf-1', orderReference: 'ORD-USD-1', occurredAt: '2026-12-18T09:31:00.000Z', channel: 'meta_lead_form', kind: 'lead_form', connectionId: 'conn-A' },
      ],
    });

    expect(res1.summary.mm1MultiTouchStatus).toBe('DEFERRED_OPEN_MM_1');
    // 4 input touchpoint events -> 2 cross-connection duplicates merged into 1 commercial touchpoint + 2 evidence_only = 3 unique records!
    expect(res1.summary.deduplicatedTouchpointCount).toBe(3);
    expect(res1.summary.evidenceOnlyRecords).toHaveLength(2);
    expect(res1.summary.evidenceOnlyRecords.every((r) => !r.qualifiesAsLead && !r.countsAsRealizedRevenue)).toBe(true);
    expect(res1.persistedRows).toHaveLength(4);
    expect(res1.persistedRows.every((r) => r.revisionSeq === 1)).toBe(true);

    // Per-currency conservation verified directly from durable PG16 attribution_record!
    const pgTotals = await store.readCurrencyConservationTotals(attrWs);
    expect(pgTotals.VND?.attributedMinor).toBe(800_000n);
    expect(pgTotals.VND?.unattributedMinor).toBe(0n);
    expect(pgTotals.USD?.attributedMinor).toBe(0n);
    expect(pgTotals.USD?.unattributedMinor).toBe(12_550n); // $125.50 stays unattributed (referral/lead_form evidence_only!)

    // W05-06 Live queryRevenueIntelligence reads exact_scoped_last_touch_v1 rows cleanly!
    const revIntel = await queryRevenueIntelligence(db, { workspaceId: attrWs, window: 'all' });
    const metaRow = revIntel.acquisitionToRevenue.find((r) => r.channel === 'meta_ads');
    expect(metaRow?.lastTouchVerifiedByCurrency.VND).toBe(800_000);

    // Recompute appends revision_seq = 2 without UPDATE/DELETE!
    const res2 = await store.computeAndPersist(attrAdmin, { accountNamespace: 'pancake:page-1', touchpoints: [] });
    expect(res2.persistedRows.every((r) => r.revisionSeq === 2)).toBe(true);
    const totalRowsInDb = Number((await db.query<{ n: string }>(`SELECT count(*) AS n FROM attribution_record WHERE workspace_id = $1`, [attrWs])).rows[0]!.n);
    expect(totalRowsInDb).toBe(8);

    // W05-05 Snapshot Drift Guard aborts on workspace lead mutation!
    const snap1 = await computeWorkspaceOd03SnapshotHash(db, attrWs);
    expect(() => assertOd03SnapshotDriftGuard(snap1, snap1)).not.toThrow();
    await db.query(
      `INSERT INTO lead(id,workspace_id,display_name,conversation_source,attribution,status,created_at)
       VALUES($1::uuid,$2,'Drift Lead','manual','unknown','New',now())`,
      [randomUUID(), attrWs],
    );
    const snap2 = await computeWorkspaceOd03SnapshotHash(db, attrWs);
    expect(() => assertOd03SnapshotDriftGuard(snap1, snap2)).toThrow(/OD03_SNAPSHOT_DRIFT/);
  });
});
