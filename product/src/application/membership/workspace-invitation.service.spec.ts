import { describe, expect, it } from 'vitest';
import { InMemoryMembershipStore } from '../../infra/membership/in-memory-membership.store';
import { InMemoryWorkspaceInvitationStore } from '../../infra/membership/in-memory-workspace-invitation.store';
import type { AuthContext } from '../../ports/auth';
import { hashInviteToken, WorkspaceInvitationService } from './workspace-invitation.service';

const ISSUER = 'https://idp.test.invalid/realms/north';

async function setup(startIso = '2026-12-08T00:00:00.000Z') {
  let currentNow = new Date(startIso);
  const membershipStore = new InMemoryMembershipStore(() => currentNow);
  const invitationStore = new InMemoryWorkspaceInvitationStore();
  const adminGrant = await membershipStore.grant({
    workspaceId: 'ws-a',
    issuer: ISSUER,
    subject: 'oidc-admin-1',
    baseRole: 'admin',
  });
  const managerGrant = await membershipStore.grant({
    workspaceId: 'ws-a',
    issuer: ISSUER,
    subject: 'oidc-manager-1',
    baseRole: 'manager',
  });
  const salesGrant = await membershipStore.grant({
    workspaceId: 'ws-a',
    issuer: ISSUER,
    subject: 'oidc-sales-1',
    baseRole: 'sales',
  });

  const adminCtx: AuthContext = { workspaceId: 'ws-a', userId: adminGrant.userId, role: 'admin', isDemo: false };
  const managerCtx: AuthContext = { workspaceId: 'ws-a', userId: managerGrant.userId, role: 'manager', isDemo: false };
  const salesCtx: AuthContext = { workspaceId: 'ws-a', userId: salesGrant.userId, role: 'sales', isDemo: false };

  const service = new WorkspaceInvitationService(
    invitationStore,
    membershipStore,
    { issuers: [ISSUER] },
    () => currentNow,
  );

  return {
    service,
    invitationStore,
    membershipStore,
    adminCtx,
    managerCtx,
    salesCtx,
    advanceHours(hours: number) {
      currentNow = new Date(currentNow.getTime() + hours * 3_600_000);
    },
  };
}

