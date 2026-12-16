import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import type { CopilotThreadRecord, CopilotThreadTurn } from '../../ports/copilot-thread-store';
import { loadMigrations, Migrator } from '../postgres/migrator';
import { PostgresService } from '../postgres/postgres.service';
import { PgCopilotThreadStore } from './pg-copilot-thread.store';

const suite = process.env.TEST_DATABASE_URL ? describe : describe.skip;

suite('Copilot history in PostgreSQL', () => {
  const actor: AuthContext = { workspaceId: 'copilot-' + randomUUID(), userId: randomUUID(), role: 'sales', isDemo: false };
  const other: AuthContext = { ...actor, userId: randomUUID() };
  const identity = randomUUID();
  let db: PostgresService;
  let repository: PgCopilotThreadStore;

  beforeAll(async () => {
    db = new PostgresService({ connectionString: process.env.TEST_DATABASE_URL });
    await new Migrator(db, loadMigrations()).up();
    await db.query('INSERT INTO workspace(id,name) VALUES($1,$1)', [actor.workspaceId]);
    await db.query('INSERT INTO platform_user(id) VALUES($1),($2)', [actor.userId, other.userId]);
    await db.query(
      "INSERT INTO external_identity(id,issuer,subject,user_id) VALUES($1,'https://fixture.invalid',$2::uuid::text,$2)",
      [identity, actor.userId],
    );
    await db.query(
      "INSERT INTO memberships(workspace_id,user_id,identity_id,base_role) VALUES($1,$2,$3,'sales')",
      [actor.workspaceId, actor.userId, identity],
    );
    repository = new PgCopilotThreadStore(db);
  }, 30000);

  afterAll(async () => { await db?.onModuleDestroy(); });

  function thread(): CopilotThreadRecord {
    const now = new Date().toISOString();
    return {
      threadId: randomUUID(), workspaceId: actor.workspaceId, userId: actor.userId, ownerRole: actor.role,
      title: 'Synthetic conversation', route: '/ads', entityId: null, entityType: null,
      createdAt: now, updatedAt: now, archived: false, turns: [],
    };
  }

  function turn(turnNumber: number): CopilotThreadTurn {
    return {
      turnId: randomUUID(), turnNumber, question: 'Synthetic request', answer: 'Synthetic response',
      intent: 'ads_marketing_summary', sufficiencyStatus: 'INSUFFICIENT_EVIDENCE', skillsUsed: [],
      routeProvider: 'deterministic_local', citations: [], suggestedActions: [], traceId: null,
      createdAt: new Date().toISOString(),
    };
  }

  it('reopens in a fresh pool, rejects concurrent duplicate turn numbers, and applies archive and deletion', async () => {
    const grant = await repository.begin(actor);
    expect(grant).toBeTruthy();
    const first = thread();
    expect(await repository.append(actor, grant!, first, turn(1))).toBe(true);
    const reopenedPool = new PostgresService({ connectionString: process.env.TEST_DATABASE_URL });
    const reopened = new PgCopilotThreadStore(reopenedPool);
    try {
      const saved = await reopened.load(actor, first.threadId);
      expect(saved?.turns.map(entry => entry.turnNumber)).toEqual([1]);
      const updates = await Promise.all([
        repository.append(actor, grant!, saved!, turn(2)), reopened.append(actor, grant!, saved!, turn(2)),
      ]);
      expect(updates.sort()).toEqual([false, true]);
      expect(await reopened.load(other, first.threadId)).toBeUndefined();
      expect(await reopened.load({ ...actor, workspaceId: 'foreign-workspace' }, first.threadId)).toBeUndefined();
      expect(await reopened.archive(actor, first.threadId, true)).toBe(true);
      expect((await reopened.load(actor, first.threadId))?.archived).toBe(true);
      const archived = await reopened.load(actor, first.threadId);
      expect(await repository.append(actor, grant!, archived!, turn(3))).toBe(false);
      expect(await reopened.archive(actor, first.threadId, false)).toBe(true);
      expect(await reopened.delete(actor, first.threadId)).toBe(true);
      expect(await reopened.load(actor, first.threadId)).toBeUndefined();
    } finally {
      await reopenedPool.onModuleDestroy();
    }
  });

  it('hides expired and revoked history even after an equivalent membership is granted', async () => {
    const grant = await repository.begin(actor);
    const first = thread();
    expect(await repository.append(actor, grant!, first, turn(1))).toBe(true);
    await db.query("UPDATE copilot_thread_history SET updated_at = now() - interval '31 days' WHERE id=$1", [first.threadId]);
    expect(await repository.load(actor, first.threadId)).toBeUndefined();
    const second = thread();
    expect(await repository.append(actor, grant!, second, turn(1))).toBe(true);
    await db.query("UPDATE memberships SET status='revoked', revoked_at=now() WHERE id=$1", [grant]);
    expect(await repository.load(actor, second.threadId)).toBeUndefined();
    await db.query(
      "INSERT INTO memberships(workspace_id,user_id,identity_id,base_role) VALUES($1,$2,$3,'sales')",
      [actor.workspaceId, actor.userId, identity],
    );
    expect(await repository.list(actor)).toEqual([]);
    expect(await repository.append(actor, grant!, thread(), turn(1))).toBe(false);
  });
});
