import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import type {
  CrmOrganization,
  IdentityCandidateRecord,
  IdentityGraphStore,
  IdentityLinkRecordView,
} from '../../ports/identity-graph';
import { IdentityGraphAppError, IdentityGraphService } from './identity-graph.service';
import { IdentityAssociationError } from '../../domain/identity/identity-association-adr012';
import {
  detectDownstreamReferences,
  extractTypedUuidRefs,
  PgIdentityGraphStore,
} from '../../infra/identity/pg-identity-graph.store';
import type { PostgresService } from '../../infra/postgres/postgres.service';

function makeAuth(role: AuthContext['role'], workspaceId = 'ws-edu'): AuthContext {
  return { userId: `user-${role}`, workspaceId, role, isDemo: false };
}

function makeMockStore(): IdentityGraphStore {
  const orgId = randomUUID();
  const linkId = randomUUID();
  const sampleOrg: CrmOrganization = {
    id: orgId,
    workspaceId: 'ws-edu',
    displayName: 'Gia đình Nguyễn',
    organizationKind: 'household',
    notes: null,
    customFields: {},
    createdBy: 'user-admin',
    createdAt: '2026-12-08T07:00:00Z',
    updatedAt: '2026-12-08T07:00:00Z',
  };
  const sampleLink: IdentityLinkRecordView = {
    id: linkId,
    workspaceId: 'ws-edu',
    linkType: 'customer_household_guardian_link',
    sourceEntityRef: 'customer:c1',
    targetEntityRef: 'customer:c2',
    evidenceTier: 'known',
    evidenceRefs: ['ev:1'],
    reason: 'Parent phone',
    actorUserId: 'user-manager',
    hasDownstreamReference: true,
    status: 'active',
    createdAt: '2026-12-08T07:02:00Z',
    autoMerged: false,
  };
  return {
    createOrganization: vi.fn(async (input) => ({
      id: orgId,
      workspaceId: input.workspaceId,
      displayName: input.displayName,
      organizationKind: input.organizationKind,
      notes: input.notes,
      customFields: input.customFields,
      createdBy: input.actorId,
      createdAt: '2026-12-08T07:00:00Z',
      updatedAt: '2026-12-08T07:00:00Z',
    })),
    listOrganizations: vi.fn(async () => []),
    getOrganization: vi.fn(async (ws, id): Promise<CrmOrganization | null> =>
      ws === 'ws-edu' && id === orgId ? sampleOrg : null,
    ),
    appendCustomerOrgLink: vi.fn(async (input) => ({
      id: randomUUID(),
      ...input,
      supersedesLinkId: null,
      recordedAt: '2026-12-08T07:01:00Z',
    })),
    listOrganizationLinks: vi.fn(async () => []),
    recordCandidate: vi.fn(),
    listCandidates: vi.fn(async () => []),
    dismissCandidate: vi.fn(async (input): Promise<IdentityCandidateRecord> => ({
      id: input.candidateId,
      workspaceId: input.workspaceId,
      sourceEntityType: 'lead',
      sourceEntityId: 'lead-1',
      matchedEntityType: 'customer',
      matchedEntityId: 'cust-1',
      matchSignal: 'phone_hmac_exact',
      evidenceTier: 'inferred',
      windowDays: 7,
      confidence: 0.9,
      rationale: 'Shared guardian phone',
      evidenceRefs: ['receipt:1'],
      status: 'dismissed',
      dismissReasonCode: input.dismissReasonCode,
      dismissNote: input.dismissNote,
      reviewedBy: input.actorId,
      reviewedAt: '2026-12-08T07:02:00Z',
      createdAt: '2026-12-08T07:00:00Z',
      autoMerged: false,
    })),
    createIdentityLink: vi.fn(async (input): Promise<IdentityLinkRecordView> => ({
      id: linkId,
      ...input,
      hasDownstreamReference: true,
      evidenceTier: 'known',
      status: 'active',
      createdAt: '2026-12-08T07:02:00Z',
      autoMerged: false,
    })),
    listIdentityLinks: vi.fn(async () => []),
    getIdentityLink: vi.fn(async (ws, id): Promise<IdentityLinkRecordView | null> =>
      ws === 'ws-edu' && id === linkId ? sampleLink : null,
    ),
    hasActiveDownstreamReferences: vi.fn(async () => true),
    unlinkIdentityLink: vi.fn(async (input) => ({
      link: { ...sampleLink, id: input.targetLinkId, status: 'unlinked' as const },
      unlinkRecord: {
        id: randomUUID(),
        workspaceId: input.workspaceId,
        targetLinkId: input.targetLinkId,
        actorUserId: input.actorUserId,
        reason: input.reason,
        evidenceRef: input.evidenceRef,
        emittedAlertCode: input.emittedAlertCode,
        unlinkedAt: '2026-12-08T07:05:00Z',
        physicalDeletionPerformed: false as const,
      },
    })),
  };
}

