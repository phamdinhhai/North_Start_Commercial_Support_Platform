import { randomUUID } from 'node:crypto';
import { HttpException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { describe, expect, it } from 'vitest';
import { ManualAdapter } from '../adapters/manual/manual-adapter';
import { PilotLoopService } from '../application/pilot/pilot-loop.service';
import { RevenueContinuityService } from '../application/revenue/revenue-continuity.service';
import { AuditStore } from '../infra/audit/audit-store';
import { OidcAuthModule } from '../infra/auth/oidc-auth.module';
import { InMemoryPilotStore } from '../infra/pilot/in-memory-pilot.store';
import { RbacService } from '../infra/rbac/rbac.service';
import { InMemoryRevenueContinuityStore } from '../infra/revenue/in-memory-revenue-continuity.store';
import type { AuthContext, AuthContextResolver } from '../ports/auth';
import { REVENUE_CONTINUITY_SERVICE } from '../ports/revenue-continuity';
import { RevenueContinuityModule } from '../scripts/revenue-continuity.module';
import { RevenueContinuityController } from './revenue-continuity.controller';

const USERS: Record<string, AuthContext> = {
  'tok-admin': { workspaceId: 'ws-rev-http', userId: 'u-admin', role: 'admin', isDemo: false },
  'tok-manager': { workspaceId: 'ws-rev-http', userId: 'u-manager', role: 'manager', isDemo: false },
  'tok-sales-1': { workspaceId: 'ws-rev-http', userId: 'u-sales-1', role: 'sales', isDemo: false },
  'tok-sales-2': { workspaceId: 'ws-rev-http', userId: 'u-sales-2', role: 'sales', isDemo: false },
  'tok-viewer': { workspaceId: 'ws-rev-http', userId: 'u-viewer', role: 'viewer', isDemo: false },
  'tok-other-ws': { workspaceId: 'ws-other', userId: 'u-other', role: 'admin', isDemo: false },
};

const authResolver: AuthContextResolver = {
  resolve(req) {
    const token = req.headers.authorization?.replace(/^Bearer\s+/i, '') ?? '';
    return USERS[token] ?? null;
  },
};

const hdr = (token?: string): Record<string, string | undefined> =>
  token ? { authorization: `Bearer ${token}` } : {};

function makeController() {
  const store = new InMemoryRevenueContinuityStore();
  const pilotLoop = new PilotLoopService(
    new InMemoryPilotStore(new AuditStore()),
    new ManualAdapter(),
    false,
  );
  const service = new RevenueContinuityService(store, pilotLoop, new RbacService());
  const controller = new RevenueContinuityController(authResolver, service);
  return { controller, store, pilotLoop };
}

describe('RevenueContinuityController HTTP surface (/v1/revenue/...)', () => {
  it('runs order -> claimed payment -> manager corroboration -> intelligence flow with strict HTTP status codes', async () => {
    const { controller, store, pilotLoop } = makeController();

    const lead = await pilotLoop.ingestScenario({
      workspaceId: 'ws-rev-http',
      ownerUserId: 'u-sales-1',
      displayName: 'Nguyễn Minh Anh',
      utterance: 'Đăng ký lớp JLPT N4',
      speaker: 'customer',
      connection: 'crm-pancake',
      externalRecordId: `ext-${randomUUID()}`,
      isSynthetic: false,
    });
    store.setLeadSourceChannel('ws-rev-http', lead.lead.id, 'pancake');

    // Unauthenticated -> 401
    await expect(controller.listOrders(hdr())).rejects.toSatisfy(
      (err: unknown) => err instanceof HttpException && err.getStatus() === 401,
    );

    // Create order as sales-1
    const created = await controller.createOrder(hdr('tok-sales-1'), {
      leadId: lead.lead.id,
      grossAmountMinor: 5_800_000,
      currency: 'VND',
      sourceSystem: 'native_crm',
    });
    expect(created.order.verifiedRevenueMinor).toBe(0);
    expect(created.order.verifiedRevenueStatus).toBe('UNKNOWN');

    // Record claimed payment as sales-1
    const recorded = await controller.recordPayment(hdr('tok-sales-1'), created.order.id, {
      entryKind: 'payment',
      amountMinor: 5_800_000,
      currency: 'VND',
      paymentMethod: 'bank_transfer',
      evidenceRef: 'vcb-12345',
    });
    expect(recorded.payment.verificationStatus).toBe('claimed');
    expect(recorded.order.verifiedRevenueMinor).toBe(0);

    // Sales-2 cannot view sales-1's lead orders (403); other workspace gets 404
    await expect(
      controller.listOrders(hdr('tok-sales-2'), { leadId: lead.lead.id }),
    ).rejects.toSatisfy((err: unknown) => err instanceof HttpException && err.getStatus() === 403);
    await expect(
      controller.listOrders(hdr('tok-other-ws'), { leadId: lead.lead.id }),
    ).rejects.toSatisfy((err: unknown) => err instanceof HttpException && err.getStatus() === 404);

    // Sales cannot corroborate or read intelligence (403)
    await expect(
      controller.corroboratePayment(hdr('tok-sales-1'), recorded.payment.id, {
        evidenceRef: 'self-verify',
      }),
    ).rejects.toSatisfy((err: unknown) => err instanceof HttpException && err.getStatus() === 403);
    await expect(controller.getIntelligence(hdr('tok-sales-1'), { window: '30d' })).rejects.toSatisfy(
      (err: unknown) => err instanceof HttpException && err.getStatus() === 403,
    );

    // Manager corroborates payment -> paid + attribution record
    const corroborated = await controller.corroboratePayment(
      hdr('tok-manager'),
      recorded.payment.id,
      { evidenceRef: 'bank-stmt-row-99', note: 'Verified bank transfer' },
    );
    expect(corroborated.order.orderStatus).toBe('paid');
    expect(corroborated.order.verifiedRevenueMinor).toBe(5_800_000);
    expect(corroborated.attribution.modelVersion).toBe('adr008-v1');
    expect(corroborated.attribution.lastQualifyingChannel).toBe('pancake');

    // Manager reads intelligence
    const intel = await controller.getIntelligence(hdr('tok-manager'), { window: '30d' });
    expect(intel.currencyTotals[0]).toMatchObject({
      currency: 'VND',
      verifiedRevenueMinor: 5_800_000,
      corroboratedOrdersCount: 1,
    });
    expect(intel.disclosures.mixedCurrencySummed).toBe(false);

    // Unknown query params rejected cleanly with 400
    await expect(
      controller.listOrders(hdr('tok-admin'), { workspaceId: 'forged' }),
    ).rejects.toSatisfy((err: unknown) => err instanceof HttpException && err.getStatus() === 400);
    await expect(
      controller.getIntelligence(hdr('tok-admin'), { window: '90d' }),
    ).rejects.toSatisfy((err: unknown) => err instanceof HttpException && err.getStatus() === 400);
  });

  it('compiles self-contained RevenueContinuityModule cleanly with all NestJS providers wired', async () => {
    const prevMode = process.env.PILOT_STORE_MODE;
    process.env.PILOT_STORE_MODE = 'memory';
    try {
      const moduleRef = await Test.createTestingModule({
        imports: [OidcAuthModule, RevenueContinuityModule],
      }).compile();
      expect(moduleRef.get(RevenueContinuityController)).toBeInstanceOf(RevenueContinuityController);
      expect(moduleRef.get(REVENUE_CONTINUITY_SERVICE)).toBeInstanceOf(RevenueContinuityService);
      await moduleRef.close();
    } finally {
      if (prevMode === undefined) delete process.env.PILOT_STORE_MODE;
      else process.env.PILOT_STORE_MODE = prevMode;
    }
  });
});
