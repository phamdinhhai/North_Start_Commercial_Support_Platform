import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PilotWorkItemExecutor } from '../../application/automation/pilot-work-item-executor';
import { WorkflowAutomationService } from '../../application/automation/workflow-automation.service';
import { buildBusinessOccurrenceKey } from '../../domain/automation/workflow-governed-action';
import type { AuthContext } from '../../ports/auth';
import { PgWorkflowAutomationStore } from '../automation/pg-workflow-automation.store';
import { Migrator, loadMigrations } from '../postgres/migrator';
import { PgPilotStore } from '../postgres/pg-pilot.store';
import { PostgresService } from '../postgres/postgres.service';

const suite = process.env.TEST_DATABASE_URL ? describe : describe.skip;
const productRoot = resolve(__dirname, '..', '..', '..');
const dryRunScript = resolve(productRoot, 'scripts', 'reconcile-duplicate-workitems-dry-run.mjs');
const applyScript = resolve(productRoot, 'scripts', 'reconcile-duplicate-workitems-apply.mjs');

function runScript(scriptPath: string, args: readonly string[]) {
  const res = spawnSync(process.execPath, [scriptPath, ...args], {
    cwd: productRoot,
    env: { ...process.env, DATABASE_URL: process.env.TEST_DATABASE_URL },
    encoding: 'utf8',
    timeout: 60_000,
  });
  if (res.error) throw res.error;
  return {
    status: res.status,
    stdout: res.stdout.trim(),
    stderr: res.stderr.trim(),
  };
}

async function seedLeadWithEnvelope(
  db: PostgresService,
  opts: {
    readonly workspaceId: string;
    readonly displayName: string;
    readonly status: string;
    readonly ownerUserId: string | null;
    readonly createdAtIso: string;
  },
): Promise<string> {
  const envId = randomUUID();
  const leadId = randomUUID();
  await db.query(
    `INSERT INTO commercial_envelope (
       id, workspace_id, connection, external_record_id, external_event_type,
       source_captured_at, raw_payload, raw_payload_hash, is_synthetic
     )
     VALUES ($1::uuid, $2, 'manual', $3, 'manual_intake', $4::timestamptz, '{}'::jsonb, 'hash', false)`,
    [envId, opts.workspaceId, `rehearsal-${leadId}`, opts.createdAtIso],
  );
  await db.query(
    `INSERT INTO lead (id, workspace_id, status, display_name, owner_user_id, source_envelope_id, created_at, updated_at)
     VALUES ($1::uuid, $2, $3, $4, $5, $6::uuid, $7::timestamptz, $7::timestamptz)`,
    [leadId, opts.workspaceId, opts.status, opts.displayName, opts.ownerUserId, envId, opts.createdAtIso],
  );
  return leadId;
}

