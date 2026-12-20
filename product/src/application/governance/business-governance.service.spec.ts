import { describe, expect, it } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import { BusinessGovernanceError } from '../../ports/business-governance';
import {
  InMemoryBusinessGovernanceStore,
  InMemoryBusinessTargetResolver,
} from '../../infra/governance/in-memory-business-governance.store';
import { approvalTargetDigest, BusinessGovernanceService } from './business-governance.service';

const WS = 'ws-gov';
const LEAD = '11111111-1111-4111-8111-111111111111';
const mk = (userId: string, role: AuthContext['role']): AuthContext => ({ workspaceId: WS, userId, role, isDemo: false });
const sales = mk('u-sales', 'sales');
const mgr = mk('u-mgr', 'manager');
const admin = mk('u-admin', 'admin');
const viewer = mk('u-view', 'viewer');
const foreign: AuthContext = { workspaceId: 'ws-other', userId: 'u-mgr', role: 'manager', isDemo: false };

function setup(now = new Date('2026-12-20T00:00:00Z')) {
  const store = new InMemoryBusinessGovernanceStore();
  const resolver = new InMemoryBusinessTargetResolver();
  let clock = now;
  const denied = new Set<string>();
  const svc = new BusinessGovernanceService({
    store, resolver, clock: () => clock,
    leadAccess: async (ctx, leadId) => {
      if (denied.has(`${ctx.userId}:${leadId}`)) throw new BusinessGovernanceError('LEAD_ACCESS_DENIED', 403);
    },
  });
  return { svc, resolver, denied, advance: (ms: number) => { clock = new Date(clock.getTime() + ms); } };
}
const digest1 = approvalTargetDigest([LEAD, 'New', 'u-sales', 1]);
const reject = async (p: Promise<unknown>) => p.then(() => null, (e: BusinessGovernanceError) => e);

describe('BusinessGovernanceService — BG-14 business approval', () => {
  const body = (extra: Record<string, unknown> = {}) => ({
    approvalKind: 'lead_reclaim_transfer', targetEntityType: 'lead', targetEntityId: LEAD,
    targetEntityVersion: 1, targetEntityDigest: digest1, impactPreview: { from: 'u-sales', to: 'u-other' }, ...extra,
  });

  it('approves a verified-fresh target, but NEVER grants external execution (O-ACTIONS HOLD)', async () => {
    const { svc, resolver } = setup();
    resolver.set(WS, 'lead', LEAD, { version: 1, digest: digest1 });
    const { approval } = await svc.createApproval(sales, body());
    const out = await svc.decideApproval(mgr, approval.id, { decision: 'approve', reason: 'verified manager decision' });
    expect(out.approval.status).toBe('approved');
    expect(out.approval.version).toBe(2);
    expect(out.canExecuteExternalAction).toBe(false);
  });

  it('forbids self-approval (separation of duties) even when caller passes requireSeparationOfDuties: false', async () => {
    const { svc, resolver } = setup();
    resolver.set(WS, 'lead', LEAD, { version: 1, digest: digest1 });
    const { approval } = await svc.createApproval(mgr, body({ requireSeparationOfDuties: false }));
    expect(approval.requireSeparationOfDuties).toBe(true);
    expect((await reject(svc.decideApproval(mgr, approval.id, { decision: 'approve', reason: 'self' })))?.code).toBe('SEPARATION_OF_DUTIES_VIOLATION');
    expect((await svc.listApprovals(mgr, { status: 'pending' })).items).toHaveLength(1);
  });

  it('marks the request stale when the live target changed after it was raised', async () => {
    const { svc, resolver } = setup();
    resolver.set(WS, 'lead', LEAD, { version: 2, digest: approvalTargetDigest([LEAD, 'Won', 'u-sales', 2]) });
    const { approval } = await svc.createApproval(sales, body());
    expect((await reject(svc.decideApproval(mgr, approval.id, { decision: 'approve', reason: 'ok' })))?.code).toBe('TARGET_VERSION_OR_DIGEST_STALE');
    expect((await svc.listApprovals(admin, { status: 'stale' })).items).toHaveLength(1);
  });

  it('fails closed when the target cannot be resolved instead of approving blindly', async () => {
    const { svc } = setup();
    const { approval } = await svc.createApproval(sales, body());
    expect((await reject(svc.decideApproval(mgr, approval.id, { decision: 'approve', reason: 'ok' })))?.code).toBe('TARGET_NOT_RESOLVABLE');
  });

  it('requires a reason and rejects a second decision on an already-decided request', async () => {
    const { svc, resolver } = setup();
    resolver.set(WS, 'lead', LEAD, { version: 1, digest: digest1 });
    const { approval } = await svc.createApproval(sales, body());
    expect((await reject(svc.decideApproval(mgr, approval.id, { decision: 'reject', reason: '  ' })))?.code).toBe('REASON_REQUIRED');
    await svc.decideApproval(mgr, approval.id, { decision: 'reject', reason: 'not justified' });
    expect((await reject(svc.decideApproval(admin, approval.id, { decision: 'approve', reason: 'late' })))?.code).toBe('ALREADY_DECIDED');
  });

  it('enforces roles and tenant isolation; sales only list their own requests; creation is idempotent', async () => {
    const { svc, resolver } = setup();
    resolver.set(WS, 'lead', LEAD, { version: 1, digest: digest1 });
    const first = await svc.createApproval(sales, body({ idempotencyKey: 'k-1' }));
    const replay = await svc.createApproval(sales, body({ idempotencyKey: 'k-1' }));
    expect(replay.idempotentReplay).toBe(true);
    expect(replay.approval.id).toBe(first.approval.id);
    await svc.createApproval(mgr, body({ targetEntityId: '22222222-2222-4222-8222-222222222222' }));
    expect((await svc.listApprovals(sales, {})).items).toHaveLength(1);
    expect((await svc.listApprovals(mgr, {})).items).toHaveLength(2);
    expect((await reject(svc.createApproval(viewer, body())))?.code).toBe('FORBIDDEN');
    expect((await reject(svc.decideApproval(sales, first.approval.id, { decision: 'approve', reason: 'x' })))?.code).toBe('FORBIDDEN');
    expect((await reject(svc.decideApproval(foreign, first.approval.id, { decision: 'reject', reason: 'x' })))?.code).toBe('APPROVAL_NOT_FOUND');
    expect((await reject(svc.createApproval(null, body())))?.code).toBe('UNAUTHENTICATED');
  });

  it('rejects malformed digests and unknown kinds at the boundary', async () => {
    const { svc } = setup();
    expect((await reject(svc.createApproval(sales, body({ targetEntityDigest: 'abc' }))))?.code).toBe('INPUT_INVALID');
    expect((await reject(svc.createApproval(sales, body({ approvalKind: 'wire_money' }))))?.code).toBe('INPUT_INVALID');
  });
});

