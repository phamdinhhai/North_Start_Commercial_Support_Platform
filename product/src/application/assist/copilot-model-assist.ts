import { sanitizeUntrustedExcerpt } from './safe-evidence-excerpt';
import { randomUUID } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import {
  ModelProviderError,
  type CopilotCorrectionRecord,
  type CopilotCorrectionStore,
  type ModelEvidenceSnippet,
  type ModelGenerationMode,
  type ModelProvider,
  type ModelStructuredOutputContract,
  type ModelUsageTelemetry,
  type RecordCopilotCorrectionInput,
} from '../../ports/model-provider';

const CONTROL_CHAR_EXCEPT_WS_RE = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/;
const PHONE_RE = /(?:\+?84|0)(?:[\s.-]?\d){8,9}\b/g;
const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const LABELED_ADDRESS_RE = /((?:địa\s*chỉ|dia\s*chi|address)\s*[:：]\s*)([^\r\n.;]+)/giu;
const BANK_CARD_RE = /(^|[^\dA-Za-z-])(\d(?:[\s-]?\d){12,18})(?=$|[^\dA-Za-z-])/g;
const VN_CCCD_RE = /(^|[^\dA-Za-z-])(\d{12})(?=$|[^\dA-Za-z-])(?![.,]\d)(?!\s*(?:đ|vnđ|vnd)\b)/giu;
const VALID_GENERATION_MODES = new Set<ModelGenerationMode>([
  'DETERMINISTIC_RULES',
  'MODEL_ASSISTED',
  'MODEL_ASSISTED_TEST_DOUBLE',
]);
const ALLOWED_CORRECTION_KEYS = new Set([
  'originalDraft',
  'correctedDraft',
  'generationMode',
  'reason',
  'sourceDocumentIds',
  'correlationId',
]);
const DOC_ID_RE = /^[A-Za-z0-9_.:-]{1,128}$/;

export interface CopilotModelCitationSource {
  readonly documentId: string;
  readonly revisionNumber: number;
  readonly title: string;
  readonly excerpt: string;
  readonly href: string;
}

export interface CopilotModelUtterance {
  readonly speaker: 'customer' | 'staff' | 'unknown';
  readonly text: string;
  readonly receiptId: string | null;
  readonly observedAt: string | null;
}

export interface CopilotModelDraftOutput {
  readonly summary: string | null;
  readonly replyDraft: string;
  readonly handoffBrief: string;
}

export type ModelAssistAttemptResult =
  | {
      readonly kind: 'applied';
      readonly generationMode: Exclude<ModelGenerationMode, 'DETERMINISTIC_RULES'>;
      readonly summary: string;
      readonly replyDraft: string;
      readonly handoffBrief: string;
      readonly sources: readonly CopilotModelCitationSource[];
      readonly telemetry: ModelUsageTelemetry;
    }
  | {
      readonly kind: 'fallback';
      readonly fallbackCode: string;
    };

function maskPhone(raw: string): string {
  const digits = raw.replace(/[^\d+]/g, '');
  return digits.length < 7 ? '***' : `${digits.slice(0, 4)}***${digits.slice(-3)}`;
}

function sanitizeDraftText(raw: unknown, field: string, maxLength: number): string {
  if (typeof raw !== 'string') {
    throw new ModelProviderError('SCHEMA_VALIDATION_FAILED', 502, `${field} must be a string`);
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > maxLength || CONTROL_CHAR_EXCEPT_WS_RE.test(trimmed)) {
    throw new ModelProviderError('SCHEMA_VALIDATION_FAILED', 502, `${field} failed bounds validation`);
  }
  return trimmed
    .replace(EMAIL_RE, '[REDACTED_EMAIL]')
    .replace(LABELED_ADDRESS_RE, '$1[REDACTED_ADDRESS]')
    .replace(BANK_CARD_RE, (full, prefix: string, candidate: string) => {
      const digits = candidate.replace(/[^\d]/g, '').length;
      return digits >= 13 && digits <= 19 ? `${prefix}[REDACTED_CARD_OR_ACCOUNT]` : full;
    })
    .replace(PHONE_RE, maskPhone)
    .replace(VN_CCCD_RE, '$1[REDACTED_NATIONAL_ID]');
}

export const COPILOT_DRAFT_OUTPUT_CONTRACT: ModelStructuredOutputContract<CopilotModelDraftOutput> = Object.freeze({
  schemaId: 'sales_copilot_grounded_draft',
  schemaVersion: '1.0',
  parse(raw: unknown): CopilotModelDraftOutput {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new ModelProviderError('SCHEMA_VALIDATION_FAILED', 502, 'Copilot model output must be a JSON object');
    }
    const obj = raw as Record<string, unknown>;
    const replyDraft = sanitizeDraftText(obj.replyDraft, 'replyDraft', 2_400);
    const handoffBrief = sanitizeDraftText(obj.handoffBrief, 'handoffBrief', 1_600);
    const summary =
      obj.summary === undefined || obj.summary === null
        ? null
        : sanitizeDraftText(obj.summary, 'summary', 800);
    return Object.freeze({ summary, replyDraft, handoffBrief });
  },
});

