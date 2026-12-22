import { createHash, randomUUID } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import {
  DurableAdaptiveError,
  TERMINAL_ADAPTIVE_JOB_STATUSES,
  VALID_ADAPTIVE_JOB_TRANSITIONS,
  type DurableAcquisitionMode,
  type DurableAdaptiveJob,
  type DurableAdaptiveJobStatus,
  type DurableAdaptiveRoute,
  type DurableQualificationState,
} from '../../ports/adaptive-acquisition';
import type { PostgresService, SqlExecutor } from '../postgres/postgres.service';
import { PgAdaptiveGovernanceStore } from './pg-adaptive-governance.store';

const MODE_PRIORITY: Readonly<Record<DurableAcquisitionMode, number>> = {
  ongoing_events: 1,
  on_demand_enrichment: 2,
  reconciliation: 3,
  backfill: 4,
  manual_import: 5,
};

interface RouteRow {
  workspace_id: string; route_id: string; connection_id: string | null;
  provider: DurableAdaptiveRoute['provider']; account_or_resource: string;
  object_type: DurableAdaptiveRoute['objectType']; route_family: DurableAdaptiveRoute['routeFamily'];
  acquisition_modes: DurableAcquisitionMode[]; field_coverage: string[]; allowed_scope: string[];
  authorization_grant_ref: string | null; credential_id: string | null;
  qualification_state: DurableQualificationState; freshness_target_minutes: number | null;
  retention_policy: string; cost_estimate: DurableAdaptiveRoute['costEstimate'];
  rate_limit_behavior: string; replay_support: string; authority_precedence: number;
  content_privacy_boundary: DurableAdaptiveRoute['contentPrivacyBoundary'];
  last_success_at: Date | string | null; last_failure_reason: string | null; unavailable_reason: string | null;
}

interface JobRow {
  job_id: string; workspace_id: string; route_id: string; idempotency_key: string;
  provider: DurableAdaptiveJob['provider']; account_or_resource: string;
  object_type: DurableAdaptiveJob['objectType']; mode: DurableAcquisitionMode;
  priority_rank: number; status: DurableAdaptiveJobStatus;
  requested_by: DurableAdaptiveJob['requestedBy'];
  partition_start: string | null; partition_end: string | null; checkpoint_cursor: string | null;
  attempt_count: number; max_retries: number; fencing_token: string | number;
  lease_owner: string | null; lease_expires_at: Date | string | null;
  execution_receipt: Record<string, unknown> | null; last_error: string | null;
  created_at: Date | string; updated_at: Date | string; finished_at: Date | string | null;
}

const iso = (v: Date | string | null): string | null => (v === null ? null : new Date(v).toISOString());

function mapRoute(r: RouteRow): DurableAdaptiveRoute {
  return Object.freeze({
    workspaceId: r.workspace_id, routeId: r.route_id, connectionId: r.connection_id,
    provider: r.provider, accountOrResource: r.account_or_resource, objectType: r.object_type,
    routeFamily: r.route_family, acquisitionModes: Object.freeze([...r.acquisition_modes]),
    fieldCoverage: Object.freeze([...r.field_coverage]), allowedScope: Object.freeze([...r.allowed_scope]),
    authorizationGrantRef: r.authorization_grant_ref, credentialId: r.credential_id,
    qualificationState: r.qualification_state, freshnessTargetMinutes: r.freshness_target_minutes,
    retentionPolicy: r.retention_policy, costEstimate: r.cost_estimate,
    rateLimitBehavior: r.rate_limit_behavior, replaySupport: r.replay_support,
    authorityPrecedence: r.authority_precedence, contentPrivacyBoundary: r.content_privacy_boundary,
    lastSuccessAt: iso(r.last_success_at), lastFailureReason: r.last_failure_reason,
    unavailableReason: r.unavailable_reason,
  });
}

function mapJob(r: JobRow): DurableAdaptiveJob {
  return Object.freeze({
    jobId: r.job_id, workspaceId: r.workspace_id, routeId: r.route_id, idempotencyKey: r.idempotency_key,
    provider: r.provider, accountOrResource: r.account_or_resource, objectType: r.object_type,
    mode: r.mode, priorityRank: r.priority_rank, status: r.status, requestedBy: r.requested_by,
    partitionStart: r.partition_start, partitionEnd: r.partition_end, checkpointCursor: r.checkpoint_cursor,
    attemptCount: r.attempt_count, maxRetries: r.max_retries, fencingToken: Number(r.fencing_token),
    leaseOwner: r.lease_owner, leaseExpiresAt: iso(r.lease_expires_at),
    executionReceipt: r.execution_receipt ? Object.freeze({ ...r.execution_receipt }) : null,
    lastError: r.last_error, createdAt: iso(r.created_at)!, updatedAt: iso(r.updated_at)!,
    finishedAt: iso(r.finished_at),
  });
}

