import { HttpException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { describe, expect, it } from 'vitest';
import { ManualAdapter } from '../adapters/manual/manual-adapter';
import { CrmOperationsService } from '../application/crm/crm-operations.service';
import { NativeCrmService } from '../application/crm/native-crm.service';
import { PilotLoopService } from '../application/pilot/pilot-loop.service';
import { STARTER_KIT_EDUCATION_SASHI_KEY } from '../domain/crm/starter-kits';
import { AuditStore } from '../infra/audit/audit-store';
import { OidcAuthModule } from '../infra/auth/oidc-auth.module';
import { InMemoryCrmOperationsStore } from '../infra/crm/in-memory-crm-operations.store';
import { InMemoryNativeCrmStore } from '../infra/crm/in-memory-native-crm.store';
import { InMemoryPilotStore } from '../infra/pilot/in-memory-pilot.store';
import { RbacService } from '../infra/rbac/rbac.service';
import type { AuthContext, AuthContextResolver } from '../ports/auth';
import { CRM_OPERATIONS_SERVICE } from '../ports/crm-operations';
import { NativeCrmModule } from '../scripts/native-crm.module';
import { CrmOperationsController } from './crm-operations.controller';
import { NativeCrmController } from './native-crm.controller';

const USERS: Record<string, AuthContext> = {
  'tok-admin': { workspaceId: 'ws-ops-http', userId: 'u-admin', role: 'admin', isDemo: false },
  'tok-manager': { workspaceId: 'ws-ops-http', userId: 'u-manager', role: 'manager', isDemo: false },
  'tok-sales': { workspaceId: 'ws-ops-http', userId: 'u-sales', role: 'sales', isDemo: false },
};

const authResolver: AuthContextResolver = {
  resolve(req) {
    const token = req.headers.authorization?.replace(/^Bearer\s+/i, '') ?? '';
    return USERS[token] ?? null;
  },
};

const hdr = (token?: string): Record<string, string | undefined> =>
  token ? { authorization: `Bearer ${token}` } : {};

function makeControllers() {
  const crmStore = new InMemoryNativeCrmStore();
  const opsStore = new InMemoryCrmOperationsStore(crmStore);
  const pilotLoop = new PilotLoopService(new InMemoryPilotStore(new AuditStore()), new ManualAdapter(), false);
  const rbac = new RbacService();
  const classify = () => ({ dataClassification: 'real' as const });
  const crmService = new NativeCrmService(crmStore, pilotLoop, rbac, classify, opsStore);
  const opsService = new CrmOperationsService(crmStore, opsStore, crmService, pilotLoop, rbac, classify);
  const crmController = new NativeCrmController(authResolver, crmService, opsService);
  const opsController = new CrmOperationsController(authResolver, opsService, crmService);
  return { crmController, opsController };
}

describe('CrmOperationsController HTTP surface (/v1/crm/...)', () => {
  it('exposes starter kits, governed profile versioning, branches, smart views, history, bulk ops, funnel JSON/CSV, and repeat episodes', async () => {
    const { crmController, opsController } = makeControllers();

    const kits = await opsController.listStarterKits(hdr('tok-sales'));
    expect(kits.items.length).toBeGreaterThanOrEqual(3);

    const applied = await opsController.applyStarterKit(hdr('tok-admin'), {
      starterKitKey: STARTER_KIT_EDUCATION_SASHI_KEY,
    });
    expect(applied.profile.starterKitKey).toBe(STARTER_KIT_EDUCATION_SASHI_KEY);

    // POST /v1/crm/profile routes through governed versioned governance when opsService is wired
    const savedProfile = await crmController.saveProfile(hdr('tok-admin'), {
      profileKey: applied.profile.profileKey,
      displayName: 'Governed Edu HTTP',
      operatingMode: 'native_crm',
      customFields: applied.profile.customFields,
      pipelines: applied.profile.pipelines,
      branchesEnabled: true,
      changeSummary: 'HTTP profile update',
    });
    expect(savedProfile.displayName).toBe('Governed Edu HTTP');

    const versions = await opsController.listProfileVersions(hdr('tok-manager'));
    expect(versions.items).toHaveLength(2);

    const branch = await opsController.upsertBranch(hdr('tok-admin'), { code: 'HN-CG', name: 'Cầu Giấy' });
    expect(branch.branch.code).toBe('HN-CG');
    expect((await opsController.listBranches(hdr('tok-sales'))).items).toHaveLength(1);

    // Personal smart view + strict query validation
    const view = await opsController.createSmartView(hdr('tok-sales'), {
      scope: 'personal',
      entityKind: 'deal',
      name: 'Daily Queue',
    });
    expect((await opsController.listSmartViews(hdr('tok-sales'), { entityKind: 'deal' })).items.length).toBeGreaterThanOrEqual(1);
    await expect(
      opsController.listSmartViews(hdr('tok-sales'), { forged: '1' }),
    ).rejects.toSatisfy((err: unknown) => err instanceof HttpException && err.getStatus() === 400);
    expect(await opsController.deleteSmartView(hdr('tok-sales'), view.view.id)).toEqual({
      deleted: true,
      viewId: view.view.id,
    });

    // Intake + deal history + funnel report JSON & CSV headers
    const cust = await crmController.createCustomer(hdr('tok-sales'), { displayName: 'Khách HTTP', phone: '0911000111' });
    const intake = await crmController.intake(hdr('tok-sales'), {
      intakeMode: 'manual_capture',
      displayName: 'Khách HTTP — N4',
      utterance: 'Đăng ký lớp N4',
      sourceChannel: 'zalo',
      createDeal: true,
      branchId: branch.branch.id,
    });
    const history = await opsController.listDealHistory(hdr('tok-sales'), intake.dealId!);
    expect(history.items).toHaveLength(1);

    const jsonReport = await opsController.getFunnelReport(hdr('tok-manager'), { format: 'json' });
    expect(typeof jsonReport).toBe('object');

    const responseHeaders: Record<string, string> = {};
    const csvReport = await opsController.getFunnelReport(
      hdr('tok-manager'),
      { format: 'csv', branchId: branch.branch.id },
      { header: (k, v) => { responseHeaders[k] = v; } },
    );
    expect(typeof csvReport).toBe('string');
    expect(responseHeaders['Content-Type']).toBe('text/csv; charset=utf-8');
    expect(responseHeaders['Content-Disposition']).toBe('attachment; filename="north-start-funnel-report.csv"');

    // Reject unknown query param on funnel report
    await expect(
      opsController.getFunnelReport(hdr('tok-manager'), { workspaceId: 'evil' }),
    ).rejects.toSatisfy((err: unknown) => err instanceof HttpException && err.getStatus() === 400);

    // Repeat episode endpoint
    const repeat = await opsController.createRepeatEpisode(hdr('tok-sales'), cust.customer.id, {
      parentDealId: intake.dealId!,
      episodeKind: 'renewal',
      reason: 'Renewal verified via Zalo',
    });
    expect(repeat.priorDealPreserved).toBe(true);
    expect(repeat.autoMerged).toBe(false);
  });

  it('compiles NativeCrmModule with CrmOperationsController and CRM_OPERATIONS_SERVICE wired', async () => {
    const prevMode = process.env.PILOT_STORE_MODE;
    process.env.PILOT_STORE_MODE = 'memory';
    try {
      const moduleRef = await Test.createTestingModule({
        imports: [OidcAuthModule, NativeCrmModule],
      }).compile();
      expect(moduleRef.get(CrmOperationsController)).toBeInstanceOf(CrmOperationsController);
      expect(moduleRef.get(CRM_OPERATIONS_SERVICE)).toBeInstanceOf(CrmOperationsService);
      await moduleRef.close();
    } finally {
      if (prevMode === undefined) delete process.env.PILOT_STORE_MODE;
      else process.env.PILOT_STORE_MODE = prevMode;
    }
  });
});
