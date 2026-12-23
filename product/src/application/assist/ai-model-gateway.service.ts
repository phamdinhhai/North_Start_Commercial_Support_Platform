import type { AuthContext } from '../../ports/auth';
import type {
  ModelGenerationMode,
  ModelGenerateStructuredRequest,
  ModelGenerateStructuredResult,
  ModelProvider,
} from '../../ports/model-provider';
import { DurableAgentRuntimeError } from '../../ports/durable-agent-runtime';

export type ModelProviderFamily =
  | 'deterministic_local'
  | 'openai_compatible'
  | 'openrouter'
  | 'anthropic_compatible'
  | 'google_gemini'
  | 'local_ollama';

export type AiTaskClass =
  | 'classification_extraction'
  | 'copilot_drafting'
  | 'complex_reasoning'
  | 'executive_summary'
  | 'multimodal_vision';

export type DataSensitivityPolicy = 'synthetic_only' | 'redacted_pii_only' | 'local_only';

export type ModelAdapterStatus = 'executable' | 'registry_only';

export interface ModelProviderProfile {
  readonly providerFamily: ModelProviderFamily;
  readonly displayName: string;
  readonly adapterStatus: ModelAdapterStatus;
  readonly defaultModel: string;
  readonly capabilities: Readonly<{
    readonly chat: boolean;
    readonly structuredOutput: boolean;
    readonly toolCalling: boolean;
    readonly streaming: boolean;
    readonly embedding: boolean;
    readonly reranking: boolean;
  }>;
  readonly dataBoundary: DataSensitivityPolicy;
  readonly configured: boolean;
  readonly active: boolean;
  readonly circuitState: 'closed' | 'half_open' | 'open';
  readonly estimatedCostPer1kTokensUsd: number;
}

export interface TaskRoutingPolicy {
  readonly taskClass: AiTaskClass;
  readonly preferredProvider: ModelProviderFamily;
  readonly preferredModel: string;
  readonly fallbackProvider: ModelProviderFamily;
  readonly maxLatencyMs: number;
  readonly maxCostMicroUsd: number;
  readonly allowExternalProviderForRealData: boolean;
}

export interface WorkspaceGatewayPolicy {
  readonly workspaceId: string;
  readonly emergencyAiDisabled: boolean;
  readonly generationMode: ModelGenerationMode;
  readonly activeProviderFamily: ModelProviderFamily;
  readonly activeModelId: string;
  readonly dailyBudgetUsd: number;
  readonly perRequestBudgetUsd: number;
  readonly dataHandlingPolicy: DataSensitivityPolicy;
  readonly providers: readonly ModelProviderProfile[];
  readonly taskRoutes: readonly TaskRoutingPolicy[];
  readonly updatedAt: string;
}

const VALID_PROVIDER_FAMILIES = new Set<ModelProviderFamily>([
  'deterministic_local',
  'openai_compatible',
  'openrouter',
  'anthropic_compatible',
  'google_gemini',
  'local_ollama',
]);

const DEFAULT_TASK_ROUTES: readonly TaskRoutingPolicy[] = Object.freeze([
  { taskClass: 'classification_extraction', preferredProvider: 'deterministic_local', preferredModel: 'north-start-rules-v2', fallbackProvider: 'deterministic_local', maxLatencyMs: 500, maxCostMicroUsd: 10_000, allowExternalProviderForRealData: false },
  { taskClass: 'copilot_drafting', preferredProvider: 'openai_compatible', preferredModel: 'gpt-4o-mini', fallbackProvider: 'deterministic_local', maxLatencyMs: 8_000, maxCostMicroUsd: 50_000, allowExternalProviderForRealData: false },
  { taskClass: 'complex_reasoning', preferredProvider: 'openai_compatible', preferredModel: 'gpt-4o-mini', fallbackProvider: 'deterministic_local', maxLatencyMs: 12_000, maxCostMicroUsd: 100_000, allowExternalProviderForRealData: false },
  { taskClass: 'executive_summary', preferredProvider: 'openai_compatible', preferredModel: 'gpt-4o-mini', fallbackProvider: 'deterministic_local', maxLatencyMs: 10_000, maxCostMicroUsd: 50_000, allowExternalProviderForRealData: false },
  { taskClass: 'multimodal_vision', preferredProvider: 'openrouter', preferredModel: 'tencent/hy4-flash', fallbackProvider: 'deterministic_local', maxLatencyMs: 20_000, maxCostMicroUsd: 50_000, allowExternalProviderForRealData: false },
]);

