import type { AuthContext } from '../../ports/auth';
import { CredentialBrokerError, type ConnectorCapability, type CredentialBrokerPort, type ResolvedCredentialLease, type SystemUserTokenBundle } from '../../ports/connector-credential-bundle';
import { IntegrationSyncError, type ConnectorSyncDispatchOutcome, type ConnectorSyncDispatchRequest, type ConnectorSyncHandler, type ConnectorSyncOutcome, type IntegrationSyncCompleteness } from '../../ports/integration-sync';
import type { ProviderExecutionMode, RuntimeClassification } from '../../ports/runtime-policy';
import { SourceIntegrationError, type SourceConnection } from '../../ports/source-observation';
import { resolveRuntimeClassification } from '../runtime/runtime-policy';
import type { SourceIntegrationService } from '../source-integration/source-integration.service';
import { AdsConnectorDestinationBridge, formatAdsSyncNextAction, type AdsBridgePersistResult } from './ads-connector-destination.bridge';
import { META_INSIGHTS_FIELDS, resolveMetaGraphApiVersion } from './ads-protocol-helpers';
import { subtractIsoDays } from './connector-checkpoint-window';
import { AdsCursorLoopError, AdsReadTransportError, assertCalendarDay, classifyMetaGraphError, META_HIERARCHY_FIELDS, paginateMetaCursorEdge, type MetaCompleteness, type MetaEffectiveAttributionSemantics, type MetaHierarchyEdge, type MetaOperationGrant, type MetaResumableEdgeInput, type MetaResumablePageResult } from './ads-read-contract';
import { AesGcmCredentialBroker, deriveCustodyKeyFromEnv } from './aes-gcm-credential-broker';
import { discoverMetaGraphAdAccounts, type MetaGraphNormalizedAccount } from './meta-graph-hybrid';
import { DEFAULT_META_INSIGHTS_MAX_PAGES, enrichMetaInsightsWithCampaigns, indexMetaCampaignMetadata } from './meta-insights-enrichment';
import { resolveScopedConnectorExecutionMode, type ScopedPilotReadOperation } from './provider-scoped-activation';

export type { MetaCompleteness, MetaEffectiveAttributionSemantics, MetaHierarchyEdge, MetaOperationGrant, MetaResumableEdgeInput, MetaResumablePageResult };

export const META_SYSTEM_USER_CONNECTOR_SERVICE = Symbol('META_SYSTEM_USER_CONNECTOR_SERVICE');
export const META_SYSTEM_USER_CONNECTOR_ID = 'meta-system-user-token';

const DEFAULT_LIVE_BASE_URL = 'https://graph.facebook.com';
const ALLOWED_LIVE_ORIGINS: ReadonlySet<string> = new Set([DEFAULT_LIVE_BASE_URL]);
const META_READ_SCOPES: readonly string[] = ['ads_read'];
const UUID_RE = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const GRAPH_ENTITY_ID_RE = /^\d{1,32}$/;
const BUSINESS_ID_RE = /^[A-Za-z0-9._:-]{1,128}$/;
const MAX_PAGE_SIZE = 500;
const MAX_RESUMABLE_PAGES = 50;
const DEFAULT_TIMEOUT_MS = 10_000;
const NON_ADDITIVE_META_METRICS: ReadonlySet<string> = new Set(['reach', 'frequency']);

export type MetaSystemUserConnectorErrorCode =
  | 'UNAUTHORIZED' | 'FORBIDDEN' | 'INPUT_INVALID' | 'PROVIDER_EXECUTION_DISABLED'
  | 'BASE_URL_NOT_ALLOWED' | 'TOKEN_VALIDATION_FAILED' | 'RATE_LIMITED' | 'CONNECTION_NOT_FOUND'
  | 'CONNECTION_REVOKED' | 'CREDENTIAL_REVOKED' | 'CREDENTIAL_VERSION_CONFLICT'
  | 'PROVIDER_UNAVAILABLE' | 'PROVIDER_RESPONSE_INVALID' | 'SOURCE_INTEGRATION_DISABLED';

export class MetaSystemUserConnectorError extends Error {
  constructor(readonly code: MetaSystemUserConnectorErrorCode, readonly status: number, message?: string) {
    super(message ?? code);
    this.name = 'MetaSystemUserConnectorError';
  }
}

