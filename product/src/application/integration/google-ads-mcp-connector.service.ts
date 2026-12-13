import type { GovernedMcpRead } from '../../ports/governed-mcp-read';
import type { AuthContext } from '../../ports/auth';
import {
  CredentialBrokerError, type ConnectorCapability, type CredentialBrokerPort,
  type McpTokenBundle, type ResolvedCredentialLease,
} from '../../ports/connector-credential-bundle';
import {
  IntegrationSyncError, type ConnectorSyncDispatchOutcome,
  type ConnectorSyncHandler, type ConnectorSyncOutcome,
} from '../../ports/integration-sync';
import type { ProviderExecutionMode, RuntimeClassification } from '../../ports/runtime-policy';
import { SourceIntegrationError, type SourceConnection } from '../../ports/source-observation';
import { resolveRuntimeClassification } from '../runtime/runtime-policy';
import type { SourceIntegrationService } from '../source-integration/source-integration.service';
import { AdsConnectorDestinationBridge, formatAdsSyncNextAction, type AdsBridgePersistResult } from './ads-connector-destination.bridge';
import { AesGcmCredentialBroker, deriveCustodyKeyFromEnv } from './aes-gcm-credential-broker';
import { buildGoogleAdsReportingGaql, GOOGLE_ADS_REPORTING_SELECT_FIELDS } from './ads-protocol-helpers';
import { isForbiddenSelfHostedMcpHost, resolveOperatorGoogleAdsMcpSidecarUrl } from './official-mcp-profiles';
import { resolveScopedConnectorExecutionMode, type ScopedPilotReadOperation } from './provider-scoped-activation';
import {
  defaultGoogleAdsFetcher, normalizeGoogleAdsCustomerId, type GoogleAdsConnectorSourcePort,
  type GoogleAdsHttpFetcher, type GoogleAdsHttpResponse, type GoogleAdsLiveBindingRecorder,
} from './google-ads-oauth-connector.service';

export const GOOGLE_ADS_MCP_CONNECTOR_SERVICE = Symbol('GOOGLE_ADS_MCP_CONNECTOR_SERVICE');
export const GOOGLE_ADS_MCP_CONNECTOR_ID = 'google-ads-mcp';

/** Strict read-only Google Ads MCP tool allowlist; mutating tools are rejected (403 TOOL_NOT_ALLOWED). */
export const ALLOWED_GOOGLE_ADS_MCP_READ_ONLY_TOOLS: ReadonlySet<string> = new Set([
  'search', 'gaql_search', 'list_accessible_customers', 'get_campaigns', 'list_campaigns',
  'customers_list_accessible_customers', 'search_search', 'metadata_get_resource_metadata', 'get_resource_metadata',
]);

/** Operator-hosted sidecar only: Google does not host a public remote Google Ads MCP origin. */
export const GOOGLE_ADS_MCP_ORIGINS: ReadonlySet<string> = new Set();
const UUID_RE = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const MAX_CAMPAIGNS_PER_SYNC = 100;
const DEFAULT_TIMEOUT_MS = 10_000;

export type GoogleAdsMcpConnectorErrorCode =
  | 'UNAUTHORIZED' | 'FORBIDDEN' | 'INPUT_INVALID' | 'PROVIDER_EXECUTION_DISABLED'
  | 'BASE_URL_NOT_ALLOWED' | 'TOKEN_VALIDATION_FAILED' | 'TOOL_NOT_ALLOWED'
  | 'CONNECTION_NOT_FOUND' | 'CONNECTION_REVOKED' | 'CREDENTIAL_REVOKED'
  | 'CREDENTIAL_VERSION_CONFLICT' | 'PROVIDER_UNAVAILABLE'
  | 'PROVIDER_RESPONSE_INVALID' | 'SOURCE_INTEGRATION_DISABLED';

export class GoogleAdsMcpConnectorError extends Error {
  constructor(readonly code: GoogleAdsMcpConnectorErrorCode, readonly status: number, message?: string) {
    super(message ?? code);
    this.name = 'GoogleAdsMcpConnectorError';
  }
}

