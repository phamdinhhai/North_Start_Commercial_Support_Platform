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
      evidenceTier: 'known',
      status: 'active',
      createdAt: '2026-12-08T07:02:00Z',
      autoMerged: false,
    })),
    listIdentityLinks: vi.fn(async () => []),
    getIdentityLink: vi.fn(async (ws, id): Promise<IdentityLinkRecordView | null> =>
      ws === 'ws-edu' && id === linkId ? sampleLink : null,
    ),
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
});
