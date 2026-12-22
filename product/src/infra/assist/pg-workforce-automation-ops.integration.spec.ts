import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import { PostgresService } from '../postgres/postgres.service';
import { loadMigrations, Migrator } from '../postgres/migrator';
import { PgDurableAgentRuntimeStore } from './pg-durable-agent-runtime.store';
import { PgWorkforceGovernanceStore } from './pg-workforce-governance.store';
import { PgAutomationDeadLetterStore } from '../automation/pg-automation-dead-letter.store';

const DB_URL = process.env.TEST_DATABASE_URL;
const describePg = DB_URL ? describe : describe.skip;

describePg('PG16 Workforce Scheduled Runs, Approval Integrity, DLQ Retry/Replay & Restart Recovery (Losa247 Sec 13)', () => {
  let db: PostgresService;
  const ws = `ws-losa-ops-${randomUUID().slice(0, 8)}`;
  let adminUid: string;
  let mgrUid: string;
  let salesUid: string;

  beforeAll(async () => {
    db = new PostgresService({ connectionString: DB_URL, max: 6 });
    await new Migrator(db, loadMigrations()).up();
    await db.query(`INSERT INTO workspace (id, name) VALUES ($1, 'Losa247 Ops Verification') ON CONFLICT DO NOTHING`, [ws]);
    const mk = async (sub: string, role: AuthContext['role']) => {
      const u = await db.query<{ id: string }>(`INSERT INTO platform_user DEFAULT VALUES RETURNING id`);
      const ext = await db.query<{ id: string }>(
        `INSERT INTO external_identity (issuer, subject, user_id) VALUES ('https://idp.losa.test', $1, $2) RETURNING id`,
        [`${ws}:${sub}`, u.rows[0].id],
      );
      await db.query("SELECT set_config('north.membership_actor', $1, false)", [u.rows[0].id]);
      await db.query(
        `INSERT INTO memberships (workspace_id, user_id, identity_id, base_role, status) VALUES ($1, $2, $3, $4, 'active')`,
        [ws, u.rows[0].id, ext.rows[0].id, role],
      );
      return u.rows[0].id;
    };
    adminUid = await mk('admin', 'admin');
    mgrUid = await mk('mgr', 'manager');
    salesUid = await mk('sales', 'sales');
  });

  afterAll(async () => {
    await db?.onModuleDestroy();
  });

  it('proves scheduled workforce execution idempotency, owner/tool/cap policy, proposal payload hash sealing & restart persistence', async () => {
    const admin: AuthContext = { workspaceId: ws, userId: adminUid, role: 'admin', isDemo: false };
    const gov = new PgWorkforceGovernanceStore(db);
    const runtime = new PgDurableAgentRuntimeStore(db);

    await gov.upsertAgentSchedule(admin, 'AG-06_SALES_FOLLOWUP_AGENT', {
      paused: false,
      ownerUserId: mgrUid,
      allowedToolIds: ['pilot.list_authorized_leads', 'work.create_followup_draft'],
      dailyBudgetMicroUsd: 250_000,
      maxRunsPerDay: 3,
    });

    const policyOk = await gov.enforceAgentExecutionPolicy(ws, 'AG-06_SALES_FOLLOWUP_AGENT', ['pilot.list_authorized_leads']);
    expect(policyOk.allowed).toBe(true);
    expect(policyOk.ownerUserId).toBe(mgrUid);

    const run = await runtime.createRun({
      workspaceId: ws,
      agentId: 'AG-06_SALES_FOLLOWUP_AGENT',
      agentVersion: '1.0',
      triggerKind: 'scheduled_preview',
      generationMode: 'DETERMINISTIC_RULES',
      actorUserId: mgrUid,
      actorRole: 'manager',
      inputSummary: { scheduleSlot: '2026-12-22T09:00Z' },
      budgetTokensMax: 0,
      timeoutMs: 15_000,
    });
    await runtime.appendStep({
      workspaceId: ws,
      runId: run.id,
      stepIndex: 1,
      stepKind: 'context_load',
      toolId: 'pilot.list_authorized_leads',
      status: 'completed',
      provenanceJson: { overdueCount: 2 },
      durationMs: 9,
    });

    const targetLeadId = randomUUID();
    const idemKey = `sched:ag06:2026-12-22:${targetLeadId}`;
    const p1 = await runtime.upsertProposal({
      workspaceId: ws,
      runId: run.id,
      agentId: 'AG-06_SALES_FOLLOWUP_AGENT',
      templateId: 'AG-06',
      proposalKind: 'follow_up_work_item',
      targetEntityType: 'lead',
      targetEntityId: targetLeadId,
      title: 'Nhắc gọi lại học viên JLPT N3',
      rationale: 'Quá 24h chưa có hoạt động chăm sóc tiếp theo.',
      payloadJson: { leadId: targetLeadId, priority: 'high', note: 'Gọi xác nhận lịch khai giảng' },
      idempotencyKey: idemKey,
      createdBy: mgrUid,
    });
    // Idempotent duplicate trigger reuses exact proposal without creating duplicate
    const pDup = await runtime.upsertProposal({
      workspaceId: ws,
      runId: run.id,
      agentId: 'AG-06_SALES_FOLLOWUP_AGENT',
      templateId: 'AG-06',
      proposalKind: 'follow_up_work_item',
      targetEntityType: 'lead',
      targetEntityId: targetLeadId,
      title: 'Nhắc gọi lại học viên JLPT N3',
      rationale: 'Duplicate scheduled tick',
      payloadJson: { leadId: targetLeadId, priority: 'high', note: 'Gọi xác nhận lịch khai giảng' },
      idempotencyKey: idemKey,
      createdBy: mgrUid,
    });
    expect(pDup.proposal.id).toBe(p1.proposal.id);
    expect(pDup.created).toBe(false);
    expect(p1.proposal.payloadSha256).toBeNull();

    await runtime.completeRun({
      workspaceId: ws,
      runId: run.id,
      status: 'completed',
      outputJson: { proposalsCreated: 1 },
      toolsInvoked: ['pilot.list_authorized_leads'],
      stepCount: 1,
    });

    // Manager approves proposal -> optimistic version increments and audit record written
    const approved = await runtime.reviewProposal({
      workspaceId: ws,
      proposalId: p1.proposal.id,
      expectedVersion: p1.proposal.version,
      nextStatus: 'approved',
      actorUserId: mgrUid,
      reviewNote: 'Đã rà soát hồ sơ và phê duyệt tạo công việc nội bộ.',
    });
    expect(approved.status).toBe('approved');
    expect(approved.version).toBe(p1.proposal.version + 1);
    expect(approved.payloadSha256).toMatch(/^[0-9a-f]{64}$/);

    // Simulate process restart with fresh PostgreSQL pool
    const freshDb = new PostgresService({ connectionString: DB_URL, max: 3 });
    try {
      const freshRuntime = new PgDurableAgentRuntimeStore(freshDb);
      const reloaded = await freshRuntime.getRun(ws, run.id);
      expect(reloaded?.run.status).toBe('completed');
      expect(reloaded?.steps).toHaveLength(1);

      const propAfterRestart = await freshRuntime.getProposal(ws, p1.proposal.id);
      expect(propAfterRestart?.status).toBe('approved');
      expect(propAfterRestart?.payloadSha256).toBe(approved.payloadSha256);

      // Re-approving with stale version fails closed with 409
      await expect(
        freshRuntime.reviewProposal({
          workspaceId: ws,
          proposalId: p1.proposal.id,
          expectedVersion: p1.proposal.version,
          nextStatus: 'rejected',
          actorUserId: salesUid,
          reviewNote: 'Stale conflict',
        }),
      ).rejects.toMatchObject({ status: 409 });

      // Mark executed atomically records work item linkage
      const workItemId = randomUUID();
      const executed = await freshRuntime.markProposalExecuted({
        workspaceId: ws,
        proposalId: p1.proposal.id,
        expectedVersion: approved.version,
        actorUserId: mgrUid,
        workItemId,
      });
      expect(executed.status).toBe('executed');
      expect(executed.executedWorkItemId).toBe(workItemId);
    } finally {
      await freshDb.onModuleDestroy();
    }
  });

  it('proves automation DLQ due-retry discovery, backoff escalation to dead_letter, replay, and terminal-state guard across restart', async () => {
    const dlq = new PgAutomationDeadLetterStore(db);
    const created = await dlq.recordFailure({
      workspaceId: ws,
      ruleKey: 'SLA_FIRST_RESPONSE_ESCALATION',
      runId: randomUUID(),
      payloadJson: { obligationId: 'ob-1', channel: 'pancake' },
      errorCode: 'PG_SERIALIZATION_FAILURE',
      errorMessage: 'Deadlock detected while creating escalation task',
      maxRetries: 2,
    });
    expect(created.status).toBe('pending_retry');

    // Move next_retry_at to past and verify listDueRetries discovers it
    await db.query(
      `UPDATE automation_dead_letter SET next_retry_at = now() - interval '2 minutes' WHERE id = $1::uuid`,
      [created.id],
    );
    const due = await dlq.listDueRetries(20);
    expect(due.some((d) => d.id === created.id)).toBe(true);

    // Retry 1 fails -> remains pending_retry with future backoff
    const retry1 = await dlq.recordReplayFailure(ws, created.id, 'Transient lock timeout #1');
    expect(retry1?.status).toBe('pending_retry');
    expect(retry1?.retryCount).toBe(1);
    expect(retry1?.nextRetryAt).not.toBeNull();

    // Retry 2 hits maxRetries=2 -> transitions to terminal-auto dead_letter (nextRetryAt=null)
    const retry2 = await dlq.recordReplayFailure(ws, created.id, 'Transient lock timeout #2');
    expect(retry2?.status).toBe('dead_letter');
    expect(retry2?.retryCount).toBe(2);
    expect(retry2?.nextRetryAt).toBeNull();

    // Fresh DB pool restart recovery + manual operator replay + terminal guard
    const freshDb = new PostgresService({ connectionString: DB_URL, max: 3 });
    try {
      const freshDlq = new PgAutomationDeadLetterStore(freshDb);
      const found = await freshDlq.findById(ws, created.id);
      expect(found?.status).toBe('dead_letter');

      const replayed = await freshDlq.markReplayed(ws, created.id);
      expect(replayed?.status).toBe('replayed');
      expect(replayed?.retryCount).toBe(3);

      // Replaying or dismissing an already-replayed item MUST return null (terminal guard)
      expect(await freshDlq.markReplayed(ws, created.id)).toBeNull();
      expect(await freshDlq.dismiss(ws, created.id)).toBeNull();
    } finally {
      await freshDb.onModuleDestroy();
    }
  });
});
