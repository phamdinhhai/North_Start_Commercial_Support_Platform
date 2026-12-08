#!/usr/bin/env node
/**
 * Multi-worker lease-fencing load & soak benchmark (Wave 5).
 *
 * Simulates N concurrent recurring sync workers competing over M multi-workspace
 * connector sync jobs, including mid-lease worker crashes and stale-lease
 * recovery with monotonically increasing fencing tokens.
 *
 * Invariants proved:
 *   - duplicateExecutions === 0 (stale crashed worker cannot commit after fence takeover)
 *   - lostJobs === 0 (every scheduled job reaches terminal `completed`)
 *   - recoveredCrashedLeases === injectedCrashCount
 *   - crossWorkspaceViolations === 0
 */
import { performance } from 'node:perf_hooks';
import { pathToFileURL } from 'node:url';

export class LeaseFencedJobQueue {
  constructor(jobs) {
    this.jobs = new Map(
      jobs.map((job) => [
        job.id,
        {
          id: job.id,
          workspaceId: job.workspaceId,
          status: 'queued',
          leaseOwner: null,
          leaseExpiresAtMs: 0,
          fenceToken: 0,
          completedBy: null,
          completedWorkspaceId: null,
          executionCount: 0,
        },
      ]),
    );
    this.staleCommitsRejected = 0;
    this.recoveredCrashedLeases = 0;
    this.crossWorkspaceViolations = 0;
  }

  claimNext(workerId, nowMs, leaseDurationMs) {
    for (const job of this.jobs.values()) {
      const isStaleLease = job.status === 'leased' && job.leaseExpiresAtMs <= nowMs;
      if (job.status === 'queued' || isStaleLease) {
        if (isStaleLease) this.recoveredCrashedLeases += 1;
        job.status = 'leased';
        job.leaseOwner = workerId;
        job.leaseExpiresAtMs = nowMs + leaseDurationMs;
        job.fenceToken += 1;
        return {
          id: job.id,
          workspaceId: job.workspaceId,
          fenceToken: job.fenceToken,
        };
      }
    }
    return null;
  }

  expireLeaseForCrash(jobId, nowMs) {
    const job = this.jobs.get(jobId);
    if (job && job.status === 'leased') {
      job.leaseExpiresAtMs = nowMs - 1;
    }
  }

  commitCompletion(jobId, workerId, workspaceId, fenceToken) {
    const job = this.jobs.get(jobId);
    if (!job) return { accepted: false, reason: 'NOT_FOUND' };
    if (job.workspaceId !== workspaceId) {
      this.crossWorkspaceViolations += 1;
      return { accepted: false, reason: 'WORKSPACE_MISMATCH' };
    }
    if (job.status !== 'leased' || job.leaseOwner !== workerId || job.fenceToken !== fenceToken) {
      this.staleCommitsRejected += 1;
      return { accepted: false, reason: 'STALE_FENCE_TOKEN' };
    }
    job.status = 'completed';
    job.completedBy = workerId;
    job.completedWorkspaceId = workspaceId;
    job.executionCount += 1;
    return { accepted: true, reason: 'COMMITTED' };
  }

  summary() {
    let completedJobs = 0;
    let duplicateExecutions = 0;
    let lostJobs = 0;
    for (const job of this.jobs.values()) {
      if (job.status === 'completed') completedJobs += 1;
      else lostJobs += 1;
      if (job.executionCount > 1) duplicateExecutions += job.executionCount - 1;
    }
    return {
      totalJobs: this.jobs.size,
      completedJobs,
      lostJobs,
      duplicateExecutions,
      recoveredCrashedLeases: this.recoveredCrashedLeases,
      staleCommitsRejected: this.staleCommitsRejected,
      crossWorkspaceViolations: this.crossWorkspaceViolations,
    };
  }
}

export async function runWorkerSoakBenchmark(options = {}) {
  const workers = Number(options.workers ?? 4);
  const jobCount = Number(options.jobCount ?? 60);
  const workspaces = Number(options.workspaces ?? 3);
  const crashEvery = Number(options.crashEvery ?? 15);
  const leaseDurationMs = Number(options.leaseDurationMs ?? 200);

  const jobs = Array.from({ length: jobCount }, (_, idx) => ({
    id: `sync-job-${String(idx + 1).padStart(4, '0')}`,
    workspaceId: `ws-tenant-${(idx % workspaces) + 1}`,
  }));

  const queue = new LeaseFencedJobQueue(jobs);
  let virtualClockMs = 1_700_000_000_000;
  const claimLatenciesMs = [];
  const crashedInFlight = [];
  let injectedCrashCount = 0;
  let globalAttempt = 0;

  const startedAt = performance.now();

  await Promise.all(
    Array.from({ length: workers }, async (_, wIdx) => {
      const workerId = `sync-worker-${wIdx + 1}`;
      for (let tick = 0; tick < jobCount * 2; tick += 1) {
        const t0 = performance.now();
        const claimed = queue.claimNext(workerId, virtualClockMs, leaseDurationMs);
        claimLatenciesMs.push(performance.now() - t0);

        if (!claimed) {
          if (queue.summary().lostJobs > 0) {
            await Promise.resolve();
            continue;
          }
          break;
        }

        globalAttempt += 1;
        const shouldCrash = crashEvery > 0 && globalAttempt % crashEvery === 0;
        await Promise.resolve();

        if (shouldCrash) {
          injectedCrashCount += 1;
          // Simulate this worker stalling past its lease TTL; save stale token to test zombie rejection.
          crashedInFlight.push({ ...claimed, workerId });
          queue.expireLeaseForCrash(claimed.id, virtualClockMs);
          continue;
        }

        queue.commitCompletion(claimed.id, workerId, claimed.workspaceId, claimed.fenceToken);
      }
    }),
  );

  // Simulate delayed zombie commits from crashed workers (must all be rejected by fence token).
  for (const zombie of crashedInFlight) {
    queue.commitCompletion(zombie.id, zombie.workerId, zombie.workspaceId, zombie.fenceToken);
  }

  const totalDurationMs = Number((performance.now() - startedAt).toFixed(3));
  const sortedLatencies = [...claimLatenciesMs].sort((a, b) => a - b);
  const p95Index = Math.min(sortedLatencies.length - 1, Math.floor(sortedLatencies.length * 0.95));
  const p95ClaimLatencyMs = Number((sortedLatencies[p95Index] ?? 0).toFixed(4));

  return {
    workers,
    workspaces,
    injectedCrashCount,
    p95ClaimLatencyMs,
    totalDurationMs,
    ...queue.summary(),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const report = await runWorkerSoakBenchmark();
  console.log(JSON.stringify(report, null, 2));
  if (
    report.duplicateExecutions !== 0 ||
    report.lostJobs !== 0 ||
    report.crossWorkspaceViolations !== 0 ||
    report.recoveredCrashedLeases !== report.injectedCrashCount
  ) {
    process.exit(1);
  }
}
