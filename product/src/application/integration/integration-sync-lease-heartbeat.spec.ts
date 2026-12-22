import { describe, expect, it } from 'vitest';
import { InMemoryIntegrationSyncJobStore } from '../../ports/integration-sync';

describe('Wave J Connector Lease Heartbeat Renewal', () => {
  it('renews an active lease via heartbeat so long-running TikTok/Pancake syncs do not expire mid-flight', async () => {
    let currentTime = new Date('2026-12-22T06:00:00.000Z');
    const store = new InMemoryIntegrationSyncJobStore(() => currentTime);
    const workspaceId = 'cong-ty-co-phan-losa247';
    const connectionId = '11111111-1111-4111-8111-111111111111';

    const { job } = await store.createOrReplayJob({
      workspaceId,
      connectionId,
      provider: 'tiktok_ads',
      mode: 'initial',
      executionMode: 'live',
      idempotencyKey: 'heartbeat-1',
      requestFingerprint: 'fp-heartbeat',
      requestedBy: 'admin-1',
    });

    const lease = await store.claimLease(workspaceId, job.syncJobId, 'worker-hb', 60_000);
    expect(lease).not.toBeNull();

    // Advance 45s and renew lease by 60s -> new expiry at +105s
    currentTime = new Date('2026-12-22T06:00:45.000Z');
    expect(await store.renewLease(workspaceId, job.syncJobId, lease!.leaseToken, 60_000)).toBe('2026-12-22T06:01:45.000Z');

    // At +90s (past original 60s expiry, inside renewed 105s window) lease stays intact
    currentTime = new Date('2026-12-22T06:01:30.000Z');
    expect(await store.recoverExpiredLeases(currentTime)).toHaveLength(0);

    // Wrong lease token cannot renew
    expect(await store.renewLease(workspaceId, job.syncJobId, 'wrong-token', 60_000)).toBeNull();

    // Completing job succeeds with original lease token
    const done = await store.completeJob(workspaceId, job.syncJobId, lease!.leaseToken, {
      state: 'COMPLETED',
      counts: { pagesProcessed: 4, recordsAcquired: 2500, recordsPersisted: 2500, newlyAdmitted: 2500, duplicates: 0, failedRecords: 0 },
      nextAction: 'Completed without lease conflict.',
    });
    expect(done.state).toBe('COMPLETED');
    expect(done.counts.recordsAcquired).toBe(2500);
  });
});
