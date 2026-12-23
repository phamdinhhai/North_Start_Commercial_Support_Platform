import { randomUUID } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import { ModelProviderError, type ModelBudgetLedger, type ModelProvider, type ModelStructuredOutputContract } from '../../ports/model-provider';
import type { ModelManagementStore } from '../../ports/model-management-store';
import { DurableAgentRuntimeError } from '../../ports/durable-agent-runtime';
import { AesGcmModelCredentialCustody, isEncryptedCredentialRef, validateApiKeyInput, type ModelCredentialCustody } from './model-credential-custody';
import { discoverModelsForProvider, type DiscoverProviderModelsResult } from './model-catalog-discovery';

export type ManagedProviderFamily = 'openai' | 'anthropic' | 'google' | 'openrouter' | 'openai_compatible' | 'local_ollama' | 'deterministic';
export type ManagedConnectionStatus = 'not_configured' | 'configured_untested' | 'offline_verified' | 'disabled';
export type ManagedModelQualification = 'registry_only' | 'offline_contract_verified' | 'offline_verified' | 'synthetic_verified' | 'live_verified';
export type ModelQualificationCapability = 'structured_output' | 'tool_calling' | 'text_generation';
export interface ManagedModel { readonly modelId: string; readonly displayName: string; readonly capabilities: readonly string[]; readonly qualifiedCapabilities: readonly ModelQualificationCapability[]; readonly qualification: ManagedModelQualification; }
export interface ManagedProviderConnection { readonly connectionId: string; readonly provider: ManagedProviderFamily; readonly displayName: string; readonly baseUrl: string | null; readonly status: ManagedConnectionStatus; readonly models: readonly ManagedModel[]; readonly lastCheckedAt: string | null; readonly credentialConfigured: boolean; }
export interface ModelManagementSnapshot { readonly connections: readonly ManagedProviderConnection[]; readonly assignments: Readonly<Record<string, string>>; }
export interface QualifyModelOptions { readonly timeoutMs?: number; readonly capability?: ModelQualificationCapability; }
export interface QualifyModelResult {
  readonly connection: ManagedProviderConnection;
  readonly modelId: string;
  readonly qualification: 'offline_contract_verified';
  readonly verifiedCapability: ModelQualificationCapability;
  readonly challengeVerified: true;
  readonly providerId: string;
  readonly latencyMs: number;
}
export interface ModelProviderFactoryInput {
  readonly connectionId: string;
  readonly workspaceId: string;
  readonly provider: ManagedProviderFamily;
  readonly baseUrl: string;
  readonly modelId: string;
  readonly apiKey?: string;
}
export interface ModelManagementOptions {
  readonly credentialCustody?: ModelCredentialCustody;
  readonly budgetLedger?: ModelBudgetLedger;
  readonly dailyBudgetCapMicroUsd?: number;
  readonly maxConcurrentInFlight?: number;
  readonly clock?: () => Date;
}

const MODEL_ID_RE = /^[A-Za-z0-9._:/-]{2,100}$/;
const LOOPBACK_HTTP_RE = /^http:\/\/(?:127\.0\.0\.1|localhost):\d{1,5}(?:\/|$)/;
const QUALIFIED_STATES = new Set(['offline_verified', 'offline_contract_verified', 'synthetic_verified', 'live_verified']);
const HOSTED_PROVIDERS = new Set<ManagedProviderFamily>(['openai', 'anthropic', 'google', 'openrouter']);
const OFFICIAL_HTTPS_HOSTS: Readonly<Partial<Record<ManagedProviderFamily, string>>> = Object.freeze({
  openai: 'api.openai.com', anthropic: 'api.anthropic.com',
  google: 'generativelanguage.googleapis.com', openrouter: 'openrouter.ai',
});
const CATALOG: readonly { provider: ManagedProviderFamily; displayName: string; adapter: 'executable' | 'registry_only' }[] = Object.freeze([
  { provider: 'openai', displayName: 'OpenAI', adapter: 'executable' },
  { provider: 'anthropic', displayName: 'Anthropic Claude', adapter: 'executable' },
  { provider: 'google', displayName: 'Google Gemini', adapter: 'executable' },
  { provider: 'openrouter', displayName: 'OpenRouter', adapter: 'executable' },
  { provider: 'openai_compatible', displayName: 'Custom OpenAI-compatible', adapter: 'executable' },
  { provider: 'local_ollama', displayName: 'Local Ollama', adapter: 'executable' },
  { provider: 'deterministic', displayName: 'North Start deterministic', adapter: 'executable' },
]);

