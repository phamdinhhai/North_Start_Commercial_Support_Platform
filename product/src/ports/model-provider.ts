/**
 * Governed AI ModelProvider Port (W8-F2 / §14, I-03 Draft-Only Boundary).
 *
 * Architecture rule: ports may import ONLY `domain/*` and sibling `ports/*` (no @nestjs, no pg).
 * Security & honesty rules:
 * - Every invocation requires a server-verified `AuthContext` matching `workspaceId` (I-09).
 * - Strictly `draftOnly: true` and `autoSendForbidden: true` — models may NEVER mutate
 *   commercial state or dispatch external messages autonomously (I-03).
 * - Structured output contract, bounded timeout, cost/token telemetry, and grounded
 *   evidence citation requirements are enforced at the port boundary.
 * - Default provider is `DISABLED_MODEL_PROVIDER` (zero live external API call or cost).
 */

import type { AuthContext } from './auth';

export const MODEL_PROVIDER = Symbol('MODEL_PROVIDER');

export type ModelGenerationMode = 'DETERMINISTIC_RULES' | 'MODEL_ASSISTED';

export type ModelTaskPurpose =
  | 'copilot_analysis'
  | 'reply_draft'
  | 'handoff_brief'
  | 'qualification_suggestion';

export type ModelProviderErrorCode =
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'MODEL_DISABLED'
  | 'MODEL_TIMEOUT'
  | 'BUDGET_EXCEEDED'
  | 'SCHEMA_VALIDATION_FAILED'
  | 'EVIDENCE_CITATION_MISSING'
  | 'PROVIDER_UNAVAILABLE';

export class ModelProviderError extends Error {
  constructor(
    readonly code: ModelProviderErrorCode,
    readonly status: number,
    message?: string,
  ) {
    super(message ?? code);
    this.name = 'ModelProviderError';
  }
}

export interface ModelRequestContext {
  /** Server-verified caller identity; `auth.workspaceId` MUST equal `workspaceId` and `!auth.isDemo`. */
  readonly auth: AuthContext;
  readonly workspaceId: string;
  readonly correlationId: string;
  readonly purpose: ModelTaskPurpose;
  /** Hard execution timeout in milliseconds (bounded per request). */
  readonly timeoutMs: number;
  readonly maxOutputTokens?: number;
  /** Optional per-request cost ceiling in micro-USD (1 USD = 1_000_000 micro-USD). */
  readonly maxCostMicroUsd?: number;
  /** Grounded replies MUST cite approved evidence snippet IDs. */
  readonly requireEvidenceCitations: true;
  /** Canonical I-03 invariant: model invocations are strictly draft-only. */
  readonly draftOnly: true;
}

export interface ModelEvidenceSnippet {
  readonly sourceId: string;
  readonly sourceKind: 'knowledge_document' | 'source_receipt' | 'handoff_context';
  readonly revisionNumber?: number;
  readonly excerpt: string;
}

export interface ModelStructuredOutputContract<TOutput> {
  readonly schemaId: string;
  readonly schemaVersion: string;
  readonly parse: (raw: unknown) => TOutput;
}

export interface ModelGenerateStructuredRequest<TOutput> {
  readonly context: ModelRequestContext;
  readonly systemPrompt: string;
  readonly userPrompt: string;
  readonly evidence: readonly ModelEvidenceSnippet[];
  readonly outputContract: ModelStructuredOutputContract<TOutput>;
}

export interface ModelEvidenceCitation {
  readonly sourceId: string;
  readonly quote: string;
}

export interface ModelUsageTelemetry {
  readonly providerId: string;
  readonly modelId: string;
  readonly promptTokens: number;
  readonly completionTokens: number;
  readonly totalTokens: number;
  readonly estimatedCostMicroUsd: number;
  readonly latencyMs: number;
  readonly timedOut: boolean;
}

export interface ModelGenerateStructuredResult<TOutput> {
  readonly generationMode: ModelGenerationMode;
  readonly output: TOutput;
  readonly citations: readonly ModelEvidenceCitation[];
  readonly telemetry: ModelUsageTelemetry;
  readonly review: 'REQUIRES_HUMAN_REVIEW';
  readonly autoSendForbidden: true;
  readonly draftOnly: true;
}

export interface ModelProvider {
  readonly providerId: string;
  isEnabled(): boolean;
  generateStructured<TOutput>(
    request: ModelGenerateStructuredRequest<TOutput>,
  ): Promise<ModelGenerateStructuredResult<TOutput>>;
}

/**
 * Validates request-context authorization and I-03 / citation boundaries prior to any provider call.
 */
export function assertModelRequestContext(context: ModelRequestContext): void {
  if (!context.auth || !context.auth.workspaceId.trim() || !context.auth.userId.trim()) {
    throw new ModelProviderError('UNAUTHORIZED', 401, 'Authenticated context required');
  }
  if (context.auth.isDemo || context.auth.workspaceId !== context.workspaceId) {
    throw new ModelProviderError('FORBIDDEN', 403, 'Workspace mismatch or demo session denied');
  }
  if (context.draftOnly !== true || context.requireEvidenceCitations !== true) {
    throw new ModelProviderError('FORBIDDEN', 403, 'I-03 draft-only and evidence citation guards required');
  }
  if (!Number.isFinite(context.timeoutMs) || context.timeoutMs < 100 || context.timeoutMs > 60_000) {
    throw new ModelProviderError('PROVIDER_UNAVAILABLE', 400, 'timeoutMs must be between 100 and 60000');
  }
}

/**
 * Fail-closed default provider incurring zero live external API calls or token costs.
 */
export const DISABLED_MODEL_PROVIDER: ModelProvider = Object.freeze({
  providerId: 'disabled-deterministic-only',
  isEnabled: () => false,
  async generateStructured<TOutput>(
    request: ModelGenerateStructuredRequest<TOutput>,
  ): Promise<ModelGenerateStructuredResult<TOutput>> {
    assertModelRequestContext(request.context);
    throw new ModelProviderError(
      'MODEL_DISABLED',
      503,
      'External model execution is disabled; using deterministic rules only (zero external API cost)',
    );
  },
});
