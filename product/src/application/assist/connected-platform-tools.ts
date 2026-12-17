import type { AuthContext } from '../../ports/auth';
import type { SourceConversation } from '../../ports/source-observation';
import {
  detectMissingDatePartitions,
  type AdaptiveExecutionMode,
  type AdaptivePolicyEngine,
  type RouteSelectionDecision,
} from '../acquisition/adaptive-policy-engine';
import { aggregateAdsObservationsByCampaign, type AdsCampaignAggregationResult, type AdsReportingObservationWithProvenance } from '../ads/ads-metric-registry';
import type { LeadFormIntakeRecord } from '../integration/lead-form-intake.service';
import type { MediaAssetService } from '../media/media-asset.service';

export interface ConnectedPlatformDataSources {
  readonly listConversations: (actor: AuthContext) => Promise<readonly SourceConversation[]>;
  readonly listAdsObservations: (actor: AuthContext) => Promise<readonly AdsReportingObservationWithProvenance[]>;
  readonly listLeadFormIntakes: (actor: AuthContext) => Promise<readonly LeadFormIntakeRecord[]>;
  readonly listConnectionHealth: (actor: AuthContext) => Promise<readonly ConnectedSourceHealthItem[]>;
  readonly searchCatalog: (actor: AuthContext, query: string) => Promise<readonly CatalogMatchItem[]>;
  readonly mediaAssets?: MediaAssetService;
  readonly adaptivePolicyEngine?: AdaptivePolicyEngine;
}

export interface ConnectedSourceHealthItem {
  readonly connectionId: string;
  readonly provider: string;
  readonly resourceId: string;
  readonly authStatus: 'valid' | 'expired' | 'revoked' | 'unknown';
  readonly coverageState: 'UNKNOWN' | 'BACKFILL_PARTIAL' | 'BOUNDARY_EXHAUSTED' | 'RECONCILED_WITHIN_SCOPE';
  readonly truncated: boolean;
  readonly lastSyncedAt: string | null;
  readonly stalenessHours: number | null;
  readonly writeState: 'WRITE_GATED';
}

export interface CatalogMatchItem {
  readonly sku: string;
  readonly name: string;
  readonly priceVnd: number;
  readonly imageSha256?: string | null;
}

export interface FollowUpQueueItem {
  readonly conversationId: string;
  readonly displayName: string;
  readonly primaryLeadId: string | null;
  readonly uniqueLeadCount: number;
  readonly lastMessageAt: string | null;
  readonly lastSpeaker: string;
  readonly requiresReply: boolean;
  readonly summary: string;
}

export interface CreativeAuditDraft {
  readonly campaignId: string;
  readonly campaignName: string | null;
  readonly provider: string;
  readonly observedFacts: readonly string[];
  readonly missingMetrics: readonly string[];
  readonly hypothesesForHumanTest: readonly string[];
  readonly draftOnly: true;
  readonly autoSendForbidden: true;
}

export interface MultimodalCatalogAssistResult {
  readonly status: 'GROUNDED_DRAFT' | 'ABSTAIN_INSUFFICIENT_EVIDENCE';
  readonly reason: string;
  readonly matchedCatalogItems: readonly CatalogMatchItem[];
  readonly assetProvenance: Readonly<Record<string, unknown>> | null;
  readonly draftOnly: true;
  readonly autoSendForbidden: true;
}

/**
 * §20 Connected Platform AI Tools & Workbench (draft-only, workspace-scoped, evidence-grounded).
 * Bridges Pancake conversations, Meta/TikTok Ads metric registry, Lead Form attribution,
 * MediaAssetService multimodal provenance, and source health diagnostics without mutating state.
 */
export class ConnectedPlatformAiWorkbench {
  constructor(private readonly sources: ConnectedPlatformDataSources) {}

  private requireAuth(actor: AuthContext | null): AuthContext {
    if (!actor?.workspaceId?.trim() || !actor.userId?.trim() || actor.isDemo) {
      throw new Error('UNAUTHORIZED_OR_DEMO_DENIED');
    }
    return actor;
  }