/**
 * §17–§18 Provider-Agnostic AI Model Gateway, Task Routing, Circuit Breaker & Cost Governance.
 *
 * Guardrails:
 * - Never exposes API keys or secrets.
 * - Never silently reroutes restricted/real data to an external provider with different data-processing permissions.
 * - Supports workspace-scoped emergency AI disable and task-to-model routing policy inspection/updates.
 */
export class AiModelGatewayService {
  private readonly emergencyDisabledByWorkspace = new Map<string, boolean>();
  private readonly customRoutesByWorkspace = new Map<string, readonly TaskRoutingPolicy[]>();
  private readonly circuitFailures = new Map<string, { count: number; openedAtMs: number | null }>();
  private readonly updatedAtByWorkspace = new Map<string, string>();

  constructor(
    private readonly modelProvider: Pick<ModelProvider, 'providerId' | 'isEnabled'> & {
      readonly getMode?: () => ModelGenerationMode;
      readonly generateStructured?: ModelProvider['generateStructured'];
    },
    private readonly env: NodeJS.ProcessEnv = process.env,
    private readonly clock: () => Date = () => new Date(),
    private readonly extras?: {
      readonly resolveProvider?: (actor: AuthContext, taskClass: AiTaskClass) => Promise<ModelProvider | null>;
      readonly readEmergencyDisabled?: (workspaceId: string) => Promise<boolean>;
      readonly writeEmergencyDisabled?: (actor: AuthContext, disabled: boolean) => Promise<void>;
    },
  ) {}

  async isEmergencyDisabledAsync(workspaceId: string): Promise<boolean> {
    if (this.isEmergencyDisabled(workspaceId)) return true;
    if (!this.extras?.readEmergencyDisabled) return false;
    try {
      const dbDisabled = await this.extras.readEmergencyDisabled(workspaceId);
      if (dbDisabled) this.emergencyDisabledByWorkspace.set(workspaceId, true);
      return Boolean(dbDisabled);
    } catch {
      return true; // Fail CLOSED on DB/policy read failure
    }
  }

  async checkExecutionPolicy(input: {
    readonly actor: AuthContext;
    readonly taskClass: AiTaskClass;
    readonly dataClassification: 'synthetic' | 'real';
  }): Promise<{
    readonly allowed: boolean;
    readonly selectedProvider: ModelProviderFamily;
    readonly selectedModel: string;
    readonly managedProvider?: ModelProvider | null;
    readonly reason?: string;
  }> {
    if (this.extras?.readEmergencyDisabled) {
      let dbDisabled = false;
      try { dbDisabled = await this.extras.readEmergencyDisabled(input.actor.workspaceId); } catch { dbDisabled = true; }
      if (dbDisabled) {
        this.emergencyDisabledByWorkspace.set(input.actor.workspaceId, true);
        return { allowed: false, selectedProvider: 'deterministic_local', selectedModel: 'north-start-rules-v2', reason: 'EMERGENCY_STOP_PERSISTED' };
      }
    }
    let managedProvider: ModelProvider | null = null;
    if (this.extras?.resolveProvider) {
      const candidate = await this.extras.resolveProvider(input.actor, input.taskClass).catch(() => null);
      if (candidate && candidate.isEnabled()) managedProvider = candidate;
    }
    const route = this.resolveRouteForTask({
      workspaceId: input.actor.workspaceId,
      taskClass: input.taskClass,
      dataClassification: input.dataClassification,
      managedProviderAvailable: Boolean(managedProvider),
    });
    if (route.blockedByEmergencyStop) return { allowed: false, selectedProvider: 'deterministic_local', selectedModel: 'north-start-rules-v2', reason: 'EMERGENCY_STOP' };
    if (route.blockedByDataPolicy) return { allowed: false, selectedProvider: 'deterministic_local', selectedModel: 'north-start-rules-v2', reason: 'DATA_POLICY_BLOCKED' };
    if (route.blockedByCircuitBreaker) return { allowed: false, selectedProvider: 'deterministic_local', selectedModel: 'north-start-rules-v2', reason: 'CIRCUIT_OPEN' };
    if (route.selectedProvider === 'deterministic_local') {
      return { allowed: false, selectedProvider: 'deterministic_local', selectedModel: 'north-start-rules-v2', reason: 'DETERMINISTIC_ROUTE_SELECTED' };
    }
    return { allowed: true, selectedProvider: route.selectedProvider, selectedModel: route.selectedModel, managedProvider };
  }

