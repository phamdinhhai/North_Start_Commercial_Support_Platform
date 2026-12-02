import type { AuthContext } from './auth';
import type { ProviderReadCredentialFence } from './provider-credentials';

/** Experimental metadata receipt contracts. // ADR-006 — no commercial mutation authority. */
export interface IntegrationScope {
    workspaceId: string;
    connectionId: string;
    accountId: string;
    providerSurface: IntegrationProviderSurface;
    pageId: string;
    target?: Readonly<Record<string, string>>;
}
export const integrationProviderSurfaces = [
    'pancake-conversations', 'meta-ads', 'hubspot-crm', 'tiktok-marketing', 'google-ads', 'pancake-pos', 'zalo-oa', 'meta-lead-ads',
    'tiktok-campaigns', 'google-ads-ad-groups', 'pancake-pos-orders',
] as const;
export type IntegrationProviderSurface = typeof integrationProviderSurfaces[number];

export const apiFixtureTarget = {
    'tiktok-marketing': 'campaignId',
    'google-ads': 'campaignId',
    'pancake-pos': 'orderId',
    'zalo-oa': 'oaId',
    'meta-lead-ads': 'leadId',
    'tiktok-campaigns': 'campaignId',
    'google-ads-ad-groups': 'adGroupId',
    'pancake-pos-orders': 'shopId',
} as const;

export function isApiFixtureSurface(surface: IntegrationProviderSurface): surface is keyof typeof apiFixtureTarget {
    return Object.hasOwn(apiFixtureTarget, surface);
}
export interface Enrollment {
    id: string;
    scope: IntegrationScope;
    expiresAt: string;
}
export interface Upload {
    captureId: string;
    sequence: number;
    pageId: string;
    observation: Record<string, unknown>;
}
export interface ReceiptAck {
    captureId: string;
    sequence: number;
    enrollmentId: string;
    receiptId: string;
    disposition: 'stored' | 'duplicate';
    checkpoint: number;
    continuity: 'UNKNOWN';
}
export class IntegrationError extends Error {
    constructor(readonly code: string, readonly status: number) { super(code); }
}
/**
 * Who issued or revoked an enrollment. Never contains token material or key secrets.
 * `issuance` distinguishes the deprecated shared-secret path from an authenticated principal.
 * // ADR-006 — enrollment connector issue/revoke is admin-only: a principal actor is always an
 * admin of the server-resolved workspace; the deprecated issuer-secret path has no role (null).
 */
export interface EnrollmentActor {
    issuance: 'principal' | 'issuer-secret';
    actorId: string;
    role: 'admin' | null;
}
export interface IssuanceAudit extends EnrollmentActor {
    kid: string;
}
export interface RevocationRequest extends EnrollmentActor {
    /** When set, the enrollment must belong to this server-resolved workspace (else not found). */
    workspaceId: string | null;
}
export interface IntegrationStore {
    enroll(value: Enrollment, audit: IssuanceAudit): Promise<void>;
    revoke(id: string, request: RevocationRequest): Promise<void>;
    append(enrollment: Enrollment, upload: Upload, fingerprint: string, credentialFence?: ProviderReadCredentialFence): Promise<ReceiptAck>;
    assertHybridActive?(enrollment: Enrollment): Promise<AuthContext | void>;
    readHybrid?(enrollment: Enrollment, acrossConnection?: boolean): Promise<readonly (Upload & {readonly receiptId?: string; readonly fingerprint?: string})[]>;
}