function requireActor(actor: AuthContext | null): AuthContext {
  if (!actor?.workspaceId?.trim() || !actor.userId?.trim()) {
    throw new DurableAdaptiveError('UNAUTHORIZED', 401, 'Authenticated context required');
  }
  if (actor.isDemo) throw new DurableAdaptiveError('FORBIDDEN', 403, 'Demo actor denied');
  return actor;
}

/**
 * §2 / §3 Durable PostgreSQL Adaptive Acquisition Store & Lease/Fencing Scheduler.
 * - Persists routes, authorization grant refs, qualification state, jobs, leases, fencing tokens & receipts
 * - Revalidates live `connector_credential` & `source_connection` at dispatch time (routes never grant live auth)
 * - Enforces monotonic fencing tokens & lease expiry before every checkpoint advancement
 * - Supports crash recovery, backpressure deferral/promotion, cancellation, and terminal-state protection
 */
export class PgAdaptiveAcquisitionStore {
  private readonly governance: PgAdaptiveGovernanceStore;
  constructor(
    private readonly db: PostgresService,
    private readonly now: () => Date = () => new Date(),
    private readonly maxActiveJobsPerWorkspace = 4,
    governance?: PgAdaptiveGovernanceStore,
  ) { this.governance = governance ?? new PgAdaptiveGovernanceStore(db, now); }

  async upsertRoute(actor: AuthContext | null, route: Omit<DurableAdaptiveRoute, 'workspaceId'>): Promise<DurableAdaptiveRoute> {
    const auth = requireActor(actor);
    if (auth.role !== 'admin' && auth.role !== 'manager') {
      throw new DurableAdaptiveError('FORBIDDEN', 403, 'Only admin or manager may register routes');
    }
    if (route.routeFamily === 'browser_assisted_export' && route.contentPrivacyBoundary === 'full_authorized_content') {
      throw new DurableAdaptiveError('ADR009_CONTENT_CAPTURE_FORBIDDEN', 403, 'Browser routes must obey ADR-009');
    }
    const ts = this.now().toISOString();
    const res = await this.db.query<RouteRow>(
      `INSERT INTO adaptive_acquisition_route (
         workspace_id, route_id, connection_id, provider, account_or_resource, object_type,
         route_family, acquisition_modes, field_coverage, allowed_scope,
         authorization_grant_ref, credential_id, qualification_state, freshness_target_minutes,
         retention_policy, cost_estimate, rate_limit_behavior, replay_support,
         authority_precedence, content_privacy_boundary, last_success_at, last_failure_reason,
         unavailable_reason, created_at, updated_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$24)
       ON CONFLICT (workspace_id, route_id) DO UPDATE SET
         connection_id=EXCLUDED.connection_id, acquisition_modes=EXCLUDED.acquisition_modes,
         field_coverage=EXCLUDED.field_coverage, allowed_scope=EXCLUDED.allowed_scope,
         authorization_grant_ref=EXCLUDED.authorization_grant_ref, credential_id=EXCLUDED.credential_id,
         qualification_state=EXCLUDED.qualification_state, freshness_target_minutes=EXCLUDED.freshness_target_minutes,
         authority_precedence=EXCLUDED.authority_precedence, unavailable_reason=EXCLUDED.unavailable_reason,
         updated_at=EXCLUDED.updated_at
       RETURNING *`,
      [
        auth.workspaceId, route.routeId, route.connectionId, route.provider, route.accountOrResource,
        route.objectType, route.routeFamily, [...route.acquisitionModes], [...route.fieldCoverage],
        [...route.allowedScope], route.authorizationGrantRef, route.credentialId, route.qualificationState,
        route.freshnessTargetMinutes, route.retentionPolicy, route.costEstimate, route.rateLimitBehavior,
        route.replaySupport, route.authorityPrecedence, route.contentPrivacyBoundary,
        route.lastSuccessAt, route.lastFailureReason, route.unavailableReason, ts,
      ],
    );
    return mapRoute(res.rows[0]!);
  }

