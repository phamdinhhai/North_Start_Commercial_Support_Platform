import { describe, it, expect, vi } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import {
  createHmacContentDigester,
  type WorkspaceDigestKey,
  type WorkspaceKeyring,
} from '../../domain/content-digest/content-digester';
import {
  ConversationAttentionError,
  type AttentionCommandResult,
  type AttentionLockedLeadAuthority,
  type AttentionObligationPage,
  type AttentionStore,
  type TimezoneCatalogProbe,
} from '../../ports/conversation-attention';
import { buildLeadScope } from '../../domain/attention/attention-obligation';
import { ConversationAttentionService } from './conversation-attention.service';

const WS = 'ws-1';
const OTHER_WS = 'ws-2';
const CONN_ID = '11111111-1111-4111-8111-111111111111';
const ENV_ID = '22222222-2222-4222-8222-222222222222';
const OB_ID = '33333333-3333-4333-8333-333333333333';
const LEAD_EFF = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const LEAD_ORIG = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

const adminCtx: AuthContext = { workspaceId: WS, userId: 'u-admin', role: 'admin', isDemo: false };
const managerCtx: AuthContext = { workspaceId: WS, userId: 'u-mgr', role: 'manager', isDemo: false };
const salesOwnerCtx: AuthContext = { workspaceId: WS, userId: 'u-sales-1', role: 'sales', isDemo: false };
const salesOtherCtx: AuthContext = { workspaceId: WS, userId: 'u-sales-2', role: 'sales', isDemo: false };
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

function makeMockStore(): AttentionStore {
  const emptyPage: AttentionObligationPage = {
    items: [],
    nextCursor: null,
    asOf: '2026-11-27T10:00:00.000Z',
    completeness: 'UNKNOWN',
    verification: 'UNVERIFIED',
  };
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
      leadScope: buildLeadScope({ effectiveLeadId: LEAD_EFF, originLeadId: LEAD_ORIG }),
      cycleId: 'cyc-1',
      cycleNo: 1,
      revision: 2,
      lifecycleState: 'CLOSED_HUMAN',
      effectiveLifecycleState: 'CLOSED_HUMAN',
      chronologyStatus: 'ORDERED',
      lastHumanCloseAt: '2026-11-27T10:05:00.000Z',
      earliestUnansweredAt: null,
      latestTrustedInboundAt: '2026-11-27T10:00:00.000Z',
      policySnapshotId: null,
      policyRevision: null,
      deadlineStatus: 'NOT_APPLICABLE',
      dueAt: null,
      breachWarningAt: null,
      deadlineUnknownReason: null,
      isSynthetic: true,
      completeness: 'UNKNOWN',
      verification: 'UNVERIFIED',
    },
    events: [],
    idempotentReplay: false,
  };

  return {
    listObligations: vi.fn().mockResolvedValue(emptyPage),
    listLeadObligations: vi.fn().mockResolvedValue({
      items: [],
      completeness: 'UNKNOWN',
      verification: 'UNVERIFIED',
    }),
    observeReceipt: vi.fn().mockResolvedValue(stubResult),
    closeWithHumanReply: vi.fn().mockImplementation(async (ctx, _input, _payload, _digester, authorize) => {
      const scope = buildLeadScope({ effectiveLeadId: LEAD_EFF, originLeadId: LEAD_ORIG });
      const locked: AttentionLockedLeadAuthority[] = [
        { workspaceId: WS, leadId: LEAD_EFF, ownerUserId: 'u-sales-1' },
        { workspaceId: WS, leadId: LEAD_ORIG, ownerUserId: 'u-sales-2' },
      ];
      await authorize(ctx, scope, locked, 'close');
      return stubResult;
    }),
    archiveObligation: vi.fn().mockImplementation(async (ctx, _input, _payload, _digester, authorize) => {
      const scope = buildLeadScope({ effectiveLeadId: LEAD_EFF, originLeadId: LEAD_EFF });
      const locked: AttentionLockedLeadAuthority[] = [
        { workspaceId: WS, leadId: LEAD_EFF, ownerUserId: 'u-sales-1' },
      ];
      await authorize(ctx, scope, locked, 'archive');
      return stubResult;
    }),
    reopenObligation: vi.fn().mockImplementation(async (ctx, _input, _payload, _digester, authorize) => {
      const scope = buildLeadScope({ effectiveLeadId: LEAD_EFF, originLeadId: LEAD_EFF });
      const locked: AttentionLockedLeadAuthority[] = [
        { workspaceId: WS, leadId: LEAD_EFF, ownerUserId: 'u-sales-1' },
      ];
      await authorize(ctx, scope, locked, 'reopen');
      return stubResult;
    }),
    getActivePolicy: vi.fn().mockResolvedValue(null),
    configurePolicy: vi.fn().mockResolvedValue({
      snapshotId: 'snap-1',
      policyId: 'pol-1',
      workspaceId: WS,
      policyRevision: 1,
      enabled: true,
      clockMode: 'workspace_working_time',
      revisionStrategy: 'freeze_snapshot',
      dstAmbiguityPolicy: 'reject_unknown',
      archivePolicy: 'lifecycle_only',
      nextResponseMode: 'none',
      firstResponseTargetSeconds: 1800,
      nextResponseTargetSeconds: null,
      breachWarningRatioPercent: 80,
      ianaTimezone: 'Asia/Ho_Chi_Minh',
      weeklySchedule: { 1: [{ startMinute: 540, endMinute: 1020 }] },
      holidayOverrides: [],
    }),
  };
}