export interface MetaGraphHttpResponse { readonly status: number; readonly ok: boolean; readonly json: () => Promise<unknown>; }
export type MetaGraphHttpFetcher = (url: string, init: { readonly method: 'GET' | 'POST'; readonly headers: Record<string, string>; readonly body?: string; readonly redirect: 'error'; readonly signal?: AbortSignal }) => Promise<MetaGraphHttpResponse>;
export interface LiveAdsBindingRecorder {
  bindReportingAccount(ctx: AuthContext, input: {
    readonly connectionId: string; readonly provider: 'meta-ads' | 'tiktok-ads' | 'google-ads'; readonly connectorId: string;
    readonly accountScope: string; readonly credentialVersion: number; readonly executionMode: Exclude<ProviderExecutionMode, 'disabled'>;
  }): Promise<unknown>;
  revokeBinding?(ctx: AuthContext, connectionId: string): Promise<unknown>;
}
export interface DiscoverMetaSystemUserAccountsInput { readonly systemUserToken: string; readonly baseUrl?: string; }
export interface ConnectMetaSystemUserInput { readonly adAccountId: string; readonly systemUserToken: string; readonly businessId?: string; readonly baseUrl?: string; }
export interface RotateMetaSystemUserInput { readonly systemUserToken: string; readonly businessId?: string; readonly baseUrl?: string; readonly expectedVersion?: number; }
export interface SyncMetaInsightsInput {
  readonly limit?: number; readonly pageSize?: number; readonly maxPages?: number; readonly cursor?: string | null;
  readonly level?: 'account' | 'campaign' | 'adset' | 'ad'; readonly actionReportTime?: 'conversion' | 'impression' | 'mixed';
  readonly useUnifiedAttributionSetting?: boolean;
  readonly syncWindowDays?: number;
  readonly timeRange?: { readonly since: string; readonly until: string };
}
export interface CreateMetaAsyncReportTaskInput {
  readonly grantedOperations?: readonly MetaOperationGrant[]; readonly level: 'account' | 'campaign' | 'adset' | 'ad';
  readonly timeRange: { readonly since: string; readonly until: string }; readonly fields?: readonly string[];
  readonly actionReportTime?: 'conversion' | 'impression' | 'mixed'; readonly useUnifiedAttributionSetting?: boolean;
}
export interface MetaAsyncReportTaskResult {
  readonly reportRunId: string; readonly adAccountId: string; readonly status: 'SCHEDULED';
  readonly adMutationsAttempted: 0; readonly effectiveAttributionSemantics: MetaEffectiveAttributionSemantics;
}
export interface MetaSystemUserConnectionResult {
  readonly connectionId: string; readonly provider: 'meta-ads'; readonly connectorId: typeof META_SYSTEM_USER_CONNECTOR_ID;
  readonly authStrategy: 'system-user-token'; readonly adAccountId: string; readonly accountName: string | null;
  readonly currency: string | null; readonly credentialVersion: number; readonly status: 'active' | 'revoked';
  readonly executionMode: Exclude<ProviderExecutionMode, 'disabled'>; readonly liveBindingRecorded: boolean; readonly validatedAt: string;
}
export interface MetaInsightsSyncResult {
  readonly connectionId: string; readonly provider: 'meta-ads'; readonly connectorId: typeof META_SYSTEM_USER_CONNECTOR_ID;
  readonly adAccountId: string; readonly executionMode: Exclude<ProviderExecutionMode, 'disabled'>; readonly insightsCount: number;
  /** OPEN: MM-1 — Attribution remains explicitly UNKNOWN; never inferred from insights. */
  readonly attributionState: 'UNKNOWN'; readonly adMutationsAttempted: 0; readonly completeness: MetaCompleteness;
  readonly nextCursor: string | null; readonly hasMore: boolean; readonly pagesProcessed: number;
  readonly effectiveAttributionSemantics: MetaEffectiveAttributionSemantics; readonly syncedAt: string;
  readonly persistence: AdsBridgePersistResult; readonly syncOutcome: ConnectorSyncOutcome; readonly cursorWatermark: string | null;
}
export interface MetaSystemUserConnectorSourcePort {
  createConnection(ctx: AuthContext, input: Pick<SourceConnection, 'provider' | 'route' | 'pageId'>): Promise<SourceConnection>;
  connection(ctx: AuthContext, id: string): Promise<SourceConnection>;
  revokeConnection(ctx: AuthContext, id: string): Promise<SourceConnection>;
}
interface MetaSystemUserStoredBundle extends SystemUserTokenBundle {
  readonly adAccountId: string; readonly baseUrl: string; readonly currency?: string | null;
}

const BROKER_ERROR_MAP: Readonly<Record<string, [MetaSystemUserConnectorErrorCode, number]>> = {
  CREDENTIAL_REVOKED: ['CREDENTIAL_REVOKED', 403], CREDENTIAL_CONNECTION_INACTIVE: ['CREDENTIAL_REVOKED', 403],
  CREDENTIAL_VERSION_CONFLICT: ['CREDENTIAL_VERSION_CONFLICT', 409], CREDENTIAL_NOT_FOUND: ['CONNECTION_NOT_FOUND', 404],
  FORBIDDEN: ['FORBIDDEN', 403], CREDENTIAL_SCOPE_MISMATCH: ['FORBIDDEN', 403],
  CREDENTIAL_CAPABILITY_DENIED: ['FORBIDDEN', 403], CREDENTIAL_EXECUTION_MODE_DENIED: ['PROVIDER_EXECUTION_DISABLED', 403],
};
const SOURCE_ERROR_MAP: Readonly<Record<string, [MetaSystemUserConnectorErrorCode, number]>> = {
  CONNECTION_NOT_FOUND: ['CONNECTION_NOT_FOUND', 404], CONNECTION_REVOKED: ['CONNECTION_REVOKED', 409],
  SOURCE_INTEGRATION_DISABLED: ['SOURCE_INTEGRATION_DISABLED', 404], UNAUTHORIZED: ['UNAUTHORIZED', 401],
  FORBIDDEN: ['FORBIDDEN', 403], INPUT_INVALID: ['INPUT_INVALID', 400], SOURCE_SCOPE_MISMATCH: ['PROVIDER_EXECUTION_DISABLED', 403],
};
const SYNC_ERROR_MAP: Readonly<Record<string, [IntegrationSyncError['code'], number]>> = {
  CREDENTIAL_REVOKED: ['REAUTHORIZATION_REQUIRED', 409], CONNECTION_REVOKED: ['REAUTHORIZATION_REQUIRED', 409],
  TOKEN_VALIDATION_FAILED: ['REAUTHORIZATION_REQUIRED', 409], RATE_LIMITED: ['SYNC_UNAVAILABLE', 429],
  PROVIDER_EXECUTION_DISABLED: ['PROVIDER_EXECUTION_DISABLED', 403], UNAUTHORIZED: ['UNAUTHORIZED', 401],
  FORBIDDEN: ['FORBIDDEN', 403], CONNECTION_NOT_FOUND: ['CONNECTION_NOT_FOUND', 404], SOURCE_INTEGRATION_DISABLED: ['SOURCE_INTEGRATION_DISABLED', 404],
};

export const defaultMetaGraphFetcher: MetaGraphHttpFetcher = async (url, init) => {
  const res = await fetch(url, init);
  return { status: res.status, ok: res.ok, json: () => res.json() };
};

