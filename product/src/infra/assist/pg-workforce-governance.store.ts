import { createHash, randomUUID } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import { DurableAgentRuntimeError } from '../../ports/durable-agent-runtime';
import type {
  AgentScheduleStateView,
  DispatchedProposalReceiptResult,
  EditedProposalIntegrityResult,
  WorkforceGovernanceStorePort,
} from '../../ports/wave-c-workforce-governance';
import { PostgresService } from '../postgres/postgres.service';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

export function stableSha256(obj: unknown): string {
  const canonical = JSON.stringify(obj, (_, v) => {
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      return Object.fromEntries(Object.keys(v as Record<string, unknown>).sort().map((k) => [k, (v as Record<string, unknown>)[k]]));
    }
    return v;
  });
  return createHash('sha256').update(canonical ?? 'null', 'utf8').digest('hex');
}

/**
 * W08-01 & W08-06 Durable Workforce Schedule/Pause & Approval Inbox Integrity Store (migrations 093 & 095).
 */
export class PgWorkforceGovernanceStore implements WorkforceGovernanceStorePort {
  constructor(private readonly db: PostgresService) {}

  async listAgentSchedules(workspaceId: string): Promise<readonly AgentScheduleStateView[]> {
    const res = await this.db.query<Record<string, unknown>>(
      `SELECT workspace_id, agent_id, paused, schedule_cron, updated_by, updated_at
         FROM agent_schedule_state WHERE workspace_id = $1 ORDER BY agent_id ASC`,
      [workspaceId],
    );
    return Object.freeze(res.rows.map((r) => Object.freeze({
      workspaceId: String(r.workspace_id),
      agentId: String(r.agent_id),
      paused: Boolean(r.paused),
      scheduleCron: typeof r.schedule_cron === 'string' ? r.schedule_cron : null,
      updatedBy: String(r.updated_by),
      updatedAt: new Date(String(r.updated_at)).toISOString(),
    })));
  }

  async upsertAgentSchedule(
    actor: AuthContext,
    agentId: string,
    input: { readonly paused: boolean; readonly scheduleCron?: string | null },
  ): Promise<AgentScheduleStateView> {
    const res = await this.db.query<Record<string, unknown>>(
      `INSERT INTO agent_schedule_state (workspace_id, agent_id, paused, schedule_cron, updated_by, updated_at)
       VALUES ($1, $2, $3, $4, $5, now())
       ON CONFLICT (workspace_id, agent_id) DO UPDATE
          SET paused = EXCLUDED.paused, schedule_cron = EXCLUDED.schedule_cron,
              updated_by = EXCLUDED.updated_by, updated_at = now()
       RETURNING workspace_id, agent_id, paused, schedule_cron, updated_by, updated_at`,
      [actor.workspaceId, agentId, input.paused, input.scheduleCron ?? null, actor.userId],
    );
    const r = res.rows[0]!;
    return Object.freeze({
      workspaceId: String(r.workspace_id),
      agentId: String(r.agent_id),
      paused: Boolean(r.paused),
      scheduleCron: typeof r.schedule_cron === 'string' ? r.schedule_cron : null,
      updatedBy: String(r.updated_by),
      updatedAt: new Date(String(r.updated_at)).toISOString(),
    });
  }

  async isAgentPaused(workspaceId: string, agentId: string): Promise<boolean> {
    const res = await this.db.query<{ paused: boolean }>(
      `SELECT paused FROM agent_schedule_state WHERE workspace_id = $1 AND agent_id = $2 LIMIT 1`,
      [workspaceId, agentId],
    );
    return Boolean(res.rows[0]?.paused);
  }

