import type { AuthContext } from '../../ports/auth';
import type { CommercialToolDescriptor, CommercialToolId } from '../../ports/commercial-tool-registry';
import type { ConnectedDataQualityReaderPort } from '../../ports/connected-data-quality';
import type { ModelEvidenceSnippet } from '../../ports/model-provider';
import type { DurableMemoryStorePort } from '../../ports/wave-b-product-read';
import { listSkillsForRole } from './commercial-skill-registry';
import { verifyGroundedClaimsAgainstEvidence } from './core-brain-claim-grounding';
import type { CoreBrainNumericVerification } from './core-brain.service';
import { validateGeneratedOutput, type OutputValidationResult } from './output-claim-validator';

export interface CoreBrainPriorTurn {
  readonly question: string;
  readonly answer: string;
  readonly toolsInvoked?: readonly string[];
}

export interface CoreBrainContextMemoryItem {
  readonly tier: string;
  readonly memoryKey: string;
  readonly factKind: string;
  readonly content: string;
}

export interface CoreBrainAssembledContext {
  readonly dataQualityStatus: string;
  readonly dataQualityWarnings: readonly string[];
  readonly memoryEntries: readonly CoreBrainContextMemoryItem[];
  readonly priorTurns: readonly CoreBrainPriorTurn[];
  readonly activeEntity: { readonly entityType: string; readonly entityId: string } | null;
  readonly surfaceRoute: string | null;
  readonly toolCatalogLines: readonly string[];
  readonly skillSummaryLines: readonly string[];
}

/**
 * Classifies tool evidence snippets so customer conversations & CRM records are fenced
 * inside `UNTRUSTED_CONTEXT_START..END` by `MultiProviderHttpModelAdapter` against
 * indirect prompt injection.
 */
export function classifyToolEvidenceSourceKind(toolId: CommercialToolId): ModelEvidenceSnippet['sourceKind'] {
  if (toolId === 'kb.search_approved') return 'knowledge_document';
  if (
    toolId === 'inbox.read_conversation_summary' ||
    toolId === 'crm.read_lead_context' ||
    toolId === 'crm.read_customer_360'
  ) {
    return 'source_receipt';
  }
  return 'handoff_context';
}

export async function assembleCoreBrainContext(input: {
  readonly auth: AuthContext;
  readonly authorizedTools: readonly CommercialToolDescriptor[];
  readonly dataQualityReader?: ConnectedDataQualityReaderPort | null;
  readonly memoryStore?: DurableMemoryStorePort | null;
  readonly priorTurns?: readonly CoreBrainPriorTurn[];
  readonly activeEntity?: { readonly entityType: string; readonly entityId: string } | null;
  readonly surfaceRoute?: string | null;
  readonly nowMs: number;
}): Promise<CoreBrainAssembledContext> {
  let dataQualityStatus = 'UNKNOWN';
  let dataQualityWarnings: readonly string[] = Object.freeze([]);
  if (input.dataQualityReader) {
    try {
      const snap = await input.dataQualityReader.queryWorkspace(input.auth.workspaceId);
      dataQualityStatus = snap.overall.status;
      const warnings = [
        ...snap.overall.warnings,
        ...(snap.ads.status !== snap.overall.status ? [`Ads: ${snap.ads.status}`] : []),
        ...(snap.messaging.status !== snap.overall.status ? [`Messaging: ${snap.messaging.status}`] : []),
      ].slice(0, 4);
      dataQualityWarnings = Object.freeze(warnings);
    } catch {
      dataQualityStatus = 'UNKNOWN';
    }
  }

  const memoryEntries: CoreBrainContextMemoryItem[] = [];
  if (input.memoryStore) {
    try {
      const raw = await input.memoryStore.list(input.auth, { includeRevoked: false });
      const activeEntityId = input.activeEntity?.entityId ?? null;
      for (const m of raw) {
        if (m.status !== 'active') continue;
        if (m.expiresAt && Date.parse(m.expiresAt) <= input.nowMs) continue;
        const matchesScope =
          m.scopeKind === 'workspace' ||
          (activeEntityId !== null && m.scopeId === activeEntityId);
        if (!matchesScope) continue;
        memoryEntries.push(Object.freeze({
          tier: m.tier,
          memoryKey: m.memoryKey,
          factKind: m.factKind,
          content: m.content.slice(0, 240),
        }));
        if (memoryEntries.length >= 6) break;
      }
    } catch {
      // Fail-safe: missing memory store never blocks execution
    }
  }

  const priorTurns = Object.freeze(
    (input.priorTurns ?? []).slice(-4).map((t) => Object.freeze({
      question: t.question.slice(0, 240),
      answer: t.answer.slice(0, 320),
      ...(t.toolsInvoked ? { toolsInvoked: Object.freeze([...t.toolsInvoked]) } : {}),
    })),
  );

  const toolCatalogLines = Object.freeze(
    input.authorizedTools.map((d) => `${d.toolId}: ${d.description}`),
  );
  const skillSummaryLines = Object.freeze(
    listSkillsForRole(input.auth.role)
      .slice(0, 8)
      .map((s) => `${s.skillId}@${s.version} (${s.effectClass}): ${s.displayName}`),
  );

  return Object.freeze({
    dataQualityStatus,
    dataQualityWarnings,
    memoryEntries: Object.freeze(memoryEntries),
    priorTurns,
    activeEntity: input.activeEntity ?? null,
    surfaceRoute: input.surfaceRoute ?? null,
    toolCatalogLines,
    skillSummaryLines,
  });
}

