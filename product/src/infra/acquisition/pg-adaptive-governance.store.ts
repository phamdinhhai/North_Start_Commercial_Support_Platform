import { randomUUID } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import { DurableAdaptiveError } from '../../ports/adaptive-acquisition';
import type { PostgresService, SqlExecutor } from '../postgres/postgres.service';

export type AdaptiveGrantKind = 'bounded_live_qualification' | 'operational_read';
export type AdaptiveGrantStatus = 'active' | 'revoked' | 'expired' | 'exhausted';
export type AdaptiveProposalStatus = 'proposed' | 'approved' | 'rejected' | 'dispatched' | 'completed' | 'failed';

export interface AdaptiveGrantRecord {
  readonly grantId: string;
  readonly workspaceId: string;
  readonly provider: string;
  readonly accountOrResource: string;
  readonly grantKind: AdaptiveGrantKind;
  readonly allowedOperations: readonly string[];
  readonly allowedDataCategories: readonly string[];
  readonly dateWindowStart: string;
  readonly dateWindowEnd: string;
  readonly maxRequests: number;
  readonly requestsUsed: number;
  readonly maxBytes: number;
  readonly bytesUsed: number;
  readonly startsAt: string;
  readonly expiresAt: string;
  readonly status: AdaptiveGrantStatus;
  readonly approvedBy: string;
  readonly approvedAt: string;
  readonly revokedAt: string | null;
}

