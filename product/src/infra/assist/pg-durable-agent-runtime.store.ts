import { randomUUID } from 'node:crypto';
import { stableSha256 } from './pg-workforce-governance.store';
import type { AuthRole } from '../../ports/auth';
import {
  DurableAgentRuntimeError,
  resolveProposalExecutionSupport,
  type AgentActionProposalRecord, type AgentProposalKind, type AgentProposalStatus,
  type AgentProposalTargetType, type AgentRunRecord, type AgentRunStatus,
  type AgentStepKind, type AgentStepRecord, type AgentStepStatus, type AgentTriggerKind,
  type AppendAgentStepInput, type CompleteAgentRunInput, type CreateAgentRunInput,
  type DurableAgentId, type DurableAgentRuntimeStore, type MarkProposalExecutedInput,
  type ReviewActionProposalInput, type UpsertActionProposalInput,
} from '../../ports/durable-agent-runtime';
import type { ModelGenerationMode } from '../../ports/model-provider';
import type { PostgresService } from '../postgres/postgres.service';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type SqlClient = Pick<PostgresService, 'query'>;

interface AgentRunRow {
  readonly id: string; readonly workspace_id: string; readonly agent_id: DurableAgentId;
  readonly agent_version: string; readonly trigger_kind: AgentTriggerKind; readonly status: AgentRunStatus;
  readonly generation_mode: ModelGenerationMode; readonly actor_user_id: string; readonly actor_role: AuthRole;
  readonly input_summary: Record<string, unknown> | null; readonly output_json: Record<string, unknown> | null;
  readonly tools_invoked: readonly string[] | null; readonly step_count: number;
  readonly budget_tokens_max: number; readonly timeout_ms: number; readonly error_code: string | null;
  readonly started_at: string | Date; readonly completed_at: string | Date | null; readonly created_at: string | Date;
}

interface AgentStepRow {
  readonly id: string; readonly workspace_id: string; readonly run_id: string;
  readonly step_index: number; readonly step_kind: AgentStepKind; readonly tool_id: string | null;
  readonly status: AgentStepStatus; readonly provenance_json: Record<string, unknown> | null;
  readonly duration_ms: number; readonly created_at: string | Date;
}

interface AgentProposalRow {
  readonly id: string; readonly workspace_id: string; readonly run_id: string | null;
  readonly agent_id: DurableAgentId; readonly template_id: string; readonly proposal_kind: AgentProposalKind;
  readonly target_entity_type: AgentProposalTargetType; readonly target_entity_id: string;
  readonly title: string; readonly rationale: string; readonly payload_json: Record<string, unknown> | null;
  readonly idempotency_key: string; readonly status: AgentProposalStatus; readonly version: number;
  readonly reviewed_by: string | null; readonly reviewed_at: string | Date | null;
  readonly review_note: string | null; readonly executed_work_item_id: string | null;
  readonly created_by: string; readonly created_at: string | Date; readonly updated_at: string | Date;
}

const iso = (v: string | Date): string => (v instanceof Date ? v.toISOString() : new Date(v).toISOString());
const nullableIso = (v: string | Date | null): string | null => (v === null ? null : iso(v));
const clampLimit = (limit: number | undefined, fallback: number): number =>
  limit === undefined || !Number.isFinite(limit) ? fallback : Math.max(1, Math.min(100, Math.floor(limit)));

function mapRunRow(r: AgentRunRow): AgentRunRecord {
  return Object.freeze({
    id: String(r.id), workspaceId: String(r.workspace_id), agentId: r.agent_id,
    agentVersion: String(r.agent_version), triggerKind: r.trigger_kind, status: r.status,
    generationMode: r.generation_mode, actorUserId: String(r.actor_user_id), actorRole: r.actor_role,
    inputSummary: Object.freeze({ ...(r.input_summary ?? {}) }),
    outputJson: r.output_json ? Object.freeze({ ...r.output_json }) : null,
    toolsInvoked: Object.freeze([...(r.tools_invoked ?? [])]),
    stepCount: Number(r.step_count), budgetTokensMax: Number(r.budget_tokens_max),
    timeoutMs: Number(r.timeout_ms), errorCode: r.error_code ?? null,
    startedAt: iso(r.started_at), completedAt: nullableIso(r.completed_at), createdAt: iso(r.created_at),
  });
}