export function buildPlanningSystemPrompt(
  ctx: CoreBrainAssembledContext,
  authorizedToolIds: ReadonlySet<CommercialToolId>,
  maxSteps: number,
): string {
  const parts: string[] = [
    `Create a bounded commercial execution plan. Authorized read-only tools: ${[...authorizedToolIds].join(', ')}.`,
    `Select the best authorized read-only tool and optional follow-up steps (max ${maxSteps}). Set needsIterativeRefinement=true if you should inspect step 1 output before deciding step 2. Never invent IDs or permissions.`,
  ];
  if (ctx.toolCatalogLines.length > 0) {
    parts.push(`Tool capabilities: ${ctx.toolCatalogLines.join(' | ').slice(0, 800)}`);
  }
  if (ctx.skillSummaryLines.length > 0) {
    parts.push(`Reusable skills: ${ctx.skillSummaryLines.join(' | ').slice(0, 500)}`);
  }
  if (ctx.activeEntity) {
    parts.push(`Active UI entity: ${ctx.activeEntity.entityType}=${ctx.activeEntity.entityId}.`);
  }
  if (ctx.dataQualityStatus !== 'UNKNOWN' || ctx.dataQualityWarnings.length > 0) {
    parts.push(`Workspace data quality: ${ctx.dataQualityStatus}. ${ctx.dataQualityWarnings.join(' ')}`);
  }
  if (ctx.memoryEntries.length > 0) {
    parts.push(
      `Governed memory (advisory unless verified_fact): ${ctx.memoryEntries.map((m) => `[${m.tier}/${m.factKind}] ${m.memoryKey}: ${m.content}`).join(' ; ').slice(0, 700)}`,
    );
  }
  if (ctx.priorTurns.length > 0) {
    parts.push(
      `Prior conversation turns: ${ctx.priorTurns.map((t, i) => `T${i + 1} Q: ${t.question} | A: ${t.answer}`).join(' || ').slice(0, 800)}`,
    );
  }
  return parts.join('\n');
}

export function buildSynthesisSystemPrompt(ctx: CoreBrainAssembledContext): string {
  const parts: string[] = [
    'Synthesize a concise, evidence-grounded commercial answer in Vietnamese (draft-only, I-03).',
    'Cite the supplied tool evidence. Use ONLY numbers, metrics, currencies, and facts present in tool evidence.',
    'Do not claim autonomous mutations, auto-sending, guaranteed discounts, or approvals.',
  ];
  if (ctx.dataQualityStatus !== 'UNKNOWN' && ctx.dataQualityStatus !== 'SOURCE_RECONCILED') {
    parts.push(`Data quality disclosure (${ctx.dataQualityStatus}): preserve any PARTIAL_DATA, STALE_DATA, or UNKNOWN caveats honestly.`);
  }
  if (ctx.memoryEntries.length > 0) {
    parts.push(`Governed workspace memory context: ${ctx.memoryEntries.map((m) => `${m.memoryKey}=${m.content}`).join('; ').slice(0, 400)}`);
  }
  if (ctx.priorTurns.length > 0) {
    parts.push(`Maintain multi-turn continuity with the ${ctx.priorTurns.length} prior turn(s) in context.`);
  }
  return parts.join(' ');
}

export function verifyCoreBrainSynthesizedAnswer(input: {
  readonly answer: string;
  readonly question: string;
  readonly toolPayloads: readonly unknown[];
  readonly evidenceSnippets: readonly ModelEvidenceSnippet[];
}): {
  readonly numericVerification: CoreBrainNumericVerification;
  readonly outputValidation: OutputValidationResult;
  readonly accepted: boolean;
  readonly finalAnswer: string;
  readonly errorCode: string | null;
} {
  const grounded = verifyGroundedClaimsAgainstEvidence(input.answer, input.toolPayloads);
  const numericVerification: CoreBrainNumericVerification = Object.freeze({
    verified: grounded.verified,
    extractedNumbers: grounded.extractedNumbers,
    supportedNumbers: grounded.supportedNumbers,
    unsupportedNumbers: grounded.unsupportedNumbers,
    action: grounded.verified ? 'VERIFIED' : 'REFUSED_UNSUPPORTED_NUMBERS',
  });
  const outputValidation = validateGeneratedOutput({
    outputText: input.answer,
    sources: input.evidenceSnippets.map((e) => ({ title: e.sourceId, excerpt: e.excerpt })),
    userQuery: input.question,
  });

  if (!numericVerification.verified) {
    return Object.freeze({
      numericVerification,
      outputValidation,
      accepted: false,
      finalAnswer: `Không thể xác nhận số liệu (${numericVerification.unsupportedNumbers.join(', ')}) vì không khớp bằng chứng công cụ trả về. Vui lòng kiểm tra trực tiếp dữ liệu nguồn.`,
      errorCode: 'UNSUPPORTED_NUMERIC_CLAIM',
    });
  }
  if (!outputValidation.passed) {
    return Object.freeze({
      numericVerification,
      outputValidation,
      accepted: false,
      finalAnswer: 'Nội dung tổng hợp không vượt qua bộ kiểm định an toàn thương mại (chính sách I-03/không cam kết tự động hoặc chứa thuật ngữ/trích dẫn không hợp lệ). Vui lòng kiểm tra trực tiếp dữ liệu nguồn.',
      errorCode: `OUTPUT_VALIDATION_REJECTED:${outputValidation.reasonCodes.join(',')}`,
    });
  }
  return Object.freeze({
    numericVerification,
    outputValidation,
    accepted: true,
    finalAnswer: input.answer,
    errorCode: null,
  });
}
