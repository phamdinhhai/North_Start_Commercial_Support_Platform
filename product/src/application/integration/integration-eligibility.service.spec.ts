import { describe, expect, it, vi } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import type { SourceConnection } from '../../ports/source-observation';
import { IntegrationEligibilityService } from './integration-eligibility.service';
import { PROVIDER_READ_PILOT_ALLOWLIST_ENV } from './provider-scoped-activation';

const WS_OWNER: AuthContext = { workspaceId: 'ws-pilot-owner', userId: 'u-1', role: 'admin', isDemo: false };
const WS_GENERAL: AuthContext = { workspaceId: 'acceptance-general-9d39aa63', userId: 'u-2', role: 'manager', isDemo: false };

function makeConnection(overrides: Partial<SourceConnection> & Pick<SourceConnection, 'id' | 'workspaceId' | 'provider' | 'route'>): SourceConnection {
  return {
    pageId: 'res-1',
    status: 'active',
    health: overrides.route.endsWith('-synthetic') || overrides.route.endsWith('-reporting') ? 'SYNTHETIC_ONLY' : 'LIVE_READ_ONLY',
    delivery: { receiptCount: 0, quarantineCount: 0, lastReceiptAt: null },
    ...overrides,
  };
}

describe('IntegrationEligibilityService (EPX-04)', () => {
  it('reproduces and eliminates the 12-active/1-active vs 0 mismatch by separating synthetic rows from authoritative active counts across workspaces', async () => {
    const dbRows: SourceConnection[] = [
      ...Array.from({ length: 12 }, (_, i) =>
        makeConnection({
          id: `00000000-0000-4000-8000-0000000000${String(i + 1).padStart(2, '0')}`,
          workspaceId: 'ws-pilot-owner',
          provider: 'pancake',
          route: 'pancake-synthetic',
          pageId: `page-syn-${i + 1}`,
        }),
      ),
      makeConnection({
        id: '00000000-0000-4000-8000-000000000099',
        workspaceId: 'ws-pilot-owner',
        provider: 'google-ads',
        route: 'google-ads-reporting',
        pageId: '1234567890',
      }),
      // Foreign workspace row that MUST NEVER leak into ws-pilot-owner
      makeConnection({
        id: '00000000-0000-4000-8000-000000000100',
        workspaceId: 'acceptance-general-9d39aa63',
        provider: 'pancake',
        route: 'pancake-page-api',
        pageId: 'real-page-1',
        delivery: { receiptCount: 5, quarantineCount: 0, lastReceiptAt: '2026-12-10T06:00:00.000Z' },
      }),
    ];

    const listConnections = vi.fn(async (workspaceId: string) =>
      // Even if a buggy store returned an extra foreign row, service enforces workspaceId filter.
      dbRows.filter((r) => r.workspaceId === workspaceId || r.id === '00000000-0000-4000-8000-000000000100'),
    );

    const service = new IntegrationEligibilityService(
      { listConnections },
      { listConfiguredFamilies: vi.fn(async () => new Set(['meta'] as const)) },
      null,
      () => ({ deploymentMode: 'development', providerExecutionMode: 'disabled', liveProvidersAuthorized: false }),
      { DEPLOYMENT_MODE: 'local', PORT: '3000' },
      () => new Date('2026-12-10T08:00:00.000Z'),
    );

    const ownerView = await service.project(WS_OWNER);
    expect(ownerView.workspaceId).toBe('ws-pilot-owner');
    expect(ownerView.providerExecutionMode).toBe('disabled');
    expect(ownerView.scopedPilotActive).toBe(false);
    // Synthetic fixture rows NEVER inflate workspaceActiveConnectionCount in disabled mode!
    expect(ownerView.workspaceActiveConnectionCount).toBe(0);
    expect(ownerView.workspaceSyntheticConnectionCount).toBe(13);
    expect(ownerView.workspaceConnections).toHaveLength(13);
    expect(ownerView.workspaceConnections.every((c) => c.workspaceId === 'ws-pilot-owner')).toBe(true);
    expect(ownerView.workspaceConnections.every((c) => c.isSynthetic && c.authority === 'synthetic_fixture' && c.liveEvidenceClass === 'SYNTHETIC_ONLY')).toBe(true);

    const pancakeTok = ownerView.connectors.find((c) => c.connectorId === 'pancake-page-token-api')!;
    expect(pancakeTok).toMatchObject({
      platformFamily: 'pancake',
      capabilityId: 'pancake.conversations',
      eligibility: 'disabled_by_operator',
      setup: 'not_required',
      authentication: 'not_authenticated',
      resourceBinding: 'unbound',
      sync: 'blocked',
      dataAvailability: 'none',
      liveEvidenceClass: 'NOT_LIVE_VERIFIED',
      workspaceActiveConnectionCount: 0,
      workspaceSyntheticConnectionCount: 12,
    });
    expect(pancakeTok.primaryBlocker).toMatchObject({
      code: 'PROVIDER_EXECUTION_DISABLED',
      owner: 'platform_operator',
      safeCanPrepare: false,
    });

    const metaOAuth = ownerView.connectors.find((c) => c.connectorId === 'meta-ads-oauth')!;
    expect(metaOAuth.setup).toBe('configured');
    expect(metaOAuth.requiresWorkspaceOAuthApp).toBe(true);
    const metaMcp = ownerView.connectors.find((c) => c.connectorId === 'meta-ads-mcp')!;
    expect(metaMcp.requiresWorkspaceOAuthApp).toBe(false);
    const googleOAuth = ownerView.connectors.find((c) => c.connectorId === 'google-ads-oauth')!;
    expect(googleOAuth.setup).toBe('not_configured');
    expect(googleOAuth.requiresWorkspaceOAuthApp).toBe(true);
    expect(googleOAuth.primaryBlocker?.safeCanPrepare).toBe(true);
    const googleSa = ownerView.connectors.find((c) => c.connectorId === 'google-ads-service-account')!;
    expect(googleSa.requiresWorkspaceOAuthApp).toBe(false);
    expect(pancakeTok.requiresWorkspaceOAuthApp).toBe(false);

    // Second workspace sees ONLY its own authoritative live-routed connection (honestly NOT_LIVE_VERIFIED)
    const generalView = await service.project(WS_GENERAL);
    expect(generalView.workspaceId).toBe('acceptance-general-9d39aa63');
    expect(generalView.workspaceActiveConnectionCount).toBe(1);
    expect(generalView.workspaceSyntheticConnectionCount).toBe(0);
    expect(generalView.workspaceConnections).toHaveLength(1);
    expect(generalView.workspaceConnections[0]).toMatchObject({
      workspaceId: 'acceptance-general-9d39aa63',
      isSynthetic: false,
      authority: 'live_unverified',
      liveEvidenceClass: 'NOT_LIVE_VERIFIED',
      receiptCount: 5,
    });
    const generalPancake = generalView.connectors.find((c) => c.connectorId === 'pancake-page-token-api')!;
    expect(generalPancake.workspaceActiveConnectionCount).toBe(1);
    expect(generalPancake.liveEvidenceClass).toBe('NOT_LIVE_VERIFIED');
  });

  it('projects scoped_read_pilot eligibility ONLY for allowlisted workspace + connector while keeping others disabled', async () => {
    const env: NodeJS.ProcessEnv = {
      DEPLOYMENT_MODE: 'pilot',
      PUBLIC_BASE_URL: 'https://pilot.northstart.example',
      [PROVIDER_READ_PILOT_ALLOWLIST_ENV]: JSON.stringify([
        {
          workspaceId: 'ws-pilot-owner',
          connectorIds: ['pancake-page-token-api', 'google-ads-mcp'],
          operations: ['read', 'discover'],
          expiresAt: '2026-12-11T00:00:00.000Z',
        },
      ]),
    };

    const service = new IntegrationEligibilityService(
      { listConnections: vi.fn(async () => []) },
      { listConfiguredFamilies: vi.fn(async () => new Set<'meta' | 'google-ads' | 'tiktok' | 'zalo-oa'>()) },
      null,
      () => ({ deploymentMode: 'pilot', providerExecutionMode: 'disabled', liveProvidersAuthorized: false }),
      env,
      () => new Date('2026-12-10T08:00:00.000Z'),
    );

    const res = await service.project(WS_OWNER);
    expect(res.providerExecutionMode).toBe('disabled');
    expect(res.scopedPilotActive).toBe(true);
    expect(res.scopedPilotConnectors).toEqual(['google-ads-mcp', 'pancake-page-token-api']);

    const pk = res.connectors.find((c) => c.connectorId === 'pancake-page-token-api')!;
    expect(pk.eligibility).toBe('scoped_read_pilot');
    expect(pk.primaryBlocker?.code).toBe('OWNER_AUTHORIZATION_REQUIRED');

    const gadsMcp = res.connectors.find((c) => c.connectorId === 'google-ads-mcp')!;
    expect(gadsMcp.eligibility).toBe('scoped_read_pilot');
    expect(gadsMcp.primaryBlocker?.code).toBe('SIDECAR_URL_AND_TOKEN_REQUIRED');

    const meta = res.connectors.find((c) => c.connectorId === 'meta-ads-oauth')!;
    expect(meta.eligibility).toBe('disabled_by_operator');

    const zaloPersonal = res.connectors.find((c) => c.connectorId === 'zalo-personal-companion')!;
    expect(zaloPersonal.eligibility).toBe('restricted_policy');

    // Unlisted workspace sees scopedPilotActive=false
    const otherRes = await service.project(WS_GENERAL);
    expect(otherRes.scopedPilotActive).toBe(false);
    expect(otherRes.connectors.find((c) => c.connectorId === 'pancake-page-token-api')?.eligibility).toBe('disabled_by_operator');
  });

  it('honors workspace-configured redirectBaseUrl when projecting OAuth readiness (GR02-D-03)', async () => {
    const service = new IntegrationEligibilityService(
      { listConnections: vi.fn(async () => []) },
      {
        listConfiguredFamilies: vi.fn(async () => new Set(['meta', 'google-ads'] as const)),
        listConfiguredRedirectBases: vi.fn(async () => new Map([
          ['meta' as const, 'https://pilot.northstart.example'],
          ['google-ads' as const, 'https://stale-wrong-origin.invalid'],
        ])),
      },
      null,
      () => ({ deploymentMode: 'pilot', providerExecutionMode: 'disabled', liveProvidersAuthorized: false }),
      { DEPLOYMENT_MODE: 'pilot', PUBLIC_BASE_URL: 'https://pilot.northstart.example' },
      () => new Date('2026-12-14T08:00:00.000Z'),
    );

    const view = await service.project(WS_OWNER);
    expect(view.connectors.find((c) => c.connectorId === 'meta-ads-oauth')?.setup).toBe('configured');
    expect(view.connectors.find((c) => c.connectorId === 'google-ads-oauth')?.setup).toBe('not_configured');
  });
});