  /** §20 Task 2: Summarize follow-up queue across Pancake conversations without Lead amplification. */
  async buildFollowUpQueue(actor: AuthContext | null): Promise<{
    readonly items: readonly FollowUpQueueItem[];
    readonly totalConversations: number;
    readonly totalUniqueLeads: number;
    readonly draftOnly: true;
  }> {
    const auth = this.requireAuth(actor);
    const conversations = await this.sources.listConversations(auth);
    const items: FollowUpQueueItem[] = [];
    const seenLeads = new Set<string>();

    for (const conv of conversations) {
      const leadIds = [...new Set((conv.associatedLeads ?? []).map((l) => l.leadId))];
      for (const id of leadIds) seenLeads.add(id);
      const lastMsg = conv.messages.at(-1);
      const requiresReply = Boolean(lastMsg && lastMsg.speaker === 'customer');
      items.push({
        conversationId: conv.conversationId,
        displayName: conv.displayName ?? conv.associatedLeads?.[0]?.displayName ?? conv.conversationId,
        primaryLeadId: leadIds[0] ?? null,
        uniqueLeadCount: leadIds.length,
        lastMessageAt: lastMsg?.observedAt ?? conv.lastActivityAt ?? null,
        lastSpeaker: lastMsg?.speaker ?? 'unknown',
        requiresReply,
        summary: lastMsg?.utterance ? lastMsg.utterance.slice(0, 140) : '[Chưa có nội dung văn bản]',
      });
    }
    items.sort((a, b) => Number(b.requiresReply) - Number(a.requiresReply) || (b.lastMessageAt ?? '').localeCompare(a.lastMessageAt ?? ''));
    return Object.freeze({
      items: Object.freeze(items),
      totalConversations: conversations.length,
      totalUniqueLeads: seenLeads.size,
      draftOnly: true as const,
    });
  }

  /** §20 Task 3: Compare Meta vs TikTok Ads campaigns truthfully without mixing currencies or fabricating missing metrics. */
  async compareAdsCampaigns(actor: AuthContext | null): Promise<{
    readonly aggregation: AdsCampaignAggregationResult;
    readonly comparisonNotes: readonly string[];
    readonly missingMetricDisclosures: readonly string[];
    readonly draftOnly: true;
  }> {
    const auth = this.requireAuth(actor);
    const obs = await this.sources.listAdsObservations(auth);
    const aggregation = aggregateAdsObservationsByCampaign(obs);
    const notes: string[] = [];
    const disclosures: string[] = [];

    if (aggregation.mixedScopes) {
      notes.push(`Phát hiện ${aggregation.scopes.length} phạm vi tách biệt (provider/tiền tệ/múi giờ/queryShape); không cộng gộp xuyên phạm vi.`);
    }
    const unnamedCount = aggregation.campaigns.filter((c) => !c.campaignName).length;
    if (unnamedCount > 0) {
      disclosures.push(`${unnamedCount}/${aggregation.totalCampaignCount} chiến dịch chưa có tên từ nền tảng (hiển thị theo mã gốc, không tự suy đoán tên).`);
    }
    const missingConvCount = aggregation.campaigns.filter((c) => c.conversions === null && c.leads === null).length;
    if (missingConvCount > 0) {
      disclosures.push(`${missingConvCount}/${aggregation.totalCampaignCount} chiến dịch thiếu chỉ số leads/conversions từ nguồn dữ liệu.`);
    }
    const hasNonAdditive = aggregation.scopes.some((s) => s.nonAdditiveMetricsSkipped.length > 0);
    if (hasNonAdditive) {
      disclosures.push('Các chỉ số không cộng dồn (reach, frequency) được giữ nguyên tắc không cộng gộp qua nhiều ngày/chiến dịch.');
    }
    return Object.freeze({
      aggregation,
      comparisonNotes: Object.freeze(notes),
      missingMetricDisclosures: Object.freeze(disclosures),
      draftOnly: true as const,
    });
  }

