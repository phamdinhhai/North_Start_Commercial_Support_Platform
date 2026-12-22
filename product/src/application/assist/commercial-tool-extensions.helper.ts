import type { AdsReportingPageStore } from '../../ports/ads-reporting';
import type { InboxConversationSummaryReader, InboxConversationSummaryRow } from '../../ports/commercial-tool-registry';
import type { ConnectedDataQualityReaderPort } from '../../ports/connected-data-quality';
import type { PilotLoopStore } from '../../ports/pilot-loop.store';
import type { NativeCrmService } from '../crm/native-crm.service';
import type { RevenueContinuityService } from '../revenue/revenue-continuity.service';
import {
  createCommercialToolDescriptor,
  type RegisteredCommercialTool,
} from './commercial-tool-registry.service';

export type { InboxConversationSummaryReader, InboxConversationSummaryRow };

export interface ExtendedCommercialToolDeps {
  readonly adsReporting?: Pick<AdsReportingPageStore, 'summarize'>;
  readonly inboxSummaryReader?: InboxConversationSummaryReader;
  readonly nativeCrm?: Partial<Pick<NativeCrmService, 'listCustomers'>>;
  readonly revenue?: Partial<Pick<RevenueContinuityService, 'getRevenueIntelligence'>>;
  readonly dataQualityReader?: ConnectedDataQualityReaderPort;
  readonly pilotStore?: Pick<PilotLoopStore, 'leads'>;
}

