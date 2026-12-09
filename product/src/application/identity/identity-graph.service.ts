import {
  IdentityAssociationError,
  ORGANIZATION_KINDS,
  ORGANIZATION_RELATIONSHIP_ROLES,
  validateCandidateDismiss,
  validateIdentityUnlink,
  validateManualIdentityLink,
  type OrganizationKind,
  type OrganizationRelationshipRole,
} from '../../domain/identity/identity-association-adr012';
import type { AuthContext } from '../../ports/auth';
import type {
  CrmOrganization,
  CustomerOrganizationLinkRecord,
  IdentityCandidateRecord,
  IdentityGraphStore,
  IdentityLinkRecordView,
  IdentityUnlinkRecordView,
} from '../../ports/identity-graph';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class IdentityGraphAppError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'IdentityGraphAppError';
  }
}

function requireAuth(ctx: AuthContext | null): AuthContext {
  if (!ctx) throw new IdentityGraphAppError('UNAUTHORIZED', 401, 'Authentication required');
  return ctx;
}

function requireAdminOrManager(ctx: AuthContext | null): AuthContext {
  const auth = requireAuth(ctx);
  if (auth.isDemo || (auth.role !== 'admin' && auth.role !== 'manager')) {
    throw new IdentityGraphAppError('FORBIDDEN', 403, 'Admin or manager role required');
  }
  return auth;
}

function asObj(body: unknown): Record<string, unknown> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new IdentityGraphAppError('INPUT_INVALID', 400, 'Request body must be a JSON object');
  }
  return body as Record<string, unknown>;
}

function requireText(value: unknown, field: string, maxLen = 200): string {
  if (typeof value !== 'string') throw new IdentityGraphAppError('INPUT_INVALID', 400, `${field} is required`);
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > maxLen || /[\x00-\x1f\x7f]/.test(trimmed)) {
    throw new IdentityGraphAppError('INPUT_INVALID', 400, `${field} is invalid`);
  }
  return trimmed;
}

function optionalText(value: unknown, maxLen = 1000): string | null {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string') throw new IdentityGraphAppError('INPUT_INVALID', 400, 'Text field invalid');
  const trimmed = value.trim();
  if (trimmed.length > maxLen) throw new IdentityGraphAppError('INPUT_INVALID', 400, 'Text field too long');
  return trimmed || null;
}

function requireUuid(value: unknown, field: string): string {
  if (typeof value !== 'string' || !UUID_RE.test(value)) {
    throw new IdentityGraphAppError('INPUT_INVALID', 400, `${field} must be a valid UUID`);
  }
  return value;
}

/**
 * Application service for ADR-012 (ID-1) Organizations & Governed Identity Graph.
 * Enforces server-verified workspace tenancy, ADR-006/ADR-012 RBAC, zero auto-merge,
 * and append-only reversible unlink/undo.
 */
export class IdentityGraphService {
  constructor(private readonly store: IdentityGraphStore | null) {}

  private durableStore(): IdentityGraphStore {
    if (!this.store) {
      throw new IdentityGraphAppError(
        'DURABLE_STORAGE_REQUIRED',
        503,
        'PostgreSQL durable storage is required for Identity Graph operations',
      );
    }
    return this.store;
  }

  async listOrganizations(ctx: AuthContext | null): Promise<readonly CrmOrganization[]> {
    const auth = requireAdminOrManager(ctx);
    return this.durableStore().listOrganizations(auth.workspaceId);
  }

  async createOrganization(ctx: AuthContext | null, body: unknown): Promise<CrmOrganization> {
    const auth = requireAuth(ctx);
    if (auth.isDemo || auth.role === 'viewer') {
      throw new IdentityGraphAppError('FORBIDDEN', 403, 'Viewer or demo sessions cannot create organizations');
    }
    const obj = asObj(body);
    const displayName = requireText(obj.displayName, 'displayName', 200);
    const rawKind = typeof obj.organizationKind === 'string' ? obj.organizationKind : 'household';
    if (!(ORGANIZATION_KINDS as readonly string[]).includes(rawKind)) {
      throw new IdentityGraphAppError('INPUT_INVALID', 400, `Unsupported organizationKind '${rawKind}'`);
    }
    const notes = optionalText(obj.notes, 2000);
    const customFields =
      obj.customFields && typeof obj.customFields === 'object' && !Array.isArray(obj.customFields)
        ? (obj.customFields as Record<string, unknown>)
        : {};
    return this.durableStore().createOrganization({
      workspaceId: auth.workspaceId,
      displayName,
      organizationKind: rawKind as OrganizationKind,
      notes,
      customFields,
      actorId: auth.userId,
    });
  }