/** Refuses non-additive Meta summation (reach/frequency across rows or parent/child cross-level rollups). */
export function assertSafeMetaMetricAggregation(metrics: readonly string[], ctx: { readonly multipleRows?: boolean; readonly crossLevel?: boolean }): void {
  if (ctx.crossLevel) throw new MetaSystemUserConnectorError('INPUT_INVALID', 400, 'Summing Meta metrics across parent and child levels is forbidden');
  if (ctx.multipleRows) {
    const forbidden = metrics.filter((m) => NON_ADDITIVE_META_METRICS.has(m));
    if (forbidden.length > 0) throw new MetaSystemUserConnectorError('INPUT_INVALID', 400, `Cannot sum non-additive Meta metrics across rows: ${forbidden.join(', ')}`);
  }
}

/** Normalizes a Meta Ad Account ID (`1000001` or `act_1000001`) to canonical `act_<digits>`. */
export function normalizeMetaAdAccountId(raw: unknown): string {
  if (typeof raw !== 'string') throw new MetaSystemUserConnectorError('INPUT_INVALID', 400, 'adAccountId must be a string');
  const numeric = raw.trim().replace(/^act_/, '');
  if (!GRAPH_ENTITY_ID_RE.test(numeric)) throw new MetaSystemUserConnectorError('INPUT_INVALID', 400, 'adAccountId must be numeric or act_<digits>');
  return `act_${numeric}`;
}

/** SSRF-safe Meta Graph API origin allowlist (live: https://graph.facebook.com; synthetic: loopback). */
export function resolveAllowedMetaGraphBaseUrl(executionMode: Exclude<ProviderExecutionMode, 'disabled'>, rawBaseUrl?: string): string {
  const candidate = rawBaseUrl?.trim();
  const parse = (raw: string): URL => { try { return new URL(raw); } catch { throw new MetaSystemUserConnectorError('BASE_URL_NOT_ALLOWED', 400, 'Invalid baseUrl format'); } };
  if (executionMode === 'synthetic') {
    if (!candidate) throw new MetaSystemUserConnectorError('BASE_URL_NOT_ALLOWED', 400, 'baseUrl must be loopback http://127.0.0.1 in synthetic mode');
    const p = parse(candidate);
    if (p.protocol !== 'http:' || (p.hostname !== '127.0.0.1' && p.hostname !== 'localhost') || p.username || p.password || p.search || p.hash || (p.pathname !== '/' && p.pathname !== '')) {
      throw new MetaSystemUserConnectorError('BASE_URL_NOT_ALLOWED', 400, 'Synthetic mode only allows loopback http://127.0.0.1 or http://localhost');
    }
    return p.origin;
  }
  const p = parse(candidate || DEFAULT_LIVE_BASE_URL);
  if (p.protocol !== 'https:' || p.username || p.password || p.search || p.hash || (p.pathname !== '/' && p.pathname !== '') || !ALLOWED_LIVE_ORIGINS.has(p.origin)) {
    throw new MetaSystemUserConnectorError('BASE_URL_NOT_ALLOWED', 400, 'Live mode only allows https://graph.facebook.com');
  }
  return p.origin;
}

const buildSemantics = (opts?: { readonly actionReportTime?: 'conversion' | 'impression' | 'mixed'; readonly useUnifiedAttributionSetting?: boolean }): MetaEffectiveAttributionSemantics =>
  Object.freeze({ apiVersion: resolveMetaGraphApiVersion(), actionReportTime: opts?.actionReportTime ?? 'provider_default', useUnifiedAttributionSetting: opts?.useUnifiedAttributionSetting ?? null, nonAdditiveMetrics: Object.freeze(['reach', 'frequency'] as const), allowCrossLevelSummation: false });

/** Read-only Meta Business System User Token Connector Service (§5, §7, META01). */
export class MetaSystemUserConnectorService {
  private readonly destinationBridge: AdsConnectorDestinationBridge;
  constructor(
    private readonly source: MetaSystemUserConnectorSourcePort | SourceIntegrationService,
    private readonly broker: CredentialBrokerPort = new AesGcmCredentialBroker(deriveCustodyKeyFromEnv(process.env, { allowEphemeralTestFallback: true })),
    private readonly fetcher: MetaGraphHttpFetcher = defaultMetaGraphFetcher,
    private readonly resolveRuntime: () => Pick<RuntimeClassification, 'deploymentMode' | 'providerExecutionMode' | 'liveProvidersAuthorized'> = () => resolveRuntimeClassification(),
    private readonly now: () => Date = () => new Date(),
    private readonly bindingRecorder: LiveAdsBindingRecorder | null = null,
    destinationBridge: AdsConnectorDestinationBridge | null = null,
  ) { this.destinationBridge = destinationBridge ?? new AdsConnectorDestinationBridge(null, null); }

  async discoverAdAccounts(ctx: AuthContext | null, input: DiscoverMetaSystemUserAccountsInput): Promise<{ readonly accounts: readonly MetaGraphNormalizedAccount[] }> {
    const actor = this.requireAdmin(ctx);
    const executionMode = this.requireExecutionMode(actor, ['discover']);
    const token = this.validateToken(input?.systemUserToken);
    const baseUrl = resolveAllowedMetaGraphBaseUrl(executionMode, input?.baseUrl);
    try {
      const accounts = await discoverMetaGraphAdAccounts(token, async (url, init) => {
        const res = await this.fetcher(url, { method: 'GET', headers: (init.headers ?? {}) as Record<string, string>, redirect: 'error', signal: init.signal ?? undefined });
        return { status: res.status, ok: res.ok, json: () => res.json() } as unknown as Response;
      }, { baseUrl, timeoutMs: DEFAULT_TIMEOUT_MS, now: this.now });
      return Object.freeze({ accounts });
    } catch (err) {
      if (err instanceof MetaSystemUserConnectorError) throw err;
      const code = err && typeof err === 'object' && 'code' in err ? String((err as { code: unknown }).code) : '';
      if (code === 'TOKEN_VALIDATION_FAILED') throw new MetaSystemUserConnectorError('TOKEN_VALIDATION_FAILED', 422, 'Meta Graph API rejected the System User token');
      if (err && typeof err === 'object' && 'status' in err && (err as { status: unknown }).status === 429) throw new MetaSystemUserConnectorError('RATE_LIMITED', 429, 'Meta Graph API rate limit exceeded; retry later');
      throw new MetaSystemUserConnectorError('PROVIDER_UNAVAILABLE', 502, err instanceof Error ? err.message : 'Meta Graph API discovery failed');
    }
  }