function mapStepRow(r: AgentStepRow): AgentStepRecord {
  return Object.freeze({
    id: String(r.id), workspaceId: String(r.workspace_id), runId: String(r.run_id),
    stepIndex: Number(r.step_index), stepKind: r.step_kind, toolId: r.tool_id ?? null,
    status: r.status, provenanceJson: Object.freeze({ ...(r.provenance_json ?? {}) }),
    durationMs: Number(r.duration_ms), createdAt: iso(r.created_at),
  });
}

function mapProposalRow(r: AgentProposalRow): AgentActionProposalRecord {
  return Object.freeze({
    id: String(r.id), workspaceId: String(r.workspace_id), runId: r.run_id ? String(r.run_id) : null,
    agentId: r.agent_id, templateId: String(r.template_id), proposalKind: r.proposal_kind,
    executionSupport: resolveProposalExecutionSupport(r.proposal_kind),
    targetEntityType: r.target_entity_type, targetEntityId: String(r.target_entity_id),
    title: String(r.title), rationale: String(r.rationale),
    payloadJson: Object.freeze({ ...(r.payload_json ?? {}) }),
    idempotencyKey: String(r.idempotency_key), status: r.status, version: Number(r.version),
    reviewedBy: r.reviewed_by ?? null, reviewedAt: nullableIso(r.reviewed_at),
    reviewNote: r.review_note ?? null,
    executedWorkItemId: r.executed_work_item_id ? String(r.executed_work_item_id) : null,
    payloadSha256: typeof (r as unknown as Record<string, unknown>).payload_sha256 === 'string' ? String((r as unknown as Record<string, unknown>).payload_sha256) : null,
    expiresAt: nullableIso(((r as unknown as Record<string, unknown>).expires_at as string | Date | null | undefined) ?? null),
    createdBy: String(r.created_by), createdAt: iso(r.created_at), updatedAt: iso(r.updated_at),
  });
}

async function throwProposalUpdateConflict(
  tx: SqlClient, workspaceId: string, proposalId: string, requiredStatus: AgentProposalStatus, msg: string,
): Promise<never> {
  const existing = await tx.query<{ readonly status: AgentProposalStatus }>(
    'SELECT status FROM agent_action_proposal WHERE workspace_id = $1 AND id = $2::uuid LIMIT 1',
    [workspaceId, proposalId],
  );
  if (!existing.rows[0]) throw new DurableAgentRuntimeError('NOT_FOUND', 404, 'Agent proposal not found');
  if (existing.rows[0].status !== requiredStatus) {
    throw new DurableAgentRuntimeError('INVALID_STATE_TRANSITION', 409, msg);
  }
  throw new DurableAgentRuntimeError('VERSION_CONFLICT', 409, 'Proposal version conflict');
}

async function insertProposalAudit(
  tx: SqlClient, workspaceId: string, proposalId: string, actorUserId: string,
  eventType: string, prevValue: Record<string, unknown>, nextValue: Record<string, unknown>, reason: string,
): Promise<void> {
  await tx.query(
    `INSERT INTO audit_record (id, entity_type, entity_id, workspace_id, actor, previous_value, new_value, reason, event_type)
     VALUES ($1::uuid, 'agent-proposal', $2, $3, $4, $5::jsonb, $6::jsonb, $7, $8)`,
    [randomUUID(), proposalId, workspaceId, actorUserId, JSON.stringify(prevValue), JSON.stringify(nextValue), reason, eventType],
  );
}

/**
 * Durable PostgreSQL store for H2 Agent Runtime (`agent_run`, `agent_step`) and
 * Governed ActionProposal lifecycle (`agent_action_proposal` + atomic `audit_record`).
 */