  async listOrganizationLinks(
    ctx: AuthContext | null,
    organizationId: string,
  ): Promise<readonly CustomerOrganizationLinkRecord[]> {
    const auth = requireAdminOrManager(ctx);
    const orgId = requireUuid(organizationId, 'organizationId');
    const org = await this.durableStore().getOrganization(auth.workspaceId, orgId);
    if (!org) throw new IdentityGraphAppError('NOT_FOUND', 404, 'Organization not found');
    return this.durableStore().listOrganizationLinks(auth.workspaceId, orgId);
  }

  async appendCustomerOrgLink(
    ctx: AuthContext | null,
    organizationId: string,
    body: unknown,
  ): Promise<CustomerOrganizationLinkRecord> {
    const auth = requireAuth(ctx);
    if (auth.isDemo || (auth.role !== 'admin' && auth.role !== 'manager')) {
      throw new IdentityGraphAppError('UNAUTHORIZED_ACTOR', 403, 'Admin or manager role required');
    }
    const orgId = requireUuid(organizationId, 'organizationId');
    const org = await this.durableStore().getOrganization(auth.workspaceId, orgId);
    if (!org) throw new IdentityGraphAppError('NOT_FOUND', 404, 'Organization not found');

    const obj = asObj(body);
    const customerId = requireUuid(obj.customerId, 'customerId');
    const rawRole = typeof obj.relationshipRole === 'string' ? obj.relationshipRole : '';
    if (!(ORGANIZATION_RELATIONSHIP_ROLES as readonly string[]).includes(rawRole)) {
      throw new IdentityGraphAppError('INPUT_INVALID', 400, 'Invalid relationshipRole');
    }
    const action = obj.action === 'unlink' ? 'unlink' : 'link';
    const reason = requireText(obj.reason, 'reason', 1000);
    const evidenceRef = optionalText(obj.evidenceRef, 256);

    return this.durableStore().appendCustomerOrgLink({
      workspaceId: auth.workspaceId,
      organizationId: orgId,
      customerId,
      relationshipRole: rawRole as OrganizationRelationshipRole,
      action,
      reason,
      evidenceRef,
      actorId: auth.userId,
    });
  }

  async listCandidates(
    ctx: AuthContext | null,
    status?: string,
  ): Promise<readonly IdentityCandidateRecord[]> {
    const auth = requireAdminOrManager(ctx);
    const validStatus =
      status === 'pending_review' || status === 'linked' || status === 'dismissed' ? status : undefined;
    return this.durableStore().listCandidates(auth.workspaceId, validStatus);
  }

  async dismissCandidate(
    ctx: AuthContext | null,
    candidateId: string,
    body: unknown,
  ): Promise<IdentityCandidateRecord> {
    const auth = requireAuth(ctx);
    if (auth.isDemo) {
      throw new IdentityGraphAppError('FORBIDDEN', 403, 'Demo sessions cannot dismiss identity candidates');
    }
    const id = requireUuid(candidateId, 'candidateId');
    const obj = asObj(body);
    const reasonCode = validateCandidateDismiss({
      actorRole: auth.role,
      dismissReasonCode: typeof obj.dismissReasonCode === 'string' ? obj.dismissReasonCode : '',
    });
    const dismissNote = optionalText(obj.dismissNote, 1000);
    const updated = await this.durableStore().dismissCandidate({
      workspaceId: auth.workspaceId,
      candidateId: id,
      dismissReasonCode: reasonCode,
      dismissNote,
      actorId: auth.userId,
    });
    if (!updated) throw new IdentityGraphAppError('NOT_FOUND', 404, 'Identity candidate not found');
    return updated;
  }