async function seedDuplicateAlertsForLead(
  db: PostgresService,
  workspaceId: string,
  leadId: string,
  count: number,
  startIso: string,
): Promise<readonly string[]> {
  const baseMs = Date.parse(startIso);
  const workIds: string[] = [];
  const recordedAts: string[] = [];
  const reasons: string[] = [];
  const workAuditIds: string[] = [];
  const workAuditPayloads: string[] = [];
  const actAuditIds: string[] = [];
  const actFindingIds: string[] = [];
  const actPayloads: string[] = [];

  for (let i = 0; i < count; i += 1) {
    const workId = randomUUID();
    const findingId = randomUUID();
    const actionId = randomUUID();
    const bucket = String(29947000 + i);
    const idempotencyKey = `${workspaceId}|default:UNASSIGNED_LEAD_ALERT|${leadId}|${bucket}`;
    const ts = new Date(baseMs + i * 10_000).toISOString();

    workIds.push(workId);
    recordedAts.push(ts);
    reasons.push(`[UNASSIGNED_LEAD_ALERT] Phan cong Lead (idempotency=${idempotencyKey})`);
    workAuditIds.push(randomUUID());
    workAuditPayloads.push(JSON.stringify({ workItemId: workId, leadId, status: 'open', ruleKey: 'UNASSIGNED_LEAD_ALERT' }));
    actAuditIds.push(randomUUID());
    actFindingIds.push(findingId);
    actPayloads.push(JSON.stringify({
      actionId, findingId, runId: randomUUID(), workspaceId,
      actionType: 'CREATE_INTERNAL_WORK_ITEM', status: 'open',
      ruleId: 'default:UNASSIGNED_LEAD_ALERT', ruleKey: 'UNASSIGNED_LEAD_ALERT',
      ruleVersion: 'v1:UNASSIGNED_LEAD_ALERT:30m:warning:default',
      leadId, targetEntityType: 'lead', targetEntityId: leadId,
      windowBucket: bucket, idempotencyKey, serviceIdentity: 'system:workflow-automation',
      capabilities: ['workflow_automation:evaluate', 'workflow_automation:create_internal_work_item'],
      workerTopology: 'single_worker_verified',
      workItemId: workId, workItemCreationMode: 'authoritative_pilot_work_item',
      workItemAssignedActor: 'system:workflow-automation', workItemStatus: 'open',
      title: `Theo dõi Lead quá hạn chưa phân công (${leadId})`,
      summary: 'Lead unassigned', recommendedAction: 'Assign sales',
      createdAt: ts, resolvedAt: null, resolvedBy: null, resolutionEvidence: null,
      cancelledAt: null, cancelledBy: null, cancellationReason: null,
    }));
  }

  await db.query(
    `INSERT INTO pilot_work_item (
       id, lead_id, workspace_id, action, responsible_party, origin, status,
       completion_evidence, occurred_at, recorded_at, actor, reason, automation_occurrence_key
     )
     SELECT t.wid::uuid, $1::uuid, $2, $3, 'internal', 'policy-sla', 'open',
            'absent', 'unknown', t.ts::timestamptz, 'system:workflow-automation', t.reason, NULL
       FROM unnest($4::text[], $5::text[], $6::text[]) AS t(wid, ts, reason)`,
    [leadId, workspaceId, `Theo dõi Lead quá hạn chưa phân công (${leadId})`, workIds, recordedAts, reasons],
  );

  await db.query(
    `INSERT INTO audit_record (id, entity_type, entity_id, workspace_id, actor, new_value, timestamp, reason, event_type)
     SELECT t.aid::uuid, 'commercial-event', t.wid, $1, 'system:workflow-automation',
            t.payload::jsonb, t.ts::timestamptz, 'Seeded duplicate WorkItem', 'automation_work_item_created'
       FROM unnest($2::text[], $3::text[], $4::text[], $5::text[]) AS t(aid, wid, payload, ts)`,
    [workspaceId, workAuditIds, workIds, workAuditPayloads, recordedAts],
  );

  await db.query(
    `INSERT INTO audit_record (id, entity_type, entity_id, workspace_id, actor, new_value, timestamp, reason, event_type)
     SELECT t.aid::uuid, 'workflow-automation-action', t.fid, $1, 'system:workflow-automation',
            t.payload::jsonb, t.ts::timestamptz, 'Seeded duplicate governed action', 'workflow_automation_action_created'
       FROM unnest($2::text[], $3::text[], $4::text[], $5::text[]) AS t(aid, fid, payload, ts)`,
    [workspaceId, actAuditIds, actFindingIds, actPayloads, recordedAts],
  );

  return workIds;
}

