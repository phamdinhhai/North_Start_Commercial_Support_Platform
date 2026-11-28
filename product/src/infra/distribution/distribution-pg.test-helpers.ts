import { randomBytes, randomUUID } from 'node:crypto';
import type { AuthRole, MembershipReader, WorkspaceMembership } from '../../ports/auth';
import { InMemoryWorkspaceKeyring } from '../../domain/content-digest/content-digester';
import type { LeadId } from '../../domain/lead/lead';
import type {
  DistributionLeadSnapshot,
  DistributionPolicy,
} from '../../domain/distribution/distribution.types';
import { loadMigrations, Migrator } from '../postgres/migrator';
import { PostgresService } from '../postgres/postgres.service';
import { PgDistributionStore } from './pg-distribution.store';

export class LiveMembershipStub implements Pick<MembershipReader, 'listActive'> {
  private readonly rows = new Map<string, WorkspaceMembership[]>();

  grant(userId: string, workspaceId: string, baseRole: AuthRole): void {
    const existing = (this.rows.get(userId) ?? []).filter((m) => m.workspaceId !== workspaceId);
    existing.push({
      id: `mem-${userId}-${workspaceId}`,
      workspaceId,
      userId,
      baseRole,
      status: 'active',
      createdAt: new Date('2026-11-01T00:00:00.000Z'),
      revokedAt: null,
    });
    this.rows.set(userId, existing);
  }

  revoke(userId: string, workspaceId: string): void {
    const existing = this.rows.get(userId) ?? [];
    this.rows.set(userId, existing.filter((m) => m.workspaceId !== workspaceId));
  }

  async listActive(userId: string): Promise<WorkspaceMembership[]> {
    return this.rows.get(userId) ?? [];
  }
}

export interface DistributionPgHarness {
  readonly schema: string;
  readonly ws: string;
  readonly otherWs: string;
  readonly db: PostgresService;
  readonly store: PgDistributionStore;
  cleanup(): Promise<void>;
}

export async function setupDistributionPgHarness(prefix: string): Promise<DistributionPgHarness> {
  const schema = `${prefix}_${randomUUID().replaceAll('-', '')}`;
  const ws = `ws-dist-${randomUUID()}`;
  const otherWs = `ws-dist-other-${randomUUID()}`;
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
  return {
    schema,
    ws,
    otherWs,
    db,
    store,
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