describe('IdentityGraphService (ADR-012)', () => {
  it('fails closed when unauthenticated, viewer creates org, or durable storage unavailable', async () => {
    const noStoreSvc = new IdentityGraphService(null);
    await expect(noStoreSvc.listOrganizations(makeAuth('admin'))).rejects.toMatchObject({
      code: 'DURABLE_STORAGE_REQUIRED',
      status: 503,
    });

    const svc = new IdentityGraphService(makeMockStore());
    await expect(svc.listOrganizations(null)).rejects.toMatchObject({ code: 'UNAUTHORIZED', status: 401 });
    await expect(
      svc.createOrganization(makeAuth('viewer'), { displayName: 'School X', organizationKind: 'school' }),
    ).rejects.toBeInstanceOf(IdentityGraphAppError);
  });

  it('enforces ADR-012 role and policy boundaries on link, dismiss, and unlink', async () => {
    const store = makeMockStore();
    const svc = new IdentityGraphService(store);

    await expect(
      svc.createIdentityLink(makeAuth('sales'), {
        linkType: 'customer_household_guardian_link',
        sourceEntityRef: 'customer:1',
        targetEntityRef: 'customer:2',
        evidenceRefs: ['ev:1'],
        reason: 'Shared phone',
      }),
    ).rejects.toBeInstanceOf(IdentityAssociationError);

    const link = await svc.createIdentityLink(makeAuth('manager'), {
      linkType: 'customer_household_guardian_link',
      sourceEntityRef: 'customer:c1',
      targetEntityRef: 'customer:c2',
      evidenceRefs: ['ev:1'],
      reason: 'Parent phone confirmed',
      hasDownstreamReference: true,
    });
    expect(link.autoMerged).toBe(false);

    const undone = await svc.unlinkIdentityLink(makeAuth('manager'), link.id, {
      reason: 'Two separate learners verified',
      evidenceRef: 'call:88',
    });
    expect(undone.link.status).toBe('unlinked');
    expect(undone.unlinkRecord.emittedAlertCode).toBe('IDENTITY_LINK_REVERSED_REVIEW');
    expect(undone.unlinkRecord.physicalDeletionPerformed).toBe(false);

    const dismissed = await svc.dismissCandidate(makeAuth('manager'), randomUUID(), {
      dismissReasonCode: 'SHARED_GUARDIAN_PHONE',
      dismissNote: 'Parent enrolling 2 children',
    });
    expect(dismissed.status).toBe('dismissed');
    expect(dismissed.dismissReasonCode).toBe('SHARED_GUARDIAN_PHONE');
  });

  it('denies sales, viewer, and demo roles from enumerating workspace identity records (GR08-F07)', async () => {
    const store = makeMockStore();
    const svc = new IdentityGraphService(store);
    const orgId = randomUUID();
    const deniedContexts: AuthContext[] = [
      makeAuth('sales'),
      makeAuth('viewer'),
      { userId: 'demo-admin', workspaceId: 'ws-edu', role: 'admin', isDemo: true },
    ];

    for (const ctx of deniedContexts) {
      await expect(svc.listOrganizations(ctx)).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });
      await expect(svc.listOrganizationLinks(ctx, orgId)).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });
      await expect(svc.listCandidates(ctx)).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });
      await expect(svc.listIdentityLinks(ctx)).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });
    }
    await expect(
      svc.createOrganization(
        { userId: 'demo-admin', workspaceId: 'ws-edu', role: 'admin', isDemo: true },
        { displayName: 'Demo Org', organizationKind: 'household' },
      ),
    ).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });
  });

  it('ignores client-supplied hasDownstreamReference:false and derives downstream alerts server-side (GR08-F07)', async () => {
    const store = makeMockStore();
    const linkNoStoredFlag: IdentityLinkRecordView = {
      id: randomUUID(),
      workspaceId: 'ws-edu',
      linkType: 'customer_household_guardian_link',
      sourceEntityRef: 'customer:c1',
      targetEntityRef: 'customer:c2',
      evidenceTier: 'known',
      evidenceRefs: ['ev:1'],
      reason: 'Confirmed',
      actorUserId: 'user-manager',
      hasDownstreamReference: false,
      status: 'active',
      createdAt: '2026-12-08T07:02:00Z',
      autoMerged: false,
    };
    store.getIdentityLink = vi.fn(async () => linkNoStoredFlag);
    store.hasActiveDownstreamReferences = vi.fn(async () => true);

    const svc = new IdentityGraphService(store);
    await svc.createIdentityLink(makeAuth('manager'), {
      linkType: 'customer_household_guardian_link',
      sourceEntityRef: 'customer:c1',
      targetEntityRef: 'customer:c2',
      evidenceRefs: ['ev:1'],
      reason: 'Client attempted to spoof false',
      hasDownstreamReference: false,
    });
    expect(store.createIdentityLink).toHaveBeenCalledWith(
      expect.not.objectContaining({ hasDownstreamReference: false }),
    );

    const undone = await svc.unlinkIdentityLink(makeAuth('manager'), linkNoStoredFlag.id, {
      reason: 'Undo after downstream deal created',
      evidenceRef: 'audit:99',
    });
    expect(store.hasActiveDownstreamReferences).toHaveBeenCalledWith('ws-edu', ['customer:c1', 'customer:c2']);
    expect(undone.unlinkRecord.emittedAlertCode).toBe('IDENTITY_LINK_REVERSED_REVIEW');
  });

  it('extracts organization, contact_point, deal, and external_identity refs and detects downstream refs inside unlink tx (GR08-F07)', async () => {
    const custId = '11111111-1111-4111-8111-111111111111';
    const leadId = '22222222-2222-4222-8222-222222222222';
    const orgId = '33333333-3333-4333-8333-333333333333';
    const cpId = '44444444-4444-4444-8444-444444444444';
    const dealId = '77777777-7777-4777-8777-777777777777';
    const extId = 'pancake:page-1:conv-99';
    expect(
      extractTypedUuidRefs([
        `customer:${custId}`,
        `lead:${leadId}`,
        `organization:${orgId}`,
        `contact_point:${cpId}`,
        `deal:${dealId}`,
        `external_identity:${extId}`,
        'customer:not-a-uuid',
        'deal:not-a-uuid',
      ]),
    ).toEqual({
      customerIds: [custId],
      leadIds: [leadId],
      organizationIds: [orgId],
      contactPointIds: [cpId],
      dealIds: [dealId],
      externalIdentityIds: [extId],
    });

    const query = vi.fn().mockResolvedValue({ rows: [{ exists_ref: true }] });
    const hasRefs = await detectDownstreamReferences({ query } as unknown as PostgresService, 'ws-edu', [
      `organization:${orgId}`,
      `contact_point:${cpId}`,
    ]);
    expect(hasRefs).toBe(true);
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining('crm_customer_organization_link'),
      ['ws-edu', [], [], [orgId], [cpId], [], []],
    );
    expect(query.mock.calls[0]?.[0]).toContain('crm_contact_point');
    expect(query.mock.calls[0]?.[0]).toContain('source_episode_link');

    const dealExtQuery = vi.fn().mockResolvedValue({ rows: [{ exists_ref: true }] });
    expect(
      await detectDownstreamReferences({ query: dealExtQuery } as unknown as PostgresService, 'ws-edu', [
        `deal:${dealId}`,
        `external_identity:${extId}`,
      ]),
    ).toBe(true);
    expect(dealExtQuery).toHaveBeenCalledWith(
      expect.stringContaining('source_episode_link'),
      ['ws-edu', [], [], [], [], [dealId], [extId]],
    );
    expect(dealExtQuery.mock.calls[0]?.[0]).toContain('crm_deal');
    expect(dealExtQuery.mock.calls[0]?.[0]).toContain('crm_order');

    const linkId = '55555555-5555-4555-8555-555555555555';
    const txQuery = vi
      .fn()
      .mockResolvedValueOnce({
        rows: [
          {
            id: linkId,
            workspace_id: 'ws-edu',
            link_type: 'contact_point_shared_attachment',
            source_entity_ref: `contact_point:${cpId}`,
            target_entity_ref: `organization:${orgId}`,
            evidence_tier: 'known',
            evidence_refs: ['ev:1'],
            reason: 'Confirmed',
            actor_user_id: 'user-manager',
            has_downstream_reference: false,
            status: 'unlinked',
            created_at: '2026-12-08T07:02:00Z',
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [{ exists_ref: true }] })
      .mockResolvedValueOnce({
        rows: [
          {
            id: '66666666-6666-4666-8666-666666666666',
            workspace_id: 'ws-edu',
            target_link_id: linkId,
            actor_user_id: 'user-manager',
            reason: 'Undo with concurrent deal',
            evidence_ref: 'ev:2',
            emitted_alert_code: 'IDENTITY_LINK_REVERSED_REVIEW',
            unlinked_at: '2026-12-08T07:05:00Z',
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [] });
    const pgStore = new PgIdentityGraphStore({
      withTransaction: async (fn: (tx: { query: typeof txQuery }) => Promise<unknown>) => fn({ query: txQuery }),
    } as unknown as PostgresService);

    const unlinked = await pgStore.unlinkIdentityLink({
      workspaceId: 'ws-edu',
      targetLinkId: linkId,
      actorUserId: 'user-manager',
      reason: 'Undo with concurrent deal',
      evidenceRef: 'ev:2',
      emittedAlertCode: null,
    });
    expect(unlinked?.unlinkRecord.emittedAlertCode).toBe('IDENTITY_LINK_REVERSED_REVIEW');
    expect(txQuery).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining('crm_contact_point'),
      ['ws-edu', [], [], [orgId], [cpId], [], []],
    );
  });
});