export class PgDurableAgentRuntimeStore implements DurableAgentRuntimeStore {
  constructor(private readonly db: PostgresService) {}

  async createRun(input: CreateAgentRunInput): Promise<AgentRunRecord> {
    const rawKey = input.inputSummary && typeof input.inputSummary.idempotencyKey === 'string'
      ? input.inputSummary.idempotencyKey.trim().slice(0, 160)
      : null;
    const idempotencyKey = rawKey && rawKey.length > 0 ? rawKey : null;
    const leaseOwner = `worker:${process.pid}:${input.actorUserId.slice(0, 32)}`;
    const timeoutMs = Math.max(100, Math.min(120_000, Math.floor(input.timeoutMs)));
    const leaseExpiresAt = new Date(Date.now() + Math.max(30_000, timeoutMs + 15_000)).toISOString();

    if (idempotencyKey) {
      const inserted = await this.db.query<AgentRunRow>(
        `INSERT INTO agent_run (
           id, workspace_id, agent_id, agent_version, trigger_kind, status,
           generation_mode, actor_user_id, actor_role, input_summary, budget_tokens_max, timeout_ms,
           idempotency_key, lease_owner, lease_expires_at
         ) VALUES ($1::uuid, $2, $3, $4, $5, 'running', $6, $7, $8, $9::jsonb, $10, $11, $12, $13, $14::timestamptz)
         ON CONFLICT (workspace_id, idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING
         RETURNING *`,
        [
          randomUUID(), input.workspaceId, input.agentId, input.agentVersion, input.triggerKind,
          input.generationMode, input.actorUserId, input.actorRole, JSON.stringify(input.inputSummary ?? {}),
          Math.max(0, Math.floor(input.budgetTokensMax)), timeoutMs, idempotencyKey, leaseOwner, leaseExpiresAt,
        ],
      );
      if (inserted.rows[0]) return mapRunRow(inserted.rows[0]);
      const existing = await this.db.query<AgentRunRow>(
        'SELECT * FROM agent_run WHERE workspace_id = $1 AND idempotency_key = $2 LIMIT 1',
        [input.workspaceId, idempotencyKey],
      );
      if (existing.rows[0]) return mapRunRow(existing.rows[0]);
    }

    const res = await this.db.query<AgentRunRow>(
      `INSERT INTO agent_run (
         id, workspace_id, agent_id, agent_version, trigger_kind, status,
         generation_mode, actor_user_id, actor_role, input_summary, budget_tokens_max, timeout_ms,
         lease_owner, lease_expires_at
       ) VALUES ($1::uuid, $2, $3, $4, $5, 'running', $6, $7, $8, $9::jsonb, $10, $11, $12, $13::timestamptz)
       RETURNING *`,
      [
        randomUUID(), input.workspaceId, input.agentId, input.agentVersion, input.triggerKind,
        input.generationMode, input.actorUserId, input.actorRole, JSON.stringify(input.inputSummary ?? {}),
        Math.max(0, Math.floor(input.budgetTokensMax)), timeoutMs, leaseOwner, leaseExpiresAt,
      ],
    );
    return mapRunRow(res.rows[0]);
  }

  async completeRun(input: CompleteAgentRunInput): Promise<AgentRunRecord> {
    if (!UUID_RE.test(input.runId)) throw new DurableAgentRuntimeError('NOT_FOUND', 404, 'Agent run not found');
    const res = await this.db.query<AgentRunRow>(
      `UPDATE agent_run
          SET status = $3, output_json = $4::jsonb, tools_invoked = $5::text[],
              step_count = $6, error_code = $7, completed_at = now()
        WHERE workspace_id = $1 AND id = $2::uuid
       RETURNING *`,
      [
        input.workspaceId, input.runId, input.status,
        input.outputJson === null ? null : JSON.stringify(input.outputJson),
        [...input.toolsInvoked], Math.max(0, Math.floor(input.stepCount)), input.errorCode ?? null,
      ],
    );
    if (!res.rows[0]) throw new DurableAgentRuntimeError('NOT_FOUND', 404, 'Agent run not found');
    return mapRunRow(res.rows[0]);
  }