export async function tryModelAssistedDraft(input: {
  readonly modelProvider: ModelProvider;
  readonly actor: AuthContext;
  readonly mode: 'CONVERSATION_ANALYSIS' | 'LEAD_ANALYSIS';
  readonly deterministicSummary: string;
  readonly deterministicHandoffBrief: string;
  readonly latestCustomerInquiry: string | null;
  readonly utterances: readonly CopilotModelUtterance[];
  readonly sources: readonly CopilotModelCitationSource[];
  readonly leadDisplayName: string | null;
  readonly leadStatus: string | null;
}): Promise<ModelAssistAttemptResult> {
  if (!input.modelProvider.isEnabled() || input.sources.length === 0) {
    return { kind: 'fallback', fallbackCode: 'MODEL_DISABLED' };
  }

  const evidence: ModelEvidenceSnippet[] = [];
  const kbSourceById = new Map<string, CopilotModelCitationSource>();

  for (const src of input.sources) {
    const sourceId = `kb:${src.documentId}:r${src.revisionNumber}`;
    kbSourceById.set(sourceId, src);
    evidence.push(
      Object.freeze({
        sourceId,
        sourceKind: 'knowledge_document' as const,
        revisionNumber: src.revisionNumber,
        excerpt: `${src.title}: ${src.excerpt}`,
      }),
    );
  }

  const seenReceipts = new Set<string>();
  for (const utterance of input.utterances.slice(-8)) {
    if (!utterance.receiptId || seenReceipts.has(utterance.receiptId)) continue;
    seenReceipts.add(utterance.receiptId);
    evidence.push(
      Object.freeze({
        sourceId: `receipt:${utterance.receiptId}`,
        sourceKind: 'source_receipt' as const,
        excerpt: `[${utterance.speaker}] ${sanitizeUntrustedExcerpt(utterance.text, 240)}`,
      }),
    );
  }

  const authorizedIds = new Set(evidence.map((item) => item.sourceId));
  const conversationLines = input.utterances
    .slice(-8)
    .map((u) => `[${u.speaker}${u.receiptId ? ` receipt=${u.receiptId}` : ''}]: ${sanitizeUntrustedExcerpt(u.text, 320)}`)
    .join('\n');

  const userPrompt = [
    `Mode: ${input.mode}`,
    `Lead status: ${input.leadStatus ?? 'UNKNOWN'}`,
    `Lead label: ${input.leadDisplayName ?? 'UNKNOWN'}`,
    `Latest customer inquiry: ${input.latestCustomerInquiry ?? 'UNKNOWN'}`,
    'Conversation transcript:',
    conversationLines || '(empty)',
  ].join('\n');

  try {
    const result = await input.modelProvider.generateStructured({
      context: {
        auth: input.actor,
        workspaceId: input.actor.workspaceId,
        correlationId: randomUUID(),
        purpose: 'reply_draft',
        timeoutMs: 8_000,
        maxOutputTokens: 512,
        maxCostMicroUsd: 50_000,
        requireEvidenceCitations: true,
        draftOnly: true,
      },
      systemPrompt:
        'You are an I-03 draft-only Sales Copilot. Draft a concise Vietnamese customer reply ("replyDraft"), an internal "handoffBrief", and optional "summary" grounded strictly in AUTHORIZED_EVIDENCE. Include "citations" citing authorized KB sourceIds.',
      userPrompt,
      evidence,
      outputContract: COPILOT_DRAFT_OUTPUT_CONTRACT,
    });

    if (result.generationMode === 'DETERMINISTIC_RULES') {
      return { kind: 'fallback', fallbackCode: 'MODEL_DISABLED' };
    }

    // Defense-in-depth citation verification at application boundary
    const citedKbSources: CopilotModelCitationSource[] = [];
    const citedKbIds = new Set<string>();
    for (const citation of result.citations) {
      if (!authorizedIds.has(citation.sourceId)) {
        return { kind: 'fallback', fallbackCode: 'EVIDENCE_CITATION_MISSING' };
      }
      const kbSrc = kbSourceById.get(citation.sourceId);
      if (kbSrc && !citedKbIds.has(citation.sourceId)) {
        citedKbIds.add(citation.sourceId);
        citedKbSources.push(kbSrc);
      }
    }
    if (citedKbSources.length === 0) {
      return { kind: 'fallback', fallbackCode: 'EVIDENCE_CITATION_MISSING' };
    }

    const handoffBrief = result.output.handoffBrief.includes('I-03 Draft-Only')
      ? result.output.handoffBrief
      : `[Bàn giao tham khảo — I-03 Draft-Only] ${result.output.handoffBrief}`;

    return {
      kind: 'applied',
      generationMode: result.generationMode,
      summary: result.output.summary ?? input.deterministicSummary,
      replyDraft: result.output.replyDraft,
      handoffBrief,
      sources: Object.freeze(citedKbSources),
      telemetry: result.telemetry,
    };
  } catch (error) {
    const fallbackCode = error instanceof ModelProviderError ? error.code : 'PROVIDER_UNAVAILABLE';
    return { kind: 'fallback', fallbackCode };
  }
}

