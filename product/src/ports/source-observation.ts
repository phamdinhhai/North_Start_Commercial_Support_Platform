import type { AuthContext } from './auth';
import type { CommercialEnvelope } from '../domain/envelope/envelope';

/** ADR-005/007: synthetic fixtures and authorized live read-only observations; never a verified provider attestation. */
export type SourceProvider = 'pancake' | 'meta-page' | 'zalo-oa' | 'zalo-personal' | 'google-ads' | 'tiktok-ads' | 'meta-ads' | 'hubspot';
export type SourceRoute =
  | 'pancake-synthetic' | 'meta-page-synthetic' | 'zalo-oa-synthetic' | 'zalo-personal-synthetic'
  | 'google-ads-synthetic' | 'tiktok-ads-synthetic' | 'meta-ads-synthetic' | 'hubspot-synthetic'
  | 'google-ads-reporting' | 'tiktok-ads-reporting' | 'meta-ads-reporting'
  | 'google-ads-live' | 'tiktok-ads-live' | 'meta-ads-live'
  | 'pancake-page-api' | 'pancake-pos-api' | 'meta-page-api' | 'zalo-oa-api' | 'zalo-personal-companion'
  | 'hubspot-private-app' | 'hubspot-oauth';
/** Live connection classification only; this does not authorize conversation intake. */
export const LIVE_SOURCE_CONNECTION_ROUTES: ReadonlySet<SourceRoute> = new Set<SourceRoute>([
  'google-ads-live', 'tiktok-ads-live', 'meta-ads-live',
  'pancake-page-api', 'pancake-pos-api', 'meta-page-api', 'zalo-oa-api',
  'zalo-personal-companion', 'hubspot-private-app', 'hubspot-oauth',
]);
/** Dedicated Ads reporting routes use the synthetic Ads admission contract. */
export const SYNTHETIC_SOURCE_CONNECTION_ROUTES: ReadonlySet<SourceRoute> = new Set<SourceRoute>([
  'pancake-synthetic', 'meta-page-synthetic', 'zalo-oa-synthetic', 'zalo-personal-synthetic',
  'google-ads-synthetic', 'tiktok-ads-synthetic', 'meta-ads-synthetic', 'hubspot-synthetic',
  'google-ads-reporting', 'tiktok-ads-reporting', 'meta-ads-reporting',
]);
export const isSyntheticSourceRoute = (route: unknown): boolean => SYNTHETIC_SOURCE_CONNECTION_ROUTES.has(route as SourceRoute);

const SOURCE_ROUTE_PROVIDERS: Readonly<Record<SourceRoute, SourceProvider>> = {
  'pancake-synthetic': 'pancake', 'pancake-page-api': 'pancake', 'pancake-pos-api': 'pancake',
  'meta-page-synthetic': 'meta-page', 'meta-page-api': 'meta-page',
  'zalo-oa-synthetic': 'zalo-oa', 'zalo-oa-api': 'zalo-oa',
  'zalo-personal-synthetic': 'zalo-personal', 'zalo-personal-companion': 'zalo-personal',
  'hubspot-synthetic': 'hubspot', 'hubspot-private-app': 'hubspot', 'hubspot-oauth': 'hubspot',
  'google-ads-synthetic': 'google-ads', 'google-ads-reporting': 'google-ads', 'google-ads-live': 'google-ads',
  'tiktok-ads-synthetic': 'tiktok-ads', 'tiktok-ads-reporting': 'tiktok-ads', 'tiktok-ads-live': 'tiktok-ads',
  'meta-ads-synthetic': 'meta-ads', 'meta-ads-reporting': 'meta-ads', 'meta-ads-live': 'meta-ads',
};

export function classifySourceConnection(provider: unknown, route: unknown): SourceConnectionHealth | null {
  if (typeof route !== 'string' || !Object.hasOwn(SOURCE_ROUTE_PROVIDERS, route)
    || SOURCE_ROUTE_PROVIDERS[route as SourceRoute] !== provider) return null;
  if (LIVE_SOURCE_CONNECTION_ROUTES.has(route as SourceRoute)) return 'LIVE_READ_ONLY';
  return isSyntheticSourceRoute(route) ? 'SYNTHETIC_ONLY' : null;
}

const SYNTHETIC_CONVERSATION_ROUTES: ReadonlySet<SourceRoute> = new Set([
  'pancake-synthetic', 'meta-page-synthetic', 'zalo-oa-synthetic', 'zalo-personal-synthetic',
]);
const LIVE_CONVERSATION_ROUTES: ReadonlySet<SourceRoute> = new Set([
  'pancake-page-api', 'meta-page-api', 'zalo-oa-api', 'zalo-personal-companion',
]);
export const isSyntheticConversationRoute = (route: unknown): boolean => SYNTHETIC_CONVERSATION_ROUTES.has(route as SourceRoute);
export const isLiveConversationRoute = (route: unknown): boolean => LIVE_CONVERSATION_ROUTES.has(route as SourceRoute);

