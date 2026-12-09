import { describe, expect, it, vi } from 'vitest';
import {
  buildLeadScope,
  reconcileAttentionAssociationScope,
  serializeConversationRef,
  type AttentionObligation,
} from '../../domain/attention/attention-obligation';
import type { SqlExecutor } from '../postgres/postgres.service';
import {
  createAttentionSourceLinkReconciler,
  reconcileAttentionForSourceLinkInTx,
  resolveAffectedLeadScopeKeys,
  type SourceEpisodeLinkAppendedInTx,
} from './attention-source-link-reconciler';

const WS = 'ws-recon-unit';
const CONN = '11111111-1111-4111-8111-111111111111';
const LEAD_A = '22222222-2222-4222-8222-222222222222';
const LEAD_B = '33333333-3333-4333-8333-333333333333';
const ENV_ID = '44444444-4444-4444-8444-444444444444';
const OB_ID = '55555555-5555-4555-8555-555555555555';
const CYCLE_ID = '66666666-6666-4666-8666-666666666666';

function makeObligation(overrides: Partial<AttentionObligation> = {}): AttentionObligation {
  const conversationRef = {
    workspaceId: WS,
    sourceSystem: 'pancake' as const,
    connectionId: CONN,
    pageId: 'page-1',
    nativeConversationId: 'conv-1',
  };
  return {
    obligationId: OB_ID,
    workspaceId: WS,
    conversationRef,
    conversationRefKey: serializeConversationRef(conversationRef),
    leadScope: buildLeadScope({ effectiveLeadId: LEAD_A, originLeadId: LEAD_A }),
    cycleId: CYCLE_ID,
    cycleNo: 1,
    revision: 2,
    lifecycleState: 'OPEN_SCHEDULED',
    chronologyStatus: 'ORDERED',
    lastHumanCloseAt: '2026-11-28T09:00:00.000Z',
    earliestUnansweredAt: '2026-11-28T10:00:00.000Z',
    latestTrustedInboundAt: '2026-11-28T10:00:00.000Z',
    latestSourceSequence: 'seq-1',
    policySnapshotId: null,
    policyRevision: 1,
    deadlineStatus: 'COMPUTED',
    dueAt: '2026-11-28T11:00:00.000Z',
    breachWarningAt: '2026-11-28T10:45:00.000Z',
    deadlineUnknownReason: null,
    isSynthetic: true,
    ...overrides,
  };
}

describe('reconcileAttentionAssociationScope (domain)', () => {
  it('flags active OPEN_SCHEDULED obligation as RECONCILIATION_REQUIRED without mutating scope or watermark', () => {
    const ob = makeObligation();
    const res = reconcileAttentionAssociationScope({
      obligation: ob,
      connectionId: CONN,
      receiptId: 'rcpt-1',
      envelopeId: ENV_ID,
      actorId: 'u-admin',
      action: 'link',
      linkVersion: 1,
    });

    expect(res.obligation.leadScope).toEqual(ob.leadScope);
    expect(res.obligation.conversationRefKey).toBe(ob.conversationRefKey);
    expect(res.obligation.lastHumanCloseAt).toBe(ob.lastHumanCloseAt);
    expect(res.obligation.revision).toBe(3);
    expect(res.obligation.lifecycleState).toBe('OPEN_UNSCHEDULED');
    expect(res.obligation.deadlineStatus).toBe('RECONCILIATION_REQUIRED');
    expect(res.obligation.dueAt).toBeNull();
    expect(res.obligation.breachWarningAt).toBeNull();
    expect(res.requiresDeadlineRecompute).toBe(false);
    expect(res.events).toEqual([
      {
        eventKind: 'AssociationScopeReconciled',
        obligationId: OB_ID,
        workspaceId: WS,
        cycleId: CYCLE_ID,
        connectionId: CONN,
        receiptId: 'rcpt-1',
        envelopeId: ENV_ID,
        occurredAt: null,
        sourceSequence: 'source_episode_link:v1',
        actorAuthority: 'authorized_operator',
        actorId: 'u-admin',
        reasonCode: 'SOURCE_LINK_REASSIGNED',
        staleRelativeToWatermark: false,
      },
    ]);
  });

  it('preserves CLOSED_HUMAN state and watermark while appending AssociationScopeReconciled', () => {
    const ob = makeObligation({
      lifecycleState: 'CLOSED_HUMAN',
      deadlineStatus: 'NOT_APPLICABLE',
      dueAt: null,
      breachWarningAt: null,
    });
    const res = reconcileAttentionAssociationScope({
      obligation: ob,
      connectionId: CONN,
      receiptId: 'rcpt-2',
      envelopeId: ENV_ID,
      actorId: 'u-admin',
      action: 'unlink',
      linkVersion: 2,
    });

    expect(res.obligation.lifecycleState).toBe('CLOSED_HUMAN');
    expect(res.obligation.deadlineStatus).toBe('NOT_APPLICABLE');
    expect(res.obligation.lastHumanCloseAt).toBe(ob.lastHumanCloseAt);
    expect(res.obligation.revision).toBe(3);
    expect(res.events[0].reasonCode).toBe('SOURCE_LINK_UNLINKED');
    expect(res.events[0].sourceSequence).toBe('source_episode_link:v2');
  });

  it('maps reject action to SOURCE_LINK_REJECTED reasonCode and validates linkVersion', () => {
    const ob = makeObligation({ lifecycleState: 'UNKNOWN', deadlineStatus: 'UNKNOWN' });
    const res = reconcileAttentionAssociationScope({
      obligation: ob,
      connectionId: CONN,
      receiptId: 'rcpt-3',
      envelopeId: ENV_ID,
      actorId: 'u-admin',
      action: 'reject',
      linkVersion: 3,
    });
    expect(res.obligation.lifecycleState).toBe('UNKNOWN');
    expect(res.obligation.deadlineStatus).toBe('RECONCILIATION_REQUIRED');
    expect(res.events[0].reasonCode).toBe('SOURCE_LINK_REJECTED');

    expect(() =>
      reconcileAttentionAssociationScope({
        obligation: ob,
        connectionId: CONN,
        receiptId: 'rcpt-3',
        envelopeId: ENV_ID,
        actorId: 'u-admin',
        action: 'reject',
        linkVersion: 0,
        }),
    ).toThrow('linkVersion');
  });
});