describe('BusinessGovernanceService — BG-15 operational exceptions', () => {
  it('routes by source, dedups open exceptions and lets a resolved one be raised again', async () => {
    const { svc } = setup();
    const a = await svc.raiseException(admin, { sourceKind: 'payment', sourceEntityId: 'ord-1', summary: 'payment mismatch' });
    expect(a.exception.assignedOwnerRole).toBe('manager');
    expect(a.exception.severity).toBe('critical');
    const b = await svc.raiseException(admin, { sourceKind: 'payment', sourceEntityId: 'ord-1', summary: 'payment mismatch again' });
    expect(b.deduplicated).toBe(true);
    expect(b.exception.id).toBe(a.exception.id);
    await svc.transitionException(mgr, a.exception.id, { status: 'resolved', resolutionEventRef: 'payment-evidence-9' });
    const c = await svc.raiseException(admin, { sourceKind: 'payment', sourceEntityId: 'ord-1', summary: 'new problem' });
    expect(c.deduplicated).toBe(false);
    expect(c.exception.id).not.toBe(a.exception.id);
  });

  it('keeps admin-owned (identity/source_sync) exceptions away from managers and needs a resolution reference', async () => {
    const { svc } = setup();
    const id = (await svc.raiseException(admin, { sourceKind: 'identity', sourceEntityId: 'cust-1', summary: 'ambiguous identity' })).exception;
    expect(id.assignedOwnerRole).toBe('admin');
    expect((await svc.listExceptions(mgr, {})).items).toHaveLength(0);
    expect((await svc.listExceptions(admin, {})).items).toHaveLength(1);
    expect((await reject(svc.transitionException(mgr, id.id, { status: 'resolved', resolutionEventRef: 'x' })))?.code).toBe('FORBIDDEN');
    expect((await reject(svc.transitionException(admin, id.id, { status: 'resolved' })))?.code).toBe('INPUT_INVALID');
  });

  it('defers only into the future and refuses to touch a resolved exception', async () => {
    const { svc } = setup();
    const e = (await svc.raiseException(mgr, { sourceKind: 'sla', sourceEntityId: 'obl-1', summary: 'sla breach' })).exception;
    expect((await reject(svc.transitionException(mgr, e.id, { status: 'deferred', cooldownUntil: '2026-12-19T00:00:00Z' })))?.code).toBe('INPUT_INVALID');
    const deferred = await svc.transitionException(mgr, e.id, { status: 'deferred', cooldownUntil: '2026-12-21T00:00:00Z' });
    expect(deferred.exception.status).toBe('deferred');
    await svc.transitionException(mgr, e.id, { status: 'resolved', resolutionEventRef: 'ev-1' });
    expect((await reject(svc.transitionException(mgr, e.id, { status: 'info_requested' })))?.code).toBe('ALREADY_RESOLVED');
    expect((await reject(svc.raiseException(sales, { sourceKind: 'sla', sourceEntityId: 'o', summary: 's' })))?.code).toBe('FORBIDDEN');
  });
});