  async executeStructured<TOutput>(input: {
    readonly actor: AuthContext;
    readonly taskClass: AiTaskClass;
    readonly dataClassification: 'synthetic' | 'real';
    readonly request: ModelGenerateStructuredRequest<TOutput>;
  }): Promise<{
    readonly ok: boolean;
    readonly selectedProvider: ModelProviderFamily;
    readonly result?: ModelGenerateStructuredResult<TOutput>;
    readonly reason?: string;
  }> {
    const policy = await this.checkExecutionPolicy({
      actor: input.actor,
      taskClass: input.taskClass,
      dataClassification: input.dataClassification,
    });
    if (!policy.allowed) {
      return { ok: false, selectedProvider: 'deterministic_local', reason: policy.reason };
    }
    let provider: Pick<ModelProvider, 'providerId' | 'isEnabled' | 'generateStructured'> | null = policy.managedProvider ?? null;
    if (!provider && this.modelProvider.isEnabled() && typeof this.modelProvider.generateStructured === 'function') {
      provider = this.modelProvider as Pick<ModelProvider, 'providerId' | 'isEnabled' | 'generateStructured'>;
    }
    if (!provider || !provider.isEnabled()) {
      return { ok: false, selectedProvider: 'deterministic_local', reason: 'NO_EXECUTABLE_PROVIDER' };
    }
    // P1-2: Verify resolved provider identity matches local-only policy when dataClassification === 'real'.
    // A workspace-managed qualified DB model (`policy.managedProvider`) explicitly configured by workspace
    // admin is authorized unless custom route policy explicitly denies external real-data execution.
    const isLocalProvider = provider.providerId.includes('ollama') || provider.providerId.includes('deterministic');
    if (input.dataClassification === 'real' && !isLocalProvider) {
      const hasCustomOverride = this.customRoutesByWorkspace.has(input.actor.workspaceId);
      const route = this.getWorkspacePolicyInternal(input.actor.workspaceId).taskRoutes.find((r) => r.taskClass === input.taskClass);
      const authorizedByManagedModel = Boolean(policy.managedProvider) && !hasCustomOverride;
      if (!route?.allowExternalProviderForRealData && !authorizedByManagedModel) {
        return { ok: false, selectedProvider: 'deterministic_local', reason: 'DATA_POLICY_BLOCKED' };
      }
    }
    try {
      const result = await provider.generateStructured(input.request);
      this.recordProviderOutcome(policy.selectedProvider, true, input.actor.workspaceId);
      return { ok: true, selectedProvider: policy.selectedProvider, result };
    } catch {
      this.recordProviderOutcome(policy.selectedProvider, false, input.actor.workspaceId);
      return { ok: false, selectedProvider: 'deterministic_local', reason: 'PROVIDER_EXECUTION_FAILED' };
    }
  }

  isEmergencyDisabled(workspaceId: string): boolean {
    return this.emergencyDisabledByWorkspace.get(workspaceId) === true;
  }

