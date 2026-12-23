import { describe, expect, it, vi } from 'vitest';
import type { ExecutionContext } from '@nestjs/common';
import { redactPiiRecursive } from './pancake-native-customer-context';
import { AdsConnectorDestinationBridge } from './ads-connector-destination.bridge';
import { buildTransportProbe } from '../assist/model-catalog-discovery';
import { ModelManagementService } from '../assist/model-management.service';
import { AiModelGatewayService } from '../assist/ai-model-gateway.service';
import { redactPiiForModel } from '../../infra/assist/model-pii-redaction';
import { resolveModelPricingMicroUsdPer1k } from '../../infra/assist/multi-provider-model-adapters';
import { EffectivePermissionGuard } from '../../infra/auth/effective-permission.guard';
import { resolveRequiredRouteCapability } from '../../domain/governance/route-capability-policy';
import { resolveEffectivePermissions } from '../../domain/governance/enterprise-permission-bundles';
import { PancakeOutboundSenderAdapter } from '../../adapters/pancake/pancake-outbound-sender.adapter';
import type { AuthContext } from '../../ports/auth';

const admin: AuthContext = { workspaceId: 'ws-a', userId: 'u-admin', role: 'admin', isDemo: false };

describe('Stage 1 P0 Remediation — PII, Ads Truncation, SSRF, RBAC, AI Gateway & Outbound', () => {
  it('preserves ISO-8601 timestamps, VND prices, multiline notes, and camelCase IDs while redacting real phone/email PII', () => {
    const masked: string[] = [];
    const val = redactPiiRecursive({
      customerId: '1859500559115314',
      matchedKey: '9988776655443322',
      adClicks: [{ ad_id: '1859500559115314', inserted_at: '2026-12-22T14:22:57.000Z' }],
      note: 'Học phí khóa Kaiwa: 10.000.000 VNĐ\nGọi lại ngày 2026-12-25 · SĐT 0912345678 · mail: lead@example.com',
      phone_number: '0987654321',
    }, masked);
    expect(val.customerId).toBe('1859500559115314');
    expect(val.matchedKey).toBe('9988776655443322');
    expect(val.adClicks[0]?.inserted_at).toBe('2026-12-22T14:22:57.000Z');
    expect(val.note).toContain('10.000.000');
    expect(val.note).toContain('2026-12-25');
    expect(val.note).toContain('\n');
    expect(val.note).not.toContain('0912345678');
    expect(val.note).not.toContain('lead@example.com');
    expect(val.phone_number).toBe('[REDACTED_PII]');
    expect(masked).toContain('phone_number');
  });

  it('preserves native Meta/TikTok/Pancake numeric IDs in model redactor while still redacting bank cards', () => {
    const text = 'Khách xem ad_id: 1859500559115314 thuộc campaign_id=23859123456789012 và gửi thẻ 4111-2222-3333-4444';
    const redacted = redactPiiForModel(text);
    expect(redacted).toContain('1859500559115314');
    expect(redacted).toContain('23859123456789012');
    expect(redacted).not.toContain('4111-2222-3333-4444');
  });

  it('blocks checkpoint advancement and forces partial_persistence when AdsConnectorDestinationBridge receives truncated=true', async () => {
    const advanceCheckpoint = vi.fn();
    const upsertEntityMetadata = vi.fn(async () => undefined);
    const bridge = new AdsConnectorDestinationBridge(
      {
        record: vi.fn(async (input: Record<string, unknown>) => ({ ...input, id: 'obs-1', observedAt: '2026-12-23T00:00:00.000Z' })),
        recordDelivery: vi.fn(async () => ({ duplicate: false })),
        revise: vi.fn(async () => ({ revision: 0, conflict: false })),
        list: vi.fn(async () => []),
        upsertEntityMetadata,
      } as never,
      {
        acquireLease: vi.fn(),
        releaseLease: vi.fn(),
        readCheckpoint: vi.fn(async () => null),
        advanceCheckpoint,
      } as never,
    );

    const res = await bridge.persistBatch({
      workspaceId: 'ws-a',
      connectionId: '11111111-1111-4111-8111-111111111111',
      connectorId: 'meta-ads-oauth',
      provider: 'meta-ads',
      advertiserScope: 'act_1',
      credentialVersion: 1,
      executionMode: 'live',
      queryShape: 'meta_ads.oauth.insights.daily',
      syncedAt: '2026-12-23T00:00:00.000Z',
      truncated: true,
      checkpointLease: { leaseOwner: 'worker-1', leaseToken: 'tok-1', leaseUntil: '2026-12-23T01:00:00.000Z' },
      rows: [
        {
          entityLevel: 'ad',
          ad_id: 'ad_999',
          adset_id: 'adset_555',
          campaign_id: 'camp_111',
          ad_name: 'Creative A',
          date_start: '2026-12-20',
          impressions: '100',
          clicks: '5',
          spend: '20000',
          account_currency: 'VND',
        },
      ],
    });
    expect(res.syncOutcome).toBe('partial_persistence');
    expect(res.checkpointAdvanced).toBe(false);
    expect(advanceCheckpoint).not.toHaveBeenCalled();
    expect(upsertEntityMetadata).toHaveBeenCalledWith([
      expect.objectContaining({
        entityLevel: 'ad',
        entityId: 'ad_999',
        parentEntityId: 'adset_555',
        campaignId: 'camp_111',
      }),
    ]);
  });

  it('uses lightweight GET /models probe for official HTTPS hosted providers and blocks loopback in NODE_ENV=production', async () => {
    const probe = buildTransportProbe('openrouter', 'https://openrouter.ai', 'sk-or-test');
    expect(probe.method).toBe('GET');
    expect(probe.url).toBe('https://openrouter.ai/api/v1/models');
    expect(probe.body).toBeUndefined();

    const prevEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      const svc = new ModelManagementService();
      await expect(
        svc.addConnection(admin, { provider: 'openrouter', displayName: 'SSRF', baseUrl: 'http://127.0.0.1:8080' }),
      ).rejects.toThrow(/production/i);
    } finally {
      process.env.NODE_ENV = prevEnv;
    }
  });

  it('isolates AI Gateway circuit breaker per workspace and prices models accurately by tier', () => {
    const gw = new AiModelGatewayService({ providerId: 'http-openrouter', isEnabled: () => true });
    gw.recordProviderOutcome('openrouter', false, 'ws-a');
    gw.recordProviderOutcome('openrouter', false, 'ws-a');
    gw.recordProviderOutcome('openrouter', false, 'ws-a');
    expect(gw.getCircuitState('openrouter', 'ws-a')).toBe('open');
    expect(gw.getCircuitState('openrouter', 'ws-b')).toBe('closed');

    expect(resolveModelPricingMicroUsdPer1k('openrouter', 'nvidia/nemotron-3.5-super-vl:free')).toEqual({ input: 0, output: 0 });
    expect(resolveModelPricingMicroUsdPer1k('anthropic', 'claude-sonnet-4-20250514')).toEqual({ input: 3_000, output: 15_000 });
    expect(resolveModelPricingMicroUsdPer1k('openai', 'gpt-4.1')).toEqual({ input: 2_500, output: 10_000 });
  });

  it('enforces newly mapped capabilities and fails closed on unmapped mutations for narrowed bundles & viewers', async () => {
    expect(resolveRequiredRouteCapability('POST', '/v1/ai-center/studio/agents')).toBe('ai:model_admin');
    expect(resolveRequiredRouteCapability('POST', '/v1/ads/reporting/acquire-meta')).toBe('workspace:admin');
    expect(resolveRequiredRouteCapability('POST', '/v1/pilot/leads/lead-1/accept')).toBe('crm:lead_write');

    const finCtx: AuthContext = { workspaceId: 'ws-a', userId: 'u-fin', role: 'admin', isDemo: false };
    const guard = new EffectivePermissionGuard(
      { resolve: () => finCtx },
      { evaluate: async () => resolveEffectivePermissions({ baseRole: 'admin', activeBundles: ['finance_reviewer'] }) },
    );
    const makeCtx = (method: string, url: string) => ({
      getType: () => 'http',
      switchToHttp: () => ({ getRequest: () => ({ method, url, raw: { url }, headers: {}, query: {} }) }),
    }) as unknown as ExecutionContext;

    await expect(guard.canActivate(makeCtx('POST', '/v1/ai-center/studio/agents'))).rejects.toMatchObject({ status: 403 });
    await expect(guard.canActivate(makeCtx('POST', '/v1/some-future-unmapped-mutation'))).rejects.toMatchObject({ status: 403 });
  });

  it('classifies Pancake HTTP 429 rate-limit as FAILED (retryable) instead of locking AMBIGUOUS', async () => {
    const adapter = new PancakeOutboundSenderAdapter({
      fetcher: async () => ({ ok: false, status: 429, json: async () => ({ message: 'Too many requests' }) }),
    });
    const res = await adapter.sendReply({
      baseUrl: 'https://pages.fm',
      pageId: '1001',
      conversationId: 'c1',
      accessToken: 'tok-1234567890',
      messageText: 'Xin chào',
    });
    expect(res.outcome).toBe('FAILED');
    if (res.outcome === 'FAILED') expect(res.errorCode).toBe('PROVIDER_RATE_LIMITED');
  });
});
