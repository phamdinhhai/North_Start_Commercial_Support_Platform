import type { LeadId } from '../../domain/lead/lead';
import type {
  DistributionAuditEntry,
  DistributionPolicy,
  DistributionProposal,
} from '../../domain/distribution/distribution.types';
import type {
  DistributionAuditWrite,
  DistributionCapacityState,
  DistributionPersistenceStore,
  DistributionProposalListQuery,
  DistributionProposalRecord,
  DistributionTransaction,
  ReserveCapacityResult,
} from '../../ports/distribution';
import type { PostgresService, SqlExecutor } from '../postgres/postgres.service';
import {
  appendAuditWith,
  listActivePoliciesWith,
  mapAuditRow,
  mapPolicyRow,
  mapProposalRow,
  PROPOSAL_SELECT_COLUMNS,
  toIso,
  toJsonbDigest,
  type AuditRow,
  type PolicyRevisionRow,
  type ProposalRow,
} from './pg-distribution.mappers';

class PgDistributionTransaction implements DistributionTransaction {
  constructor(private readonly tx: SqlExecutor) {}

  async lockIdempotencyScope(workspaceId: string, idempotencyKey: string): Promise<void> {
    await this.tx.query('SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))', [
      `dist-idem:${workspaceId}`,
      idempotencyKey,
    ]);
  }

  async lockLeadProposalScope(workspaceId: string, leadId: LeadId): Promise<void> {
    await this.tx.query('SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))', [
      `dist-lead:${workspaceId}`,
      leadId,
    ]);
  }

  async findProposalById(workspaceId: string, proposalId: string): Promise<DistributionProposal | null> {
    const res = await this.tx.query<ProposalRow>(
      `SELECT ${PROPOSAL_SELECT_COLUMNS} FROM distribution_proposal WHERE workspace_id = $1 AND proposal_id = $2`,
      [workspaceId, proposalId],
    );
    return res.rows.length > 0 ? mapProposalRow(res.rows[0]) : null;
  }

  async findProposalByIdempotencyKey(
    workspaceId: string,
    idempotencyKey: string,
  ): Promise<DistributionProposalRecord | null> {
    const res = await this.tx.query<ProposalRow>(
      `SELECT ${PROPOSAL_SELECT_COLUMNS} FROM distribution_proposal WHERE workspace_id = $1 AND idempotency_key = $2`,
      [workspaceId, idempotencyKey],
    );
    if (res.rows.length === 0) return null;
    const proposal = mapProposalRow(res.rows[0]);
    return {
      idempotencyKey: proposal.idempotencyKey,
      workspaceId: proposal.workspaceId,
      requestDigest: proposal.requestDigest,
      proposal,
    };
  }

  async findActiveProposalByLead(workspaceId: string, leadId: LeadId): Promise<DistributionProposal | null> {
    const res = await this.tx.query<ProposalRow>(
      `SELECT ${PROPOSAL_SELECT_COLUMNS}
         FROM distribution_proposal
        WHERE workspace_id = $1 AND lead_id = $2 AND status = 'proposed'
        FOR UPDATE`,
      [workspaceId, leadId],
    );
    return res.rows.length > 0 ? mapProposalRow(res.rows[0]) : null;
  }

  async listActivePolicies(workspaceId: string): Promise<readonly DistributionPolicy[]> {
    return listActivePoliciesWith(this.tx, workspaceId);
  }

  async getCapacityForUpdate(
    workspaceId: string,
    bucketKey: string,
    dayKey: string,
  ): Promise<DistributionCapacityState> {
    await this.tx.query(
      `INSERT INTO distribution_capacity_bucket (workspace_id, bucket_key, day_key, reserved_count)
       VALUES ($1, $2, $3, 0)
       ON CONFLICT (workspace_id, bucket_key) DO NOTHING`,
      [workspaceId, bucketKey, dayKey],
    );
    const res = await this.tx.query<{ bucket_key: string; day_key: string; reserved_count: number }>(
      `SELECT bucket_key, day_key, reserved_count
         FROM distribution_capacity_bucket
        WHERE workspace_id = $1 AND bucket_key = $2
        FOR UPDATE`,
      [workspaceId, bucketKey],
    );
    const row = res.rows[0];
    return { bucketKey: row.bucket_key, dayKey: row.day_key, reservedCount: row.reserved_count };
  }

