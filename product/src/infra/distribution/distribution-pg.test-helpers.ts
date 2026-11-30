import { randomBytes, randomUUID } from 'node:crypto';
import type { AuthRole, WorkspaceMembership } from '../../ports/auth';
import { InMemoryWorkspaceKeyring } from '../../domain/content-digest/content-digester';
import type { LeadId } from '../../domain/lead/lead';
import type {
  DistributionLeadSnapshot,
  DistributionPolicy,
} from '../../domain/distribution/distribution.types';
import { PgMembershipStore } from '../membership/pg-membership.store';
import { loadMigrations, Migrator } from '../postgres/migrator';
import { PostgresService } from '../postgres/postgres.service';
import { PgDistributionStore } from './pg-distribution.store';

export interface DistributionPgHarness {
  readonly schema: string;
  readonly ws: string;
  readonly otherWs: string;
  readonly issuer: string;
  readonly db: PostgresService;
  readonly store: PgDistributionStore;
  readonly memberships: PgMembershipStore;
  grantMember(subject: string, baseRole: AuthRole, workspaceId?: string): Promise<WorkspaceMembership>;
  revokeMember(membership: WorkspaceMembership): Promise<void>;
  setUserStatus(userId: string, status: 'active' | 'disabled'): Promise<void>;
  cleanup(): Promise<void>;
}

export async function setupDistributionPgHarness(prefix: string): Promise<DistributionPgHarness> {
  const schema = `${prefix}_${randomUUID().replaceAll('-', '')}`;
  const ws = `ws-dist-${randomUUID()}`;
  const otherWs = `ws-dist-other-${randomUUID()}`;
  const issuer = `https://idp.dist.test/${schema}`;
  const bootstrap = new PostgresService({ connectionString: process.env.TEST_DATABASE_URL });
  try {
    await bootstrap.query(`CREATE SCHEMA ${schema}`);
  } finally {
    await bootstrap.onModuleDestroy();
  }
  const db = new PostgresService({
    connectionString: process.env.TEST_DATABASE_URL,
    max: 8,
    options: `-c search_path=${schema}`,
  });
  await new Migrator(db, loadMigrations()).up();
  await db.query('INSERT INTO workspace (id, name) VALUES ($1, $1), ($2, $2)', [ws, otherWs]);
  const store = new PgDistributionStore(db);
  const memberships = new PgMembershipStore(db);
  return {
    schema,
    ws,
    otherWs,
    issuer,
    db,
    store,
    memberships,
    async grantMember(subject: string, baseRole: AuthRole, workspaceId = ws): Promise<WorkspaceMembership> {
      return memberships.grant({ workspaceId, issuer, subject, baseRole });
    },
    async revokeMember(membership: WorkspaceMembership): Promise<void> {
      const revoked = await memberships.revokeById({
        workspaceId: membership.workspaceId,
        membershipId: membership.id,
      });
      if (!revoked) throw new Error(`expected active membership ${membership.id} to be revoked`);
    },
    async setUserStatus(userId: string, status: 'active' | 'disabled'): Promise<void> {
      await db.query('UPDATE platform_user SET status = $2 WHERE id = $1', [userId, status]);
    },
    async cleanup() {
      await db.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      await db.onModuleDestroy();
    },
  };
}

export function makeKeyring(workspaceId: string, kid = 'k1'): InMemoryWorkspaceKeyring {
  const keyring = new InMemoryWorkspaceKeyring();
  keyring.rotate(workspaceId, kid, randomBytes(32));
  return keyring;
}

export function makePolicy(workspaceId: string, overrides: Partial<DistributionPolicy> = {}): DistributionPolicy {
  return {
    policyId: `pol-${randomUUID().slice(0, 8)}`,
    workspaceId,
    revision: 1,
    active: true,
    priority: 10,
    overlapResolution: 'fail_closed_conflict',
    capacityScope: 'per_policy',
    fairnessStrategy: 'round_robin',
    dailyCapacityLimit: 2,
    eligibleRoles: ['sales'],
    criteria: { productIds: ['prod-ielts'], branchIds: ['hcm-q1'] },
    candidates: [{ userId: 'sales-a' }, { userId: 'sales-b' }],
    ...overrides,
  };
}

export function makeLead(workspaceId: string, overrides: Partial<DistributionLeadSnapshot> = {}): DistributionLeadSnapshot {
  return {
    leadId: randomUUID() as LeadId,
    workspaceId,
    status: 'New',
    productId: 'prod-ielts',
    branchId: 'hcm-q1',
    ...overrides,
  };
}
