import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadMigrations, Migrator } from '../postgres/migrator';
import { PostgresService } from '../postgres/postgres.service';
import { PgDurableAgentRuntimeStore } from './pg-durable-agent-runtime.store';

const suite = process.env.TEST_DATABASE_URL ? describe : describe.skip;

suite('H2 Durable Agent Runtime & ActionProposal PostgreSQL Integration (068)', () => {
  let db: PostgresService;
  let store: PgDurableAgentRuntimeStore;
  const wsAlpha = `h2-agent-a-${randomUUID()}`;
  const wsBeta = `h2-agent-b-${randomUUID()}`;

  beforeAll(async () => {
    db = new PostgresService({ connectionString: process.env.TEST_DATABASE_URL });
    await new Migrator(db, loadMigrations()).up();
    await db.query('INSERT INTO workspace(id, name) VALUES ($1, $1), ($2, $2)', [wsAlpha, wsBeta]);
    store = new PgDurableAgentRuntimeStore(db);
  });

  afterAll(async () => {
    await db?.onModuleDestroy();
  });

  it('persists agent_run + append-only immutable agent_step and completes run with workspace isolation', async () => {
    const run = await store.createRun({
      workspaceId: wsAlpha,
      agentId: 'AG-06_SALES_FOLLOWUP_AGENT',
      agentVersion: '1.0',
      triggerKind: 'manual',
      generationMode: 'DETERMINISTIC_RULES',
      actorUserId: 'sales-a',
      actorRole: 'sales',
      inputSummary: { limit: 10 },
      budgetTokensMax: 0,
      timeoutMs: 15_000,
    });
    expect(run.status).toBe('running');

    const step1 = await store.appendStep({
      workspaceId: wsAlpha,
      runId: run.id,
      stepIndex: 1,
      stepKind: 'context_load',
      toolId: 'pilot.list_authorized_leads',
      status: 'completed',
      provenanceJson: { leadsCount: 2 },
      durationMs: 12,
    });
    const step2 = await store.appendStep({
      workspaceId: wsAlpha,
      runId: run.id,
      stepIndex: 2,
      stepKind: 'verify',
      toolId: 'guard.i03_i09_verify',
      status: 'completed',
      provenanceJson: { autoSendForbidden: true },
      durationMs: 3,
    });
    expect(step1.stepIndex).toBe(1);
    expect(step2.stepIndex).toBe(2);

    // Trigger immutable_agent_step blocks UPDATE and DELETE (I-05)
    await expect(
      db.query('UPDATE agent_step SET status = $1 WHERE id = $2::uuid', ['failed', step1.id]),
    ).rejects.toThrow(/append-only/i);
    await expect(
      db.query('DELETE FROM agent_step WHERE id = $1::uuid', [step1.id]),
    ).rejects.toThrow(/append-only/i);

    const completed = await store.completeRun({
      workspaceId: wsAlpha,
      runId: run.id,
      status: 'completed',
      outputJson: { summary: 'Daily brief complete' },
      toolsInvoked: ['pilot.list_authorized_leads', 'guard.i03_i09_verify'],
      stepCount: 2,
    });
    expect(completed.status).toBe('completed');
    expect(completed.completedAt).not.toBeNull();
    expect(completed.stepCount).toBe(2);

    const fetched = await store.getRun(wsAlpha, run.id);
    expect(fetched?.run.id).toBe(run.id);
    expect(fetched?.steps.map((s) => s.stepIndex)).toEqual([1, 2]);

    // Cross-tenant isolation
    expect(await store.getRun(wsBeta, run.id)).toBeNull();
    expect(await store.listRuns(wsBeta)).toHaveLength(0);
    expect(await store.listRuns(wsAlpha, { agentId: 'AG-06_SALES_FOLLOWUP_AGENT' })).toHaveLength(1);
  });

  it('enforces upsertProposal idempotency, reviewProposal optimistic locking + audit, cross-tenant 404, and markProposalExecuted', async () => {
    const run = await store.createRun({
      workspaceId: wsAlpha,
      agentId: 'AG-06_SALES_FOLLOWUP_AGENT',
      agentVersion: '1.0',
      triggerKind: 'manual',
      generationMode: 'DETERMINISTIC_RULES',
      actorUserId: 'sales-a',
      actorRole: 'sales',
      inputSummary: {},
      budgetTokensMax: 0,
      timeoutMs: 15_000,
    });

    const leadId = randomUUID();
    const idempotencyKey = `ag06:followup:2026-12-15:${leadId}`;
    const first = await store.upsertProposal({
      workspaceId: wsAlpha,
      runId: run.id,
      agentId: 'AG-06_SALES_FOLLOWUP_AGENT',
      templateId: 'AG-06',
      proposalKind: 'follow_up_work_item',
      targetEntityType: 'lead',
      targetEntityId: leadId,
      title: 'Theo dõi Lead quá hạn chăm sóc',
      rationale: 'Lead có việc nội bộ quá hạn cần gọi lại xác nhận lịch học.',
      payloadJson: { leadId, suggestedAction: 'Gọi lại tư vấn' },
      idempotencyKey,
      createdBy: 'sales-a',
    });
    expect(first.created).toBe(true);
    expect(first.proposal.status).toBe('pending_review');
    expect(first.proposal.version).toBe(1);

    // Duplicate idempotencyKey in same workspace returns existing row with created: false
    const second = await store.upsertProposal({
      workspaceId: wsAlpha,
      runId: run.id,
      agentId: 'AG-06_SALES_FOLLOWUP_AGENT',
      templateId: 'AG-06',
      proposalKind: 'follow_up_work_item',
      targetEntityType: 'lead',
      targetEntityId: leadId,
      title: 'Duplicate title ignored',
      rationale: 'Duplicate rationale ignored',
      payloadJson: { leadId },
      idempotencyKey,
      createdBy: 'sales-a',
    });
    expect(second.created).toBe(false);
    expect(second.proposal.id).toBe(first.proposal.id);

    // Cross-tenant isolation on review -> 404
    await expect(
      store.reviewProposal({
        workspaceId: wsBeta,
        proposalId: first.proposal.id,
        expectedVersion: 1,
        nextStatus: 'approved',
        actorUserId: 'manager-b',
        reviewNote: 'Foreign tenant attempt',
      }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND', status: 404 });

    // Optimistic locking version conflict -> 409
    await expect(
      store.reviewProposal({
        workspaceId: wsAlpha,
        proposalId: first.proposal.id,
        expectedVersion: 99,
        nextStatus: 'approved',
        actorUserId: 'manager-a',
        reviewNote: 'Stale version',
      }),
    ).rejects.toMatchObject({ code: 'VERSION_CONFLICT', status: 409 });

    // Valid approval -> version 2 + atomic audit_record
    const approved = await store.reviewProposal({
      workspaceId: wsAlpha,
      proposalId: first.proposal.id,
      expectedVersion: 1,
      nextStatus: 'approved',
      actorUserId: 'manager-a',
      reviewNote: 'Đã duyệt tạo việc theo dõi',
    });
    expect(approved.status).toBe('approved');
    expect(approved.version).toBe(2);
    expect(approved.reviewedBy).toBe('manager-a');

    const reviewAudits = await db.query<{ readonly event_type: string }>(
      `SELECT event_type FROM audit_record
        WHERE workspace_id = $1 AND entity_type = 'agent-proposal' AND entity_id = $2`,
      [wsAlpha, approved.id],
    );
    expect(reviewAudits.rows.map((r) => r.event_type)).toContain('agent_proposal_reviewed');

    // Re-reviewing non-pending proposal -> 409 INVALID_STATE_TRANSITION
    await expect(
      store.reviewProposal({
        workspaceId: wsAlpha,
        proposalId: approved.id,
        expectedVersion: 2,
        nextStatus: 'rejected',
        actorUserId: 'manager-a',
        reviewNote: 'Too late',
      }),
    ).rejects.toMatchObject({ code: 'INVALID_STATE_TRANSITION', status: 409 });

    // Execute approved proposal -> version 3 + atomic audit_record
    const workItemId = randomUUID();
    await expect(
      store.markProposalExecuted({
        workspaceId: wsAlpha,
        proposalId: approved.id,
        expectedVersion: 1,
        actorUserId: 'sales-a',
        workItemId,
      }),
    ).rejects.toMatchObject({ code: 'VERSION_CONFLICT', status: 409 });

    const executed = await store.markProposalExecuted({
      workspaceId: wsAlpha,
      proposalId: approved.id,
      expectedVersion: 2,
      actorUserId: 'sales-a',
      workItemId,
    });
    expect(executed.status).toBe('executed');
    expect(executed.version).toBe(3);
    expect(executed.executedWorkItemId).toBe(workItemId);

    const allAudits = await db.query<{ readonly event_type: string }>(
      `SELECT event_type FROM audit_record
        WHERE workspace_id = $1 AND entity_type = 'agent-proposal' AND entity_id = $2
        ORDER BY timestamp ASC`,
      [wsAlpha, executed.id],
    );
    expect(allAudits.rows.map((r) => r.event_type)).toEqual([
      'agent_proposal_reviewed',
      'agent_proposal_executed',
    ]);
  });
});