  async appendStep(input: AppendAgentStepInput): Promise<AgentStepRecord> {
    const res = await this.db.query<AgentStepRow>(
      `INSERT INTO agent_step (
         id, workspace_id, run_id, step_index, step_kind, tool_id, status, provenance_json, duration_ms
       ) VALUES ($1::uuid, $2, $3::uuid, $4, $5, $6, $7, $8::jsonb, $9)
       RETURNING *`,
      [
        randomUUID(), input.workspaceId, input.runId, Math.max(1, Math.floor(input.stepIndex)),
        input.stepKind, input.toolId ?? null, input.status,
        JSON.stringify(input.provenanceJson ?? {}), Math.max(0, Math.floor(input.durationMs)),
      ],
    );
    return mapStepRow(res.rows[0]);
  }

  async getRun(workspaceId: string, runId: string) {
    if (!UUID_RE.test(runId)) return null;
    const runRes = await this.db.query<AgentRunRow>(
      'SELECT * FROM agent_run WHERE workspace_id = $1 AND id = $2::uuid LIMIT 1',
      [workspaceId, runId],
    );
    if (!runRes.rows[0]) return null;
    const stepsRes = await this.db.query<AgentStepRow>(
      'SELECT * FROM agent_step WHERE workspace_id = $1 AND run_id = $2::uuid ORDER BY step_index ASC',
      [workspaceId, runId],
    );
    return Object.freeze({ run: mapRunRow(runRes.rows[0]), steps: Object.freeze(stepsRes.rows.map(mapStepRow)) });
  }

  async listRuns(workspaceId: string, options?: { readonly agentId?: DurableAgentId; readonly limit?: number }) {
    const limit = clampLimit(options?.limit, 25);
    const res = options?.agentId
      ? await this.db.query<AgentRunRow>(
          'SELECT * FROM agent_run WHERE workspace_id = $1 AND agent_id = $2 ORDER BY created_at DESC, id DESC LIMIT $3',
          [workspaceId, options.agentId, limit],
        )
      : await this.db.query<AgentRunRow>(
          'SELECT * FROM agent_run WHERE workspace_id = $1 ORDER BY created_at DESC, id DESC LIMIT $2',
          [workspaceId, limit],
        );
    return Object.freeze(res.rows.map(mapRunRow));
  }

  async upsertProposal(input: UpsertActionProposalInput) {
    const inserted = await this.db.query<AgentProposalRow>(
      `INSERT INTO agent_action_proposal (
         id, workspace_id, run_id, agent_id, template_id, proposal_kind, target_entity_type,
         target_entity_id, title, rationale, payload_json, idempotency_key, status, version, created_by
       ) VALUES (
         $1::uuid, $2, $3::uuid, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, $12, 'pending_review', 1, $13
       ) ON CONFLICT (workspace_id, idempotency_key) DO NOTHING
       RETURNING *`,
      [
        randomUUID(), input.workspaceId, input.runId, input.agentId, input.templateId, input.proposalKind,
        input.targetEntityType, input.targetEntityId, input.title, input.rationale,
        JSON.stringify(input.payloadJson ?? {}), input.idempotencyKey, input.createdBy,
      ],
    );
    if (inserted.rows[0]) return Object.freeze({ proposal: mapProposalRow(inserted.rows[0]), created: true });
    const existing = await this.db.query<AgentProposalRow>(
      'SELECT * FROM agent_action_proposal WHERE workspace_id = $1 AND idempotency_key = $2 LIMIT 1',
      [input.workspaceId, input.idempotencyKey],
    );
    return Object.freeze({ proposal: mapProposalRow(existing.rows[0]), created: false });
  }

  async getProposal(workspaceId: string, proposalId: string) {
    if (!UUID_RE.test(proposalId)) return null;
    const res = await this.db.query<AgentProposalRow>(
      'SELECT * FROM agent_action_proposal WHERE workspace_id = $1 AND id = $2::uuid LIMIT 1',
      [workspaceId, proposalId],
    );
    return res.rows[0] ? mapProposalRow(res.rows[0]) : null;
  }

