import { randomUUID } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import type { MediaAssetStorePort } from '../../ports/adaptive-runtime-ports';
import { DurableAgentRuntimeError } from '../../ports/durable-agent-runtime';
import {
  ModelProviderError,
  type ModelImagePart,
  type ModelStructuredOutputContract,
} from '../../ports/model-provider';
import type { AiModelGatewayService } from './ai-model-gateway.service';

const SUPPORTED_VISION_MIMES = new Set<ModelImagePart['mimeType']>([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
]);
const MAX_VISION_BYTES = 4 * 1024 * 1024;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface MultimodalVisionAnalysisOutput {
  readonly summary: string;
  readonly extractedText: readonly string[];
  readonly commercialSignals: readonly string[];
  readonly confidence: 'high' | 'medium' | 'low';
  readonly caveats: readonly string[];
}

export interface MultimodalVisionAnalysisResult {
  readonly requestId: string;
  readonly assetId: string;
  readonly mimeType: ModelImagePart['mimeType'];
  readonly sha256: string | null;
  readonly generationMode: 'MODEL_ASSISTED' | 'MODEL_ASSISTED_TEST_DOUBLE' | 'DETERMINISTIC_RULES';
  readonly analysis: MultimodalVisionAnalysisOutput;
  readonly provenance: Readonly<{
    readonly assetId: string;
    readonly provider: string;
    readonly sourceObjectRef: string;
    readonly sha256: string | null;
    readonly sizeBytes: number;
  }>;
  readonly review: 'REQUIRES_HUMAN_REVIEW';
  readonly autoSendForbidden: true;
  readonly commercialStateMutated: false;
}

const VISION_OUTPUT_CONTRACT: ModelStructuredOutputContract<MultimodalVisionAnalysisOutput> = Object.freeze({
  schemaId: 'north_start_multimodal_vision_analysis',
  schemaVersion: '1',
  parse(raw: unknown): MultimodalVisionAnalysisOutput {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new ModelProviderError('SCHEMA_VALIDATION_FAILED', 502, 'Vision output must be an object');
    }
    const obj = raw as Record<string, unknown>;
    const summary = typeof obj.summary === 'string' ? obj.summary.trim().slice(0, 1_500) : '';
    if (!summary) throw new ModelProviderError('SCHEMA_VALIDATION_FAILED', 502, 'Vision summary is required');
    const toList = (v: unknown) =>
      Array.isArray(v)
        ? Object.freeze(v.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).slice(0, 12).map((x) => x.trim().slice(0, 240)))
        : Object.freeze([]);
    const rawConf = typeof obj.confidence === 'string' ? obj.confidence.trim().toLowerCase() : 'medium';
    const confidence: 'high' | 'medium' | 'low' =
      rawConf === 'high' || rawConf === 'low' ? rawConf : 'medium';
    return Object.freeze({
      summary,
      extractedText: toList(obj.extractedText),
      commercialSignals: toList(obj.commercialSignals),
      confidence,
      caveats: toList(obj.caveats),
    });
  },
});

/**
 * Layer 9 Governed Multimodal Enterprise Vision Service (I-03 draft-only, I-09 RBAC, O-AI & O-MEDIA gated).
 * Analyzes authorized cached image assets (receipts, product photos, ad creatives) through the shared
 * AiModelGatewayService without bypassing egress policy, budget ledger, or media access controls.
 */
export class MultimodalVisionService {
  constructor(
    private readonly mediaStore: MediaAssetStorePort | null,
    private readonly gateway: Pick<AiModelGatewayService, 'executeStructured'> | null,
    private readonly syntheticWorkspace: boolean = false,
  ) {}

  async analyzeAuthorizedAsset(
    actor: AuthContext | null,
    input: { readonly assetId: string; readonly question?: string },
  ): Promise<MultimodalVisionAnalysisResult> {
    if (!actor?.workspaceId?.trim() || !actor.userId?.trim()) {
      throw new DurableAgentRuntimeError('UNAUTHORIZED', 401, 'Authenticated session required');
    }
    if (actor.isDemo || (actor.role !== 'admin' && actor.role !== 'manager' && actor.role !== 'sales')) {
      throw new DurableAgentRuntimeError('FORBIDDEN', 403, 'Role not authorized for multimodal asset analysis');
    }
    if (!input || typeof input.assetId !== 'string' || !UUID_RE.test(input.assetId)) {
      throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'assetId must be a valid UUID');
    }
    if (!this.mediaStore || !this.gateway) {
      throw new DurableAgentRuntimeError('INVALID_STATE_TRANSITION', 503, 'Multimodal vision dependencies unavailable');
    }