  async listRoutes(actor: AuthContext | null): Promise<readonly DurableAdaptiveRoute[]> {
    const auth = requireActor(actor);
    const res = await this.db.query<RouteRow>(
      `SELECT * FROM adaptive_acquisition_route WHERE workspace_id=$1 ORDER BY authority_precedence, route_id`,
      [auth.workspaceId],
    );
    return Object.freeze(res.rows.map(mapRoute));
  }

  /**
   * Dispatch-time authorization & credential revalidation against PostgreSQL canonical tables.
   * A route descriptor ALONE never grants live execution authority!
   */
  async revalidateDispatchAuthority(
    tx: SqlExecutor, workspaceId: string, route: RouteRow,
    executionMode: 'offline_fixture' | 'live_authorized', requiredScopes: readonly string[],
    liveOpts?: { readonly operation?: string; readonly dataCategory?: string; readonly partitionStart?: string | null; readonly partitionEnd?: string | null; readonly reserveRequests?: number; readonly reserveBytes?: number },
  ): Promise<{ readonly ok: true } | { readonly ok: false; readonly code: string; readonly reason: string }> {
    if (route.qualification_state === 'RESEARCH_ONLY' || route.qualification_state === 'COMPARATIVE_NOT_ACTIVATED') return { ok: false, code: 'ROUTE_NOT_OPERATIONAL', reason: `Route is ${route.qualification_state}` };
    if (route.qualification_state === 'EXPIRED' || route.qualification_state === 'DENIED' || route.qualification_state === 'SUSPENDED' || route.qualification_state === 'UNSUPPORTED') return { ok: false, code: `ROUTE_${route.qualification_state}`, reason: route.unavailable_reason ?? `Route state ${route.qualification_state}` };
    const missingScopes = requiredScopes.filter((s) => !route.allowed_scope.includes(s));
    if (missingScopes.length > 0) return { ok: false, code: 'INSUFFICIENT_SCOPE', reason: `Missing scopes: ${missingScopes.join(',')}` };
    if (executionMode === 'live_authorized') {
      const liveCheck = await this.governance.validateAndReserveLiveAuthorityInTx(tx, {
        workspaceId, provider: route.provider, accountOrResource: route.account_or_resource,
        connectionId: route.connection_id, grantRef: route.authorization_grant_ref,
        routeQualificationState: route.qualification_state, operation: liveOpts?.operation ?? 'read',
        dataCategory: liveOpts?.dataCategory ?? 'metadata', partitionStart: liveOpts?.partitionStart ?? null,
        partitionEnd: liveOpts?.partitionEnd ?? null, reserveRequests: liveOpts?.reserveRequests ?? 0, reserveBytes: liveOpts?.reserveBytes ?? 0,
      });
      return liveCheck.ok ? { ok: true } : liveCheck;
    }
    const ks = (await tx.query<{ killed: boolean }>(`SELECT killed FROM adaptive_kill_switch WHERE workspace_id=$1 AND provider IN ($2,'*') AND killed=TRUE LIMIT 1`, [workspaceId, route.provider])).rows[0];
    if (ks) return { ok: false, code: 'KILL_SWITCH_ACTIVE', reason: `Adaptive kill switch active for ${route.provider}` };
    if (route.connection_id) {
      const conn = (await tx.query<{ status: string }>(`SELECT status FROM source_connection WHERE workspace_id=$1 AND id=$2`, [workspaceId, route.connection_id])).rows[0];
      if (!conn || conn.status !== 'active') return { ok: false, code: 'CONNECTION_INACTIVE', reason: 'Underlying source_connection is revoked or missing' };
      const cred = (await tx.query<{ state: string; revoked_at: Date | null; expires_at: Date | null }>(`SELECT state, revoked_at, expires_at FROM connector_credential WHERE workspace_id=$1 AND connection_id=$2 ORDER BY credential_version DESC LIMIT 1`, [workspaceId, route.connection_id])).rows[0];
      if (cred && (cred.state !== 'active' || cred.revoked_at !== null)) return { ok: false, code: 'CREDENTIAL_REVOKED', reason: 'Underlying connector_credential is revoked' };
      if (cred?.expires_at && new Date(cred.expires_at).getTime() <= this.now().getTime()) return { ok: false, code: 'CREDENTIAL_EXPIRED', reason: 'Underlying connector_credential has expired' };
    }
    return { ok: true };
  }

