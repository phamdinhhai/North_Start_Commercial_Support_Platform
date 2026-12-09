import { describe, expect, it } from 'vitest';
import {
  buildSecurityHeaders,
  validateProductionTransportConfig,
} from './production-http-hardening';
import { evaluateOutboundSendPolicy } from '../../domain/governed-action/outbound-send-policy';
import { resolveAuthMode } from '../../ports/auth-mode';

/**
 * Fast unit-level security & tenant boundary invariants (Wave 5 GA hardening).
 * Complements `multi-tenant-isolation.integration.spec.ts` (PG16 cross-workspace SQL suite).
 */
describe('Multi-tenant & GA security boundary invariants', () => {
  it('enforces workspace-scoped outbound policy audit records with zero cross-tenant bleed', () => {
    const wsADecision = evaluateOutboundSendPolicy({
      workspaceId: 'ws-tenant-a',
      provider: 'pancake',
      capabilityId: 'pancake.reply.send',
      actorRole: 'admin',
      actorId: 'admin-a',
      globalKillSwitchActive: false,
      workspaceKillSwitchActive: true,
      providerRightsStatus: 'APPROVED',
      providerRightsArtifactRef: 'docs/provider-rights/ws-a.md',
      humanApproval: {
        humanApprovalId: 'appr-a',
        approvedByUserId: 'admin-a',
        approvedAt: '2026-12-08T05:00:00Z',
      },
      idempotencyKey: 'key-a-1',
      alreadySentKeys: new Set(),
      evaluatedAt: '2026-12-08T05:01:00Z',
    });

    const wsBDecision = evaluateOutboundSendPolicy({
      workspaceId: 'ws-tenant-b',
      provider: 'pancake',
      capabilityId: 'pancake.reply.send',
      actorRole: 'admin',
      actorId: 'admin-b',
      globalKillSwitchActive: false,
      workspaceKillSwitchActive: false,
      providerRightsStatus: 'APPROVED',
      providerRightsArtifactRef: 'docs/provider-rights/ws-b.md',
      humanApproval: {
        humanApprovalId: 'appr-b',
        approvedByUserId: 'admin-b',
        approvedAt: '2026-12-08T05:00:00Z',
      },
      idempotencyKey: 'key-b-1',
      alreadySentKeys: new Set(),
      evaluatedAt: '2026-12-08T05:01:00Z',
    });

    expect(wsADecision.allowed).toBe(false);
    expect(wsADecision.reasonCode).toBe('OUTBOUND_KILL_SWITCH_ACTIVE');
    expect(wsADecision.auditRecord.workspaceId).toBe('ws-tenant-a');
    expect(wsBDecision.allowed).toBe(true);
    expect(wsBDecision.auditRecord.workspaceId).toBe('ws-tenant-b');
  });

  it('fails closed on invalid AUTH_MODE and insecure production transport config', () => {
    expect(() => resolveAuthMode({ AUTH_MODE: 'bypass' })).toThrow(/AUTH_MODE/);
    expect(() =>
      validateProductionTransportConfig({
        DEPLOYMENT_MODE: 'production',
        PUBLIC_BASE_URL: 'http://insecure.example',
      }),
    ).toThrow(/https:\/\//);
    expect(buildSecurityHeaders({ DEPLOYMENT_MODE: 'production' })['strict-transport-security']).toContain(
      'max-age=31536000',
    );
  });
});
