import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import type { AdsReportingObservationWithProvenance } from '../ads/ads-metric-registry';
import type { SourceConversation } from '../../ports/source-observation';
import { LeadFormIntakeService } from '../integration/lead-form-intake.service';
import { MediaAssetService } from '../media/media-asset.service';
import { AdaptiveRouteRegistry } from '../acquisition/adaptive-route-registry';
import { AdaptivePolicyEngine } from '../acquisition/adaptive-policy-engine';
import { ConnectedPlatformAiWorkbench } from './connected-platform-tools';

const admin: AuthContext = { workspaceId: 'ws-ai-conn', userId: 'u-admin', role: 'admin', isDemo: false };

describe('ConnectedPlatformAiWorkbench (§20 all 6 end-to-end synthetic tasks)', () => {
  it('completes all 6 §20 connected AI tasks with evidence grounding, abstention, and zero mutations', async () => {
    const media = new MediaAssetService(() => new Date('2026-12-18T00:00:00.000Z'));
    const productImgBytes = Buffer.from('synthetic-product-photo-sku-ielts');
    const productSha = createHash('sha256').update(productImgBytes).digest('hex');

    const availableAsset = media.register(admin, {
      domain: 'conversation_attachment',
      storageMode: 'durable_storage',
      provider: 'pancake',
      sourceObjectRef: 'conv-1/msg-img',
      sourceUrl: 'https://cdn.pages.fm/product-ielts.jpg?token=secret',
      mimeType: 'image/jpeg',
      contentBytes: productImgBytes,
    });
    const expiredAsset = media.register(admin, {
      domain: 'conversation_attachment',
      storageMode: 'reference_only',
      provider: 'pancake',
      sourceObjectRef: 'conv-1/msg-expired',
      sourceUrl: 'https://cdn.pages.fm/old.jpg',
      mimeType: 'image/jpeg',
      upstreamExpired: true,
    });

    const forms = new LeadFormIntakeService(() => new Date('2026-12-18T00:00:00.000Z'));
    const formLead = forms.ingestSubmission(admin, {
      provider: 'meta-lead-ads',
      accountId: 'page_1',
      formId: 'f_1',
      submissionId: 's_1',
      submittedAt: '2026-12-17T08:00:00Z',
      deliveryMode: 'webhook',
      answers: { full_name: 'Nguyễn Văn A', phone: '0909000111' },
      adId: 'ad_900',
      campaignId: 'cmp_meta_1',
    });

    const conversations: SourceConversation[] = [
      {
        canonicalId: 'c-1',
        conversationId: 'conv-1',
        connectionId: 'conn-pk',
        pageId: 'page-1',
        provider: 'pancake',
        displayName: 'Trần Minh',
        lastActivityAt: '2026-12-17T12:00:00Z',
        associatedLeads: [{ leadId: 'lead-pk-1', displayName: 'Trần Minh', status: 'New' }],
        referral: { adId: 'ad_ctwa_55', postId: null, source: 'ADS', ref: null, ctwaClid: 'ctwa_1' },
        messages: [
          { messageId: 'm1', conversationId: 'conv-1', pageId: 'page-1', observedAt: '2026-12-17T12:00:00Z', utterance: 'Shop gửi bảng giá khóa IELTS nhé', speaker: 'customer', receiptId: 'r1', verification: 'UNVERIFIED', completeness: 'UNKNOWN' },
        ],
        completeness: 'UNKNOWN',
        verification: 'UNVERIFIED',
      },
      {
        canonicalId: 'c-2',
        conversationId: 'conv-2',
        connectionId: 'conn-pk',
        pageId: 'page-1',
        provider: 'pancake',
        displayName: 'Lê Hoa',
        lastActivityAt: '2026-12-17T11:00:00Z',
        associatedLeads: [{ leadId: 'lead-pk-2', displayName: 'Lê Hoa', status: 'New' }],
        messages: [
          { messageId: 'm2', conversationId: 'conv-2', pageId: 'page-1', observedAt: '2026-12-17T11:00:00Z', utterance: 'Cảm ơn bạn đã tư vấn', speaker: 'staff', receiptId: 'r2', verification: 'UNVERIFIED', completeness: 'UNKNOWN' },
        ],
        completeness: 'UNKNOWN',
        verification: 'UNVERIFIED',
      },
    ];

    const adsObs: AdsReportingObservationWithProvenance[] = [
      {
        id: 'obs-m1', workspaceId: admin.workspaceId, connectionId: 'c-meta', provider: 'meta-ads', credentialVersion: 1,
        nativeResourceId: 'act_1/campaigns/cmp_meta_1', advertiserScope: 'act_1', periodStart: '2026-12-16', periodEnd: '2026-12-16',
        accountTimezone: 'Asia/Ho_Chi_Minh', currency: 'VND', units: 'meta-standard', queryShape: 'meta_ads.system_user.insights',
        dimensions: { entityLevel: 'campaign', nativeResourceId: 'act_1/campaigns/cmp_meta_1' },
        metrics: { spend: 1_000_000, impressions: 50_000, clicks: 400, reach: 38_000, leads: 12 },
        contextDigest: {}, provenance: { campaignName: 'Meta IELTS Q4' }, observedAt: '2026-12-17T01:00:00Z', completeness: 'unknown',
      },
      {
        id: 'obs-t1', workspaceId: admin.workspaceId, connectionId: 'c-tik', provider: 'tiktok-ads', credentialVersion: 1,
        nativeResourceId: 'advertisers/7001/campaigns/cmp_tt_1', advertiserScope: '7001', periodStart: '2026-12-16', periodEnd: '2026-12-16',
        accountTimezone: 'Asia/Ho_Chi_Minh', currency: 'VND', units: 'tiktok-standard', queryShape: 'tiktok_ads.oauth.report_integrated.daily',
        dimensions: { entityLevel: 'campaign', nativeResourceId: 'advertisers/7001/campaigns/cmp_tt_1' },
        metrics: { spend: 800_000, impressions: 40_000, clicks: 900, video_watched_2s: 22_000 },
        contextDigest: {}, provenance: {}, observedAt: '2026-12-17T01:00:00Z', completeness: 'unknown',
      },
    ];

    const registry = new AdaptiveRouteRegistry(() => new Date('2026-12-18T00:00:00.000Z'));
    registry.seedCanonicalCatalog(admin, { metaAccountId: 'act_1', tiktokAdvertiserId: '7001' });
    const policyEngine = new AdaptivePolicyEngine(registry, () => new Date('2026-12-18T00:00:00.000Z'));

    const workbench = new ConnectedPlatformAiWorkbench({
      listConversations: async () => conversations,
      listAdsObservations: async () => adsObs,
      listLeadFormIntakes: async () => forms.listByWorkspace(admin),
      listConnectionHealth: async () => [
        { connectionId: 'c-meta', provider: 'meta-ads', resourceId: 'act_1', authStatus: 'valid', coverageState: 'BOUNDARY_EXHAUSTED', truncated: true, lastSyncedAt: '2026-12-16T00:00:00Z', stalenessHours: 48, writeState: 'WRITE_GATED' },
        { connectionId: 'c-pk', provider: 'pancake', resourceId: 'page-1', authStatus: 'valid', coverageState: 'RECONCILED_WITHIN_SCOPE', truncated: false, lastSyncedAt: '2026-12-17T23:00:00Z', stalenessHours: 1, writeState: 'WRITE_GATED' },
      ],
      searchCatalog: async (_a, q) =>
        q.includes('IELTS')
          ? [{ sku: 'SKU-IELTS-7', name: 'Khóa IELTS Intensive 7.0', priceVnd: 8_900_000, imageSha256: productSha }]
          : [],
      mediaAssets: media,
      adaptivePolicyEngine: policyEngine,
    });

    // Task 1: Multimodal product-image catalog assist (grounded + honest abstention on expired asset)
    const mmOk = await workbench.assistWithProductAttachment(admin, { assetId: availableAsset.assetId, customerQuestion: 'Khóa IELTS này giá bao nhiêu?' });
    expect(mmOk.status).toBe('GROUNDED_DRAFT');
    expect(mmOk.reason).toBe('EXACT_IMAGE_DIGEST_AND_CATALOG_MATCH');
    expect(mmOk.matchedCatalogItems[0]?.sku).toBe('SKU-IELTS-7');
    expect(mmOk.autoSendForbidden).toBe(true);

    const mmAbstain = await workbench.assistWithProductAttachment(admin, { assetId: expiredAsset.assetId, customerQuestion: 'Khóa IELTS' });
    expect(mmAbstain.status).toBe('ABSTAIN_INSUFFICIENT_EVIDENCE');
    expect(mmAbstain.reason).toBe('MEDIA_ASSET_EXPIRED');

    // Task 2: Follow-up queue without Lead amplification
    const queue = await workbench.buildFollowUpQueue(admin);
    expect(queue.totalConversations).toBe(2);
    expect(queue.totalUniqueLeads).toBe(2);
    expect(queue.items[0]?.conversationId).toBe('conv-1');
    expect(queue.items[0]?.requiresReply).toBe(true);

    // Task 3: Meta vs TikTok Ads comparison with honest missing-metric & scope disclosures
    const cmp = await workbench.compareAdsCampaigns(admin);
    expect(cmp.aggregation.mixedScopes).toBe(true);
    expect(cmp.aggregation.totalCampaignCount).toBe(2);
    expect(cmp.missingMetricDisclosures.some((d) => d.includes('chưa có tên'))).toBe(true);
    expect(cmp.missingMetricDisclosures.some((d) => d.includes('reach, frequency'))).toBe(true);

    // Task 4: Creative audit separating observedFacts vs hypothesesForHumanTest
    const audit = await workbench.auditCreativePerformance(admin, 'cmp_meta_1');
    expect(audit.observedFacts.length).toBeGreaterThanOrEqual(2);
    expect(audit.hypothesesForHumanTest.some((h) => h.includes('CTR dưới 1.5%'))).toBe(true);
    expect(audit.missingMetrics).toContain('conversion_value');

    // Task 5: Lead Form & Pancake referral trace vs UNKNOWN
    const traceExact = await workbench.traceLeadSource(admin, formLead.record.leadId);
    expect(traceExact.attributionTier).toBe('exact_evidence');
    expect(traceExact.verifiedCrmRevenueClaimed).toBe(false);
    const traceReferral = await workbench.traceLeadSource(admin, 'lead-pk-1');
    expect(traceReferral.attributionTier).toBe('candidate_review');
    const traceUnknown = await workbench.traceLeadSource(admin, 'lead-pk-2');
    expect(traceUnknown.attributionTier).toBe('unknown');

    // Task 6: Stale / truncated source health detection
    const health = await workbench.inspectSourceHealth(admin, 24);
    expect(health.allHealthyWithinScope).toBe(false);
    expect(health.warnings.some((w) => w.includes('BOUNDARY_EXHAUSTED'))).toBe(true);
    expect(health.warnings.some((w) => w.includes('48 giờ'))).toBe(true);

    // §6 Adaptive AI repair proposal: detects missing partition 2026-12-17 -> proposes qualified offline route, denied in live mode!
    const repairOffline = await workbench.proposeMissingDataRepair(admin, {
      provider: 'meta-ads', accountOrResource: 'act_1', expectedStart: '2026-12-16', expectedEnd: '2026-12-17',
      requiredScopes: ['ads_read'], executionMode: 'offline_fixture',
    });
    expect(repairOffline.missingPartitions).toEqual(['2026-12-17']);
    expect(repairOffline.proposalStatus).toBe('PROPOSED_BOUNDED_REPAIR');
    expect(repairOffline.policyDecision?.selectedRoute?.routeId).toBe('meta-rest:act_1');
    expect(repairOffline.aiPermissionGrantForbidden).toBe(true);

    const repairLiveBlocked = await workbench.proposeMissingDataRepair(admin, {
      provider: 'meta-ads', accountOrResource: 'act_1', expectedStart: '2026-12-16', expectedEnd: '2026-12-17',
      requiredScopes: ['ads_read'], executionMode: 'live_authorized',
    });
    expect(repairLiveBlocked.proposalStatus).toBe('DENIED_BY_POLICY');
  });
});
