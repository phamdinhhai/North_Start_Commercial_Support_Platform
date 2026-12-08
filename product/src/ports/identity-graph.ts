import type {
  IdentityDismissReasonCode,
  IdentityEvidenceTier,
  IdentityLinkType,
  OrganizationKind,
  OrganizationRelationshipRole,
} from '../domain/identity/identity-association-adr012';

/**
 * Ports for ADR-012 (ID-1) Organization, Customer-Organization Role Links,
 * Observation-only Identity Candidates, and Reversible Identity Link/Unlink Records.
 *
 * Architecture rule: ports may import ONLY `domain/*` and sibling `ports/*`.
 */

export const IDENTITY_GRAPH_STORE = Symbol('IDENTITY_GRAPH_STORE');
export const IDENTITY_GRAPH_SERVICE = Symbol('IDENTITY_GRAPH_SERVICE');

export interface CrmOrganization {
  readonly id: string;
  readonly workspaceId: string;
  readonly displayName: string;
  readonly organizationKind: OrganizationKind;
  readonly notes: string | null;
  readonly customFields: Readonly<Record<string, unknown>>;
  readonly createdBy: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface CustomerOrganizationLinkRecord {
  readonly id: string;
  readonly workspaceId: string;
  readonly customerId: string;
  readonly organizationId: string;
  readonly relationshipRole: OrganizationRelationshipRole;
  readonly action: 'link' | 'unlink';
  readonly reason: string;
  readonly evidenceRef: string | null;
  readonly supersedesLinkId: string | null;
  readonly actorId: string;
  readonly recordedAt: string;
}

export interface IdentityCandidateRecord {
  readonly id: string;
  readonly workspaceId: string;
  readonly sourceEntityType: 'customer' | 'lead' | 'contact_point' | 'external_identity';
  readonly sourceEntityId: string;
  readonly matchedEntityType: 'customer' | 'lead' | 'contact_point' | 'external_identity';
  readonly matchedEntityId: string;
  readonly matchSignal: string;
  readonly evidenceTier: IdentityEvidenceTier;
  readonly windowDays: number;
  readonly confidence: number;
  readonly rationale: string;
  readonly evidenceRefs: readonly string[];
  readonly status: 'pending_review' | 'linked' | 'dismissed';
  readonly dismissReasonCode: IdentityDismissReasonCode | null;
  readonly dismissNote: string | null;
  readonly reviewedBy: string | null;
  readonly reviewedAt: string | null;
  readonly createdAt: string;
  readonly autoMerged: false;
}

export interface IdentityLinkRecordView {
  readonly id: string;
  readonly workspaceId: string;
  readonly linkType: IdentityLinkType;
  readonly sourceEntityRef: string;
  readonly targetEntityRef: string;
  readonly evidenceTier: IdentityEvidenceTier;
  readonly evidenceRefs: readonly string[];
  readonly reason: string;
  readonly actorUserId: string;
  readonly hasDownstreamReference: boolean;
  readonly status: 'active' | 'unlinked';
  readonly createdAt: string;
  readonly autoMerged: false;
}

export interface IdentityUnlinkRecordView {
  readonly id: string;
  readonly workspaceId: string;
  readonly targetLinkId: string;
  readonly actorUserId: string;
  readonly reason: string;
  readonly evidenceRef: string | null;
  readonly emittedAlertCode: 'IDENTITY_LINK_REVERSED_REVIEW' | null;
  readonly unlinkedAt: string;
  readonly physicalDeletionPerformed: false;
}

export interface CreateOrganizationStoreInput {
  readonly workspaceId: string;
  readonly displayName: string;
  readonly organizationKind: OrganizationKind;
  readonly notes: string | null;
  readonly customFields: Readonly<Record<string, unknown>>;
  readonly actorId: string;
}

export interface AppendCustomerOrgLinkInput {
  readonly workspaceId: string;
  readonly organizationId: string;
  readonly customerId: string;
  readonly relationshipRole: OrganizationRelationshipRole;
  readonly action: 'link' | 'unlink';
  readonly reason: string;
  readonly evidenceRef: string | null;
  readonly actorId: string;
}

export interface RecordIdentityCandidateInput {
  readonly workspaceId: string;
  readonly sourceEntityType: 'customer' | 'lead' | 'contact_point' | 'external_identity';
  readonly sourceEntityId: string;
  readonly matchedEntityType: 'customer' | 'lead' | 'contact_point' | 'external_identity';
  readonly matchedEntityId: string;
  readonly matchSignal: string;
  readonly windowDays: number;
  readonly confidence: number;
  readonly rationale: string;
  readonly evidenceRefs: readonly string[];
}

export interface CreateIdentityLinkStoreInput {
  readonly workspaceId: string;
  readonly linkType: IdentityLinkType;
  readonly sourceEntityRef: string;
  readonly targetEntityRef: string;
  readonly evidenceRefs: readonly string[];
  readonly reason: string;
  readonly actorUserId: string;
}

export interface IdentityGraphStore {
  createOrganization(input: CreateOrganizationStoreInput): Promise<CrmOrganization>;
  listOrganizations(workspaceId: string, limit?: number): Promise<readonly CrmOrganization[]>;
  getOrganization(workspaceId: string, organizationId: string): Promise<CrmOrganization | null>;
  appendCustomerOrgLink(input: AppendCustomerOrgLinkInput): Promise<CustomerOrganizationLinkRecord>;
  listOrganizationLinks(workspaceId: string, organizationId: string): Promise<readonly CustomerOrganizationLinkRecord[]>;
  recordCandidate(input: RecordIdentityCandidateInput): Promise<IdentityCandidateRecord>;
  listCandidates(workspaceId: string, status?: 'pending_review' | 'linked' | 'dismissed'): Promise<readonly IdentityCandidateRecord[]>;
  dismissCandidate(input: {
    readonly workspaceId: string;
    readonly candidateId: string;
    readonly dismissReasonCode: IdentityDismissReasonCode;
    readonly dismissNote: string | null;
    readonly actorId: string;
  }): Promise<IdentityCandidateRecord | null>;
  createIdentityLink(input: CreateIdentityLinkStoreInput): Promise<IdentityLinkRecordView>;
  listIdentityLinks(workspaceId: string, status?: 'active' | 'unlinked'): Promise<readonly IdentityLinkRecordView[]>;
  getIdentityLink(workspaceId: string, linkId: string): Promise<IdentityLinkRecordView | null>;
  hasActiveDownstreamReferences?(
    workspaceId: string,
    refs: readonly string[],
  ): Promise<boolean>;
  unlinkIdentityLink(input: {
    readonly workspaceId: string;
    readonly targetLinkId: string;
    readonly actorUserId: string;
    readonly reason: string;
    readonly evidenceRef: string | null;
    readonly emittedAlertCode: 'IDENTITY_LINK_REVERSED_REVIEW' | null;
  }): Promise<{ readonly link: IdentityLinkRecordView; readonly unlinkRecord: IdentityUnlinkRecordView } | null>;
}
