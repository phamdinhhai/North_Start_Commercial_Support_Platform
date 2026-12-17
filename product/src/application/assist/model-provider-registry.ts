import { ModelProviderError, type ModelProvider } from '../../ports/model-provider';

export type ModelCapability =
  | 'text_generation'
  | 'structured_output'
  | 'tool_calling'
  | 'streaming'
  | 'embedding'
  | 'reranking';

export type ProviderProtocol = 'deterministic' | 'openai_compatible' | 'test_double';
export type DataBoundary = 'synthetic_only' | 'redacted_pii_only' | 'local_only';

export interface ModelEndpointIdentity {
  readonly providerId: string;
  readonly providerFamily: string;
  readonly endpointId: string;
  readonly protocol: ProviderProtocol;
  readonly modelId: string;
  readonly modelRevision?: string;
  readonly capabilities: ReadonlySet<ModelCapability>;
  readonly dataBoundary: DataBoundary;
  readonly qualification: 'offline_verified' | 'live_authorized' | 'disabled';
  readonly provider: ModelProvider;
}

export interface ModelRouteRequest {
  readonly requiredCapabilities: readonly ModelCapability[];
  readonly dataClass: 'synthetic' | 'redacted_pii' | 'real';
  readonly endpointId: string;
}

export class ModelProviderRegistry {
  private readonly endpoints = new Map<string, ModelEndpointIdentity>();

  register(endpoint: ModelEndpointIdentity): void {
    if (!endpoint.providerId.trim() || !endpoint.endpointId.trim() || !endpoint.modelId.trim()) {
      throw new Error('provider, endpoint and model identities are required');
    }
    if (this.endpoints.has(endpoint.endpointId)) throw new Error(`duplicate endpoint: ${endpoint.endpointId}`);
    this.endpoints.set(endpoint.endpointId, Object.freeze({ ...endpoint, capabilities: new Set(endpoint.capabilities) }));
  }

  resolve(request: ModelRouteRequest): ModelEndpointIdentity {
    const selected = this.endpoints.get(request.endpointId);
    if (!selected || selected.qualification === 'disabled' || !selected.provider.isEnabled() ||
        (selected.qualification === 'offline_verified' && request.dataClass !== 'synthetic') ||
        !request.requiredCapabilities.every((capability) => selected.capabilities.has(capability)) ||
        (request.dataClass === 'real' && selected.dataBoundary !== 'local_only') ||
        (request.dataClass === 'redacted_pii' && selected.dataBoundary === 'synthetic_only')) {
      throw new ModelProviderError('FORBIDDEN', 403, 'Endpoint is ineligible for the requested capability or data policy');
    }
    return selected;
  }
}
