import { HttpException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { describe, expect, it } from 'vitest';
import { ManualAdapter } from '../adapters/manual/manual-adapter';
import { NativeCrmService } from '../application/crm/native-crm.service';
import { PilotLoopService } from '../application/pilot/pilot-loop.service';
import { AuditStore } from '../infra/audit/audit-store';
import { OidcAuthModule } from '../infra/auth/oidc-auth.module';
import { InMemoryNativeCrmStore } from '../infra/crm/in-memory-native-crm.store';
import { InMemoryPilotStore } from '../infra/pilot/in-memory-pilot.store';
import { RbacService } from '../infra/rbac/rbac.service';
import type { AuthContext, AuthContextResolver } from '../ports/auth';
import { NATIVE_CRM_SERVICE } from '../ports/native-crm';
import { NativeCrmModule } from '../scripts/native-crm.module';
import { NativeCrmController } from './native-crm.controller';

const USERS: Record<string, AuthContext> = {
  'tok-admin': { workspaceId: 'ws-crm-http', userId: 'u-admin', role: 'admin', isDemo: false },
  'tok-manager': { workspaceId: 'ws-crm-http', userId: 'u-manager', role: 'manager', isDemo: false },
  'tok-sales-1': { workspaceId: 'ws-crm-http', userId: 'u-sales-1', role: 'sales', isDemo: false },
  'tok-sales-2': { workspaceId: 'ws-crm-http', userId: 'u-sales-2', role: 'sales', isDemo: false },
  'tok-viewer': { workspaceId: 'ws-crm-http', userId: 'u-viewer', role: 'viewer', isDemo: false },
  'tok-other-ws': { workspaceId: 'ws-other', userId: 'u-other', role: 'admin', isDemo: false },
};

const authResolver: AuthContextResolver = {
  resolve(req) {
    const token = req.headers.authorization?.replace(/^Bearer\s+/i, '') ?? '';
    return USERS[token] ?? null;
  },
};

function makeController() {
  const crmStore = new InMemoryNativeCrmStore();
  const pilotStore = new InMemoryPilotStore(new AuditStore());
  const pilotLoop = new PilotLoopService(pilotStore, new ManualAdapter(), false);
  const service = new NativeCrmService(crmStore, pilotLoop, new RbacService(), () => ({
    dataClassification: 'real',
  }));
  const controller = new NativeCrmController(authResolver, service);
  return { controller, crmStore, pilotLoop };
}

const hdr = (token?: string): Record<string, string | undefined> =>
  token ? { authorization: `Bearer ${token}` } : {};

describe('NativeCrmController HTTP surface (/v1/crm/...)', () => {
  it('rejects unauthenticated requests with 401 and returns industry-neutral general_sales_default profile', async () => {
    const { controller } = makeController();

    await expect(controller.getProfile(hdr())).rejects.toSatisfy(
      (err: unknown) => err instanceof HttpException && err.getStatus() === 401,
    );

    const profile = await controller.getProfile(hdr('tok-viewer'));
    expect(profile.profileKey).toBe('general_sales_default');
    expect(profile.operatingMode).toBe('native_crm');
    expect(profile.pipelines[0]?.stages).toHaveLength(5);
  });

  it('runs end-to-end Education catalog -> intake -> customer link/unlink -> deal stage flow', async () => {
    const { controller } = makeController();

    // 1. Seed starter courses
    const seeded = await controller.seedEducationCatalog(hdr('tok-manager'));
    expect(seeded.items).toHaveLength(4);
    const n4 = seeded.items.find((c) => c.code === 'JLPT-N4')!;

    // 2. Create separate Customer (I-01)
    const customer = await controller.createCustomer(hdr('tok-sales-1'), {
      displayName: 'Lê Thị Hoa',
      phone: '0911222333',
    });

    // 3. Governed Lead intake with matching phone -> flags duplicate candidate, zero auto-merge
    const intake = await controller.intake(hdr('tok-sales-1'), {
      intakeMode: 'manual_capture',
      displayName: 'Lê Thị Hoa - Tư vấn N4',
      utterance: 'Em muốn đăng ký lớp N4 tối 3-5-7',
      sourceChannel: 'pancake',
      phone: '+84 911 222 333',
      createDeal: true,
      productId: n4.id,
    });
    expect(intake.leadId).toBeTruthy();
    expect(intake.dealId).toBeTruthy();
    expect(intake.duplicateCandidates).toHaveLength(1);
    expect(intake.duplicateCandidates[0]?.autoMerged).toBe(false);

    // 4. Lead-scoped RBAC: sales-2 gets 403; other workspace gets 404
    await expect(controller.getLeadContext(hdr('tok-sales-2'), intake.leadId)).rejects.toSatisfy(
      (err: unknown) => err instanceof HttpException && err.getStatus() === 403,
    );
    await expect(controller.getLeadContext(hdr('tok-other-ws'), intake.leadId)).rejects.toSatisfy(
      (err: unknown) => err instanceof HttpException && err.getStatus() === 404,
    );

    // 5. Manual link + reversible unlink
    const linked = await controller.linkLead(hdr('tok-manager'), customer.customer.id, {
      leadId: intake.leadId,
      reason: 'Confirmed identity via Zalo',
      evidenceRef: 'zalo-ev-01',
    });
    expect(linked.link.action).toBe('link');

    const unlinked = await controller.unlinkLead(hdr('tok-admin'), customer.customer.id, {
      leadId: intake.leadId,
      reason: 'Reversing link for audit verification',
    });
    expect(unlinked.link.action).toBe('unlink');

    // 6. Move deal stage (CE-1: canonical state untouched)
    const moved = await controller.moveDealStage(hdr('tok-sales-1'), intake.dealId!, {
      stageKey: 'proposal_sent',
      reason: 'Đã gửi đề xuất lộ trình & học phí cho khách hàng',
    });
    expect(moved.deal.stageKey).toBe('proposal_sent');
    expect(moved.canonicalStateMutated).toBe(false);

    // 7. Reject unknown query parameters cleanly with 400
    await expect(controller.listDeals(hdr('tok-admin'), { workspaceId: 'forged' })).rejects.toSatisfy(
      (err: unknown) => err instanceof HttpException && err.getStatus() === 400,
    );
  });

  it('supports CSV preview & commit endpoints for manager/admin only', async () => {
    const { controller } = makeController();

    const rows = [
      { displayName: 'Phạm Văn D', utterance: 'Xin học phí Kaiwa', phone: '0933444555' },
    ];

    await expect(controller.previewImport(hdr('tok-sales-1'), { rows })).rejects.toSatisfy(
      (err: unknown) => err instanceof HttpException && err.getStatus() === 403,
    );

    const preview = await controller.previewImport(hdr('tok-manager'), { rows });
    expect(preview.validCount).toBe(1);

    const commit = await controller.commitImport(hdr('tok-manager'), { rows, skipDuplicates: true });
    expect(commit.importedCount).toBe(1);
  });

  it('compiles self-contained NativeCrmModule cleanly with all NestJS providers wired', async () => {
    const prevMode = process.env.PILOT_STORE_MODE;
    process.env.PILOT_STORE_MODE = 'memory';
    try {
      const moduleRef = await Test.createTestingModule({
        imports: [OidcAuthModule, NativeCrmModule],
      }).compile();
      expect(moduleRef.get(NativeCrmController)).toBeInstanceOf(NativeCrmController);
      expect(moduleRef.get(NATIVE_CRM_SERVICE)).toBeInstanceOf(NativeCrmService);
      await moduleRef.close();
    } finally {
      if (prevMode === undefined) delete process.env.PILOT_STORE_MODE;
      else process.env.PILOT_STORE_MODE = prevMode;
    }
  });
});
