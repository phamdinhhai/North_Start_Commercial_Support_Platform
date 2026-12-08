import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { AppModule } from '../src/app.module';
import { AuditStore } from '../src/infra/audit/audit-store';
import { AuthService } from '../src/infra/auth/auth.service';
import { InMemoryPilotStore } from '../src/infra/pilot/in-memory-pilot.store';
import type { AuthContext, AuthContextResolver, AuthRequestLike, AuthRole } from '../src/ports/auth';

let app: NestFastifyApplication;

const ENV_KEYS = [
  'DEPLOYMENT_MODE',
  'PILOT_STORE_MODE',
  'AUTH_DEV_UNSIGNED_TOKENS',
  'DEMO_WORKSPACES',
  'DISTRIBUTION_ENABLED',
  'KNOWLEDGE_ENABLED',
] as const;

const savedEnv: Record<string, string | undefined> = {};
const ALLOWED_ROLES = new Set<AuthRole>(['admin', 'manager', 'sales', 'viewer']);

const testAuthResolver: AuthContextResolver = {
  resolve(request: AuthRequestLike): AuthContext | null {
    const raw = request.headers['authorization'] ?? request.headers['Authorization'];
    if (typeof raw !== 'string' || !/^Bearer\s+[^\s]+$/.test(raw)) return null;
    try {
      const parsed = JSON.parse(Buffer.from(raw.slice(7).trim(), 'base64').toString('utf8')) as Record<string, unknown>;
      if (typeof parsed.workspaceId !== 'string' || typeof parsed.userId !== 'string') return null;
      if (typeof parsed.role !== 'string' || !ALLOWED_ROLES.has(parsed.role as AuthRole)) return null;
      return { workspaceId: parsed.workspaceId, userId: parsed.userId, role: parsed.role as AuthRole, isDemo: false };
    } catch {
      return null;
    }
  },
};

function bearer(workspaceId: string, userId: string, role: AuthRole): string {
  return `Bearer ${Buffer.from(JSON.stringify({ workspaceId, userId, role })).toString('base64')}`;
}

function req(method: 'GET' | 'POST' | 'DELETE', url: string, auth?: string, payload?: unknown) {
  return app.getHttpAdapter().getInstance().inject({
    method,
    url,
    ...(auth ? { headers: { authorization: auth } } : {}),
    ...(payload !== undefined ? { payload: payload as Record<string, unknown> } : {}),
  });
}

