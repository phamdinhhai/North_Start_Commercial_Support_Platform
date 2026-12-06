import type { AuthContext } from './auth';
import type { ProviderReadCredentialFence } from './provider-credentials';
import type { BoundedPancakeMessageSightings, PancakeTechnicalReceipt, PancakeTechnicalReceiptReference } from './pancake-message-sighting';
import type { MetaLeadQualificationObservation, MetaLeadQualificationListItem } from './meta-lead-ads-fixture';
import type { MessengerReceipt } from './messenger-observation';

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
    'tiktok-campaigns', 'tiktok-ad-groups', 'tiktok-ads', 'google-ads-ad-groups', 'pancake-pos-orders',
    'meta-lead-forms', 'meta-page-conversations', 'meta-page-message-history', 'pancake-pos-product-variations',
] as const;
export type IntegrationProviderSurface = typeof integrationProviderSurfaces[number];

export const apiFixtureTarget = {
    'tiktok-marketing': 'campaignId',
    'google-ads': 'campaignId',
    'pancake-pos': 'orderId',
    'zalo-oa': 'oaId',
    'meta-lead-ads': 'leadId',
    'meta-lead-forms': 'formId',
    'meta-page-conversations': 'conversationId',
    'meta-page-message-history': 'conversationId',
    'tiktok-campaigns': 'campaignId',
    'tiktok-ad-groups': 'adGroupId',
    'tiktok-ads': 'adId',
    'google-ads-ad-groups': 'adGroupId',
    'pancake-pos-orders': 'shopId',
    'pancake-pos-product-variations': 'shopId',
} as const;

export function matchesApiFixtureTarget(
    surface: keyof typeof apiFixtureTarget,
    target: Readonly<Record<string, unknown>>,
): boolean {
    if (surface === 'zalo-oa') return zaloOaFixtureOperation(target) !== undefined;
    const keys = surface === 'tiktok-ads' ? 'adGroupId,adId,campaignId'
        : surface === 'tiktok-ad-groups' || surface === 'google-ads-ad-groups'
            ? 'adGroupId,campaignId' : apiFixtureTarget[surface];
    if (isMetaPageMessagingSurface(surface)) {
        return Object.keys(target).join() === 'conversationId' &&
            typeof target.conversationId === 'string' && /^fixture-t_[A-Za-z0-9_-]{1,100}$/u.test(target.conversationId);
    }
    return Object.keys(target).sort().join() === keys &&
        Object.values(target).every(value => typeof value === 'string' && /^fixture-[1-9]\d{0,19}$/u.test(value));
}

/** Each member operation has its own exact signed fixture target. */
export function zaloOaFixtureOperation(target: Readonly<Record<string, unknown>>) {
    const account = target.oaId;
    if (typeof account !== 'string' || !/^fixture-[1-9]\d{0,19}$/u.test(account)) return undefined;
    const keys = Object.keys(target).sort().join();
    if (keys === 'oaId') return { kind: 'info' } as const;
    if (keys === 'oaId,profileRef' && typeof target.profileRef === 'string' &&
        /^fixture-[1-9]\d{0,31}$/u.test(target.profileRef)) {
        return { kind: 'profile', userId: target.profileRef.slice('fixture-'.length) } as const;
    }
    if (keys === 'followerPage,oaId' && typeof target.followerPage === 'string') {
        const page = /^fixture-(0|[1-9]\d{0,4})-([1-9]|[1-4]\d|50)$/u.exec(target.followerPage);
        if (page && Number(page[1]) <= 10_000) return { kind: 'followers', offset: Number(page[1]), count: Number(page[2]) } as const;
    }
    return undefined;
}

export function isMetaPageMessagingSurface(surface: IntegrationProviderSurface): boolean {
    return surface === 'meta-page-conversations' || surface === 'meta-page-message-history';
}

export function metaLeadFormPermission(scope: IntegrationScope): string | undefined {
    if (scope.providerSurface !== 'meta-lead-forms' || scope.accountId !== scope.pageId ||
        !/^[1-9]\d{0,19}$/u.test(scope.pageId) || !scope.target || Object.keys(scope.target).join() !== 'formId') return undefined;
    const formId = /^fixture-([1-9]\d{0,19})$/u.exec(scope.target.formId)?.[1];
    return formId ? 'leadads.form:' + formId + '.read' : undefined;
}

