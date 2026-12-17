import type { AuthContext } from '../../ports/auth';

export type AdaptiveRouteFamily =
  | 'official_rest_sdk_mcp'
  | 'provider_webhook_push'
  | 'official_event_stream_ws'
  | 'native_bulk_scheduled_export'
  | 'browser_assisted_export'
  | 'managed_oss_elt'
  | 'provider_downstream_destination'
  | 'manual_controlled_import';

export type AdaptiveAcquisitionMode =
  | 'ongoing_events'
  | 'on_demand_enrichment'
  | 'reconciliation'
  | 'backfill'
  | 'manual_import';

export type AdaptiveQualificationState =
  | 'QUALIFIED_OFFLINE'
  | 'QUALIFIED_LIVE'
  | 'RESEARCH_ONLY'
  | 'COMPARATIVE_NOT_ACTIVATED'
  | 'UNSUPPORTED'
  | 'SUSPENDED'
  | 'DENIED'
  | 'EXPIRED';

export interface AdaptiveRouteDescriptor {
  readonly routeId: string;
  readonly workspaceId: string;
  readonly provider: 'pancake' | 'meta-ads' | 'tiktok-ads' | 'google-ads';
  readonly accountOrResource: string;
  readonly objectType: 'conversation_message' | 'ads_reporting_observation' | 'lead_form_submission' | 'pos_order' | 'media_asset';
  readonly routeFamily: AdaptiveRouteFamily;
  readonly acquisitionModes: readonly AdaptiveAcquisitionMode[];
  readonly fieldCoverage: readonly string[];
  readonly allowedScope: readonly string[];
  readonly qualificationState: AdaptiveQualificationState;
  readonly freshnessTargetMinutes: number | null;
  readonly retentionPolicy: string;
  readonly costEstimate: 'zero_native' | 'low_api_quota' | 'medium_compute' | 'paid_external_gated';
  readonly rateLimitBehavior: string;
  readonly replaySupport: string;
  /** Lower number = higher authority precedence during conflict resolution (1 = highest). */
  readonly authorityPrecedence: number;
  readonly lastSuccessAt: string | null;
  readonly lastFailureReason: string | null;
  readonly unavailableReason: string | null;
  /** Enforces ADR-009 metadata-only privacy on browser/companion routes. */
  readonly contentPrivacyBoundary: 'full_authorized_content' | 'metadata_only_adr009' | 'none';
}

export class AdaptiveAcquisitionError extends Error {
  constructor(readonly code: string, readonly status: number, message?: string) {
    super(message ? `${code}: ${message}` : code);
    this.name = 'AdaptiveAcquisitionError';
  }
}

export function requireAdaptiveActor(actor: AuthContext | null): AuthContext {
  if (!actor?.workspaceId?.trim() || !actor.userId?.trim()) {
    throw new AdaptiveAcquisitionError('UNAUTHORIZED', 401, 'Authenticated context required');
  }
  if (actor.isDemo) {
    throw new AdaptiveAcquisitionError('FORBIDDEN', 403, 'Demo actor cannot access adaptive acquisition control plane');
  }
  return actor;
}

/**
 * §5 Shared Adaptive Acquisition Route Registry.
 * Stores workspace-scoped, per-resource, per-object route descriptors with explicit
 * qualification states, field coverage, scope, authority precedence, and health telemetry.
 */
export class AdaptiveRouteRegistry {
  private readonly routes = new Map<string, AdaptiveRouteDescriptor>();

  constructor(private readonly now: () => Date = () => new Date()) {}

  private key(workspaceId: string, routeId: string): string {
    return `${workspaceId}\0${routeId}`;
  }

