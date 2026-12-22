import type { AdsReportingPageStore } from '../../ports/ads-reporting';
import type { InboxConversationSummaryReader, InboxConversationSummaryRow } from '../../ports/commercial-tool-registry';
import {
  createCommercialToolDescriptor,
  type RegisteredCommercialTool,
} from './commercial-tool-registry.service';

export type { InboxConversationSummaryReader, InboxConversationSummaryRow };

export interface ExtendedCommercialToolDeps {
  readonly adsReporting?: Pick<AdsReportingPageStore, 'summarize'>;
  readonly inboxSummaryReader?: InboxConversationSummaryReader;
}

/**
 * Closes Layer 1 / Layer 8 tool registration parity: registers `ads.read_campaign_summary`
 * and `inbox.read_conversation_summary` inside the shared `CommercialToolRegistryService`
 * so `CoreBrainService` can dynamically invoke all 6 read-only tools across Ads, Inbox, CRM, KB & Ops.
 */
export function buildExtendedCommercialTools(
  deps: ExtendedCommercialToolDeps,
  synthetic: boolean,
): readonly RegisteredCommercialTool[] {
  const dataClassification = synthetic ? ('synthetic' as const) : ('real' as const);
  return Object.freeze([
    {
      descriptor: createCommercialToolDescriptor({
        toolId: 'ads.read_campaign_summary',
        version: '1.0',
        effectClass: 'R0_READ',
        allowedRoles: ['admin', 'manager', 'sales', 'viewer'],
        description: 'Read per-provider, per-currency Ads campaign spend, impressions, clicks and coverage (never sums across currencies)',
      }),
      allowedInputKeys: new Set(['provider', 'from', 'to']),
      execute: async (actor, input) => {
        if (!deps.adsReporting?.summarize) {
          return {
            data: { available: false, buckets: [], totalRows: 0, note: 'Ads reporting store unavailable in current runtime mode' },
            provenance: { sourceService: 'PgAdsReportingStore', dataClassification, authoritative: false, completeness: 'UNKNOWN' },
          };
        }
        const provider = typeof input.provider === 'string' && ['meta-ads', 'tiktok-ads', 'google-ads'].includes(input.provider)
          ? (input.provider as 'meta-ads' | 'tiktok-ads' | 'google-ads')
          : undefined;
        const periodStart = typeof input.from === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input.from) ? input.from : undefined;
        const periodEnd = typeof input.to === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input.to) ? input.to : undefined;
        const summary = await deps.adsReporting.summarize(actor.workspaceId, {
          ...(provider ? { provider } : {}),
          ...(periodStart ? { periodStart } : {}),
          ...(periodEnd ? { periodEnd } : {}),
        });
        return {
          data: {
            available: true,
            scope: summary.scope,
            truncated: summary.truncated,
            scannedRows: summary.scannedRows,
            totalRows: summary.totalRows,
            latestObservedAt: summary.latestObservedAt,
            buckets: summary.buckets.slice(0, 12).map((b) => ({
              provider: b.provider,
              currency: b.currency,
              level: b.level,
              rows: b.rows,
              spend: b.spend,
              impressions: b.impressions,
              clicks: b.clicks,
              leads: b.leads ?? null,
            })),
          },
          provenance: {
            sourceService: 'PgAdsReportingStore',
            dataClassification,
            authoritative: true,
            completeness: summary.truncated ? 'PARTIAL' : 'UNKNOWN',
          },
        };
      },
    },
    {
      descriptor: createCommercialToolDescriptor({
        toolId: 'inbox.read_conversation_summary',
        version: '1.0',
        effectClass: 'R0_READ',
        allowedRoles: ['admin', 'manager', 'sales'],
        description: 'Read authorized omnichannel inbox conversation heads, recent messages, and linked Lead status (I-09)',
      }),
      allowedInputKeys: new Set(['limit', 'query']),
      execute: async (actor, input) => {
        if (!deps.inboxSummaryReader) {
          return {
            data: { available: false, totalConversations: 0, items: [], note: 'Inbox conversation summary store unavailable in current runtime mode' },
            provenance: { sourceService: 'ConversationHeadProjection', dataClassification, authoritative: false, completeness: 'UNKNOWN' },
          };
        }
        const limit = typeof input.limit === 'number' ? Math.min(15, Math.max(1, Math.floor(input.limit))) : 8;
        const query = typeof input.query === 'string' && input.query.trim() ? input.query.trim().slice(0, 120) : undefined;
        const res = await deps.inboxSummaryReader(actor, { limit, ...(query ? { query } : {}) });
        return {
          data: {
            available: true,
            totalConversations: res.totalConversations,
            items: res.items.slice(0, limit).map((item) => ({
              conversationId: item.conversationId,
              pageName: item.pageName ?? item.pageId,
              customerDisplayName: item.customerDisplayName,
              lastMessagePreview: item.lastMessagePreview?.slice(0, 160) ?? null,
              lastActivityAt: item.lastActivityAt,
              messageCount: item.messageCount,
              linkedLeadId: item.linkedLeadId,
            })),
          },
          provenance: { sourceService: 'ConversationHeadProjection', dataClassification, authoritative: true, completeness: 'UNKNOWN' },
        };
      },
    },
  ]);
}