/**
 * Unified authorized read-only commercial tools (`R0_READ`) across Ads, Inbox, CRM Search,
 * Revenue Intelligence, Connected Data Quality, and I-09 Daily Work Queue.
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
        inputSchema: { type: 'object', properties: { provider: { enum: ['meta-ads', 'tiktok-ads', 'google-ads'] }, from: { type: 'string', format: 'date' }, to: { type: 'string', format: 'date' } } },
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
        inputSchema: { type: 'object', properties: { limit: { type: 'integer', minimum: 1, maximum: 15 }, query: { type: 'string' } } },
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
    {
      descriptor: createCommercialToolDescriptor({
        toolId: 'crm.search_customers',
        version: '1.0',
        effectClass: 'R0_READ',
        allowedRoles: ['admin', 'manager', 'sales'],
        description: 'Search authorized CRM customers by name/query to discover customerId before calling crm.read_customer_360 (I-09)',
        inputSchema: { type: 'object', properties: { query: { type: 'string' }, limit: { type: 'integer', minimum: 1, maximum: 15 } } },
      }),
      allowedInputKeys: new Set(['query', 'limit']),
      execute: async (actor, input) => {
        if (!deps.nativeCrm?.listCustomers) {
          return {
            data: { available: false, items: [], note: 'Customer directory search unavailable in current runtime mode' },
            provenance: { sourceService: 'NativeCrmService', dataClassification, authoritative: false, completeness: 'UNKNOWN' },
          };
        }
        const search = typeof input.query === 'string' && input.query.trim() ? input.query.trim().slice(0, 120) : undefined;
        const limit = typeof input.limit === 'number' ? Math.min(15, Math.max(1, Math.floor(input.limit))) : 8;
        const res = await deps.nativeCrm.listCustomers(actor, { ...(search ? { search } : {}), limit });
        return {
          data: {
            available: true,
            totalReturned: res.items.length,
            items: res.items.slice(0, limit).map((c) => ({
              customerId: c.id,
              displayName: c.displayName,
              createdAt: c.createdAt,
            })),
          },
          provenance: { sourceService: 'NativeCrmService', dataClassification, authoritative: true, completeness: 'UNKNOWN' },
        };
      },
    },
    {
      descriptor: createCommercialToolDescriptor({
        toolId: 'revenue.read_intelligence',
        version: '1.0',
        effectClass: 'R0_READ',
        allowedRoles: ['admin', 'manager'],
        description: 'Read deterministic per-currency revenue intelligence, verified payments vs gross orders, and attribution disclosures',
        inputSchema: { type: 'object', properties: { window: { enum: ['7d', '30d', '90d', 'all'] } } },
      }),
      allowedInputKeys: new Set(['window']),
      execute: async (actor, input) => {
        if (!deps.revenue?.getRevenueIntelligence) {
          return {
            data: { available: false, note: 'Revenue intelligence unavailable in current runtime mode' },
            provenance: { sourceService: 'RevenueContinuityService', dataClassification, authoritative: false, completeness: 'UNKNOWN' },
          };
        }
        const window = typeof input.window === 'string' && ['7d', '30d', '90d', 'all'].includes(input.window) ? input.window : '30d';
        const report = await deps.revenue.getRevenueIntelligence(actor, { window });
        return {
          data: { available: true, report },
          provenance: { sourceService: 'RevenueContinuityService', dataClassification, authoritative: true, completeness: 'UNKNOWN' },
        };
      },
    },
    {
      descriptor: createCommercialToolDescriptor({
        toolId: 'ops.read_data_quality',
        version: '1.0',
        effectClass: 'R0_READ',
        allowedRoles: ['admin', 'manager', 'sales', 'viewer'],
        description: 'Inspect connected source freshness, coverage, partial-sync status, and workspace data-quality warnings',
        inputSchema: { type: 'object', properties: {} },
      }),
      allowedInputKeys: new Set([]),
      execute: async (actor) => {
        if (!deps.dataQualityReader) {
          return {
            data: { available: false, overall: { status: 'UNKNOWN', warnings: [] } },
            provenance: { sourceService: 'ConnectedDataQualityReader', dataClassification, authoritative: false, completeness: 'UNKNOWN' },
          };
        }
        const snapshot = await deps.dataQualityReader.queryWorkspace(actor.workspaceId);
        const completeness: 'COMPLETE' | 'PARTIAL' | 'UNKNOWN' =
          snapshot.overall.status === 'SOURCE_RECONCILED'
            ? 'COMPLETE'
            : snapshot.overall.status === 'PARTIAL_DATA'
              ? 'PARTIAL'
              : 'UNKNOWN';
        return {
          data: { available: true, snapshot },
          provenance: { sourceService: 'ConnectedDataQualityReader', dataClassification, authoritative: true, completeness },
        };
      },
    },
    {
      descriptor: createCommercialToolDescriptor({
        toolId: 'ops.read_work_queue',
        version: '1.0',
        effectClass: 'R0_READ',
        allowedRoles: ['admin', 'manager', 'sales'],
        description: 'Read authorized Lead list and SLA/work-item queue priority for the current actor (I-09)',
        inputSchema: { type: 'object', properties: { limit: { type: 'integer', minimum: 1, maximum: 20 } } },
      }),
      allowedInputKeys: new Set(['limit']),
      execute: async (actor, input) => {
        if (!deps.pilotStore?.leads) {
          return {
            data: { available: false, items: [], total: 0 },
            provenance: { sourceService: 'PilotLoopStore', dataClassification, authoritative: false, completeness: 'UNKNOWN' },
          };
        }
        const limit = typeof input.limit === 'number' ? Math.min(20, Math.max(1, Math.floor(input.limit))) : 10;
        const page = await deps.pilotStore.leads({
          workspaceId: actor.workspaceId,
          actorId: actor.userId,
          actorRole: actor.role,
          classification: synthetic ? 'synthetic' : 'all',
          limit,
        });
        return {
          data: {
            available: true,
            totalReturned: page.items.length,
            items: page.items.slice(0, limit).map((l) => ({
              leadId: l.leadId,
              displayName: l.displayName,
              status: l.status,
              ownerUserId: l.ownerUserId ?? null,
              currentContext: l.currentContext,
            })),
          },
          provenance: { sourceService: 'PilotLoopStore', dataClassification, authoritative: true, completeness: 'UNKNOWN' },
        };
      },
    },
  ]);
}