export interface ConnectGoogleAdsMcpInput { readonly customerId: string; readonly mcpServerUrl?: string; readonly mcpToken: string; readonly loginCustomerId?: string; }
export interface RotateGoogleAdsMcpInput { readonly mcpToken: string; readonly mcpServerUrl?: string; readonly expectedVersion?: number; }
export interface SyncGoogleAdsMcpInput { readonly limit?: number; readonly toolName?: string; readonly loginCustomerId?: string; }
export interface GoogleAdsMcpDiscoveredTool { readonly name: string; readonly description: string | null; readonly readOnly: true; }
export interface GoogleAdsMcpConnectionResult {
  readonly connectionId: string; readonly provider: 'google-ads'; readonly connectorId: typeof GOOGLE_ADS_MCP_CONNECTOR_ID;
  readonly authStrategy: 'mcp-token'; readonly customerId: string; readonly mcpServerUrl: string;
  readonly credentialVersion: number; readonly status: 'active' | 'revoked';
  readonly executionMode: Exclude<ProviderExecutionMode, 'disabled'>;
  readonly liveBindingRecorded: boolean; readonly validatedAt: string;
}
export interface GoogleAdsMcpToolDiscoveryResult {
  readonly connectionId: string; readonly provider: 'google-ads'; readonly connectorId: typeof GOOGLE_ADS_MCP_CONNECTOR_ID;
  readonly customerId: string; readonly executionMode: Exclude<ProviderExecutionMode, 'disabled'>;
  readonly allowedTools: readonly GoogleAdsMcpDiscoveredTool[]; readonly blockedToolNames: readonly string[]; readonly discoveredAt: string;
}
export interface GoogleAdsMcpSyncResult {
  readonly connectionId: string; readonly provider: 'google-ads'; readonly connectorId: typeof GOOGLE_ADS_MCP_CONNECTOR_ID;
  readonly customerId: string; readonly toolName: string; readonly executionMode: Exclude<ProviderExecutionMode, 'disabled'>;
  readonly campaignsCount: number;
  /** OPEN: MM-1 — Attribution remains explicitly UNKNOWN; never inferred from MCP reporting. */
  readonly attributionState: 'UNKNOWN';
  readonly adMutationsAttempted: 0; readonly completeness: 'UNKNOWN'; readonly syncedAt: string;
  readonly persistence: AdsBridgePersistResult;
  readonly syncOutcome: ConnectorSyncOutcome;
  readonly cursorWatermark: string | null;
}

const BROKER_ERROR_MAP: Readonly<Record<string, [GoogleAdsMcpConnectorErrorCode, number]>> = {
  CREDENTIAL_REVOKED: ['CREDENTIAL_REVOKED', 403], CREDENTIAL_CONNECTION_INACTIVE: ['CREDENTIAL_REVOKED', 403],
  CREDENTIAL_VERSION_CONFLICT: ['CREDENTIAL_VERSION_CONFLICT', 409], CREDENTIAL_NOT_FOUND: ['CONNECTION_NOT_FOUND', 404],
  FORBIDDEN: ['FORBIDDEN', 403], CREDENTIAL_SCOPE_MISMATCH: ['FORBIDDEN', 403],
  CREDENTIAL_CAPABILITY_DENIED: ['FORBIDDEN', 403], CREDENTIAL_EXECUTION_MODE_DENIED: ['PROVIDER_EXECUTION_DISABLED', 403],
};
const SOURCE_ERROR_MAP: Readonly<Record<string, [GoogleAdsMcpConnectorErrorCode, number]>> = {
  CONNECTION_NOT_FOUND: ['CONNECTION_NOT_FOUND', 404], CONNECTION_REVOKED: ['CONNECTION_REVOKED', 409],
  SOURCE_INTEGRATION_DISABLED: ['SOURCE_INTEGRATION_DISABLED', 404], UNAUTHORIZED: ['UNAUTHORIZED', 401],
  FORBIDDEN: ['FORBIDDEN', 403], INPUT_INVALID: ['INPUT_INVALID', 400], SOURCE_SCOPE_MISMATCH: ['PROVIDER_EXECUTION_DISABLED', 403],
};
const SYNC_ERROR_MAP: Readonly<Record<string, [IntegrationSyncError['code'], number]>> = {
  CREDENTIAL_REVOKED: ['REAUTHORIZATION_REQUIRED', 409], CONNECTION_REVOKED: ['REAUTHORIZATION_REQUIRED', 409],
  TOKEN_VALIDATION_FAILED: ['REAUTHORIZATION_REQUIRED', 409], PROVIDER_EXECUTION_DISABLED: ['PROVIDER_EXECUTION_DISABLED', 403],
  UNAUTHORIZED: ['UNAUTHORIZED', 401], FORBIDDEN: ['FORBIDDEN', 403], TOOL_NOT_ALLOWED: ['FORBIDDEN', 403],
  CONNECTION_NOT_FOUND: ['CONNECTION_NOT_FOUND', 404], SOURCE_INTEGRATION_DISABLED: ['SOURCE_INTEGRATION_DISABLED', 404],
};