  async editProposalAndInvalidateApproval(
    actor: AuthContext,
    proposalId: string,
    input: {
      readonly expectedVersion: number;
      readonly title?: string;
      readonly rationale?: string;
      readonly payloadJson?: Readonly<Record<string, unknown>>;
      readonly expiresAt?: string | null;
    },
  ): Promise<EditedProposalIntegrityResult> {
    if (!UUID_RE.test(proposalId)) throw new DurableAgentRuntimeError('NOT_FOUND', 404, 'Proposal not found');
    return this.db.withTransaction(async (tx) => {
      const cur = (await tx.query<Record<string, unknown>>(
        `SELECT * FROM agent_action_proposal WHERE workspace_id = $1 AND id = $2::uuid FOR UPDATE`,
        [actor.workspaceId, proposalId],
      )).rows[0];
      if (!cur) throw new DurableAgentRuntimeError('NOT_FOUND', 404, 'Proposal not found');
      if (Number(cur.version) !== input.expectedVersion) {
        throw new DurableAgentRuntimeError('VERSION_CONFLICT', 409, 'Proposal version mismatch');
      }
      if (cur.status === 'executed' || cur.status === 'rejected' || cur.status === 'cancelled') {
        throw new DurableAgentRuntimeError('INVALID_STATE_TRANSITION', 409, `Cannot edit ${String(cur.status)} proposal`);
      }
      const nextTitle = typeof input.title === 'string' && input.title.trim() ? input.title.trim().slice(0, 240) : String(cur.title);
      const nextRationale = typeof input.rationale === 'string' && input.rationale.trim() ? input.rationale.trim().slice(0, 1000) : String(cur.rationale);
      const nextPayload = input.payloadJson ? { ...input.payloadJson } : ((cur.payload_json ?? {}) as Record<string, unknown>);
      const nextHash = stableSha256({ title: nextTitle, rationale: nextRationale, payload: nextPayload });
      const approvalInvalidated = cur.status === 'approved';
      const updated = (await tx.query<Record<string, unknown>>(
        `UPDATE agent_action_proposal
            SET title = $3, rationale = $4, payload_json = $5::jsonb,
                payload_sha256 = $6, approved_payload_sha256 = NULL,
                status = 'pending_review', reviewed_by = NULL, reviewed_at = NULL,
                expires_at = COALESCE($7::timestamptz, expires_at),
                version = version + 1, updated_at = now()
          WHERE workspace_id = $1 AND id = $2::uuid
         RETURNING id, status, version, payload_sha256`,
        [actor.workspaceId, proposalId, nextTitle, nextRationale, JSON.stringify(nextPayload), nextHash, input.expiresAt ?? null],
      )).rows[0]!;
      await tx.query(
        `INSERT INTO audit_record (id, workspace_id, event_type, entity_type, entity_id, actor, previous_value, new_value, reason)
         VALUES ($1::uuid, $2, 'agent_proposal_edited', 'agent_action_proposal', $3, $4, $5::jsonb, $6::jsonb, $7)`,
        [
          randomUUID(), actor.workspaceId, proposalId, actor.userId,
          JSON.stringify({ status: cur.status, version: Number(cur.version) }),
          JSON.stringify({ status: 'pending_review', version: Number(updated.version), payloadSha256: nextHash, approvalInvalidated }),
          approvalInvalidated ? 'Proposal edited; prior approval invalidated (W08-06)' : 'Proposal edited prior to approval',
        ],
      );
      return Object.freeze({
        proposalId: String(updated.id),
        status: String(updated.status),
        version: Number(updated.version),
        payloadSha256: String(updated.payload_sha256),
        approvalInvalidated,
      });
    });
  }

  async sealApprovedPayloadHash(
    workspaceId: string,
    proposalId: string,
    expiresAt?: string | null,
  ): Promise<{ readonly payloadSha256: string }> {
    const cur = (await this.db.query<Record<string, unknown>>(
      `SELECT title, rationale, payload_json FROM agent_action_proposal WHERE workspace_id = $1 AND id = $2::uuid`,
      [workspaceId, proposalId],
    )).rows[0];
    if (!cur) throw new DurableAgentRuntimeError('NOT_FOUND', 404, 'Proposal not found');
    const hash = stableSha256({ title: String(cur.title), rationale: String(cur.rationale), payload: cur.payload_json ?? {} });
    await this.db.query(
      `UPDATE agent_action_proposal
          SET payload_sha256 = $3, approved_payload_sha256 = $3,
              expires_at = COALESCE($4::timestamptz, expires_at), updated_at = now()
        WHERE workspace_id = $1 AND id = $2::uuid`,
      [workspaceId, proposalId, hash, expiresAt ?? null],
    );
    return { payloadSha256: hash };
  }

