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

export interface OrgTeamMemberSummary {
  readonly role: string;
  readonly activeCount: number;
}

export interface ExtendedCommercialToolDeps {
  readonly adsReporting?: Pick<AdsReportingPageStore, 'summarize'>;
  readonly inboxSummaryReader?: InboxConversationSummaryReader;
  readonly nativeCrm?: Partial<Pick<NativeCrmService, 'listCustomers'>>;
  readonly revenue?: Partial<Pick<RevenueContinuityService, 'getRevenueIntelligence'>>;
  readonly dataQualityReader?: ConnectedDataQualityReaderPort;
  readonly pilotStore?: Pick<PilotLoopStore, 'leads'>;
  readonly commercialDepth?: {
    listServiceCases(ctx: import('../../ports/auth').AuthContext, filter?: { customerId?: string; limit?: number }): Promise<{ readonly items: ReadonlyArray<{ readonly id?: string; readonly status: string; readonly priority?: string; readonly category?: string }> }>;
  };
  readonly orgTeamReader?: (workspaceId: string) => Promise<readonly OrgTeamMemberSummary[]>;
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
    {
      descriptor: createCommercialToolDescriptor({
        toolId: 'service.read_cases_and_retention',
        version: '1.0',
        effectClass: 'R0_READ',
        allowedRoles: ['admin', 'manager', 'sales'],
        description: 'Read authorized CSKH service cases, open complaints, and retention risk indicators',
        inputSchema: { type: 'object', properties: { customerId: { type: 'string' }, limit: { type: 'integer', minimum: 1, maximum: 25 } } },
      }),
      allowedInputKeys: new Set(['customerId', 'limit']),
      execute: async (actor, input) => {
        if (!deps.commercialDepth?.listServiceCases) {
          return {
            data: { available: false, totalCases: 0, openCases: 0, items: [] },
            provenance: { sourceService: 'CommercialDepthService', dataClassification, authoritative: false, completeness: 'UNKNOWN' },
          };
        }
        const limit = typeof input.limit === 'number' ? Math.min(25, Math.max(1, Math.floor(input.limit))) : 15;
        const customerId = typeof input.customerId === 'string' && input.customerId.trim() ? input.customerId.trim() : undefined;
        const res = await deps.commercialDepth.listServiceCases(actor, { ...(customerId ? { customerId } : {}), limit });
        const openCases = res.items.filter((c) => c.status !== 'resolved' && c.status !== 'closed').length;
        const urgentCases = res.items.filter((c) => {
          const open = c.status !== 'resolved' && c.status !== 'closed';
          const sev = String((c as { severity?: string; priority?: string }).severity ?? (c as { priority?: string }).priority ?? '').toLowerCase();
          return open && (sev === 'critical' || sev === 'urgent' || sev === 'high');
        }).length;
        return {
          data: {
            available: true,
            totalCases: res.items.length,
            openCases,
            urgentCases,
            resolvedCases: res.items.length - openCases,
            items: res.items.slice(0, limit),
          },
          provenance: { sourceService: 'CommercialDepthService', dataClassification, authoritative: true, completeness: 'UNKNOWN' },
        };
      },
    },
    {
      descriptor: createCommercialToolDescriptor({
        toolId: 'analytics.compare_periods',
        version: '1.0',
        effectClass: 'R0_READ',
        allowedRoles: ['admin', 'manager', 'sales', 'viewer'],
        description: 'Compare per-currency Ads KPIs across two date ranges (current vs previous period, never sums currencies)',
        inputSchema: { type: 'object', properties: { currentFrom: { type: 'string' }, currentTo: { type: 'string' }, previousFrom: { type: 'string' }, previousTo: { type: 'string' }, provider: { enum: ['meta-ads', 'tiktok-ads', 'google-ads'] } } },
      }),
      allowedInputKeys: new Set(['currentFrom', 'currentTo', 'previousFrom', 'previousTo', 'provider']),
      execute: async (actor, input) => {
        if (!deps.adsReporting?.summarize) {
          return {
            data: { available: false, comparisons: [] },
            provenance: { sourceService: 'PgAdsReportingStore', dataClassification, authoritative: false, completeness: 'UNKNOWN' },
          };
        }
        const isoDate = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined);
        const now = new Date();
        const fmt = (d: Date) => d.toISOString().slice(0, 10);
        const cTo = isoDate(input.currentTo) ?? fmt(now);
        const cFrom = isoDate(input.currentFrom) ?? fmt(new Date(Date.parse(cTo) - 14 * 86_400_000));
        const pTo = isoDate(input.previousTo) ?? fmt(new Date(Date.parse(cFrom) - 86_400_000));
        const pFrom = isoDate(input.previousFrom) ?? fmt(new Date(Date.parse(pTo) - 14 * 86_400_000));
        const provider = typeof input.provider === 'string' && ['meta-ads', 'tiktok-ads', 'google-ads'].includes(input.provider)
          ? (input.provider as 'meta-ads' | 'tiktok-ads' | 'google-ads')
          : undefined;
        const [cur, prev] = await Promise.all([
          deps.adsReporting.summarize(actor.workspaceId, { ...(provider ? { provider } : {}), periodStart: cFrom, periodEnd: cTo }),
          deps.adsReporting.summarize(actor.workspaceId, { ...(provider ? { provider } : {}), periodStart: pFrom, periodEnd: pTo }),
        ]);
        const numOf = (v: number | string | null | undefined): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
        const keyOf = (b: { provider: string; currency: string }) => `${b.provider}:${b.currency}`;
        const prevMap = new Map<string, { spend: number; impressions: number; clicks: number }>();
        for (const b of prev.buckets) {
          const k = keyOf(b);
          const acc = prevMap.get(k) ?? { spend: 0, impressions: 0, clicks: 0 };
          acc.spend += numOf(b.spend); acc.impressions += numOf(b.impressions); acc.clicks += numOf(b.clicks);
          prevMap.set(k, acc);
        }
        const curMap = new Map<string, { provider: string; currency: string; spend: number; impressions: number; clicks: number }>();
        for (const b of cur.buckets) {
          const k = keyOf(b);
          const acc = curMap.get(k) ?? { provider: b.provider, currency: b.currency, spend: 0, impressions: 0, clicks: 0 };
          acc.spend += numOf(b.spend); acc.impressions += numOf(b.impressions); acc.clicks += numOf(b.clicks);
          curMap.set(k, acc);
        }
        const comparisons = [...curMap.entries()].map(([k, c]) => {
          const p = prevMap.get(k) ?? { spend: 0, impressions: 0, clicks: 0 };
          return {
            provider: c.provider,
            currency: c.currency,
            currentSpend: Number(c.spend.toFixed(2)),
            previousSpend: Number(p.spend.toFixed(2)),
            spendDeltaPct: p.spend > 0 ? Number((((c.spend - p.spend) / p.spend) * 100).toFixed(2)) : null,
            currentClicks: c.clicks,
            previousClicks: p.clicks,
            currentImpressions: c.impressions,
          };
        });
        return {
          data: { available: true, currentPeriod: { from: cFrom, to: cTo }, previousPeriod: { from: pFrom, to: pTo }, comparisons },
          provenance: { sourceService: 'PgAdsReportingStore', dataClassification, authoritative: true, completeness: cur.truncated || prev.truncated ? 'PARTIAL' : 'UNKNOWN' },
        };
      },
    },
    {
      descriptor: createCommercialToolDescriptor({
        toolId: 'org.read_team_structure',
        version: '1.0',
        effectClass: 'R0_READ',
        allowedRoles: ['admin', 'manager'],
        description: 'Read active workspace role distribution and team staffing counts (no PII)',
        inputSchema: { type: 'object', properties: {} },
      }),
      allowedInputKeys: new Set([]),
      execute: async (actor) => {
        if (!deps.orgTeamReader) {
          return {
            data: { available: false, roles: [], totalActiveMembers: 0 },
            provenance: { sourceService: 'MembershipStore', dataClassification, authoritative: false, completeness: 'UNKNOWN' },
          };
        }
        const roles = await deps.orgTeamReader(actor.workspaceId);
        const totalActiveMembers = roles.reduce((s, r) => s + r.activeCount, 0);
        return {
          data: { available: true, totalActiveMembers, roles },
          provenance: { sourceService: 'MembershipStore', dataClassification, authoritative: true, completeness: 'COMPLETE' },
        };
      },
    },
    {
      descriptor: createCommercialToolDescriptor({
        toolId: 'report.build_structured_summary',
        version: '1.0',
        effectClass: 'R0_READ',
        allowedRoles: ['admin', 'manager', 'sales', 'viewer'],
        description: 'Build structured KPI table & chart specification from authorized Ads and Data Quality summaries',
        inputSchema: { type: 'object', properties: { title: { type: 'string' } } },
      }),
      allowedInputKeys: new Set(['title']),
      execute: async (actor, input) => {
        const title = typeof input.title === 'string' && input.title.trim() ? input.title.trim().slice(0, 120) : 'Tổng hợp chỉ số thương mại';
        const [ads, dq] = await Promise.all([
          deps.adsReporting?.summarize ? deps.adsReporting.summarize(actor.workspaceId, {}).catch(() => null) : Promise.resolve(null),
          deps.dataQualityReader ? deps.dataQualityReader.queryWorkspace(actor.workspaceId).catch(() => null) : Promise.resolve(null),
        ]);
        const series = (ads?.buckets ?? []).slice(0, 8).map((b) => ({
          label: `${b.provider} (${b.currency})`,
          provider: b.provider,
          currency: b.currency,
          spend: typeof b.spend === 'number' && Number.isFinite(b.spend) ? Number(b.spend.toFixed(2)) : 0,
          impressions: typeof b.impressions === 'number' && Number.isFinite(b.impressions) ? b.impressions : 0,
          clicks: typeof b.clicks === 'number' && Number.isFinite(b.clicks) ? b.clicks : 0,
        }));
        return {
          data: {
            available: true,
            title,
            dataQualityStatus: dq?.overall.status ?? 'UNKNOWN',
            chartSpec: { chartType: 'bar', metric: 'spend', separatedByCurrency: true, series },
          },
          provenance: { sourceService: 'StructuredReportBuilder', dataClassification, authoritative: true, completeness: dq?.overall.status === 'SOURCE_RECONCILED' ? 'COMPLETE' : 'PARTIAL' },
        };
      },
    },
  ]);
}
