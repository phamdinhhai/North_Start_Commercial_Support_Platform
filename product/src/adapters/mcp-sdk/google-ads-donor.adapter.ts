import type { AdsMcpProviderAdapter } from '../../ports/ads-mcp';
import { McpRuntimeError } from '../../ports/mcp-runtime';

export const GOOGLE_MCP_REPORT_TOOL = 'read_google_campaign_report';

export function googleAdsDonorAdapter(url: URL): AdsMcpProviderAdapter {
  if (url.pathname !== '/mcp' && url.pathname !== '/mcp/') throw new McpRuntimeError('MCP_CONFIG_INVALID', 503);
  return {
    provider: 'google-ads',
    tool: GOOGLE_MCP_REPORT_TOOL,
    transport: credential => ({
      kind: 'synthetic-streamable-http', endpointUrl: url.href,
      headers: { authorization: `Bearer ${credential.secret}` },
    }),
    argumentsFor: accountId => ({ customer_id: accountId }),
    project(result, accountId) {
      const row = result.structuredContent;
      if (!row || row.customerId !== accountId ||
          typeof row.campaignId !== 'string' || !/^[1-9]\d{0,19}$/u.test(row.campaignId) ||
          typeof row.campaignName !== 'string' || row.campaignName.length > 256 || /[\p{Cc}\p{Cf}]/u.test(row.campaignName) ||
          typeof row.impressions !== 'string' || !/^\d{1,20}$/u.test(row.impressions) ||
          typeof row.costMicros !== 'string' || !/^\d{1,20}$/u.test(row.costMicros)) {
        throw new McpRuntimeError('MCP_OUTPUT_SCHEMA_INVALID', 502);
      }
      const { customerId, campaignId, campaignName, impressions, costMicros } = row;
      return { customerId, campaignId, campaignName, impressions, costMicros };
    },
  };
}