export interface AdaptiveRepairProposalRecord {
  readonly proposalId: string;
  readonly workspaceId: string;
  readonly routeId: string;
  readonly provider: string;
  readonly objectType: string;
  readonly requestedScope: Readonly<Record<string, unknown>>;
  readonly evidenceSummary: string;
  readonly riskLevel: 'low' | 'medium' | 'high';
  readonly status: AdaptiveProposalStatus;
  readonly proposedBy: string;
  readonly approvedBy: string | null;
  readonly approvedAt: string | null;
  readonly dispatchedJobId: string | null;
  readonly reconciliationSummary: Readonly<Record<string, unknown>> | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface LiveDispatchCheckInput {
  readonly workspaceId: string;
  readonly provider: string;
  readonly accountOrResource: string;
  readonly connectionId: string | null;
  readonly grantRef: string | null;
  readonly routeQualificationState: string;
  readonly operation: string;
  readonly dataCategory: string;
  readonly partitionStart?: string | null;
  readonly partitionEnd?: string | null;
  readonly reserveRequests?: number;
  readonly reserveBytes?: number;
}

export type DispatchAuthorityOutcome =
  | {
      readonly ok: true;
      readonly grantId: string | null;
      readonly grantKind: AdaptiveGrantKind | null;
      readonly remainingRequests?: number;
      readonly remainingBytes?: number;
    }
  | { readonly ok: false; readonly code: string; readonly reason: string };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const iso = (v: Date | string | null): string | null => (v === null ? null : new Date(v).toISOString());

interface GrantRow {
  grant_id: string; workspace_id: string; provider: string; account_or_resource: string;
  grant_kind: AdaptiveGrantKind; allowed_operations: string[]; allowed_data_categories: string[];
  date_window_start: string; date_window_end: string; max_requests: number; requests_used: number;
  max_bytes: string | number; bytes_used: string | number; starts_at: Date | string; expires_at: Date | string;
  status: AdaptiveGrantStatus; approved_by: string; approved_at: Date | string; revoked_at: Date | string | null;
}

interface ProposalRow {
  proposal_id: string; workspace_id: string; route_id: string; provider: string; object_type: string;
  requested_scope: Record<string, unknown>; evidence_summary: string; risk_level: 'low' | 'medium' | 'high';
  status: AdaptiveProposalStatus; proposed_by: string; approved_by: string | null;
  approved_at: Date | string | null; dispatched_job_id: string | null;
  reconciliation_summary: Record<string, unknown> | null;
  created_at: Date | string; updated_at: Date | string;
}

function mapGrant(r: GrantRow): AdaptiveGrantRecord {
  return Object.freeze({
    grantId: r.grant_id, workspaceId: r.workspace_id, provider: r.provider,
    accountOrResource: r.account_or_resource, grantKind: r.grant_kind,
    allowedOperations: Object.freeze([...r.allowed_operations]),
    allowedDataCategories: Object.freeze([...r.allowed_data_categories]),
    dateWindowStart: r.date_window_start, dateWindowEnd: r.date_window_end,
    maxRequests: Number(r.max_requests), requestsUsed: Number(r.requests_used),
    maxBytes: Number(r.max_bytes), bytesUsed: Number(r.bytes_used),
    startsAt: iso(r.starts_at)!, expiresAt: iso(r.expires_at)!, status: r.status,
    approvedBy: r.approved_by, approvedAt: iso(r.approved_at)!, revokedAt: iso(r.revoked_at),
  });
}

function mapProposal(r: ProposalRow): AdaptiveRepairProposalRecord {
  return Object.freeze({
    proposalId: r.proposal_id, workspaceId: r.workspace_id, routeId: r.route_id,
    provider: r.provider, objectType: r.object_type,
    requestedScope: Object.freeze({ ...(r.requested_scope ?? {}) }),
    evidenceSummary: r.evidence_summary, riskLevel: r.risk_level, status: r.status,
    proposedBy: r.proposed_by, approvedBy: r.approved_by, approvedAt: iso(r.approved_at),
    dispatchedJobId: r.dispatched_job_id,
    reconciliationSummary: r.reconciliation_summary ? Object.freeze({ ...r.reconciliation_summary }) : null,
    createdAt: iso(r.created_at)!, updatedAt: iso(r.updated_at)!,
  });
}

function requireAdminOrManager(actor: AuthContext | null, adminOnly = false): AuthContext {
  if (!actor?.workspaceId?.trim() || !actor.userId?.trim()) throw new DurableAdaptiveError('UNAUTHORIZED', 401);
  if (actor.isDemo) throw new DurableAdaptiveError('FORBIDDEN', 403);
  if (adminOnly ? actor.role !== 'admin' : (actor.role !== 'admin' && actor.role !== 'manager')) {
    throw new DurableAdaptiveError('FORBIDDEN', 403);
  }
  return actor;
}

/**
 * AG-04 Fail-Closed Grant & Kill-Switch Store + AG-06 Durable Repair Proposal Store.
 * Atomically enforces live qualification vs operational grants, connection/credential existence,
 * workspace/provider/resource/operation/data-category/date-window bounds, and concurrent budget reservation.
 */
export class PgAdaptiveGovernanceStore {
  constructor(
    private readonly db: PostgresService,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async setKillSwitch(actor: AuthContext | null, provider: string, killed: boolean, reason: string): Promise<void> {
    const auth = requireAdminOrManager(actor, true);
    const ts = this.now().toISOString();
    await this.db.withTransaction(async (tx) => {
      await tx.query(
        `INSERT INTO adaptive_kill_switch (workspace_id, provider, killed, reason, updated_by, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6)
         ON CONFLICT (workspace_id, provider) DO UPDATE SET
           killed=EXCLUDED.killed, reason=EXCLUDED.reason, updated_by=EXCLUDED.updated_by, updated_at=EXCLUDED.updated_at`,
        [auth.workspaceId, provider.trim(), killed, reason.trim().slice(0, 240), auth.userId, ts],
      );
      await tx.query(
        `INSERT INTO audit_record(entity_type, entity_id, workspace_id, actor, event_type, new_value)
         VALUES('adaptive-kill-switch', $1, $2, $3, 'adaptive.kill-switch.updated', $4::jsonb)`,
        [`${auth.workspaceId}:${provider.trim()}`, auth.workspaceId, auth.userId, JSON.stringify({ provider: provider.trim(), killed })],
      );
    });
  }

  async createGrant(
    actor: AuthContext | null,
    input: {
      readonly provider: string;
      readonly accountOrResource: string;
      readonly grantKind: AdaptiveGrantKind;
      readonly allowedOperations: readonly string[];
      readonly allowedDataCategories: readonly string[];
      readonly dateWindowStart: string;
      readonly dateWindowEnd: string;
      readonly maxRequests: number;
      readonly maxBytes: number;
      readonly startsAt: string;
      readonly expiresAt: string;
    },
  ): Promise<AdaptiveGrantRecord> {
    const auth = requireAdminOrManager(actor, true);
    if (input.maxRequests <= 0 || input.maxBytes <= 0) {
      throw new DurableAdaptiveError('GRANT_BUDGET_INVALID', 400, 'Grant maxRequests and maxBytes must be positive');
    }
    const ts = this.now().toISOString();
    const grantId = randomUUID();
    return this.db.withTransaction(async (tx) => {
      const row = (await tx.query<GrantRow>(
        `INSERT INTO adaptive_acquisition_grant (
           grant_id, workspace_id, provider, account_or_resource, grant_kind,
           allowed_operations, allowed_data_categories, date_window_start, date_window_end,
           max_requests, max_bytes, starts_at, expires_at, status, approved_by, approved_at, created_at
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'active',$14,$15,$15) RETURNING *`,
        [
          grantId, auth.workspaceId, input.provider.trim(), input.accountOrResource.trim(), input.grantKind,
          [...input.allowedOperations], [...input.allowedDataCategories],
          input.dateWindowStart, input.dateWindowEnd, Math.trunc(input.maxRequests), Math.trunc(input.maxBytes),
          input.startsAt, input.expiresAt, auth.userId, ts,
        ],
      )).rows[0]!;
      await tx.query(
        `INSERT INTO audit_record(entity_type, entity_id, workspace_id, actor, event_type, new_value)
         VALUES('adaptive-grant', $1, $2, $3, 'adaptive.grant.created', $4::jsonb)`,
        [grantId, auth.workspaceId, auth.userId, JSON.stringify({ provider: input.provider, grantKind: input.grantKind, maxRequests: input.maxRequests, maxBytes: input.maxBytes })],
      );
      return mapGrant(row);
    });
  }

  async revokeGrant(actor: AuthContext | null, grantId: string, reason: string): Promise<AdaptiveGrantRecord> {
    const auth = requireAdminOrManager(actor, true);
    const ts = this.now().toISOString();
    return this.db.withTransaction(async (tx) => {
      const row = (await tx.query<GrantRow>(
        `UPDATE adaptive_acquisition_grant
            SET status='revoked', revoked_at=$3, revoke_reason=$4
          WHERE workspace_id=$1 AND grant_id=$2 RETURNING *`,
        [auth.workspaceId, grantId, ts, reason.trim().slice(0, 240)],
      )).rows[0];
      if (!row) throw new DurableAdaptiveError('GRANT_NOT_FOUND', 404);
      await tx.query(
        `INSERT INTO audit_record(entity_type, entity_id, workspace_id, actor, event_type, new_value)
         VALUES('adaptive-grant', $1, $2, $3, 'adaptive.grant.revoked', $4::jsonb)`,
        [grantId, auth.workspaceId, auth.userId, JSON.stringify({ reason: reason.trim().slice(0, 240) })],
      );
      return mapGrant(row);
    });
  }

  /**
   * AG-04 FAIL-CLOSED LIVE AUTHORITY CHECK & ATOMIC BUDGET RESERVATION.
   * Must be invoked inside a PostgreSQL transaction before any live dispatch or lease claim.
   */
  async validateAndReserveLiveAuthorityInTx(
    tx: SqlExecutor,
    input: LiveDispatchCheckInput,
  ): Promise<DispatchAuthorityOutcome> {
    const nowMs = this.now().getTime();
    const nowIso = new Date(nowMs).toISOString();

    // 1. Check durable kill-switch (workspace+provider OR wildcard '*')
    const ks = (await tx.query<{ killed: boolean; provider: string }>(
      `SELECT killed, provider FROM adaptive_kill_switch
        WHERE workspace_id=$1 AND provider IN ($2, '*') AND killed=TRUE LIMIT 1`,
      [input.workspaceId, input.provider],
    )).rows[0];
    if (ks) {
      return { ok: false, code: 'KILL_SWITCH_ACTIVE', reason: `Adaptive kill switch active for ${ks.provider}` };
    }

    // 2. Connection MUST exist, belong to workspace+provider, and be active!
    if (!input.connectionId) {
      return { ok: false, code: 'CONNECTION_REQUIRED_FAIL_CLOSED', reason: 'Live dispatch requires a bound active source_connection' };
    }
    const conn = (await tx.query<{ status: string; provider: string; page_id: string }>(
      `SELECT status, provider, page_id FROM source_connection WHERE workspace_id=$1 AND id::text=$2`,
      [input.workspaceId, input.connectionId],
    )).rows[0];
    if (!conn || conn.status !== 'active') {
      return { ok: false, code: 'CONNECTION_INACTIVE_OR_MISSING', reason: 'Bound source_connection is missing or revoked' };
    }
    if (conn.provider !== input.provider) {
      return { ok: false, code: 'CONNECTION_PROVIDER_MISMATCH', reason: `Connection provider ${conn.provider} != route provider ${input.provider}` };
    }
    if (conn.page_id !== input.accountOrResource) {
      return { ok: false, code: 'CONNECTION_RESOURCE_MISMATCH', reason: `Connection resource ${conn.page_id} != route resource ${input.accountOrResource}` };
    }

    // 3. Credential MUST exist (NEVER skip when cred is missing!), match route resource, be active, unexpired, and allow live mode!
    const cred = (await tx.query<{ state: string; revoked_at: Date | null; expires_at: Date | null; allowed_execution_modes: string[]; resource_id: string }>(
      `SELECT state, revoked_at, expires_at, allowed_execution_modes, resource_id FROM connector_credential
        WHERE workspace_id=$1 AND connection_id=$2 ORDER BY credential_version DESC LIMIT 1`,
      [input.workspaceId, input.connectionId],
    )).rows[0];
    if (!cred) {
      return { ok: false, code: 'CREDENTIAL_MISSING_FAIL_CLOSED', reason: 'Live dispatch denied: no connector_credential found for connection' };
    }
    if (cred.resource_id !== input.accountOrResource) {
      return { ok: false, code: 'CREDENTIAL_RESOURCE_MISMATCH', reason: 'Credential resource binding does not match route target resource' };
    }
    if (cred.state !== 'active' || cred.revoked_at !== null) {
      return { ok: false, code: 'CREDENTIAL_REVOKED', reason: 'Underlying connector_credential is revoked' };
    }
    if (cred.expires_at !== null && new Date(cred.expires_at).getTime() <= nowMs) {
      return { ok: false, code: 'CREDENTIAL_EXPIRED', reason: 'Underlying connector_credential has expired' };
    }
    if (!cred.allowed_execution_modes.includes('live')) {
      return { ok: false, code: 'CREDENTIAL_LIVE_MODE_DENIED', reason: 'Credential does not permit live execution mode' };
    }

    // 4. Resolve exact durable grant row FOR UPDATE (rejects fabricated/missing grant refs!)
    if (!input.grantRef || !UUID_RE.test(input.grantRef)) {
      return { ok: false, code: 'GRANT_REF_INVALID_OR_MISSING', reason: 'Live dispatch requires a valid persisted adaptive_acquisition_grant UUID' };
    }
    const grant = (await tx.query<GrantRow>(
      `SELECT * FROM adaptive_acquisition_grant WHERE workspace_id=$1 AND grant_id=$2 FOR UPDATE`,
      [input.workspaceId, input.grantRef],
    )).rows[0];
    if (!grant) {
      return { ok: false, code: 'GRANT_NOT_FOUND_FAIL_CLOSED', reason: 'Referenced authorization_grant_ref does not exist in workspace' };
    }
    if (grant.status === 'revoked' || grant.revoked_at !== null) {
      return { ok: false, code: 'GRANT_REVOKED', reason: 'Authorization grant has been revoked' };
    }
    if (nowMs < new Date(grant.starts_at).getTime()) {
      return { ok: false, code: 'GRANT_NOT_YET_ACTIVE', reason: 'Authorization grant start window has not begun' };
    }
    if (nowMs >= new Date(grant.expires_at).getTime() || grant.status === 'expired') {
      await tx.query(`UPDATE adaptive_acquisition_grant SET status='expired' WHERE grant_id=$1`, [grant.grant_id]);
      return { ok: false, code: 'GRANT_EXPIRED', reason: 'Authorization grant deadline has elapsed' };
    }
    if (grant.provider !== input.provider || grant.account_or_resource !== input.accountOrResource) {
      return { ok: false, code: 'GRANT_RESOURCE_MISMATCH', reason: 'Grant provider/resource does not match route target' };
    }
    if (!grant.allowed_operations.includes(input.operation)) {
      return { ok: false, code: 'GRANT_OPERATION_DENIED', reason: `Grant does not permit operation ${input.operation}` };
    }
    if (!grant.allowed_data_categories.includes(input.dataCategory)) {
      return { ok: false, code: 'GRANT_DATA_CATEGORY_DENIED', reason: `Grant does not permit data category ${input.dataCategory}` };
    }
    if (input.partitionStart && input.partitionStart < grant.date_window_start) {
      return { ok: false, code: 'GRANT_DATE_WINDOW_EXCEEDED', reason: 'Requested partition start precedes authorized date window' };
    }
    if (input.partitionEnd && input.partitionEnd > grant.date_window_end) {
      return { ok: false, code: 'GRANT_DATE_WINDOW_EXCEEDED', reason: 'Requested partition end exceeds authorized date window' };
    }

    // 5. Separate bounded live qualification permission from operational QUALIFIED_LIVE enablement!
    if (grant.grant_kind === 'operational_read' && input.routeQualificationState !== 'QUALIFIED_LIVE') {
      return {
        ok: false,
        code: 'ROUTE_NOT_QUALIFIED_LIVE_FOR_OPERATIONAL_READ',
        reason: 'Operational read grant requires QUALIFIED_LIVE route; use bounded_live_qualification grant for initial qualification',
      };
    }

    // 6. Atomic budget reservation under FOR UPDATE lock
    const reqInc = Math.max(0, Math.trunc(input.reserveRequests ?? 0));
    const byteInc = Math.max(0, Math.trunc(input.reserveBytes ?? 0));
    const nextReq = Number(grant.requests_used) + reqInc;
    const nextBytes = Number(grant.bytes_used) + byteInc;
    if (nextReq > Number(grant.max_requests)) {
      return { ok: false, code: 'GRANT_REQUEST_BUDGET_EXHAUSTED', reason: `Grant request budget exhausted (${grant.requests_used}/${grant.max_requests})` };
    }
    if (nextBytes > Number(grant.max_bytes)) {
      return { ok: false, code: 'GRANT_BYTE_BUDGET_EXHAUSTED', reason: `Grant byte budget exhausted (${grant.bytes_used}/${grant.max_bytes})` };
    }
    if (reqInc > 0 || byteInc > 0) {
      const nextStatus: AdaptiveGrantStatus =
        nextReq >= Number(grant.max_requests) || nextBytes >= Number(grant.max_bytes) ? 'exhausted' : 'active';
      await tx.query(
        `UPDATE adaptive_acquisition_grant SET requests_used=$2, bytes_used=$3, status=$4 WHERE grant_id=$1`,
        [grant.grant_id, nextReq, nextBytes, nextStatus],
      );
      await tx.query(
        `INSERT INTO audit_record(entity_type, entity_id, workspace_id, actor, event_type, new_value)
         VALUES('adaptive-grant', $1, $2, 'adaptive-dispatcher', 'adaptive.grant.budget-reserved', $3::jsonb)`,
        [grant.grant_id, input.workspaceId, JSON.stringify({ reqInc, byteInc, nextReq, nextBytes, at: nowIso })],
      );
    }
    return {
      ok: true,
      grantId: grant.grant_id,
      grantKind: grant.grant_kind,
      remainingRequests: Math.max(0, Number(grant.max_requests) - nextReq),
      remainingBytes: Math.max(0, Number(grant.max_bytes) - nextBytes),
    };
  }

  /**
   * B.2 Per-Request & Per-Byte Atomic Outbound Grant Metering.
   * Invoked before EVERY outbound HTTP request/page and after response bytes arrive so kill-switch,
   * credential revocation, grant revocation/expiry, or budget exhaustion halts execution MID-RUN.
   */
  async authorizeAndMeterOutboundRequest(input: LiveDispatchCheckInput): Promise<DispatchAuthorityOutcome> {
    return this.db.withTransaction((tx) => this.validateAndReserveLiveAuthorityInTx(tx, input));
  }

  async getGrant(actor: AuthContext | null, grantId: string): Promise<AdaptiveGrantRecord | null> {
    if (!actor?.workspaceId?.trim()) throw new DurableAdaptiveError('UNAUTHORIZED', 401);
    const row = (await this.db.query<GrantRow>(
      `SELECT * FROM adaptive_acquisition_grant WHERE workspace_id=$1 AND grant_id=$2`,
      [actor.workspaceId, grantId],
    )).rows[0];
    return row ? mapGrant(row) : null;
  }

  // --- AG-06 Durable Repair Proposals (PostgreSQL-backed, Reload/Restart Safe, Audit Trail) ---

  async createRepairProposal(
    actor: AuthContext | null,
    input: {
      readonly routeId: string;
      readonly provider: string;
      readonly objectType: string;
      readonly requestedScope: Readonly<Record<string, unknown>>;
      readonly evidenceSummary: string;
      readonly riskLevel: 'low' | 'medium' | 'high';
    },
  ): Promise<AdaptiveRepairProposalRecord> {
    const auth = requireAdminOrManager(actor, false);
    const ts = this.now().toISOString();
    const proposalId = randomUUID();
    return this.db.withTransaction(async (tx) => {
      const row = (await tx.query<ProposalRow>(
        `INSERT INTO adaptive_repair_proposal (
           proposal_id, workspace_id, route_id, provider, object_type,
           requested_scope, evidence_summary, risk_level, status, proposed_by, created_at, updated_at
         ) VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,'proposed',$9,$10,$10) RETURNING *`,
        [
          proposalId, auth.workspaceId, input.routeId.trim(), input.provider.trim(), input.objectType.trim(),
          JSON.stringify(input.requestedScope ?? {}), input.evidenceSummary.trim().slice(0, 500),
          input.riskLevel, auth.userId, ts,
        ],
      )).rows[0]!;
      await tx.query(
        `INSERT INTO audit_record(entity_type, entity_id, workspace_id, actor, event_type, new_value)
         VALUES('adaptive-repair-proposal', $1, $2, $3, 'adaptive.repair-proposal.created', $4::jsonb)`,
        [proposalId, auth.workspaceId, auth.userId, JSON.stringify({ routeId: input.routeId, riskLevel: input.riskLevel })],
      );
      return mapProposal(row);
    });
  }

  async listRepairProposals(actor: AuthContext | null): Promise<readonly AdaptiveRepairProposalRecord[]> {
    if (!actor?.workspaceId?.trim()) throw new DurableAdaptiveError('UNAUTHORIZED', 401);
    const res = await this.db.query<ProposalRow>(
      `SELECT * FROM adaptive_repair_proposal WHERE workspace_id=$1 ORDER BY created_at DESC LIMIT 100`,
      [actor.workspaceId],
    );
    return res.rows.map(mapProposal);
  }

  async approveRepairProposal(actor: AuthContext | null, proposalId: string): Promise<AdaptiveRepairProposalRecord> {
    const auth = requireAdminOrManager(actor, true);
    const ts = this.now().toISOString();
    return this.db.withTransaction(async (tx) => {
      const row = (await tx.query<ProposalRow>(
        `UPDATE adaptive_repair_proposal
            SET status='approved', approved_by=$3, approved_at=$4, updated_at=$4
          WHERE workspace_id=$1 AND proposal_id=$2 AND status='proposed' RETURNING *`,
        [auth.workspaceId, proposalId, auth.userId, ts],
      )).rows[0];
      if (!row) throw new DurableAdaptiveError('PROPOSAL_NOT_FOUND_OR_NOT_PROPOSED', 409);
      await tx.query(
        `INSERT INTO audit_record(entity_type, entity_id, workspace_id, actor, event_type, new_value)
         VALUES('adaptive-repair-proposal', $1, $2, $3, 'adaptive.repair-proposal.approved', $4::jsonb)`,
        [proposalId, auth.workspaceId, auth.userId, JSON.stringify({ routeId: row.route_id })],
      );
      return mapProposal(row);
    });
  }

  async markProposalDispatched(
    actor: AuthContext | null,
    proposalId: string,
    jobId: string,
    reconciliationSummary?: Readonly<Record<string, unknown>>,
    finalStatus: 'dispatched' | 'completed' = 'completed',
  ): Promise<AdaptiveRepairProposalRecord> {
    const auth = requireAdminOrManager(actor, true);
    const ts = this.now().toISOString();
    return this.db.withTransaction(async (tx) => {
      const row = (await tx.query<ProposalRow>(
        `UPDATE adaptive_repair_proposal
            SET status=$4, dispatched_job_id=$3, reconciliation_summary=$5::jsonb, updated_at=$6
          WHERE workspace_id=$1 AND proposal_id=$2 AND status IN ('approved','dispatched','completed') RETURNING *`,
        [auth.workspaceId, proposalId, jobId, finalStatus, reconciliationSummary ? JSON.stringify(reconciliationSummary) : null, ts],
      )).rows[0];
      if (!row) throw new DurableAdaptiveError('PROPOSAL_NOT_APPROVED', 409);
      await tx.query(
        `INSERT INTO audit_record(entity_type, entity_id, workspace_id, actor, event_type, new_value)
         VALUES('adaptive-repair-proposal', $1, $2, $3, 'adaptive.repair-proposal.dispatched', $4::jsonb)`,
        [proposalId, auth.workspaceId, auth.userId, JSON.stringify({ jobId, finalStatus })],
      );
      return mapProposal(row);
    });
  }
}