/** SSRF-safe Google Ads MCP URL validator (synthetic: loopback; live: operator-configured managed sidecar or public HTTPS sidecar, blocking Google-hosted/metadata/private hosts). */
export function resolveAllowedGoogleAdsMcpUrl(
  executionMode: Exclude<ProviderExecutionMode, 'disabled'>,
  rawUrl?: unknown,
  env: NodeJS.ProcessEnv = process.env,
  runtime?: Pick<RuntimeClassification, 'deploymentMode' | 'providerExecutionMode'>,
): string {
  const operatorSidecar = resolveOperatorGoogleAdsMcpSidecarUrl(env, runtime);
  const candidate = typeof rawUrl === 'string' && rawUrl.trim()
    ? rawUrl.trim()
    : (rawUrl === undefined || rawUrl === '' ? (operatorSidecar ?? '') : '');
  if (!candidate || candidate.length > 512 || /[\x00-\x1f\x7f\\]/.test(candidate) || /\.\.|%2e%2e/i.test(candidate)) {
    throw new GoogleAdsMcpConnectorError('BASE_URL_NOT_ALLOWED', 400, 'mcpServerUrl is required or invalid');
  }
  let parsed: URL;
  try { parsed = new URL(candidate); } catch { throw new GoogleAdsMcpConnectorError('BASE_URL_NOT_ALLOWED', 400, 'Invalid mcpServerUrl format'); }
  if (parsed.username || parsed.password || parsed.search || parsed.hash || parsed.pathname.includes('..')) {
    throw new GoogleAdsMcpConnectorError('BASE_URL_NOT_ALLOWED', 400, 'mcpServerUrl must not contain credentials, query, hash, or traversal');
  }
  if (executionMode === 'synthetic') {
    if (parsed.protocol !== 'http:' || (parsed.hostname !== '127.0.0.1' && parsed.hostname !== 'localhost')) {
      throw new GoogleAdsMcpConnectorError('BASE_URL_NOT_ALLOWED', 400, 'Synthetic mode only allows loopback http://127.0.0.1 or http://localhost');
    }
    return parsed.toString();
  }
  if (operatorSidecar && parsed.toString() === operatorSidecar) return operatorSidecar;
  if (parsed.protocol !== 'https:' || isForbiddenSelfHostedMcpHost(parsed.hostname)) {
    throw new GoogleAdsMcpConnectorError('BASE_URL_NOT_ALLOWED', 400, 'Live mode only allows public HTTPS operator-hosted Google Ads MCP sidecar origins (no fabricated Google-hosted MCP endpoint)');
  }
  return parsed.toString();
}

export function assertAllowedGoogleAdsMcpTool(
  toolName: unknown,
  annotations?: { readonly readOnlyHint?: boolean; readonly destructiveHint?: boolean },
): string {
  if (typeof toolName !== 'string' || !ALLOWED_GOOGLE_ADS_MCP_READ_ONLY_TOOLS.has(toolName) ||
    annotations?.destructiveHint === true || annotations?.readOnlyHint === false) {
    throw new GoogleAdsMcpConnectorError('TOOL_NOT_ALLOWED', 403, 'Requested MCP tool is not in the read-only allowlist');
  }
  return toolName;
}

/** Governed read-only Google Ads MCP Connector Service. */
export class GoogleAdsMcpConnectorService {
  private readonly destinationBridge: AdsConnectorDestinationBridge;

  constructor(
    private readonly source: GoogleAdsConnectorSourcePort | SourceIntegrationService,
    private readonly broker: CredentialBrokerPort = new AesGcmCredentialBroker(deriveCustodyKeyFromEnv(process.env, { allowEphemeralTestFallback: true })),
    private readonly fetcher: GoogleAdsHttpFetcher = defaultGoogleAdsFetcher,
    private readonly resolveRuntime: () => Pick<RuntimeClassification, 'deploymentMode' | 'providerExecutionMode' | 'liveProvidersAuthorized'> = () => resolveRuntimeClassification(),
    private readonly now: () => Date = () => new Date(),
    private readonly bindingRecorder: GoogleAdsLiveBindingRecorder | null = null,
    destinationBridge: AdsConnectorDestinationBridge | null = null,
    private readonly remoteRead?: GovernedMcpRead,
    private readonly env: NodeJS.ProcessEnv = process.env,
  ) {
    this.destinationBridge = destinationBridge ?? new AdsConnectorDestinationBridge(null, null);
  }