    const question = typeof input.question === 'string' && input.question.trim().length > 0
      ? input.question.trim().slice(0, 400)
      : 'Phân tích hình ảnh thương mại này (hóa đơn/sản phẩm/quảng cáo), trích xuất chữ và tín hiệu chính.';

    const streamed = await this.mediaStore.streamAuthorized(actor, input.assetId, {
      lazyFetchReference: false,
    });
    if (!streamed.bytes || streamed.bytes.byteLength === 0) {
      throw new DurableAgentRuntimeError('INVALID_STATE_TRANSITION', 409, 'Media asset has no cached binary content; O-MEDIA cache required');
    }
    if (streamed.bytes.byteLength > MAX_VISION_BYTES) {
      throw new DurableAgentRuntimeError('INPUT_INVALID', 413, 'Media asset exceeds 4 MB multimodal analysis limit');
    }
    const rawMime = (streamed.record.detectedMimeType ?? streamed.record.mimeType ?? '').toLowerCase();
    if (!SUPPORTED_VISION_MIMES.has(rawMime as ModelImagePart['mimeType'])) {
      throw new DurableAgentRuntimeError('INPUT_INVALID', 415, `Unsupported media MIME type for vision analysis: ${rawMime || 'unknown'}`);
    }
    const mimeType = rawMime as ModelImagePart['mimeType'];
    const requestId = randomUUID();
    const sourceId = `media:${streamed.record.assetId}`;

    const exec = await this.gateway.executeStructured({
      actor,
      taskClass: 'multimodal_vision',
      dataClassification: this.syntheticWorkspace ? 'synthetic' : 'real',
      request: {
        context: {
          auth: actor,
          workspaceId: actor.workspaceId,
          correlationId: `vision:${requestId}`,
          purpose: 'copilot_analysis',
          timeoutMs: 60_000,
          maxOutputTokens: 2_500,
          requireEvidenceCitations: true,
          draftOnly: true,
        },
        systemPrompt: [
          'You are North Start Multimodal Commercial Analyst (I-03 draft-only).',
          'Inspect the attached image carefully and respond in Vietnamese JSON:',
          '{"summary":"...","extractedText":["..."],"commercialSignals":["..."],"confidence":"high|medium|low","caveats":["..."],"citations":[{"sourceId":"' + sourceId + '","quote":"..."}]}',
          'Never fabricate amounts, order numbers, or payment confirmations not visibly present in the image.',
        ].join('\n'),
        userPrompt: question,
        evidence: [
          {
            sourceId,
            sourceKind: 'source_receipt',
            excerpt: `MediaAsset ${streamed.record.assetId} domain=${streamed.record.domain} mime=${mimeType} bytes=${streamed.bytes.byteLength} sha256=${streamed.record.sha256 ?? 'unknown'}`,
          },
        ],
        imageParts: [{ mimeType, dataBase64: streamed.bytes.toString('base64') }],
        outputContract: VISION_OUTPUT_CONTRACT,
      },
    });

    if (!exec.ok || !exec.result) {
      throw new ModelProviderError(
        'MODEL_DISABLED',
        503,
        `Multimodal vision blocked or unavailable: ${exec.reason ?? 'NO_EXECUTABLE_PROVIDER'}`,
      );
    }

    return Object.freeze({
      requestId,
      assetId: streamed.record.assetId,
      mimeType,
      sha256: streamed.record.sha256,
      generationMode: exec.result.generationMode,
      analysis: exec.result.output,
      provenance: Object.freeze({
        assetId: streamed.record.assetId,
        provider: streamed.record.provider,
        sourceObjectRef: streamed.record.sourceObjectRef,
        sha256: streamed.record.sha256,
        sizeBytes: streamed.bytes.byteLength,
      }),
      review: 'REQUIRES_HUMAN_REVIEW' as const,
      autoSendForbidden: true as const,
      commercialStateMutated: false as const,
    });
  }
}