  async dispatchGovernedProposal(
    actor: AuthContext,
    proposalId: string,
    input: { readonly expectedVersion: number; readonly idempotencyKey: string; readonly killSwitchActive: boolean },
  ): Promise<DispatchedProposalReceiptResult> {
    if (!UUID_RE.test(proposalId)) throw new DurableAgentRuntimeError('NOT_FOUND', 404, 'Proposal not found');
    if (input.killSwitchActive) {
      throw new DurableAgentRuntimeError('KILL_SWITCH_ACTIVE', 409, 'Unified kill switch is active; proposal dispatch blocked');
    }
    return this.db.withTransaction(async (tx) => {
      const replay = (await tx.query<Record<string, unknown>>(
        `SELECT * FROM agent_action_proposal WHERE workspace_id = $1 AND dispatch_idempotency_key = $2 LIMIT 1`,
        [actor.workspaceId, input.idempotencyKey],
      )).rows[0];
      if (replay && String(replay.id) === proposalId && replay.status === 'executed') {
        return Object.freeze({
          proposalId,
          proposalKind: String(replay.proposal_kind),
          status: 'executed' as const,
          version: Number(replay.version),
          idempotentReplay: true,
          payloadSha256: String(replay.payload_sha256 ?? ''),
          receipt: Object.freeze((replay.dispatched_receipt_json ?? {}) as Record<string, unknown>),
        });
      }

      const cur = (await tx.query<Record<string, unknown>>(
        `SELECT * FROM agent_action_proposal WHERE workspace_id = $1 AND id = $2::uuid FOR UPDATE`,
        [actor.workspaceId, proposalId],
      )).rows[0];
      if (!cur) throw new DurableAgentRuntimeError('NOT_FOUND', 404, 'Proposal not found');
      if (cur.status !== 'approved') {
        throw new DurableAgentRuntimeError('INVALID_STATE_TRANSITION', 409, `Proposal must be approved before dispatch (current: ${String(cur.status)})`);
      }
      if (Number(cur.version) !== input.expectedVersion) {
        throw new DurableAgentRuntimeError('VERSION_CONFLICT', 409, 'Proposal version mismatch');
      }
      if (cur.expires_at && new Date(String(cur.expires_at)).getTime() <= Date.now()) {
        throw new DurableAgentRuntimeError('INVALID_STATE_TRANSITION', 409, 'PROPOSAL_EXPIRED');
      }
      const computedHash = stableSha256({ title: String(cur.title), rationale: String(cur.rationale), payload: cur.payload_json ?? {} });
      if (cur.approved_payload_sha256 && String(cur.approved_payload_sha256) !== computedHash) {
        throw new DurableAgentRuntimeError('INVALID_STATE_TRANSITION', 409, 'APPROVAL_PAYLOAD_DRIFT');
      }
      const receipt: Record<string, unknown> = {
        dispatchedAt: new Date().toISOString(),
        dispatchedBy: actor.userId,
        proposalKind: String(cur.proposal_kind),
        targetEntityType: String(cur.target_entity_type),
        targetEntityId: String(cur.target_entity_id),
        executionBoundary: 'internal_governed_only',
        externalPlatformMutated: false,
      };
      const updated = (await tx.query<Record<string, unknown>>(
        `UPDATE agent_action_proposal
            SET status = 'executed', version = version + 1,
                payload_sha256 = $3, approved_payload_sha256 = COALESCE(approved_payload_sha256, $3),
                dispatch_idempotency_key = $4, dispatched_receipt_json = $5::jsonb, updated_at = now()
          WHERE workspace_id = $1 AND id = $2::uuid
         RETURNING *`,
        [actor.workspaceId, proposalId, computedHash, input.idempotencyKey, JSON.stringify(receipt)],
      )).rows[0]!;
      await tx.query(
        `INSERT INTO audit_record (id, workspace_id, event_type, entity_type, entity_id, actor, previous_value, new_value, reason)
         VALUES ($1::uuid, $2, 'agent_proposal_dispatched', 'agent_action_proposal', $3, $4, $5::jsonb, $6::jsonb, $7)`,
        [
          randomUUID(), actor.workspaceId, proposalId, actor.userId,
          JSON.stringify({ status: 'approved', version: Number(cur.version) }),
          JSON.stringify({ status: 'executed', version: Number(updated.version), payloadSha256: computedHash, idempotencyKey: input.idempotencyKey }),
          'Approved proposal dispatched via governed internal boundary (W08-06)',
        ],
      );
      return Object.freeze({
        proposalId,
        proposalKind: String(updated.proposal_kind),
        status: 'executed' as const,
        version: Number(updated.version),
        idempotentReplay: false,
        payloadSha256: computedHash,
        receipt: Object.freeze(receipt),
      });
    });
  }
}