describe('WorkspaceInvitationService (GR02-F05 / §10)', () => {
  it('admin creates invitation returning single-use token once, persists only sha256 hash, never derives sub from email', async () => {
    const { service, invitationStore, membershipStore, adminCtx } = await setup();
    const created = await service.createInvitation(adminCtx, {
      inviteeEmail: 'MinhAnh@CongTy.vn',
      displayName: 'Nguyễn Minh Anh',
      targetRole: 'sales',
    });

    expect(created.inviteToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(created.invitation).toMatchObject({
      workspaceId: 'ws-a',
      inviteeEmail: 'minhanh@congty.vn',
      displayName: 'Nguyễn Minh Anh',
      targetRole: 'sales',
      status: 'pending',
      invitedBy: adminCtx.userId,
      acceptedByIssuer: null,
      acceptedBySubject: null,
      acceptedUserId: null,
    });
    expect('tokenHash' in created.invitation).toBe(false);

    // Lookup by sha256(inviteToken) succeeds; lookup by plaintext fails; no membership provisioned yet!
    const stored = await invitationStore.findByTokenHash(hashInviteToken(created.inviteToken));
    expect(stored?.id).toBe(created.invitation.id);
    expect(await invitationStore.findByTokenHash(created.inviteToken)).toBeNull();
    expect(await membershipStore.resolveUserId(ISSUER, 'minhanh@congty.vn')).toBeNull();
  });

  it('enforces RBAC: manager can invite sales/manager/viewer but NEVER admin; sales/viewer cannot invite', async () => {
    const { service, managerCtx, salesCtx } = await setup();

    await expect(
      service.createInvitation(managerCtx, { inviteeEmail: 'boss@congty.vn', targetRole: 'admin' }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });

    const ok = await service.createInvitation(managerCtx, {
      inviteeEmail: 'rep@congty.vn',
      targetRole: 'sales',
      expiresInHours: 48,
    });
    expect(ok.invitation.targetRole).toBe('sales');

    await expect(
      service.createInvitation(salesCtx, { inviteeEmail: 'peer@congty.vn', targetRole: 'viewer' }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });
  });

  it('rejects duplicate active pending email (409 INVITATION_ALREADY_PENDING) and validates expiresInHours bounds', async () => {
    const { service, adminCtx } = await setup();
    await service.createInvitation(adminCtx, { inviteeEmail: 'dup@congty.vn', targetRole: 'sales' });

    await expect(
      service.createInvitation(adminCtx, { inviteeEmail: 'DUP@congty.vn', targetRole: 'viewer' }),
    ).rejects.toMatchObject({ code: 'INVITATION_ALREADY_PENDING', status: 409 });

    await expect(
      service.createInvitation(adminCtx, { inviteeEmail: 'a@congty.vn', targetRole: 'sales', expiresInHours: 169 }),
    ).rejects.toMatchObject({ code: 'INPUT_INVALID', status: 400 });

    await expect(
      service.createInvitation(adminCtx, { inviteeEmail: 'a@congty.vn', targetRole: 'sales', workspaceId: 'ws-b' }),
    ).rejects.toMatchObject({ code: 'WORKSPACE_FROM_CONTEXT', status: 400 });
  });

  it('accepts invitation strictly with verified OIDC (issuer, subject), provisions real membership, and rejects replay', async () => {
    const { service, membershipStore, adminCtx } = await setup();
    const { invitation, inviteToken } = await service.createInvitation(adminCtx, {
      inviteeEmail: 'newbie@congty.vn',
      displayName: 'Nhân Sự Mới',
      targetRole: 'sales',
    });

    const accepted = await service.acceptInvitation(
      { issuer: ISSUER, subject: 'idp-opaque-sub-9988', email: 'Newbie@CongTy.vn', emailVerified: true },
      { inviteToken },
    );
    expect(accepted.invitation).toMatchObject({
      id: invitation.id,
      status: 'accepted',
      acceptedByIssuer: ISSUER,
      acceptedBySubject: 'idp-opaque-sub-9988',
      acceptedUserId: accepted.membership.userId,
    });
    expect(accepted.membership).toMatchObject({
      workspaceId: 'ws-a',
      baseRole: 'sales',
      status: 'active',
    });

    // Real membership bound to verified IdP subject, NOT email
    expect(await membershipStore.resolveUserId(ISSUER, 'idp-opaque-sub-9988')).toBe(accepted.membership.userId);
    expect(await membershipStore.resolveUserId(ISSUER, 'newbie@congty.vn')).toBeNull();

    // Replay MUST fail with 409 INVITATION_ALREADY_ACCEPTED
    await expect(
      service.acceptInvitation(
        { issuer: ISSUER, subject: 'idp-other-sub', email: 'newbie@congty.vn', emailVerified: true },
        { inviteToken },
      ),
    ).rejects.toMatchObject({ code: 'INVITATION_ALREADY_ACCEPTED', status: 409 });
  });

  it('rejects unaccepted issuer, unverified email, mismatched email, expired token, and revoked token', async () => {
    const { service, adminCtx, advanceHours } = await setup();
    const inv1 = await service.createInvitation(adminCtx, {
      inviteeEmail: 'alice@congty.vn',
      targetRole: 'sales',
      expiresInHours: 24,
    });

    await expect(
      service.acceptInvitation(
        { issuer: 'https://evil.invalid', subject: 'sub-1', email: 'alice@congty.vn', emailVerified: true },
        { inviteToken: inv1.inviteToken },
      ),
    ).rejects.toMatchObject({ code: 'ISSUER_NOT_ACCEPTED', status: 403 });

    await expect(
      service.acceptInvitation(
        { issuer: ISSUER, subject: 'sub-1', email: 'alice@congty.vn', emailVerified: false },
        { inviteToken: inv1.inviteToken },
      ),
    ).rejects.toMatchObject({ code: 'EMAIL_NOT_VERIFIED', status: 403 });

    await expect(service.acceptInvitation(
      { issuer: ISSUER, subject: 'sub-1', email: 'alice@congty.vn' },
      { inviteToken: inv1.inviteToken },
    )).rejects.toMatchObject({ code: 'EMAIL_NOT_VERIFIED', status: 403 });

    await expect(service.acceptInvitation(
      { issuer: ISSUER, subject: 'sub-1', emailVerified: true },
      { inviteToken: inv1.inviteToken },
    )).rejects.toMatchObject({ code: 'EMAIL_NOT_VERIFIED', status: 403 });

    await expect(
      service.acceptInvitation(
        { issuer: ISSUER, subject: 'sub-1', email: 'bob@congty.vn', emailVerified: true },
        { inviteToken: inv1.inviteToken },
      ),
    ).rejects.toMatchObject({ code: 'INVITATION_IDENTITY_MISMATCH', status: 403 });

    // Revoke inv1 -> cannot accept
    const revoked = await service.revokeInvitation(adminCtx, inv1.invitation.id, {});
    expect(revoked.status).toBe('revoked');
    await expect(
      service.acceptInvitation(
        { issuer: ISSUER, subject: 'sub-1', email: 'alice@congty.vn', emailVerified: true },
        { inviteToken: inv1.inviteToken },
      ),
    ).rejects.toMatchObject({ code: 'INVITATION_REVOKED', status: 409 });

    // Create inv2 and let it expire -> list auto-marks expired, accept rejects 410, re-invite succeeds
    const inv2 = await service.createInvitation(adminCtx, {
      inviteeEmail: 'charlie@congty.vn',
      targetRole: 'viewer',
      expiresInHours: 2,
    });
    advanceHours(3);
    await expect(
      service.acceptInvitation(
        { issuer: ISSUER, subject: 'sub-charlie', email: 'charlie@congty.vn', emailVerified: true },
        { inviteToken: inv2.inviteToken },
      ),
    ).rejects.toMatchObject({ code: 'INVITATION_EXPIRED', status: 410 });

    const listed = await service.listInvitations(adminCtx, {});
    expect(listed.find((i) => i.id === inv2.invitation.id)?.status).toBe('expired');

    const reinvited = await service.createInvitation(adminCtx, {
      inviteeEmail: 'charlie@congty.vn',
      targetRole: 'viewer',
    });
    expect(reinvited.invitation.status).toBe('pending');
  });
});