  recordProviderOutcome(family: ModelProviderFamily, ok: boolean, workspaceId = '_global'): void {
    const key = `${workspaceId}:${family}`;
    if (ok) {
      this.circuitFailures.set(key, { count: 0, openedAtMs: null });
      return;
    }
    const prev = this.circuitFailures.get(key) ?? { count: 0, openedAtMs: null };
    const nextCount = prev.count + 1;
    this.circuitFailures.set(key, {
      count: nextCount,
      openedAtMs: nextCount >= 3 ? this.clock().getTime() : prev.openedAtMs,
    });
  }

  getCircuitState(family: ModelProviderFamily, workspaceId = '_global'): 'closed' | 'half_open' | 'open' {
    const state = this.circuitFailures.get(`${workspaceId}:${family}`) ?? this.circuitFailures.get(`_global:${family}`);
    if (!state || state.openedAtMs === null) return 'closed';
    const elapsed = this.clock().getTime() - state.openedAtMs;
    if (elapsed >= 60_000) return 'half_open';
    return 'open';
  }

  resolveRouteForTask(input: {
    readonly workspaceId: string;
    readonly taskClass: AiTaskClass;
    readonly dataClassification: 'synthetic' | 'real';
    readonly managedProviderAvailable?: boolean;
  }): {
    readonly selectedProvider: ModelProviderFamily;
    readonly selectedModel: string;
    readonly blockedByDataPolicy: boolean;
    readonly blockedByEmergencyStop: boolean;
    readonly blockedByCircuitBreaker: boolean;
  } {
    if (this.isEmergencyDisabled(input.workspaceId)) {
      return Object.freeze({
        selectedProvider: 'deterministic_local',
        selectedModel: 'north-start-rules-v2',
        blockedByDataPolicy: false,
        blockedByEmergencyStop: true,
        blockedByCircuitBreaker: false,
      });
    }
    const policy = this.getWorkspacePolicyInternal(input.workspaceId);
    const route = policy.taskRoutes.find((r) => r.taskClass === input.taskClass) ?? DEFAULT_TASK_ROUTES[0];
    if (route.preferredProvider !== 'deterministic_local' && route.preferredProvider !== 'local_ollama') {
      const managedAuthorized = Boolean(input.managedProviderAvailable) && !this.customRoutesByWorkspace.has(input.workspaceId);
      if (input.dataClassification === 'real' && !route.allowExternalProviderForRealData && !managedAuthorized) {
        return Object.freeze({
          selectedProvider: 'deterministic_local',
          selectedModel: 'north-start-rules-v2',
          blockedByDataPolicy: true,
          blockedByEmergencyStop: false,
          blockedByCircuitBreaker: false,
        });
      }
      if (!this.modelProvider.isEnabled() && !input.managedProviderAvailable) {
        return Object.freeze({
          selectedProvider: 'deterministic_local',
          selectedModel: 'north-start-rules-v2',
          blockedByDataPolicy: false,
          blockedByEmergencyStop: false,
          blockedByCircuitBreaker: false,
        });
      }
      if (this.getCircuitState(route.preferredProvider, input.workspaceId) === 'open') {
        return Object.freeze({
          selectedProvider: route.fallbackProvider,
          selectedModel: 'north-start-rules-v2',
          blockedByDataPolicy: false,
          blockedByEmergencyStop: false,
          blockedByCircuitBreaker: true,
        });
      }
    }
    return Object.freeze({
      selectedProvider: route.preferredProvider,
      selectedModel: route.preferredModel,
      blockedByDataPolicy: false,
      blockedByEmergencyStop: false,
      blockedByCircuitBreaker: false,
    });
  }

  getWorkspacePolicy(actor: AuthContext | null): WorkspaceGatewayPolicy {
    if (!actor || !actor.workspaceId?.trim() || !actor.userId?.trim()) {
      throw new DurableAgentRuntimeError('UNAUTHORIZED', 401, 'Authenticated session required');
    }
    if (actor.isDemo) {
      throw new DurableAgentRuntimeError('FORBIDDEN', 403, 'Demo actor cannot inspect AI Model Gateway');
    }
    return this.getWorkspacePolicyInternal(actor.workspaceId);
  }