describe('Wave 8 §7 cross-boundary HTTP contract acceptance suite', () => {
  beforeAll(async () => {
    for (const key of ENV_KEYS) savedEnv[key] = process.env[key];
    process.env.DEPLOYMENT_MODE = 'test';
    process.env.PILOT_STORE_MODE = 'memory';
    process.env.AUTH_DEV_UNSIGNED_TOKENS = 'true';
    process.env.DEMO_WORKSPACES = 'false';
    delete process.env.DISTRIBUTION_ENABLED;
    delete process.env.KNOWLEDGE_ENABLED;

    // Share one InMemoryPilotStore across PilotLoop/NativeCRM/Revenue/Copilot modules (mirrors shared Postgres).
    const sharedPilotStore = new InMemoryPilotStore(new AuditStore());
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(InMemoryPilotStore)
      .useValue(sharedPilotStore)
      .overrideProvider(AuthService)
      .useValue(testAuthResolver)
      .compile();

    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    app.setGlobalPrefix('v1', { exclude: ['health', 'health/readiness', 'v1/health', 'v1/health/readiness'] });
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    try {
      await app?.close();
    } finally {
      for (const key of ENV_KEYS) {
        if (savedEnv[key] === undefined) delete process.env[key];
        else process.env[key] = savedEnv[key];
      }
    }
  });

  it('1. Default profile & Starter Kits: neutral default, admin applies kits with zero code change, sales gets 403', async () => {
    const ws = 'ws-w8-kits';
    const admin = bearer(ws, 'admin-1', 'admin');
    const sales = bearer(ws, 'sales-1', 'sales');

    expect((await req('GET', '/v1/crm/profile')).statusCode).toBe(401);

    const def = await req('GET', '/v1/crm/profile', admin);
    expect(def.statusCode).toBe(200);
    expect(def.json()).toMatchObject({ profileKey: 'general_sales_default', operatingMode: 'native_crm' });
    expect(def.json().pipelines[0].stages.every((s: { levelCode?: string | null }) => !s.levelCode)).toBe(true);

    const kits = await req('GET', '/v1/crm/starter-kits', sales);
    expect(kits.statusCode).toBe(200);
    expect(kits.json().items.map((k: { key: string }) => k.key)).toEqual(
      expect.arrayContaining(['general_sales_default', 'education_telesales_sashi', 'b2b_consultative_sales']),
    );

    expect((await req('POST', '/v1/crm/starter-kits/apply', sales, { starterKitKey: 'education_telesales_sashi' })).statusCode).toBe(403);

    const appliedEdu = await req('POST', '/v1/crm/starter-kits/apply', admin, {
      starterKitKey: 'education_telesales_sashi',
      seedCatalog: true,
      seedSmartViews: true,
    });
    expect(appliedEdu.statusCode).toBe(200);
    expect(appliedEdu.json().profile.starterKitKey).toBe('education_telesales_sashi');
    expect(appliedEdu.json().seededCatalogCount).toBeGreaterThan(0);

    const readEdu = await req('GET', '/v1/crm/profile', admin);
    expect(readEdu.statusCode).toBe(200);
    expect(readEdu.json().starterKitKey).toBe('education_telesales_sashi');

    const appliedB2b = await req('POST', '/v1/crm/starter-kits/apply', admin, {
      starterKitKey: 'b2b_consultative_sales',
      seedCatalog: false,
      seedSmartViews: false,
    });
    expect(appliedB2b.statusCode).toBe(200);
    expect(appliedB2b.json().profile.starterKitKey).toBe('b2b_consultative_sales');
    expect(appliedB2b.json().versionRecord.version).toBeGreaterThan(appliedEdu.json().versionRecord.version);
  });

  it('2. Custom field archival & Pipeline config: blocks active stage drop (409), allows non-destructive archival & version history', async () => {
    const ws = 'ws-w8-gov';
    const admin = bearer(ws, 'admin-gov', 'admin');
    const sales = bearer(ws, 'sales-gov', 'sales');

    const initial = (await req('GET', '/v1/crm/profile', admin)).json();
    const withCustomField = {
      profileKey: initial.profileKey, displayName: initial.displayName, operatingMode: initial.operatingMode,
      customFields: [...initial.customFields, { key: 'trial_attended', label: 'Trial Attended', type: 'boolean', required: false, mandatoryContext: 'none' }],
      pipelines: initial.pipelines, changeSummary: 'Add trial_attended field',
    };
    const saved = await req('POST', '/v1/crm/profile', admin, withCustomField);
    expect(saved.statusCode).toBe(200);
    expect(saved.json().versionRecord.version).toBeGreaterThanOrEqual(2);

    // Seed an active Deal occupying stage[0] ('new_inquiry')
    expect((await req('POST', '/v1/crm/intake', admin, {
      intakeMode: 'manual_capture', displayName: 'Stage Guard Lead', sourceChannel: 'website',
      utterance: 'Interested in demo', createDeal: true, expectedValueMinor: 5_000_000,
    })).statusCode).toBe(201);

    const dropFirstStage = { ...withCustomField, pipelines: [{ ...initial.pipelines[0], stages: initial.pipelines[0].stages.slice(1) }] };
    const blockedPreview = await req('POST', '/v1/crm/profile/preview-impact', admin, dropFirstStage);
    expect(blockedPreview.statusCode).toBe(200);
    expect(blockedPreview.json().safeToPublish).toBe(false);
    expect(blockedPreview.json().removedStagesWithActiveDeals).toHaveLength(1);

    const blockedSave = await req('POST', '/v1/crm/profile', admin, dropFirstStage);
    expect(blockedSave.statusCode).toBe(409);
    expect(blockedSave.json().code).toBe('CONFIG_IMPACT_BLOCKED');

    // Non-destructive custom field archival (deprecated: true)
    const archivedPayload = {
      ...withCustomField,
      customFields: withCustomField.customFields.map((f: Record<string, unknown>) => (f.key === 'trial_attended' ? { ...f, deprecated: true } : f)),
      changeSummary: 'Archive trial_attended non-destructively',
    };
    const safePreview = await req('POST', '/v1/crm/profile/preview-impact', admin, archivedPayload);
    expect(safePreview.statusCode).toBe(200);
    expect(safePreview.json().safeToPublish).toBe(true);
    expect(safePreview.json().deprecatedCustomFieldKeys).toContain('trial_attended');

    expect((await req('POST', '/v1/crm/profile', admin, archivedPayload)).statusCode).toBe(200);
    expect((await req('GET', '/v1/crm/profile/versions', sales)).statusCode).toBe(403);

    const versions = await req('GET', '/v1/crm/profile/versions', admin);
    expect(versions.statusCode).toBe(200);
    expect(versions.json().items.length).toBeGreaterThanOrEqual(2);
  });

  it('3. Native CRM Intake: tri-state boolean false & number 0, workspace isolation (404), sales RBAC (403) & stale version (409)', async () => {
    const ws = 'ws-w8-intake';
    const admin = bearer(ws, 'admin-in', 'admin');
    const salesA = bearer(ws, 'sales-a', 'sales');
    const salesB = bearer(ws, 'sales-b', 'sales');
    const otherAdmin = bearer('ws-w8-other', 'admin-other', 'admin');

    const base = (await req('GET', '/v1/crm/profile', admin)).json();
    expect((await req('POST', '/v1/crm/profile', admin, {
      profileKey: base.profileKey,
      displayName: base.displayName,
      operatingMode: base.operatingMode,
      customFields: [
        ...base.customFields,
        { key: 'has_prior_course', label: 'Has Prior Course', type: 'boolean', required: false },
        { key: 'score_baseline', label: 'Score Baseline', type: 'number', required: false },
        { key: 'unset_flag', label: 'Unset Flag', type: 'boolean', required: false },
      ],
      pipelines: base.pipelines,
    })).statusCode).toBe(200);

    // Exact ManualLeadIntakePayload shape from frontend/src/modules/crm/crm-payload-contracts.ts
    const intake = await req('POST', '/v1/crm/intake', salesA, {
      intakeMode: 'manual_capture', displayName: 'Tran Minh Khang', sourceChannel: 'walk_in',
      phone: '0901234567', email: 'khang@example.com', utterance: 'Can tu van khoa hoc IELTS buoi toi, hoc phi bao nhieu?',
      customFieldValues: { has_prior_course: false, score_baseline: 0 }, createDeal: true, expectedValueMinor: 12_000_000,
    });
    expect(intake.statusCode).toBe(201);
    const { leadId, dealId } = intake.json() as { leadId: string; dealId: string };
    expect(leadId).toEqual(expect.any(String));
    expect(dealId).toEqual(expect.any(String));

    const ownCtx = await req('GET', `/v1/crm/leads/${leadId}/context`, salesA);
    expect(ownCtx.statusCode).toBe(200);
    const savedFields = ownCtx.json().extension.customFieldValues as Record<string, unknown>;
    expect(savedFields.has_prior_course).toBe(false);
    expect(savedFields.score_baseline).toBe(0);
    expect('unset_flag' in savedFields).toBe(false);
    expect(ownCtx.json().deals[0]).toMatchObject({ id: dealId, expectedValueMinor: 12_000_000 });

    expect((await req('GET', `/v1/crm/leads/${leadId}/context`, salesB)).statusCode).toBe(403);
    expect((await req('GET', `/v1/crm/leads/${leadId}/context`, otherAdmin)).statusCode).toBe(404);
    expect((await req('POST', `/v1/pilot/leads/${leadId}/context`, salesA, {
      text: 'Stale write check', reason: 'test', expectedVersion: 999, idempotencyKey: 'w8-stale-1',
    })).statusCode).toBe(409);
  });

  it('4. Customer 360 & Reversible Linking: requires evidenceRef (400), enforces RBAC (403), links & unlinks reversibly', async () => {
    const ws = 'ws-w8-c360';
    const admin = bearer(ws, 'admin-c360', 'admin');
    const sales = bearer(ws, 'sales-c360', 'sales');

    const intake = await req('POST', '/v1/crm/intake', sales, {
      intakeMode: 'manual_capture',
      displayName: 'Le Thu Ha',
      sourceChannel: 'hotline',
      utterance: 'Hoi lich khai giang thang sau',
    });
    expect(intake.statusCode).toBe(201);
    const leadId = intake.json().leadId as string;

    // Exact CreateCustomerPayload shape from frontend/src/modules/crm/crm-payload-contracts.ts
    const cust = await req('POST', '/v1/crm/customers', admin, {
      displayName: 'Le Thu Ha (Phu huynh)',
      phone: '0912345678',
      email: 'ha@example.com',
      contactPoints: [{ kind: 'zalo', value: 'zalo-ha-01', isPrimary: false }],
    });
    expect(cust.statusCode).toBe(201);
    const customerId = cust.json().customer.id as string;

    expect((await req('POST', `/v1/crm/customers/${customerId}/link-lead`, admin, { leadId, reason: 'Missing ref' })).statusCode).toBe(400);
    expect((await req('POST', `/v1/crm/customers/${customerId}/link-lead`, sales, { leadId, reason: 'Sales link', evidenceRef: 'call-01' })).statusCode).toBe(403);
    expect((await req('POST', `/v1/crm/customers/${customerId}/link-lead`, admin, {
      leadId,
      reason: 'Verified phone call',
      evidenceRef: 'call-log-2026-12-08',
    })).statusCode).toBe(200);

    const afterLink = await req('GET', `/v1/crm/customers/${customerId}`, admin);
    expect(afterLink.statusCode).toBe(200);
    expect(afterLink.json().linkedLeadIds).toContain(leadId);

    expect((await req('POST', `/v1/crm/customers/${customerId}/unlink-lead`, admin, { leadId, reason: 'Reversible unlink' })).statusCode).toBe(200);
    const afterUnlink = await req('GET', `/v1/crm/customers/${customerId}`, admin);
    expect(afterUnlink.json().linkedLeadIds).not.toContain(leadId);
  });

  it('5. Repeat-Purchase Episode: no-prior-deal AND with-prior-deal preserve prior records without auto-merge', async () => {
    const ws = 'ws-w8-repeat';
    const admin = bearer(ws, 'admin-rep', 'admin');

    const cust = await req('POST', '/v1/crm/customers', admin, { displayName: 'Nguyen Van An', phone: '0988111222' });
    expect(cust.statusCode).toBe(201);
    const customerId = cust.json().customer.id as string;

    const ep1 = await req('POST', `/v1/crm/customers/${customerId}/repeat-episode`, admin, {
      episodeKind: 'repeat_purchase', title: 'Episode 1', expectedValueMinor: 8_000_000, reason: 'Returning student',
    });
    expect(ep1.statusCode).toBe(201);
    expect(ep1.json()).toMatchObject({ customerId, parentDealId: null, episodeKind: 'repeat_purchase', priorDealPreserved: true, autoMerged: false });

    const ep2 = await req('POST', `/v1/crm/customers/${customerId}/repeat-episode`, admin, {
      parentDealId: ep1.json().newDeal.id, episodeKind: 'renewal', title: 'Episode 2 Renewal', expectedValueMinor: 10_000_000, reason: 'Next level renewal',
    });
    expect(ep2.statusCode).toBe(201);
    expect(ep2.json()).toMatchObject({ customerId, parentDealId: ep1.json().newDeal.id, episodeKind: 'renewal', priorDealPreserved: true, autoMerged: false });
    expect(ep2.json().newLeadId).not.toBe(ep1.json().newLeadId);
    expect(ep2.json().newDeal.id).not.toBe(ep1.json().newDeal.id);

    const detail = await req('GET', `/v1/crm/customers/${customerId}`, admin);
    expect(detail.statusCode).toBe(200);
    expect(detail.json().deals.length).toBeGreaterThanOrEqual(2);
    expect(detail.json().linkedLeadIds).toEqual(expect.arrayContaining([ep1.json().newLeadId, ep2.json().newLeadId]));
  });

  it('6. Smart Views & 4 Commercial Funnel Reports: sales personal view without admin approval, 4 perspectives + ADR-008 + CSV', async () => {
    const ws = 'ws-w8-reports';
    const admin = bearer(ws, 'admin-rep', 'admin');
    const sales = bearer(ws, 'sales-rep', 'sales');

    const personalView = await req('POST', '/v1/crm/smart-views', sales, {
      scope: 'personal',
      entityKind: 'deal',
      name: 'My Follow-ups',
      filters: {},
      displayPrefs: {},
      isPinned: true,
    });
    expect(personalView.statusCode).toBe(201);
    expect(personalView.json().view).toMatchObject({ scope: 'personal', name: 'My Follow-ups' });

    expect((await req('POST', '/v1/crm/smart-views', sales, { scope: 'workspace', entityKind: 'deal', name: 'Shared Attempt' })).statusCode).toBe(403);

    await req('POST', '/v1/crm/intake', admin, {
      intakeMode: 'manual_capture',
      displayName: 'Funnel Cohort Lead',
      sourceChannel: 'zalo',
      utterance: 'Hoi lo trinh hoc',
      createDeal: true,
      expectedValueMinor: 9_000_000,
    });

    expect((await req('GET', '/v1/crm/reports/funnel?format=json', sales)).statusCode).toBe(403);

    const reportJson = await req('GET', '/v1/crm/reports/funnel?format=json', admin);
    expect(reportJson.statusCode).toBe(200);
    const body = reportJson.json();
    expect(Array.isArray(body.funnelConversion)).toBe(true);
    expect(Array.isArray(body.funnelStatus)).toBe(true);
    expect(Array.isArray(body.statusOccurrence)).toBe(true);
    expect(Array.isArray(body.remainingStatus.stages)).toBe(true);
    expect(typeof body.revenueTruthNotice).toBe('string');
    expect(body.revenueTruthNotice.length).toBeGreaterThan(10);

    const reportCsv = await req('GET', '/v1/crm/reports/funnel?format=csv', admin);
    expect(reportCsv.statusCode).toBe(200);
    expect(reportCsv.headers['content-type']).toMatch(/text\/csv/);
    expect(reportCsv.body).toContain('perspective,pipeline_id');
    expect(reportCsv.body).toContain('funnel_conversion');
    expect(reportCsv.body).toContain('remaining_status');
  });

  it('7. Distribution Policy & Bulk Distribution: fail-closed DISTRIBUTION_DISABLED & auth boundaries', async () => {
    const ws = 'ws-w8-dist';
    const admin = bearer(ws, 'admin-d', 'admin');
    const sales = bearer(ws, 'sales-d', 'sales');
    const fakeUuid = '11111111-1111-4111-8111-111111111111';

    const policies = await req('GET', '/v1/distribution/policies', admin);
    expect(policies.statusCode).toBe(404);
    expect(policies.json().code).toBe('DISTRIBUTION_DISABLED');

    expect((await req('POST', '/v1/crm/bulk/distribution-proposals', undefined, { leadIds: [fakeUuid] })).statusCode).toBe(401);
    expect((await req('POST', '/v1/crm/bulk/distribution-proposals', sales, { leadIds: [fakeUuid] })).statusCode).toBe(403);

    const realLead = await req('POST', '/v1/crm/intake', admin, {
      intakeMode: 'manual_capture', displayName: 'Dist Bulk Target', sourceChannel: 'hotline', utterance: 'Need sales callback',
    });
    expect(realLead.statusCode).toBe(201);
    const bulkDisabled = await req('POST', '/v1/crm/bulk/distribution-proposals', admin, {
      leadIds: [realLead.json().leadId as string, fakeUuid], note: 'Batch distribute check',
    });
    expect(bulkDisabled.statusCode).toBe(503);
    expect(bulkDisabled.json().code).toBe('DISTRIBUTION_DISABLED');
  });

  it('8. Revenue Continuity: frontend payloads, rejects deposit entryKind (400), claimed != verified (ADR-008)', async () => {
    const ws = 'ws-w8-rev';
    const admin = bearer(ws, 'admin-r', 'admin');
    const sales = bearer(ws, 'sales-r', 'sales');

    const intake = await req('POST', '/v1/crm/intake', sales, {
      intakeMode: 'manual_capture', displayName: 'Revenue Order Lead', sourceChannel: 'walk_in',
      utterance: 'Dang ky khoa N3', createDeal: true, expectedValueMinor: 15_000_000,
    });
    expect(intake.statusCode).toBe(201);
    const { leadId, dealId } = intake.json() as { leadId: string; dealId: string };

    const orderRes = await req('POST', '/v1/revenue/orders', sales, {
      leadId, dealId, grossAmountMinor: 15_000_000, currency: 'VND', sourceSystem: 'native_crm', notes: 'Hoc phi khoa N3',
    });
    expect(orderRes.statusCode).toBe(201);
    const orderId = orderRes.json().order.id as string;
    expect(orderRes.json().order.verifiedRevenueStatus).toBe('UNKNOWN');

    expect((await req('POST', `/v1/revenue/orders/${orderId}/payments`, sales, {
      entryKind: 'deposit', amountMinor: 5_000_000, currency: 'VND', paymentMethod: 'bank_transfer', evidenceRef: 'DEP-1',
    })).statusCode).toBe(400);

    // Exact RecordPaymentPayload shape from frontend/src/modules/revenue/revenue-contract.ts
    const payRes = await req('POST', `/v1/revenue/orders/${orderId}/payments`, sales, {
      entryKind: 'payment', amountMinor: 15_000_000, currency: 'VND', paymentMethod: 'bank_transfer', evidenceRef: 'TX-VND-001',
    });
    expect(payRes.statusCode).toBe(201);
    expect(payRes.json().order.claimedNetMinor).toBe(15_000_000);
    expect(payRes.json().order.verifiedRevenueMinor).toBe(0);
    expect(payRes.json().order.verifiedRevenueStatus).toBe('UNKNOWN');

    expect((await req('GET', '/v1/revenue/intelligence?window=30d', sales)).statusCode).toBe(403);
    const intelBefore = await req('GET', '/v1/revenue/intelligence?window=30d', admin);
    expect(intelBefore.statusCode).toBe(200);
    const vndBefore = (intelBefore.json().currencyTotals as Array<{ currency: string; verifiedRevenueMinor: number }>)
      .find((r) => r.currency === 'VND');
    expect(vndBefore?.verifiedRevenueMinor ?? 0).toBe(0);

    const corr = await req('POST', `/v1/revenue/payments/${payRes.json().payment.id}/corroborate`, admin, {
      evidenceRef: 'BANK-STMT-2026-001', note: 'Verified statement match',
    });
    expect(corr.statusCode).toBe(200);

    const intelAfter = await req('GET', '/v1/revenue/intelligence?window=30d', admin);
    expect(intelAfter.statusCode).toBe(200);
    const vndAfter = (intelAfter.json().currencyTotals as Array<{ currency: string; verifiedRevenueMinor: number }>)
      .find((r) => r.currency === 'VND');
    expect(vndAfter?.verifiedRevenueMinor).toBe(15_000_000);
  });

  it('9. AI Sales Copilot: deterministic rules & I-03 draft-only contract with lead-scoped RBAC', async () => {
    const ws = 'ws-w8-copilot';
    const salesOwner = bearer(ws, 'sales-cp-1', 'sales');
    const salesOther = bearer(ws, 'sales-cp-2', 'sales');
    const viewer = bearer(ws, 'viewer-cp', 'viewer');

    const intake = await req('POST', '/v1/crm/intake', salesOwner, {
      intakeMode: 'manual_capture',
      displayName: 'Copilot Test Lead',
      sourceChannel: 'zalo',
      utterance: 'Minh muon hoc JLPT N3 buoi toi online, hoc phi bao nhieu?',
    });
    expect(intake.statusCode).toBe(201);
    const leadId = intake.json().leadId as string;

    expect((await req('POST', '/v1/copilot/analyze-lead', undefined, { leadId })).statusCode).toBe(401);
    expect((await req('POST', '/v1/copilot/analyze-lead', viewer, { leadId })).statusCode).toBe(403);
    expect((await req('POST', '/v1/copilot/analyze-lead', salesOther, { leadId })).statusCode).toBe(403);

    const ok = await req('POST', '/v1/copilot/analyze-lead', salesOwner, { leadId });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({
      mode: 'LEAD_ANALYSIS',
      generationMode: 'DETERMINISTIC_RULES',
      review: 'REQUIRES_HUMAN_REVIEW',
      autoSendForbidden: true,
      completeness: 'UNKNOWN',
      suggestedQualification: { advisoryOnly: true },
    });
  });

  it('10. Workflow Automation: rule listing, dry-run evaluation & kill switch halt', async () => {
    const ws = 'ws-w8-auto';
    const admin = bearer(ws, 'admin-a', 'admin');
    const sales = bearer(ws, 'sales-a', 'sales');

    expect((await req('GET', '/v1/automation/rules', sales)).statusCode).toBe(403);

    const rules = await req('GET', '/v1/automation/rules', admin);
    expect(rules.statusCode).toBe(200);
    expect(rules.json().killSwitchActive).toBe(false);
    expect(rules.json().rules).toHaveLength(5);

    const evalOk = await req('POST', '/v1/automation/evaluate', admin, { dryRun: true });
    expect(evalOk.statusCode).toBe(200);
    expect(evalOk.json()).toMatchObject({ dryRun: true, killSwitchActive: false });
    expect(Array.isArray(evalOk.json().findings)).toBe(true);

    const killOn = await req('POST', '/v1/automation/rules', admin, { killSwitchActive: true });
    expect(killOn.statusCode).toBe(200);
    expect(killOn.json().killSwitchActive).toBe(true);

    const evalHalted = await req('POST', '/v1/automation/evaluate', admin, { dryRun: true });
    expect(evalHalted.statusCode).toBe(200);
    expect(evalHalted.json()).toMatchObject({ killSwitchActive: true, evaluatedRules: 0, findings: [] });
  });

  it('11. Knowledge Base: feature-gate fail-closed & strict query validation without crashes', async () => {
    const ws = 'ws-w8-kb';
    const admin = bearer(ws, 'admin-kb', 'admin');

    const disabled = await req('GET', '/v1/knowledge/documents', admin);
    expect(disabled.statusCode).toBe(404);
    expect(disabled.json().code).toBe('KNOWLEDGE_DISABLED');

    const badQuery = await req('GET', '/v1/knowledge/documents?workspaceId=forged', admin);
    expect(badQuery.statusCode).toBe(400);
    expect(badQuery.json().code).toBe('INPUT_INVALID');
  });
});
