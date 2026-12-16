import type { AdsMcpProviderAdapter } from '../../ports/ads-mcp';
import { McpRuntimeError } from '../../ports/mcp-runtime';

export const META_MCP_REPORT_TOOL = 'read_meta_campaign_report';
export const TIKTOK_MCP_REPORT_TOOL = 'read_tiktok_campaign_report';

export function metaTikTokDonorAdapter(provider: 'meta-ads' | 'tiktok-ads', url: URL): AdsMcpProviderAdapter {
  if (url.pathname !== '/mcp' && url.pathname !== '/mcp/') throw new McpRuntimeError('MCP_CONFIG_INVALID', 503);
  const endpointUrl = url.href;
  return {
    provider,
    tool: provider === 'meta-ads' ? META_MCP_REPORT_TOOL : TIKTOK_MCP_REPORT_TOOL,
    transport: credential => ({
      kind: 'synthetic-streamable-http', endpointUrl, headers: { authorization: `Bearer ${credential.secret}` },
    }),
    argumentsFor: accountId => ({ account_id: accountId }),
    project(result, accountId) {
      const row = result.structuredContent;
      if (!row || row.accountId !== accountId ||
          typeof row.campaignId !== 'string' || !/^[1-9]\d{0,23}$/u.test(row.campaignId) ||
          row.reportDate !== '2026-01-02' ||
          !(row.impressions === null || (typeof row.impressions === 'string' && /^\d{1,20}$/u.test(row.impressions))) ||
          !(row.spend === null || (typeof row.spend === 'string' && /^\d{1,20}(?:\.\d{1,12})?$/u.test(row.spend))) ||
          !(row.currency === null || (typeof row.currency === 'string' && /^[A-Z]{3}$/u.test(row.currency)))) {
        throw new McpRuntimeError('MCP_OUTPUT_SCHEMA_INVALID', 502);
      }
      const { campaignId, reportDate, impressions, spend, currency } = row;
      return { accountId, campaignId, reportDate, impressions, spend, currency };
    },
  };
}

export const TIKTOK_MCP_CAMPAIGN_REPORT_TOOL = 'read_tiktok_campaign_report';