function isValidIsoDay(value: unknown): value is string {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/u.test(value)) return false;
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) && new Date(parsed).toISOString().slice(0, 10) === value;
}

export function managedFixtureReadRule(scope: IntegrationScope) {
    const form = metaLeadFormPermission(scope);
    if (form) return { provider: 'meta-page', permission: form } as const;
    if ((scope.providerSurface === 'google-ads' || scope.providerSurface === 'google-ads-ad-groups') &&
        /^\d{10}$/u.test(scope.accountId) &&
        (scope.providerSurface === 'google-ads'
            ? Boolean(scope.target?.campaignId && /^fixture-[1-9]\d{0,19}$/u.test(scope.target.campaignId))
            : Boolean(scope.target?.campaignId && scope.target?.adGroupId && /^fixture-[1-9]\d{0,19}$/u.test(scope.target.campaignId) && /^fixture-[1-9]\d{0,19}$/u.test(scope.target.adGroupId)))) {
        return { provider: 'google-ads', permission: 'ads.reporting.read' } as const;
    }
    if (scope.providerSurface === 'meta-ads' &&
        /^act_[1-9]\d{0,19}$/u.test(scope.accountId) &&
        scope.accountId === scope.pageId &&
        Boolean(scope.target?.campaignId && /^fixture-[1-9]\d{0,19}$/u.test(scope.target.campaignId))) {
        return { provider: 'meta-ads', permission: 'ads_read' } as const;
    }
    if (scope.providerSurface === 'tiktok-marketing' &&
        scope.accountId === scope.pageId &&
        /^\d{1,24}$/u.test(scope.accountId) &&
        scope.target !== undefined) {
        const targetKeys = Object.keys(scope.target).sort().join(',');
        const validCampaign = typeof scope.target.campaignId === 'string' && /^fixture-[1-9]\d{0,19}$/u.test(scope.target.campaignId);
        const validDate = targetKeys === 'campaignId' || (targetKeys === 'campaignId,reportDate' && isValidIsoDay(scope.target.reportDate));
        if (validCampaign && validDate) return { provider: 'tiktok-ads', permission: 'ads.reporting.read' } as const;
    }
    if (scope.accountId !== scope.pageId || !scope.target?.conversationId) return undefined;
    if (scope.providerSurface === 'pancake-conversations' && scope.target.pageId === scope.accountId) {
        return { provider: 'pancake', permission: 'messages.read' } as const;
    }
    if (scope.providerSurface === 'meta-page-message-history' && matchesApiFixtureTarget(scope.providerSurface, scope.target)) {
        return { provider: 'meta-page', permission: 'pages_messaging' } as const;
    }
    return undefined;
}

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
    nativeObservationSummary?: { readonly firstSeen: number; readonly seenBefore: number };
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
    append(enrollment: Enrollment, upload: Upload, fingerprint: string, credentialFence?: ProviderReadCredentialFence,
        legacyPancakeWebhookFingerprint?: string): Promise<ReceiptAck>;
    assertHybridActive?(enrollment: Enrollment): Promise<AuthContext | void>;
    readHybrid?(enrollment: Enrollment, acrossConnection?: boolean): Promise<readonly (Upload & {readonly receiptId?: string; readonly fingerprint?: string})[]>;
    findHybridCapture?(enrollment: Enrollment, captureId: string): Promise<(Upload & {readonly receiptId: string; readonly fingerprint: string}) | undefined>;
    assertPancakeSourceActive?(enrollment: Enrollment): Promise<AuthContext>;
    readPancakeMessageSightings?(enrollment: Enrollment, technicalOnly?: boolean): Promise<BoundedPancakeMessageSightings>;
    readPancakeTechnicalReceipt?(enrollment: Enrollment,
        ref: PancakeTechnicalReceiptReference): Promise<PancakeTechnicalReceipt | undefined>;
    readMetaLeadQualification?(enrollment: Enrollment, formId: string, leadId: string): Promise<MetaLeadQualificationObservation | undefined>;
    listMetaLeadQualifications?(enrollment: Enrollment, formId: string): Promise<readonly MetaLeadQualificationListItem[]>;
    readMessengerReceipts?(enrollment: Enrollment, messageId?: string): Promise<readonly MessengerReceipt[]>;
}