  async listProposals(workspaceId: string, options?: { readonly status?: AgentProposalStatus; readonly limit?: number }) {
    const limit = clampLimit(options?.limit, 50);
    const res = options?.status
      ? await this.db.query<AgentProposalRow>(
          'SELECT * FROM agent_action_proposal WHERE workspace_id = $1 AND status = $2 ORDER BY created_at DESC, id DESC LIMIT $3',
          [workspaceId, options.status, limit],
        )
      : await this.db.query<AgentProposalRow>(
          'SELECT * FROM agent_action_proposal WHERE workspace_id = $1 ORDER BY created_at DESC, id DESC LIMIT $2',
          [workspaceId, limit],
        );
    return Object.freeze(res.rows.map(mapProposalRow));
  }

  async reviewProposal(input: ReviewActionProposalInput): Promise<AgentActionProposalRecord> {
    if (!UUID_RE.test(input.proposalId)) throw new DurableAgentRuntimeError('NOT_FOUND', 404, 'Agent proposal not found');
    return this.db.withTransaction(async (tx) => {
      const updated = await tx.query<AgentProposalRow>(
        `UPDATE agent_action_proposal
            SET status = $4, version = version + 1, reviewed_by = $5,
                reviewed_at = now(), review_note = $6, updated_at = now()
          WHERE workspace_id = $1 AND id = $2::uuid AND version = $3 AND status = 'pending_review'
         RETURNING *`,
        [input.workspaceId, input.proposalId, input.expectedVersion, input.nextStatus, input.actorUserId, input.reviewNote],
      );
      if (!updated.rows[0]) {
        await throwProposalUpdateConflict(tx, input.workspaceId, input.proposalId, 'pending_review', 'Proposal is no longer pending review');
      }
      let row = updated.rows[0];
      if (input.nextStatus === 'approved') {
        const hash = stableSha256({ title: String(row.title), rationale: String(row.rationale), payload: row.payload_json ?? {} });
        const sealed = await tx.query<AgentProposalRow>(
          `UPDATE agent_action_proposal
              SET payload_sha256 = $3, approved_payload_sha256 = $3
            WHERE workspace_id = $1 AND id = $2::uuid
           RETURNING *`,
          [input.workspaceId, input.proposalId, hash],
        );
        if (sealed.rows[0]) row = sealed.rows[0];
      }
      const proposal = mapProposalRow(row);
      await insertProposalAudit(
        tx, input.workspaceId, proposal.id, input.actorUserId, 'agent_proposal_reviewed',
        { status: 'pending_review', version: input.expectedVersion },
        { status: proposal.status, version: proposal.version, reviewedBy: proposal.reviewedBy, reviewNote: proposal.reviewNote },
        input.reviewNote ?? `Proposal ${proposal.status}`,
      );
      return proposal;
    });
  }

  async markProposalExecuted(input: MarkProposalExecutedInput): Promise<AgentActionProposalRecord> {
    if (!UUID_RE.test(input.proposalId) || !UUID_RE.test(input.workItemId)) {
      throw new DurableAgentRuntimeError('NOT_FOUND', 404, 'Agent proposal not found');
    }
    return this.db.withTransaction(async (tx) => {
      const updated = await tx.query<AgentProposalRow>(
        `UPDATE agent_action_proposal
            SET status = 'executed', version = version + 1, executed_work_item_id = $4::uuid, updated_at = now()
          WHERE workspace_id = $1 AND id = $2::uuid AND version = $3 AND status = 'approved'
         RETURNING *`,
        [input.workspaceId, input.proposalId, input.expectedVersion, input.workItemId],
      );
      if (!updated.rows[0]) {
        await throwProposalUpdateConflict(tx, input.workspaceId, input.proposalId, 'approved', 'Proposal must be approved before execution');
      }
      const proposal = mapProposalRow(updated.rows[0]);
      await insertProposalAudit(
        tx, input.workspaceId, proposal.id, input.actorUserId, 'agent_proposal_executed',
        { status: 'approved', version: input.expectedVersion },
        { status: proposal.status, version: proposal.version, executedWorkItemId: proposal.executedWorkItemId },
        'Approved agent proposal executed as PilotWorkItem',
      );
      return proposal;
    });
  }
}

