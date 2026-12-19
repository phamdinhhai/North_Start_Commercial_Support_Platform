import type { AuthContext } from '../../ports/auth';
import { DurableAdaptiveError, type DurableAdaptiveJob, type DurableAdaptiveRoute } from '../../ports/adaptive-acquisition';
import type {
  AdaptiveAcquisitionStorePort,
  AdaptiveGovernanceStorePort,
  AdaptiveRepairProposalView,
  CrossRouteReconcilerPort,
} from '../../ports/adaptive-runtime-ports';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

export interface VerifyGapResolutionInput {
  readonly proposalId: string;
  readonly expectedCanonicalKeys?: readonly string[];
  readonly recoveryJobId?: string;
}

export interface VerifyGapResolutionResult {
  readonly proposalId: string;
  readonly recoveryJobId: string;
  readonly gapStatus: 'DATA_GAP_RESOLVED' | 'REPAIR_PROPOSAL_COMPLETED_AWAITING_MISSING_RECORDS';
  readonly dataGapResolved: boolean;
  readonly verifiedCount: number;
  readonly provenanceReceiptCount: number;
  readonly missingKeys: readonly string[];
  readonly rejectedReasons: Readonly<Record<string, string>>;
}

function validateScopeAndImmutableKeys(
  proposal: AdaptiveRepairProposalView,
  route: DurableAdaptiveRoute,
  callerKeysRaw: readonly string[] | undefined,
): { readonly immutableKeys: readonly string[]; readonly pStart: string; readonly pEnd: string } {
  const scope = proposal.requestedScope ?? {};
  const rawImmutable = Array.isArray(scope.missingCanonicalKeys) ? scope.missingCanonicalKeys : [];
  const immutableKeys = [...new Set(
    rawImmutable.filter((k): k is string => typeof k === 'string' && k.trim().length > 0).map((k) => k.trim()),
  )];
  if (immutableKeys.length === 0) {
    throw new DurableAdaptiveError(
      'GAP_EVIDENCE_REQUIRED',
      400,
      'Repair proposal must carry immutable missingCanonicalKeys evidence recorded at creation',
    );
  }
  const callerKeys = [...new Set(
    (Array.isArray(callerKeysRaw) ? callerKeysRaw : [])
      .filter((k): k is string => typeof k === 'string' && k.trim().length > 0)
      .map((k) => k.trim()),
  )];
  if (callerKeys.length > 0) {
    const immutableSet = new Set(immutableKeys);
    if (callerKeys.length !== immutableKeys.length || callerKeys.some((k) => !immutableSet.has(k))) {
      throw new DurableAdaptiveError(
        'IMMUTABLE_GAP_EVIDENCE_MISMATCH',
        400,
        'Caller expectedCanonicalKeys must exactly match proposal immutable missingCanonicalKeys',
      );
    }
  }
  const scopeResource = typeof scope.accountOrResource === 'string' ? scope.accountOrResource.trim() : '';
  if (scopeResource && scopeResource !== route.accountOrResource) {
    throw new DurableAdaptiveError('RESOURCE_SCOPE_MISMATCH', 400, 'Proposal accountOrResource does not match bound route resource');
  }
  const requiredPrefix = `${proposal.provider}|${proposal.objectType}|${route.accountOrResource}|`;
  if (immutableKeys.some((k) => !k.startsWith(requiredPrefix))) {
    throw new DurableAdaptiveError('KEY_SCOPE_MISMATCH', 400, `All immutable missing keys must match ${requiredPrefix}`);
  }
  const pStart = typeof scope.partitionStart === 'string'
    ? scope.partitionStart.trim()
    : (typeof scope.partitionDay === 'string' ? scope.partitionDay.trim() : '');
  const pEnd = typeof scope.partitionEnd === 'string' ? scope.partitionEnd.trim() : pStart;
  if (!ISO_DAY_RE.test(pStart) || !ISO_DAY_RE.test(pEnd) || pEnd < pStart) {
    throw new DurableAdaptiveError('GAP_PARTITION_SCOPE_REQUIRED', 400, 'Proposal must declare valid partitionStart/partitionEnd YYYY-MM-DD bounds');
  }
  return { immutableKeys, pStart, pEnd };
}

