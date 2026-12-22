import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { UniversalCopilotService, type UniversalCopilotDeps } from '../../application/assist/universal-copilot.service';
import type { AuthContext } from '../../ports/auth';
import type { CopilotThreadRecord, CopilotThreadTurn } from '../../ports/copilot-thread-store';
import type { PilotLoopState } from '../../ports/pilot-loop.types';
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

  it('does not replay a thread after an operator is granted a different role', async () => {
    const grant = await repository.begin(actor);
    const first = thread();
    expect(await repository.append(actor, grant!, first, turn(1))).toBe(true);
    await db.query("UPDATE memberships SET status='revoked', revoked_at=now() WHERE id=$1", [grant]);
    const managerGrant = (await db.query<{ id: string }>(
      "INSERT INTO memberships(workspace_id,user_id,identity_id,base_role) VALUES($1,$2,$3,'manager') RETURNING id",
      [actor.workspaceId, actor.userId, identity],
    )).rows[0].id;
    const manager = { ...actor, role: 'manager' as const };
    expect(await repository.load(manager, first.threadId)).toBeUndefined();
    expect(await repository.list(manager)).toEqual([]);
    expect(await repository.archive(manager, first.threadId, true)).toBe(false);
    expect(await repository.delete(manager, first.threadId)).toBe(false);
    expect(await repository.begin(manager)).toBe(managerGrant);
  });

  it('reopens safe metadata and omits historical content after source access changes', async () => {
    const manager = { ...actor, role: 'manager' as const };
    const grant = (await repository.begin(manager))!;
    const secret = 'synthetic historical source content';
    const leadId = randomUUID();
    const leadThread = { ...thread(), entityType: 'lead', entityId: leadId, ownerRole: manager.role };
    const kbThread = { ...thread(), ownerRole: manager.role };
    const saved: CopilotThreadTurn = {
      ...turn(1), intent: 'knowledge_policy', question: secret, answer: secret,
      citations: [{ sourceId: 'retired-knowledge-revision', title: secret, excerpt: secret, href: '/knowledge' }],
      suggestedActions: [{ label: secret, route: '/knowledge', actionType: 'navigate' }],
      artifact: { summary: secret },
    };
    expect(await repository.append(manager, grant, leadThread, { ...saved, intent: 'lead_summary' })).toBe(true);
    expect(await repository.append(manager, grant, kbThread, saved)).toBe(true);

    const restartedPool = new PostgresService({ connectionString: process.env.TEST_DATABASE_URL });
    let leadVisible = true;
    try {
      const copilot = new UniversalCopilotService({
        threadStore: new PgCopilotThreadStore(restartedPool),
        pilotStore: { load: vi.fn(async () => ({ lead: { id: leadId, workspaceId: actor.workspaceId }, workItems: [] }) as unknown as PilotLoopState) },
        leadAccessPolicy: { canAccessLead: () => leadVisible },
        knowledge: {}, agents: {}, gateway: {},
      } as unknown as UniversalCopilotDeps);
      // Authorized owner can read their real Lead conversation across process restart (Wave J Sec 6)
      const leadReplay = await copilot.getThread(manager, leadThread.threadId);
      expect(leadReplay.turns.map(entry => entry.turnNumber)).toEqual([1]);
      // Retired / unverifiable KB citation MUST still be redacted fail-closed (I-09)
      const replay = await copilot.getThread(manager, kbThread.threadId);
      expect(replay.turns[0]).toMatchObject({ citations: [], suggestedActions: [] });
      expect(JSON.stringify(replay)).not.toContain(secret);
      expect(JSON.stringify(replay)).not.toContain('retired-knowledge-revision');
      // Authorized live turn with verified non-KB citation stays readable across restart
      const okThread = { ...thread(), ownerRole: manager.role };
      const okTurn: CopilotThreadTurn = {
        ...turn(1),
        question: 'Tình hình doanh thu đối soát hôm nay?',
        answer: 'Doanh thu đã xác minh: 8.500.000 VND.',
        citations: [{ sourceId: `workspace:${actor.workspaceId}:revenue-reconciliation`, title: 'Sổ đối soát', excerpt: '8.500.000 VND', href: '/intelligence' }],
      };
      expect(await repository.append(manager, grant, okThread, okTurn)).toBe(true);
      const okReplay = await copilot.getThread(manager, okThread.threadId);
      expect(okReplay.turns[0]?.question).toBe('Tình hình doanh thu đối soát hôm nay?');
      expect(okReplay.turns[0]?.answer).toBe('Doanh thu đã xác minh: 8.500.000 VND.');
      leadVisible = false;
      await expect(copilot.getThread(manager, leadThread.threadId)).rejects.toMatchObject({ status: 404 });
      const visibleIds = (await copilot.listThreads(manager)).map(entry => entry.threadId);
      expect(visibleIds).not.toContain(leadThread.threadId);
      expect(visibleIds).toEqual(expect.arrayContaining([kbThread.threadId, okThread.threadId]));
      expect(visibleIds).toHaveLength(2);
      await db.query("UPDATE memberships SET status='revoked', revoked_at=now() WHERE id=$1", [grant]);
      await expect(copilot.getThread(manager, kbThread.threadId)).rejects.toMatchObject({ status: 403 });
    } finally {
      await restartedPool.onModuleDestroy();
    }
  });
});