  async validateAndConnect(ctx: AuthContext | null, input: ConnectMetaSystemUserInput): Promise<MetaSystemUserConnectionResult> {
    const actor = this.requireAdmin(ctx);
    const executionMode = this.requireExecutionMode(actor, ['validate', 'read']);
    const adAccountId = normalizeMetaAdAccountId(input?.adAccountId);
    const token = this.validateToken(input?.systemUserToken);
    const businessId = this.validateOptionalBusinessId(input?.businessId);
    const baseUrl = resolveAllowedMetaGraphBaseUrl(executionMode, input?.baseUrl);
    const probed = await this.probeAdAccount(baseUrl, adAccountId, token);
    const route: SourceConnection['route'] = executionMode === 'live' ? 'meta-ads-live' : 'meta-ads-reporting';
    const connection = await this.callSource(() => this.source.createConnection(actor, { provider: 'meta-ads', route, pageId: adAccountId }));
    const bundle: MetaSystemUserStoredBundle = { strategy: 'system-user-token', systemUserToken: token, businessId, scopes: META_READ_SCOPES, adAccountId, baseUrl, currency: probed.currency };
    const metadata = await this.broker.store(actor, { workspaceId: actor.workspaceId, connectionId: connection.id, connectorId: META_SYSTEM_USER_CONNECTOR_ID, resourceId: adAccountId, bundle, allowedCapabilities: ['read', 'validate', 'sync'], allowedExecutionModes: [executionMode] });
    await this.recordBinding(actor, connection.id, adAccountId, metadata.credentialVersion, executionMode);
    return this.connectionResult(connection.id, adAccountId, probed.name, probed.currency, metadata.credentialVersion, 'active', executionMode, Boolean(this.bindingRecorder), metadata.rotatedAt);
  }

  async rotateToken(ctx: AuthContext | null, connectionId: string, input: RotateMetaSystemUserInput): Promise<MetaSystemUserConnectionResult> {
    const actor = this.requireAdmin(ctx);
    const executionMode = this.requireExecutionMode(actor, ['validate', 'read']);
    this.validateConnectionId(connectionId);
    const token = this.validateToken(input?.systemUserToken);
    if (input?.expectedVersion !== undefined && (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 1)) {
      throw new MetaSystemUserConnectorError('INPUT_INVALID', 400, 'expectedVersion must be a positive integer');
    }
    const { connection, lease, baseUrl } = await this.prepareLease(actor, connectionId, 'validate', executionMode, input?.baseUrl);
    const businessId = input?.businessId !== undefined ? this.validateOptionalBusinessId(input.businessId) : lease.bundle.businessId;
    const probed = await this.probeAdAccount(baseUrl, connection.pageId, token);
    const nextBundle: MetaSystemUserStoredBundle = { strategy: 'system-user-token', systemUserToken: token, businessId, scopes: META_READ_SCOPES, adAccountId: connection.pageId, baseUrl, currency: probed.currency ?? lease.bundle.currency ?? null };
    let metadata;
    try { metadata = await this.broker.rotate(actor, connection.id, nextBundle, input?.expectedVersion); } catch (error) { throw this.mapBrokerError(error); }
    await this.recordBinding(actor, connection.id, connection.pageId, metadata.credentialVersion, executionMode);
    return this.connectionResult(connection.id, connection.pageId, probed.name, probed.currency, metadata.credentialVersion, 'active', executionMode, Boolean(this.bindingRecorder), metadata.rotatedAt);
  }

  async revoke(ctx: AuthContext | null, connectionId: string): Promise<MetaSystemUserConnectionResult> {
    const actor = this.requireAdmin(ctx);
    const executionMode = this.requireExecutionMode(actor, ['validate', 'read']);
    this.validateConnectionId(connectionId);
    const connection = await this.callSource(() => this.source.connection(actor, connectionId));
    if (connection.workspaceId !== actor.workspaceId || connection.provider !== 'meta-ads') throw new MetaSystemUserConnectorError('CONNECTION_NOT_FOUND', 404);
    let credentialVersion = 0;
    try { credentialVersion = (await this.broker.revoke(actor, connection.id)).credentialVersion; }
    catch (error) { if (!(error instanceof CredentialBrokerError && error.code === 'CREDENTIAL_NOT_FOUND')) throw this.mapBrokerError(error); }
    if (this.bindingRecorder?.revokeBinding) {
      try { await this.bindingRecorder.revokeBinding(actor, connection.id); }
      catch (error) { if ((error as { code?: string })?.code !== 'BINDING_NOT_FOUND') throw new MetaSystemUserConnectorError('PROVIDER_UNAVAILABLE', 503); }
    }
    await this.callSource(() => this.source.revokeConnection(actor, connection.id));
    return this.connectionResult(connection.id, connection.pageId, null, null, credentialVersion, 'revoked', executionMode, false, this.now().toISOString());
  }