describe('BusinessGovernanceService — BG-05 handoff lifecycle', () => {
  it('accept records the lifecycle but delegates the ownership change (never mutates the Lead owner)', async () => {
    const { svc } = setup();
    await svc.proposeHandoff(mgr, LEAD, { handoffId: 'h-1', expiresAt: '2026-12-21T00:00:00Z' });
    const out = await svc.transitionHandoff(sales, LEAD, 'h-1', { action: 'accept' });
    expect(out.event.status).toBe('accepted');
    expect(out.ownerChangeDelegatedToDistributionFlow).toBe(true);
    expect((await svc.listHandoffEvents(sales, LEAD)).items.map((e) => e.status)).toEqual(['accepted', 'proposed']);
  });

  it('requires a reason to reject/return and records marketing feedback', async () => {
    const { svc } = setup();
    await svc.proposeHandoff(mgr, LEAD, { handoffId: 'h-2', expiresAt: '2026-12-21T00:00:00Z' });
    expect((await reject(svc.transitionHandoff(sales, LEAD, 'h-2', { action: 'reject' })))?.code).toBe('REASON_REQUIRED');
    const out = await svc.transitionHandoff(sales, LEAD, 'h-2', { action: 'reject', reasonCode: 'invalid_contact', feedbackNote: 'phone unreachable' });
    expect(out.event.status).toBe('rejected');
    expect(out.marketingFeedbackRecorded).toBe(true);
  });

  it('refuses a late accept, persists the expiry once, and keeps it terminal', async () => {
    const { svc, advance } = setup();
    await svc.proposeHandoff(mgr, LEAD, { handoffId: 'h-3', expiresAt: '2026-12-20T01:00:00Z' });
    advance(2 * 3_600_000);
    expect((await reject(svc.transitionHandoff(sales, LEAD, 'h-3', { action: 'accept' })))?.code).toBe('HANDOFF_STALE_OR_EXPIRED');
    expect((await svc.listHandoffEvents(mgr, LEAD)).items[0]!.status).toBe('expired');
    expect((await reject(svc.transitionHandoff(sales, LEAD, 'h-3', { action: 'accept' })))?.code).toBe('HANDOFF_STALE_OR_EXPIRED');
  });

  it('enforces lead access, role limits and unknown handoffs', async () => {
    const { svc, denied } = setup();
    await svc.proposeHandoff(mgr, LEAD, { handoffId: 'h-4', expiresAt: '2026-12-21T00:00:00Z' });
    denied.add(`u-sales:${LEAD}`);
    expect((await reject(svc.transitionHandoff(sales, LEAD, 'h-4', { action: 'accept' })))?.code).toBe('LEAD_ACCESS_DENIED');
    denied.clear();
    expect((await reject(svc.transitionHandoff(sales, LEAD, 'h-4', { action: 'reassign' })))?.code).toBe('FORBIDDEN');
    expect((await reject(svc.transitionHandoff(viewer, LEAD, 'h-4', { action: 'accept' })))?.code).toBe('FORBIDDEN');
    expect((await reject(svc.transitionHandoff(sales, LEAD, 'nope', { action: 'accept' })))?.code).toBe('HANDOFF_NOT_FOUND');
    expect((await reject(svc.proposeHandoff(sales, LEAD, { handoffId: 'h-5' })))?.code).toBe('FORBIDDEN');
    expect((await reject(svc.proposeHandoff(mgr, LEAD, { handoffId: 'h-6', expiresAt: '2020-01-01T00:00:00Z' })))?.code).toBe('INPUT_INVALID');
  });
});
