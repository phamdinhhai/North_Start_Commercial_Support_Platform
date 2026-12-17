import { createHash, randomUUID } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import {
  AdaptiveAcquisitionError,
  requireAdaptiveActor,
  type AdaptiveAcquisitionMode,
  type AdaptiveRouteDescriptor,
  type AdaptiveRouteRegistry,
} from './adaptive-route-registry';

export type AdaptiveExecutionMode = 'offline_fixture' | 'live_authorized';

export interface RouteSelectionRequest {
  readonly provider: AdaptiveRouteDescriptor['provider'];
  readonly accountOrResource: string;
  readonly objectType: AdaptiveRouteDescriptor['objectType'];
  readonly desiredMode: AdaptiveAcquisitionMode;
  readonly requiredScopes: readonly string[];
  readonly executionMode: AdaptiveExecutionMode;
  readonly preferredRouteId?: string;
  readonly requestedBy: 'human_operator' | 'system_scheduler' | 'ai_agent_proposal';
  readonly maxCostEstimate?: AdaptiveRouteDescriptor['costEstimate'];
}

export interface RejectedRouteCandidate {
  readonly routeId: string;
  readonly routeFamily: AdaptiveRouteDescriptor['routeFamily'];
  readonly qualificationState: AdaptiveRouteDescriptor['qualificationState'];
  readonly reason: string;
}

export interface RouteSelectionDecision {
  readonly allowed: boolean;
  readonly selectedRoute: AdaptiveRouteDescriptor | null;
  readonly reason: string;
  readonly rejectedCandidates: readonly RejectedRouteCandidate[];
  readonly aiPermissionGrantForbidden: true;
}

export type AdaptiveJobStatus =
  | 'queued'
  | 'leased'
  | 'running'
  | 'partial'
  | 'completed'
  | 'failed'
  | 'backpressure_deferred'
  | 'denied'
  | 'expired';

export interface AdaptiveSyncJob {
  readonly jobId: string;
  readonly idempotencyKey: string;
  readonly workspaceId: string;
  readonly routeId: string;
  readonly provider: AdaptiveRouteDescriptor['provider'];
  readonly accountOrResource: string;
  readonly objectType: AdaptiveRouteDescriptor['objectType'];
  readonly mode: AdaptiveAcquisitionMode;
  readonly priorityRank: number;
  readonly status: AdaptiveJobStatus;
  readonly requestedBy: 'human_operator' | 'system_scheduler' | 'ai_agent_proposal';
  readonly partitionStart: string | null;
  readonly partitionEnd: string | null;
  readonly checkpointCursor: string | null;
  readonly attemptCount: number;
  readonly maxRetries: number;
  readonly leaseOwner: string | null;
  readonly leaseExpiresAt: string | null;
  readonly lastError: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

const COST_RANK: Readonly<Record<AdaptiveRouteDescriptor['costEstimate'], number>> = {
  zero_native: 0,
  low_api_quota: 1,
  medium_compute: 2,
  paid_external_gated: 3,
};

/** Higher urgency = lower priorityRank (1 = highest: ongoing events > enrichment > reconciliation/gap repair > backfill > manual). */
const MODE_PRIORITY_RANK: Readonly<Record<AdaptiveAcquisitionMode, number>> = {
  ongoing_events: 1,
  on_demand_enrichment: 2,
  reconciliation: 3,
  backfill: 4,
  manual_import: 5,
};

/**
 * §5 Deterministic Adaptive Policy Engine + Durable Job Scheduler.
 * - Selects ONLY qualified routes within active workspace authorization and cost ceiling
 * - Enforces that AI agents may propose jobs, NEVER grant permissions or pick unapproved routes
 * - Manages idempotent job queuing, exclusive leases, checkpoints, bounded retries,
 *   backpressure, stale-lease restart recovery, and missing date-partition gap detection
 */
export class AdaptivePolicyEngine {
  private readonly jobs = new Map<string, AdaptiveSyncJob>();
  private readonly jobByIdempotency = new Map<string, string>();

