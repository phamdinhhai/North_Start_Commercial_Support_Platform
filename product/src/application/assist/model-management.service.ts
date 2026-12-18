import { randomUUID } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import type { ModelProvider } from '../../ports/model-provider';
import type { ModelManagementStore } from '../../ports/model-management-store';
import { DurableAgentRuntimeError } from '../../ports/durable-agent-runtime';

export type ManagedProviderFamily = 'openai' | 'anthropic' | 'google' | 'openrouter' | 'openai_compatible' | 'local_ollama' | 'deterministic';
export type ManagedConnectionStatus = 'not_configured' | 'configured_untested' | 'offline_verified' | 'disabled';

export interface ManagedModel {
  readonly modelId: string;
  readonly displayName: string;
  readonly capabilities: readonly string[];
  readonly qualification: 'offline_verified' | 'registry_only';
}

export interface ManagedProviderConnection {
  readonly connectionId: string;
  readonly provider: ManagedProviderFamily;
  readonly displayName: string;
  readonly baseUrl: string | null;
  readonly status: ManagedConnectionStatus;
  readonly models: readonly ManagedModel[];
  readonly lastCheckedAt: string | null;
  readonly credentialConfigured: false;
}

export interface ModelManagementSnapshot {
  readonly connections: readonly ManagedProviderConnection[];
  readonly assignments: Readonly<Record<string, string>>;
}

function rowConnection(row: Record<string, unknown>, models: readonly ManagedModel[]): ManagedProviderConnection {
  return Object.freeze({
    connectionId: String(row.id), provider: row.provider as ManagedProviderFamily,
    displayName: String(row.display_name), baseUrl: typeof row.base_url === 'string' ? row.base_url : null,
    status: row.status as ManagedConnectionStatus, models: Object.freeze([...models]),
    lastCheckedAt: row.last_checked_at instanceof Date ? row.last_checked_at.toISOString() : (typeof row.last_checked_at === 'string' ? row.last_checked_at : null),
    credentialConfigured: false,
  });
}

const CATALOG: readonly { provider: ManagedProviderFamily; displayName: string; adapter: 'executable' | 'registry_only' }[] = Object.freeze([
  { provider: 'openai', displayName: 'OpenAI', adapter: 'registry_only' },
  { provider: 'anthropic', displayName: 'Anthropic Claude', adapter: 'registry_only' },
  { provider: 'google', displayName: 'Google Gemini', adapter: 'registry_only' },
  { provider: 'openrouter', displayName: 'OpenRouter', adapter: 'registry_only' },
  { provider: 'openai_compatible', displayName: 'Custom OpenAI-compatible', adapter: 'executable' },
  { provider: 'local_ollama', displayName: 'Local Ollama', adapter: 'registry_only' },
  { provider: 'deterministic', displayName: 'North Start deterministic', adapter: 'executable' },
]);

function requireAdmin(actor: AuthContext | null): asserts actor is AuthContext {
  if (!actor?.workspaceId?.trim() || !actor.userId?.trim()) throw new DurableAgentRuntimeError('UNAUTHORIZED', 401, 'Authenticated session required');
  if (actor.isDemo || actor.role !== 'admin') throw new DurableAgentRuntimeError('FORBIDDEN', 403, 'AI Model Management requires workspace admin');
}

function objectBody(body: unknown): Record<string, unknown> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'Request body must be a JSON object');
  return body as Record<string, unknown>;
}

export class ModelManagementService {
  constructor(
    private readonly db?: ModelManagementStore,
    private readonly providerFactory?: (input: { provider: ManagedProviderFamily; baseUrl: string; modelId: string }) => ModelProvider,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}



  /** Durable resolver is supplied by the PostgreSQL integration in production. */
  async resolveProvider(actor: AuthContext, task: string): Promise<ModelProvider | null> {
    if (!this.db) return null;
    const rows = await this.db.query<any>(`SELECT c.id AS connection_id, c.provider, c.base_url, c.status, m.model_id, m.qualification
      FROM ai_model_assignment a JOIN ai_model_connection c ON c.workspace_id=a.workspace_id AND c.id=a.connection_id
      JOIN ai_model_definition m ON m.workspace_id=a.workspace_id AND m.connection_id=a.connection_id AND m.model_id=a.model_id
      WHERE a.workspace_id=$1 AND a.task=$2 AND a.enabled=true`, [actor.workspaceId, task]);
    const selected = rows.rows[0];
    if (!selected) return null;
    if (selected.status === 'disabled' || !['offline_verified', 'offline_contract_verified', 'synthetic_verified', 'live_verified'].includes(selected.qualification)) throw new Error('MODEL_ASSIGNMENT_NOT_QUALIFIED');
    if (!this.providerFactory || !selected.base_url) throw new Error('MODEL_PROVIDER_FACTORY_UNAVAILABLE');
    const current = await this.db.query<any>(`SELECT c.status, m.qualification, a.enabled
      FROM ai_model_assignment a JOIN ai_model_connection c ON c.workspace_id=a.workspace_id AND c.id=a.connection_id
      JOIN ai_model_definition m ON m.workspace_id=a.workspace_id AND m.connection_id=a.connection_id AND m.model_id=a.model_id
      WHERE a.workspace_id=$1 AND a.task=$2 AND a.connection_id=$3 AND a.model_id=$4`, [actor.workspaceId, task, selected.connection_id, selected.model_id]);
    const latest = current.rows[0];
    if (!latest || latest.enabled !== true || latest.status === 'disabled' || !['offline_verified', 'offline_contract_verified', 'synthetic_verified', 'live_verified'].includes(latest.qualification)) throw new Error('MODEL_ASSIGNMENT_NOT_QUALIFIED');
    return this.providerFactory({ provider: selected.provider, baseUrl: selected.base_url, modelId: selected.model_id });
  }

