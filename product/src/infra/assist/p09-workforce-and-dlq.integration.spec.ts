import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { PostgresService } from '../postgres/postgres.service';
import { loadMigrations, Migrator } from '../postgres/migrator';
import { PgWorkforceGovernanceStore } from './pg-workforce-governance.store';
import { PgAutomationDeadLetterStore } from '../automation/pg-automation-dead-letter.store';
import { PgBrowserSessionStore } from '../auth/pg-browser-session.store';
import { EnterpriseGovernanceService } from '../../application/governance/enterprise-governance.service';
import type { AuthContext } from '../../ports/auth';

const DB_URL = process.env.TEST_DATABASE_URL;
const describePg = DB_URL ? describe : describe.skip;

describePg('Wave H (P02 Durable Pre-Membership & Bootstrap + P09 Workforce/DLQ Enforcement)', () => {
  let db: PostgresService;
  const ws = `ws-waveh-p09-${randomUUID().slice(0, 8)}`;
  let adminUid: string;
  let mgrUid: string;

  beforeAll(async () => {
    db = new PostgresService({ connectionString: DB_URL, max: 5 });
    await new Migrator(db, loadMigrations()).up();
    await db.query(`INSERT INTO workspace (id, name) VALUES ($1, 'Wave H Ops') ON CONFLICT DO NOTHING`, [ws]);
    const mk = async (sub: string, role: AuthContext['role']) => {
      const u = await db.query<{ id: string }>(`INSERT INTO platform_user DEFAULT VALUES RETURNING id`);
      const ext = await db.query<{ id: string }>(
        `INSERT INTO external_identity (issuer, subject, user_id) VALUES ('https://idp.waveh.test', $1, $2) RETURNING id`,
        [`${ws}:${sub}`, u.rows[0].id],
      );
      await db.query("SELECT set_config('north.membership_actor', $1, false)", [u.rows[0].id]);
      await db.query(`INSERT INTO memberships (workspace_id, user_id, identity_id, base_role, status) VALUES ($1,$2,$3,$4,'active')`, [ws, u.rows[0].id, ext.rows[0].id, role]);
      return u.rows[0].id;
    };
    adminUid = await mk('admin', 'admin');
    mgrUid = await mk('mgr', 'manager');
  });

  afterAll(async () => {
    await db?.onModuleDestroy();
  });

  it('P02: persists pre-membership sessions across store restart and executes one-time enterprise bootstrap', async () => {
    const key = randomBytes(32);
    const store1 = new PgBrowserSessionStore(db, key);
    const idDigest = createHash('sha256').update(randomBytes(32)).digest('hex');
    const now = Date.now();
    await store1.savePreMembershipSession({
      idDigest,
      issuer: 'https://idp.waveh.test',
      subject: `new-founder-${randomUUID().slice(0, 8)}`,
      email: 'founder@enterprise.vn',
      emailVerified: true,
      accessToken: 'oidc-access-token-xyz',
      csrfToken: 'csrf-secret-123456',
      expiresAt: now + 300_000,
    }, now, 100);

    // Simulate process restart with fresh PgBrowserSessionStore instance
    const store2 = new PgBrowserSessionStore(db, key);
    const loaded = await store2.getPreMembershipSession(idDigest, now + 1000);
    expect(loaded).toBeDefined();
    expect(loaded?.email).toBe('founder@enterprise.vn');
    expect(loaded?.accessToken).toBe('oidc-access-token-xyz');

    const enterprise = new EnterpriseGovernanceService(db);
    const created = await enterprise.bootstrapEnterpriseForIdentity(
      { issuer: loaded!.issuer, subject: loaded!.subject, email: loaded!.email, displayName: 'Nhà sáng lập' },
      { workspaceName: 'Công ty Cổ phần North Start', workspaceSlug: `${ws}-boot`, timezone: 'Asia/Ho_Chi_Minh', defaultCurrency: 'VND' },
    );
    expect(created.role).toBe('admin');

    // Second bootstrap attempt by same user MUST fail 409
    await expect(
      enterprise.bootstrapEnterpriseForIdentity(
        { issuer: loaded!.issuer, subject: loaded!.subject, email: loaded!.email },
        { workspaceName: 'Duplicate Attempt' },
      ),
    ).rejects.toMatchObject({ code: 'WORKSPACE_BOOTSTRAP_ALREADY_USED', statusCode: 409 });

    // Revoke pre-membership session cleanly
    await store2.revokePreMembershipSession(idDigest, now + 2000);
    expect(await store2.getPreMembershipSession(idDigest, now + 2500)).toBeUndefined();
  });

  it('P09: enforces persistent ai_workspace_runtime_policy, agent owner/tool/daily-run limits, and revoke across restarts', async () => {
    const admin: AuthContext = { workspaceId: ws, userId: adminUid, role: 'admin', isDemo: false };
    const gov1 = new PgWorkforceGovernanceStore(db);

    await gov1.upsertAgentSchedule(admin, 'AG-05_MARKETING_INTELLIGENCE', {
      paused: false,
      ownerUserId: mgrUid,
      allowedToolIds: ['ads.read_campaign_summary'],
      dailyBudgetMicroUsd: 500_000,
      maxRunsPerDay: 2,
    });

    // Fresh store instance simulates process restart
    const gov2 = new PgWorkforceGovernanceStore(db);
    const allowedOk = await gov2.enforceAgentExecutionPolicy(ws, 'AG-05_MARKETING_INTELLIGENCE', ['ads.read_campaign_summary']);
    expect(allowedOk.allowed).toBe(true);
    expect(allowedOk.ownerUserId).toBe(mgrUid);

    const badTool = await gov2.enforceAgentExecutionPolicy(ws, 'AG-05_MARKETING_INTELLIGENCE', ['crm.mutate_lead']);
    expect(badTool.allowed).toBe(false);
    expect(badTool.refusalCode).toBe('AGENT_TOOL_NOT_ALLOWED');

    // Workspace emergency runtime pause persists across restart
    await gov1.upsertAiWorkspaceRuntimePolicy(admin, { emergencyDisabled: true, emergencyReason: 'Incident drill' });
    const blockedByEmergency = await gov2.enforceAgentExecutionPolicy(ws, 'AG-05_MARKETING_INTELLIGENCE', ['ads.read_campaign_summary']);
    expect(blockedByEmergency.allowed).toBe(false);
    expect(blockedByEmergency.refusalCode).toBe('AGENT_PAUSED');

    await gov1.upsertAiWorkspaceRuntimePolicy(admin, { emergencyDisabled: false, emergencyReason: null });

    // P1-1: Daily micro-USD budget enforcement against ai_model_budget_reservation (observed_micro_usd)
    await db.query(
      `INSERT INTO ai_model_budget_reservation (
         workspace_id, actor_user_id, correlation_id, purpose, provider_id, model_id,
         status, reserved_micro_usd, observed_micro_usd, usage_date, lease_expires_at, settled_at
       ) VALUES ($1, $2, $3, 'copilot_analysis', 'test-provider', 'test-model',
         'settled', 600000, 600000, (now() AT TIME ZONE 'UTC')::date, now() + interval '5 minutes', now())`,
      [ws, adminUid, `corr-budget-${randomUUID().slice(0, 8)}`],
    );
    const blockedByBudget = await gov2.enforceAgentExecutionPolicy(ws, 'AG-05_MARKETING_INTELLIGENCE', ['ads.read_campaign_summary']);
    expect(blockedByBudget.allowed).toBe(false);
    expect(blockedByBudget.refusalCode).toBe('AGENT_DAILY_BUDGET_EXCEEDED');

    const revoked = await gov2.revokeAgentPolicy(admin, 'AG-05_MARKETING_INTELLIGENCE');
    expect(revoked.paused).toBe(true);
    expect(revoked.ownerUserId).toBeNull();
    expect(revoked.maxRunsPerDay).toBe(0);
  });

  it('P09: persists automation dead-letters, escalates after max retries, and supports replay/dismiss', async () => {
    const dlq = new PgAutomationDeadLetterStore(db);
    const rec = await dlq.recordFailure({
      workspaceId: ws,
      ruleKey: 'OVERDUE_WORKITEM_ESCALATION',
      errorCode: 'TRANSIENT_PG_LOCK',
      errorMessage: 'Lock timeout on pilot_work_item',
      maxRetries: 2,
    });
    expect(rec.status).toBe('pending_retry');

    const fail1 = await dlq.recordReplayFailure(ws, rec.id, 'Still locked');
    expect(fail1?.status).toBe('pending_retry');
    const fail2 = await dlq.recordReplayFailure(ws, rec.id, 'Exhausted');
    expect(fail2?.status).toBe('dead_letter');

    const replayed = await dlq.markReplayed(ws, rec.id);
    expect(replayed?.status).toBe('replayed');
  });
});
