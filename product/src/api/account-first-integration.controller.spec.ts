import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { AuthContext } from '../ports/auth';
import { UniversalMcpError } from '../application/integration/universal-remote-mcp-helpers';
import { AccountFirstIntegrationController } from './account-first-integration.controller';

const ADMIN: AuthContext = { workspaceId: 'ws-1', userId: 'u-admin', role: 'admin', isDemo: false };
const SALES: AuthContext = { workspaceId: 'ws-1', userId: 'u-sales', role: 'sales', isDemo: false };
const ACCOUNT_ID = randomUUID();

function makeServiceMock() {
  return {
    authenticateDirectToken: vi.fn(async () => ({
      parentAccountId: ACCOUNT_ID, grantId: 'dt-grant-1', connectorId: 'meta-system-user-token',
      providerFamily: 'meta', principalLabel: 'Meta BM', lifecycleState: 'RESOURCE_SELECTION_REQUIRED',
      resources: [], completeness: 'UNKNOWN',
    })),
    listAccounts: vi.fn(async () => ({ items: [], accounts: [] })),
    getAccountResources: vi.fn(async () => ({
      parentAccountId: ACCOUNT_ID, connectorId: 'meta-system-user-token', providerFamily: 'meta',
      principalLabel: 'Meta BM', lifecycleState: 'RESOURCE_SELECTION_REQUIRED', grantId: 'dt-grant-1', resources: [],
    })),
    discoverAccountResources: vi.fn(async () => ({
      parentAccountId: ACCOUNT_ID, grantId: 'dt-grant-1', connectorId: 'meta-system-user-token',
      providerFamily: 'meta', principalLabel: 'Meta BM', lifecycleState: 'RESOURCE_SELECTION_REQUIRED',
      resources: [], completeness: 'UNKNOWN',
    })),
    bindAccountResources: vi.fn(async () => ({
      grantId: 'dt-grant-1', connectorId: 'meta-system-user-token', parentAccountId: ACCOUNT_ID,
      activated: [], failed: [], totalRequested: 1,
    })),
    syncAccount: vi.fn(async () => ({ parentAccountId: ACCOUNT_ID, triggered: [], failed: [] })),
    revokeAccount: vi.fn(async () => ({ accountId: ACCOUNT_ID, parentAccountId: ACCOUNT_ID, revokedBindings: 2, status: 'REVOKED' })),
    retryGrantDiscovery: vi.fn(async () => ({ grantId: 'g-1', connectorId: 'tiktok-ads-mcp', discoveryState: 'RESOURCE_SELECTION_REQUIRED', resources: [], lastDiscoveryError: null })),
    activateGrantBulk: vi.fn(async () => ({ grantId: 'g-1', connectorId: 'tiktok-ads-mcp', parentAccountId: ACCOUNT_ID, activated: [], failed: [], totalRequested: 1 })),
  };
}

describe('AccountFirstIntegrationController HTTP surface', () => {
  it('routes all Account-First endpoints for workspace admins and enforces 401/403 RBAC', async () => {
    const svc = makeServiceMock();
    const ctrl = new AccountFirstIntegrationController({ resolve: () => ADMIN }, svc as never);

    await expect(ctrl.authenticateDirectToken({}, { connectorId: 'meta-system-user-token', token: 'tok-12345678' }))
      .resolves.toMatchObject({ parentAccountId: ACCOUNT_ID });
    await expect(ctrl.listAccounts({})).resolves.toEqual({ items: [], accounts: [] });
    await expect(ctrl.getAccountResources({}, ACCOUNT_ID)).resolves.toMatchObject({ parentAccountId: ACCOUNT_ID });
    await expect(ctrl.discoverAccountResources({}, ACCOUNT_ID)).resolves.toMatchObject({ parentAccountId: ACCOUNT_ID });
    await expect(ctrl.bindAccountResources({}, ACCOUNT_ID, { resources: [{ resourceId: 'act_1', syncWindowDays: 30 }] }))
      .resolves.toMatchObject({ parentAccountId: ACCOUNT_ID });
    await expect(ctrl.syncAccount({}, ACCOUNT_ID, { syncWindowDays: 14 }))
      .resolves.toMatchObject({ parentAccountId: ACCOUNT_ID });
    await expect(ctrl.revokeAccount({}, ACCOUNT_ID)).resolves.toMatchObject({ status: 'REVOKED' });

    // Non-admin -> 403, Unauthenticated -> 401, Invalid UUID -> 400
    const salesCtrl = new AccountFirstIntegrationController({ resolve: () => SALES }, svc as never);
    await expect(salesCtrl.listAccounts({})).rejects.toMatchObject({ status: 403 });
    const unauthCtrl = new AccountFirstIntegrationController({ resolve: () => null }, svc as never);
    await expect(unauthCtrl.listAccounts({})).rejects.toMatchObject({ status: 401 });
    await expect(ctrl.getAccountResources({}, 'not-a-uuid')).rejects.toMatchObject({ status: 400 });
  });

  it('preserves HTTP 422 TOKEN_VALIDATION_FAILED on upstream token rejection (never 401)', async () => {
    const svc = makeServiceMock();
    svc.authenticateDirectToken.mockRejectedValueOnce(new UniversalMcpError('TOKEN_VALIDATION_FAILED', 422, 'Upstream token invalid'));
    const ctrl = new AccountFirstIntegrationController({ resolve: () => ADMIN }, svc as never);
    await expect(ctrl.authenticateDirectToken({}, { connectorId: 'meta-ads-mcp', token: 'bad-token-123456' }))
      .rejects.toMatchObject({ status: 422 });
  });
});