  register(actor: AuthContext | null, descriptor: Omit<AdaptiveRouteDescriptor, 'workspaceId'>): AdaptiveRouteDescriptor {
    const auth = requireAdaptiveActor(actor);
    if (auth.role !== 'admin' && auth.role !== 'manager') {
      throw new AdaptiveAcquisitionError('FORBIDDEN', 403, 'Only admin or manager may register acquisition routes');
    }
    if (!descriptor.routeId.trim() || !descriptor.accountOrResource.trim()) {
      throw new AdaptiveAcquisitionError('INPUT_INVALID', 400, 'routeId and accountOrResource are required');
    }
    if (descriptor.routeFamily === 'browser_assisted_export' && descriptor.contentPrivacyBoundary === 'full_authorized_content') {
      throw new AdaptiveAcquisitionError(
        'ADR009_CONTENT_CAPTURE_FORBIDDEN',
        403,
        'Browser companion routes are metadata-only or approved official export under ADR-009',
      );
    }
    const frozen: AdaptiveRouteDescriptor = Object.freeze({
      ...descriptor,
      workspaceId: auth.workspaceId,
      acquisitionModes: Object.freeze([...descriptor.acquisitionModes]),
      fieldCoverage: Object.freeze([...descriptor.fieldCoverage]),
      allowedScope: Object.freeze([...descriptor.allowedScope]),
    });
    this.routes.set(this.key(auth.workspaceId, frozen.routeId), frozen);
    return frozen;
  }

  list(
    actor: AuthContext | null,
    filter: {
      readonly provider?: AdaptiveRouteDescriptor['provider'];
      readonly objectType?: AdaptiveRouteDescriptor['objectType'];
      readonly accountOrResource?: string;
    } = {},
  ): readonly AdaptiveRouteDescriptor[] {
    const auth = requireAdaptiveActor(actor);
    const out: AdaptiveRouteDescriptor[] = [];
    for (const r of this.routes.values()) {
      if (r.workspaceId !== auth.workspaceId) continue;
      if (filter.provider && r.provider !== filter.provider) continue;
      if (filter.objectType && r.objectType !== filter.objectType) continue;
      if (filter.accountOrResource && r.accountOrResource !== filter.accountOrResource) continue;
      out.push(r);
    }
    return Object.freeze(out.sort((a, b) => a.authorityPrecedence - b.authorityPrecedence || a.routeId.localeCompare(b.routeId)));
  }

  get(actor: AuthContext | null, routeId: string): AdaptiveRouteDescriptor {
    const auth = requireAdaptiveActor(actor);
    const found = this.routes.get(this.key(auth.workspaceId, routeId));
    if (!found) throw new AdaptiveAcquisitionError('ROUTE_NOT_FOUND', 404, `Route not found in workspace: ${routeId}`);
    return found;
  }

  recordOutcome(
    actor: AuthContext | null,
    routeId: string,
    outcome: {
      readonly ok: boolean;
      readonly failureReason?: string | null;
      readonly nextQualificationState?: AdaptiveQualificationState;
    },
  ): AdaptiveRouteDescriptor {
    const auth = requireAdaptiveActor(actor);
    if (auth.role !== 'admin' && auth.role !== 'manager') {
      throw new AdaptiveAcquisitionError('FORBIDDEN', 403, 'Only admin or manager may update route state');
    }
    const existing = this.get(auth, routeId);
    const ts = this.now().toISOString();
    const updated: AdaptiveRouteDescriptor = Object.freeze({
      ...existing,
      qualificationState: outcome.nextQualificationState ?? existing.qualificationState,
      lastSuccessAt: outcome.ok ? ts : existing.lastSuccessAt,
      lastFailureReason: outcome.ok ? null : (outcome.failureReason ?? 'UNKNOWN_FAILURE'),
      unavailableReason:
        outcome.nextQualificationState === 'EXPIRED'
          ? 'Credentials or grant expired; reauthorization required'
          : outcome.nextQualificationState === 'DENIED'
            ? 'Provider or workspace policy denied route'
            : existing.unavailableReason,
    });
    this.routes.set(this.key(auth.workspaceId, routeId), updated);
    return updated;
  }