  async tryReserveCapacity(input: {
    readonly workspaceId: string;
    readonly bucketKey: string;
    readonly dayKey: string;
    readonly limit: number;
    readonly actorUserId: string;
    readonly proposalId: string;
    readonly leadId: LeadId;
  }): Promise<ReserveCapacityResult> {
    const state = await this.getCapacityForUpdate(input.workspaceId, input.bucketKey, input.dayKey);
    if (state.reservedCount >= input.limit) {
      return { reserved: false, reservedCount: state.reservedCount };
    }
    const updated = await this.tx.query<{ reserved_count: number }>(
      `UPDATE distribution_capacity_bucket
          SET reserved_count = reserved_count + 1,
              updated_at = transaction_timestamp()
        WHERE workspace_id = $1 AND bucket_key = $2 AND reserved_count < $3
        RETURNING reserved_count`,
      [input.workspaceId, input.bucketKey, input.limit],
    );
    if (updated.rows.length === 0) {
      return { reserved: false, reservedCount: state.reservedCount };
    }
    const nextCount = updated.rows[0].reserved_count;
    await this.appendAudit({
      workspaceId: input.workspaceId,
      proposalId: input.proposalId,
      leadId: input.leadId,
      eventType: 'CAPACITY_RESERVED',
      actorUserId: input.actorUserId,
      details: { bucketKey: input.bucketKey, dayKey: input.dayKey, reservedCount: nextCount, limit: input.limit },
    });
    return { reserved: true, reservedCount: nextCount };
  }

  async releaseCapacity(input: {
    readonly workspaceId: string;
    readonly bucketKey: string;
    readonly actorUserId: string;
    readonly proposalId: string;
    readonly leadId: LeadId;
    readonly reason: string;
  }): Promise<number> {
    const res = await this.tx.query<{ reserved_count: number }>(
      `UPDATE distribution_capacity_bucket
          SET reserved_count = GREATEST(0, reserved_count - 1),
              updated_at = transaction_timestamp()
        WHERE workspace_id = $1 AND bucket_key = $2
        RETURNING reserved_count`,
      [input.workspaceId, input.bucketKey],
    );
    const nextCount = res.rows[0]?.reserved_count ?? 0;
    await this.appendAudit({
      workspaceId: input.workspaceId,
      proposalId: input.proposalId,
      leadId: input.leadId,
      eventType: 'CAPACITY_RELEASED',
      actorUserId: input.actorUserId,
      details: { bucketKey: input.bucketKey, reservedCount: nextCount, reason: input.reason },
    });
    return nextCount;
  }

  async getLastAssignedAt(workspaceId: string, userId: string): Promise<string | null> {
    const res = await this.tx.query<{ created_at: Date | string }>(
      `SELECT created_at FROM distribution_proposal
        WHERE workspace_id = $1 AND proposed_recipient_user_id = $2
        ORDER BY created_at DESC LIMIT 1`,
      [workspaceId, userId],
    );
    return res.rows.length > 0 ? toIso(res.rows[0].created_at) : null;
  }