  async validateAndConnect(ctx: AuthContext | null, input: ConnectGoogleAdsMcpInput): Promise<GoogleAdsMcpConnectionResult> {
    const actor = this.requireAdmin(ctx);
    const executionMode = this.requireExecutionMode(actor, ['validate', 'read']);
    const customerId = this.validateCustomerId(input?.customerId);
    const mcpServerUrl = resolveAllowedGoogleAdsMcpUrl(executionMode, input?.mcpServerUrl, this.env, this.safeRuntime());
    const mcpToken = this.validateToken(input?.mcpToken);

    await this.probeReadOnlyToolsList(mcpServerUrl, mcpToken);
    const route: SourceConnection['route'] = executionMode === 'live' ? 'google-ads-live' : 'google-ads-synthetic';
    const connection = await this.callSource(() => this.source.createConnection(actor, { provider: 'google-ads', route, pageId: customerId }));
    const bundle: McpTokenBundle & { readonly loginCustomerId?: string } = {
      strategy: 'mcp-token', mcpServerUrl, mcpToken, pageId: customerId,
      ...(input?.loginCustomerId ? { loginCustomerId: this.validateCustomerId(input.loginCustomerId) } : {}),
    };
    const allowedCapabilities: readonly ConnectorCapability[] = ['read', 'validate', 'sync'];
    const metadata = await this.broker.store(actor, {
      workspaceId: actor.workspaceId, connectionId: connection.id, connectorId: GOOGLE_ADS_MCP_CONNECTOR_ID,
      resourceId: customerId, bundle, allowedCapabilities, allowedExecutionModes: [executionMode],
    });
    const recordLiveBinding = Boolean(this.bindingRecorder && executionMode === 'live');
    if (recordLiveBinding && this.bindingRecorder) {
      await this.bindingRecorder.bindReportingAccount(actor, {
        connectionId: connection.id, provider: 'google-ads', connectorId: GOOGLE_ADS_MCP_CONNECTOR_ID,
        accountScope: customerId, credentialVersion: metadata.credentialVersion, executionMode,
      });
    }
    return this.connectionResult(connection.id, customerId, mcpServerUrl, metadata.credentialVersion, 'active', executionMode, recordLiveBinding, metadata.rotatedAt);
  }

  async rotateToken(ctx: AuthContext | null, connectionId: string, input: RotateGoogleAdsMcpInput): Promise<GoogleAdsMcpConnectionResult> {
    const actor = this.requireAdmin(ctx);
    const executionMode = this.requireExecutionMode(actor, ['validate', 'read']);
    this.validateConnectionId(connectionId);
    const mcpToken = this.validateToken(input?.mcpToken);
    if (input?.expectedVersion !== undefined && (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 1)) {
      throw new GoogleAdsMcpConnectorError('INPUT_INVALID', 400, 'expectedVersion must be a positive integer');
    }
    const connection = await this.loadActiveConnection(actor, connectionId);
    this.assertConnectionExecutionMode(connection, executionMode);
    const lease = await this.resolveLease(actor, connection, 'validate', executionMode);
    const mcpServerUrl = resolveAllowedGoogleAdsMcpUrl(executionMode, input?.mcpServerUrl ?? lease.bundle.mcpServerUrl, this.env, this.safeRuntime());
    await this.probeReadOnlyToolsList(mcpServerUrl, mcpToken);

    const nextBundle: McpTokenBundle = { strategy: 'mcp-token', mcpServerUrl, mcpToken, pageId: connection.pageId };
    let metadata;
    try { metadata = await this.broker.rotate(actor, connection.id, nextBundle, input?.expectedVersion); }
    catch (error) { throw this.mapBrokerError(error); }
    const recordLiveBinding = Boolean(this.bindingRecorder && executionMode === 'live');
    if (recordLiveBinding && this.bindingRecorder) {
      await this.bindingRecorder.bindReportingAccount(actor, {
        connectionId: connection.id, provider: 'google-ads', connectorId: GOOGLE_ADS_MCP_CONNECTOR_ID,
        accountScope: connection.pageId, credentialVersion: metadata.credentialVersion, executionMode,
      });
    }
    return this.connectionResult(connection.id, connection.pageId, mcpServerUrl, metadata.credentialVersion, 'active', executionMode, recordLiveBinding, metadata.rotatedAt);
  }

