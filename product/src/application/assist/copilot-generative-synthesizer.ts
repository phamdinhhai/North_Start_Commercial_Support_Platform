import { randomUUID } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import type { ModelEvidenceSnippet } from '../../ports/model-provider';
import type { UniversalCopilotCitation } from '../../ports/copilot-thread-store';
import { validateGeneratedOutput, type OutputValidationResult } from './output-claim-validator';
import { verifyGroundedClaimsAgainstEvidence } from './core-brain-claim-grounding';
import type { AiModelGatewayService, AiTaskClass, ModelProviderFamily } from './ai-model-gateway.service';

export interface CopilotSynthesisInput {
  readonly gateway: Pick<AiModelGatewayService, 'executeStructured'>;
  readonly auth: AuthContext;
  readonly taskClass?: AiTaskClass;
  readonly dataClassification: 'synthetic' | 'real';
  readonly question: string;
  readonly deterministicAnswer: string;
  readonly citations: readonly UniversalCopilotCitation[];
  readonly artifact?: Readonly<Record<string, unknown>>;
  readonly sufficiencyStatus: string;
  readonly blockedByEmergencyStop: boolean;
}

export interface CopilotSynthesisOutcome {
  readonly synthesized: boolean;
  readonly answer: string;
  readonly routeProvider: ModelProviderFamily;
  readonly modelId?: string;
  readonly latencyMs?: number;
  readonly outputValidation?: OutputValidationResult;
  readonly fallbackReason?: string;
}

interface SynthesizedDraftJson {
  readonly answer: string;
}

function parseSynthesizedDraft(raw: unknown): SynthesizedDraftJson {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('Invalid synthesized draft payload');
  }
  const rec = raw as Record<string, unknown>;
  if (typeof rec.answer !== 'string' || !rec.answer.trim()) {
    throw new Error('Missing answer string');
  }
  return { answer: rec.answer.trim() };
}

/**
 * Governed Post-Computation Generative Synthesis + Dual Fail-Closed Output Validation (Sec 1).
 *
 * Runs ONLY after RBAC, deterministic commercial calculations, and evidence sufficiency pass.
 * Never allows external egress for real data under O-AI HOLD, never mutates commercial state (I-03),
 * and fails closed to the deterministic answer on any provider, citation, or numeric grounding violation.
 */
export async function synthesizeGroundedCopilotAnswer(
  input: CopilotSynthesisInput,
): Promise<CopilotSynthesisOutcome> {
  if (
    input.blockedByEmergencyStop ||
    input.sufficiencyStatus !== 'SUFFICIENT_APPROVED' ||
    input.citations.length === 0 ||
    typeof input.gateway.executeStructured !== 'function'
  ) {
    return { synthesized: false, answer: input.deterministicAnswer, routeProvider: 'deterministic_local', fallbackReason: 'PRECONDITION_DETERMINISTIC_ONLY' };
  }

  const evidence: ModelEvidenceSnippet[] = input.citations.slice(0, 6).map((c) => ({
    sourceId: c.sourceId,
    sourceKind: c.href === '/knowledge' ? 'knowledge_document' : c.href.startsWith('/inbox') ? 'source_receipt' : 'handoff_context',
    excerpt: `${c.title}: ${c.excerpt}`.slice(0, 500),
  }));
  const deterministicSourceId = 'deterministic:summary';
  evidence.push({
    sourceId: deterministicSourceId,
    sourceKind: 'handoff_context',
    excerpt: input.deterministicAnswer.slice(0, 600),
  });

  const exec = await input.gateway.executeStructured<SynthesizedDraftJson>({
    actor: input.auth,
    taskClass: input.taskClass ?? 'copilot_drafting',
    dataClassification: input.dataClassification,
    request: {
      context: {
        workspaceId: input.auth.workspaceId,
        auth: input.auth,
        correlationId: `copilot-synth-${randomUUID().slice(0, 12)}`,
        purpose: 'reply_draft',
        timeoutMs: 8_000,
        maxOutputTokens: 500,
        maxCostMicroUsd: 20_000,
        requireEvidenceCitations: true,
        draftOnly: true,
      },
      systemPrompt: [
        'Bạn là trợ lý thương mại LosaCRM hoạt động ở chế độ CHỈ ĐỀ XUẤT NHÁP (draft-only).',
        'CHỈ tổng hợp câu trả lời tiếng Việt rõ ràng, thực tiễn từ AUTHORIZED_EVIDENCE đã cung cấp.',
        'KHÔNG bịa thêm con số, mức giá, tỷ lệ chiết khấu, hay cam kết gửi tin/chốt đơn tự động.',
        'Giữ nguyên mọi cảnh báo UNKNOWN, PARTIAL_DATA, lệch tiền tệ, hoặc hạn chế quyền nếu có.',
        'Trả về JSON dạng {"answer": "...", "citations": [{"sourceId": "...", "quote": "..."}]} sử dụng đúng sourceId từ AUTHORIZED_EVIDENCE.',
      ].join(' '),
      userPrompt: `Câu hỏi người dùng: ${input.question}\nBản tóm tắt định lượng chuẩn: ${input.deterministicAnswer}`,
      evidence,
      outputContract: {
        schemaId: 'universal_copilot_synthesis',
        schemaVersion: '1.0',
        parse: parseSynthesizedDraft,
      },
    },
  });

  if (!exec.ok || !exec.result) {
    return {
      synthesized: false,
      answer: input.deterministicAnswer,
      routeProvider: 'deterministic_local',
      fallbackReason: exec.reason ?? 'GATEWAY_DETERMINISTIC_FALLBACK',
    };
  }

  const candidateAnswer = exec.result.output.answer;
  const validationSources = [
    ...input.citations.map((c) => ({ sourceId: c.sourceId, title: c.title, excerpt: c.excerpt })),
    { sourceId: deterministicSourceId, title: 'Tóm tắt định lượng xác thực', excerpt: input.deterministicAnswer },
  ];
  const claimValidation = validateGeneratedOutput({
    outputText: candidateAnswer,
    sources: validationSources,
    userQuery: input.question,
  });
  const numericGrounding = verifyGroundedClaimsAgainstEvidence(candidateAnswer, [
    input.artifact ?? {},
    input.citations,
    input.deterministicAnswer,
  ]);

  if (!claimValidation.passed || !numericGrounding.verified) {
    return {
      synthesized: false,
      answer: input.deterministicAnswer,
      routeProvider: 'deterministic_local',
      outputValidation: claimValidation,
      fallbackReason: !claimValidation.passed
        ? `OUTPUT_VALIDATION_REJECTED:${claimValidation.reasonCodes.join(',')}`
        : `GROUNDING_VIOLATION:${numericGrounding.violations.map((v) => v.kind).join(',')}`,
    };
  }

  return {
    synthesized: true,
    answer: candidateAnswer,
    routeProvider: exec.selectedProvider,
    modelId: exec.result.telemetry.modelId,
    latencyMs: exec.result.telemetry.latencyMs,
    outputValidation: claimValidation,
  };
}