  constructor(
    private readonly registry: AdaptiveRouteRegistry,
    private readonly now: () => Date = () => new Date(),
    private readonly maxActiveJobsPerWorkspace = 5,
  ) {}

  selectRoute(actor: AuthContext | null, req: RouteSelectionRequest): RouteSelectionDecision {
    const auth = requireAdaptiveActor(actor);
    const candidates = this.registry.list(auth, {
      provider: req.provider,
      accountOrResource: req.accountOrResource,
      objectType: req.objectType,
    });
    const rejected: RejectedRouteCandidate[] = [];
    const eligible: AdaptiveRouteDescriptor[] = [];
    const maxCostRank = COST_RANK[req.maxCostEstimate ?? 'medium_compute'];

    for (const c of candidates) {
      if (req.preferredRouteId && c.routeId !== req.preferredRouteId) continue;

      if (c.qualificationState === 'RESEARCH_ONLY' || c.qualificationState === 'COMPARATIVE_NOT_ACTIVATED') {
        rejected.push({ routeId: c.routeId, routeFamily: c.routeFamily, qualificationState: c.qualificationState, reason: c.unavailableReason ?? `Route is ${c.qualificationState} and forbidden for operational selection` });
        continue;
      }
      if (c.qualificationState === 'EXPIRED' || c.qualificationState === 'DENIED' || c.qualificationState === 'SUSPENDED' || c.qualificationState === 'UNSUPPORTED') {
        rejected.push({ routeId: c.routeId, routeFamily: c.routeFamily, qualificationState: c.qualificationState, reason: c.unavailableReason ?? `Route qualification state is ${c.qualificationState}` });
        continue;
      }
      if (req.executionMode === 'live_authorized' && c.qualificationState !== 'QUALIFIED_LIVE') {
        rejected.push({ routeId: c.routeId, routeFamily: c.routeFamily, qualificationState: c.qualificationState, reason: 'Live execution requires QUALIFIED_LIVE route (OD-04 gated)' });
        continue;
      }
      if (!c.acquisitionModes.includes(req.desiredMode)) {
        rejected.push({ routeId: c.routeId, routeFamily: c.routeFamily, qualificationState: c.qualificationState, reason: `Route does not support acquisition mode ${req.desiredMode}` });
        continue;
      }
      const missingScopes = req.requiredScopes.filter((s) => !c.allowedScope.includes(s));
      if (missingScopes.length > 0) {
        rejected.push({ routeId: c.routeId, routeFamily: c.routeFamily, qualificationState: c.qualificationState, reason: `Missing authorized scopes: ${missingScopes.join(', ')}` });
        continue;
      }
      if (COST_RANK[c.costEstimate] > maxCostRank) {
        rejected.push({ routeId: c.routeId, routeFamily: c.routeFamily, qualificationState: c.qualificationState, reason: `Route cost tier ${c.costEstimate} exceeds policy ceiling` });
        continue;
      }
      eligible.push(c);
    }

    eligible.sort((a, b) => a.authorityPrecedence - b.authorityPrecedence || COST_RANK[a.costEstimate] - COST_RANK[b.costEstimate]);
    if (eligible.length === 0) {
      return Object.freeze({
        allowed: false,
        selectedRoute: null,
        reason: rejected.length > 0 ? rejected[0]!.reason : 'NO_QUALIFIED_ROUTE_AVAILABLE',
        rejectedCandidates: Object.freeze(rejected),
        aiPermissionGrantForbidden: true as const,
      });
    }
    return Object.freeze({
      allowed: true,
      selectedRoute: eligible[0]!,
      reason: 'QUALIFIED_ROUTE_SELECTED',
      rejectedCandidates: Object.freeze(rejected),
      aiPermissionGrantForbidden: true as const,
    });
  }