interface QualificationChallengeOutput { readonly status: 'ok'; readonly qualifiedModelId: string; readonly echoNonce: string; }

const QUALIFICATION_CHALLENGE_CONTRACT: ModelStructuredOutputContract<QualificationChallengeOutput> = Object.freeze({
  schemaId: 'north_start_model_qualification_challenge', schemaVersion: '1',
  parse(raw: unknown): QualificationChallengeOutput {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new ModelProviderError('SCHEMA_VALIDATION_FAILED', 502, 'Qualification output must be object');
    const obj = raw as Record<string, unknown>;
    if (obj.status !== 'ok' || typeof obj.qualifiedModelId !== 'string' || typeof obj.echoNonce !== 'string') {
      throw new ModelProviderError('SCHEMA_VALIDATION_FAILED', 502, 'Qualification challenge fields invalid');
    }
    return Object.freeze({ status: 'ok' as const, qualifiedModelId: obj.qualifiedModelId.trim(), echoNonce: obj.echoNonce.trim() });
  },
});

function rowConnection(row: Record<string, unknown>, models: readonly ManagedModel[]): ManagedProviderConnection {
  return Object.freeze({
    connectionId: String(row.id), provider: row.provider as ManagedProviderFamily,
    displayName: String(row.display_name), baseUrl: typeof row.base_url === 'string' ? row.base_url : null,
    status: row.status as ManagedConnectionStatus, models: Object.freeze([...models]),
    lastCheckedAt: row.last_checked_at instanceof Date ? row.last_checked_at.toISOString() : (typeof row.last_checked_at === 'string' ? row.last_checked_at : null),
    credentialConfigured: isEncryptedCredentialRef(row.credential_ref),
  });
}

function requireAdmin(actor: AuthContext | null): asserts actor is AuthContext {
  if (!actor?.workspaceId?.trim() || !actor.userId?.trim()) throw new DurableAgentRuntimeError('UNAUTHORIZED', 401, 'Authenticated session required');
  if (actor.isDemo || actor.role !== 'admin') throw new DurableAgentRuntimeError('FORBIDDEN', 403, 'AI Model Management requires workspace admin');
}

function objectBody(body: unknown): Record<string, unknown> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'Request body must be a JSON object');
  return body as Record<string, unknown>;
}

function validateConnectionUrl(provider: ManagedProviderFamily, baseUrl: unknown): string | null {
  if (provider === 'openai_compatible') {
    if (typeof baseUrl !== 'string' || !/^http:\/\/127\.0\.0\.1:\d{1,5}(?:\/|$)/.test(baseUrl)) {
      throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'Offline custom endpoints must use loopback HTTP');
    }
    return baseUrl.trim();
  }
  if (provider === 'local_ollama') {
    if (typeof baseUrl !== 'string' || !LOOPBACK_HTTP_RE.test(baseUrl)) {
      throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'Local Ollama endpoints must use loopback HTTP');
    }
    return baseUrl.trim();
  }
  if (baseUrl === undefined || baseUrl === null || baseUrl === '') return null;
  if (typeof baseUrl !== 'string') throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'baseUrl must be a string');
  const trimmed = baseUrl.trim();
  if (LOOPBACK_HTTP_RE.test(trimmed)) return trimmed;
  let parsed: URL;
  try { parsed = new URL(trimmed); } catch { throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'Invalid provider baseUrl'); }
  const officialHost = OFFICIAL_HTTPS_HOSTS[provider];
  if (parsed.protocol !== 'https:' || !officialHost || parsed.hostname.toLowerCase() !== officialHost) {
    throw new DurableAgentRuntimeError('INPUT_INVALID', 400, `Provider ${provider} requires official HTTPS origin or loopback HTTP for offline testing`);
  }
  return trimmed;
}