  async enqueueJob(
    actor: AuthContext | null,
    input: {
      readonly routeId: string;
      readonly mode: DurableAcquisitionMode;
      readonly requiredScopes: readonly string[];
      readonly executionMode: 'offline_fixture' | 'live_authorized';
      readonly requestedBy: DurableAdaptiveJob['requestedBy'];
      readonly partitionStart?: string | null;
      readonly partitionEnd?: string | null;
      readonly maxRetries?: number;
      readonly idempotencySalt?: string;
      readonly operation?: string;
      readonly dataCategory?: string;
    },
  ): Promise<{ readonly job: DurableAdaptiveJob; readonly deduplicated: boolean }> {
    const auth = requireActor(actor);
    return this.db.withTransaction(async (tx) => {
      await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`adaptive-ws:${auth.workspaceId}`]);
      const route = (await tx.query<RouteRow>(
        `SELECT * FROM adaptive_acquisition_route WHERE workspace_id=$1 AND route_id=$2 FOR SHARE`,
        [auth.workspaceId, input.routeId],
      )).rows[0];
      if (!route) throw new DurableAdaptiveError('ROUTE_NOT_FOUND', 404, `Route not found: ${input.routeId}`);
      if (!route.acquisition_modes.includes(input.mode)) {
        throw new DurableAdaptiveError('MODE_NOT_SUPPORTED', 400, `Route does not support mode ${input.mode}`);
      }
      const check = await this.revalidateDispatchAuthority(tx, auth.workspaceId, route, input.executionMode, input.requiredScopes, {
        operation: input.operation,
        dataCategory: input.dataCategory,
        partitionStart: input.partitionStart,
        partitionEnd: input.partitionEnd,
      });
      if (!check.ok) throw new DurableAdaptiveError(check.code, 403, check.reason);

      const idemKey = createHash('sha256')
        .update(`${auth.workspaceId}\0${route.route_id}\0${input.mode}\0${input.partitionStart ?? ''}\0${input.partitionEnd ?? ''}\0${input.idempotencySalt ?? ''}`, 'utf8')
        .digest('hex')
        .slice(0, 32);
      const existing = (await tx.query<JobRow>(
        `SELECT * FROM adaptive_acquisition_job
          WHERE workspace_id=$1 AND idempotency_key=$2 AND status NOT IN ('failed','cancelled','denied','expired')
          LIMIT 1`,
        [auth.workspaceId, idemKey],
      )).rows[0];
      if (existing) return { job: mapJob(existing), deduplicated: true };

      const active = (await tx.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM adaptive_acquisition_job
          WHERE workspace_id=$1 AND status IN ('queued','leased','running')`,
        [auth.workspaceId],
      )).rows[0]!.n;
      const status: DurableAdaptiveJobStatus = active >= this.maxActiveJobsPerWorkspace ? 'backpressure_deferred' : 'queued';
      const ts = this.now().toISOString();
      const inserted = (await tx.query<JobRow>(
        `INSERT INTO adaptive_acquisition_job (
           job_id, workspace_id, route_id, idempotency_key, provider, account_or_resource,
           object_type, mode, priority_rank, status, requested_by, partition_start, partition_end,
           attempt_count, max_retries, fencing_token, created_at, updated_at
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,0,$14,0,$15,$15) RETURNING *`,
        [
          randomUUID(), auth.workspaceId, route.route_id, idemKey, route.provider, route.account_or_resource,
          route.object_type, input.mode, MODE_PRIORITY[input.mode], status, input.requestedBy,
          input.partitionStart ?? null, input.partitionEnd ?? null,
          Math.min(Math.max(1, Math.trunc(input.maxRetries ?? 3)), 10), ts,
        ],
      )).rows[0]!;
      return { job: mapJob(inserted), deduplicated: false };
    });
  }

  /**
   * Transactionally claims a job lease with a strictly increasing monotonic `fencing_token`
   * after revalidating dispatch-time credentials/permissions against PostgreSQL.
   */
  async claimLease(
    actor: AuthContext | null,
    jobId: string,
    workerId: string,
    options: { readonly ttlSeconds?: number; readonly executionMode?: 'offline_fixture' | 'live_authorized'; readonly requiredScopes?: readonly string[]; readonly operation?: string; readonly dataCategory?: string; readonly reserveRequests?: number; readonly reserveBytes?: number } = {},
  ): Promise<DurableAdaptiveJob> {
    const auth = requireActor(actor);
    const outcome = await this.db.withTransaction(async (tx): Promise<
      | { readonly ok: true; readonly job: DurableAdaptiveJob }
      | { readonly ok: false; readonly code: string; readonly status: number; readonly reason: string }
    > => {
      const row = (await tx.query<JobRow>(
        `SELECT * FROM adaptive_acquisition_job WHERE workspace_id=$1 AND job_id=$2 FOR UPDATE`,
        [auth.workspaceId, jobId],
      )).rows[0];
      if (!row) throw new DurableAdaptiveError('JOB_NOT_FOUND', 404, `Job not found: ${jobId}`);
      if (TERMINAL_ADAPTIVE_JOB_STATUSES.has(row.status)) {
        throw new DurableAdaptiveError('JOB_TERMINAL', 409, `Cannot lease terminal job (${row.status})`);
      }
      const nowMs = this.now().getTime();
      const nowIso = new Date(nowMs).toISOString();
      const leaseActive = row.lease_expires_at !== null && new Date(row.lease_expires_at).getTime() > nowMs;
      if ((row.status === 'leased' || row.status === 'running') && leaseActive && row.lease_owner !== workerId) {
        throw new DurableAdaptiveError('LEASE_HELD', 409, `Lease held by ${row.lease_owner}`);
      }
      if (row.attempt_count >= row.max_retries) {
        await tx.query(
          `UPDATE adaptive_acquisition_job SET status='failed', last_error='RETRY_CEILING_REACHED', lease_owner=NULL, lease_expires_at=NULL, updated_at=$3, finished_at=$3 WHERE job_id=$1 AND workspace_id=$2`,
          [jobId, auth.workspaceId, nowIso],
        );
        return { ok: false, code: 'RETRY_CEILING_REACHED', status: 409, reason: 'Job reached maxRetries' };
      }

      const route = (await tx.query<RouteRow>(
        `SELECT * FROM adaptive_acquisition_route WHERE workspace_id=$1 AND route_id=$2`,
        [auth.workspaceId, row.route_id],
      )).rows[0]!;
      const recheck = await this.revalidateDispatchAuthority(
        tx, auth.workspaceId, route, options.executionMode ?? 'offline_fixture', options.requiredScopes ?? [],
        { operation: options.operation ?? 'read', dataCategory: options.dataCategory ?? 'metadata', partitionStart: row.partition_start, partitionEnd: row.partition_end, reserveRequests: options.reserveRequests ?? (options.executionMode === 'live_authorized' ? 1 : 0), reserveBytes: options.reserveBytes ?? 0 },
      );
      if (!recheck.ok) {
        const deniedStatus: DurableAdaptiveJobStatus = recheck.code.includes('EXPIRED') ? 'expired' : 'denied';
        await tx.query(
          `UPDATE adaptive_acquisition_job SET status=$3, last_error=$4, lease_owner=NULL, lease_expires_at=NULL, updated_at=$5, finished_at=$5 WHERE job_id=$1 AND workspace_id=$2`,
          [jobId, auth.workspaceId, deniedStatus, `${recheck.code}: ${recheck.reason}`, nowIso],
        );
        return { ok: false, code: recheck.code, status: 403, reason: recheck.reason };
      }

      const leaseUntil = new Date(nowMs + Math.max(5, options.ttlSeconds ?? 120) * 1000).toISOString();
      const claimed = (await tx.query<JobRow>(
        `UPDATE adaptive_acquisition_job
            SET status='running', attempt_count=attempt_count+1, fencing_token=fencing_token+1,
                lease_owner=$3, lease_expires_at=$4, updated_at=$5
          WHERE job_id=$1 AND workspace_id=$2 RETURNING *`,
        [jobId, auth.workspaceId, workerId, leaseUntil, nowIso],
      )).rows[0]!;
      return { ok: true, job: mapJob(claimed) };
    });
    if (!outcome.ok) throw new DurableAdaptiveError(outcome.code, outcome.status, outcome.reason);
    return outcome.job;
  }

  /**
   * Advances checkpoint or finishes job ONLY if the caller holds the exact current `fencingToken`,
   * the lease has NOT expired, and the state transition is valid!
   */
  async advanceCheckpoint(
    actor: AuthContext | null,
    input: {
      readonly jobId: string;
      readonly workerId: string;
      readonly fencingToken: number;
      readonly cursor: string;
      readonly nextStatus: 'running' | 'partial' | 'completed' | 'failed';
      readonly failureReason?: string | null;
      readonly executionReceipt?: Readonly<Record<string, unknown>>;
      readonly renewTtlSeconds?: number;
    },
  ): Promise<DurableAdaptiveJob> {
    const auth = requireActor(actor);
    return this.db.withTransaction(async (tx) => {
      const row = (await tx.query<JobRow>(
        `SELECT * FROM adaptive_acquisition_job WHERE workspace_id=$1 AND job_id=$2 FOR UPDATE`,
        [auth.workspaceId, input.jobId],
      )).rows[0];
      if (!row) throw new DurableAdaptiveError('JOB_NOT_FOUND', 404);
      if (TERMINAL_ADAPTIVE_JOB_STATUSES.has(row.status)) {
        throw new DurableAdaptiveError('JOB_TERMINAL', 409, `Terminal job (${row.status}) cannot be modified`);
      }
      if (!VALID_ADAPTIVE_JOB_TRANSITIONS[row.status].has(input.nextStatus)) {
        throw new DurableAdaptiveError('INVALID_STATE_TRANSITION', 409, `${row.status} -> ${input.nextStatus}`);
      }
      if (row.lease_owner !== input.workerId || Number(row.fencing_token) !== input.fencingToken) {
        throw new DurableAdaptiveError('STALE_FENCING_TOKEN', 409, 'Fencing token or lease owner mismatch');
      }
      const nowMs = this.now().getTime();
      if (!row.lease_expires_at || new Date(row.lease_expires_at).getTime() <= nowMs) {
        throw new DurableAdaptiveError('LEASE_EXPIRED', 409, 'Cannot advance checkpoint after lease expiry');
      }
      const nowIso = new Date(nowMs).toISOString();
      const renewedLeaseIso =
        typeof input.renewTtlSeconds === 'number' && input.renewTtlSeconds > 0
          ? new Date(nowMs + Math.min(3600, Math.trunc(input.renewTtlSeconds)) * 1000).toISOString()
          : null;
      const finished = input.nextStatus === 'completed';
      const failed = input.nextStatus === 'failed';
      const releaseLease = finished || failed;
      const updated = (await tx.query<JobRow>(
        `UPDATE adaptive_acquisition_job
            SET status=$3, checkpoint_cursor=$4, execution_receipt=COALESCE($5::jsonb, execution_receipt),
                last_error=CASE WHEN $8::text IS NOT NULL THEN $8::text ELSE last_error END,
                lease_owner=CASE WHEN $6 THEN NULL ELSE lease_owner END,
                lease_expires_at=CASE WHEN $6 THEN NULL WHEN $9::timestamptz IS NOT NULL THEN GREATEST(lease_expires_at, $9::timestamptz) ELSE lease_expires_at END,
                finished_at=CASE WHEN $6 THEN $7::timestamptz ELSE finished_at END,
                updated_at=$7::timestamptz
          WHERE job_id=$1 AND workspace_id=$2 RETURNING *`,
        [
          input.jobId, auth.workspaceId, input.nextStatus, input.cursor,
          input.executionReceipt ? JSON.stringify(input.executionReceipt) : null, releaseLease, nowIso,
          failed ? (input.failureReason ?? 'JOB_FAILED') : null,
          renewedLeaseIso,
        ],
      )).rows[0]!;
      if (finished) {
        await tx.query(
          `UPDATE adaptive_acquisition_route SET last_success_at=$3, last_failure_reason=NULL, updated_at=$3 WHERE workspace_id=$1 AND route_id=$2`,
          [auth.workspaceId, row.route_id, nowIso],
        );
      } else if (failed) {
        await tx.query(
          `UPDATE adaptive_acquisition_route SET last_failure_reason=$3, updated_at=$4 WHERE workspace_id=$1 AND route_id=$2`,
          [auth.workspaceId, row.route_id, input.failureReason ?? 'JOB_FAILED', nowIso],
        );
      }
      return mapJob(updated);
    });
  }

  async cancelJob(actor: AuthContext | null, jobId: string, reason = 'OPERATOR_CANCELLED'): Promise<DurableAdaptiveJob> {
    const auth = requireActor(actor);
    return this.db.withTransaction(async (tx) => {
      const row = (await tx.query<JobRow>(
        `SELECT * FROM adaptive_acquisition_job WHERE workspace_id=$1 AND job_id=$2 FOR UPDATE`,
        [auth.workspaceId, jobId],
      )).rows[0];
      if (!row) throw new DurableAdaptiveError('JOB_NOT_FOUND', 404);
      if (TERMINAL_ADAPTIVE_JOB_STATUSES.has(row.status)) {
        throw new DurableAdaptiveError('JOB_TERMINAL', 409, `Terminal job (${row.status}) cannot be cancelled`);
      }
      const nowIso = this.now().toISOString();
      const cancelled = (await tx.query<JobRow>(
        `UPDATE adaptive_acquisition_job
            SET status='cancelled', last_error=$3, lease_owner=NULL, lease_expires_at=NULL, finished_at=$4, updated_at=$4
          WHERE job_id=$1 AND workspace_id=$2 RETURNING *`,
        [jobId, auth.workspaceId, reason, nowIso],
      )).rows[0]!;
      return mapJob(cancelled);
    });
  }

  async recoverExpiredLeases(actor: AuthContext | null): Promise<readonly DurableAdaptiveJob[]> {
    const auth = requireActor(actor);
    const nowIso = this.now().toISOString();
    const res = await this.db.query<JobRow>(
      `UPDATE adaptive_acquisition_job
          SET status=CASE WHEN attempt_count >= max_retries THEN 'failed' ELSE 'queued' END,
              last_error=CASE WHEN attempt_count >= max_retries THEN 'LEASE_EXPIRED_RETRY_CEILING' ELSE 'RECOVERED_AFTER_LEASE_EXPIRY' END,
              lease_owner=NULL, lease_expires_at=NULL,
              finished_at=CASE WHEN attempt_count >= max_retries THEN $2::timestamptz ELSE finished_at END,
              updated_at=$2::timestamptz
        WHERE workspace_id=$1 AND status IN ('leased','running') AND lease_expires_at <= $2::timestamptz
        RETURNING *`,
      [auth.workspaceId, nowIso],
    );
    return Object.freeze(res.rows.map(mapJob));
  }

  /** Promotes `backpressure_deferred` jobs to `queued` when active slots free up. */
  async promoteBackpressureDeferred(actor: AuthContext | null): Promise<readonly DurableAdaptiveJob[]> {
    const auth = requireActor(actor);
    return this.db.withTransaction(async (tx) => {
      await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`adaptive-ws:${auth.workspaceId}`]);
      const active = (await tx.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM adaptive_acquisition_job WHERE workspace_id=$1 AND status IN ('queued','leased','running')`,
        [auth.workspaceId],
      )).rows[0]!.n;
      const slots = Math.max(0, this.maxActiveJobsPerWorkspace - active);
      if (slots === 0) return [];
      const nowIso = this.now().toISOString();
      const promoted = await tx.query<JobRow>(
        `WITH next_jobs AS (
           SELECT job_id FROM adaptive_acquisition_job
            WHERE workspace_id=$1 AND status='backpressure_deferred'
            ORDER BY priority_rank, created_at LIMIT $2 FOR UPDATE SKIP LOCKED
         )
         UPDATE adaptive_acquisition_job j
            SET status='queued', updated_at=$3
           FROM next_jobs n WHERE j.job_id=n.job_id RETURNING j.*`,
        [auth.workspaceId, slots, nowIso],
      );
      return Object.freeze(promoted.rows.map(mapJob));
    });
  }

  async getJob(actor: AuthContext | null, jobId: string): Promise<DurableAdaptiveJob> {
    const auth = requireActor(actor);
    const row = (await this.db.query<JobRow>(`SELECT * FROM adaptive_acquisition_job WHERE workspace_id=$1 AND job_id=$2`, [auth.workspaceId, jobId])).rows[0];
    if (!row) throw new DurableAdaptiveError('JOB_NOT_FOUND', 404);
    return mapJob(row);
  }

  async listJobs(actor: AuthContext | null, limit = 50): Promise<readonly DurableAdaptiveJob[]> {
    const auth = requireActor(actor);
    const res = await this.db.query<JobRow>(
      `SELECT * FROM adaptive_acquisition_job WHERE workspace_id=$1 ORDER BY created_at DESC LIMIT $2`,
      [auth.workspaceId, Math.min(Math.max(1, limit), 100)],
    );
    return Object.freeze(res.rows.map(mapJob));
  }
}