  enqueueJob(
    actor: AuthContext | null,
    req: RouteSelectionRequest & {
      readonly partitionStart?: string | null;
      readonly partitionEnd?: string | null;
      readonly maxRetries?: number;
      readonly idempotencySalt?: string;
    },
  ): { readonly decision: RouteSelectionDecision; readonly job: AdaptiveSyncJob | null; readonly deduplicated: boolean } {
    const auth = requireAdaptiveActor(actor);
    const decision = this.selectRoute(auth, req);
    if (!decision.allowed || !decision.selectedRoute) {
      return { decision, job: null, deduplicated: false };
    }
    const route = decision.selectedRoute;
    const idemKey = createHash('sha256')
      .update(`${auth.workspaceId}\0${route.routeId}\0${req.desiredMode}\0${req.partitionStart ?? ''}\0${req.partitionEnd ?? ''}\0${req.idempotencySalt ?? ''}`, 'utf8')
      .digest('hex')
      .slice(0, 32);

    const existingId = this.jobByIdempotency.get(idemKey);
    if (existingId) {
      const existing = this.jobs.get(existingId);
      if (existing && existing.status !== 'failed') {
        return { decision, job: existing, deduplicated: true };
      }
    }

    const activeCount = [...this.jobs.values()].filter(
      (j) => j.workspaceId === auth.workspaceId && (j.status === 'queued' || j.status === 'leased' || j.status === 'running'),
    ).length;
    const status: AdaptiveJobStatus = activeCount >= this.maxActiveJobsPerWorkspace ? 'backpressure_deferred' : 'queued';
    const ts = this.now().toISOString();
    const job: AdaptiveSyncJob = Object.freeze({
      jobId: randomUUID(),
      idempotencyKey: idemKey,
      workspaceId: auth.workspaceId,
      routeId: route.routeId,
      provider: route.provider,
      accountOrResource: route.accountOrResource,
      objectType: route.objectType,
      mode: req.desiredMode,
      priorityRank: MODE_PRIORITY_RANK[req.desiredMode],
      status,
      requestedBy: req.requestedBy,
      partitionStart: req.partitionStart ?? null,
      partitionEnd: req.partitionEnd ?? null,
      checkpointCursor: null,
      attemptCount: 0,
      maxRetries: Math.min(Math.max(1, Math.trunc(req.maxRetries ?? 3)), 5),
      leaseOwner: null,
      leaseExpiresAt: null,
      lastError: null,
      createdAt: ts,
      updatedAt: ts,
    });
    this.jobs.set(job.jobId, job);
    this.jobByIdempotency.set(idemKey, job.jobId);
    return { decision, job, deduplicated: false };
  }

  acquireLease(actor: AuthContext | null, jobId: string, workerId: string, ttlSeconds = 120): AdaptiveSyncJob {
    const auth = requireAdaptiveActor(actor);
    const existing = this.requireWorkspaceJob(auth, jobId);
    const nowMs = this.now().getTime();
    const leaseActive = existing.leaseExpiresAt !== null && Date.parse(existing.leaseExpiresAt) > nowMs;
    if ((existing.status === 'leased' || existing.status === 'running') && leaseActive && existing.leaseOwner !== workerId) {
      throw new AdaptiveAcquisitionError('LEASE_HELD', 409, `Job ${jobId} is actively leased by ${existing.leaseOwner}`);
    }
    if (existing.attemptCount >= existing.maxRetries && existing.status === 'failed') {
      throw new AdaptiveAcquisitionError('RETRY_BUDGET_EXHAUSTED', 409, `Job ${jobId} exceeded maxRetries`);
    }
    const updated: AdaptiveSyncJob = Object.freeze({
      ...existing,
      status: 'running',
      attemptCount: existing.attemptCount + 1,
      leaseOwner: workerId,
      leaseExpiresAt: new Date(nowMs + Math.max(10, ttlSeconds) * 1000).toISOString(),
      updatedAt: this.now().toISOString(),
    });
    this.jobs.set(jobId, updated);
    return updated;
  }

  saveCheckpoint(actor: AuthContext | null, jobId: string, workerId: string, cursor: string, status: 'running' | 'partial' | 'completed' = 'running'): AdaptiveSyncJob {
    const auth = requireAdaptiveActor(actor);
    const existing = this.requireWorkspaceJob(auth, jobId);
    if (existing.leaseOwner !== workerId) {
      throw new AdaptiveAcquisitionError('LEASE_OWNER_MISMATCH', 409, 'Only active lease owner may advance checkpoint');
    }
    const updated: AdaptiveSyncJob = Object.freeze({
      ...existing,
      status,
      checkpointCursor: cursor,
      leaseOwner: status === 'completed' ? null : workerId,
      leaseExpiresAt: status === 'completed' ? null : existing.leaseExpiresAt,
      updatedAt: this.now().toISOString(),
    });
    this.jobs.set(jobId, updated);
    return updated;
  }