describe('attention-source-link-reconciler (infra unit)', () => {
  it('returns undefined when enabled === false (zero queries/writes when flag is OFF)', () => {
    expect(createAttentionSourceLinkReconciler({ enabled: false })).toBeUndefined();
    expect(createAttentionSourceLinkReconciler({ enabled: true })).toBeDefined();
  });

  it('resolves deterministic sorted affected lead scope keys for link, unlink, and reject', () => {
    expect(
      resolveAffectedLeadScopeKeys({
        originLeadId: LEAD_B,
        previousEffectiveLeadId: null,
        previousAction: null,
        effectiveLeadId: LEAD_A,
        action: 'link',
      }),
    ).toEqual([`lead:${LEAD_A}`, `lead:${LEAD_B}`].sort());

    expect(
      resolveAffectedLeadScopeKeys({
        originLeadId: LEAD_B,
        previousEffectiveLeadId: LEAD_A,
        previousAction: 'link',
        effectiveLeadId: null,
        action: 'unlink',
      }),
    ).toEqual([`lead:${LEAD_A}`, 'unlinked:conversation'].sort());

    expect(
      resolveAffectedLeadScopeKeys({
        originLeadId: LEAD_B,
        previousEffectiveLeadId: null,
        previousAction: null,
        effectiveLeadId: null,
        action: 'reject',
      }),
    ).toEqual([`lead:${LEAD_B}`, 'unlinked:conversation'].sort());
  });

  it('skips cleanly when receipt has no supported ConversationRef (zero Attention queries)', async () => {
    const query = vi.fn().mockResolvedValueOnce({
      rows: [{ native_system: null, page_id: null, conversation_id: null }],
    });
    const tx: SqlExecutor = { query };
    const event: SourceEpisodeLinkAppendedInTx = {
      ctx: { workspaceId: WS, userId: 'u-admin', role: 'admin', isDemo: false },
      linkId: '77777777-7777-4777-8777-777777777777',
      connectionId: CONN,
      receiptId: 'rcpt-no-conv',
      envelopeId: ENV_ID,
      leadId: LEAD_A,
      originLeadId: LEAD_B,
      previousEffectiveLeadId: null,
      previousAction: null,
      effectiveLeadId: LEAD_A,
      action: 'link',
      version: 1,
    };

    await reconcileAttentionForSourceLinkInTx(tx, event);
    expect(query).toHaveBeenCalledTimes(1);
    expect(String(query.mock.calls[0][0])).toContain('FROM source_receipt');
  });
});