function buildTransportProbe(provider: ManagedProviderFamily, rawBaseUrl: string, apiKey?: string) {
  const base = rawBaseUrl.replace(/\/+$/, '');
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  const key = apiKey?.trim();
  if (provider === 'anthropic') {
    if (key) headers['x-api-key'] = key;
    headers['anthropic-version'] = '2023-06-01';
    return { url: base.endsWith('/v1/messages') ? base : `${base}/v1/messages`, headers, body: { model: 'connection-test', max_tokens: 1, messages: [{ role: 'user', content: 'connection test' }] } };
  }
  if (provider === 'google') {
    if (key) headers['x-goog-api-key'] = key;
    return { url: `${base}/v1beta/models/connection-test:generateContent`, headers, body: { contents: [{ role: 'user', parts: [{ text: 'connection test' }] }], generationConfig: { maxOutputTokens: 1 } } };
  }
  if (provider === 'openrouter') {
    if (key) headers.authorization = `Bearer ${key}`;
    return { url: base.endsWith('/api/v1/chat/completions') ? base : `${base}/api/v1/chat/completions`, headers, body: { model: 'connection-test', messages: [{ role: 'user', content: 'connection test' }], max_tokens: 1 } };
  }
  if (provider === 'local_ollama') {
    return { url: base.endsWith('/api/chat') ? base : `${base}/api/chat`, headers, body: { model: 'connection-test', stream: false, format: 'json', messages: [{ role: 'user', content: 'connection test' }] } };
  }
  if (key) headers.authorization = `Bearer ${key}`;
  const url = base.endsWith('/chat/completions') ? base : `${base}${base.endsWith('/v1') ? '' : '/v1'}/chat/completions`;
  return { url, headers, body: { model: 'connection-test', messages: [{ role: 'user', content: 'connection test' }], max_tokens: 1 } };
}

export class ModelManagementService {
  private readonly credentialCustody?: ModelCredentialCustody;
  private lazyCustody?: ModelCredentialCustody;
  private readonly budgetLedger?: ModelBudgetLedger;
  private readonly dailyBudgetCapMicroUsd?: number;
  private readonly maxConcurrentInFlight?: number;
  private readonly clock: () => Date;

  constructor(
    private readonly db?: ModelManagementStore,
    private readonly providerFactory?: (input: ModelProviderFactoryInput) => ModelProvider,
    private readonly fetchImpl: typeof fetch = fetch,
    options?: ModelManagementOptions,
  ) {
    this.credentialCustody = options?.credentialCustody;
    this.budgetLedger = options?.budgetLedger;
    this.dailyBudgetCapMicroUsd = options?.dailyBudgetCapMicroUsd;
    this.maxConcurrentInFlight = options?.maxConcurrentInFlight;
    this.clock = options?.clock ?? (() => new Date());
  }

  private getCustody(): ModelCredentialCustody {
    if (this.credentialCustody) return this.credentialCustody;
    if (!this.lazyCustody) this.lazyCustody = new AesGcmModelCredentialCustody();
    return this.lazyCustody;
  }

  private resolveConnectionApiKey(params: {
    readonly workspaceId: string;
    readonly connectionId: string;
    readonly provider: ManagedProviderFamily;
    readonly baseUrl: string | null;
    readonly credentialRef: unknown;
    readonly requireHostedCredential: boolean;
  }): string | undefined {
    const { workspaceId, connectionId, provider, baseUrl, credentialRef, requireHostedCredential } = params;
    if (provider === 'deterministic' || provider === 'local_ollama') return undefined;
    const hasCredential = typeof credentialRef === 'string' && credentialRef.trim().length > 0;
    const isHosted = HOSTED_PROVIDERS.has(provider);
    const isNonLoopbackCustom = provider === 'openai_compatible' && Boolean(baseUrl && !LOOPBACK_HTTP_RE.test(baseUrl));
    if (!hasCredential) {
      if ((isHosted && requireHostedCredential) || isNonLoopbackCustom) {
        throw new ModelProviderError('MODEL_CREDENTIAL_MISSING', 503, `Encrypted credential is missing for ${provider} connection ${connectionId}`);
      }
      return undefined;
    }
    return this.getCustody().decrypt(credentialRef, { workspaceId, connectionId, provider });
  }