  async getWorkspacePolicyAsync(actor: AuthContext | null): Promise<WorkspaceGatewayPolicy> {
    const base = this.getWorkspacePolicy(actor);
    if (!actor || !this.extras?.readEmergencyDisabled) return base;
    const dbDisabled = await this.isEmergencyDisabledAsync(actor.workspaceId);
    return dbDisabled === base.emergencyAiDisabled ? base : this.getWorkspacePolicyInternal(actor.workspaceId);
  }

  async updateWorkspacePolicyAsync(actor: AuthContext | null, body: unknown): Promise<WorkspaceGatewayPolicy> {
    const updated = this.updateWorkspacePolicy(actor, body, true);
    if (actor && this.extras?.writeEmergencyDisabled && body && typeof body === 'object' && 'emergencyAiDisabled' in (body as Record<string, unknown>)) {
      await this.extras.writeEmergencyDisabled(actor, updated.emergencyAiDisabled);
    }
    return updated;
  }

  updateWorkspacePolicy(actor: AuthContext | null, body: unknown, skipAsyncWrite = false): WorkspaceGatewayPolicy {
    if (!actor || !actor.workspaceId?.trim() || !actor.userId?.trim()) {
      throw new DurableAgentRuntimeError('UNAUTHORIZED', 401, 'Authenticated session required');
    }
    if (actor.isDemo || actor.role !== 'admin') {
      throw new DurableAgentRuntimeError('FORBIDDEN', 403, 'Only workspace admin can update AI Model Gateway policy');
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'Request body must be a JSON object');
    }
    const obj = body as Record<string, unknown>;
    if (obj.emergencyAiDisabled !== undefined) {
      if (typeof obj.emergencyAiDisabled !== 'boolean') {
        throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'emergencyAiDisabled must be boolean');
      }
      this.emergencyDisabledByWorkspace.set(actor.workspaceId, obj.emergencyAiDisabled);
      if (!skipAsyncWrite && this.extras?.writeEmergencyDisabled) {
        void this.extras.writeEmergencyDisabled(actor, obj.emergencyAiDisabled).catch(() => undefined);
      }
    }
    if (obj.taskRoutes !== undefined) {
      if (!Array.isArray(obj.taskRoutes) || obj.taskRoutes.length === 0 || obj.taskRoutes.length > 8) {
        throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'taskRoutes must be a non-empty array');
      }
      const nextRoutes: TaskRoutingPolicy[] = [];
      for (const item of obj.taskRoutes) {
        if (!item || typeof item !== 'object' || Array.isArray(item)) {
          throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'Invalid task route item');
        }
        const r = item as Record<string, unknown>;
        const base = DEFAULT_TASK_ROUTES.find((d) => d.taskClass === r.taskClass);
        if (!base) throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'Unknown taskClass');
        const pref = r.preferredProvider as ModelProviderFamily;
        if (!VALID_PROVIDER_FAMILIES.has(pref)) {
          throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'Unsupported preferredProvider');
        }
        nextRoutes.push(
          Object.freeze({
            taskClass: base.taskClass,
            preferredProvider: pref,
            preferredModel:
              typeof r.preferredModel === 'string' && r.preferredModel.trim().length >= 2 && r.preferredModel.trim().length <= 64
                ? r.preferredModel.trim()
                : base.preferredModel,
            fallbackProvider: 'deterministic_local',
            maxLatencyMs: base.maxLatencyMs,
            maxCostMicroUsd: base.maxCostMicroUsd,
            allowExternalProviderForRealData: Boolean(r.allowExternalProviderForRealData),
          }),
        );
      }
      this.customRoutesByWorkspace.set(actor.workspaceId, Object.freeze(nextRoutes));
    }
    this.updatedAtByWorkspace.set(actor.workspaceId, this.clock().toISOString());
    return this.getWorkspacePolicyInternal(actor.workspaceId);
  }

  private getWorkspacePolicyInternal(workspaceId: string): WorkspaceGatewayPolicy {
    const emergencyAiDisabled = this.isEmergencyDisabled(workspaceId);
    const providerEnabled = !emergencyAiDisabled && this.modelProvider.isEnabled();
    const rawMode = (this.env.MODEL_PROVIDER_MODE ?? '').trim().toLowerCase();
    const activeModelId =
      (this.env.MODEL_PROVIDER_MODEL_ID ?? this.env.MODEL_PROVIDER_MODEL ?? 'gpt-4o-mini').trim() || 'gpt-4o-mini';
    const openaiConfigured = Boolean(this.env.MODEL_PROVIDER_API_KEY || this.env.OPENAI_API_KEY);
    const openrouterConfigured = Boolean(this.env.OPENROUTER_API_KEY || this.env.OPENROUTER_API);
    const anthropicConfigured = Boolean(this.env.ANTHROPIC_API_KEY);
    const geminiConfigured = Boolean(this.env.GEMINI_API_KEY);
    const ollamaConfigured = Boolean(this.env.OLLAMA_BASE_URL);

    const generationMode: ModelGenerationMode = !providerEnabled
      ? 'DETERMINISTIC_RULES'
      : typeof this.modelProvider.getMode === 'function'
        ? this.modelProvider.getMode()
        : this.modelProvider.providerId.includes('test-double')
          ? 'MODEL_ASSISTED_TEST_DOUBLE'
          : 'MODEL_ASSISTED';

    const activeProviderFamily: ModelProviderFamily = !providerEnabled
      ? 'deterministic_local'
      : rawMode === 'openrouter' || this.modelProvider.providerId.includes('openrouter')
        ? 'openrouter'
        : rawMode === 'anthropic_compatible'
          ? 'anthropic_compatible'
          : rawMode === 'google_gemini'
            ? 'google_gemini'
            : rawMode === 'local_ollama'
              ? 'local_ollama'
              : 'openai_compatible';

    const providers: readonly ModelProviderProfile[] = Object.freeze([
      {
        providerFamily: 'deterministic_local', displayName: 'North Start Deterministic Engine (Zero-Egress)',
        adapterStatus: 'executable', defaultModel: 'north-start-rules-v2',
        capabilities: { chat: false, structuredOutput: true, toolCalling: false, streaming: false, embedding: false, reranking: false },
        dataBoundary: 'local_only', configured: true, active: activeProviderFamily === 'deterministic_local',
        circuitState: 'closed', estimatedCostPer1kTokensUsd: 0,
      },
      {
        providerFamily: 'openai_compatible', displayName: 'OpenAI-Compatible Gateway',
        adapterStatus: 'executable', defaultModel: activeModelId,
        capabilities: { chat: true, structuredOutput: true, toolCalling: false, streaming: false, embedding: false, reranking: false },
        dataBoundary: 'redacted_pii_only', configured: openaiConfigured, active: activeProviderFamily === 'openai_compatible',
        circuitState: this.getCircuitState('openai_compatible', workspaceId), estimatedCostPer1kTokensUsd: 0.0004,
      },
      {
        providerFamily: 'openrouter', displayName: 'OpenRouter Multi-Model Gateway (Executable)',
        adapterStatus: 'executable', defaultModel: 'nvidia/nemotron-3.5-super-vl:free',
        capabilities: { chat: true, structuredOutput: true, toolCalling: true, streaming: false, embedding: false, reranking: false },
        dataBoundary: 'redacted_pii_only', configured: openrouterConfigured, active: activeProviderFamily === 'openrouter',
        circuitState: this.getCircuitState('openrouter', workspaceId), estimatedCostPer1kTokensUsd: 0,
      },
      {
        providerFamily: 'anthropic_compatible', displayName: 'Anthropic Claude Adapter (Executable)',
        adapterStatus: 'executable', defaultModel: 'claude-sonnet-4-20250514',
        capabilities: { chat: true, structuredOutput: true, toolCalling: false, streaming: false, embedding: false, reranking: false },
        dataBoundary: 'redacted_pii_only', configured: anthropicConfigured, active: activeProviderFamily === 'anthropic_compatible',
        circuitState: this.getCircuitState('anthropic_compatible', workspaceId), estimatedCostPer1kTokensUsd: 0.003,
      },
      {
        providerFamily: 'google_gemini', displayName: 'Google Gemini Adapter (Executable)',
        adapterStatus: 'executable', defaultModel: 'gemini-2.5-flash',
        capabilities: { chat: true, structuredOutput: true, toolCalling: false, streaming: false, embedding: false, reranking: false },
        dataBoundary: 'redacted_pii_only', configured: geminiConfigured, active: activeProviderFamily === 'google_gemini',
        circuitState: this.getCircuitState('google_gemini', workspaceId), estimatedCostPer1kTokensUsd: 0.0003,
      },
      {
        providerFamily: 'local_ollama', displayName: 'Local Private Model Runtime (Executable)',
        adapterStatus: 'executable', defaultModel: 'qwen2.5:7b-instruct',
        capabilities: { chat: true, structuredOutput: true, toolCalling: false, streaming: false, embedding: false, reranking: false },
        dataBoundary: 'local_only', configured: ollamaConfigured, active: activeProviderFamily === 'local_ollama',
        circuitState: this.getCircuitState('local_ollama', workspaceId), estimatedCostPer1kTokensUsd: 0,
      },
    ]);

    const perReqMicro = Number(
      this.env.MODEL_PROVIDER_MAX_COST_MICRO_USD ?? this.env.MODEL_MAX_COST_MICRO_USD_PER_REQUEST ?? '50000',
    );
    const dailyMicro = Number(
      this.env.MODEL_PROVIDER_DAILY_CAP_MICRO_USD ?? this.env.MODEL_MAX_DAILY_COST_MICRO_USD ?? '5000000',
    );

    const envPrimary = (this.env.AI_GATEWAY_PRIMARY_PROVIDER ?? '').trim().toLowerCase() as ModelProviderFamily;
    const primaryOverride = VALID_PROVIDER_FAMILIES.has(envPrimary) ? envPrimary : null;
    const allowRealForWorkspace = (this.env.AI_GATEWAY_ALLOW_EXTERNAL_REAL_WORKSPACES ?? '').split(',').map((s) => s.trim()).includes(workspaceId);
    const openRouterModel = (this.env.OPENROUTER_MODEL_ID ?? 'nvidia/nemotron-3.5-super-vl:free').trim();
    const visionModel = (this.env.OPENROUTER_VISION_MODEL_ID ?? 'tencent/hy4-flash').trim();
    const defaultRoutesForWorkspace = primaryOverride || allowRealForWorkspace
      ? Object.freeze(DEFAULT_TASK_ROUTES.map((r) => {
          const pref = r.taskClass === 'multimodal_vision' ? (primaryOverride ?? r.preferredProvider) : (r.preferredProvider === 'deterministic_local' ? r.preferredProvider : (primaryOverride ?? r.preferredProvider));
          const model = r.taskClass === 'multimodal_vision' ? visionModel : (pref === 'openrouter' ? openRouterModel : r.preferredModel);
          return Object.freeze({ ...r, preferredProvider: pref, preferredModel: model, allowExternalProviderForRealData: allowRealForWorkspace });
        }))
      : DEFAULT_TASK_ROUTES;

    return Object.freeze({
      workspaceId,
      emergencyAiDisabled,
      generationMode,
      activeProviderFamily,
      activeModelId: activeProviderFamily === 'deterministic_local' ? 'north-start-rules-v2' : activeModelId,
      dailyBudgetUsd: Number.isFinite(dailyMicro) ? Number((dailyMicro / 1_000_000).toFixed(2)) : 5,
      perRequestBudgetUsd: Number.isFinite(perReqMicro) ? Number((perReqMicro / 1_000_000).toFixed(4)) : 0.05,
      dataHandlingPolicy: activeProviderFamily === 'deterministic_local' || activeProviderFamily === 'local_ollama' ? 'local_only' : 'redacted_pii_only',
      providers,
      taskRoutes: this.customRoutesByWorkspace.get(workspaceId) ?? defaultRoutesForWorkspace,
      updatedAt: this.updatedAtByWorkspace.get(workspaceId) ?? this.clock().toISOString(),
    });
  }
}
