import { describe, it, expect, vi } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import {
  createHmacContentDigester,
  type WorkspaceDigestKey,
  type WorkspaceKeyring,
} from '../../domain/content-digest/content-digester';
import type { AttentionStore, TimezoneCatalogProbe } from '../../ports/conversation-attention';
import { ConversationAttentionService } from './conversation-attention.service';

const WS = 'ws-1';
const LEAD_EFF = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

const adminCtx: AuthContext = { workspaceId: WS, userId: 'u-admin', role: 'admin', isDemo: false };
const managerCtx: AuthContext = { workspaceId: WS, userId: 'u-mgr', role: 'manager', isDemo: false };
const salesOwnerCtx: AuthContext = { workspaceId: WS, userId: 'u-sales-1', role: 'sales', isDemo: false };

function makeDigester() {
  const key: WorkspaceDigestKey = { kid: 'k1', secret: new Uint8Array(32).fill(7) };
  const keyring: WorkspaceKeyring = {
    activeKey: () => key,
    key: (_ws, kid) => (kid === 'k1' ? key : null),
  };
  return createHmacContentDigester(keyring);
}

function makePolicyMockStore(): AttentionStore {
  return {
    listObligations: vi.fn().mockResolvedValue({
      items: [],
      nextCursor: null,
      asOf: '2026-11-27T10:00:00.000Z',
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
    resolveReconciliation: vi.fn(),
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

describe('application/attention/ConversationAttentionService — policy & validation', () => {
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

  it('configurePolicy is admin-only and enforces dual-layer Node ICU + PG16 catalog validation', async () => {
    const probe: TimezoneCatalogProbe = {
      hasTimezone: vi.fn().mockResolvedValue(true),
    };
    const svc = new ConversationAttentionService(
      makePolicyMockStore(),
      vi.fn().mockResolvedValue(true),
      makeDigester(),
      probe,
      true,
    );

    await expect(svc.configurePolicy(managerCtx, validPolicyBody)).rejects.toMatchObject({
      code: 'AUTHZ_DENIED',
      status: 403,
    });

    await expect(
      svc.configurePolicy(adminCtx, { ...validPolicyBody, ianaTimezone: '+07:00' }),
    ).rejects.toMatchObject({ code: 'POLICY_UNKNOWN', status: 422 });

    (probe.hasTimezone as ReturnType<typeof vi.fn>).mockResolvedValueOnce(false);
    await expect(svc.configurePolicy(adminCtx, validPolicyBody)).rejects.toMatchObject({
      code: 'POLICY_UNKNOWN',
      status: 422,
    });

    // Calendar-invalid holiday override date (2026-02-30) rejected as 422 POLICY_UNKNOWN.
    await expect(
      svc.configurePolicy(adminCtx, {
        ...validPolicyBody,
        holidayOverrides: [{ date: '2026-02-30', intervals: [] }],
      }),
    ).rejects.toMatchObject({ code: 'POLICY_UNKNOWN', status: 422 });

    await expect(svc.configurePolicy(adminCtx, validPolicyBody)).resolves.toMatchObject({
      policyRevision: 1,
      ianaTimezone: 'Asia/Ho_Chi_Minh',
    });
  });

  it('canonicalizes configurePolicy idempotency payload regardless of object key order', async () => {
    const store = makePolicyMockStore();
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

  it('rejects calendar-invalid asOfIso and empty/control tokens on listObligations and listLeadObligations', async () => {
    const svc = new ConversationAttentionService(
      makePolicyMockStore(),
      vi.fn().mockResolvedValue(true),
      makeDigester(),
      { hasTimezone: vi.fn().mockResolvedValue(true) },
      true,
    );

    await expect(
      svc.listObligations(adminCtx, { asOfIso: '2026-02-30T10:00:00Z' }),
    ).rejects.toMatchObject({ code: 'INPUT_INVALID', status: 400 });
    await expect(
      svc.listObligations(adminCtx, { conversationId: '   ' }),
    ).rejects.toMatchObject({ code: 'INPUT_INVALID', status: 400 });
    await expect(
      svc.listObligations(adminCtx, { pageId: 'bad\x00page' }),
    ).rejects.toMatchObject({ code: 'INPUT_INVALID', status: 400 });
    await expect(
      svc.listLeadObligations(salesOwnerCtx, LEAD_EFF, { asOfIso: '2026-04-31T00:00:00Z' }),
    ).rejects.toMatchObject({ code: 'INPUT_INVALID', status: 400 });
  });

  it('§22: accepts optional breachWarningElapsedSeconds, preserves legacy payloads, and rejects invalid values (400/422)', async () => {
    const store = makePolicyMockStore();
    const capturedInputs: unknown[] = [];
    store.configurePolicy = vi.fn().mockImplementation(async (_ctx, input) => {
      capturedInputs.push(input);
      return {
        snapshotId: 'snap-exact',
        policyId: 'pol-exact',
        workspaceId: WS,
        policyRevision: (input.expectedRevision ?? 0) + 1,
        enabled: input.enabled,
        clockMode: input.clockMode,
        revisionStrategy: input.revisionStrategy,
        dstAmbiguityPolicy: input.dstAmbiguityPolicy,
        archivePolicy: input.archivePolicy,
        nextResponseMode: input.nextResponseMode,
        firstResponseTargetSeconds: input.firstResponseTargetSeconds,
        nextResponseTargetSeconds: input.nextResponseTargetSeconds,
        breachWarningRatioPercent: input.breachWarningRatioPercent,
        breachWarningElapsedSeconds: input.breachWarningElapsedSeconds ?? null,
        ianaTimezone: input.ianaTimezone,
        weeklySchedule: input.weeklySchedule,
        holidayOverrides: input.holidayOverrides,
      };
    });
    const svc = new ConversationAttentionService(
      store,
      vi.fn().mockResolvedValue(true),
      makeDigester(),
      { hasTimezone: vi.fn().mockResolvedValue(true) },
      true,
    );

    // Exact 600s warning on 900s SLA succeeds
    const exact = await svc.configurePolicy(adminCtx, {
      ...validPolicyBody,
      firstResponseTargetSeconds: 900,
      breachWarningRatioPercent: 67,
      breachWarningElapsedSeconds: 600,
    });
    expect(exact.breachWarningElapsedSeconds).toBe(600);

    // Explicit null and legacy omission both succeed
    const cleared = await svc.configurePolicy(adminCtx, {
      ...validPolicyBody,
      firstResponseTargetSeconds: 900,
      breachWarningElapsedSeconds: null,
    });
    expect(cleared.breachWarningElapsedSeconds).toBeNull();
    const legacy = await svc.configurePolicy(adminCtx, validPolicyBody);
    expect(legacy.breachWarningElapsedSeconds).toBeNull();
    expect(capturedInputs).toHaveLength(3);

    // Non-number type and unknown keys rejected with 400 INPUT_INVALID
    await expect(
      svc.configurePolicy(adminCtx, { ...validPolicyBody, breachWarningElapsedSeconds: '600' }),
    ).rejects.toMatchObject({ code: 'INPUT_INVALID', status: 400 });
    await expect(
      svc.configurePolicy(adminCtx, { ...validPolicyBody, breachWarningElapsedSeconds: 600, unexpectedKey: true }),
    ).rejects.toMatchObject({ code: 'INPUT_INVALID', status: 400 });

    // Boundary & non-integer values rejected with 422 POLICY_UNKNOWN
    for (const bad of [0, -1, 600.5, 900, 1200]) {
      await expect(
        svc.configurePolicy(adminCtx, {
          ...validPolicyBody,
          firstResponseTargetSeconds: 900,
          breachWarningElapsedSeconds: bad,
        }),
      ).rejects.toMatchObject({ code: 'POLICY_UNKNOWN', status: 422 });
    }
    // Must also be strictly below nextResponseTargetSeconds when nextResponseTargetSeconds < firstResponseTargetSeconds
    await expect(
      svc.configurePolicy(adminCtx, {
        ...validPolicyBody,
        firstResponseTargetSeconds: 900,
        nextResponseMode: 'after_each_human_reply',
        nextResponseTargetSeconds: 600,
        breachWarningElapsedSeconds: 600,
      }),
    ).rejects.toMatchObject({ code: 'POLICY_UNKNOWN', status: 422 });
  });
});