  /** META01: Resumable cursor-based reader across Account -> Campaign -> AdSet -> Ad -> Creative -> Insights & Lead Forms. */
  async readResumableEdge(ctx: AuthContext | null, connectionId: string, input: MetaResumableEdgeInput): Promise<MetaResumablePageResult> {
    const actor = this.requireAdmin(ctx);
    const executionMode = this.requireExecutionMode(actor, ['read']);
    this.validateConnectionId(connectionId);
    const pageSize = this.validateIntRange(input.pageSize ?? 100, 1, MAX_PAGE_SIZE, 'limit/pageSize');
    const maxPages = this.validateIntRange(input.maxPages ?? DEFAULT_META_INSIGHTS_MAX_PAGES, 1, MAX_RESUMABLE_PAGES, 'maxPages');
    const { connection, lease, baseUrl } = await this.prepareLease(actor, connectionId, 'read', executionMode);
    const semantics = buildSemantics(input);
    if (input.edge === 'account') {
      const url = new URL(`/${semantics.apiVersion}/${encodeURIComponent(connection.pageId)}`, baseUrl);
      url.searchParams.set('fields', META_HIERARCHY_FIELDS.account);
      const payload = await this.executeBoundedRequest(url.toString(), lease.bundle.systemUserToken, 'GET');
      if (!isRecord(payload) || typeof payload.id !== 'string') throw new MetaSystemUserConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'Meta account metadata response invalid');
      return { edge: 'account', rows: [payload], pagesProcessed: 1, nextCursor: null, hasMore: false, completeness: 'COMPLETE', effectiveAttributionSemantics: semantics };
    }
    const firstUrl = this.buildEdgeUrl(baseUrl, connection.pageId, input, pageSize, semantics.apiVersion);
    return this.runPaginatedEdge(baseUrl, firstUrl, lease.bundle.systemUserToken, input.edge, maxPages, input.cursor ?? null, semantics);
  }

  /** META01: Explicit operation-gated async report task creation (POST /{ad_account_id}/insights). Refused under GET-only grants. */
  async createAsyncReportTask(ctx: AuthContext | null, connectionId: string, input: CreateMetaAsyncReportTaskInput): Promise<MetaAsyncReportTaskResult> {
    const actor = this.requireAdmin(ctx);
    const executionMode = this.requireExecutionMode(actor, ['read']);
    this.validateConnectionId(connectionId);
    if (!Array.isArray(input?.grantedOperations) || !input.grantedOperations.includes('async_report_task')) {
      throw new MetaSystemUserConnectorError('FORBIDDEN', 403, 'Async report task creation (POST /insights) requires explicit async_report_task grant; refused under GET-only grant');
    }
    let since: string; let until: string;
    try {
      since = assertCalendarDay(input.timeRange?.since); until = assertCalendarDay(input.timeRange?.until);
      if (until < since) throw new TypeError('timeRange.until must be >= timeRange.since');
    } catch (err) { throw new MetaSystemUserConnectorError('INPUT_INVALID', 400, err instanceof Error ? err.message : 'Invalid timeRange'); }
    const { connection, lease, baseUrl } = await this.prepareLease(actor, connectionId, 'read', executionMode);
    const semantics = buildSemantics(input);
    const url = new URL(`/${semantics.apiVersion}/${encodeURIComponent(connection.pageId)}/insights`, baseUrl);
    const form = new URLSearchParams({ level: input.level, time_increment: '1', fields: input.fields?.length ? input.fields.join(',') : META_INSIGHTS_FIELDS, time_range: JSON.stringify({ since, until }) });
    if (input.actionReportTime) form.set('action_report_time', input.actionReportTime);
    if (input.useUnifiedAttributionSetting !== undefined) form.set('use_unified_attribution_setting', String(input.useUnifiedAttributionSetting));
    const payload = await this.executeBoundedRequest(url.toString(), lease.bundle.systemUserToken, 'POST', form.toString());
    const reportRunId = isRecord(payload) && typeof payload.report_run_id === 'string' && GRAPH_ENTITY_ID_RE.test(payload.report_run_id.trim()) ? payload.report_run_id.trim() : null;
    if (!reportRunId) throw new MetaSystemUserConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'Meta async report response missing valid report_run_id');
    return { reportRunId, adAccountId: connection.pageId, status: 'SCHEDULED', adMutationsAttempted: 0, effectiveAttributionSemantics: semantics };
  }

  async syncInsights(ctx: AuthContext | null, connectionId: string, input: SyncMetaInsightsInput = {}): Promise<MetaInsightsSyncResult> {
    const actor = this.requireAdmin(ctx);
    const executionMode = this.requireExecutionMode(actor, ['sync']);
    this.validateConnectionId(connectionId);
    const pageSize = this.validateIntRange(input.pageSize ?? input.limit ?? 100, 1, MAX_PAGE_SIZE, 'limit/pageSize');
    const maxPages = this.validateIntRange(input.maxPages ?? DEFAULT_META_INSIGHTS_MAX_PAGES, 1, MAX_RESUMABLE_PAGES, 'maxPages');
    const { connection, lease, baseUrl } = await this.prepareLease(actor, connectionId, 'sync', executionMode);
    const semantics = buildSemantics(input);
    const effectiveTimeRange = input.timeRange ?? (input.syncWindowDays !== undefined
      ? (() => {
          const until = subtractIsoDays(this.now().toISOString().slice(0, 10), 1);
          return { since: subtractIsoDays(until, Math.max(1, Math.min(365, Math.trunc(input.syncWindowDays))) - 1), until };
        })()
      : undefined);
    const insightsUrl = this.buildEdgeUrl(baseUrl, connection.pageId, {
      edge: 'insights', level: input.level ?? 'campaign', actionReportTime: input.actionReportTime,
      useUnifiedAttributionSetting: input.useUnifiedAttributionSetting, ...(effectiveTimeRange ? { timeRange: effectiveTimeRange } : {}),
    }, pageSize, semantics.apiVersion);
    const insightsResult = await this.runPaginatedEdge(baseUrl, insightsUrl, lease.bundle.systemUserToken, 'insights', maxPages, input.cursor ?? null, semantics);

    let rows: unknown[] = insightsResult.rows as unknown[];
    let activePage = insightsResult;
    if (insightsResult.rows.length > 0) {
      try {
        const discUrl = this.buildEdgeUrl(baseUrl, connection.pageId, { edge: 'campaigns' }, Math.max(pageSize, 100), semantics.apiVersion);
        const discovery = await this.runPaginatedEdge(baseUrl, discUrl, lease.bundle.systemUserToken, 'campaigns', maxPages, null, semantics);
        rows = enrichMetaInsightsWithCampaigns(insightsResult.rows, indexMetaCampaignMetadata(discovery.rows));
      } catch { /* non-fatal enrichment; never fabricate missing campaign names */ }
    } else {
      const discUrl = this.buildEdgeUrl(baseUrl, connection.pageId, { edge: 'campaigns' }, pageSize, semantics.apiVersion);
      activePage = await this.runPaginatedEdge(baseUrl, discUrl, lease.bundle.systemUserToken, 'campaigns', maxPages, input.cursor ?? null, semantics);
      rows = activePage.rows as unknown[];
    }
    const queryShape = insightsResult.rows.length > 0 ? 'meta_ads.system_user.insights' : 'meta_ads.system_user.campaigns';
    const syncedAt = this.now().toISOString();
    const persistence = await this.destinationBridge.persistBatch({
      workspaceId: actor.workspaceId, connectionId: connection.id, connectorId: META_SYSTEM_USER_CONNECTOR_ID,
      provider: 'meta-ads', advertiserScope: connection.pageId, credentialVersion: lease.metadata.credentialVersion,
      executionMode, rows, accountCurrency: lease.bundle.currency ?? null, queryShape, syncedAt,
    });
    return {
      connectionId: connection.id, provider: 'meta-ads', connectorId: META_SYSTEM_USER_CONNECTOR_ID,
      adAccountId: connection.pageId, executionMode, insightsCount: rows.length,
      attributionState: 'UNKNOWN', adMutationsAttempted: 0, completeness: activePage.completeness,
      nextCursor: activePage.nextCursor, hasMore: activePage.hasMore, pagesProcessed: activePage.pagesProcessed,
      effectiveAttributionSemantics: semantics, syncedAt, persistence, syncOutcome: persistence.syncOutcome,
      cursorWatermark: activePage.nextCursor ?? persistence.cursorWatermark,
    };
  }

  private buildEdgeUrl(baseUrl: string, adAccountId: string, input: MetaResumableEdgeInput, pageSize: number, apiVersion: string): URL {
    let path: string;
    if (input.edge === 'leadgen_forms') {
      const pid = typeof input.pageId === 'string' ? input.pageId.trim() : '';
      if (!GRAPH_ENTITY_ID_RE.test(pid)) throw new MetaSystemUserConnectorError('INPUT_INVALID', 400, 'leadgen_forms requires a numeric Meta pageId');
      path = `/${apiVersion}/${encodeURIComponent(pid)}/leadgen_forms`;
    } else { path = `/${apiVersion}/${encodeURIComponent(adAccountId)}/${input.edge}`; }
    const url = new URL(path, baseUrl);
    if (input.edge === 'insights') {
      url.searchParams.set('level', input.level ?? 'campaign');
      url.searchParams.set('time_increment', '1');
      url.searchParams.set('fields', META_INSIGHTS_FIELDS);
      if (input.actionReportTime) url.searchParams.set('action_report_time', input.actionReportTime);
      if (input.useUnifiedAttributionSetting !== undefined) url.searchParams.set('use_unified_attribution_setting', String(input.useUnifiedAttributionSetting));
      if (input.timeRange) url.searchParams.set('time_range', JSON.stringify({ since: assertCalendarDay(input.timeRange.since), until: assertCalendarDay(input.timeRange.until) }));
    } else { url.searchParams.set('fields', META_HIERARCHY_FIELDS[input.edge as Exclude<MetaHierarchyEdge, 'insights'>]); }
    url.searchParams.set('limit', String(pageSize));
    return url;
  }

  private async runPaginatedEdge(baseUrl: string, firstUrl: URL, token: string, edge: MetaHierarchyEdge, maxPages: number, initialCursor: string | null, semantics: MetaEffectiveAttributionSemantics): Promise<MetaResumablePageResult> {
    try {
      return await paginateMetaCursorEdge({ baseUrl, firstUrl, edge, maxPages, initialCursor, semantics, executeGet: (u) => this.executeBoundedRequest(u, token, 'GET') });
    } catch (err) {
      if (err instanceof MetaSystemUserConnectorError) throw err;
      if (err instanceof AdsCursorLoopError) throw new MetaSystemUserConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'Meta Graph pagination repeated cursor; aborted fail-closed');
      if (err instanceof AdsReadTransportError && err.code === 'BASE_URL_NOT_ALLOWED') throw new MetaSystemUserConnectorError('BASE_URL_NOT_ALLOWED', 400, err.message);
      if (err instanceof TypeError) throw new MetaSystemUserConnectorError('INPUT_INVALID', 400, err.message);
      throw new MetaSystemUserConnectorError('PROVIDER_RESPONSE_INVALID', 502, err instanceof Error ? err.message : 'Meta Graph pagination failed');
    }
  }

  private async probeAdAccount(baseUrl: string, adAccountId: string, token: string): Promise<{ readonly name: string | null; readonly currency: string | null }> {
    const url = new URL(`/${resolveMetaGraphApiVersion()}/${encodeURIComponent(adAccountId)}`, baseUrl);
    url.searchParams.set('fields', 'id,name,currency');
    const payload = await this.executeBoundedRequest(url.toString(), token, 'GET');
    if (!isRecord(payload) || typeof payload.id !== 'string' || !payload.id.trim()) throw new MetaSystemUserConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'Meta ad account probe missing id');
    if ((payload.id.startsWith('act_') ? payload.id : `act_${payload.id}`) !== adAccountId) throw new MetaSystemUserConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'Meta ad account id mismatch');
    return {
      name: typeof payload.name === 'string' ? payload.name.replace(/[\x00-\x1f\x7f]/g, '').slice(0, 128) : null,
      currency: typeof payload.currency === 'string' ? payload.currency.replace(/[\x00-\x1f\x7f]/g, '').slice(0, 16) : null,
    };
  }

  private async executeBoundedRequest(url: string, token: string, method: 'GET' | 'POST', body?: string): Promise<unknown> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), DEFAULT_TIMEOUT_MS);
    let response: MetaGraphHttpResponse;
    try {
      const headers: Record<string, string> = { accept: 'application/json', authorization: `Bearer ${token}` };
      if (method === 'POST') headers['content-type'] = 'application/x-www-form-urlencoded';
      response = await this.fetcher(url, { method, headers, ...(body !== undefined ? { body } : {}), redirect: 'error', signal: controller.signal });
    } catch { throw new MetaSystemUserConnectorError('PROVIDER_UNAVAILABLE', 502, 'Unable to reach Meta Graph endpoint'); }
    finally { clearTimeout(timer); }
    if (!response.ok) {
      const errBody = await response.json().catch(() => null);
      this.throwMetaError(isRecord(errBody) && isRecord(errBody.error) ? errBody.error.code : undefined, response.status, 'PROVIDER_UNAVAILABLE', `Meta Graph API returned HTTP ${response.status}`);
    }
    let payload: unknown;
    try { payload = await response.json(); } catch { throw new MetaSystemUserConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'Invalid JSON from Meta Graph API'); }
    if (JSON.stringify(payload).includes(token)) throw new MetaSystemUserConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'Provider response failed safety check');
    if (isRecord(payload) && isRecord(payload.error)) this.throwMetaError(payload.error.code, undefined, 'PROVIDER_RESPONSE_INVALID', 'Meta Graph API returned an error payload');
    return payload;
  }

  private throwMetaError(code: unknown, httpStatus: number | undefined, fallbackCode: MetaSystemUserConnectorErrorCode, fallbackMsg: string): never {
    const c = classifyMetaGraphError({ code, httpStatus });
    if (c.category === 'rate_limit') throw new MetaSystemUserConnectorError('RATE_LIMITED', 429, 'Meta Graph API rate limit exceeded; retry later');
    if (c.category === 'auth') throw new MetaSystemUserConnectorError('TOKEN_VALIDATION_FAILED', 422, 'Meta Graph API rejected the System User token');
    throw new MetaSystemUserConnectorError(fallbackCode, 502, fallbackMsg);
  }
  private async prepareLease(actor: AuthContext, connectionId: string, capability: ConnectorCapability, executionMode: Exclude<ProviderExecutionMode, 'disabled'>, overrideBaseUrl?: string) {
    const connection = await this.callSource(() => this.source.connection(actor, connectionId));
    if (connection.workspaceId !== actor.workspaceId || connection.provider !== 'meta-ads') throw new MetaSystemUserConnectorError('CONNECTION_NOT_FOUND', 404);
    if (connection.status !== 'active') throw new MetaSystemUserConnectorError('CONNECTION_REVOKED', 409, 'Connection has been revoked');
    if (connection.route !== (executionMode === 'live' ? 'meta-ads-live' : 'meta-ads-reporting')) throw new MetaSystemUserConnectorError('PROVIDER_EXECUTION_DISABLED', 403, 'Connection route does not match active execution mode');
    let lease: ResolvedCredentialLease<MetaSystemUserStoredBundle>;
    try { lease = await this.broker.resolve<MetaSystemUserStoredBundle>({ workspaceId: actor.workspaceId, connectionId: connection.id, connectorId: META_SYSTEM_USER_CONNECTOR_ID, resourceId: connection.pageId, capability, executionMode, connectionStatus: connection.status }); }
    catch (error) { throw this.mapBrokerError(error); }
    return { connection, lease, baseUrl: resolveAllowedMetaGraphBaseUrl(executionMode, overrideBaseUrl ?? lease.bundle.baseUrl) };
  }
  private async recordBinding(actor: AuthContext, connectionId: string, accountScope: string, credentialVersion: number, executionMode: Exclude<ProviderExecutionMode, 'disabled'>) {
    if (this.bindingRecorder) await this.bindingRecorder.bindReportingAccount(actor, { connectionId, provider: 'meta-ads', connectorId: META_SYSTEM_USER_CONNECTOR_ID, accountScope, credentialVersion, executionMode });
  }
  private validateIntRange(value: unknown, min: number, max: number, label: string): number {
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) throw new MetaSystemUserConnectorError('INPUT_INVALID', 400, `${label} must be between ${min} and ${max}`);
    return value;
  }
  private requireAdmin(ctx: AuthContext | null): AuthContext {
    if (!ctx?.workspaceId || !ctx.userId) throw new MetaSystemUserConnectorError('UNAUTHORIZED', 401);
    if (ctx.isDemo || ctx.role !== 'admin') throw new MetaSystemUserConnectorError('FORBIDDEN', 403);
    return ctx;
  }
  private requireExecutionMode(actor: AuthContext, operations: readonly ScopedPilotReadOperation[]): Exclude<ProviderExecutionMode, 'disabled'> {
    try {
      const resolved = resolveScopedConnectorExecutionMode(this.resolveRuntime(), { workspaceId: actor.workspaceId, connectorId: META_SYSTEM_USER_CONNECTOR_ID, operations, now: this.now() });
      if (!resolved) throw new MetaSystemUserConnectorError('PROVIDER_EXECUTION_DISABLED', 403, 'Provider execution is disabled');
      return resolved;
    } catch (error) {
      if (error instanceof MetaSystemUserConnectorError) throw error;
      throw new MetaSystemUserConnectorError('PROVIDER_EXECUTION_DISABLED', 403, 'Runtime classification failed closed');
    }
  }
  private validateToken(token: unknown): string {
    if (typeof token !== 'string' || token.trim().length < 8 || token.trim().length > 2048 || /[\s\x00-\x1f\x7f]/.test(token.trim())) throw new MetaSystemUserConnectorError('INPUT_INVALID', 400, 'systemUserToken format is invalid');
    return token.trim();
  }
  private validateOptionalBusinessId(businessId: unknown): string {
    if (businessId === undefined || businessId === null || businessId === '') return 'unspecified';
    if (typeof businessId !== 'string' || !BUSINESS_ID_RE.test(businessId.trim())) throw new MetaSystemUserConnectorError('INPUT_INVALID', 400, 'businessId must be a valid identifier');
    return businessId.trim();
  }
  private validateConnectionId(connectionId: unknown): void { if (typeof connectionId !== 'string' || !UUID_RE.test(connectionId)) throw new MetaSystemUserConnectorError('INPUT_INVALID', 400, 'connectionId must be a valid UUID'); }
  private async callSource<T>(fn: () => Promise<T>): Promise<T> {
    try { return await fn(); } catch (error) {
      const mapped = error instanceof SourceIntegrationError ? SOURCE_ERROR_MAP[error.code] : undefined;
      if (mapped) throw new MetaSystemUserConnectorError(mapped[0], mapped[1]);
      throw new MetaSystemUserConnectorError('PROVIDER_UNAVAILABLE', 503);
    }
  }
  private mapBrokerError(error: unknown): MetaSystemUserConnectorError { const mapped = error instanceof CredentialBrokerError ? BROKER_ERROR_MAP[error.code] : undefined; return mapped ? new MetaSystemUserConnectorError(mapped[0], mapped[1]) : new MetaSystemUserConnectorError('PROVIDER_UNAVAILABLE', 503); }
  private connectionResult(connectionId: string, adAccountId: string, accountName: string | null, currency: string | null, credentialVersion: number, status: 'active' | 'revoked', executionMode: Exclude<ProviderExecutionMode, 'disabled'>, liveBindingRecorded: boolean, validatedAt: string): MetaSystemUserConnectionResult {
    return { connectionId, provider: 'meta-ads', connectorId: META_SYSTEM_USER_CONNECTOR_ID, authStrategy: 'system-user-token', adAccountId, accountName, currency, credentialVersion, status, executionMode, liveBindingRecorded, validatedAt };
  }
}

