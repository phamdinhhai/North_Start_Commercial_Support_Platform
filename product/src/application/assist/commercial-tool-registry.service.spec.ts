import { describe, expect, it } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import {
  CommercialToolRegistryService,
  createCommercialToolDescriptor,
} from './commercial-tool-registry.service';

const admin: AuthContext = { workspaceId: 'ws-a', userId: 'u-admin', role: 'admin', isDemo: false };
const manager: AuthContext = { workspaceId: 'ws-a', userId: 'u-mgr', role: 'manager', isDemo: false };
const sales: AuthContext = { workspaceId: 'ws-a', userId: 'u-sales', role: 'sales', isDemo: false };
const viewer: AuthContext = { workspaceId: 'ws-a', userId: 'u-viewer', role: 'viewer', isDemo: false };
const demo: AuthContext = { workspaceId: 'ws-a', userId: 'u-demo', role: 'admin', isDemo: true };

describe('AIP-04 CommercialToolRegistryService — RBAC, tenant scope, bounds & timeouts', () => {
  function buildRegistry() {
    return new CommercialToolRegistryService(
      [
        {
          descriptor: createCommercialToolDescriptor({
            toolId: 'crm.read_lead_context',
            version: '1.0',
            effectClass: 'R0_READ',
            allowedRoles: ['admin', 'manager', 'sales'],
            description: 'Read authorized Lead context',
            maxOutputBytes: 1_024,
            timeoutMs: 200,
          }),
          allowedInputKeys: new Set(['leadId']),
          execute: async (actor, input) => ({
            data: { leadId: input.leadId, workspace: actor.workspaceId },
            provenance: { sourceService: 'PilotLoopService', dataClassification: 'real', authoritative: true, completeness: 'UNKNOWN' },
          }),
        },
        {
          descriptor: createCommercialToolDescriptor({
            toolId: 'ops.read_manager_exceptions',
            version: '1.0',
            effectClass: 'R0_READ',
            allowedRoles: ['admin', 'manager'],
            description: 'Read manager overdue/SLA exceptions',
            maxOutputBytes: 256,
            timeoutMs: 80,
          }),
          allowedInputKeys: new Set(['simulateLarge', 'simulateSlow']),
          execute: async (_actor, input) => {
            if (input.simulateSlow) {
              await new Promise((resolve) => setTimeout(resolve, 180));
            }
            if (input.simulateLarge) {
              return {
                data: { blob: 'X'.repeat(512) },
                provenance: { sourceService: 'WorkflowAutomationService', dataClassification: 'real', authoritative: true, completeness: 'UNKNOWN' },
              };
            }
            return {
              data: { openActions: 2 },
              provenance: { sourceService: 'WorkflowAutomationService', dataClassification: 'real', authoritative: true, completeness: 'UNKNOWN' },
            };
          },
        },
      ],
      () => new Date('2026-12-15T05:00:00.000Z'),
    );
  }

  it('lists only role-authorized tools and denies unauthenticated or demo actors', () => {
    const reg = buildRegistry();
    expect(reg.listAuthorizedTools(admin).map((t) => t.toolId)).toEqual([
      'crm.read_lead_context',
      'ops.read_manager_exceptions',
    ]);
    expect(reg.listAuthorizedTools(sales).map((t) => t.toolId)).toEqual(['crm.read_lead_context']);
    expect(reg.listAuthorizedTools(viewer)).toEqual([]);
    expect(() => reg.listAuthorizedTools(null)).toThrowError(/Authenticated context required/);
    expect(() => reg.listAuthorizedTools(demo)).toThrowError(/Demo sessions are denied/);
  });

  it('executes authorized tools with I-03 draft-only provenance and blocks forged workspaceId, unauthorized roles, oversized outputs, and timeouts', async () => {
    const reg = buildRegistry();

    const ok = await reg.executeTool(manager, 'ops.read_manager_exceptions', {});
    expect(ok).toMatchObject({
      toolId: 'ops.read_manager_exceptions',
      version: '1.0',
      effectClass: 'R0_READ',
      workspaceId: 'ws-a',
      actorUserId: 'u-mgr',
      draftOnly: true,
      autoSendForbidden: true,
      commercialStateMutated: false,
      data: { openActions: 2 },
    });

    await expect(reg.executeTool(sales, 'ops.read_manager_exceptions', {}))
      .rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });
    await expect(reg.executeTool(viewer, 'crm.read_lead_context', { leadId: '00000000-0000-4000-8000-000000000001' }))
      .rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });
    await expect(reg.executeTool(admin, 'crm.read_lead_context', { leadId: '1', workspaceId: 'ws-b' }))
      .rejects.toMatchObject({ code: 'INPUT_INVALID', status: 400 });
    await expect(reg.executeTool(manager, 'ops.read_manager_exceptions', { simulateLarge: true }))
      .rejects.toMatchObject({ code: 'OUTPUT_EXCEEDS_LIMIT', status: 502 });
    await expect(reg.executeTool(manager, 'ops.read_manager_exceptions', { simulateSlow: true }))
      .rejects.toMatchObject({ code: 'EXECUTION_TIMEOUT', status: 504 });
  });

  it('Wave I: enforces functional permission bundles & explicit denies at non-HTTP AI tool boundary even within canonical role ceiling', async () => {
    const reg = new CommercialToolRegistryService(
      [
        {
          descriptor: createCommercialToolDescriptor({
            toolId: 'ads.read_campaign_summary',
            version: '1.0',
            effectClass: 'R0_READ',
            allowedRoles: ['admin', 'manager'],
            description: 'Read campaign summary',
          }),
          allowedInputKeys: new Set([]),
          execute: async () => ({
            data: { campaigns: 1 },
            provenance: { sourceService: 'ads', dataClassification: 'synthetic', authoritative: true, completeness: 'UNKNOWN' },
          }),
        },
      ],
      () => new Date('2026-12-21T00:00:00.000Z'),
      async () => ({ effectiveCapabilities: ['revenue:read'], deniedCapabilities: ['ads:read'] }),
    );
    await expect(reg.executeTool(admin, 'ads.read_campaign_summary', {}))
      .rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });
  });
});