/** In-memory durable-compatible store for unit tests and DB-less local development. */
export class InMemoryDurableAgentRuntimeStore implements DurableAgentRuntimeStore {
  private readonly runs = new Map<string, AgentRunRecord>();
  private readonly steps = new Map<string, AgentStepRecord[]>();
  private readonly proposals = new Map<string, AgentActionProposalRecord>();
  private readonly idempotencyIdx = new Map<string, string>();
  private seq = 0;

  constructor(private readonly clock: () => Date = () => new Date()) {}

  private nextIso(): string {
    this.seq += 1;
    return new Date(this.clock().getTime() + this.seq).toISOString();
  }

  private requireProposalForTransition(
    workspaceId: string, proposalId: string, expectedStatus: AgentProposalStatus, expectedVersion: number, msg: string,
  ): AgentActionProposalRecord {
    const existing = this.proposals.get(proposalId);
    if (!existing || existing.workspaceId !== workspaceId) {
      throw new DurableAgentRuntimeError('NOT_FOUND', 404, 'Agent proposal not found');
    }
    if (existing.status !== expectedStatus) throw new DurableAgentRuntimeError('INVALID_STATE_TRANSITION', 409, msg);
    if (existing.version !== expectedVersion) throw new DurableAgentRuntimeError('VERSION_CONFLICT', 409, 'Proposal version conflict');
    return existing;
  }

  async createRun(input: CreateAgentRunInput): Promise<AgentRunRecord> {
    const nowIso = this.nextIso();
    const record: AgentRunRecord = Object.freeze({
      id: randomUUID(), workspaceId: input.workspaceId, agentId: input.agentId, agentVersion: input.agentVersion,
      triggerKind: input.triggerKind, status: 'running', generationMode: input.generationMode,
      actorUserId: input.actorUserId, actorRole: input.actorRole,
      inputSummary: Object.freeze({ ...input.inputSummary }), outputJson: null, toolsInvoked: Object.freeze([]),
      stepCount: 0, budgetTokensMax: Math.max(0, Math.floor(input.budgetTokensMax)),
      timeoutMs: Math.max(100, Math.min(120_000, Math.floor(input.timeoutMs))),
      errorCode: null, startedAt: nowIso, completedAt: null, createdAt: nowIso,
    });
    this.runs.set(record.id, record);
    this.steps.set(record.id, []);
    return record;
  }

  async completeRun(input: CompleteAgentRunInput): Promise<AgentRunRecord> {
    const existing = this.runs.get(input.runId);
    if (!existing || existing.workspaceId !== input.workspaceId) throw new DurableAgentRuntimeError('NOT_FOUND', 404, 'Agent run not found');
    const updated: AgentRunRecord = Object.freeze({
      ...existing, status: input.status, outputJson: input.outputJson ? Object.freeze({ ...input.outputJson }) : null,
      toolsInvoked: Object.freeze([...input.toolsInvoked]), stepCount: Math.max(0, Math.floor(input.stepCount)),
      errorCode: input.errorCode ?? null, completedAt: this.nextIso(),
    });
    this.runs.set(updated.id, updated);
    return updated;
  }

  async appendStep(input: AppendAgentStepInput): Promise<AgentStepRecord> {
    const run = this.runs.get(input.runId);
    if (!run || run.workspaceId !== input.workspaceId) throw new DurableAgentRuntimeError('NOT_FOUND', 404, 'Agent run not found');
    const step: AgentStepRecord = Object.freeze({
      id: randomUUID(), workspaceId: input.workspaceId, runId: input.runId,
      stepIndex: Math.max(1, Math.floor(input.stepIndex)), stepKind: input.stepKind,
      toolId: input.toolId ?? null, status: input.status,
      provenanceJson: Object.freeze({ ...input.provenanceJson }),
      durationMs: Math.max(0, Math.floor(input.durationMs)), createdAt: this.nextIso(),
    });
    const list = this.steps.get(input.runId) ?? [];
    list.push(step);
    this.steps.set(input.runId, list);
    return step;
  }