  /** §20 Task 4: Audit campaign/creative performance strictly separating observed facts from hypotheses. */
  async auditCreativePerformance(actor: AuthContext | null, campaignId: string): Promise<CreativeAuditDraft> {
    const auth = this.requireAuth(actor);
    const obs = await this.sources.listAdsObservations(auth);
    const agg = aggregateAdsObservationsByCampaign(obs);
    const target = agg.campaigns.find((c) => c.campaignId === campaignId);
    if (!target) {
      return Object.freeze({
        campaignId,
        campaignName: null,
        provider: 'unknown',
        observedFacts: Object.freeze(['Không tìm thấy dữ liệu quan sát cho chiến dịch này trong workspace hiện tại.']),
        missingMetrics: Object.freeze(['spend', 'impressions', 'clicks', 'conversions']),
        hypothesesForHumanTest: Object.freeze([]),
        draftOnly: true as const,
        autoSendForbidden: true as const,
      });
    }

    const facts: string[] = [
      `Chiến dịch ${target.campaignName ?? target.campaignId} (${target.provider}, ${target.currency}): chi tiêu ${target.spend}, hiển thị ${target.impressions}, nhấp chuột ${target.clicks} qua ${target.dayCount} ngày (${target.periodStart} → ${target.periodEnd}).`,
    ];
    if (target.derived.ctr !== null) facts.push(`CTR trọng số quan sát: ${(target.derived.ctr * 100).toFixed(2)}%.`);
    if (target.derived.cpc !== null) facts.push(`CPC trọng số quan sát: ${target.derived.cpc.toFixed(2)} ${target.currency}.`);
    if (target.videoViews2s !== null) facts.push(`Lượt xem video 2s quan sát: ${target.videoViews2s}.`);

    const missing: string[] = [];
    if (target.leads === null) missing.push('leads');
    if (target.conversions === null) missing.push('conversions');
    if (target.conversionValue === null) missing.push('conversion_value');
    if (target.videoCompletions === null) missing.push('video_completions');

    const hypotheses: string[] = [];
    if (target.derived.ctr !== null && target.derived.ctr < 0.015) {
      hypotheses.push('[Giả thuyết cần kiểm chứng] CTR dưới 1.5%: cân nhắc A/B test 3 giây mở đầu (hook) hoặc tiêu đề ưu đãi mới.');
    }
    if (target.leads === null || target.leads === 0) {
      hypotheses.push('[Giả thuyết cần kiểm chứng] Chưa ghi nhận Lead nền tảng: kiểm tra lại biểu mẫu/đích chuyển đổi hoặc ánh xạ sự kiện.');
    }
    return Object.freeze({
      campaignId: target.campaignId,
      campaignName: target.campaignName,
      provider: target.provider,
      observedFacts: Object.freeze(facts),
      missingMetrics: Object.freeze(missing),
      hypothesesForHumanTest: Object.freeze(hypotheses),
      draftOnly: true as const,
      autoSendForbidden: true as const,
    });
  }

  /** §20 Task 5: Trace Lead Form / conversation referral attribution explicitly separating exact evidence from UNKNOWN. */
  async traceLeadSource(actor: AuthContext | null, leadId: string): Promise<{
    readonly leadId: string;
    readonly attributionTier: 'exact_evidence' | 'candidate_review' | 'unknown';
    readonly evidenceSources: readonly string[];
    readonly verifiedCrmRevenueClaimed: false;
    readonly draftOnly: true;
  }> {
    const auth = this.requireAuth(actor);
    const [intakes, conversations] = await Promise.all([
      this.sources.listLeadFormIntakes(auth),
      this.sources.listConversations(auth),
    ]);
    const formMatch = intakes.find((i) => i.leadId === leadId);
    if (formMatch) {
      return Object.freeze({
        leadId,
        attributionTier: formMatch.attributionTier === 'user_confirmed' ? 'exact_evidence' : formMatch.attributionTier,
        evidenceSources: Object.freeze([`${formMatch.provider}:form:${formMatch.formId}:sub:${formMatch.submissionId}`]),
        verifiedCrmRevenueClaimed: false as const,
        draftOnly: true as const,
      });
    }
    const convMatch = conversations.find((c) => (c.associatedLeads ?? []).some((l) => l.leadId === leadId));
    if (convMatch?.referral?.adId) {
      return Object.freeze({
        leadId,
        attributionTier: 'candidate_review',
        evidenceSources: Object.freeze([`pancake:conv:${convMatch.conversationId}:referral_ad:${convMatch.referral.adId}`]),
        verifiedCrmRevenueClaimed: false as const,
        draftOnly: true as const,
      });
    }
    return Object.freeze({
      leadId,
      attributionTier: 'unknown',
      evidenceSources: Object.freeze([]),
      verifiedCrmRevenueClaimed: false as const,
      draftOnly: true as const,
    });
  }