export interface ParsedCorrectionPayload {
  readonly originalDraft: string;
  readonly correctedDraft: string;
  readonly generationMode: ModelGenerationMode;
  readonly reason: string | null;
  readonly sourceDocumentIds: readonly string[];
  readonly correlationId: string | null;
}

export function parseCorrectionPayload(raw: unknown): ParsedCorrectionPayload | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (!ALLOWED_CORRECTION_KEYS.has(key)) return null;
  }

  const originalDraft = typeof obj.originalDraft === 'string' ? obj.originalDraft.trim() : '';
  const correctedDraft = typeof obj.correctedDraft === 'string' ? obj.correctedDraft.trim() : '';
  if (
    originalDraft.length === 0 ||
    originalDraft.length > 4_000 ||
    CONTROL_CHAR_EXCEPT_WS_RE.test(originalDraft) ||
    correctedDraft.length === 0 ||
    correctedDraft.length > 4_000 ||
    CONTROL_CHAR_EXCEPT_WS_RE.test(correctedDraft)
  ) {
    return null;
  }

  const generationMode =
    obj.generationMode === undefined ? 'DETERMINISTIC_RULES' : obj.generationMode;
  if (typeof generationMode !== 'string' || !VALID_GENERATION_MODES.has(generationMode as ModelGenerationMode)) {
    return null;
  }

  let reason: string | null = null;
  if (obj.reason !== undefined && obj.reason !== null) {
    if (
      typeof obj.reason !== 'string' ||
      obj.reason.trim().length === 0 ||
      obj.reason.length > 500 ||
      CONTROL_CHAR_EXCEPT_WS_RE.test(obj.reason)
    ) {
      return null;
    }
    reason = obj.reason.trim();
  }

  let correlationId: string | null = null;
  if (obj.correlationId !== undefined && obj.correlationId !== null) {
    if (
      typeof obj.correlationId !== 'string' ||
      !DOC_ID_RE.test(obj.correlationId.trim())
    ) {
      return null;
    }
    correlationId = obj.correlationId.trim();
  }

  let sourceDocumentIds: string[] = [];
  if (obj.sourceDocumentIds !== undefined) {
    if (!Array.isArray(obj.sourceDocumentIds) || obj.sourceDocumentIds.length > 10) {
      return null;
    }
    for (const docId of obj.sourceDocumentIds) {
      if (typeof docId !== 'string' || !DOC_ID_RE.test(docId.trim())) return null;
      sourceDocumentIds.push(docId.trim());
    }
    sourceDocumentIds = Array.from(new Set(sourceDocumentIds));
  }

  return Object.freeze({
    originalDraft,
    correctedDraft,
    generationMode: generationMode as ModelGenerationMode,
    reason,
    sourceDocumentIds: Object.freeze(sourceDocumentIds),
    correlationId,
  });
}

/**
 * Minimal default append-only in-memory correction store for tests when no external sink is injected.
 */
export class DefaultInMemoryCopilotCorrectionStore implements CopilotCorrectionStore {
  private readonly records: CopilotCorrectionRecord[] = [];

  async recordCorrection(input: RecordCopilotCorrectionInput): Promise<CopilotCorrectionRecord> {
    const record: CopilotCorrectionRecord = Object.freeze({
      correctionId: randomUUID(),
      workspaceId: input.workspaceId,
      leadId: input.leadId,
      actorUserId: input.actorUserId,
      originalDraft: input.originalDraft,
      correctedDraft: input.correctedDraft,
      generationMode: input.generationMode,
      reason: input.reason,
      sourceDocumentIds: Object.freeze([...input.sourceDocumentIds]),
      correlationId: input.correlationId,
      recordedAt: input.recordedAtIso,
      review: 'HUMAN_CORRECTED_DRAFT_RECORDED' as const,
      autoSendForbidden: true as const,
      commercialStateMutated: false as const,
    });
    this.records.push(record);
    return record;
  }

  async listCorrectionsForLead(
    workspaceId: string,
    leadId: string,
  ): Promise<readonly CopilotCorrectionRecord[]> {
    return Object.freeze(
      this.records.filter((entry) => entry.workspaceId === workspaceId && entry.leadId === leadId),
    );
  }
}