export class MetaSystemUserSyncHandler implements ConnectorSyncHandler {
  readonly connectorId = META_SYSTEM_USER_CONNECTOR_ID;
  constructor(private readonly connector: Pick<MetaSystemUserConnectorService, 'syncInsights'>, private readonly broker: Pick<CredentialBrokerPort, 'inspect'>) {}
  async canHandle(ctx: AuthContext, connection: SourceConnection): Promise<boolean> {
    if (connection.provider !== 'meta-ads') return false;
    const meta = await this.broker.inspect(ctx, connection.id);
    return meta !== null && meta.connectorId === this.connectorId && meta.authStrategy === 'system-user-token';
  }
  async execute(ctx: AuthContext, connection: SourceConnection, request?: ConnectorSyncDispatchRequest): Promise<ConnectorSyncDispatchOutcome> {
    try {
      const meta = await this.broker.inspect(ctx, connection.id);
      const timeRange = request?.sinceDate && request?.untilDate ? { since: request.sinceDate, until: request.untilDate } : undefined;
      const synced = await this.connector.syncInsights(ctx, connection.id, {
        ...(request?.syncWindowDays !== undefined ? { syncWindowDays: request.syncWindowDays } : {}),
        ...(timeRange ? { timeRange } : {}), ...(request?.continuationCursor ? { cursor: request.continuationCursor } : {}),
      });
      const p = synced.persistence;
      const isPartial = p.syncOutcome === 'partial_persistence' || synced.hasMore || synced.completeness === 'PARTIAL_RESUMABLE';
      const state = p.syncOutcome === 'reauthorization_required' ? 'REAUTHORIZATION_REQUIRED' : isPartial ? 'PARTIAL' : 'COMPLETED';
      const mappedCompleteness: IntegrationSyncCompleteness = isPartial ? 'PARTIAL' : synced.completeness;
      return {
        connectorId: this.connectorId, state, recordsAcquired: synced.insightsCount, truncated: isPartial,
        counts: { pagesProcessed: synced.pagesProcessed, recordsAcquired: synced.insightsCount, recordsPersisted: p.recordsPersisted, newlyAdmitted: p.newlyAdmitted, duplicates: p.duplicates, failedRecords: p.failedRecords },
        completeness: mappedCompleteness, credentialVersion: meta?.credentialVersion ?? null, syncOutcome: synced.syncOutcome,
        cursorWatermark: synced.cursorWatermark, continuationCursor: synced.nextCursor, nextAction: formatAdsSyncNextAction('Meta Ads System User', p),
      };
    } catch (error) {
      const mapped = error instanceof MetaSystemUserConnectorError ? SYNC_ERROR_MAP[error.code] : undefined;
      if (mapped) throw new IntegrationSyncError(mapped[0], mapped[1], (error as Error).message);
      throw new IntegrationSyncError('SYNC_UNAVAILABLE', 503);
    }
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
