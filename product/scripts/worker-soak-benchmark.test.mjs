import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LeaseFencedJobQueue, runWorkerSoakBenchmark } from './worker-soak-benchmark.mjs';

test('runWorkerSoakBenchmark completes all jobs with zero duplicates, zero loss, and full crash lease recovery', async () => {
  const report = await runWorkerSoakBenchmark({
    workers: 4,
    jobCount: 60,
    workspaces: 3,
    crashEvery: 12,
    leaseDurationMs: 100,
  });

  assert.equal(report.totalJobs, 60);
  assert.equal(report.completedJobs, 60);
  assert.equal(report.lostJobs, 0);
  assert.equal(report.duplicateExecutions, 0);
  assert.equal(report.crossWorkspaceViolations, 0);
  assert.ok(report.injectedCrashCount > 0, 'expected simulated worker crashes');
  assert.equal(report.recoveredCrashedLeases, report.injectedCrashCount);
  assert.equal(report.staleCommitsRejected, report.injectedCrashCount);
  assert.ok(report.p95ClaimLatencyMs < 50, `p95 claim latency too high: ${report.p95ClaimLatencyMs}ms`);
});

test('LeaseFencedJobQueue rejects stale fence tokens and cross-workspace commit attempts', () => {
  const queue = new LeaseFencedJobQueue([{ id: 'job-1', workspaceId: 'ws-a' }]);

  const first = queue.claimNext('worker-1', 1000, 100);
  assert.equal(first.fenceToken, 1);

  // Lease expires and worker-2 takes over with fenceToken=2.
  const second = queue.claimNext('worker-2', 1200, 100);
  assert.equal(second.fenceToken, 2);

  // Cross-workspace attempt is rejected and counted.
  const wrongWs = queue.commitCompletion('job-1', 'worker-2', 'ws-b', 2);
  assert.equal(wrongWs.accepted, false);
  assert.equal(wrongWs.reason, 'WORKSPACE_MISMATCH');

  // Zombie worker-1 with stale fenceToken=1 is rejected.
  const stale = queue.commitCompletion('job-1', 'worker-1', 'ws-a', 1);
  assert.equal(stale.accepted, false);
  assert.equal(stale.reason, 'STALE_FENCE_TOKEN');

  // Active owner worker-2 commits cleanly.
  const ok = queue.commitCompletion('job-1', 'worker-2', 'ws-a', 2);
  assert.equal(ok.accepted, true);

  const summary = queue.summary();
  assert.equal(summary.completedJobs, 1);
  assert.equal(summary.duplicateExecutions, 0);
  assert.equal(summary.recoveredCrashedLeases, 1);
  assert.equal(summary.staleCommitsRejected, 1);
  assert.equal(summary.crossWorkspaceViolations, 1);
});