  async resolveProvider(actor: AuthContext, task: string, requiredCapability?: ModelQualificationCapability): Promise<ModelProvider | null> {
    if (!this.db) return null;
    const rows = await this.db.query<any>(`SELECT c.id AS connection_id, c.provider, c.base_url, c.status, c.credential_ref, m.model_id, m.capabilities, m.qualification
      FROM ai_model_assignment a JOIN ai_model_connection c ON c.workspace_id=a.workspace_id AND c.id=a.connection_id
      JOIN ai_model_definition m ON m.workspace_id=a.workspace_id AND m.connection_id=a.connection_id AND m.model_id=a.model_id
      WHERE a.workspace_id=$1 AND a.task=$2 AND a.enabled=true`, [actor.workspaceId, task]);
    const selected = rows.rows[0];
    if (!selected) return null;
    if (selected.status === 'disabled' || !QUALIFIED_STATES.has(selected.qualification)) {
      throw new ModelProviderError('FORBIDDEN', 403, 'MODEL_ASSIGNMENT_NOT_QUALIFIED');
    }
    if (!this.providerFactory) throw new ModelProviderError('PROVIDER_UNAVAILABLE', 503, 'MODEL_PROVIDER_FACTORY_UNAVAILABLE');

    const current = await this.db.query<any>(`SELECT c.status, c.base_url, c.credential_ref, m.capabilities, m.qualification, a.enabled
      FROM ai_model_assignment a JOIN ai_model_connection c ON c.workspace_id=a.workspace_id AND c.id=a.connection_id
      JOIN ai_model_definition m ON m.workspace_id=a.workspace_id AND m.connection_id=a.connection_id AND m.model_id=a.model_id
      WHERE a.workspace_id=$1 AND a.task=$2 AND a.connection_id=$3 AND a.model_id=$4`, [actor.workspaceId, task, selected.connection_id, selected.model_id]);
    const latest = current.rows[0];
    if (!latest || latest.enabled !== true || latest.status === 'disabled' || !QUALIFIED_STATES.has(latest.qualification)) {
      throw new ModelProviderError('FORBIDDEN', 403, 'MODEL_ASSIGNMENT_NOT_QUALIFIED');
    }
    if (requiredCapability) {
      const caps = Array.isArray(latest.capabilities) ? (latest.capabilities as string[]) : [];
      if (!caps.includes(`verified:${requiredCapability}`)) {
        throw new ModelProviderError('FORBIDDEN', 403, `MODEL_CAPABILITY_NOT_QUALIFIED:${requiredCapability}`);
      }
    }

    const provider = selected.provider as ManagedProviderFamily;
    const validatedUrl = provider === 'deterministic' ? '' : validateConnectionUrl(provider, latest.base_url);
    if (provider !== 'deterministic' && !validatedUrl) {
      throw new ModelProviderError('PROVIDER_UNAVAILABLE', 503, 'MODEL_PROVIDER_BASE_URL_REQUIRED');
    }

    const apiKey = this.resolveConnectionApiKey({
      workspaceId: actor.workspaceId,
      connectionId: String(selected.connection_id),
      provider,
      baseUrl: validatedUrl,
      credentialRef: latest.credential_ref,
      requireHostedCredential: true,
    });

    if (this.budgetLedger && (this.dailyBudgetCapMicroUsd !== undefined || this.maxConcurrentInFlight !== undefined)) {
      const summary = await this.budgetLedger.getWorkspaceSummary(actor.workspaceId, this.clock().toISOString());
      const committed = summary.settledMicroUsd + summary.activeReservedMicroUsd + summary.ambiguousMicroUsd;
      if (this.dailyBudgetCapMicroUsd !== undefined && committed >= this.dailyBudgetCapMicroUsd) {
        throw new ModelProviderError('BUDGET_EXCEEDED', 429, 'Workspace daily AI model budget cap reached');
      }
      if (this.maxConcurrentInFlight !== undefined && summary.activeInFlightCount >= this.maxConcurrentInFlight) {
        throw new ModelProviderError('BUDGET_EXCEEDED', 429, 'Workspace concurrent AI model execution cap reached');
      }
    }

    return this.providerFactory({
      connectionId: String(selected.connection_id),
      workspaceId: actor.workspaceId,
      provider,
      baseUrl: validatedUrl ?? '',
      modelId: String(selected.model_id),
      apiKey,
    });
  }

  catalog(actor: AuthContext | null) {
    requireAdmin(actor);
    return Object.freeze(CATALOG.map((item) => ({ ...item })));
  }

