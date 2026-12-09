import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Migrator, loadMigrations } from '../postgres/migrator';
import { PostgresService } from '../postgres/postgres.service';
import { PgWorkflowAutomationStore } from './pg-workflow-automation.store';

const suite = process.env.TEST_DATABASE_URL ? describe : describe.skip;

suite('PgWorkflowAutomationStore PostgreSQL integration (migration 048)', () => {
  const workspaceId = `wf-auto-int-${randomUUID()}`;
  const foreignWorkspaceId = `wf-auto-foreign-${randomUUID()}`;
  let db: PostgresService;
  let store: PgWorkflowAutomationStore;

  beforeAll(async () => {
    db = new PostgresService({ connectionString: process.env.TEST_DATABASE_URL });
    await new Migrator(db, loadMigrations()).up();
    await db.query('INSERT INTO workspace (id, name) VALUES ($1, $1), ($2, $2)', [
      workspaceId,
      foreignWorkspaceId,
    ]);
    store = new PgWorkflowAutomationStore(db);
  });

  afterAll(async () => {
    await db?.onModuleDestroy();
  });

  it('evaluates all 5 bounded rules against live tables, persists append-only runs/findings, and enforces triggers', async () => {
    const actor = 'wf-admin-1';
    const nowIso = '2026-12-08T12:00:00.000Z';
    const oldTime = '2026-12-08T10:00:00.000Z';

    // 1. Default rules view
    const initial = await store.getWorkspaceRules(workspaceId);
    expect(initial.killSwitchActive).toBe(false);
    expect(initial.rules).toHaveLength(5);

    // 2. Customize rules + verify audit record
    const saved = await store.saveWorkspaceRules({
      workspaceId,
      actorId: actor,
      killSwitchActive: false,
      rules: [
        {
          ruleKey: 'UNASSIGNED_LEAD_ALERT',
          enabled: true,
          thresholdMinutes: 30,
          severity: 'warning',
        },
      ],
      updatedAtIso: nowIso,
    });
    expect(saved.rules.find((r) => r.ruleKey === 'UNASSIGNED_LEAD_ALERT')?.isCustomized).toBe(true);
    expect(await store.listWorkspacesWithActiveRules()).toContain(workspaceId);
    expect(await store.listWorkspacesWithActiveRules()).not.toContain(foreignWorkspaceId);

    // 3. Seed live fixtures across all 5 rule sources
    const unassignedLeadId = randomUUID();
    const assignedLeadId = randomUUID();
    await db.query(
      `INSERT INTO lead (id, workspace_id, display_name, status, owner_user_id, created_at, updated_at)
       VALUES ($1, $2, 'Lead Unassigned', 'New', NULL, $3::timestamptz, $3::timestamptz),
              ($4, $2, 'Lead Assigned', 'Accepted', 'sales-1', $3::timestamptz, $3::timestamptz)`,
      [unassignedLeadId, workspaceId, oldTime, assignedLeadId],
    );

    const handoffId = randomUUID();
    const proposedWorkId = randomUUID();
    const overdueInternalWorkId = randomUUID();
    const overdueExternalWorkId = randomUUID();
    await db.query(
      `INSERT INTO handoff (id, lead_id, workspace_id, context, recipient_user_id, created_at)
       VALUES ($1, $2, $3, 'Pending handoff', 'sales-2', $4::timestamptz)`,
      [handoffId, assignedLeadId, workspaceId, oldTime],
    );
    await db.query(
      `INSERT INTO pilot_work_item (id, lead_id, workspace_id, action, responsible_party, origin, status, completion_evidence, due_at, actor, created_at)
       VALUES
         ($1, $2, $3, 'Accept handoff', 'internal', 'explicit-request', 'proposed', 'absent', NULL, 'sales-2', $4::timestamptz),
         ($5, $2, $3, 'Call customer back', 'internal', 'explicit-commitment', 'open', 'absent', $4::timestamptz, 'sales-1', $4::timestamptz),
         ($6, $2, $3, 'Wait for customer docs', 'external', 'explicit-commitment', 'open', 'absent', $4::timestamptz, 'sales-1', $4::timestamptz)`,
      [proposedWorkId, assignedLeadId, workspaceId, oldTime, overdueInternalWorkId, overdueExternalWorkId],
    );

    const connectionId = randomUUID();
    await db.query(
      `INSERT INTO source_connection (id, workspace_id, provider, route, page_id, status)
       VALUES ($1, $2, 'pancake', 'pancake-synthetic', 'page-wf-1', 'active')`,
      [connectionId, workspaceId],
    );
    await db.query(
      `INSERT INTO integration_sync_schedule (workspace_id, connection_id, connector_id, interval_seconds, enabled, paused, pause_reason, next_run_at, consecutive_failures, managed_actor_id)
       VALUES ($1, $2, 'pancake-page', 300, true, true, 'REAUTH_REQUIRED', $3::timestamptz, 2, 'admin-1')`,
      [workspaceId, connectionId, oldTime],
    );

    const obligationId = randomUUID();
    await db.query(
      `INSERT INTO attention_obligation (
         id, workspace_id, connection_id, native_system, page_id, conversation_id, conversation_ref_key,
         scope_kind, lead_scope_key, effective_lead_id, cycle_id, cycle_no, lifecycle_state,
         chronology_status, deadline_status, due_at, is_synthetic
       )
       VALUES (
         $1::uuid, $2, $3::uuid, 'pancake', 'page-wf-1', 'conv-sla-1', 'pancake:page-wf-1:conv-sla-1',
         'lead', $7, $4::uuid, $5::uuid, 1, 'BREACHING',
         'ORDERED', 'COMPUTED', $6::timestamptz, true
       )`,
      [obligationId, workspaceId, connectionId, assignedLeadId, randomUUID(), oldTime, `lead:${assignedLeadId}`],
    );

    // 4. Collect findings across all 5 rules (external work item MUST NOT be flagged!)
    const findings = await store.collectFindings(workspaceId, saved.rules, nowIso);
    const ruleKeys = findings.map((f) => f.ruleKey).sort();
    expect(ruleKeys).toEqual([
      'ATTENTION_SLA_BREACH_ESCALATION',
      'OVERDUE_WORKITEM_ESCALATION',
      'SYNC_SCHEDULE_DEGRADED_ALERT',
      'UNACCEPTED_HANDOFF_REMINDER',
      'UNASSIGNED_LEAD_ALERT',
    ]);
    expect(findings.some((f) => f.targetEntityId === overdueExternalWorkId)).toBe(false);

    // 5. Persist append-only run & findings + verify isolation
    const run = await store.recordRun({
      workspaceId,
      triggeredBy: actor,
      dryRun: false,
      killSwitchActive: false,
      evaluatedRules: 5,
      startedAtIso: nowIso,
      completedAtIso: nowIso,
      findings,
    });
    expect(run.findingsCount).toBe(5);
    expect(await store.listRuns(workspaceId, 10)).toHaveLength(1);
    expect(await store.listRuns(foreignWorkspaceId, 10)).toHaveLength(0);

    // 6. Verify append-only triggers reject UPDATE and DELETE (I-05)
    await expect(
      db.query('UPDATE workflow_automation_run SET findings_count = 0 WHERE id = $1', [run.runId]),
    ).rejects.toThrow(/forbidden/i);
    await expect(
      db.query('DELETE FROM workflow_automation_finding WHERE run_id = $1', [run.runId]),
    ).rejects.toThrow(/forbidden/i);

    // 7. Verify audit_record recorded both policy update and run
    const audits = await db.query<{ event_type: string }>(
      `SELECT event_type FROM audit_record WHERE workspace_id = $1 ORDER BY timestamp ASC`,
      [workspaceId],
    );
    expect(audits.rows.map((r) => r.event_type)).toEqual(
      expect.arrayContaining(['workflow_automation_rules_updated', 'workflow_automation_evaluated']),
    );
  });
});