describe('application/attention/ConversationAttentionService (T4164-06)', () => {
  const validCloseBody = {
    connectionId: CONN_ID,
    receiptId: 'rcpt-staff-1',
    envelopeId: ENV_ID,
    expectedRevision: 1,
    idempotencyKey: 'cmd-1',
    reason: 'replied_to_customer',
  };

  const validPolicyBody = {
    expectedRevision: 0,
    idempotencyKey: 'pol-cmd-1',
    enabled: true,
    clockMode: 'workspace_working_time',
    revisionStrategy: 'freeze_snapshot',
    dstAmbiguityPolicy: 'reject_unknown',
    archivePolicy: 'lifecycle_only',
    nextResponseMode: 'none',
    firstResponseTargetSeconds: 1800,
    nextResponseTargetSeconds: null,
    breachWarningRatioPercent: 80,
    ianaTimezone: 'Asia/Ho_Chi_Minh',
    weeklySchedule: { 1: [{ startMinute: 540, endMinute: 1020 }] },
    holidayOverrides: [],
    reason: 'initial_policy',
  };

  it('ADR-007: fails closed with 404 ATTENTION_DISABLED when feature flag is OFF', async () => {
    const svc = new ConversationAttentionService(
      makeMockStore(),
      vi.fn().mockResolvedValue(true),
      makeDigester(),
      { hasTimezone: vi.fn().mockResolvedValue(true) },
      false,
    );

    await expect(svc.listObligations(adminCtx)).rejects.toMatchObject({
      code: 'ATTENTION_DISABLED',
      status: 404,
    });
  });

  it('ADR-006: denies demo principals on all endpoints and denies viewer on all mutations', async () => {
    const svc = new ConversationAttentionService(
      makeMockStore(),
      vi.fn().mockResolvedValue(true),
      makeDigester(),
      { hasTimezone: vi.fn().mockResolvedValue(true) },
      true,
    );

    await expect(svc.listObligations(demoCtx)).rejects.toMatchObject({
      code: 'AUTHZ_DENIED',
      status: 403,
    });
    await expect(svc.getPolicy(demoCtx)).rejects.toMatchObject({
      code: 'AUTHZ_DENIED',
      status: 403,
    });

    // Viewer can read policy & obligations, but cannot close, archive, reopen, observe, or configure policy.
    await expect(svc.getPolicy(viewerCtx)).resolves.toMatchObject({
      ownerPolicyStatus: 'UNCONFIGURED_UNKNOWN',
    });
    await expect(svc.closeWithHumanReply(viewerCtx, OB_ID, validCloseBody)).rejects.toMatchObject({
      code: 'AUTHZ_DENIED',
      status: 403,
    });
    await expect(
      svc.archiveObligation(viewerCtx, OB_ID, {
        expectedRevision: 1,
        idempotencyKey: 'a1',
        reason: 'r',
      }),
    ).rejects.toMatchObject({ code: 'AUTHZ_DENIED', status: 403 });
    await expect(svc.configurePolicy(viewerCtx, validPolicyBody)).rejects.toMatchObject({
      code: 'AUTHZ_DENIED',
      status: 403,
    });
  });

  it('I-09 / ADR-006: close enforces dual origin+effective Lead access AND current Lead owner', async () => {
    const store = makeMockStore();

    // Case 1: salesOwnerCtx owns LEAD_EFF, but lacks access to LEAD_ORIG -> denied (403).
    const denyOriginAuth = vi.fn().mockImplementation(async (_ctx, leadId: string) => {
      if (leadId === LEAD_ORIG) throw new Error('forbidden');
    });
    const svcDenyOrigin = new ConversationAttentionService(
      store,
      denyOriginAuth,
      makeDigester(),
      { hasTimezone: vi.fn().mockResolvedValue(true) },
      true,
    );
    await expect(
      svcDenyOrigin.closeWithHumanReply(salesOwnerCtx, OB_ID, validCloseBody),
    ).rejects.toMatchObject({ code: 'AUTHZ_DENIED', status: 403 });

    // Case 2: salesOwnerCtx has read access on BOTH LEAD_EFF and LEAD_ORIG and owns LEAD_EFF -> allowed.
    const allowBothAuth = vi.fn().mockResolvedValue(true);
    const svcAllow = new ConversationAttentionService(
      store,
      allowBothAuth,
      makeDigester(),
      { hasTimezone: vi.fn().mockResolvedValue(true) },
      true,
    );
    await expect(
      svcAllow.closeWithHumanReply(salesOwnerCtx, OB_ID, validCloseBody),
    ).resolves.toMatchObject({ obligation: { lifecycleState: 'CLOSED_HUMAN' } });

    // Case 3: non-owner sales / bystander manager / non-owner admin cannot close -> 403.
    await expect(
      svcAllow.closeWithHumanReply(salesOtherCtx, OB_ID, validCloseBody),
    ).rejects.toMatchObject({ code: 'AUTHZ_DENIED', status: 403 });
    await expect(
      svcAllow.closeWithHumanReply(managerCtx, OB_ID, validCloseBody),
    ).rejects.toMatchObject({ code: 'AUTHZ_DENIED', status: 403 });
  });

  it('Cross-workspace invisibility returns 404 SCOPE_NOT_FOUND instead of 403', async () => {
    const store = makeMockStore();
    store.closeWithHumanReply = vi.fn().mockImplementation(async (ctx, _in, _p, _d, authorize) => {
      const scope = buildLeadScope({ effectiveLeadId: LEAD_EFF, originLeadId: LEAD_EFF });
      const locked: AttentionLockedLeadAuthority[] = [
        { workspaceId: OTHER_WS, leadId: LEAD_EFF, ownerUserId: 'u-sales-1' },
      ];
      await authorize(ctx, scope, locked, 'close');
      throw new Error('unreachable');
    });

    const svc = new ConversationAttentionService(
      store,
      vi.fn().mockResolvedValue(true),
      makeDigester(),
      { hasTimezone: vi.fn().mockResolvedValue(true) },
      true,
    );

    await expect(
      svc.closeWithHumanReply(salesOwnerCtx, OB_ID, validCloseBody),
    ).rejects.toMatchObject({ code: 'SCOPE_NOT_FOUND', status: 404 });
  });

  it('strict input validation rejects unknown keys (including attempted CE-1 leadStatus injection)', async () => {
    const svc = new ConversationAttentionService(
      makeMockStore(),
      vi.fn().mockResolvedValue(true),
      makeDigester(),
      { hasTimezone: vi.fn().mockResolvedValue(true) },
      true,
    );

    await expect(
      svc.closeWithHumanReply(salesOwnerCtx, OB_ID, {
        ...validCloseBody,
        leadStatus: 'Contacting',
      }),
    ).rejects.toMatchObject({ code: 'INPUT_INVALID', status: 400 });

    await expect(
      svc.observeReceipt(adminCtx, {
        connectionId: CONN_ID,
        receiptId: 'rcpt-1',
        envelopeId: ENV_ID,
        idempotencyKey: 'k1',
        occurredAt: '2026-11-27T10:00:00.000Z', // ATT-07: client-supplied timestamp forbidden
      }),
    ).rejects.toMatchObject({ code: 'INPUT_INVALID', status: 400 });
  });

  it('configurePolicy is admin-only and enforces dual-layer Node ICU + PG16 catalog validation', async () => {
    const probe: TimezoneCatalogProbe = {
      hasTimezone: vi.fn().mockResolvedValue(true),
    };
    const svc = new ConversationAttentionService(
      makeMockStore(),
      vi.fn().mockResolvedValue(true),
      makeDigester(),
      probe,
      true,
    );

    // Non-admin rejected with 403.
    await expect(svc.configurePolicy(managerCtx, validPolicyBody)).rejects.toMatchObject({
      code: 'AUTHZ_DENIED',
      status: 403,
    });

    // POSIX offset rejected by Node validator with 422 POLICY_UNKNOWN.
    await expect(
      svc.configurePolicy(adminCtx, { ...validPolicyBody, ianaTimezone: '+07:00' }),
    ).rejects.toMatchObject({ code: 'POLICY_UNKNOWN', status: 422 });

    // PG16 catalog miss rejected with 422 POLICY_UNKNOWN.
    (probe.hasTimezone as ReturnType<typeof vi.fn>).mockResolvedValueOnce(false);
    await expect(svc.configurePolicy(adminCtx, validPolicyBody)).rejects.toMatchObject({
      code: 'POLICY_UNKNOWN',
      status: 422,
    });

    // Valid admin policy succeeds.
    await expect(svc.configurePolicy(adminCtx, validPolicyBody)).resolves.toMatchObject({
      policyRevision: 1,
      ianaTimezone: 'Asia/Ho_Chi_Minh',
    });
  });

  it('archive and reopen allow manager/admin and Lead owner, denying non-owner sales', async () => {
    const svc = new ConversationAttentionService(
      makeMockStore(),
      vi.fn().mockResolvedValue(true),
      makeDigester(),
      { hasTimezone: vi.fn().mockResolvedValue(true) },
      true,
    );

    const body = { expectedRevision: 1, idempotencyKey: 'arch-1', reason: 'cleanup' };
    await expect(svc.archiveObligation(salesOwnerCtx, OB_ID, body)).resolves.toBeDefined();
    await expect(svc.archiveObligation(managerCtx, OB_ID, body)).resolves.toBeDefined();
    await expect(svc.archiveObligation(salesOtherCtx, OB_ID, body)).rejects.toMatchObject({
      code: 'AUTHZ_DENIED',
      status: 403,
    });
    await expect(svc.reopenObligation(salesOtherCtx, OB_ID, body)).rejects.toMatchObject({
      code: 'AUTHZ_DENIED',
      status: 403,
    });
  });

  it('listObligations and listLeadObligations enforce input validation, auth, and unlinked scope RBAC', async () => {
    const store = makeMockStore();
    const authRead = vi.fn().mockResolvedValue(true);
    const svc = new ConversationAttentionService(
      store,
      authRead,
      makeDigester(),
      { hasTimezone: vi.fn().mockResolvedValue(true) },
      true,
    );

    // Valid list calls
    await expect(
      svc.listObligations(adminCtx, { state: 'OPEN_UNSCHEDULED', classification: 'synthetic', limit: 20 }),
    ).resolves.toMatchObject({ completeness: 'UNKNOWN', verification: 'UNVERIFIED' });
    await expect(svc.listLeadObligations(salesOwnerCtx, LEAD_EFF)).resolves.toMatchObject({
      completeness: 'UNKNOWN',
    });

    // Invalid query options
    await expect(
      svc.listObligations(adminCtx, { state: 'BOGUS' as never }),
    ).rejects.toMatchObject({ code: 'INPUT_INVALID', status: 400 });
    await expect(
      svc.listObligations(adminCtx, { classification: 'bogus' as never }),
    ).rejects.toMatchObject({ code: 'INPUT_INVALID', status: 400 });
    await expect(svc.listObligations(adminCtx, { limit: 101 })).rejects.toMatchObject({
      code: 'INPUT_INVALID',
      status: 400,
    });
    await expect(svc.listObligations(adminCtx, { cursor: 'bad\ncursor' })).rejects.toMatchObject({
      code: 'INPUT_INVALID',
      status: 400,
    });

    // Invalid leadId & 404/403 propagation on listLeadObligations
    await expect(svc.listLeadObligations(adminCtx, 'not-a-uuid')).rejects.toMatchObject({
      code: 'INPUT_INVALID',
      status: 400,
    });
    authRead.mockRejectedValueOnce({ status: 404 });
    await expect(svc.listLeadObligations(salesOwnerCtx, LEAD_EFF)).rejects.toMatchObject({
      code: 'SCOPE_NOT_FOUND',
      status: 404,
    });
    authRead.mockRejectedValueOnce({ status: 403 });
    await expect(svc.listLeadObligations(salesOtherCtx, LEAD_EFF)).rejects.toMatchObject({
      code: 'AUTHZ_DENIED',
      status: 403,
    });

    // observeReceipt: admin succeeds, non-admin denied
    await expect(
      svc.observeReceipt(adminCtx, {
        connectionId: CONN_ID,
        receiptId: 'rcpt-1',
        envelopeId: ENV_ID,
        idempotencyKey: 'obs-1',
      }),
    ).resolves.toBeDefined();
    await expect(
      svc.observeReceipt(managerCtx, {
        connectionId: CONN_ID,
        receiptId: 'rcpt-1',
        envelopeId: ENV_ID,
        idempotencyKey: 'obs-2',
      }),
    ).rejects.toMatchObject({ code: 'AUTHZ_DENIED', status: 403 });

    // Unlinked conversation scope: admin allowed, manager denied on close, sales denied on archive
    store.closeWithHumanReply = vi.fn().mockImplementation(async (ctx, _i, _p, _d, authorize) => {
      await authorize(ctx, buildLeadScope({ effectiveLeadId: null, originLeadId: null }), [], 'close');
      return { obligation: {} as never, events: [], idempotentReplay: false };
    });
    await expect(svc.closeWithHumanReply(adminCtx, OB_ID, validCloseBody)).resolves.toBeDefined();
    await expect(svc.closeWithHumanReply(managerCtx, OB_ID, validCloseBody)).rejects.toMatchObject({
      code: 'AUTHZ_DENIED',
      status: 403,
    });
    await expect(svc.closeWithHumanReply(salesOwnerCtx, OB_ID, validCloseBody)).rejects.toMatchObject({
      code: 'AUTHZ_DENIED',
      status: 403,
    });

    // Unauthenticated principal fails closed with 401 UNAUTHORIZED
    await expect(svc.listObligations({} as AuthContext)).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
      status: 401,
    });
  });

  it('canonicalizes configurePolicy idempotency payload regardless of object key order', async () => {
    const store = makeMockStore();
    const capturedPayloads: string[] = [];
    store.configurePolicy = vi.fn().mockImplementation(async (_ctx, _input, payload) => {
      capturedPayloads.push(payload);
      return {} as never;
    });
    const svc = new ConversationAttentionService(
      store,
      vi.fn().mockResolvedValue({}),
      makeDigester(),
      { hasTimezone: vi.fn().mockResolvedValue(true) },
      true,
    );

    const bodyA = {
      expectedRevision: 0,
      idempotencyKey: 'pol-canon-1',
      reason: 'configure',
      enabled: true,
      clockMode: 'workspace_working_time',
      revisionStrategy: 'freeze_snapshot',
      dstAmbiguityPolicy: 'reject_unknown',
      archivePolicy: 'lifecycle_only',
      nextResponseMode: 'none',
      firstResponseTargetSeconds: 900,
      nextResponseTargetSeconds: null,
      breachWarningRatioPercent: 80,
      ianaTimezone: 'Asia/Ho_Chi_Minh',
      weeklySchedule: { 1: [{ startMinute: 540, endMinute: 1080 }] },
      holidayOverrides: [{ date: '2026-12-25', intervals: [] }],
    };
    const bodyB = {
      holidayOverrides: [{ intervals: [], date: '2026-12-25' }],
      weeklySchedule: { 1: [{ endMinute: 1080, startMinute: 540 }] },
      ianaTimezone: 'Asia/Ho_Chi_Minh',
      breachWarningRatioPercent: 80,
      nextResponseTargetSeconds: null,
      firstResponseTargetSeconds: 900,
      nextResponseMode: 'none',
      archivePolicy: 'lifecycle_only',
      dstAmbiguityPolicy: 'reject_unknown',
      revisionStrategy: 'freeze_snapshot',
      clockMode: 'workspace_working_time',
      enabled: true,
      reason: 'configure',
      idempotencyKey: 'pol-canon-1',
      expectedRevision: 0,
    };

    await svc.configurePolicy(adminCtx, bodyA);
    await svc.configurePolicy(adminCtx, bodyB);
    expect(capturedPayloads).toHaveLength(2);
    expect(capturedPayloads[0]).toBe(capturedPayloads[1]);
  });
});