  /** §20 Task 6: Detect stale, truncated, or partial sync sources before trusting downstream metrics. */
  async inspectSourceHealth(actor: AuthContext | null, staleThresholdHours = 24): Promise<{
    readonly sources: readonly ConnectedSourceHealthItem[];
    readonly warnings: readonly string[];
    readonly allHealthyWithinScope: boolean;
    readonly draftOnly: true;
  }> {
    const auth = this.requireAuth(actor);
    const items = await this.sources.listConnectionHealth(auth);
    const warnings: string[] = [];
    for (const s of items) {
      if (s.authStatus !== 'valid') warnings.push(`${s.provider} (${s.resourceId}): trạng thái xác thực = ${s.authStatus}.`);
      if (s.truncated || s.coverageState === 'BACKFILL_PARTIAL' || s.coverageState === 'BOUNDARY_EXHAUSTED') {
        warnings.push(`${s.provider} (${s.resourceId}): phạm vi dữ liệu bị cắt ngắn/một phần (${s.coverageState}).`);
      }
      if (s.stalenessHours !== null && s.stalenessHours > staleThresholdHours) {
        warnings.push(`${s.provider} (${s.resourceId}): dữ liệu cũ ${s.stalenessHours} giờ (vượt ngưỡng ${staleThresholdHours}h).`);
      }
    }
    return Object.freeze({
      sources: Object.freeze(items),
      warnings: Object.freeze(warnings),
      allHealthyWithinScope: warnings.length === 0 && items.length > 0,
      draftOnly: true as const,
    });
  }

  /** §20 Task 1: Multimodal product-image catalog assist with strict MediaAssetService gate & honest abstention. */
  async assistWithProductAttachment(
    actor: AuthContext | null,
    input: { readonly assetId: string; readonly customerQuestion: string; readonly authorizedLeadIds?: readonly string[] },
  ): Promise<MultimodalCatalogAssistResult> {
    const auth = this.requireAuth(actor);
    if (!this.sources.mediaAssets) {
      return Object.freeze({
        status: 'ABSTAIN_INSUFFICIENT_EVIDENCE',
        reason: 'MEDIA_SERVICE_UNCONFIGURED',
        matchedCatalogItems: Object.freeze([]),
        assetProvenance: null,
        draftOnly: true as const,
        autoSendForbidden: true as const,
      });
    }
    const gated = this.sources.mediaAssets.prepareMultimodalEvidenceInput(auth, input.assetId, {
      authorizedLeadIds: input.authorizedLeadIds,
    });
    if (!gated.ok) {
      return Object.freeze({
        status: 'ABSTAIN_INSUFFICIENT_EVIDENCE',
        reason: gated.reason,
        matchedCatalogItems: Object.freeze([]),
        assetProvenance: null,
        draftOnly: true as const,
        autoSendForbidden: true as const,
      });
    }
    const candidates = await this.sources.searchCatalog(auth, input.customerQuestion);
    const exactImageMatch = gated.input.sha256
      ? candidates.filter((c) => c.imageSha256 && c.imageSha256 === gated.input.sha256)
      : [];
    const matched = exactImageMatch.length > 0 ? exactImageMatch : candidates.slice(0, 3);
    if (matched.length === 0) {
      return Object.freeze({
        status: 'ABSTAIN_INSUFFICIENT_EVIDENCE',
        reason: 'NO_APPROVED_CATALOG_MATCH',
        matchedCatalogItems: Object.freeze([]),
        assetProvenance: gated.input.provenance,
        draftOnly: true as const,
        autoSendForbidden: true as const,
      });
    }
    return Object.freeze({
      status: 'GROUNDED_DRAFT',
      reason: exactImageMatch.length > 0 ? 'EXACT_IMAGE_DIGEST_AND_CATALOG_MATCH' : 'CATALOG_TEXT_CANDIDATE_WITH_ASSET_PROVENANCE',
      matchedCatalogItems: Object.freeze(matched),
      assetProvenance: gated.input.provenance,
      draftOnly: true as const,
      autoSendForbidden: true as const,
    });
  }