export type SourceAuthority = 'synthetic_fixture' | 'authorized_live_api';
export type SourceConnectionHealth = 'SYNTHETIC_ONLY' | 'LIVE_READ_ONLY';
export type SourceNativeSystem = 'meta' | 'pancake' | 'zalo-oa' | 'zalo-personal';
export interface SourceObservation {
  readonly schemaVersion: 1;
  readonly provider: SourceProvider;
  readonly route: SourceRoute;
  /** Transport page/account binding; native original identity can refer to a different page namespace. */
  readonly accountId: string;
  readonly synthetic: boolean;
  readonly sourceAuthority: SourceAuthority;
  readonly completeness: 'UNKNOWN' | 'partial';
  readonly verification: 'UNVERIFIED';
  readonly receiptId: string;
  readonly native: {
    readonly system: SourceNativeSystem | null;
    readonly pageId: string | null;
    readonly conversationId: string | null;
    readonly messageId: string | null;
    readonly eventId: string | null;
    readonly revision: string | null;
  };
  readonly observedAt: string;
  readonly occurredAt: string | null;
  readonly lifecycle: 'upsert-observed' | 'deletion-labelled';
  readonly displayName: string;
  readonly rawPayload: {
    readonly utterance: string;
    readonly speaker: 'customer' | 'staff' | 'unknown';
    readonly original: Record<string, unknown>;
  };
}
export interface SourceConnection {
  readonly id: string;
  readonly workspaceId: string;
  readonly provider: SourceProvider;
  readonly route: SourceRoute;
  readonly pageId: string;
  readonly pageName?: string | null;
  readonly pagePlatform?: string | null;
  readonly pageAvatarUrl?: string | null;
  readonly status: 'active' | 'revoked';
  readonly health: SourceConnectionHealth;
  /** Local persistence receipts only; never a provider cursor or successful sync. */
  readonly delivery?: { readonly receiptCount: number; readonly quarantineCount: number; readonly lastReceiptAt: string | null };
}
export interface CreateSourceConnectionInput {
  readonly provider: SourceProvider;
  readonly route: SourceRoute;
  readonly pageId: string;
  readonly pageName?: string | null;
  readonly pagePlatform?: string | null;
  readonly pageAvatarUrl?: string | null;
}
export interface SourceConnectionMetadataUpdate {
  readonly pageName?: string | null;
  readonly pagePlatform?: string | null;
  readonly pageAvatarUrl?: string | null;
}
export interface SourceReceipt {
  readonly receiptId: string;
  readonly connectionId: string;
  readonly leadId: string | null;
  readonly envelopeId: string | null;
  readonly disposition: 'stored' | 'receipt_duplicate' | 'object_aligned' | 'distinct_event' | 'conversation_only' | 'unknown';
  readonly quarantineReason: 'UNKNOWN_NATIVE_ID' | null;
  readonly verification: 'UNVERIFIED';
  readonly completeness: 'UNKNOWN';
}
export interface SourceEvidence {
  readonly receipt: SourceReceipt;
  readonly observation: Omit<SourceObservation, 'rawPayload'>;
  readonly envelope: CommercialEnvelope;
}
export interface SourceEvidencePageOptions { readonly limit?: number; readonly cursor?: string }
export interface SourceEvidencePage { readonly items: readonly SourceEvidence[]; readonly nextCursor: string | null }
export interface SourceConversationAttachment {
  readonly id: string | null;
  readonly kind: 'image' | 'video' | 'audio' | 'file' | 'sticker' | 'template' | 'system_message' | 'reaction' | 'ad_click' | 'ad_referral' | 'replied_message' | 'embed_video' | 'link' | 'address' | 'unknown';
  readonly url: string | null;
  readonly previewUrl: string | null;
  readonly mimeType: string | null;
  readonly fileName: string | null;
  readonly sizeBytes: number | null;
  readonly width: number | null;
  readonly height: number | null;
  readonly stickerId: string | null;
  readonly title?: string | null;
  readonly description?: string | null;
  readonly message?: string | null;
  readonly link?: string | null;
  readonly emoji?: string | null;
  readonly adId?: string | null;
  readonly embedUrl?: string | null;
  readonly clickFrom?: string | null;
  readonly contentType?: string | null;
  readonly senderName?: string | null;
  readonly buttons?: readonly Readonly<Record<string, unknown>>[];
  readonly assetState: 'reference_only' | 'unavailable' | 'expired' | 'unsupported';
}
export interface SourceConversationReferral {
  readonly adId: string | null;
  readonly postId: string | null;
  readonly source: string | null;
  readonly ref: string | null;
  readonly ctwaClid: string | null;
}
export interface SourceConversationTagDetail {
  readonly id?: string;
  readonly text: string;
  readonly color?: string;
}
export type SourceActivityTimeSource = 'source_message_time' | 'conversation_updated_at' | 'ingested_at';
export interface SourceConversationMessage {
  readonly messageId: string | null;
  readonly conversationId: string;
  readonly pageId: string | null;
  readonly observedAt: string;
  readonly occurredAt?: string | null;
  readonly ingestedAt?: string;
  readonly timeSource?: SourceActivityTimeSource;
  readonly utterance: string | null;
  readonly speaker: string;
  readonly receiptId: string;
  readonly senderId?: string | null;
  readonly senderName?: string | null;
  readonly adminId?: string | null;
  readonly adminName?: string | null;
  readonly isAutomated?: boolean;
  readonly aiGenerated?: boolean;
  readonly isRemoved?: boolean;
  readonly removedBy?: string | null;
  readonly replyToMessageId?: string | null;
  readonly contentType?: 'text' | 'attachment' | 'mixed' | 'sticker' | 'deleted' | 'empty';
  readonly attachments?: readonly SourceConversationAttachment[];
  readonly hadHtml?: boolean;
  readonly verification: 'UNVERIFIED';
  readonly completeness: 'UNKNOWN';
}
export interface SourceConversationLead { readonly leadId: string; readonly displayName: string; readonly status: string }
export interface SourceConversation {
  readonly canonicalId: string;
  readonly conversationId: string;
  readonly connectionId: string;
  readonly pageId: string | null;
  readonly pageName?: string | null;
  readonly pagePlatform?: string | null;
  readonly pageAvatarUrl?: string | null;
  readonly threadType?: string | null;
  readonly provider: SourceProvider | null;
  readonly displayName?: string | null;
  readonly channel?: string | null;
  readonly seen?: boolean | null;
  readonly messageCount?: number | null;
  readonly hasPhone?: boolean | null;
  readonly tags?: readonly string[];
  readonly tagsDetailed?: readonly SourceConversationTagDetail[];
  readonly currentAssignUsers?: readonly Readonly<Record<string, unknown>>[];
  readonly customerAvatarUrl?: string | null;
  readonly customerProfile?: Readonly<Record<string, unknown>> | null;
  readonly crmCustomerId?: string | null;
  readonly referral?: SourceConversationReferral | null;
  readonly lastActivityAt?: string | null;
  readonly lastActivityTimeSource?: SourceActivityTimeSource;
  readonly historicalLeadAmplificationCount?: number;
  readonly messages: readonly SourceConversationMessage[];
  readonly associatedLeads?: readonly SourceConversationLead[];
  readonly associationState?: 'known' | 'none' | 'partial';
  readonly messageHistoryLimit?: number;
  readonly messageHistoryTruncated?: boolean;
  readonly completeness: 'UNKNOWN';
  readonly verification: 'UNVERIFIED';
}
export interface SourceConversationPage { readonly items: readonly SourceConversation[]; readonly nextCursor: string | null }
export type PancakeInboxConnector = 'pancake-page-token-api' | 'pancake-remote-mcp';
export interface SourceConversationQuery extends SourceEvidencePageOptions {
  readonly conversationId?: string;
  readonly pageId?: string;
  readonly connectionId?: string;
  readonly provider?: SourceProvider;
  readonly actorRole?: AuthContext['role'];
  readonly scopedPancakeConnectors?: readonly PancakeInboxConnector[];
}
export interface SourceIntegrationStore {
  getConnection?(workspaceId: string, id: string): Promise<SourceConnection | null>;
  evidencePage?(workspaceId: string, leadId: string, actorId: string, options?: SourceEvidencePageOptions): Promise<SourceEvidencePage>;
  conversationPage?(workspaceId: string, actorId: string, options?: SourceConversationQuery): Promise<SourceConversationPage>;
  hasScopedPancakeInbox?(workspaceId: string, connectors: readonly PancakeInboxConnector[]): Promise<boolean>;
  hasRetainedPancakeInbox?(workspaceId: string, connectors: readonly PancakeInboxConnector[]): Promise<boolean>;
  recordConversationContextAccess?(ctx: AuthContext, scope: Pick<SourceConversation, 'conversationId' | 'connectionId' | 'pageId' | 'provider'>, count: number): Promise<void>;
  createConnection(ctx: AuthContext, input: CreateSourceConnectionInput): Promise<SourceConnection>;
  updateConnectionMetadata?(ctx: AuthContext, id: string, meta: SourceConnectionMetadataUpdate): Promise<SourceConnection | null>;
  revokeConnection(ctx: AuthContext, id: string): Promise<SourceConnection>;
  listConnections(workspaceId: string): Promise<readonly SourceConnection[]>;
  intake(ctx: AuthContext, connectionId: string, observation: SourceObservation, options?: { readonly claimResponsibility: boolean; readonly retainWithoutLead?: boolean }): Promise<SourceReceipt>;
  evidence(workspaceId: string, leadId: string, actorId: string): Promise<readonly SourceEvidence[]>;
}
export class SourceIntegrationError extends Error {
  constructor(readonly code: string, readonly status: number) { super(code); }
}
export const SOURCE_INTEGRATION_SERVICE = Symbol('SOURCE_INTEGRATION_SERVICE');
