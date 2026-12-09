import type { McpToolInvocationResult, McpTransportTarget } from './mcp-runtime';
import type { ResolvedProviderCredential } from './provider-credentials';

export const MCP_ADS_ADAPTERS = Symbol('MCP_ADS_ADAPTERS');
export type AdsMcpProvider = 'google-ads' | 'meta-ads' | 'tiktok-ads';

/** Trusted, reviewed code only. No URL, command, args, or account comes from the HTTP client. */
export interface AdsMcpProviderAdapter {
  readonly provider: AdsMcpProvider;
  readonly tool: string;
  transport(credential: ResolvedProviderCredential): McpTransportTarget;
  argumentsFor(accountId: string): Readonly<Record<string, unknown>>;
  /** Reject mismatched account or invalid output. Return explicitly selected, public fields. */
  project(result: McpToolInvocationResult, accountId: string): Readonly<Record<string, unknown>>;
}

export interface AdsMcpBinding {
  readonly provider: AdsMcpProvider;
  readonly accountId: string;
  readonly credentialVersion: number;
}