  async snapshot(actor: AuthContext | null): Promise<ModelManagementSnapshot> {
    requireAdmin(actor);
    if (!this.db) throw new DurableAgentRuntimeError('INVALID_STATE_TRANSITION', 503, 'Durable model management store is unavailable');
    const [connections, models, assignments] = await Promise.all([
      this.db.query<any>('SELECT * FROM ai_model_connection WHERE workspace_id=$1 ORDER BY updated_at DESC', [actor.workspaceId]),
      this.db.query<any>('SELECT * FROM ai_model_definition WHERE workspace_id=$1 ORDER BY model_id', [actor.workspaceId]),
      this.db.query<any>('SELECT task,connection_id,model_id FROM ai_model_assignment WHERE workspace_id=$1 AND enabled=true', [actor.workspaceId]),
    ]);
    const grouped = new Map<string, ManagedModel[]>();
    for (const m of models.rows) {
      const rawCaps = Array.isArray(m.capabilities) ? (m.capabilities as string[]) : [];
      const qualifiedCapabilities = rawCaps.filter((c) => c.startsWith('verified:')).map((c) => c.slice(9) as ModelQualificationCapability);
      grouped.set(m.connection_id, [...(grouped.get(m.connection_id) ?? []), { modelId: m.model_id, displayName: m.display_name, capabilities: rawCaps.filter((c) => !c.startsWith('verified:')), qualifiedCapabilities, qualification: m.qualification }]);
    }
    return {
      connections: connections.rows.map((row: any) => rowConnection(row, grouped.get(row.id) ?? [])),
      assignments: Object.fromEntries(assignments.rows.map((row: any) => [row.task, `${row.connection_id}:${row.model_id}`])),
    };
  }

