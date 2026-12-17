import { ModelProviderRegistry } from '../../application/assist/model-provider-registry';
import {
  assertModelRequestContext, ModelProviderError, type ModelBudgetLedger, type ModelProvider,
  type ModelGenerateStructuredRequest,
} from '../../ports/model-provider';
import { HttpModelProvider } from './http-model-provider';

const purposes = ['copilot_analysis', 'reply_draft', 'handoff_brief', 'qualification_suggestion'] as const;

/** Process-owned offline configuration. Browser requests cannot supply endpoints or route selectors. */
export function createConfiguredLoopbackModelProvider(
  raw: string,
  ledger: ModelBudgetLedger | undefined,
): ModelProvider {
  const registry = new ModelProviderRegistry();
  const routes = new Map<string, string>();
  let config: unknown;
  try { config = JSON.parse(raw); } catch { throw new Error('Invalid loopback model configuration'); }
  if (!Array.isArray(config) || config.length === 0 || config.length > 8) {
    throw new Error('Expected one to eight loopback model endpoints');
  }
  for (const value of config as unknown[]) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid loopback endpoint');
    const { id, modelId, baseUrl, workspace, purpose } = value as Record<string, unknown>;
    if (![id, modelId, workspace].every((field) => typeof field === 'string' && /^[a-zA-Z0-9._:-]{1,80}$/.test(field)) ||
        typeof baseUrl !== 'string' || !/^http:\/\/127\.0\.0\.1:\d{1,5}(?:\/|$)/.test(baseUrl) ||
        !purposes.some((candidate) => candidate === purpose)) {
      throw new Error('Invalid loopback endpoint identity, URL, workspace or purpose');
    }
    const routeKey = JSON.stringify([workspace, purpose]);
    if (routes.has(routeKey)) throw new Error('Duplicate loopback workspace and purpose route');
    const provider = new HttpModelProvider({ mode: 'test_double', baseUrl, modelId: String(modelId), budgetLedger: ledger });
    const endpointId = String(id);
    registry.register({
      providerId: provider.providerId, providerFamily: 'test_double', endpointId,
      protocol: 'test_double', modelId: String(modelId), capabilities: new Set(['structured_output']),
      dataBoundary: 'synthetic_only', qualification: 'offline_verified', provider,
    });
    routes.set(routeKey, endpointId);
  }
  return {
    providerId: 'registry-test-double',
    isEnabled: () => true,
    async generateStructured<TOutput>(request: ModelGenerateStructuredRequest<TOutput>) {
      assertModelRequestContext(request.context);
      const endpoint = registry.resolve({
        endpointId: routes.get(JSON.stringify([request.context.workspaceId, request.context.purpose])) ?? '',
        requiredCapabilities: ['structured_output'],
        dataClass: 'synthetic',
      });
      const response = await endpoint.provider.generateStructured(request);
      if (response.telemetry.modelId !== endpoint.modelId || response.telemetry.returnedModelId !== endpoint.modelId) {
        throw new ModelProviderError('SCHEMA_VALIDATION_FAILED', 502, 'Unexpected loopback model identity');
      }
      return {
        ...response,
        telemetry: {
          ...response.telemetry,
          endpointId: endpoint.endpointId,
          requestedModelId: endpoint.modelId,
          protocol: 'test_double' as const,
        },
      };
    },
  };
}
