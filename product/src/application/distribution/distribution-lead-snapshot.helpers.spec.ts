import { describe, expect, it, vi } from 'vitest';
import type { LeadId } from '../../domain/lead/lead';
import type { DistributionTransaction } from '../../ports/distribution';
import { resolveAuthoritativeLeadSnapshot } from './distribution-lifecycle.helpers';

const WS_ID = 'ws-stale-unit';
const LEAD_ID = '33333333-3333-4333-8333-333333333333' as LeadId;

describe('resolveAuthoritativeLeadSnapshot — transaction-local Lead fence', () => {
  it('rejects cross-workspace authoritative Lead row fail-closed (I-09)', async () => {
    const tx = {
      findAuthoritativeLeadForShare: vi.fn(async () => ({
        leadId: LEAD_ID,
        workspaceId: 'ws-foreign',
        status: 'New' as const,
        ownerUserId: null,
        version: 1,
      })),
    } as unknown as DistributionTransaction;

    const res = await resolveAuthoritativeLeadSnapshot(
      tx,
      WS_ID,
      { leadId: LEAD_ID, workspaceId: WS_ID, status: 'New', leadVersion: 1 },
      'propose_fence',
    );
    expect(res).toMatchObject({ ok: false, code: 'WORKSPACE_MISMATCH' });
  });

  it('rejects missing authoritative row when leadVersion was supplied, and preserves synthetic snapshot when no lead row exists and leadVersion is omitted', async () => {
    const tx = {
      findAuthoritativeLeadForShare: vi.fn(async () => null),
    } as unknown as DistributionTransaction;

    const withVersion = await resolveAuthoritativeLeadSnapshot(
      tx,
      WS_ID,
      { leadId: LEAD_ID, workspaceId: WS_ID, status: 'New', leadVersion: 1 },
      'propose_fence',
    );
    expect(withVersion).toMatchObject({ ok: false, code: 'LEAD_SNAPSHOT_STALE' });

    const withoutVersion = await resolveAuthoritativeLeadSnapshot(
      tx,
      WS_ID,
      { leadId: LEAD_ID, workspaceId: WS_ID, status: 'New', productId: 'prod-1', branchId: 'br-1' },
      'propose_fence',
    );
    expect(withoutVersion).toEqual({
      ok: true,
      lead: { leadId: LEAD_ID, workspaceId: WS_ID, status: 'New', productId: 'prod-1', branchId: 'br-1' },
    });
  });

  it('rejects stale revision/owner/status in propose_fence mode while preserving productId/branchId when aligned', async () => {
    const tx = {
      findAuthoritativeLeadForShare: vi.fn(async () => ({
        leadId: LEAD_ID,
        workspaceId: WS_ID,
        status: 'New' as const,
        ownerUserId: null,
        version: 2,
      })),
    } as unknown as DistributionTransaction;

    const okRes = await resolveAuthoritativeLeadSnapshot(
      tx,
      WS_ID,
      { leadId: LEAD_ID, workspaceId: WS_ID, status: 'New', existingOwnerUserId: null, leadVersion: 2, productId: 'p1', branchId: 'b1' },
      'propose_fence',
    );
    expect(okRes).toEqual({
      ok: true,
      lead: { leadId: LEAD_ID, workspaceId: WS_ID, status: 'New', existingOwnerUserId: null, leadVersion: 2, productId: 'p1', branchId: 'b1' },
    });

    const staleRev = await resolveAuthoritativeLeadSnapshot(
      tx,
      WS_ID,
      { leadId: LEAD_ID, workspaceId: WS_ID, status: 'New', existingOwnerUserId: null, leadVersion: 1, productId: 'p1', branchId: 'b1' },
      'propose_fence',
    );
    expect(staleRev).toMatchObject({ ok: false, code: 'LEAD_SNAPSHOT_STALE' });
  });

  it('fails closed on unrecognized persisted Lead status rather than falling back to synthetic snapshot', async () => {
    const tx = {
      findAuthoritativeLeadForShare: vi.fn(async () => ({
        leadId: LEAD_ID,
        workspaceId: WS_ID,
        status: 'CorruptedFutureStatus',
        ownerUserId: null,
        version: 4,
      })),
    } as unknown as DistributionTransaction;

    // Even when caller omitted leadVersion and supplied status: 'New', persisted invalid status MUST fail closed.
    const proposeRes = await resolveAuthoritativeLeadSnapshot(
      tx,
      WS_ID,
      { leadId: LEAD_ID, workspaceId: WS_ID, status: 'New', existingOwnerUserId: null },
      'propose_fence',
    );
    expect(proposeRes).toMatchObject({ ok: false, code: 'LEAD_STATE_INELIGIBLE' });

    const staleRes = await resolveAuthoritativeLeadSnapshot(
      tx,
      WS_ID,
      { leadId: LEAD_ID, workspaceId: WS_ID, status: 'New', existingOwnerUserId: null },
      'stale_evaluate',
    );
    expect(staleRes).toMatchObject({ ok: false, code: 'LEAD_STATE_INELIGIBLE' });
  });

  it('normalizes authoritative returned leadId and ownerUserId consistently', async () => {
    const ownerUuid = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const tx = {
      findAuthoritativeLeadForShare: vi.fn(async () => ({
        leadId: ` ${LEAD_ID.toUpperCase()} ` as LeadId,
        workspaceId: WS_ID,
        status: 'New' as const,
        ownerUserId: `  ${ownerUuid.toUpperCase()}  `,
        version: 2,
      })),
    } as unknown as DistributionTransaction;

    const res = await resolveAuthoritativeLeadSnapshot(
      tx,
      WS_ID,
      { leadId: LEAD_ID, workspaceId: WS_ID, status: 'New', existingOwnerUserId: ownerUuid, leadVersion: 2 },
      'propose_fence',
    );
    expect(res).toEqual({
      ok: true,
      lead: {
        leadId: LEAD_ID,
        workspaceId: WS_ID,
        status: 'New',
        existingOwnerUserId: ownerUuid,
        leadVersion: 2,
      },
    });
  });
});