  /** Seeds canonical default descriptors for Pancake, Meta Ads, and TikTok Ads (offline-qualified & research-bounded). */
  seedCanonicalCatalog(
    actor: AuthContext | null,
    resources: { readonly pancakePageId?: string; readonly metaAccountId?: string; readonly tiktokAdvertiserId?: string },
  ): readonly AdaptiveRouteDescriptor[] {
    const seeded: AdaptiveRouteDescriptor[] = [];
    if (resources.pancakePageId) {
      seeded.push(
        this.register(actor, {
          routeId: `pancake-webhook:${resources.pancakePageId}`,
          provider: 'pancake', accountOrResource: resources.pancakePageId, objectType: 'conversation_message',
          routeFamily: 'provider_webhook_push', acquisitionModes: ['ongoing_events'],
          fieldCoverage: ['conversationId', 'messageId', 'occurredAt', 'lifecycle', 'channel', 'attachmentPresence'],
          allowedScope: ['messages.read', 'webhook.receive'], qualificationState: 'QUALIFIED_OFFLINE',
          freshnessTargetMinutes: 1, retentionPolicy: 'immutable_receipt_365d', costEstimate: 'zero_native',
          rateLimitBehavior: '30s_ack_after_persist_provider_retry_10m_30m', replaySupport: 'rest_gap_reconciliation',
          authorityPrecedence: 2, lastSuccessAt: null, lastFailureReason: null, unavailableReason: null,
          contentPrivacyBoundary: 'full_authorized_content',
        }),
        this.register(actor, {
          routeId: `pancake-rest:${resources.pancakePageId}`,
          provider: 'pancake', accountOrResource: resources.pancakePageId, objectType: 'conversation_message',
          routeFamily: 'official_rest_sdk_mcp', acquisitionModes: ['backfill', 'on_demand_enrichment', 'reconciliation'],
          fieldCoverage: ['conversationId', 'messageId', 'occurredAt', 'sanitizedText', 'attachments', 'displayName', 'tags', 'referral', 'avatarUrl'],
          allowedScope: ['messages.read', 'conversations.read'], qualificationState: 'QUALIFIED_OFFLINE',
          freshnessTargetMinutes: 15, retentionPolicy: 'immutable_receipt_365d', costEstimate: 'low_api_quota',
          rateLimitBehavior: 'http_429_exponential_backoff_bounded_pages', replaySupport: 'cursor_current_count_and_last_conversation_id',
          authorityPrecedence: 1, lastSuccessAt: null, lastFailureReason: null, unavailableReason: null,
          contentPrivacyBoundary: 'full_authorized_content',
        }),
        this.register(actor, {
          routeId: `pancake-ws-private:${resources.pancakePageId}`,
          provider: 'pancake', accountOrResource: resources.pancakePageId, objectType: 'conversation_message',
          routeFamily: 'official_event_stream_ws', acquisitionModes: [],
          fieldCoverage: ['metadata_only_research'], allowedScope: [], qualificationState: 'RESEARCH_ONLY',
          freshnessTargetMinutes: null, retentionPolicy: 'ephemeral_research_only', costEstimate: 'zero_native',
          rateLimitBehavior: 'unverified_private_phoenix_socket', replaySupport: 'none_verified',
          authorityPrecedence: 99, lastSuccessAt: null, lastFailureReason: null,
          unavailableReason: 'Private Phoenix WebSocket is research-only (10,301 dropped frames, no replay proof).',
          contentPrivacyBoundary: 'metadata_only_adr009',
        }),
      );
    }
    if (resources.metaAccountId) {
      seeded.push(
        this.register(actor, {
          routeId: `meta-rest:${resources.metaAccountId}`,
          provider: 'meta-ads', accountOrResource: resources.metaAccountId, objectType: 'ads_reporting_observation',
          routeFamily: 'official_rest_sdk_mcp', acquisitionModes: ['backfill', 'ongoing_events', 'on_demand_enrichment', 'reconciliation'],
          fieldCoverage: ['campaignId', 'campaignName', 'status', 'objective', 'spend', 'impressions', 'clicks', 'actions', 'action_values'],
          allowedScope: ['ads_read'], qualificationState: 'QUALIFIED_OFFLINE',
          freshnessTargetMinutes: 60, retentionPolicy: 'immutable_observation_730d', costEstimate: 'low_api_quota',
          rateLimitBehavior: 'bounded_paging_next_rate_limit_429', replaySupport: 'incremental_lookback_revision',
          authorityPrecedence: 1, lastSuccessAt: null, lastFailureReason: null, unavailableReason: null,
          contentPrivacyBoundary: 'full_authorized_content',
        }),
        this.register(actor, {
          routeId: `meta-csv:${resources.metaAccountId}`,
          provider: 'meta-ads', accountOrResource: resources.metaAccountId, objectType: 'ads_reporting_observation',
          routeFamily: 'native_bulk_scheduled_export', acquisitionModes: ['reconciliation', 'manual_import'],
          fieldCoverage: ['campaignId', 'campaignName', 'spend', 'impressions', 'clicks', 'conversions'],
          allowedScope: ['ads_export.import'], qualificationState: 'QUALIFIED_OFFLINE',
          freshnessTargetMinutes: 1440, retentionPolicy: 'checksum_audited_730d', costEstimate: 'zero_native',
          rateLimitBehavior: 'operator_export_batch', replaySupport: 'checksum_idempotent',
          authorityPrecedence: 2, lastSuccessAt: null, lastFailureReason: null, unavailableReason: null,
          contentPrivacyBoundary: 'full_authorized_content',
        }),
      );
    }
    if (resources.tiktokAdvertiserId) {
      seeded.push(
        this.register(actor, {
          routeId: `tiktok-rest:${resources.tiktokAdvertiserId}`,
          provider: 'tiktok-ads', accountOrResource: resources.tiktokAdvertiserId, objectType: 'ads_reporting_observation',
          routeFamily: 'official_rest_sdk_mcp', acquisitionModes: ['backfill', 'ongoing_events', 'on_demand_enrichment', 'reconciliation'],
          fieldCoverage: ['campaignId', 'campaignName', 'campaignType', 'spend', 'impressions', 'clicks', 'video_watched_2s', 'video_watched_6s', 'conversion'],
          allowedScope: ['campaign.read', 'report.read'], qualificationState: 'QUALIFIED_OFFLINE',
          freshnessTargetMinutes: 60, retentionPolicy: 'immutable_observation_730d', costEstimate: 'low_api_quota',
          rateLimitBehavior: '30d_chunks_retry_40100_40133', replaySupport: 'partitioned_30d_requeue',
          authorityPrecedence: 1, lastSuccessAt: null, lastFailureReason: null, unavailableReason: null,
          contentPrivacyBoundary: 'full_authorized_content',
        }),
        this.register(actor, {
          routeId: `tiktok-csv:${resources.tiktokAdvertiserId}`,
          provider: 'tiktok-ads', accountOrResource: resources.tiktokAdvertiserId, objectType: 'ads_reporting_observation',
          routeFamily: 'native_bulk_scheduled_export', acquisitionModes: ['reconciliation', 'manual_import'],
          fieldCoverage: ['campaignId', 'campaignName', 'spend', 'impressions', 'clicks', 'conversion'],
          allowedScope: ['ads_export.import'], qualificationState: 'QUALIFIED_OFFLINE',
          freshnessTargetMinutes: 1440, retentionPolicy: 'checksum_audited_730d', costEstimate: 'zero_native',
          rateLimitBehavior: 'operator_authenticated_download', replaySupport: 'checksum_idempotent',
          authorityPrecedence: 2, lastSuccessAt: null, lastFailureReason: null, unavailableReason: null,
          contentPrivacyBoundary: 'full_authorized_content',
        }),
      );
    }
    return seeded;
  }
}
