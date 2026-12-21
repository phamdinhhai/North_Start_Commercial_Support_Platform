import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { ExecutionContext } from '@nestjs/common';
import { PostgresService } from '../postgres/postgres.service';
import { loadMigrations, Migrator } from '../postgres/migrator';
import { EnterpriseGovernanceService } from '../../application/governance/enterprise-governance.service';
import { EffectivePermissionGuard } from './effective-permission.guard';
import type { AuthContext, AuthContextResolver } from '../../ports/auth';

const DB_URL = process.env.TEST_DATABASE_URL;
const describePg = DB_URL ? describe : describe.skip;

function makeHttpContext(method: string, url: string, userHeader: string): ExecutionContext {
  const req = { method, url, raw: { url }, headers: { 'x-test-user': userHeader }, query: {} };
  return {
    getType: () => 'http',
    switchToHttp: () => ({ getRequest: () => req }),
  } as unknown as ExecutionContext;
}

describePg('Wave H / P04 Server-Side Effective Permission Enforcement (12 Adversarial Vectors)', () => {
  let db: PostgresService;
  let enterprise: EnterpriseGovernanceService;
  let guard: EffectivePermissionGuard;
  const wsA = `ws-p04-a-${randomUUID().slice(0, 8)}`;
  const wsB = `ws-p04-b-${randomUUID().slice(0, 8)}`;
  const contexts = new Map<string, AuthContext>();

  const authResolver: AuthContextResolver = {
    resolve: (req) => contexts.get(String(req.headers['x-test-user'] ?? '')) ?? null,
  };

  async function expectAllowed(actorKey: string, method: string, url: string) {
    const ok = await guard.canActivate(makeHttpContext(method, url, actorKey));
    expect(ok).toBe(true);
  }

  async function expectDenied(actorKey: string, method: string, url: string, expectedCap?: string) {
    let thrown: unknown = null;
    try {
      await guard.canActivate(makeHttpContext(method, url, actorKey));
    } catch (err) {
      thrown = err;
    }
    expect(thrown).not.toBeNull();
    const errObj = thrown as { getStatus?: () => number; getResponse?: () => Record<string, unknown> };
    expect(errObj.getStatus?.()).toBe(403);
    const body = errObj.getResponse?.() ?? {};
    expect(body.code).toBe('CAPABILITY_DENIED');
    if (expectedCap) expect(body.requiredCapability).toBe(expectedCap);
  }

  beforeAll(async () => {
    db = new PostgresService({ connectionString: DB_URL, max: 5 });
    await new Migrator(db, loadMigrations()).up();
    enterprise = new EnterpriseGovernanceService(db);

    await db.query(`INSERT INTO workspace (id, name) VALUES ($1, $1), ($2, $2) ON CONFLICT DO NOTHING`, [wsA, wsB]);

    const mkUser = async (key: string, ws: string, role: AuthContext['role'], bundleKey?: string): Promise<string> => {
      const u = await db.query<{ id: string }>(`INSERT INTO platform_user DEFAULT VALUES RETURNING id`);
      const id = u.rows[0].id;
      const ext = await db.query<{ id: string }>(
        `INSERT INTO external_identity (issuer, subject, user_id) VALUES ($1, $2, $3) RETURNING id`,
        ['https://idp.p04.test', `${ws}:${key}`, id],
      );
      await db.query("SELECT set_config('north.membership_actor', $1, false)", [id]);
      await db.query(
        `INSERT INTO memberships (workspace_id, user_id, identity_id, base_role, status) VALUES ($1, $2, $3, $4, 'active')`,
        [ws, id, ext.rows[0].id, role],
      );
      contexts.set(key, { workspaceId: ws, userId: id, role, isDemo: false });
      if (bundleKey) {
        const adminCtx = contexts.get('admin')!;
        await enterprise.assignPermissionBundle(adminCtx, { userId: id, bundleKey, reason: `P04 test bundle ${bundleKey}` });
      }
      return id;
    };

    await mkUser('admin', wsA, 'admin');
    await mkUser('finance_reviewer', wsA, 'admin', 'finance_reviewer');
    await mkUser('marketing_manager', wsA, 'manager', 'marketing_manager');
    await mkUser('sales_manager', wsA, 'manager', 'sales_manager');
    await mkUser('ops_manager', wsA, 'manager', 'ops_manager');
    await mkUser('cskh_agent', wsA, 'sales', 'cskh_agent');
    await mkUser('sales_rep', wsA, 'sales', 'sales_rep');
    await mkUser('viewer', wsA, 'viewer', 'executive_viewer');
    await mkUser('legacy_no_bundle_sales', wsA, 'sales');
    await mkUser('foreign_admin', wsB, 'admin');

    guard = new EffectivePermissionGuard(authResolver, {
      evaluate: (ctx) => enterprise.getEffectivePermissionsForUser(ctx.workspaceId, ctx.userId, ctx.role),
    });
  });

  afterAll(async () => {
    await db?.onModuleDestroy();
  });

  it('Vector 1-5: isolates finance_reviewer under admin ceiling from IAM, kill-switch, org, CRM write, export, and AI model admin', async () => {
    // Allowed for finance_reviewer
    await expectAllowed('finance_reviewer', 'GET', '/v1/revenue/orders');
    await expectAllowed('finance_reviewer', 'POST', '/v1/revenue/payments/11111111-1111-4111-8111-111111111111/corroborate');
    await expectAllowed('finance_reviewer', 'POST', '/v1/revenue/attribution/recompute');

    // Strictly DENIED despite canonical baseRole='admin'
    await expectDenied('finance_reviewer', 'POST', '/v1/workspace/memberships', 'membership:manage');
    await expectDenied('finance_reviewer', 'POST', '/v1/enterprise/offboarding/execute', 'membership:manage');
    await expectDenied('finance_reviewer', 'POST', '/v1/integrations/adaptive/kill-switch', 'kill_switch:manage');
    await expectDenied('finance_reviewer', 'GET', '/v1/pilot/lifecycle/leads/11111111-1111-4111-8111-111111111111/export', 'data:export_delete');
    await expectDenied('finance_reviewer', 'POST', '/v1/ai-center/models', 'ai:model_admin');
    await expectDenied('finance_reviewer', 'POST', '/v1/revenue/orders', 'sales:quote_order_write');
    await expectDenied('finance_reviewer', 'POST', '/v1/crm/intake', 'crm:lead_write');
    await expectDenied('finance_reviewer', 'POST', '/v1/pilot/leads/11111111-1111-4111-8111-111111111111/outcome', 'crm:outcome_mutate');
  });

  it('Vector 6-8: restricts marketing_manager from discounts, reclaim, pricing, payments, kill-switch, and membership', async () => {
    await expectAllowed('marketing_manager', 'GET', '/v1/ads/reporting');
    await expectAllowed('marketing_manager', 'POST', '/v1/lifecycle/initiatives');
    await expectAllowed('marketing_manager', 'GET', '/v1/revenue/intelligence');

    await expectDenied('marketing_manager', 'POST', '/v1/execution/leads/11111111-1111-4111-8111-111111111111/reclaim', 'crm:lead_reclaim');
    await expectDenied('marketing_manager', 'POST', '/v1/lifecycle/pricing-policies', 'pricing:policy_write');
    await expectDenied('marketing_manager', 'POST', '/v1/revenue/orders', 'sales:quote_order_write');
    await expectDenied('marketing_manager', 'POST', '/v1/revenue/orders/11111111-1111-4111-8111-111111111111/payments', 'revenue:payment_record');
    await expectDenied('marketing_manager', 'POST', '/v1/revenue/payments/11111111-1111-4111-8111-111111111111/corroborate', 'revenue:payment_corroborate');
    await expectDenied('marketing_manager', 'POST', '/v1/workspace/memberships', 'membership:manage');
  });

  it('Vector 9-10: separates cskh_agent and sales_rep under canonical sales role ceiling', async () => {
    // CSKH can write service cases & consent, CANNOT create quotes/orders/payments/claim/outcome
    await expectAllowed('cskh_agent', 'POST', '/v1/commercial/service-cases');
    await expectAllowed('cskh_agent', 'POST', '/v1/lifecycle/onboarding');
    await expectAllowed('cskh_agent', 'POST', '/v1/governance/consent');
    await expectDenied('cskh_agent', 'POST', '/v1/revenue/orders', 'sales:quote_order_write');
    await expectDenied('cskh_agent', 'POST', '/v1/revenue/quotes', 'sales:quote_order_write');
    await expectDenied('cskh_agent', 'POST', '/v1/revenue/orders/11111111-1111-4111-8111-111111111111/payments', 'revenue:payment_record');
    await expectDenied('cskh_agent', 'POST', '/v1/execution/leads/11111111-1111-4111-8111-111111111111/claim', 'crm:lead_claim');
    await expectDenied('cskh_agent', 'POST', '/v1/pilot/leads/11111111-1111-4111-8111-111111111111/outcome', 'crm:outcome_mutate');

    // Sales Rep can write quotes/orders/claim/outcome, CANNOT mutate CSKH service cases or onboarding
    await expectAllowed('sales_rep', 'POST', '/v1/revenue/orders');
    await expectAllowed('sales_rep', 'POST', '/v1/execution/leads/11111111-1111-4111-8111-111111111111/claim');
    await expectDenied('sales_rep', 'POST', '/v1/commercial/service-cases', 'service:case_write');
    await expectDenied('sales_rep', 'POST', '/v1/lifecycle/onboarding', 'service:onboarding_retention_write');
  });

  it('Vector 11-12: blocks viewer API mutations, ignores expired delegations, and enforces immediate revocation', async () => {
    // Viewer cannot mutate even by direct API call
    await expectAllowed('viewer', 'GET', '/v1/ads/reporting');
    await expectAllowed('viewer', 'GET', '/v1/revenue/orders');
    await expectDenied('viewer', 'POST', '/v1/crm/intake', 'crm:lead_write');
    await expectDenied('viewer', 'POST', '/v1/automation/rules', 'automation:activate');
    await expectDenied('viewer', 'POST', '/v1/ai-center/models', 'ai:model_admin');

    // Legacy user without bundle falls back strictly to sales ceiling (allowed sales routes, denied admin/manager)
    await expectAllowed('legacy_no_bundle_sales', 'POST', '/v1/revenue/orders');
    await expectDenied('legacy_no_bundle_sales', 'POST', '/v1/workspace/memberships', 'membership:manage');
    await expectDenied('legacy_no_bundle_sales', 'POST', '/v1/integrations/adaptive/kill-switch', 'kill_switch:manage');

    // Expired delegation grants ZERO elevated rights; revocation takes effect immediately
    const cskhCtx = contexts.get('cskh_agent')!;
    const adminCtx = contexts.get('admin')!;
    const pastStart = new Date(Date.now() - 7200_000).toISOString();
    const pastEnd = new Date(Date.now() - 3600_000).toISOString();
    await enterprise.createDelegation(adminCtx, {
      delegatorUserId: adminCtx.userId,
      delegateUserId: cskhCtx.userId,
      bundleKeys: ['sales_rep'],
      startsAt: pastStart,
      endsAt: pastEnd,
      reason: 'Expired delegation test',
    });
    await expectDenied('cskh_agent', 'POST', '/v1/revenue/orders', 'sales:quote_order_write');
  });

  it('Vector 13-16 (Post-Patch Security Validation): blocks percent-encoded URL bypasses, uncovered routes, delegation escalation, and revoke-last-bundle escalation', async () => {
    // P0-1: Percent-encoded static segments cannot bypass EffectivePermissionGuard
    await expectDenied('finance_reviewer', 'POST', '/v1/workspace/%6demberships', 'membership:manage');
    await expectDenied('finance_reviewer', 'POST', '/%761/enterprise/%6fffboarding/execute', 'membership:manage');
    await expectDenied('finance_reviewer', 'POST', '/v1/integrations/adaptive/%6bill-switch', 'kill_switch:manage');

    // Malformed percent-encoding fails closed with 400
    let malformedStatus = 0;
    try {
      await guard.canActivate(makeHttpContext('POST', '/v1/workspace/%ZZinvalid', 'finance_reviewer'));
    } catch (err) {
      malformedStatus = (err as { getStatus?: () => number }).getStatus?.() ?? 0;
    }
    expect(malformedStatus).toBe(400);

    // P0-2: Previously uncovered / mismatched routes strictly enforce bundles
    await expectDenied('finance_reviewer', 'POST', '/v1/revenue/quotes/q1/convert-to-order', 'sales:quote_order_write');
    await expectDenied('finance_reviewer', 'POST', '/v1/pilot/leads/l1/commands/outcome', 'crm:outcome_mutate');
    await expectDenied('finance_reviewer', 'POST', '/v1/ai-center/workforce/runtime-policy', 'kill_switch:manage');
    await expectDenied('finance_reviewer', 'PUT', '/v1/ai-center/models/connections/c1/credential', 'ai:model_admin');
    await expectDenied('finance_reviewer', 'POST', '/v1/governance/approvals/a1/decision', 'sales:discount_approve');
    await expectDenied('finance_reviewer', 'PUT', '/v1/integrations/app-configs/pancake', 'workspace:admin');
    await expectDenied('finance_reviewer', 'POST', '/v1/source-integrations/connections', 'workspace:admin');
    await expectDenied('finance_reviewer', 'POST', '/v1/integrations/mcp/discover', 'workspace:admin');
    await expectDenied('finance_reviewer', 'POST', '/v1/integrations/pancake-mcp/sync', 'workspace:admin');
    await expectDenied('finance_reviewer', 'PUT', '/v1/integrations/connections/c1/schedule', 'workspace:admin');
    await expectDenied('finance_reviewer', 'POST', '/v1/integration/enrollments', 'workspace:admin');
    await expectDenied('finance_reviewer', 'POST', '/v1/ads/mcp/c1/invoke', 'workspace:admin');
    await expectDenied('finance_reviewer', 'GET', '/v1/enterprise/audit', 'org:manage');

    // P0-3: Manager cannot escalate privilege by delegating workspace_admin to finance_reviewer
    const mktCtx = contexts.get('marketing_manager')!;
    const finCtx = contexts.get('finance_reviewer')!;
    const nowStart = new Date(Date.now() - 60_000).toISOString();
    const futureEnd = new Date(Date.now() + 3600_000).toISOString();
    await expect(
      enterprise.createDelegation(mktCtx, {
        delegatorUserId: mktCtx.userId,
        delegateUserId: finCtx.userId,
        bundleKeys: ['workspace_admin'],
        startsAt: nowStart,
        endsAt: futureEnd,
        reason: 'Privilege escalation attempt',
      }),
    ).rejects.toMatchObject({ code: 'DELEGATION_EXCEEDS_AUTHORITY', statusCode: 403 });

    // P1-1: Revoking a narrowed user's sole bundle locks capabilities to empty (NEVER escalates back to unrestricted admin!)
    const adminCtx = contexts.get('admin')!;
    const activeRow = await db.query<{ id: string }>(
      `SELECT id FROM user_permission_bundle WHERE workspace_id=$1 AND user_id=$2 AND status='active' LIMIT 1`,
      [wsA, finCtx.userId],
    );
    expect(activeRow.rows.length).toBe(1);
    await enterprise.revokePermissionBundle(adminCtx, activeRow.rows[0]!.id);
    const afterRevoke = await enterprise.getEffectivePermissionsForUser(wsA, finCtx.userId, 'admin');
    expect(afterRevoke.effectiveCapabilities.length).toBe(0);
    await expectDenied('finance_reviewer', 'POST', '/v1/workspace/memberships', 'membership:manage');
  });
});
