import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { WorkspaceInvitationService, hashInviteToken } from '../../application/membership/workspace-invitation.service';
import type { AuthContext } from '../../ports/auth';
import { Migrator, loadMigrations } from '../postgres/migrator';
import { PostgresService } from '../postgres/postgres.service';
import { PgMembershipStore } from './pg-membership.store';
import { PgWorkspaceInvitationStore } from './pg-workspace-invitation.store';

/**
 * PG16 integration spec for migration 053 `workspace_invitation` + `PgWorkspaceInvitationStore`
 * + `WorkspaceInvitationService` (GR02-F05 / §10).
 * Skips ONLY when TEST_DATABASE_URL is absent (CI enforces real PG16 via ci-integration.mjs).
 */
const databaseUrl = process.env.TEST_DATABASE_URL;
const integration = databaseUrl ? describe : describe.skip;
const run = randomUUID().slice(0, 8);
const WS_A = `ws-inv-a-${run}`;
const ISSUER = `https://idp.pg.test.invalid/${run}`;

integration('migration 053 + PgWorkspaceInvitationStore (PostgreSQL 16, GR02-F05)', () => {
  let db: PostgresService;
  let membershipStore: PgMembershipStore;
  let invitationStore: PgWorkspaceInvitationStore;
  let adminCtx: AuthContext;
  let currentNow = new Date('2026-12-08T00:00:00.000Z');
  const schema = `invitations_${randomUUID().replace(/-/g, '')}`;

  const makeService = () =>
    new WorkspaceInvitationService(invitationStore, membershipStore, { issuers: [ISSUER] }, () => currentNow);

  beforeAll(async () => {
    const admin = new PostgresService({ connectionString: databaseUrl, max: 1 });
    try {
      await admin.query(`CREATE SCHEMA ${schema}`);
    } finally {
      await admin.onModuleDestroy();
    }
    db = new PostgresService({ connectionString: databaseUrl, max: 2, options: `-c search_path=${schema}` });
    await new Migrator(db, loadMigrations()).up();
    await db.query('INSERT INTO workspace(id, name) VALUES ($1, $2)', [WS_A, 'Invite Workspace A']);
    membershipStore = new PgMembershipStore(db);
    invitationStore = new PgWorkspaceInvitationStore(db);
    const rootAdmin = await membershipStore.grant({
      workspaceId: WS_A,
      issuer: ISSUER,
      subject: 'pg-root-admin',
      baseRole: 'admin',
    });
    adminCtx = { workspaceId: WS_A, userId: rootAdmin.userId, role: 'admin', isDemo: false };
  });

  afterAll(async () => {
    await db?.onModuleDestroy().catch(() => undefined);
    const admin = new PostgresService({ connectionString: databaseUrl, max: 1 });
    try {
      await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    } finally {
      await admin.onModuleDestroy();
    }
  });

  it('persists only sha256(token), blocks duplicate pending email, and atomically provisions memberships row on accept', async () => {
    const service = makeService();
    const created = await service.createInvitation(adminCtx, {
      inviteeEmail: 'sales.rep@northstart.vn',
      displayName: 'Lê Hoàng Nam',
      targetRole: 'sales',
      expiresInHours: 48,
    });

    // Verify DB stores ONLY sha256(inviteToken), never plaintext token
    const rawRow = await db.query<{ token_hash: string; status: string }>(
      'SELECT token_hash, status FROM workspace_invitation WHERE id = $1',
      [created.invitation.id],
    );
    expect(rawRow.rows).toEqual([
      { token_hash: hashInviteToken(created.inviteToken), status: 'pending' },
    ]);
    expect(rawRow.rows[0].token_hash).not.toBe(created.inviteToken);

    // Duplicate active pending email blocked by unique index -> 409 INVITATION_ALREADY_PENDING
    await expect(
      service.createInvitation(adminCtx, { inviteeEmail: 'SALES.REP@northstart.vn', targetRole: 'viewer' }),
    ).rejects.toMatchObject({ code: 'INVITATION_ALREADY_PENDING', status: 409 });

    // Wrong email mismatch -> 403; unverified email -> 403; neither provisions membership
    await expect(
      service.acceptInvitation(
        { issuer: ISSUER, subject: 'pg-sub-nam-01', email: 'other@northstart.vn', emailVerified: true },
        { inviteToken: created.inviteToken },
      ),
    ).rejects.toMatchObject({ code: 'INVITATION_IDENTITY_MISMATCH', status: 403 });

    await expect(
      service.acceptInvitation(
        { issuer: ISSUER, subject: 'pg-sub-nam-01', email: 'sales.rep@northstart.vn', emailVerified: false },
        { inviteToken: created.inviteToken },
      ),
    ).rejects.toMatchObject({ code: 'EMAIL_NOT_VERIFIED', status: 403 });

    expect(await membershipStore.resolveUserId(ISSUER, 'pg-sub-nam-01')).toBeNull();

    // Verified OIDC identity accepts -> real memberships + external_identity + membership_audit rows created atomically
    const accepted = await service.acceptInvitation(
      { issuer: ISSUER, subject: 'pg-sub-nam-01', email: 'sales.rep@northstart.vn', emailVerified: true },
      { inviteToken: created.inviteToken },
    );
    expect(accepted.invitation).toMatchObject({
      status: 'accepted',
      acceptedByIssuer: ISSUER,
      acceptedBySubject: 'pg-sub-nam-01',
      acceptedUserId: accepted.membership.userId,
    });
    expect(accepted.membership).toMatchObject({
      workspaceId: WS_A,
      baseRole: 'sales',
      status: 'active',
    });

    expect(await membershipStore.resolveUserId(ISSUER, 'pg-sub-nam-01')).toBe(accepted.membership.userId);
    expect(await membershipStore.resolveUserId(ISSUER, 'sales.rep@northstart.vn')).toBeNull();

    const auditRows = await db.query<{ operation: string; actor_user_id: string | null }>(
      'SELECT operation, actor_user_id FROM membership_audit WHERE membership_id = $1',
      [accepted.membership.id],
    );
    expect(auditRows.rows).toEqual([{ operation: 'grant', actor_user_id: adminCtx.userId }]);

    // Replay rejected with 409 INVITATION_ALREADY_ACCEPTED
    await expect(
      service.acceptInvitation(
        { issuer: ISSUER, subject: 'pg-sub-nam-02', email: 'sales.rep@northstart.vn', emailVerified: true },
        { inviteToken: created.inviteToken },
      ),
    ).rejects.toMatchObject({ code: 'INVITATION_ALREADY_ACCEPTED', status: 409 });
  });

  it('enforces expiry (410) and revocation (409) in PostgreSQL without provisioning memberships', async () => {
    const service = makeService();
    const expInv = await service.createInvitation(adminCtx, {
      inviteeEmail: 'expired@northstart.vn',
      targetRole: 'viewer',
      expiresInHours: 1,
    });
    const revInv = await service.createInvitation(adminCtx, {
      inviteeEmail: 'revoked@northstart.vn',
      targetRole: 'manager',
      expiresInHours: 24,
    });

    const revoked = await service.revokeInvitation(adminCtx, revInv.invitation.id, {});
    expect(revoked.status).toBe('revoked');
    await expect(
      service.acceptInvitation(
        { issuer: ISSUER, subject: 'pg-sub-revoked', email: 'revoked@northstart.vn', emailVerified: true },
        { inviteToken: revInv.inviteToken },
      ),
    ).rejects.toMatchObject({ code: 'INVITATION_REVOKED', status: 409 });

    // Advance clock past 1h expiry
    currentNow = new Date(currentNow.getTime() + 2 * 3_600_000);
    await expect(
      service.acceptInvitation(
        { issuer: ISSUER, subject: 'pg-sub-expired', email: 'expired@northstart.vn', emailVerified: true },
        { inviteToken: expInv.inviteToken },
      ),
    ).rejects.toMatchObject({ code: 'INVITATION_EXPIRED', status: 410 });

    const expDb = await db.query<{ status: string }>('SELECT status FROM workspace_invitation WHERE id = $1', [
      expInv.invitation.id,
    ]);
    expect(expDb.rows[0]?.status).toBe('expired');
    expect(await membershipStore.resolveUserId(ISSUER, 'pg-sub-expired')).toBeNull();
    expect(await membershipStore.resolveUserId(ISSUER, 'pg-sub-revoked')).toBeNull();
  });
});