function validateRecoveryJob(
  proposal: AdaptiveRepairProposalView,
  jobs: readonly DurableAdaptiveJob[],
  recoveryJobIdRaw: string | undefined,
): DurableAdaptiveJob {
  const recoveryJobId = (typeof recoveryJobIdRaw === 'string' && recoveryJobIdRaw.trim())
    ? recoveryJobIdRaw.trim()
    : proposal.dispatchedJobId;
  if (!recoveryJobId || !UUID_RE.test(recoveryJobId)) {
    throw new DurableAdaptiveError('RECOVERY_EXECUTION_REQUIRED', 409, 'A completed recoveryJobId is required to prove gap resolution');
  }
  const job = jobs.find((j) => j.jobId === recoveryJobId);
  if (!job) throw new DurableAdaptiveError('RECOVERY_JOB_NOT_FOUND', 404);
  if (job.routeId !== proposal.routeId) {
    throw new DurableAdaptiveError('RECOVERY_JOB_ROUTE_MISMATCH', 400, 'Recovery job routeId does not match proposal routeId');
  }
  if (job.status !== 'completed') {
    throw new DurableAdaptiveError('RECOVERY_JOB_NOT_COMPLETED', 409, `Recovery job status is ${job.status}`);
  }
  if (job.executionReceipt?.syntheticControlPlaneOnly === true) {
    throw new DurableAdaptiveError(
      'SYNTHETIC_CONTROL_PLANE_CANNOT_RESOLVE_GAP',
      409,
      'Synthetic control-plane dispatch alone cannot prove data gap resolution',
    );
  }
  const proposalCreatedMs = Date.parse(proposal.createdAt);
  const jobUpdatedMs = Date.parse(job.updatedAt);
  if (!Number.isFinite(jobUpdatedMs) || jobUpdatedMs < proposalCreatedMs) {
    throw new DurableAdaptiveError(
      'STALE_RECOVERY_JOB',
      409,
      'Recovery job completed prior to gap proposal creation cannot satisfy recovery',
    );
  }
  return job;
}

/**
 * W01-08 Strict Gap Resolution Verifier.
 * Binds `DATA_GAP_RESOLVED` to immutable missing-record evidence, approved resource/partition,
 * an actual completed non-synthetic-control-plane recovery execution, and canonical provenance
 * ingested at or after the recovery execution start. Existing pre-proposal records are rejected.
 */