  failJob(actor: AuthContext | null, jobId: string, workerId: string, reason: string, terminalStatus: 'failed' | 'expired' | 'denied' = 'failed'): AdaptiveSyncJob {
    const auth = requireAdaptiveActor(actor);
    const existing = this.requireWorkspaceJob(auth, jobId);
    if (existing.leaseOwner && existing.leaseOwner !== workerId) {
      throw new AdaptiveAcquisitionError('LEASE_OWNER_MISMATCH', 409, 'Only active lease owner may fail job');
    }
    const updated: AdaptiveSyncJob = Object.freeze({
      ...existing,
      status: terminalStatus,
      lastError: reason,
      leaseOwner: null,
      leaseExpiresAt: null,
      updatedAt: this.now().toISOString(),
    });
    this.jobs.set(jobId, updated);
    return updated;
  }

  /** Re-queues crashed/interrupted jobs whose lease TTL has expired, preserving their checkpointCursor. */
  recoverExpiredLeases(actor: AuthContext | null): readonly AdaptiveSyncJob[] {
    const auth = requireAdaptiveActor(actor);
    const nowMs = this.now().getTime();
    const recovered: AdaptiveSyncJob[] = [];
    for (const [id, job] of this.jobs.entries()) {
      if (job.workspaceId !== auth.workspaceId) continue;
      if ((job.status === 'running' || job.status === 'leased') && job.leaseExpiresAt && Date.parse(job.leaseExpiresAt) <= nowMs) {
        const nextStatus: AdaptiveJobStatus = job.attemptCount >= job.maxRetries ? 'failed' : 'queued';
        const next: AdaptiveSyncJob = Object.freeze({
          ...job,
          status: nextStatus,
          leaseOwner: null,
          leaseExpiresAt: null,
          lastError: nextStatus === 'failed' ? 'LEASE_EXPIRED_RETRY_BUDGET_EXHAUSTED' : 'RECOVERED_FROM_EXPIRED_LEASE',
          updatedAt: this.now().toISOString(),
        });
        this.jobs.set(id, next);
        recovered.push(next);
      }
    }
    return Object.freeze(recovered);
  }

  listJobs(actor: AuthContext | null): readonly AdaptiveSyncJob[] {
    const auth = requireAdaptiveActor(actor);
    return Object.freeze(
      [...this.jobs.values()]
        .filter((j) => j.workspaceId === auth.workspaceId)
        .sort((a, b) => a.priorityRank - b.priorityRank || a.createdAt.localeCompare(b.createdAt)),
    );
  }

  private requireWorkspaceJob(auth: AuthContext, jobId: string): AdaptiveSyncJob {
    const job = this.jobs.get(jobId);
    if (!job || job.workspaceId !== auth.workspaceId) {
      throw new AdaptiveAcquisitionError('JOB_NOT_FOUND', 404, `Job not found in workspace: ${jobId}`);
    }
    return job;
  }
}

/** Detects missing YYYY-MM-DD partitions inside an expected inclusive date window. */
export function detectMissingDatePartitions(
  expectedStart: string,
  expectedEnd: string,
  observedDays: ReadonlySet<string>,
): readonly string[] {
  const startMs = Date.parse(`${expectedStart}T00:00:00.000Z`);
  const endMs = Date.parse(`${expectedEnd}T00:00:00.000Z`);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || startMs > endMs) return [];
  const missing: string[] = [];
  for (let ms = startMs; ms <= endMs && missing.length < 366; ms += 86_400_000) {
    const iso = new Date(ms).toISOString().slice(0, 10);
    if (!observedDays.has(iso)) missing.push(iso);
  }
  return Object.freeze(missing);
}