suite('Duplicate WorkItem Governed Reconciliation PG16 Rehearsal (INT-01 / INT-02)', () => {
  let db: PostgresService;
  let pilotStore: PgPilotStore;
  let autoStore: PgWorkflowAutomationStore;

  beforeAll(async () => {
    db = new PostgresService({ connectionString: process.env.TEST_DATABASE_URL });
    await new Migrator(db, loadMigrations()).up();
    pilotStore = new PgPilotStore(db);
    autoStore = new PgWorkflowAutomationStore(db);
  }, 45_000);

  afterAll(async () => {
    await db?.onModuleDestroy();
  });

  it('rehearses 1,252 duplicates + 12 legitimate WorkItems end-to-end: deterministic fingerprint, fail-closed guards, governed repair (1,255 -> 6), and recurrence/unique-index prevention', async () => {
    const wsGeneral = `acceptance-general-rehearsal-${randomUUID().slice(0, 8)}`;
    const wsEdu = `acceptance-education-rehearsal-${randomUUID().slice(0, 8)}`;
    await db.query(
      `INSERT INTO workspace (id, name) VALUES ($1, 'General Rehearsal'), ($2, 'Education Rehearsal')`,
      [wsGeneral, wsEdu],
    );

    // Seed 3 unassigned Leads with exact duplicate counts: 489 + 488 + 275 = 1,252
    const oldCreatedAt = '2026-12-09T12:00:00.000Z';
    const lead1 = await seedLeadWithEnvelope(db, { workspaceId: wsGeneral, displayName: 'CP01 Lead 1', status: 'New', ownerUserId: null, createdAtIso: oldCreatedAt });
    const lead2 = await seedLeadWithEnvelope(db, { workspaceId: wsGeneral, displayName: 'CP01 Lead 2', status: 'New', ownerUserId: null, createdAtIso: oldCreatedAt });
    const lead3 = await seedLeadWithEnvelope(db, { workspaceId: wsGeneral, displayName: 'CP01 Lead 3', status: 'New', ownerUserId: null, createdAtIso: oldCreatedAt });

    const lead1Works = await seedDuplicateAlertsForLead(db, wsGeneral, lead1, 489, '2026-12-09T13:17:10.000Z');
    const lead2Works = await seedDuplicateAlertsForLead(db, wsGeneral, lead2, 488, '2026-12-09T13:17:46.000Z');
    const lead3Works = await seedDuplicateAlertsForLead(db, wsGeneral, lead3, 275, '2026-12-09T15:05:11.000Z');

    // Seed 6 legitimate General Sales WorkItems (3 active accepted + 3 completed)
    const legitimateIds: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      const sLead = await seedLeadWithEnvelope(db, {
        workspaceId: wsGeneral, displayName: `Sales Lead ${i + 1}`, status: 'Won',
        ownerUserId: 'sales-user-1', createdAtIso: '2026-12-09T05:30:00.000Z',
      });
      for (const status of ['accepted', 'completed'] as const) {
        const wid = randomUUID();
        legitimateIds.push(wid);
        await db.query(
          `INSERT INTO pilot_work_item (id, lead_id, workspace_id, action, responsible_party, origin, status, completion_evidence, actor, recorded_at)
           VALUES ($1::uuid, $2::uuid, $3, 'Sales follow-up', 'internal', 'explicit-request', $4, $5, 'sales-user-1', '2026-12-09T06:00:00.000Z')`,
          [wid, sLead, wsGeneral, status, status === 'completed' ? 'declared' : 'absent'],
        );
      }
    }

    // Seed 6 legitimate Education WorkItems (3 accepted + 1 open + 2 completed)
    const eduStatuses: ReadonlyArray<readonly ['accepted' | 'open' | 'completed', 'accepted' | 'open' | 'completed']> = [
      ['accepted', 'open'],
      ['accepted', 'completed'],
      ['accepted', 'completed'],
    ];
    for (let i = 0; i < 3; i += 1) {
      const eLead = await seedLeadWithEnvelope(db, {
        workspaceId: wsEdu, displayName: `Edu Lead ${i + 1}`, status: 'New',
        ownerUserId: 'edu-counselor-1', createdAtIso: '2026-12-09T05:30:00.000Z',
      });
      for (const status of eduStatuses[i]) {
        const wid = randomUUID();
        legitimateIds.push(wid);
        await db.query(
          `INSERT INTO pilot_work_item (id, lead_id, workspace_id, action, responsible_party, origin, status, completion_evidence, actor, recorded_at)
           VALUES ($1::uuid, $2::uuid, $3, 'Education follow-up', 'internal', 'explicit-request', $4, $5, 'edu-counselor-1', '2026-12-09T06:00:00.000Z')`,
          [wid, eLead, wsEdu, status, status === 'completed' ? 'declared' : 'absent'],
        );
      }
    }
    expect(legitimateIds).toHaveLength(12);

    // 1. Dry-run twice: deterministic SHA-256 fingerprint & exact counts (1,252 -> retain 3, cancel 1,249, exclude 12)
    const dry1 = runScript(dryRunScript, ['--workspace', wsGeneral, '--json']);
    const dry2 = runScript(dryRunScript, ['--workspace', wsGeneral, '--json']);
    expect(dry1.status).toBe(0);
    expect(dry2.status).toBe(0);
    const dryReport1 = JSON.parse(dry1.stdout);
    const dryReport2 = JSON.parse(dry2.stdout);
    expect(dryReport1.mutationPerformed).toBe(false);
    expect(dryReport1.inventoryFingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(dryReport1.inventoryFingerprint).toBe(dryReport2.inventoryFingerprint);
    expect(dryReport1.totals).toEqual({
      affectedLeads: 3,
      totalMatchingWorkItems: 1252,
      retainedCanonicalWorkItems: 3,
      proposedGovernedCancellations: 1249,
      excludedLegitimateWorkItems: 12,
    });
    const retainedExpected = new Map([
      [lead1, lead1Works[0]],
      [lead2, lead2Works[0]],
      [lead3, lead3Works[0]],
    ]);
    for (const leadEntry of dryReport1.leads) {
      expect(leadEntry.retainedCanonicalWorkItemId).toBe(retainedExpected.get(leadEntry.leadId));
    }

    // 2. Fail-closed safety guards: missing --confirm-owner-od03 or wrong fingerprint => exit 2 & 0 mutations
    const guardMissingConfirm = runScript(applyScript, [
      '--workspace', wsGeneral, '--expected-fingerprint', dryReport1.inventoryFingerprint, '--json',
    ]);
    expect(guardMissingConfirm.status).toBe(2);
    expect(JSON.parse(guardMissingConfirm.stderr).code).toBe('MISSING_REQUIRED_GUARD');

    const guardWrongFp = runScript(applyScript, [
      '--confirm-owner-od03', '--workspace', wsGeneral, '--expected-fingerprint', '0'.repeat(64), '--json',
    ]);
    expect(guardWrongFp.status).toBe(2);
    expect(JSON.parse(guardWrongFp.stderr).code).toBe('FINGERPRINT_MISMATCH');

    const preRepairCounts = await db.query<{ active_open: number; cancelled: number }>(
      `SELECT count(*) FILTER (WHERE status IN ('open','proposed','accepted','awaiting-external'))::int AS active_open,
              count(*) FILTER (WHERE status = 'cancelled')::int AS cancelled
         FROM pilot_work_item WHERE workspace_id = $1`,
      [wsGeneral],
    );
    expect(preRepairCounts.rows[0]).toEqual({ active_open: 1255, cancelled: 0 });

    // 3. Execute governed repair rehearsal
    const applyRes = runScript(applyScript, [
      '--confirm-owner-od03',
      '--workspace', wsGeneral,
      '--expected-fingerprint', dryReport1.inventoryFingerprint,
      '--json',
    ]);
    expect(applyRes.status).toBe(0);
    const applyReport = JSON.parse(applyRes.stdout);
    expect(applyReport.mutationPerformed).toBe(true);
    expect(applyReport.before.workspaceActiveOpenWorkItems).toBe(1255);
    expect(applyReport.after.workspaceActiveOpenWorkItems).toBe(6);
    expect(applyReport.cancelledWorkItemCount).toBe(1249);
    expect(applyReport.cancelledGovernedActionCount).toBe(1249);
    expect(applyReport.retainedCanonicalCount).toBe(3);
    expect(applyReport.backfilledOccurrenceKeys).toHaveLength(3);
    expect(applyReport.indexVerification).toMatchObject({
      indexName: 'idx_pilot_work_item_active_occurrence',
      valid: true,
      ready: true,
      duplicateActiveOccurrenceKeys: 0,
    });

    // Verify exact post-repair PostgreSQL state: 1,255 -> 6 active, 1,249 cancelled, 0 deleted, 0 fake completed
    const postCounts = await db.query<{ total: number; active_open: number; cancelled: number; completed: number }>(
      `SELECT count(*)::int AS total,
              count(*) FILTER (WHERE status IN ('open','proposed','accepted','awaiting-external'))::int AS active_open,
              count(*) FILTER (WHERE status = 'cancelled')::int AS cancelled,
              count(*) FILTER (WHERE status = 'completed')::int AS completed
         FROM pilot_work_item WHERE workspace_id = $1`,
      [wsGeneral],
    );
    expect(postCounts.rows[0]).toEqual({ total: 1258, active_open: 6, cancelled: 1249, completed: 3 });

    // Verify all 12 legitimate Sales/Education WorkItems untouched
    const legitAfter = await db.query<{ id: string; status: string }>(
      `SELECT id::text, status FROM pilot_work_item WHERE id = ANY($1::uuid[])`,
      [legitimateIds],
    );
    expect(legitAfter.rows).toHaveLength(12);
    expect(legitAfter.rows.every((r) => r.status !== 'cancelled')).toBe(true);

    // Verify automation_occurrence_key backfilled on exact 3 retained canonical rows
    const retainedRows = await db.query<{ id: string; lead_id: string; status: string; automation_occurrence_key: string }>(
      `SELECT id::text, lead_id::text, status, automation_occurrence_key
         FROM pilot_work_item
        WHERE workspace_id = $1 AND origin = 'policy-sla' AND status IN ('open','proposed','accepted')`,
      [wsGeneral],
    );
    expect(retainedRows.rows).toHaveLength(3);
    for (const row of retainedRows.rows) {
      expect(row.id).toBe(retainedExpected.get(row.lead_id));
      expect(row.automation_occurrence_key).toBe(
        buildBusinessOccurrenceKey(wsGeneral, 'UNASSIGNED_LEAD_ALERT', 'lead', row.lead_id),
      );
    }

    // Verify append-only audit records & WorkflowAutomationService open actions count === 3
    const auditCounts = await db.query<{ event_type: string; cnt: number }>(
      `SELECT event_type, count(*)::int AS cnt
         FROM audit_record
        WHERE workspace_id = $1
          AND event_type IN ('work_cancelled_governed_reconciliation', 'workflow_automation_action_cancelled', 'work_occurrence_key_backfilled')
        GROUP BY event_type`,
      [wsGeneral],
    );
    const auditMap = new Map(auditCounts.rows.map((r) => [r.event_type, r.cnt]));
    expect(auditMap.get('work_cancelled_governed_reconciliation')).toBe(1249);
    expect(auditMap.get('workflow_automation_action_cancelled')).toBe(1249);
    expect(auditMap.get('work_occurrence_key_backfilled')).toBe(3);

    // Stale fingerprint replay fails closed with exit code 2
    const staleReplay = runScript(applyScript, [
      '--confirm-owner-od03', '--workspace', wsGeneral, '--expected-fingerprint', dryReport1.inventoryFingerprint, '--json',
    ]);
    expect(staleReplay.status).toBe(2);
    expect(JSON.parse(staleReplay.stderr).code).toBe('FINGERPRINT_MISMATCH');

    // 4. Repeated scheduler ticks + concurrent insert attempt prove active count stays 6!
    let nowMs = Date.parse('2026-12-10T06:00:00.000Z');
    const clock = () => new Date(nowMs);
    const adminCtx: AuthContext = { workspaceId: wsGeneral, userId: 'admin-rehearsal', role: 'admin', isDemo: false };
    const managerCtx: AuthContext = { workspaceId: wsGeneral, userId: 'mgr-rehearsal', role: 'manager', isDemo: false };
    const worker = new WorkflowAutomationService(autoStore, clock, new PilotWorkItemExecutor(pilotStore));
    await worker.updateRules(adminCtx, {
      killSwitchActive: false,
      rules: [{ ruleKey: 'UNASSIGNED_LEAD_ALERT', enabled: true, thresholdMinutes: 30, severity: 'warning' }],
    });

    expect((await worker.listActions(managerCtx, { status: 'open', limit: 50 })).items).toHaveLength(3);

    const tick1 = await worker.runScheduledEvaluationTick([wsGeneral], { idempotencyWindowMs: 60_000 });
    expect(tick1).toMatchObject({ evaluated: 1, actionsCreated: 0, actionsReplayed: 3 });

    nowMs += 60_000;
    const tick2 = await worker.runScheduledEvaluationTick([wsGeneral], { idempotencyWindowMs: 60_000 });
    expect(tick2).toMatchObject({ evaluated: 1, actionsCreated: 0, actionsReplayed: 3 });

    // Direct concurrent duplicate active insert blocked by idx_pilot_work_item_active_occurrence (23505)
    const occLead1 = buildBusinessOccurrenceKey(wsGeneral, 'UNASSIGNED_LEAD_ALERT', 'lead', lead1);
    await expect(
      db.query(
        `INSERT INTO pilot_work_item (id, lead_id, workspace_id, action, responsible_party, origin, status, completion_evidence, actor, automation_occurrence_key)
         VALUES ($1::uuid, $2::uuid, $3, 'Concurrent dup', 'internal', 'policy-sla', 'open', 'absent', 'system:workflow-automation', $4)`,
        [randomUUID(), lead1, wsGeneral, occLead1],
      ),
    ).rejects.toMatchObject({ code: '23505', constraint: 'idx_pilot_work_item_active_occurrence' });

    const finalActive = await db.query<{ active_open: number }>(
      `SELECT count(*) FILTER (WHERE status IN ('open','proposed','accepted','awaiting-external'))::int AS active_open
         FROM pilot_work_item WHERE workspace_id = $1`,
      [wsGeneral],
    );
    expect(finalActive.rows[0].active_open).toBe(6);
  }, 90_000);

  it('prefers newer duplicate WorkItem with non-creation audit evidence over blindly retaining oldest (INT-01)', async () => {
    const wsEv = `evidence-retention-${randomUUID().slice(0, 8)}`;
    await db.query(`INSERT INTO workspace (id, name) VALUES ($1, 'Evidence Retention Test')`, [wsEv]);
    const leadId = await seedLeadWithEnvelope(db, {
      workspaceId: wsEv, displayName: 'Evidence Lead', status: 'New',
      ownerUserId: null, createdAtIso: '2026-12-09T12:00:00.000Z',
    });
    const workIds = await seedDuplicateAlertsForLead(db, wsEv, leadId, 3, '2026-12-09T13:00:00.000Z');
    const newestWorkId = workIds[2];

    // Attach a non-creation audit event to the newest duplicate
    await db.query(
      `INSERT INTO audit_record (id, entity_type, entity_id, workspace_id, actor, new_value, timestamp, reason, event_type)
       VALUES ($1::uuid, 'commercial-event', $2, $3, 'sales-human-1', '{"note":"operator reviewed"}'::jsonb, '2026-12-09T14:00:00.000Z', 'Human review note', 'work_operator_note_added')`,
      [randomUUID(), newestWorkId, wsEv],
    );

    const dryRes = runScript(dryRunScript, ['--workspace', wsEv, '--json']);
    expect(dryRes.status).toBe(0);
    const report = JSON.parse(dryRes.stdout);
    expect(report.leads).toHaveLength(1);
    expect(report.leads[0].retainedCanonicalWorkItemId).toBe(newestWorkId);
    expect(report.leads[0].retainedIsOldest).toBe(false);
    expect(report.leads[0].retainedSelectionBasis).toContain('non_creation_audit');
    expect(report.canonicalSelectionVerification.leadsWithNewerEvidenceOverride).toBe(1);
    expect(report.canonicalSelectionVerification.duplicateCandidatesWithNonCreationAudit).toBe(0);
  }, 30_000);
});
