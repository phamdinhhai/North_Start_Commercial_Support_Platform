import type { AuthContext } from './auth';

export const CONVERSATION_MESSAGE_PAGE_READER = Symbol('CONVERSATION_MESSAGE_PAGE_READER');
export const CUSTOMER_TIMELINE_STORE = Symbol('CUSTOMER_TIMELINE_STORE');
export const ADS_CREATIVE_INTELLIGENCE_READER = Symbol('ADS_CREATIVE_INTELLIGENCE_READER');
export const CHANNEL_PERFORMANCE_READER = Symbol('CHANNEL_PERFORMANCE_READER');
export const DURABLE_MEMORY_STORE = Symbol('DURABLE_MEMORY_STORE');

export interface PaginatedConversationMessageItem {
  readonly receiptId: string;
  readonly messageId: string | null;
  readonly conversationId: string;
  readonly pageId: string | null;
  readonly observedAt: string;
  readonly occurredAt?: string | null;
  readonly ingestedAt: string;
  readonly timeSource: 'source_message_time' | 'conversation_updated_at' | 'ingested_at';
  readonly utterance: string | null;
  readonly speaker: string;
  readonly senderId?: string | null;
  readonly senderName?: string | null;
  readonly adminId?: string | null;
  readonly adminName?: string | null;
  readonly isAutomated?: boolean;
  readonly aiGenerated?: boolean;
  readonly isRemoved?: boolean;
  readonly removedBy?: string | null;
  readonly replyToMessageId?: string | null;
  readonly contentType?: string;
  readonly attachments?: readonly Record<string, unknown>[];
  readonly hadHtml?: boolean;
}

export interface ConversationMessagePageResult {
  readonly conversationId: string;
  readonly items: readonly PaginatedConversationMessageItem[];
  readonly hasMoreOlder: boolean;
  readonly nextBeforeTime: string | null;
  readonly totalLoaded: number;
}

export interface ConversationMessagePageReaderPort {
  listMessages(
    actor: AuthContext,
    input: {
      readonly conversationId: string;
      readonly connectionId?: string;
      readonly pageId?: string;
      readonly beforeTime?: string;
      readonly search?: string;
      readonly limit?: number;
    },
  ): Promise<ConversationMessagePageResult>;
}

export interface CustomerNoteView {
  readonly id: string;
  readonly customerId: string;
  readonly body: string;
  readonly authorUserId: string;
  readonly createdAt: string;
}

export interface CustomerTagView {
  readonly customerId: string;
  readonly tagKey: string;
  readonly tagLabel: string;
  readonly createdBy: string;
  readonly createdAt: string;
}

export interface CustomerAdTouchpointView {
  readonly touchpointId: string;
  readonly adId: string | null;
  readonly postId: string | null;
  readonly adName: string | null;
  readonly adGroupName: string | null;
  readonly campaignId: string | null;
  readonly campaignName: string | null;
  readonly platform: string;
  readonly conversationId: string | null;
  readonly pageName: string | null;
  readonly occurredAt: string | null;
  readonly embedUrl: string | null;
  readonly source: 'chat_ad_click' | 'conversation_referral' | 'customer_profile';
}

export interface CustomerTimelineEventView {
  readonly eventId: string;
  readonly kind: 'ad_click' | 'message_in' | 'message_out';
  readonly occurredAt: string;
  readonly timeSource: 'source_message_time' | 'ingested_at';
  readonly conversationId: string;
  readonly pageName: string | null;
  readonly pagePlatform: string | null;
  readonly actorLabel: string | null;
  readonly summary: string;
  readonly adId: string | null;
  readonly adName: string | null;
  readonly campaignName: string | null;
}

export interface CustomerTimelineView {
  readonly customerId: string;
  readonly notes: readonly CustomerNoteView[];
  readonly tags: readonly CustomerTagView[];
  readonly mediaAssets: readonly {
    readonly assetId: string;
    readonly domain: string;
    readonly mimeType: string | null;
    readonly state: string;
    readonly streamUrl: string;
    readonly sourceObjectRef: string;
  }[];
  readonly conversations: readonly {
    readonly conversationId: string;
    readonly pageId: string | null;
    readonly pageName?: string | null;
    readonly pagePlatform?: string | null;
    readonly lastActivityAt: string;
    readonly messageCount: number;
  }[];
  readonly adTouchpoints?: readonly CustomerAdTouchpointView[];
  readonly interactionEvents?: readonly CustomerTimelineEventView[];
}