  async addConnection(actor: AuthContext | null, body: unknown): Promise<ManagedProviderConnection> {
    requireAdmin(actor);
    const input = objectBody(body);
    if (!CATALOG.some((item) => item.provider === input.provider) || typeof input.displayName !== 'string' || !input.displayName.trim()) {
      throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'provider and displayName are required');
    }
    const validatedUrl = validateConnectionUrl(input.provider as ManagedProviderFamily, input.baseUrl);
    if (!this.db) throw new DurableAgentRuntimeError('INVALID_STATE_TRANSITION', 503, 'Durable model management store is unavailable');
    const connection: ManagedProviderConnection = Object.freeze({
      connectionId: `conn_${randomUUID()}`, provider: input.provider as ManagedProviderFamily,
      displayName: input.displayName.trim().slice(0, 80), baseUrl: validatedUrl,
      status: 'configured_untested', models: Object.freeze([]), lastCheckedAt: null, credentialConfigured: false,
    });
    await this.db.query(
      'INSERT INTO ai_model_connection(id,workspace_id,provider,display_name,base_url,status) VALUES($1,$2,$3,$4,$5,$6)',
      [connection.connectionId, actor.workspaceId, connection.provider, connection.displayName, connection.baseUrl, connection.status],
    );
    return connection;
  }

  async setConnectionCredential(actor: AuthContext | null, connectionId: string, body: unknown): Promise<ManagedProviderConnection> {
    requireAdmin(actor);
    const input = objectBody(body);
    const apiKey = validateApiKeyInput(input.apiKey);
    if (!this.db) throw new DurableAgentRuntimeError('INVALID_STATE_TRANSITION', 503, 'Durable model management store is unavailable');
    const current = (await this.db.query<any>('SELECT * FROM ai_model_connection WHERE workspace_id=$1 AND id=$2', [actor.workspaceId, connectionId])).rows[0];
    if (!current) throw new DurableAgentRuntimeError('NOT_FOUND', 404, 'Model connection not found');
    if (current.status === 'disabled') throw new DurableAgentRuntimeError('INVALID_STATE_TRANSITION', 409, 'Disabled model connection cannot store credentials');
    if (current.provider === 'deterministic') {
      throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'Deterministic provider does not accept external credentials');
    }
    const encryptedRef = this.getCustody().encrypt(apiKey, {
      workspaceId: actor.workspaceId,
      connectionId,
      provider: String(current.provider),
    });
    await this.db.query(
      'UPDATE ai_model_connection SET credential_ref=$1,updated_at=now() WHERE workspace_id=$2 AND id=$3',
      [encryptedRef, actor.workspaceId, connectionId],
    );
    return (await this.snapshot(actor)).connections.find((item) => item.connectionId === connectionId)!;
  }

  async revokeConnectionCredential(actor: AuthContext | null, connectionId: string): Promise<ManagedProviderConnection> {
    requireAdmin(actor);
    if (!this.db) throw new DurableAgentRuntimeError('INVALID_STATE_TRANSITION', 503, 'Durable model management store is unavailable');
    const current = (await this.db.query<any>('SELECT * FROM ai_model_connection WHERE workspace_id=$1 AND id=$2', [actor.workspaceId, connectionId])).rows[0];
    if (!current) throw new DurableAgentRuntimeError('NOT_FOUND', 404, 'Model connection not found');
    await this.db.query(
      'UPDATE ai_model_connection SET credential_ref=NULL,updated_at=now() WHERE workspace_id=$1 AND id=$2',
      [actor.workspaceId, connectionId],
    );
    return (await this.snapshot(actor)).connections.find((item) => item.connectionId === connectionId)!;
  }

  async registerModel(actor: AuthContext | null, connectionId: string, body: unknown): Promise<ManagedProviderConnection> {
    requireAdmin(actor);
    const input = objectBody(body);
    if (typeof input.modelId !== 'string' || !MODEL_ID_RE.test(input.modelId) || typeof input.displayName !== 'string' || !input.displayName.trim()) {
      throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'modelId and displayName are required');
    }
    if (!this.db) throw new DurableAgentRuntimeError('INVALID_STATE_TRANSITION', 503, 'Durable model management store is unavailable');
    const currentResult = await this.db.query<any>('SELECT * FROM ai_model_connection WHERE workspace_id=$1 AND id=$2 AND status<>$3', [actor.workspaceId, connectionId, 'disabled']);
    if (!currentResult.rows[0]) throw new DurableAgentRuntimeError('INPUT_INVALID', 404, 'Model connection is unavailable');
    await this.db.query(
      'INSERT INTO ai_model_definition(connection_id,workspace_id,model_id,display_name,capabilities,qualification) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(connection_id,model_id) DO UPDATE SET display_name=EXCLUDED.display_name,updated_at=now()',
      [connectionId, actor.workspaceId, input.modelId, input.displayName.trim().slice(0, 100), JSON.stringify(['text_generation', 'structured_output']), 'registry_only'],
    );
    return (await this.snapshot(actor)).connections.find((item) => item.connectionId === connectionId)!;
  }

  /** Verifies transport reachability only; leaves models `registry_only` until `qualifyModel(...)` succeeds. */
  async testConnection(actor: AuthContext | null, connectionId: string): Promise<ManagedProviderConnection> {
    requireAdmin(actor);
    if (!this.db) throw new DurableAgentRuntimeError('INVALID_STATE_TRANSITION', 503, 'Durable model management store is unavailable');
    const current = (await this.db.query<any>('SELECT * FROM ai_model_connection WHERE workspace_id=$1 AND id=$2', [actor.workspaceId, connectionId])).rows[0];
    if (!current) throw new DurableAgentRuntimeError('INPUT_INVALID', 404, 'Model connection not found');
    if (current.status === 'disabled') throw new DurableAgentRuntimeError('INVALID_STATE_TRANSITION', 409, 'Disabled model connection cannot be tested');
    const provider = current.provider as ManagedProviderFamily;
    if (provider !== 'deterministic') {
      if (!current.base_url || typeof current.base_url !== 'string') throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'Provider endpoint base URL is required for connection testing');
      const apiKey = this.resolveConnectionApiKey({
        workspaceId: actor.workspaceId, connectionId, provider, baseUrl: current.base_url,
        credentialRef: current.credential_ref, requireHostedCredential: !LOOPBACK_HTTP_RE.test(current.base_url),
      });
      const probe = buildTransportProbe(provider, current.base_url, apiKey);
      try {
        const response = await this.fetchImpl(probe.url, { method: 'POST', headers: probe.headers, redirect: 'error', body: JSON.stringify(probe.body), signal: AbortSignal.timeout(3_000) });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const payload = (await response.json()) as Record<string, unknown>;
        if (!payload || typeof payload !== 'object') throw new Error('invalid JSON response');
      } catch (error) {
        throw new DurableAgentRuntimeError('INVALID_STATE_TRANSITION', 503, `Endpoint transport verification failed: ${error instanceof Error ? error.message : 'unknown error'}`);
      }
    }
    await this.db.query('UPDATE ai_model_connection SET status=$1,last_checked_at=now(),updated_at=now() WHERE workspace_id=$2 AND id=$3', ['offline_verified', actor.workspaceId, connectionId]);
    return (await this.snapshot(actor)).connections.find((item) => item.connectionId === connectionId)!;
  }

  /** Qualifies ONE exact `(connectionId, modelId)` via a structured-output capability challenge. */
  async qualifyModel(actor: AuthContext | null, connectionId: string, modelId: string, options?: QualifyModelOptions): Promise<QualifyModelResult> {
    requireAdmin(actor);
    if (!connectionId?.trim() || typeof modelId !== 'string' || !MODEL_ID_RE.test(modelId)) {
      throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'Valid connectionId and modelId are required');
    }
    if (!this.db) throw new DurableAgentRuntimeError('INVALID_STATE_TRANSITION', 503, 'Durable model management store is unavailable');
    const target = (await this.db.query<any>(
      `SELECT c.id AS connection_id, c.provider, c.base_url, c.status, c.credential_ref, m.model_id, m.capabilities, m.qualification
         FROM ai_model_connection c JOIN ai_model_definition m ON m.workspace_id=c.workspace_id AND m.connection_id=c.id
        WHERE c.workspace_id=$1 AND c.id=$2 AND m.model_id=$3`,
      [actor.workspaceId, connectionId, modelId],
    )).rows[0];
    if (!target) throw new DurableAgentRuntimeError('NOT_FOUND', 404, 'Registered model not found on connection');
    if (target.status === 'disabled') throw new DurableAgentRuntimeError('INVALID_STATE_TRANSITION', 409, 'Disabled model connection cannot be qualified');

    const verifiedCapability: ModelQualificationCapability = options?.capability ?? 'structured_output';

    const provider = target.provider as ManagedProviderFamily;
    const timeoutMs = Math.max(500, Math.min(30_000, Math.floor(options?.timeoutMs ?? 15_000)));
    let providerId = 'deterministic-local';
    let latencyMs = 0;

    if (provider !== 'deterministic') {
      if (!target.base_url || typeof target.base_url !== 'string') throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'Provider endpoint base URL is required');
      if (!this.providerFactory) throw new DurableAgentRuntimeError('INVALID_STATE_TRANSITION', 503, 'Model provider factory is unavailable');
      const apiKey = this.resolveConnectionApiKey({
        workspaceId: actor.workspaceId, connectionId, provider, baseUrl: target.base_url,
        credentialRef: target.credential_ref, requireHostedCredential: !LOOPBACK_HTTP_RE.test(target.base_url),
      });
      const adapter = this.providerFactory({ connectionId, workspaceId: actor.workspaceId, provider, baseUrl: target.base_url, modelId, apiKey });
      if (!adapter.isEnabled()) throw new DurableAgentRuntimeError('INVALID_STATE_TRANSITION', 503, 'Provider adapter is disabled');
      providerId = adapter.providerId;
      const nonce = randomUUID().slice(0, 12);
      const probeSourceId = `qual-probe:${nonce}`;
      const startedMs = Date.now();
      try {
        const result = await adapter.generateStructured({
          context: { auth: actor, workspaceId: actor.workspaceId, correlationId: `qual-${randomUUID()}`, purpose: 'copilot_analysis', timeoutMs, maxOutputTokens: 256, requireEvidenceCitations: true, draftOnly: true },
          systemPrompt: 'Respond with JSON {"status":"ok","qualifiedModelId":"<exact modelId>","echoNonce":"<exact nonce>","citations":[{"sourceId":"<probeSourceId>","quote":"<nonce>"}]}',
          userPrompt: JSON.stringify({ modelId, nonce, probeSourceId }),
          evidence: [{ sourceId: probeSourceId, sourceKind: 'handoff_context', excerpt: `Model qualification challenge for ${modelId} nonce=${nonce}` }],
          outputContract: QUALIFICATION_CHALLENGE_CONTRACT,
        });
        latencyMs = Math.max(0, Date.now() - startedMs);
        if (result.output.status !== 'ok' || result.output.echoNonce !== nonce || result.output.qualifiedModelId !== modelId ||
            !result.citations.some((c) => c.sourceId === probeSourceId) || !result.autoSendForbidden || !result.draftOnly) {
          throw new DurableAgentRuntimeError('INVALID_STATE_TRANSITION', 422, 'Model qualification challenge verification failed');
        }
      } catch (error) {
        if (error instanceof DurableAgentRuntimeError) throw error;
        throw new DurableAgentRuntimeError('INVALID_STATE_TRANSITION', 422, `Model qualification challenge failed (${error instanceof ModelProviderError ? error.code : 'QUALIFICATION_FAILED'})`);
      }
    }

    const prevCaps = Array.isArray(target.capabilities) ? (target.capabilities as string[]) : ['text_generation', 'structured_output'];
    const nextCaps = [...new Set([...prevCaps, verifiedCapability, `verified:${verifiedCapability}`])];
    await this.db.query(
      'UPDATE ai_model_definition SET qualification=$1,capabilities=$2,updated_at=now() WHERE workspace_id=$3 AND connection_id=$4 AND model_id=$5',
      ['offline_contract_verified', JSON.stringify(nextCaps), actor.workspaceId, connectionId, modelId],
    );
    const connection = (await this.snapshot(actor)).connections.find((item) => item.connectionId === connectionId)!;
    return Object.freeze({ connection, modelId, qualification: 'offline_contract_verified' as const, verifiedCapability, challengeVerified: true as const, providerId, latencyMs });
  }

  async assign(actor: AuthContext | null, body: unknown): Promise<ModelManagementSnapshot> {
    requireAdmin(actor);
    const input = objectBody(body);
    if (typeof input.task !== 'string' || typeof input.connectionId !== 'string' || typeof input.modelId !== 'string') {
      throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'task, connectionId and modelId are required');
    }
    if (!this.db) throw new DurableAgentRuntimeError('INVALID_STATE_TRANSITION', 503, 'Durable model management store is unavailable');
    const found = await this.db.query<any>(
      'SELECT c.status,m.qualification FROM ai_model_connection c JOIN ai_model_definition m ON m.workspace_id=c.workspace_id AND m.connection_id=c.id WHERE c.workspace_id=$1 AND c.id=$2 AND m.model_id=$3',
      [actor.workspaceId, input.connectionId, input.modelId],
    );
    if (!found.rows[0] || found.rows[0].status === 'disabled' || !QUALIFIED_STATES.has(found.rows[0].qualification)) {
      throw new DurableAgentRuntimeError('FORBIDDEN', 403, 'Only qualified model can be assigned');
    }
    await this.db.query(
      'INSERT INTO ai_model_assignment(workspace_id,task,connection_id,model_id) VALUES($1,$2,$3,$4) ON CONFLICT(workspace_id,task) DO UPDATE SET connection_id=EXCLUDED.connection_id,model_id=EXCLUDED.model_id,enabled=true,updated_at=now()',
      [actor.workspaceId, input.task, input.connectionId, input.modelId],
    );
    return this.snapshot(actor);
  }

  /** Discovers available models from the provider's live catalog (or curated presets when offline). */
  async discoverModels(actor: AuthContext | null, connectionId: string): Promise<DiscoverProviderModelsResult> {
    requireAdmin(actor);
    if (!this.db) throw new DurableAgentRuntimeError('INVALID_STATE_TRANSITION', 503, 'Durable model management store is unavailable');
    const current = (await this.db.query<any>('SELECT * FROM ai_model_connection WHERE workspace_id=$1 AND id=$2', [actor.workspaceId, connectionId])).rows[0];
    if (!current) throw new DurableAgentRuntimeError('INPUT_INVALID', 404, 'Model connection not found');
    const provider = current.provider as ManagedProviderFamily;
    const baseUrl = typeof current.base_url === 'string' ? current.base_url : null;
    let apiKey: string | undefined;
    try {
      apiKey = this.resolveConnectionApiKey({
        workspaceId: actor.workspaceId, connectionId, provider, baseUrl,
        credentialRef: current.credential_ref, requireHostedCredential: false,
      });
    } catch {
      apiKey = undefined;
    }
    return discoverModelsForProvider({ provider, baseUrl, apiKey, fetchImpl: this.fetchImpl });
  }

  async disable(actor: AuthContext | null, connectionId: string): Promise<ManagedProviderConnection> {
    requireAdmin(actor);
    if (!this.db) throw new DurableAgentRuntimeError('INVALID_STATE_TRANSITION', 503, 'Durable model management store is unavailable');
    await this.db.withTransaction(async (tx) => {
      await tx.query('UPDATE ai_model_connection SET status=$1,updated_at=now() WHERE workspace_id=$2 AND id=$3', ['disabled', actor.workspaceId, connectionId]);
      await tx.query('UPDATE ai_model_assignment SET enabled=false,updated_at=now() WHERE workspace_id=$1 AND connection_id=$2', [actor.workspaceId, connectionId]);
    });
    return (await this.snapshot(actor)).connections.find((item) => item.connectionId === connectionId)!;
  }
}