  catalog(actor: AuthContext | null) {
    requireAdmin(actor);
    return Object.freeze(CATALOG.map((item) => ({ ...item })));
  }

  async snapshot(actor: AuthContext | null): Promise<ModelManagementSnapshot> {
    requireAdmin(actor);
    const auth = actor;
    if (!this.db) throw new DurableAgentRuntimeError('INVALID_STATE_TRANSITION', 503, 'Durable model management store is unavailable');
    const [connections, models, assignments] = await Promise.all([
      this.db.query<any>('SELECT * FROM ai_model_connection WHERE workspace_id=$1 ORDER BY updated_at DESC', [auth.workspaceId]),
      this.db.query<any>('SELECT * FROM ai_model_definition WHERE workspace_id=$1 ORDER BY model_id', [auth.workspaceId]),
      this.db.query<any>('SELECT task,connection_id,model_id FROM ai_model_assignment WHERE workspace_id=$1 AND enabled=true', [auth.workspaceId]),
    ]);
    const grouped = new Map<string, ManagedModel[]>();
    for (const model of models.rows) grouped.set(model.connection_id, [...(grouped.get(model.connection_id) ?? []), { modelId: model.model_id, displayName: model.display_name, capabilities: model.capabilities, qualification: model.qualification }]);
    return { connections: connections.rows.map((row: any) => rowConnection(row, grouped.get(row.id) ?? [])), assignments: Object.fromEntries(assignments.rows.map((row: any) => [row.task, `${row.connection_id}:${row.model_id}`])) };
  }