  async listIdentityLinks(
    ctx: AuthContext | null,
    status?: string,
  ): Promise<readonly IdentityLinkRecordView[]> {
    const auth = requireAdminOrManager(ctx);
    const validStatus = status === 'active' || status === 'unlinked' ? status : undefined;
    return this.durableStore().listIdentityLinks(auth.workspaceId, validStatus);
  }

  async createIdentityLink(ctx: AuthContext | null, body: unknown): Promise<IdentityLinkRecordView> {
    const auth = requireAuth(ctx);
    if (auth.isDemo) {
      throw new IdentityGraphAppError('FORBIDDEN', 403, 'Demo sessions cannot create identity links');
    }
    const obj = asObj(body);
    const evidenceRefs = Array.isArray(obj.evidenceRefs)
      ? obj.evidenceRefs.filter((v): v is string => typeof v === 'string')
      : [];
    const validated = validateManualIdentityLink({
      actorWorkspaceId: auth.workspaceId,
      sourceWorkspaceId: typeof obj.sourceWorkspaceId === 'string' ? obj.sourceWorkspaceId : auth.workspaceId,
      targetWorkspaceId: typeof obj.targetWorkspaceId === 'string' ? obj.targetWorkspaceId : auth.workspaceId,
      actorRole: auth.role,
      linkType: typeof obj.linkType === 'string' ? obj.linkType : '',
      sourceEntityRef: typeof obj.sourceEntityRef === 'string' ? obj.sourceEntityRef : '',
      targetEntityRef: typeof obj.targetEntityRef === 'string' ? obj.targetEntityRef : '',
      evidenceRefs,
      reason: typeof obj.reason === 'string' ? obj.reason : null,
      autoMergeRequested: obj.autoMerge === true,
    });
    return this.durableStore().createIdentityLink({
      workspaceId: validated.workspaceId,
      linkType: validated.linkType,
      sourceEntityRef: validated.sourceEntityRef,
      targetEntityRef: validated.targetEntityRef,
      evidenceRefs: validated.evidenceRefs,
      reason: validated.reason,
      actorUserId: auth.userId,
    });
  }

  async unlinkIdentityLink(
    ctx: AuthContext | null,
    linkId: string,
    body: unknown,
  ): Promise<{ readonly link: IdentityLinkRecordView; readonly unlinkRecord: IdentityUnlinkRecordView }> {
    const auth = requireAuth(ctx);
    if (auth.isDemo) {
      throw new IdentityGraphAppError('FORBIDDEN', 403, 'Demo sessions cannot unlink identity links');
    }
    const id = requireUuid(linkId, 'linkId');
    const store = this.durableStore();
    const existing = await store.getIdentityLink(auth.workspaceId, id);
    if (!existing) throw new IdentityGraphAppError('NOT_FOUND', 404, 'Identity link not found');

    // GR08-F07: Re-evaluate downstream references server-side at unlink time as well as creation time.
    const liveDownstream = store.hasActiveDownstreamReferences
      ? await store.hasActiveDownstreamReferences(auth.workspaceId, [
          existing.sourceEntityRef,
          existing.targetEntityRef,
        ])
      : false;
    const obj = asObj(body);
    const validated = validateIdentityUnlink({
      actorWorkspaceId: auth.workspaceId,
      linkWorkspaceId: existing.workspaceId,
      actorRole: auth.role,
      currentStatus: existing.status,
      reason: typeof obj.reason === 'string' ? obj.reason : null,
      evidenceRef: typeof obj.evidenceRef === 'string' ? obj.evidenceRef : null,
      hasDownstreamReference: existing.hasDownstreamReference || liveDownstream,
    });

    const result = await this.durableStore().unlinkIdentityLink({
      workspaceId: auth.workspaceId,
      targetLinkId: id,
      actorUserId: auth.userId,
      reason: validated.reason,
      evidenceRef: validated.evidenceRef,
      emittedAlertCode: validated.emittedAlertCode,
    });
    if (!result) {
      throw new IdentityAssociationError('ALREADY_UNLINKED', 409, 'Identity link is already unlinked');
    }
    return result;
  }
}