  async revoke(ctx: AuthContext | null, connectionId: string): Promise<GoogleAdsMcpConnectionResult> {
    const actor = this.requireAdmin(ctx);
    const executionMode = this.requireExecutionMode(actor, ['validate', 'read']);
    this.validateConnectionId(connectionId);
    const connection = await this.callSource(() => this.source.connection(actor, connectionId));
    if (connection.workspaceId !== actor.workspaceId || connection.provider !== 'google-ads') {
      throw new GoogleAdsMcpConnectorError('CONNECTION_NOT_FOUND', 404);
    }
    let credentialVersion = 0;
    try { credentialVersion = (await this.broker.revoke(actor, connection.id)).credentialVersion; }
    catch (error) { if (!(error instanceof CredentialBrokerError && error.code === 'CREDENTIAL_NOT_FOUND')) throw this.mapBrokerError(error); }
    if (this.bindingRecorder?.revokeBinding) {
      try { await this.bindingRecorder.revokeBinding(actor, connection.id); }
      catch (error) { if ((error as { code?: string })?.code !== 'BINDING_NOT_FOUND') throw new GoogleAdsMcpConnectorError('PROVIDER_UNAVAILABLE', 503); }
    }
    await this.callSource(() => this.source.revokeConnection(actor, connection.id));
    return this.connectionResult(connection.id, connection.pageId, '', credentialVersion, 'revoked', executionMode, false, this.now().toISOString());
  }

  async discoverTools(ctx: AuthContext | null, connectionId: string): Promise<GoogleAdsMcpToolDiscoveryResult> {
    const actor = this.requireAdmin(ctx);
    const executionMode = this.requireExecutionMode(actor, ['discover', 'read']);
    this.validateConnectionId(connectionId);
    const connection = await this.loadActiveConnection(actor, connectionId);
    this.assertConnectionExecutionMode(connection, executionMode);
    const lease = await this.resolveLease(actor, connection, 'read', executionMode);
    const mcpServerUrl = resolveAllowedGoogleAdsMcpUrl(executionMode, lease.bundle.mcpServerUrl, this.env, this.safeRuntime());
    const rawTools = await this.probeReadOnlyToolsList(mcpServerUrl, lease.bundle.mcpToken);

    const allowedTools: GoogleAdsMcpDiscoveredTool[] = [];
    const blockedToolNames: string[] = [];
    for (const item of rawTools) {
      if (!isRecord(item)) continue;
      const name = typeof item.name === 'string' ? item.name.trim() : '';
      if (!name || /[\x00-\x1f\x7f]/.test(name)) continue;
      const ann = isRecord(item.annotations) ? item.annotations : undefined;
      if (ALLOWED_GOOGLE_ADS_MCP_READ_ONLY_TOOLS.has(name) && ann?.destructiveHint !== true && ann?.readOnlyHint !== false) {
        allowedTools.push({ name, description: typeof item.description === 'string' ? item.description.slice(0, 256) : null, readOnly: true });
      } else blockedToolNames.push(name);
    }
    return {
      connectionId: connection.id, provider: 'google-ads', connectorId: GOOGLE_ADS_MCP_CONNECTOR_ID,
      customerId: connection.pageId, executionMode, allowedTools, blockedToolNames, discoveredAt: this.now().toISOString(),
    };
  }

  async syncCampaigns(ctx: AuthContext | null, connectionId: string, input: SyncGoogleAdsMcpInput = {}): Promise<GoogleAdsMcpSyncResult> {
    const actor = this.requireAdmin(ctx);
    const executionMode = this.requireExecutionMode(actor, ['sync']);
    this.validateConnectionId(connectionId);
    const limit = input.limit ?? 20;
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_CAMPAIGNS_PER_SYNC) {
      throw new GoogleAdsMcpConnectorError('INPUT_INVALID', 400, `limit must be between 1 and ${MAX_CAMPAIGNS_PER_SYNC}`);
    }
    const toolName = assertAllowedGoogleAdsMcpTool(input.toolName ?? 'search');
    const connection = await this.loadActiveConnection(actor, connectionId);
    this.assertConnectionExecutionMode(connection, executionMode);
    const lease = await this.resolveLease(actor, connection, 'sync', executionMode);
    const mcpServerUrl = resolveAllowedGoogleAdsMcpUrl(executionMode, lease.bundle.mcpServerUrl, this.env, this.safeRuntime());