  /**
   * §6 Adaptive Agent Proposal: AI inspects canonical Ads observations only, detects missing
   * date partitions & unnamed-campaign field gaps, and asks the deterministic AdaptivePolicyEngine
   * whether a bounded repair/enrichment job is permitted (AI NEVER grants permissions).
   */
  async proposeMissingDataRepair(
    actor: AuthContext | null,
    input: {
      readonly provider: 'meta-ads' | 'tiktok-ads';
      readonly accountOrResource: string;
      readonly expectedStart: string;
      readonly expectedEnd: string;
      readonly requiredScopes: readonly string[];
      readonly executionMode: AdaptiveExecutionMode;
    },
  ): Promise<{
    readonly missingPartitions: readonly string[];
    readonly unnamedCampaignCount: number;
    readonly policyDecision: RouteSelectionDecision | null;
    readonly proposalStatus: 'PROPOSED_BOUNDED_REPAIR' | 'NO_GAPS_DETECTED' | 'DENIED_BY_POLICY';
    readonly aiPermissionGrantForbidden: true;
    readonly draftOnly: true;
  }> {
    const auth = this.requireAuth(actor);
    const observations = (await this.sources.listAdsObservations(auth)).filter(
      (o) => o.provider === input.provider && o.advertiserScope === input.accountOrResource,
    );
    const observedDays = new Set(observations.map((o) => o.periodStart));
    const missingPartitions = detectMissingDatePartitions(input.expectedStart, input.expectedEnd, observedDays);
    const agg = aggregateAdsObservationsByCampaign(observations);
    const unnamedCampaignCount = agg.campaigns.filter((c) => !c.campaignName).length;

    if (missingPartitions.length === 0 && unnamedCampaignCount === 0) {
      return Object.freeze({
        missingPartitions,
        unnamedCampaignCount,
        policyDecision: null,
        proposalStatus: 'NO_GAPS_DETECTED' as const,
        aiPermissionGrantForbidden: true as const,
        draftOnly: true as const,
      });
    }
    if (!this.sources.adaptivePolicyEngine) {
      return Object.freeze({
        missingPartitions,
        unnamedCampaignCount,
        policyDecision: null,
        proposalStatus: 'DENIED_BY_POLICY' as const,
        aiPermissionGrantForbidden: true as const,
        draftOnly: true as const,
      });
    }
    const desiredMode = missingPartitions.length > 0 ? 'backfill' : 'on_demand_enrichment';
    const decision = this.sources.adaptivePolicyEngine.selectRoute(auth, {
      provider: input.provider,
      accountOrResource: input.accountOrResource,
      objectType: 'ads_reporting_observation',
      desiredMode,
      requiredScopes: input.requiredScopes,
      executionMode: input.executionMode,
      requestedBy: 'ai_agent_proposal',
    });
    return Object.freeze({
      missingPartitions,
      unnamedCampaignCount,
      policyDecision: decision,
      proposalStatus: decision.allowed ? ('PROPOSED_BOUNDED_REPAIR' as const) : ('DENIED_BY_POLICY' as const),
      aiPermissionGrantForbidden: true as const,
      draftOnly: true as const,
    });
  }
}