export interface CustomerTimelineStorePort {
  getTimeline(actor: AuthContext, customerId: string): Promise<CustomerTimelineView>;
  addNote(actor: AuthContext, customerId: string, body: string): Promise<CustomerNoteView>;
  upsertTag(actor: AuthContext, customerId: string, tagKey: string, tagLabel: string): Promise<CustomerTagView>;
  removeTag(actor: AuthContext, customerId: string, tagKey: string): Promise<boolean>;
}

export interface CreativeIntelligenceItem {
  readonly creativeId: string;
  readonly provider: string;
  readonly accountOrResource: string;
  readonly title: string | null;
  readonly linkedAdIds: readonly string[];
  readonly assetAvailability: 'AVAILABLE' | 'REFERENCE_ONLY' | 'UNAVAILABLE';
  readonly assetUnavailableReason: string | null;
  readonly streamUrl: string | null;
  readonly spend: number | null;
  readonly currency: string | null;
  readonly impressions: number | null;
  readonly clicks: number | null;
  readonly videoP25: number | null;
  readonly videoP100: number | null;
  readonly thruplay: number | null;
  readonly referralsCount: number;
  readonly qualifiedLeadsCount: number;
  readonly wonLeadsCount: number;
}

export interface CreativeIntelligenceResponse {
  readonly items: readonly CreativeIntelligenceItem[];
  readonly causalAttributionClaimed: false;
  readonly disclosure: string;
}

export interface AdsCreativeIntelligenceReaderPort {
  listCreatives(actor: AuthContext, filters?: { readonly provider?: string; readonly accountOrResource?: string }): Promise<CreativeIntelligenceResponse>;
}

export interface ChannelPerformanceResponse {
  readonly pageStatistics: readonly {
    readonly canonicalKey: string;
    readonly pageId: string;
    readonly partitionDay: string | null;
    readonly metrics: Readonly<Record<string, string | number | boolean | null>>;
  }[];
  readonly staffPerformance: readonly {
    readonly canonicalKey: string;
    readonly pageId: string;
    readonly staffId: string | null;
    readonly partitionDay: string | null;
    readonly metrics: Readonly<Record<string, string | number | boolean | null>>;
  }[];
  readonly completeness: 'UNKNOWN';
}

export interface ChannelPerformanceReaderPort {
  readChannelPerformance(actor: AuthContext): Promise<ChannelPerformanceResponse>;
}

export type DurableMemoryTier = 'working' | 'conversational' | 'episodic' | 'semantic' | 'procedural' | 'user_org';
export type DurableMemoryFactKind = 'verified_fact' | 'model_hypothesis' | 'operator_preference';
export type DurableMemoryStatus = 'active' | 'stale' | 'conflicting' | 'revoked';

export interface DurableMemoryEntry {
  readonly id: string;
  readonly workspaceId: string;
  readonly tier: DurableMemoryTier;
  readonly scopeKind: string;
  readonly scopeId: string;
  readonly memoryKey: string;
  readonly factKind: DurableMemoryFactKind;
  readonly content: string;
  readonly provenance: Readonly<Record<string, unknown>>;
  readonly status: DurableMemoryStatus;
  readonly expiresAt: string | null;
  readonly createdBy: string;
  readonly revokedBy: string | null;
  readonly revokedAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface DurableMemoryStorePort {
  list(actor: AuthContext, filters?: { readonly tier?: DurableMemoryTier; readonly scopeKind?: string; readonly scopeId?: string; readonly includeRevoked?: boolean }): Promise<readonly DurableMemoryEntry[]>;
  upsert(actor: AuthContext, input: {
    readonly tier: DurableMemoryTier;
    readonly scopeKind: string;
    readonly scopeId: string;
    readonly memoryKey: string;
    readonly factKind: DurableMemoryFactKind;
    readonly content: string;
    readonly provenance?: Readonly<Record<string, unknown>>;
    readonly expiresAt?: string | null;
  }): Promise<{ readonly entry: DurableMemoryEntry; readonly conflictDetected: boolean }>;
  revoke(actor: AuthContext, memoryId: string): Promise<DurableMemoryEntry | null>;
}
