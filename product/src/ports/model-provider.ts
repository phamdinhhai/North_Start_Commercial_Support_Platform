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

export type ModelGenerationMode =
  | 'DETERMINISTIC_RULES'
  | 'MODEL_ASSISTED'
  | 'MODEL_ASSISTED_TEST_DOUBLE';

export type ModelIntelligenceMode = 'fast' | 'balanced' | 'deep' | 'research';

export type ModelTaskPurpose =
  | 'copilot_analysis'
  | 'reply_draft'
  | 'handoff_brief'
  | 'qualification_suggestion';

export type ModelProviderErrorCode =
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'MODEL_DISABLED'
  | 'MODEL_CREDENTIAL_MISSING'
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

export interface ModelImagePart {
  readonly mimeType: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif';
  readonly dataBase64: string;
}

export interface ModelGenerateStructuredRequest<TOutput> {
  readonly context: ModelRequestContext;
  readonly systemPrompt: string;
  readonly userPrompt: string;
  readonly evidence: readonly ModelEvidenceSnippet[];
  readonly imageParts?: readonly ModelImagePart[];
  readonly outputContract: ModelStructuredOutputContract<TOutput>;
}

export interface ModelEvidenceCitation {
  readonly sourceId: string;
  readonly quote: string;
}

export const MODEL_BUDGET_HONESTY_DISCLOSURE =
  'Application-layer pre-call estimate only; post-call overage detection does NOT prevent already-incurred vendor spend. Real hard spend caps require vendor-side billing limits.' as const;

export interface ModelUsageTelemetry {
  readonly providerId: string;
  readonly modelId: string;
  readonly endpointId?: string;
  readonly requestedModelId?: string;
  readonly returnedModelId?: string;
  readonly protocol?: 'test_double';
  readonly promptTokens: number;
  readonly completionTokens: number;
  readonly totalTokens: number;
  /** Pre-call worst-case application estimate (input + maxOutputTokens) enforced BEFORE calling provider. */
  readonly applicationEstimatedBudgetMicroUsd: number;
  /** Post-call cost estimate derived from provider-reported token usage. */
  readonly postCallObservedCostMicroUsd: number;
  /** Configured per-request application ceiling in micro-USD. */
  readonly configuredMaxCostMicroUsd: number;
  /** Backward-compatible alias for `postCallObservedCostMicroUsd`. */
  readonly estimatedCostMicroUsd: number;
  /** Always false in application code: hard spend caps require vendor-side billing limits. */
  readonly vendorBillingCapEnforced: false;
  readonly budgetDisclosure: string;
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
  if (!Number.isFinite(context.timeoutMs) || context.timeoutMs < 100 || context.timeoutMs > 90_000) {
    throw new ModelProviderError('PROVIDER_UNAVAILABLE', 400, 'timeoutMs must be between 100 and 90000');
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

export const COPILOT_CORRECTION_STORE = Symbol('COPILOT_CORRECTION_STORE');

export interface RecordCopilotCorrectionInput {
  readonly workspaceId: string;
  readonly leadId: string;
  readonly actorUserId: string;
  readonly originalDraft: string;
  readonly correctedDraft: string;
  readonly generationMode: ModelGenerationMode;
  readonly reason: string | null;
  readonly sourceDocumentIds: readonly string[];
  readonly correlationId: string | null;
  readonly recordedAtIso: string;
}

export interface CopilotCorrectionRecord {
  readonly correctionId: string;
  readonly workspaceId: string;
  readonly leadId: string;
  readonly actorUserId: string;
  readonly originalDraft: string;
  readonly correctedDraft: string;
  readonly generationMode: ModelGenerationMode;
  readonly reason: string | null;
  readonly sourceDocumentIds: readonly string[];
  readonly correlationId: string | null;
  readonly recordedAt: string;
  readonly review: 'HUMAN_CORRECTED_DRAFT_RECORDED';
  readonly autoSendForbidden: true;
  readonly commercialStateMutated: false;
}

/**
 * Append-only audit sink for human corrections of Copilot drafts (I-03 / I-05).
 * Never mutates Lead, Customer, Handoff, Outcome, WorkItem, or sends outbound messages.
 */
export interface CopilotCorrectionStore {
  recordCorrection(input: RecordCopilotCorrectionInput): Promise<CopilotCorrectionRecord>;
  listCorrectionsForLead(workspaceId: string, leadId: string): Promise<readonly CopilotCorrectionRecord[]>;
}

export const MODEL_BUDGET_LEDGER = Symbol('MODEL_BUDGET_LEDGER');

export type ModelBudgetReservationStatus = 'reserved' | 'settled' | 'released' | 'ambiguous';

export interface ModelBudgetReservationInput {
  readonly workspaceId: string;
  readonly actorUserId: string;
  readonly correlationId: string;
  readonly purpose: ModelTaskPurpose;
  readonly providerId: string;
  readonly modelId: string;
  readonly reservedMicroUsd: number;
  readonly dailyCapMicroUsd: number;
  readonly maxConcurrentInFlight: number;
  readonly leaseTtlMs: number;
  readonly nowIso: string;
}

export interface ModelBudgetReservationRecord {
  readonly reservationId: string;
  readonly workspaceId: string;
  readonly correlationId: string;
  readonly status: ModelBudgetReservationStatus;
  readonly reservedMicroUsd: number;
  readonly observedMicroUsd: number | null;
  readonly usageDate: string;
  readonly leaseExpiresAt: string;
  readonly replayed: boolean;
}

export interface ModelBudgetBreakdownRow {
  readonly key: string;
  readonly settledCallsCount: number;
  readonly settledMicroUsd: number;
  readonly settledPromptTokens: number;
  readonly settledCompletionTokens: number;
}

export interface ModelBudgetWorkspaceSummary {
  readonly workspaceId: string;
  readonly usageDate: string;
  readonly settledMicroUsd: number;
  readonly activeReservedMicroUsd: number;
  readonly ambiguousMicroUsd: number;
  readonly activeInFlightCount: number;
  readonly settledCallsCount?: number;
  readonly settledPromptTokens?: number;
  readonly settledCompletionTokens?: number;
  readonly byUser?: readonly ModelBudgetBreakdownRow[];
  readonly byPurpose?: readonly ModelBudgetBreakdownRow[];
}

/**
 * Durable pre-call AI model budget reservation & settlement ledger (AIA-02 / AIP-02 / GR02-G-02).
 * Enforces workspace daily spend and cross-worker concurrency caps BEFORE provider dispatch.
 * Preserves honesty disclosure: application caps do not replace vendor-side billing limits.
 */
export interface ModelBudgetLedger {
  reserve(input: ModelBudgetReservationInput): Promise<ModelBudgetReservationRecord>;
  settle(input: {
    readonly workspaceId: string;
    readonly correlationId: string;
    readonly observedMicroUsd: number;
    readonly promptTokens: number;
    readonly completionTokens: number;
    readonly settledAtIso: string;
  }): Promise<void>;
  release(input: {
    readonly workspaceId: string;
    readonly correlationId: string;
    readonly reasonCode: string;
    readonly settledAtIso: string;
  }): Promise<void>;
  markAmbiguous(input: {
    readonly workspaceId: string;
    readonly correlationId: string;
    readonly reasonCode: string;
    readonly settledAtIso: string;
  }): Promise<void>;
  getWorkspaceSummary(workspaceId: string, nowIso: string): Promise<ModelBudgetWorkspaceSummary>;
}