  async getRun(workspaceId: string, runId: string) {
    const run = this.runs.get(runId);
    if (!run || run.workspaceId !== workspaceId) return null;
    return Object.freeze({ run, steps: Object.freeze([...(this.steps.get(runId) ?? [])].sort((a, b) => a.stepIndex - b.stepIndex)) });
  }

  async listRuns(workspaceId: string, options?: { readonly agentId?: DurableAgentId; readonly limit?: number }) {
    return Object.freeze(
      [...this.runs.values()]
        .filter((r) => r.workspaceId === workspaceId && (!options?.agentId || r.agentId === options.agentId))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))
        .slice(0, clampLimit(options?.limit, 25)),
    );
  }

  async upsertProposal(input: UpsertActionProposalInput) {
    const key = `${input.workspaceId}\u0000${input.idempotencyKey}`;
    const existingId = this.idempotencyIdx.get(key);
    if (existingId && this.proposals.has(existingId)) {
      return Object.freeze({ proposal: this.proposals.get(existingId)!, created: false });
    }
    const nowIso = this.nextIso();
    const record: AgentActionProposalRecord = Object.freeze({
      id: randomUUID(), workspaceId: input.workspaceId, runId: input.runId, agentId: input.agentId,
      templateId: input.templateId, proposalKind: input.proposalKind,
      executionSupport: resolveProposalExecutionSupport(input.proposalKind),
      targetEntityType: input.targetEntityType,
      targetEntityId: input.targetEntityId, title: input.title, rationale: input.rationale,
      payloadJson: Object.freeze({ ...input.payloadJson }), idempotencyKey: input.idempotencyKey,
      status: 'pending_review', version: 1, reviewedBy: null, reviewedAt: null, reviewNote: null,
      executedWorkItemId: null, createdBy: input.createdBy, createdAt: nowIso, updatedAt: nowIso,
    });
    this.proposals.set(record.id, record);
    this.idempotencyIdx.set(key, record.id);
    return Object.freeze({ proposal: record, created: true });
  }

  async getProposal(workspaceId: string, proposalId: string) {
    const r = this.proposals.get(proposalId);
    return r && r.workspaceId === workspaceId ? r : null;
  }

  async listProposals(workspaceId: string, options?: { readonly status?: AgentProposalStatus; readonly limit?: number }) {
    return Object.freeze(
      [...this.proposals.values()]
        .filter((p) => p.workspaceId === workspaceId && (!options?.status || p.status === options.status))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))
        .slice(0, clampLimit(options?.limit, 50)),
    );
  }

  async reviewProposal(input: ReviewActionProposalInput): Promise<AgentActionProposalRecord> {
    const existing = this.requireProposalForTransition(
      input.workspaceId, input.proposalId, 'pending_review', input.expectedVersion, 'Proposal is no longer pending review',
    );
    const nowIso = this.nextIso();
    const updated: AgentActionProposalRecord = Object.freeze({
      ...existing, status: input.nextStatus, version: existing.version + 1,
      reviewedBy: input.actorUserId, reviewedAt: nowIso, reviewNote: input.reviewNote, updatedAt: nowIso,
    });
    this.proposals.set(updated.id, updated);
    return updated;
  }

  async markProposalExecuted(input: MarkProposalExecutedInput): Promise<AgentActionProposalRecord> {
    const existing = this.requireProposalForTransition(
      input.workspaceId, input.proposalId, 'approved', input.expectedVersion, 'Proposal must be approved before execution',
    );
    const updated: AgentActionProposalRecord = Object.freeze({
      ...existing, status: 'executed', version: existing.version + 1,
      executedWorkItemId: input.workItemId, updatedAt: this.nextIso(),
    });
    this.proposals.set(updated.id, updated);
    return updated;
  }
}