    const storedLoginCustomerId = (lease.bundle as McpTokenBundle & { readonly loginCustomerId?: string }).loginCustomerId;
    const loginCustomerId = input.loginCustomerId ? this.validateCustomerId(input.loginCustomerId) : storedLoginCustomerId;
    const structuredArgs = buildGoogleAdsFastMcpSearchArgs({ customerId: connection.pageId, limit, asOf: this.now(), toolName, loginCustomerId });
    const result = await this.jsonRpcCall(mcpServerUrl, lease.bundle.mcpToken, 'tools/call', { name: toolName, arguments: structuredArgs });
    if (result.isError === true) throw new GoogleAdsMcpConnectorError('PROVIDER_UNAVAILABLE', 502, 'Google Ads MCP tool returned an error');
    const rows = extractCampaignRowsFromMcpResult(result).slice(0, limit);
    const syncedAt = this.now().toISOString();
    const persistence = await this.destinationBridge.persistBatch({
      workspaceId: actor.workspaceId, connectionId: connection.id, connectorId: GOOGLE_ADS_MCP_CONNECTOR_ID,
      provider: 'google-ads', advertiserScope: connection.pageId, credentialVersion: lease.metadata.credentialVersion,
      executionMode, rows, queryShape: `google_ads.mcp.${toolName}`, syncedAt,
    });
    return {
      connectionId: connection.id, provider: 'google-ads', connectorId: GOOGLE_ADS_MCP_CONNECTOR_ID,
      customerId: connection.pageId, toolName, executionMode, campaignsCount: rows.length,
      attributionState: 'UNKNOWN', adMutationsAttempted: 0, completeness: 'UNKNOWN', syncedAt,
      persistence, syncOutcome: persistence.syncOutcome, cursorWatermark: persistence.cursorWatermark,
    };
  }

  private async probeReadOnlyToolsList(mcpServerUrl: string, token: string): Promise<unknown[]> {
    const result = await this.jsonRpcCall(mcpServerUrl, token, 'tools/list', {});
    if (!Array.isArray(result.tools)) {
      throw new GoogleAdsMcpConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'MCP tools/list missing tools array');
    }
    return result.tools;
  }

  private async jsonRpcCall(url: string, token: string, method: 'tools/list' | 'tools/call', params: Record<string, unknown>): Promise<Record<string, unknown>> {
    if (this.remoteRead && url.startsWith('https:')) {
      try {
        return await this.remoteRead(url, token, method, params);
      } catch (error) {
        const unauthorized = error instanceof Error && 'code' in error && error.code === 'MCP_BINDING_REVOKED';
        throw new GoogleAdsMcpConnectorError(unauthorized ? 'TOKEN_VALIDATION_FAILED' : 'PROVIDER_UNAVAILABLE', unauthorized ? 401 : 502);
      }
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), DEFAULT_TIMEOUT_MS);
    let response: GoogleAdsHttpResponse;
    try {
      response = await this.fetcher(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify({ jsonrpc: '2.0', id: `ns-gads-${method}`, method, params }),
        redirect: 'error',
        signal: controller.signal,
      });
    } catch { throw new GoogleAdsMcpConnectorError('PROVIDER_UNAVAILABLE', 502, 'Unable to reach Google Ads MCP endpoint'); }
    finally { clearTimeout(timer); }

    if (response.status === 401 || response.status === 403) {
      throw new GoogleAdsMcpConnectorError('TOKEN_VALIDATION_FAILED', 401, 'Google Ads MCP server rejected the token');
    }
    if (!response.ok) throw new GoogleAdsMcpConnectorError('PROVIDER_UNAVAILABLE', 502, `Google Ads MCP endpoint returned HTTP ${response.status}`);
    let payload: unknown;
    try { payload = await response.json(); } catch { throw new GoogleAdsMcpConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'Invalid JSON from Google Ads MCP endpoint'); }
    if (JSON.stringify(payload).includes(token)) throw new GoogleAdsMcpConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'Provider response failed safety check');
    if (!isRecord(payload) || payload.jsonrpc !== '2.0') throw new GoogleAdsMcpConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'Invalid JSON-RPC 2.0 envelope');
    if (isRecord(payload.error)) {
      const code = payload.error.code;
      if (code === -32001 || code === 401 || code === 403) throw new GoogleAdsMcpConnectorError('TOKEN_VALIDATION_FAILED', 401, 'Google Ads MCP RPC authentication failed');
      throw new GoogleAdsMcpConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'Google Ads MCP JSON-RPC error');
    }
    if (!isRecord(payload.result)) throw new GoogleAdsMcpConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'Missing JSON-RPC result object');
    return payload.result;
  }

  private requireAdmin(ctx: AuthContext | null): AuthContext {
    if (!ctx?.workspaceId || !ctx.userId) throw new GoogleAdsMcpConnectorError('UNAUTHORIZED', 401);
    if (ctx.isDemo || ctx.role !== 'admin') throw new GoogleAdsMcpConnectorError('FORBIDDEN', 403);
    return ctx;
  }
  private safeRuntime(): Pick<RuntimeClassification, 'deploymentMode' | 'providerExecutionMode'> | undefined {
    try { return this.resolveRuntime(); } catch { return undefined; }
  }
  private requireExecutionMode(actor: AuthContext, operations: readonly ScopedPilotReadOperation[]): Exclude<ProviderExecutionMode, 'disabled'> {
    try {
      const resolved = resolveScopedConnectorExecutionMode(this.resolveRuntime(), {
        workspaceId: actor.workspaceId, connectorId: GOOGLE_ADS_MCP_CONNECTOR_ID, operations, env: this.env, now: this.now(),
      });
      if (!resolved) throw new GoogleAdsMcpConnectorError('PROVIDER_EXECUTION_DISABLED', 403, 'Provider execution is disabled');
      return resolved;
    } catch (error) {
      if (error instanceof GoogleAdsMcpConnectorError) throw error;
      throw new GoogleAdsMcpConnectorError('PROVIDER_EXECUTION_DISABLED', 403, 'Runtime classification failed closed');
    }
  }
  private validateCustomerId(raw: unknown): string {
    try { return normalizeGoogleAdsCustomerId(raw, 'customerId'); }
    catch { throw new GoogleAdsMcpConnectorError('INPUT_INVALID', 400, 'customerId must contain exactly 10 digits'); }
  }
  private validateToken(token: unknown): string {
    if (typeof token !== 'string' || token.trim().length < 8 || token.trim().length > 2048 || /[\s\x00-\x1f\x7f]/.test(token.trim())) {
      throw new GoogleAdsMcpConnectorError('INPUT_INVALID', 400, 'mcpToken format is invalid');
    }
    return token.trim();
  }
  private validateConnectionId(connectionId: unknown): void {
    if (typeof connectionId !== 'string' || !UUID_RE.test(connectionId)) throw new GoogleAdsMcpConnectorError('INPUT_INVALID', 400, 'connectionId must be a valid UUID');
  }
  private assertConnectionExecutionMode(connection: SourceConnection, executionMode: Exclude<ProviderExecutionMode, 'disabled'>): void {
    const expectedRoute = executionMode === 'live' ? 'google-ads-live' : 'google-ads-synthetic';
    if (connection.route !== expectedRoute) throw new GoogleAdsMcpConnectorError('PROVIDER_EXECUTION_DISABLED', 403, 'Connection route does not match active execution mode');
  }
  private async loadActiveConnection(actor: AuthContext, connectionId: string): Promise<SourceConnection> {
    const connection = await this.callSource(() => this.source.connection(actor, connectionId));
    if (connection.workspaceId !== actor.workspaceId || connection.provider !== 'google-ads') throw new GoogleAdsMcpConnectorError('CONNECTION_NOT_FOUND', 404);
    if (connection.status !== 'active') throw new GoogleAdsMcpConnectorError('CONNECTION_REVOKED', 409, 'Connection has been revoked');
    return connection;
  }
  private async resolveLease(actor: AuthContext, connection: SourceConnection, capability: ConnectorCapability, executionMode: Exclude<ProviderExecutionMode, 'disabled'>): Promise<ResolvedCredentialLease<McpTokenBundle>> {
    try {
      return await this.broker.resolve<McpTokenBundle>({
        workspaceId: actor.workspaceId, connectionId: connection.id, connectorId: GOOGLE_ADS_MCP_CONNECTOR_ID,
        resourceId: connection.pageId, capability, executionMode, connectionStatus: connection.status,
      });
    } catch (error) { throw this.mapBrokerError(error); }
  }
  private async callSource<T>(fn: () => Promise<T>): Promise<T> {
    try { return await fn(); } catch (error) {
      const mapped = error instanceof SourceIntegrationError ? SOURCE_ERROR_MAP[error.code] : undefined;
      if (mapped) throw new GoogleAdsMcpConnectorError(mapped[0], mapped[1]);
      throw new GoogleAdsMcpConnectorError('PROVIDER_UNAVAILABLE', 503);
    }
  }
  private mapBrokerError(error: unknown): GoogleAdsMcpConnectorError {
    const mapped = error instanceof CredentialBrokerError ? BROKER_ERROR_MAP[error.code] : undefined;
    return mapped ? new GoogleAdsMcpConnectorError(mapped[0], mapped[1]) : new GoogleAdsMcpConnectorError('PROVIDER_UNAVAILABLE', 503);
  }
  private connectionResult(connectionId: string, customerId: string, mcpServerUrl: string, credentialVersion: number, status: 'active' | 'revoked', executionMode: Exclude<ProviderExecutionMode, 'disabled'>, liveBindingRecorded: boolean, validatedAt: string): GoogleAdsMcpConnectionResult {
    return { connectionId, provider: 'google-ads', connectorId: GOOGLE_ADS_MCP_CONNECTOR_ID, authStrategy: 'mcp-token', customerId, mcpServerUrl, credentialVersion, status, executionMode, liveBindingRecorded, validatedAt };
  }
}