  async addConnection(actor: AuthContext | null, body: unknown): Promise<ManagedProviderConnection> {
    requireAdmin(actor);
    const input = objectBody(body);
    const provider = input.provider;
    const displayName = input.displayName;
    const baseUrl = input.baseUrl;
    if (!CATALOG.some((item) => item.provider === provider) || typeof displayName !== 'string' || !displayName.trim()) {
      throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'provider and displayName are required');
    }
    if (provider === 'openai_compatible' && (typeof baseUrl !== 'string' || !/^http:\/\/127\.0\.0\.1:\d{1,5}(?:\/|$)/.test(baseUrl))) {
      throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'Offline custom endpoints must use loopback HTTP');
    }
    if (!this.db) throw new DurableAgentRuntimeError('INVALID_STATE_TRANSITION', 503, 'Durable model management store is unavailable');
    const connection: ManagedProviderConnection = Object.freeze({
      connectionId: `conn_${randomUUID()}`,
      provider: provider as ManagedProviderFamily,
      displayName: displayName.trim().slice(0, 80),
      baseUrl: typeof baseUrl === 'string' ? baseUrl : null,
      status: 'configured_untested',
      models: Object.freeze([]),
      lastCheckedAt: null,
      credentialConfigured: false,
    });
    await this.db.query('INSERT INTO ai_model_connection(id,workspace_id,provider,display_name,base_url,status) VALUES($1,$2,$3,$4,$5,$6)', [connection.connectionId, actor.workspaceId, connection.provider, connection.displayName, connection.baseUrl, connection.status]);
    return connection;
  }

  async registerModel(actor: AuthContext | null, connectionId: string, body: unknown): Promise<ManagedProviderConnection> {
    requireAdmin(actor);
    const input = objectBody(body);
    const modelId = input.modelId;
    const displayName = input.displayName;
    if (typeof modelId !== 'string' || !/^[A-Za-z0-9._:-]{2,100}$/.test(modelId) || typeof displayName !== 'string' || !displayName.trim()) {
      throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'modelId and displayName are required');
    }
    if (!this.db) throw new DurableAgentRuntimeError('INVALID_STATE_TRANSITION', 503, 'Durable model management store is unavailable');
    const currentResult = await this.db.query<any>('SELECT * FROM ai_model_connection WHERE workspace_id=$1 AND id=$2 AND status<>$3', [actor.workspaceId, connectionId, 'disabled']);
    const current = currentResult.rows[0];
    if (!current) throw new DurableAgentRuntimeError('INPUT_INVALID', 404, 'Model connection is unavailable');
    await this.db.query('INSERT INTO ai_model_definition(connection_id,workspace_id,model_id,display_name,capabilities,qualification) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(connection_id,model_id) DO UPDATE SET display_name=EXCLUDED.display_name,updated_at=now()', [connectionId, actor.workspaceId, modelId, displayName.trim().slice(0,100), JSON.stringify(['text_generation','structured_output']), 'registry_only']);
    return (await this.snapshot(actor)).connections.find((item) => item.connectionId === connectionId)!;
  }

  async testConnection(actor: AuthContext | null, connectionId: string): Promise<ManagedProviderConnection> {
    requireAdmin(actor);
    if (!this.db) throw new DurableAgentRuntimeError('INVALID_STATE_TRANSITION', 503, 'Durable model management store is unavailable');
    const result = await this.db.query<any>('SELECT * FROM ai_model_connection WHERE workspace_id=$1 AND id=$2', [actor.workspaceId, connectionId]);
    const current = result.rows[0];
    if (!current) throw new DurableAgentRuntimeError('INPUT_INVALID', 404, 'Model connection not found');
    if (current.provider !== 'deterministic' && current.provider !== 'openai_compatible') throw new DurableAgentRuntimeError('INVALID_STATE_TRANSITION', 409, 'Provider adapter is registry-only and cannot be tested offline');
    if (current.provider === 'openai_compatible') {
      if (!current.base_url) throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'Synthetic endpoint base URL is required');
      const normalizedBase = current.base_url.replace(/\/+$/, '');
      const endpoint = normalizedBase.endsWith('/chat/completions')
        ? normalizedBase
        : `${normalizedBase}${normalizedBase.endsWith('/v1') ? '' : '/v1'}/chat/completions`;
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 3_000);
      try {
        const response = await this.fetchImpl(endpoint, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: 'connection-test', messages: [{ role: 'user', content: 'connection test' }], max_tokens: 1 }), signal: controller.signal });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const payload = await response.json() as Record<string, unknown>;
        if (!payload || typeof payload !== 'object') throw new Error('invalid JSON response');
      } catch (error) {
        throw new DurableAgentRuntimeError('INVALID_STATE_TRANSITION', 503, `Synthetic endpoint verification failed: ${error instanceof Error ? error.message : 'unknown error'}`);
      } finally { clearTimeout(timeout); }
    }
    await this.db.withTransaction(async (tx) => { await tx.query('UPDATE ai_model_connection SET status=$1,last_checked_at=now(),updated_at=now() WHERE workspace_id=$2 AND id=$3', ['offline_verified', actor.workspaceId, connectionId]); await tx.query('UPDATE ai_model_definition SET qualification=$1,updated_at=now() WHERE workspace_id=$2 AND connection_id=$3', ['offline_contract_verified', actor.workspaceId, connectionId]); });
    return (await this.snapshot(actor)).connections.find((item) => item.connectionId === connectionId)!;
  }

  async assign(actor: AuthContext | null, body: unknown): Promise<ModelManagementSnapshot> {
    requireAdmin(actor);
    const input = objectBody(body);
    if (typeof input.task !== 'string' || typeof input.connectionId !== 'string' || typeof input.modelId !== 'string') throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'task, connectionId and modelId are required');
    if (!this.db) throw new DurableAgentRuntimeError('INVALID_STATE_TRANSITION', 503, 'Durable model management store is unavailable');
    const found = await this.db.query<any>('SELECT c.status,m.qualification FROM ai_model_connection c JOIN ai_model_definition m ON m.workspace_id=c.workspace_id AND m.connection_id=c.id WHERE c.workspace_id=$1 AND c.id=$2 AND m.model_id=$3', [actor.workspaceId,input.connectionId,input.modelId]);
    if (!found.rows[0] || found.rows[0].status === 'disabled' || !['offline_verified', 'offline_contract_verified', 'synthetic_verified', 'live_verified'].includes(found.rows[0].qualification)) throw new DurableAgentRuntimeError('FORBIDDEN', 403, 'Only qualified model can be assigned');
    await this.db.query('INSERT INTO ai_model_assignment(workspace_id,task,connection_id,model_id) VALUES($1,$2,$3,$4) ON CONFLICT(workspace_id,task) DO UPDATE SET connection_id=EXCLUDED.connection_id,model_id=EXCLUDED.model_id,enabled=true,updated_at=now()', [actor.workspaceId,input.task,input.connectionId,input.modelId]);
    return this.snapshot(actor);
  }

  async disable(actor: AuthContext | null, connectionId: string): Promise<ManagedProviderConnection> {
    requireAdmin(actor);
    if (!this.db) throw new DurableAgentRuntimeError('INVALID_STATE_TRANSITION', 503, 'Durable model management store is unavailable');
    await this.db.withTransaction(async (tx) => { await tx.query('UPDATE ai_model_connection SET status=$1,updated_at=now() WHERE workspace_id=$2 AND id=$3', ['disabled',actor.workspaceId,connectionId]); await tx.query('UPDATE ai_model_assignment SET enabled=false,updated_at=now() WHERE workspace_id=$1 AND connection_id=$2', [actor.workspaceId,connectionId]); });
    return (await this.snapshot(actor)).connections.find((item) => item.connectionId === connectionId)!;
  }
}