  async getActiveProposalCount(workspaceId: string, userId: string): Promise<number> {
    const res = await this.tx.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM distribution_proposal
        WHERE workspace_id = $1 AND proposed_recipient_user_id = $2 AND status = 'proposed'`,
      [workspaceId, userId],
    );
    return Number(res.rows[0]?.count ?? 0);
  }

  async insertProposal(record: DistributionProposalRecord): Promise<void> {
    const p = record.proposal;
    if (!p.expiresAt) throw new Error('distribution_proposal_missing_expires_at');
    const digestJson = toJsonbDigest(record.requestDigest);
    await this.tx.query(
      `INSERT INTO distribution_proposal (
         proposal_id, workspace_id, idempotency_key, request_digest, lead_id,
         proposed_recipient_user_id, proposed_by_actor_id, policy_id, policy_revision,
         bucket_key, day_key, status, status_reason, requires_recipient_acceptance,
         ownership_mutated, lead_state_mutated, fairness_disclosure,
         created_at, expires_at, resolved_at
       ) VALUES (
         $1, $2, $3, $4::jsonb, $5, $6, $7, $8, $9,
         $10, $11, $12, $13, true, false, false, $14::jsonb,
         $15::timestamptz, $16::timestamptz, $17::timestamptz
       )`,
      [
        p.proposalId, p.workspaceId, p.idempotencyKey, JSON.stringify(digestJson), p.leadId,
        p.proposedRecipientUserId, p.proposedByActorId, p.policyId, p.policyRevision,
        p.bucketKey, p.dayKey, p.status, p.statusReason ?? null, JSON.stringify(p.fairnessDisclosure),
        p.createdAt, p.expiresAt, p.resolvedAt ?? null,
      ],
    );
  }

  async transitionProposalStatus(input: {
    readonly workspaceId: string;
    readonly proposalId: string;
    readonly nextStatus: 'expired' | 'stale';
    readonly reason: string;
    readonly resolvedAt: Date;
  }): Promise<DistributionProposal | null> {
    const res = await this.tx.query<ProposalRow>(
      `UPDATE distribution_proposal
          SET status = $3, status_reason = $4, resolved_at = $5::timestamptz
        WHERE workspace_id = $1 AND proposal_id = $2 AND status = 'proposed'
        RETURNING ${PROPOSAL_SELECT_COLUMNS}`,
      [input.workspaceId, input.proposalId, input.nextStatus, input.reason, input.resolvedAt.toISOString()],
    );
    return res.rows.length > 0 ? mapProposalRow(res.rows[0]) : null;
  }

  async appendAudit(entry: DistributionAuditWrite): Promise<void> {
    await appendAuditWith(this.tx, entry);
  }

  async listExpiredActiveProposals(
    workspaceId: string,
    asOf: Date,
    limit: number,
  ): Promise<readonly DistributionProposal[]> {
    const bounded = Math.max(1, Math.min(limit, 500));
    const res = await this.tx.query<ProposalRow>(
      `SELECT ${PROPOSAL_SELECT_COLUMNS}
         FROM distribution_proposal
        WHERE workspace_id = $1 AND status = 'proposed' AND expires_at <= $2::timestamptz
        ORDER BY expires_at ASC, proposal_id ASC
        LIMIT $3
        FOR UPDATE SKIP LOCKED`,
      [workspaceId, asOf.toISOString(), bounded],
    );
    return res.rows.map(mapProposalRow);
  }
}

/**
 * PostgreSQL-backed persistence store for R4.16.4 proposal-only Distribution.
 * Enforces append-only policy revisions and audit history (I-05), row-level capacity locking,
 * and strict non-mutation of `lead` ownership or commercial status (DIST-POL-04 / CE-1).
 */
export class PgDistributionStore implements DistributionPersistenceStore {
  constructor(private readonly db: PostgresService) {}

  async withTransaction<T>(fn: (tx: DistributionTransaction) => Promise<T>): Promise<T> {
    return this.db.withTransaction(async (client) => fn(new PgDistributionTransaction(client)));
  }

  async recordPolicyRevision(input: {
    readonly policy: DistributionPolicy;
    readonly actorUserId: string;
  }): Promise<DistributionPolicy> {
    const { policy, actorUserId } = input;
    return this.db.withTransaction(async (tx) => {
      const inserted = await tx.query<PolicyRevisionRow>(
        `INSERT INTO distribution_policy_revision (
           workspace_id, policy_id, revision, active, priority,
           overlap_resolution, capacity_scope, fairness_strategy,
           daily_capacity_limit, eligible_roles, criteria, candidates, created_by
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::text[], $11::jsonb, $12::jsonb, $13)
         RETURNING workspace_id, policy_id, revision, active, priority,
                   overlap_resolution, capacity_scope, fairness_strategy,
                   daily_capacity_limit, eligible_roles, criteria, candidates`,
        [
          policy.workspaceId, policy.policyId, policy.revision, policy.active, policy.priority,
          policy.overlapResolution, policy.capacityScope, policy.fairnessStrategy,
          policy.dailyCapacityLimit, policy.eligibleRoles,
          JSON.stringify(policy.criteria), JSON.stringify(policy.candidates), actorUserId,
        ],
      );

      await tx.query(
        `INSERT INTO distribution_policy_active (
           workspace_id, policy_id, active_revision, active, updated_by
         ) VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (workspace_id, policy_id)
         DO UPDATE SET active_revision = EXCLUDED.active_revision,
                       active = EXCLUDED.active,
                       updated_by = EXCLUDED.updated_by,
                       updated_at = transaction_timestamp()`,
        [policy.workspaceId, policy.policyId, policy.revision, policy.active, actorUserId],
      );

      await appendAuditWith(tx, {
        workspaceId: policy.workspaceId,
        policyId: policy.policyId,
        policyRevision: policy.revision,
        eventType: 'POLICY_RECORDED',
        actorUserId,
        details: {
          active: policy.active,
          priority: policy.priority,
          overlapResolution: policy.overlapResolution,
          capacityScope: policy.capacityScope,
          fairnessStrategy: policy.fairnessStrategy,
          dailyCapacityLimit: policy.dailyCapacityLimit,
        },
      });
      return mapPolicyRow(inserted.rows[0]);
    });
  }

  async listActivePolicies(workspaceId: string): Promise<readonly DistributionPolicy[]> {
    return listActivePoliciesWith(this.db, workspaceId);
  }

  async getPolicyRevision(
    workspaceId: string,
    policyId: string,
    revision: number,
  ): Promise<DistributionPolicy | null> {
    const res = await this.db.query<PolicyRevisionRow>(
      `SELECT workspace_id, policy_id, revision, active, priority,
              overlap_resolution, capacity_scope, fairness_strategy,
              daily_capacity_limit, eligible_roles, criteria, candidates
         FROM distribution_policy_revision
        WHERE workspace_id = $1 AND policy_id = $2 AND revision = $3`,
      [workspaceId, policyId, revision],
    );
    return res.rows.length > 0 ? mapPolicyRow(res.rows[0]) : null;
  }

  async findProposalById(workspaceId: string, proposalId: string): Promise<DistributionProposal | null> {
    const res = await this.db.query<ProposalRow>(
      `SELECT ${PROPOSAL_SELECT_COLUMNS} FROM distribution_proposal WHERE workspace_id = $1 AND proposal_id = $2`,
      [workspaceId, proposalId],
    );
    return res.rows.length > 0 ? mapProposalRow(res.rows[0]) : null;
  }

  async listProposals(
    workspaceId: string,
    input: DistributionProposalListQuery,
  ): Promise<readonly DistributionProposal[]> {
    const bounded = Math.max(1, Math.min(input.limit, 101));
    const conditions = ['workspace_id = $1'];
    const params: unknown[] = [workspaceId];
    const pushParam = (value: unknown): string => {
      params.push(value);
      return `$${params.length}`;
    };

    if (input.leadId) {
      conditions.push(`lead_id = ${pushParam(input.leadId)}::uuid`);
    }
    if (input.status) {
      conditions.push(`status = ${pushParam(input.status)}`);
    }
    if (input.proposedRecipientUserId) {
      conditions.push(`proposed_recipient_user_id = ${pushParam(input.proposedRecipientUserId)}`);
    }
    if (input.after) {
      conditions.push(`proposal_id > ${pushParam(input.after)}::uuid`);
    }
    const limitParam = pushParam(bounded);

    const res = await this.db.query<ProposalRow>(
      `SELECT ${PROPOSAL_SELECT_COLUMNS}
         FROM distribution_proposal
        WHERE ${conditions.join(' AND ')}
        ORDER BY proposal_id ASC
        LIMIT ${limitParam}`,
      params,
    );
    return res.rows.map(mapProposalRow);
  }

  async listAuditForWorkspace(workspaceId: string, limit = 100): Promise<readonly DistributionAuditEntry[]> {
    const bounded = Math.max(1, Math.min(limit, 500));
    const res = await this.db.query<AuditRow>(
      `SELECT id, workspace_id, proposal_id, lead_id, policy_id, policy_revision,
              event_type, actor_user_id, idempotency_key, refusal_code, details, recorded_at
         FROM distribution_audit
        WHERE workspace_id = $1
        ORDER BY recorded_at ASC, id ASC
        LIMIT $2`,
      [workspaceId, bounded],
    );
    return res.rows.map(mapAuditRow);
  }
}