export class GoogleAdsMcpSyncHandler implements ConnectorSyncHandler {
  readonly connectorId = GOOGLE_ADS_MCP_CONNECTOR_ID;
  constructor(
    private readonly connector: Pick<GoogleAdsMcpConnectorService, 'syncCampaigns'>,
    private readonly broker: Pick<CredentialBrokerPort, 'inspect'>,
  ) {}

  async canHandle(ctx: AuthContext, connection: SourceConnection): Promise<boolean> {
    if (connection.provider !== 'google-ads') return false;
    const meta = await this.broker.inspect(ctx, connection.id);
    return meta !== null && meta.connectorId === this.connectorId && meta.authStrategy === 'mcp-token';
  }

  async execute(ctx: AuthContext, connection: SourceConnection): Promise<ConnectorSyncDispatchOutcome> {
    try {
      const meta = await this.broker.inspect(ctx, connection.id);
      const synced = await this.connector.syncCampaigns(ctx, connection.id);
      const p = synced.persistence;
      const state = p.syncOutcome === 'partial_persistence'
        ? 'PARTIAL'
        : p.syncOutcome === 'reauthorization_required'
          ? 'REAUTHORIZATION_REQUIRED'
          : 'COMPLETED';
      return {
        connectorId: this.connectorId, state, recordsAcquired: synced.campaignsCount,
        counts: {
          pagesProcessed: 1, recordsAcquired: synced.campaignsCount, recordsPersisted: p.recordsPersisted,
          newlyAdmitted: p.newlyAdmitted, duplicates: p.duplicates, failedRecords: p.failedRecords,
        },
        completeness: synced.completeness, credentialVersion: meta?.credentialVersion ?? null,
        syncOutcome: synced.syncOutcome, cursorWatermark: synced.cursorWatermark,
        nextAction: formatAdsSyncNextAction('Google Ads MCP', p),
      };
    } catch (error) {
      const mapped = error instanceof GoogleAdsMcpConnectorError ? SYNC_ERROR_MAP[error.code] : undefined;
      if (mapped) throw new IntegrationSyncError(mapped[0], mapped[1], (error as Error).message);
      throw new IntegrationSyncError('SYNC_UNAVAILABLE', 503);
    }
  }
}

