import { describe, expect, it, vi } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import {
  createHmacContentDigester,
  type WorkspaceDigestKey,
  type WorkspaceKeyring,
} from '../../domain/content-digest/content-digester';
import type {
  AttentionCommandResult,
  AttentionLockedLeadAuthority,
  AttentionStore,
} from '../../ports/conversation-attention';
import { buildLeadScope } from '../../domain/attention/attention-obligation';
import { ConversationAttentionService } from './conversation-attention.service';

const WS = 'ws-1';
const OTHER_WS = 'ws-2';
const CONN_ID = '11111111-1111-4111-8111-111111111111';
const OB_ID = '33333333-3333-4333-8333-333333333333';
const RECON_EV_ID = '44444444-4444-4444-8444-444444444444';
const LEAD_EFF = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const LEAD_ORIG = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

const adminCtx: AuthContext = { workspaceId: WS, userId: 'u-admin', role: 'admin', isDemo: false };
const managerCtx: AuthContext = { workspaceId: WS, userId: 'u-mgr', role: 'manager', isDemo: false };
const salesOwnerCtx: AuthContext = { workspaceId: WS, userId: 'u-sales-1', role: 'sales', isDemo: false };
const viewerCtx: AuthContext = { workspaceId: WS, userId: 'u-viewer', role: 'viewer', isDemo: false };
const demoCtx: AuthContext = { workspaceId: WS, userId: 'u-demo', role: 'admin', isDemo: true };

function makeDigester() {
  const key: WorkspaceDigestKey = { kid: 'k1', secret: new Uint8Array(32).fill(7) };
  const keyring: WorkspaceKeyring = {
    activeKey: () => key,
    key: (_ws, kid) => (kid === 'k1' ? key : null),
  };
  return createHmacContentDigester(keyring);
}

function makeMockStore(
  lockedLeadsOverride?: AttentionLockedLeadAuthority[],
  scopeOverride?: ReturnType<typeof buildLeadScope>,
): AttentionStore {
  const stubResult: AttentionCommandResult = {
    obligation: {
      obligationId: OB_ID,
      workspaceId: WS,
      conversationRef: {
        workspaceId: WS,
        sourceSystem: 'pancake',
        connectionId: CONN_ID,
        pageId: 'p1',
        nativeConversationId: 'c1',
      },
      leadScope: scopeOverride ?? buildLeadScope({ effectiveLeadId: LEAD_EFF, originLeadId: LEAD_ORIG }),
      cycleId: 'cyc-1',
      cycleNo: 1,
      revision: 3,
      lifecycleState: 'UNKNOWN',
      effectiveLifecycleState: 'UNKNOWN',
      chronologyStatus: 'ORDERED',
      lastHumanCloseAt: null,
      earliestUnansweredAt: '2026-11-28T10:00:00.000Z',
      latestTrustedInboundAt: '2026-11-28T10:00:00.000Z',
      policySnapshotId: null,
      policyRevision: null,
      deadlineStatus: 'UNKNOWN',
      dueAt: null,
      breachWarningAt: null,
      deadlineUnknownReason: 'RECONCILIATION_HELD_UNKNOWN',
      isSynthetic: true,
      completeness: 'UNKNOWN',
      verification: 'UNVERIFIED',
    },
    events: [],
    idempotentReplay: false,
  };

  return {
    listObligations: vi.fn().mockResolvedValue({
      items: [],
      nextCursor: null,
      asOf: '2026-11-28T10:00:00.000Z',
      completeness: 'UNKNOWN',
      verification: 'UNVERIFIED',
    }),
    listLeadObligations: vi.fn().mockResolvedValue({
      items: [],
      completeness: 'UNKNOWN',
      verification: 'UNVERIFIED',
    }),
    observeReceipt: vi.fn(),
    closeWithHumanReply: vi.fn(),
    archiveObligation: vi.fn(),
    reopenObligation: vi.fn(),
    resolveReconciliation: vi.fn().mockImplementation(async (ctx, _input, _payload, _digester, authorize) => {
      const scope = scopeOverride ?? buildLeadScope({ effectiveLeadId: LEAD_EFF, originLeadId: LEAD_ORIG });
      const locked = lockedLeadsOverride ?? [
        { workspaceId: WS, leadId: LEAD_EFF, ownerUserId: 'u-sales-1' },
        { workspaceId: WS, leadId: LEAD_ORIG, ownerUserId: 'u-sales-2' },
      ];
      await authorize(ctx, scope, locked, 'resolve_reconciliation');
      return stubResult;
    }),
    getActivePolicy: vi.fn().mockResolvedValue(null),
    configurePolicy: vi.fn(),
  };
}

