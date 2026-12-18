import { randomUUID } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import type { ModelProvider } from '../../ports/model-provider';
import type { PostgresService } from '../../infra/postgres/postgres.service';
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
  constructor(private readonly db?: PostgresService, private readonly providerFactory?: (input: { provider: ManagedProviderFamily; baseUrl: string; modelId: string }) => ModelProvider) {}

  private readonly byWorkspace = new Map<string, { connections: Map<string, ManagedProviderConnection>; assignments: Map<string, string> }>();

  /** Durable resolver is supplied by the PostgreSQL integration in production. */
  async resolveProvider(actor: AuthContext, task: string): Promise<ModelProvider | null> {
    if (!this.db) return null;
    const rows = await this.db.query<any>(`SELECT c.provider, c.base_url, c.status, m.model_id, m.qualification
      FROM ai_model_assignment a JOIN ai_model_connection c ON c.workspace_id=a.workspace_id AND c.id=a.connection_id
      JOIN ai_model_definition m ON m.workspace_id=a.workspace_id AND m.connection_id=a.connection_id AND m.model_id=a.model_id
      WHERE a.workspace_id=$1 AND a.task=$2 AND a.enabled=true`, [actor.workspaceId, task]);
    const selected = rows.rows[0];
    if (!selected) return null;
    if (selected.status === 'disabled' || !['offline_contract_verified', 'synthetic_verified', 'live_verified'].includes(selected.qualification)) throw new Error('MODEL_ASSIGNMENT_NOT_QUALIFIED');
    if (!this.providerFactory || !selected.base_url) throw new Error('MODEL_PROVIDER_FACTORY_UNAVAILABLE');
    return this.providerFactory({ provider: selected.provider, baseUrl: selected.base_url, modelId: selected.model_id });
  }

  private state(workspaceId: string) {
    let value = this.byWorkspace.get(workspaceId);
    if (!value) {
      value = { connections: new Map(), assignments: new Map() };
      this.byWorkspace.set(workspaceId, value);
    }
    return value;
  }

  catalog(actor: AuthContext | null) {
    requireAdmin(actor);
    return Object.freeze(CATALOG.map((item) => ({ ...item })));
  }

  snapshot(actor: AuthContext | null): ModelManagementSnapshot {
    requireAdmin(actor);
    const value = this.state(actor.workspaceId);
    return Object.freeze({
      connections: Object.freeze([...value.connections.values()]),
      assignments: Object.freeze(Object.fromEntries(value.assignments)),
    });
  }

  addConnection(actor: AuthContext | null, body: unknown): ManagedProviderConnection {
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
    this.state(actor.workspaceId).connections.set(connection.connectionId, connection);
    return connection;
  }

  registerModel(actor: AuthContext | null, connectionId: string, body: unknown): ManagedProviderConnection {
    requireAdmin(actor);
    const input = objectBody(body);
    const modelId = input.modelId;
    const displayName = input.displayName;
    if (typeof modelId !== 'string' || !/^[A-Za-z0-9._:-]{2,100}$/.test(modelId) || typeof displayName !== 'string' || !displayName.trim()) {
      throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'modelId and displayName are required');
    }
    const state = this.state(actor.workspaceId);
    const current = state.connections.get(connectionId);
    if (!current || current.status === 'disabled') throw new DurableAgentRuntimeError('INPUT_INVALID', 404, 'Model connection is unavailable');
    const model: ManagedModel = Object.freeze({ modelId, displayName: displayName.trim().slice(0, 100), capabilities: Object.freeze(['text_generation', 'structured_output']), qualification: current.provider === 'deterministic' ? 'offline_verified' : 'registry_only' });
    const updated = Object.freeze({ ...current, models: Object.freeze([...current.models.filter((item) => item.modelId !== modelId), model]) });
    state.connections.set(connectionId, updated);
    return updated;
  }

  testConnection(actor: AuthContext | null, connectionId: string): ManagedProviderConnection {
    requireAdmin(actor);
    const state = this.state(actor.workspaceId);
    const current = state.connections.get(connectionId);
    if (!current) throw new DurableAgentRuntimeError('INPUT_INVALID', 404, 'Model connection not found');
    if (current.provider !== 'deterministic' && current.provider !== 'openai_compatible') throw new DurableAgentRuntimeError('INVALID_STATE_TRANSITION', 409, 'Provider adapter is registry-only and cannot be tested offline');
    const updated = Object.freeze({ ...current, status: 'offline_verified' as const, lastCheckedAt: new Date().toISOString() });
    state.connections.set(connectionId, updated);
    return updated;
  }

  assign(actor: AuthContext | null, body: unknown): ModelManagementSnapshot {
    requireAdmin(actor);
    const input = objectBody(body);
    if (typeof input.task !== 'string' || typeof input.connectionId !== 'string' || typeof input.modelId !== 'string') throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'task, connectionId and modelId are required');
    const state = this.state(actor.workspaceId);
    const connection = state.connections.get(input.connectionId);
    if (!connection || connection.status !== 'offline_verified' || !connection.models.some((model) => model.modelId === input.modelId)) throw new DurableAgentRuntimeError('FORBIDDEN', 403, 'Only an offline-verified model can be assigned');
    state.assignments.set(input.task, `${input.connectionId}:${input.modelId}`);
    return this.snapshot(actor);
  }

  disable(actor: AuthContext | null, connectionId: string): ManagedProviderConnection {
    requireAdmin(actor);
    const state = this.state(actor.workspaceId);
    const current = state.connections.get(connectionId);
    if (!current) throw new DurableAgentRuntimeError('INPUT_INVALID', 404, 'Model connection not found');
    const updated = Object.freeze({ ...current, status: 'disabled' as const });
    state.connections.set(connectionId, updated);
    for (const [task, assigned] of state.assignments) if (assigned.startsWith(`${connectionId}:`)) state.assignments.delete(task);
    return updated;
  }
}