function extractCampaignRowsFromMcpResult(result: Record<string, unknown>): unknown[] {
  const pick = (o: unknown) => (
    Array.isArray(o) ? o
      : isRecord(o)
        ? (Array.isArray(o.results) ? o.results : Array.isArray(o.campaigns) ? o.campaigns : Array.isArray(o.data) ? o.data : null)
        : null
  );
  const direct = pick(result.structuredContent) ?? pick(result);
  if (direct) return direct;
  if (Array.isArray(result.content)) {
    for (const block of result.content) {
      if (!isRecord(block) || block.type !== 'text' || typeof block.text !== 'string') continue;
      let parsed: unknown;
      try { parsed = JSON.parse(block.text); } catch { throw new GoogleAdsMcpConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'Invalid JSON inside MCP text content'); }
      const found = pick(parsed);
      if (found) return found;
    }
  }
  throw new GoogleAdsMcpConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'MCP tools/call result missing campaign rows');
}

const isRecord = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

/** Builds upstream FastMCP `googleads/google-ads-mcp` structured schema for `search_search` / `search`. */
export function buildGoogleAdsFastMcpSearchArgs(input: {
  readonly customerId: string; readonly limit: number; readonly asOf: Date;
  readonly toolName: string; readonly loginCustomerId?: string;
}): Record<string, unknown> {
  const fields = GOOGLE_ADS_REPORTING_SELECT_FIELDS.split(',').map((f) => f.trim()).filter(Boolean);
  const conditions = ['segments.date DURING LAST_30_DAYS'];
  return {
    customer_id: input.customerId,
    resource: 'campaign',
    fields,
    conditions,
    limit: input.limit,
    ...(input.loginCustomerId ? { login_customer_id: input.loginCustomerId } : {}),
    ...(input.toolName === 'search_search' ? {} : { query: buildGoogleAdsReportingGaql({ limit: input.limit, asOf: input.asOf }) }),
  };
}