describe('application/attention/ConversationAttentionService — reconciliation resolution', () => {
  const validBody = {
    disposition: 'hold_unknown',
    reconciliationEventId: RECON_EV_ID,
    expectedRevision: 2,
    idempotencyKey: 'resolve-1',
    reason: 'holding for manager verification',
  };

  it('ADR-007: fails closed with 404 ATTENTION_DISABLED when flag is OFF', async () => {
    const store = makeMockStore();
    const svc = new ConversationAttentionService(
      store,
      vi.fn().mockResolvedValue(true),
      makeDigester(),
      { hasTimezone: vi.fn().mockResolvedValue(true) },
      false,
    );

    await expect(svc.resolveReconciliation(adminCtx, OB_ID, validBody)).rejects.toMatchObject({
      code: 'ATTENTION_DISABLED',
      status: 404,
    });
    expect(store.resolveReconciliation).not.toHaveBeenCalled();
  });

  it('ADR-006: allows admin and manager; denies sales, viewer, demo, and unauthenticated principals', async () => {
    const store = makeMockStore();
    const svc = new ConversationAttentionService(
      store,
      vi.fn().mockResolvedValue(true),
      makeDigester(),
      { hasTimezone: vi.fn().mockResolvedValue(true) },
      true,
    );

    await expect(svc.resolveReconciliation(adminCtx, OB_ID, validBody)).resolves.toMatchObject({
      obligation: { deadlineUnknownReason: 'RECONCILIATION_HELD_UNKNOWN' },
    });
    await expect(svc.resolveReconciliation(managerCtx, OB_ID, validBody)).resolves.toMatchObject({
      obligation: { deadlineUnknownReason: 'RECONCILIATION_HELD_UNKNOWN' },
    });

    await expect(svc.resolveReconciliation(salesOwnerCtx, OB_ID, validBody)).rejects.toMatchObject({
      code: 'AUTHZ_DENIED',
      status: 403,
    });
    await expect(svc.resolveReconciliation(viewerCtx, OB_ID, validBody)).rejects.toMatchObject({
      code: 'AUTHZ_DENIED',
      status: 403,
    });
    await expect(svc.resolveReconciliation(demoCtx, OB_ID, validBody)).rejects.toMatchObject({
      code: 'AUTHZ_DENIED',
      status: 403,
    });
    await expect(svc.resolveReconciliation({} as AuthContext, OB_ID, validBody)).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
      status: 401,
    });
  });

  it('allows admin and manager on unlinked conversation scopes and enforces cross-workspace 404 invisibility', async () => {
    const unlinkedStore = makeMockStore([], buildLeadScope({ effectiveLeadId: null, originLeadId: null }));
    const unlinkedSvc = new ConversationAttentionService(
      unlinkedStore,
      vi.fn().mockResolvedValue(true),
      makeDigester(),
      { hasTimezone: vi.fn().mockResolvedValue(true) },
      true,
    );
    await expect(unlinkedSvc.resolveReconciliation(managerCtx, OB_ID, validBody)).resolves.toBeDefined();

    const foreignWsStore = makeMockStore([
      { workspaceId: OTHER_WS, leadId: LEAD_EFF, ownerUserId: 'u-sales-1' },
      { workspaceId: OTHER_WS, leadId: LEAD_ORIG, ownerUserId: 'u-sales-2' },
    ]);
    const foreignSvc = new ConversationAttentionService(
      foreignWsStore,
      vi.fn().mockResolvedValue(true),
      makeDigester(),
      { hasTimezone: vi.fn().mockResolvedValue(true) },
      true,
    );
    await expect(foreignSvc.resolveReconciliation(adminCtx, OB_ID, validBody)).rejects.toMatchObject({
      code: 'SCOPE_NOT_FOUND',
      status: 404,
    });
  });

  it('strictly validates obligationId, disposition, reconciliationEventId, expectedRevision, unknown keys, and deadlineStatus read filter', async () => {
    const store = makeMockStore();
    const svc = new ConversationAttentionService(
      store,
      vi.fn().mockResolvedValue(true),
      makeDigester(),
      { hasTimezone: vi.fn().mockResolvedValue(true) },
      true,
    );

    const invalidBodies = [
      { ...validBody, disposition: 'bogus_disposition' },
      { ...validBody, reconciliationEventId: 'not-a-uuid' },
      { ...validBody, expectedRevision: 0 },
      { ...validBody, idempotencyKey: '   ' },
      { ...validBody, reason: 'bad\x00reason' },
      { ...validBody, leadStatus: 'Contacting' },
      { ...validBody, effectiveLeadId: LEAD_EFF },
    ];
    for (const body of invalidBodies) {
      await expect(svc.resolveReconciliation(adminCtx, OB_ID, body)).rejects.toMatchObject({
        code: 'INPUT_INVALID',
        status: 400,
      });
    }
    await expect(svc.resolveReconciliation(adminCtx, 'not-a-uuid', validBody)).rejects.toMatchObject({
      code: 'INPUT_INVALID',
      status: 400,
    });
    expect(store.resolveReconciliation).not.toHaveBeenCalled();

    // Read-only deadlineStatus filter validation
    await expect(
      svc.listObligations(adminCtx, { deadlineStatus: 'RECONCILIATION_REQUIRED' }),
    ).resolves.toBeDefined();
    await expect(
      svc.listObligations(adminCtx, { deadlineStatus: 'BOGUS' as never }),
    ).rejects.toMatchObject({ code: 'INPUT_INVALID', status: 400 });
  });
});