export async function verifyDurableGapResolution(
  ctx: AuthContext,
  deps: {
    readonly acquisition: AdaptiveAcquisitionStorePort;
    readonly governance: AdaptiveGovernanceStorePort;
    readonly reconciler: CrossRouteReconcilerPort;
  },
  input: VerifyGapResolutionInput,
): Promise<VerifyGapResolutionResult> {
  if (ctx.role !== 'admin') throw new DurableAdaptiveError('FORBIDDEN', 403);
  if (!UUID_RE.test(input.proposalId)) throw new DurableAdaptiveError('INPUT_INVALID', 400);

  const proposals = await deps.governance.listRepairProposals(ctx);
  const proposal = proposals.find((p) => p.proposalId === input.proposalId);
  if (!proposal) throw new DurableAdaptiveError('PROPOSAL_NOT_FOUND', 404);
  if (proposal.status !== 'dispatched' && proposal.status !== 'completed') {
    throw new DurableAdaptiveError('PROPOSAL_NOT_DISPATCHED', 409);
  }

  const [routes, jobs] = await Promise.all([
    deps.acquisition.listRoutes(ctx),
    deps.acquisition.listJobs(ctx, 200),
  ]);
  const route = routes.find((r) => r.routeId === proposal.routeId);
  if (!route) throw new DurableAdaptiveError('ROUTE_NOT_FOUND', 404);

  const { immutableKeys, pStart, pEnd } = validateScopeAndImmutableKeys(proposal, route, input.expectedCanonicalKeys);
  const recoveryJob = validateRecoveryJob(proposal, jobs, input.recoveryJobId);

  if (!deps.reconciler.getRecord) {
    return {
      proposalId: proposal.proposalId,
      recoveryJobId: recoveryJob.jobId,
      gapStatus: 'REPAIR_PROPOSAL_COMPLETED_AWAITING_MISSING_RECORDS',
      dataGapResolved: false,
      verifiedCount: 0,
      provenanceReceiptCount: 0,
      missingKeys: immutableKeys,
      rejectedReasons: Object.fromEntries(immutableKeys.map((k) => [k, 'RECONCILER_UNAVAILABLE'])),
    };
  }

  const proposalCreatedMs = Date.parse(proposal.createdAt);
  const jobCreatedMs = Date.parse(recoveryJob.createdAt);
  const ingestionFloorMs = Math.max(proposalCreatedMs, Number.isFinite(jobCreatedMs) ? jobCreatedMs : proposalCreatedMs);

  const missingKeys: string[] = [];
  const rejectedReasons: Record<string, string> = {};
  let verifiedCount = 0;
  let provenanceReceiptCount = 0;

  for (const key of immutableKeys) {
    const rec = await deps.reconciler.getRecord(ctx, key);
    if (!rec) {
      missingKeys.push(key);
      rejectedReasons[key] = 'MISSING_IN_CANONICAL_STORE';
      continue;
    }
    if (rec.resolvedFields.syntheticControlPlaneOnly === true) {
      missingKeys.push(key);
      rejectedReasons[key] = 'SYNTHETIC_CONTROL_PLANE_ONLY';
      continue;
    }
    if (rec.lifecycleState && rec.lifecycleState !== 'active') {
      missingKeys.push(key);
      rejectedReasons[key] = 'RECORD_NOT_ACTIVE';
      continue;
    }
    if (rec.provider !== proposal.provider || rec.objectType !== proposal.objectType || rec.accountOrResource !== route.accountOrResource) {
      missingKeys.push(key);
      rejectedReasons[key] = 'RESOURCE_PROVENANCE_MISMATCH';
      continue;
    }
    if (!rec.partitionDay || rec.partitionDay < pStart || rec.partitionDay > pEnd) {
      missingKeys.push(key);
      rejectedReasons[key] = 'PARTITION_OUT_OF_SCOPE';
      continue;
    }
    if (!Array.isArray(rec.observedViaRoutes) || !rec.observedViaRoutes.includes(proposal.routeId)) {
      missingKeys.push(key);
      rejectedReasons[key] = 'ROUTE_PROVENANCE_MISMATCH';
      continue;
    }
    if (!Array.isArray(rec.receiptIds) || rec.receiptIds.length === 0) {
      missingKeys.push(key);
      rejectedReasons[key] = 'MISSING_CANONICAL_RECEIPT_PROVENANCE';
      continue;
    }
    const ingestedMs = rec.lastIngestedAt ? Date.parse(rec.lastIngestedAt) : NaN;
    if (!Number.isFinite(ingestedMs) || ingestedMs < ingestionFloorMs) {
      missingKeys.push(key);
      rejectedReasons[key] = 'PREEXISTING_RECORD_BEFORE_RECOVERY';
      continue;
    }
    verifiedCount += 1;
    provenanceReceiptCount += rec.receiptIds.length;
  }

  const resolved = missingKeys.length === 0 && verifiedCount === immutableKeys.length;
  if (resolved) {
    await deps.governance.markProposalDispatched(
      ctx,
      proposal.proposalId,
      recoveryJob.jobId,
      {
        ...(proposal.reconciliationSummary ?? {}),
        gapStatus: 'DATA_GAP_RESOLVED',
        recoveryJobId: recoveryJob.jobId,
        partitionStart: pStart,
        partitionEnd: pEnd,
        accountOrResource: route.accountOrResource,
        verifiedCount,
        provenanceReceiptCount,
        verifiedKeys: immutableKeys,
      },
      'completed',
    );
  }

  return {
    proposalId: proposal.proposalId,
    recoveryJobId: recoveryJob.jobId,
    gapStatus: resolved ? 'DATA_GAP_RESOLVED' : 'REPAIR_PROPOSAL_COMPLETED_AWAITING_MISSING_RECORDS',
    dataGapResolved: resolved,
    verifiedCount,
    provenanceReceiptCount,
    missingKeys,
    rejectedReasons,
  };
}
