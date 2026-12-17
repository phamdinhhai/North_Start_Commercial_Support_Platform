import type { LeadId } from '../../domain/lead/lead';
import type { AuthContext, AuthRole } from '../../ports/auth';
import { KnowledgeError } from '../../ports/knowledge';
import {
  DISABLED_MODEL_PROVIDER, type CopilotCorrectionRecord, type CopilotCorrectionStore,
  type ModelGenerationMode, type ModelProvider, type ModelUsageTelemetry,
} from '../../ports/model-provider';
import type { LeadAccessPolicy } from '../../ports/rbac';
import { SourceIntegrationError, type SourceProvider } from '../../ports/source-observation';
import { rankHybridKnowledgeHits } from '../knowledge/hybrid-retrieval-ranker';
import type { KnowledgeService } from '../knowledge/knowledge.service';
import { requirePilotLeadAccess } from '../pilot/lead-access';
import type { PilotLoopService } from '../pilot/pilot-loop.service';
import type { SourceIntegrationService } from '../source-integration/source-integration.service';
import { DefaultInMemoryCopilotCorrectionStore, parseCorrectionPayload, tryModelAssistedDraft } from './copilot-model-assist';
import type { AiModelGatewayService } from './ai-model-gateway.service';
import { evaluateEvidenceSufficiency, stripPromptInjectionClauses, type EvidenceSufficiencyStatus } from './evidence-sufficiency-gate';
import { resolveConversationQuestion } from './copilot-conversation-reference';
import { validateGeneratedOutput, type OutputValidationResult } from './output-claim-validator';
import { containsUnverifiedPolicyClaim, safeEvidenceExcerpt, sanitizeUntrustedExcerpt } from './safe-evidence-excerpt';
import { getCopilotPhrasing, type CopilotPhrasingTemplate, type CopilotProfileFamily } from './copilot-phrasing';
import {
  COURSE_RULES, PHONE_RE, detectGoal, detectLevel, detectObjections, detectSchedule, excerptOf, findSignal,
  maskPhone, matchFirst, normalizeSpeaker, type CopilotEvidenceTier, type CopilotExtractedNeed,
  type CopilotNeedField, type CopilotObjection, type CopilotObjectionKind, type NormalizedUtterance,
} from './copilot-signal-extractors';

export type { CopilotEvidenceTier, CopilotExtractedNeed, CopilotNeedField, CopilotObjection, CopilotObjectionKind };

export type CopilotProvider = 'pancake' | 'meta-page' | 'zalo-personal' | 'zalo-oa';
export type CopilotNextBestActionCode = 'BOOK_LEVEL_TEST' | 'SEND_TUITION_AND_SCHEDULE' | 'FOLLOW_UP_DEPOSIT' | 'CLARIFY_NEEDS' | 'ESCALATE_UNANSWERED_SLA';
export type CopilotDraftStatus = 'DRAFT_AVAILABLE' | 'NO_SUPPORTED_KNOWLEDGE' | 'INSUFFICIENT_CONTEXT';
export interface CopilotSuggestedQualification {
  readonly advisoryOnly: true;
  readonly fields: {
    readonly current_level: string | null; readonly target_course: string | null;
    readonly learning_goal: string | null; readonly preferred_schedule: string | null;
  };
}
export interface CopilotNextBestAction {
  readonly actionCode: CopilotNextBestActionCode; readonly label: string; readonly rationale: string;
}
export interface CopilotSourceCitation {
  readonly documentId: string; readonly revisionNumber: number;
  readonly title: string; readonly excerpt: string; readonly href: string;
}
export type CopilotGenerationMode = ModelGenerationMode;

export interface CopilotAnalysisResult {
  readonly mode: 'CONVERSATION_ANALYSIS' | 'LEAD_ANALYSIS';
  readonly profileFamily: CopilotProfileFamily;
  readonly generationMode: CopilotGenerationMode;
  readonly subject: Record<string, string | null>;
  readonly summary: string;
  readonly speakerBreakdown: { readonly customer: number; readonly staff: number; readonly unknown: number; readonly total: number };
  readonly latestCustomerInquiry: string | null;
  readonly extractedNeeds: readonly CopilotExtractedNeed[];
  readonly objections: readonly CopilotObjection[];
  readonly suggestedQualification: CopilotSuggestedQualification;
  readonly nextBestAction: CopilotNextBestAction;
  readonly draftStatus: CopilotDraftStatus;
  readonly sufficiencyStatus?: EvidenceSufficiencyStatus;
  readonly replyDraft: string | null;
  readonly handoffBrief: string;
  readonly sources: readonly CopilotSourceCitation[];
  readonly modelTelemetry?: ModelUsageTelemetry | null;
  readonly modelFallbackCode?: string | null;
  readonly outputValidation?: OutputValidationResult;
  readonly review: 'REQUIRES_HUMAN_REVIEW';
  readonly autoSendForbidden: true;
  readonly completeness: 'UNKNOWN';
}

export class AiSalesCopilotError extends Error {
  constructor(
    readonly code: 'UNAUTHORIZED' | 'FORBIDDEN' | 'INPUT_INVALID' | 'CONVERSATION_NOT_FOUND',
    readonly status: number,
    message?: string,
  ) {
    super(message ?? code);
    this.name = 'AiSalesCopilotError';
  }
}

const ALLOWED_ROLES = new Set<AuthRole>(['admin', 'manager', 'sales']);
const ALLOWED_PROVIDERS = new Set<string>(['pancake', 'meta-page', 'zalo-personal', 'zalo-oa']);
const ALLOWED_CONVERSATION_KEYS = new Set(['connectionId', 'conversationId', 'pageId', 'provider', 'workspaceProfileKey']);
const ALLOWED_LEAD_KEYS = new Set(['leadId', 'workspaceProfileKey']);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const IDENTIFIER_RE = /^[A-Za-z0-9=+\/_.:-]{1,256}$/;
const CONTROL_CHAR_RE = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/;
const UNANSWERED_SLA_MINUTES = 30;

function hasValidIdentity(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= 256 && !CONTROL_CHAR_RE.test(value);
}

/**
 * 4-Tier AI Sales Copilot (J05).
 * Strictly I-03 draft-only: never mutates Customer/Lead/Handoff/Outcome/WorkItem or dispatches messages.
 */
export class AiSalesCopilotService {
  constructor(
    private readonly source: Pick<SourceIntegrationService, 'protectedConversation' | 'evidence'>,
    private readonly knowledge: Pick<KnowledgeService, 'search'>,
    private readonly pilotLoop: Pick<PilotLoopService, 'get'>,
    private readonly leadAccessPolicy: LeadAccessPolicy,
    private readonly syntheticWorkspace = false,
    private readonly clock: () => Date = () => new Date(),
    private readonly defaultWorkspaceProfileKey?: string,
    private readonly modelProvider: ModelProvider = DISABLED_MODEL_PROVIDER,
    private readonly correctionStore: CopilotCorrectionStore = new DefaultInMemoryCopilotCorrectionStore(),
    private readonly gateway?: Pick<AiModelGatewayService, 'resolveRouteForTask' | 'recordProviderOutcome'>,
  ) {}

  private resolveProfileKey(rawProfileKey: unknown): string | null {
    if (rawProfileKey === undefined || rawProfileKey === null) {
      return this.defaultWorkspaceProfileKey ?? null;
    }
    if (
      typeof rawProfileKey !== 'string' ||
      rawProfileKey.trim().length === 0 ||
      rawProfileKey.length > 64 ||
      CONTROL_CHAR_RE.test(rawProfileKey)
    ) {
      throw new AiSalesCopilotError('INPUT_INVALID', 400);
    }
    return rawProfileKey.trim();
  }

  private authorize(actor: AuthContext | null | undefined): AuthContext {
    if (!actor || !hasValidIdentity(actor.workspaceId) || !hasValidIdentity(actor.userId)) {
      throw new AiSalesCopilotError('UNAUTHORIZED', 401);
    }
    if (actor.isDemo || !ALLOWED_ROLES.has(actor.role)) throw new AiSalesCopilotError('FORBIDDEN', 403);
    return actor;
  }

  private parseObject(body: unknown, allowedKeys: ReadonlySet<string>): Record<string, unknown> {
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new AiSalesCopilotError('INPUT_INVALID', 400);
    const record = body as Record<string, unknown>;
    for (const key of Object.keys(record)) if (!allowedKeys.has(key)) throw new AiSalesCopilotError('INPUT_INVALID', 400);
    return record;
  }

  async analyzeConversation(actor: AuthContext | null, body: unknown): Promise<CopilotAnalysisResult> {
    const auth = this.authorize(actor);
    const record = this.parseObject(body, ALLOWED_CONVERSATION_KEYS);
    const { connectionId, conversationId, pageId } = record;
    const provider = record.provider === undefined ? 'pancake' : record.provider;
    const workspaceProfileKey = this.resolveProfileKey(record.workspaceProfileKey);
    if (
      typeof connectionId !== 'string' || !UUID_RE.test(connectionId) ||
      typeof conversationId !== 'string' || !IDENTIFIER_RE.test(conversationId) ||
      typeof pageId !== 'string' || !IDENTIFIER_RE.test(pageId) ||
      typeof provider !== 'string' || !ALLOWED_PROVIDERS.has(provider)
    ) throw new AiSalesCopilotError('INPUT_INVALID', 400);

    const { item: context } = await this.source.protectedConversation(auth, {
      connectionId, conversationId, pageId, provider: provider as SourceProvider,
    });
    if (
      context.connectionId !== connectionId || context.conversationId !== conversationId ||
      (context.pageId !== null && context.pageId !== pageId) ||
      (context.provider !== null && (context.provider as string) !== provider)
    ) throw new AiSalesCopilotError('CONVERSATION_NOT_FOUND', 404);

    const utterances: NormalizedUtterance[] = context.messages
      .filter(msg => msg.conversationId === conversationId && (msg.pageId === null || msg.pageId === pageId))
      .filter((msg) => typeof msg.utterance === 'string' && msg.utterance.trim().length > 0)
      .map((msg) => ({ speaker: normalizeSpeaker(msg.speaker), text: msg.utterance!.trim(), receiptId: msg.receiptId ?? null, observedAt: msg.observedAt ?? null }));

    return this.buildFourTierAnalysis(auth, {
      mode: 'CONVERSATION_ANALYSIS',
      subject: { connectionId, conversationId, pageId, provider, verification: context.verification },
      utterances, truncated: Boolean(context.messageHistoryTruncated),
      hasOverdueWork: false, leadDisplayName: null, leadStatus: null, workspaceProfileKey,
    });
  }

  async analyzeLead(actor: AuthContext | null, body: unknown): Promise<CopilotAnalysisResult> {
    const auth = this.authorize(actor);
    const record = this.parseObject(body, ALLOWED_LEAD_KEYS);
    const workspaceProfileKey = this.resolveProfileKey(record.workspaceProfileKey);
    if (typeof record.leadId !== 'string' || !UUID_RE.test(record.leadId)) throw new AiSalesCopilotError('INPUT_INVALID', 400);
    const leadId = record.leadId;
    const state = await this.pilotLoop.get(leadId as LeadId);
    requirePilotLeadAccess(auth, state, this.leadAccessPolicy);
    const leadState = state!;

    const utterances: NormalizedUtterance[] = [];
    const seen = new Set<string>();
    const rawPayload = leadState.envelope?.rawPayload as { utterance?: unknown; speaker?: unknown } | undefined;
    if (typeof rawPayload?.utterance === 'string' && rawPayload.utterance.trim().length > 0) {
      const receiptId = leadState.sourceEnvelopeId ?? leadState.envelope?.envelopeId ?? null;
      if (receiptId) seen.add(receiptId);
      utterances.push({
        speaker: normalizeSpeaker(rawPayload.speaker ?? 'customer'), text: rawPayload.utterance.trim(),
        receiptId, observedAt: leadState.envelope?.sourceCapturedAt ?? leadState.lead.createdAt,
      });
    }
    try {
      const evidencePage = await this.source.evidence(auth, leadId, { limit: 10 });
      for (const item of evidencePage.items) {
        const text = item.envelope?.rawPayload?.utterance;
        const key = item.receipt.receiptId || item.envelope.envelopeId;
        if (typeof text !== 'string' || !text.trim() || (key && seen.has(key))) continue;
        if (key) seen.add(key);
        utterances.push({
          speaker: normalizeSpeaker(item.envelope.rawPayload.speaker), text: text.trim(),
          receiptId: item.receipt.receiptId ?? item.envelope.envelopeId ?? null, observedAt: item.envelope.sourceCapturedAt ?? null,
        });
      }
    } catch (error) {
      const ignored = error instanceof SourceIntegrationError &&
        (error.code === 'SOURCE_INTEGRATION_DISABLED' || error.code === 'DURABLE_STORAGE_REQUIRED');
      if (!ignored) throw error;
    }
    if (leadState.handoff?.context?.trim()) {
      utterances.push({ speaker: 'staff', text: leadState.handoff.context.trim(), receiptId: leadState.handoff.id, observedAt: leadState.handoff.createdAt });
    }

    const nowIso = this.clock().toISOString();
    const superseded = new Set(leadState.workItems.map((w) => w.supersedesWorkId).filter(Boolean));
    const hasOverdueWork = leadState.workItems.some(
      (w) => !superseded.has(w.id) && w.responsibleParty === 'internal' &&
        (w.status === 'proposed' || w.status === 'accepted' || w.status === 'open') && typeof w.dueAt === 'string' && w.dueAt < nowIso,
    );

    return this.buildFourTierAnalysis(auth, {
      mode: 'LEAD_ANALYSIS',
      subject: { leadId: leadState.lead.id, displayName: leadState.lead.displayName, status: leadState.lead.status, envelopeId: leadState.sourceEnvelopeId ?? null },
      utterances, truncated: false, hasOverdueWork, leadDisplayName: leadState.lead.displayName, leadStatus: leadState.lead.status, workspaceProfileKey,
    });
  }

  private async buildFourTierAnalysis(
    actor: AuthContext,
    input: {
      readonly mode: 'CONVERSATION_ANALYSIS' | 'LEAD_ANALYSIS';
      readonly subject: Record<string, string | null>;
      readonly utterances: readonly NormalizedUtterance[];
      readonly truncated: boolean;
      readonly hasOverdueWork: boolean;
      readonly leadDisplayName: string | null;
      readonly leadStatus: string | null;
      readonly workspaceProfileKey: string | null;
    },
  ): Promise<CopilotAnalysisResult> {
    const { utterances } = input;
    const phrasing = getCopilotPhrasing(input.workspaceProfileKey);
    const customerCount = utterances.filter((u) => u.speaker === 'customer').length;
    const staffCount = utterances.filter((u) => u.speaker === 'staff').length;
    const unknownCount = utterances.length - customerCount - staffCount;
    const lastCustomerIdx = utterances.map(u => u.speaker).lastIndexOf('customer');
    const latestCustomer = lastCustomerIdx >= 0 ? utterances[lastCustomerIdx] : null;
    const priorConversationTurns = lastCustomerIdx > 0 ? utterances.slice(0, lastCustomerIdx).map(u => ({ speaker: u.speaker, text: u.text })) : [];
    const inquiryText = latestCustomer && stripPromptInjectionClauses(latestCustomer.text);
    const latestCustomerInquiry = inquiryText ? sanitizeUntrustedExcerpt(inquiryText, 240) : null;
    // Tier 1: Perception (strip adversarial injection clauses before signal/objection extraction)
    const cleanUtterances = utterances.map((u) => ({ ...u, text: stripPromptInjectionClauses(u.text) }));
    const courseNeed = findSignal(cleanUtterances, 'courseInterest', (t) => matchFirst(t, COURSE_RULES));
    const levelNeed = findSignal(cleanUtterances, 'levelSignal', detectLevel);
    const scheduleNeed = findSignal(cleanUtterances, 'schedulePreference', detectSchedule);
    const goalNeed = findSignal(cleanUtterances, 'goalSignal', detectGoal);
    const phoneNeed = findSignal(cleanUtterances, 'phoneMentioned', (t) => { const m = t.match(PHONE_RE); return m ? maskPhone(m[0]) : null; });
    const extractedNeeds = Object.freeze([courseNeed, levelNeed, scheduleNeed, goalNeed, phoneNeed]);
    const objections = detectObjections(cleanUtterances);
    const summary = input.mode === 'LEAD_ANALYSIS'
      ? `Hồ sơ Lead "${input.leadDisplayName ?? 'Chưa rõ'}" (trạng thái ${input.leadStatus ?? 'UNKNOWN'}) có ${utterances.length} bản ghi ngữ cảnh (${customerCount} khách hàng, ${staffCount} tư vấn viên). ${latestCustomerInquiry ? `Nhu cầu gần nhất: "${latestCustomerInquiry}"` : 'Chưa ghi nhận câu hỏi trực tiếp từ khách hàng.'}`
      : `Hội thoại gồm ${utterances.length} tin nhắn (${customerCount} khách hàng, ${staffCount} tư vấn viên${unknownCount > 0 ? `, ${unknownCount} chưa rõ vai trò` : ''}). ${latestCustomerInquiry ? `Nhu cầu gần nhất của khách: "${latestCustomerInquiry}"` : 'Chưa có tin nhắn trực tiếp từ khách hàng.'}`;

    // Tier 2: Recommendation (advisory-only)
    const suggestedQualification: CopilotSuggestedQualification = Object.freeze({
      advisoryOnly: true,
      fields: Object.freeze({ current_level: levelNeed.value, target_course: courseNeed.value, learning_goal: goalNeed.value, preferred_schedule: scheduleNeed.value }),
    });
    const nextBestAction = this.recommendNextBestAction(utterances, latestCustomer, extractedNeeds, objections, input.hasOverdueWork, phrasing);
    // Tier 3: Real-KB Grounded Reply Draft & Handoff Brief through Hybrid Ranker + §21 Evidence Gate + §12 Output Validator
    const knowledgeQuestion = latestCustomer && (input.mode === 'CONVERSATION_ANALYSIS'
      ? resolveConversationQuestion(latestCustomer.text, priorConversationTurns)
      : latestCustomer.text);
    const terms = knowledgeQuestion?.slice(0, 500).match(/[\p{L}\p{N}]{2,32}/gu)?.slice(0, 32).join(' ').slice(0, 256).trim();
    let draftStatus: CopilotDraftStatus = 'INSUFFICIENT_CONTEXT';
    let sufficiencyStatus: EvidenceSufficiencyStatus = 'INSUFFICIENT_EVIDENCE';
    let replyDraft: string | null = null;
    let sources: readonly CopilotSourceCitation[] = Object.freeze([]);
    let outputValidation: OutputValidationResult | undefined;
    let deterministicValidated = false;
    if (knowledgeQuestion && terms && !input.truncated) {
      try {
        const nowMs = this.clock().getTime();
        const searchResult = await this.knowledge.search(actor, {
          query: terms,
          isSynthetic: this.syntheticWorkspace,
          limit: 5,
        });
        const rawCandidates = searchResult.hits.map((hit) => {
          const extra = hit as unknown as { approvalStatus?: string; status?: string; effectiveUntil?: string | null };
          return { ...hit, approvalStatus: extra.approvalStatus, status: extra.status, effectiveUntil: extra.effectiveUntil ?? null };
        });
        const hybrid = rankHybridKnowledgeHits({
          query: knowledgeQuestion,
          candidates: rawCandidates,
          expectedSynthetic: this.syntheticWorkspace,
          nowMs,
          limit: 3,
        });
        const gate = evaluateEvidenceSufficiency({
          rawQuery: knowledgeQuestion,
          candidates: hybrid.hits.length > 0 ? hybrid.hits.map((h) => h.candidate) : rawCandidates,
          expectedSynthetic: this.syntheticWorkspace,
          nowMs,
        });
        const acceptedDocIds = new Set(gate.accepted.map((h) => h.documentId));
        const activeHybridContradiction = hybrid.contradictions.some(
          (c) => acceptedDocIds.has(c.documentIdA) && acceptedDocIds.has(c.documentIdB),
        );
        sufficiencyStatus = activeHybridContradiction && gate.status === 'SUFFICIENT_APPROVED'
          ? 'CONTRADICTORY_EVIDENCE'
          : gate.status;
        const matched = sufficiencyStatus === 'SUFFICIENT_APPROVED' ? gate.accepted : [];
        sources = Object.freeze(matched.map((hit) => ({
          documentId: hit.documentId, revisionNumber: hit.revisionNumber, title: hit.title,
          excerpt: safeEvidenceExcerpt(hit.title, hit.snippet, knowledgeQuestion, 400), href: `/v1/knowledge/documents/${encodeURIComponent(hit.documentId)}`,
        })).filter(source => source.excerpt));
        if (sources.length > 0) {
          const candidateDraft = phrasing.draftIntro +
            sources.map((src, idx) => `[${idx + 1}] ${src.title}: ${src.excerpt}`).join('\n\n') +
            phrasing.draftOutro;
          const detCheck = validateGeneratedOutput({ outputText: [candidateDraft, summary].join('\n'), sources, userQuery: knowledgeQuestion });
          outputValidation = detCheck;
          if (detCheck.passed) {
            deterministicValidated = true;
            draftStatus = 'DRAFT_AVAILABLE';
            replyDraft = candidateDraft;
          } else {
            draftStatus = 'NO_SUPPORTED_KNOWLEDGE';
            sufficiencyStatus = detCheck.reasonCodes.includes('FORBIDDEN_TERM_ECHO') || detCheck.reasonCodes.includes('UNAUTHORIZED_COMMERCIAL_COMMITMENT')
              ? 'POLICY_VIOLATION'
              : 'INSUFFICIENT_EVIDENCE';
            sources = Object.freeze([]);
          }
        } else {
          draftStatus = 'NO_SUPPORTED_KNOWLEDGE';
          if (sufficiencyStatus === 'SUFFICIENT_APPROVED') sufficiencyStatus = 'INSUFFICIENT_EVIDENCE';
        }
      } catch (error) {
        if (error instanceof KnowledgeError && error.code === 'KNOWLEDGE_DISABLED') {
          draftStatus = 'NO_SUPPORTED_KNOWLEDGE';
          sufficiencyStatus = 'INSUFFICIENT_EVIDENCE';
        } else throw error;
      }
    }
    const confirmed = extractedNeeds.filter((n) => n.value !== null).map((n) => `${n.field}: ${n.value} (${n.evidenceTier})`).join('; ');
    let finalSummary = summary;
    let handoffBrief = `[Bàn giao tham khảo — I-03 Draft-Only] ${summary} Tín hiệu nhu cầu: ${confirmed || 'Chưa đủ dữ liệu (UNKNOWN)'}. Băn khoăn: ${objections.length > 0 ? objections.map((o) => o.kind).join(', ') : 'Chưa ghi nhận'}. Đề xuất tiếp theo: ${nextBestAction.label} (${nextBestAction.actionCode}). Nguồn tri thức trích dẫn: ${sources.length}.`;
    let generationMode: CopilotGenerationMode = 'DETERMINISTIC_RULES';
    let modelTelemetry: ModelUsageTelemetry | null = null;
    let modelFallbackCode: string | null = null;

    if (this.modelProvider.isEnabled() && draftStatus === 'DRAFT_AVAILABLE' && sources.length > 0 && !input.truncated) {
      const routeDecision = this.gateway?.resolveRouteForTask({
        workspaceId: actor.workspaceId,
        taskClass: 'copilot_drafting',
        dataClassification: this.syntheticWorkspace ? 'synthetic' : 'real',
      });
      if (routeDecision?.blockedByEmergencyStop) {
        modelFallbackCode = 'EMERGENCY_AI_PAUSED';
      } else if (routeDecision?.blockedByCircuitBreaker) {
        modelFallbackCode = 'CIRCUIT_BREAKER_OPEN';
      } else if (routeDecision?.blockedByDataPolicy) {
        modelFallbackCode = 'DATA_POLICY_BLOCKED';
      } else {
        const assisted = await tryModelAssistedDraft({
          modelProvider: this.modelProvider, actor, mode: input.mode,
          deterministicSummary: summary, deterministicHandoffBrief: handoffBrief,
          latestCustomerInquiry, utterances, sources,
          leadDisplayName: input.leadDisplayName, leadStatus: input.leadStatus,
        });
        if (this.gateway && routeDecision) {
          this.gateway.recordProviderOutcome(routeDecision.selectedProvider, assisted.kind === 'applied');
        }
        if (assisted.kind === 'applied') {
          const modelCheck = validateGeneratedOutput({
            outputText: [assisted.replyDraft, assisted.summary, assisted.handoffBrief].join('\n'),
            sources: assisted.sources,
            userQuery: latestCustomer?.text,
          });
          outputValidation = modelCheck;
          if (modelCheck.passed) {
            generationMode = assisted.generationMode;
            finalSummary = assisted.summary;
            replyDraft = assisted.replyDraft;
            handoffBrief = assisted.handoffBrief;
            sources = assisted.sources;
            modelTelemetry = assisted.telemetry;
          } else {
            modelFallbackCode = modelCheck.reasonCodes[0] ?? 'OUTPUT_VALIDATION_FAILED';
            const isPolicyFail = modelCheck.reasonCodes.includes('FORBIDDEN_TERM_ECHO') || modelCheck.reasonCodes.includes('UNAUTHORIZED_COMMERCIAL_COMMITMENT');
            if (isPolicyFail || !deterministicValidated) {
              draftStatus = 'NO_SUPPORTED_KNOWLEDGE';
              sufficiencyStatus = isPolicyFail ? 'POLICY_VIOLATION' : 'INSUFFICIENT_EVIDENCE';
              replyDraft = null;
              sources = Object.freeze([]);
            }
          }
        } else {
          modelFallbackCode = assisted.fallbackCode;
          // §21 Safe Fallback: never convert model policy/citation rejection into unsupported lexical fallback.
          const isPolicyFallback = ['POLICY_VIOLATION', 'SAFETY_BLOCKED'].includes(assisted.fallbackCode);
          if (isPolicyFallback || !deterministicValidated) {
            draftStatus = 'NO_SUPPORTED_KNOWLEDGE';
            sufficiencyStatus = isPolicyFallback ? 'POLICY_VIOLATION' : 'INSUFFICIENT_EVIDENCE';
            replyDraft = null;
            sources = Object.freeze([]);
          }
        }
      }
    }
    const blocked = sufficiencyStatus === 'POLICY_VIOLATION';
    const blockedSummary = 'Yêu cầu chứa chỉ dẫn không hợp lệ đã bị chặn theo chính sách an toàn.';
    const withheldInquiry = !replyDraft && !!latestCustomer && containsUnverifiedPolicyClaim(latestCustomer.text);
    const unverifiedPolicySummary = 'Cần xác minh yêu cầu về chính sách với nguồn đã duyệt.';
    return Object.freeze<CopilotAnalysisResult>({
      mode: input.mode, profileFamily: phrasing.family, generationMode,
      subject: Object.freeze(input.subject), summary: blocked ? blockedSummary : withheldInquiry ? unverifiedPolicySummary : finalSummary,
      speakerBreakdown: Object.freeze({ customer: customerCount, staff: staffCount, unknown: unknownCount, total: utterances.length }),
      latestCustomerInquiry: blocked || withheldInquiry ? null : latestCustomerInquiry,
      extractedNeeds: blocked ? [] : extractedNeeds.map(need => !replyDraft && need.excerpt && containsUnverifiedPolicyClaim(need.excerpt) ? { ...need, excerpt: null } : need),
      objections: blocked ? [] : objections.map(objection => !replyDraft && containsUnverifiedPolicyClaim(objection.excerpt) ? { ...objection, excerpt: '' } : objection),
      suggestedQualification: blocked
        ? { advisoryOnly: true, fields: { current_level: null, target_course: null, learning_goal: null, preferred_schedule: null } }
        : suggestedQualification,
      nextBestAction: blocked
        ? { actionCode: 'CLARIFY_NEEDS', label: phrasing.clarifyLabel, rationale: phrasing.clarifyRationale }
        : nextBestAction,
      draftStatus, sufficiencyStatus, replyDraft, sources,
      handoffBrief: blocked ? blockedSummary : withheldInquiry ? `[Bàn giao tham khảo — I-03 Draft-Only] ${unverifiedPolicySummary}` : handoffBrief,
      ...(modelTelemetry ? { modelTelemetry } : {}),
      ...(modelFallbackCode ? { modelFallbackCode } : {}),
      ...(outputValidation ? { outputValidation: !outputValidation.passed ? { ...outputValidation, blockedClaims: [] } : outputValidation } : {}),
      review: 'REQUIRES_HUMAN_REVIEW', autoSendForbidden: true, completeness: 'UNKNOWN',
    });
  }

  /** Records a human review correction of a Copilot draft (I-03 / I-05 / I-09, append-only audit). */
  async recordCorrection(actor: AuthContext | null, leadId: string, input: unknown): Promise<CopilotCorrectionRecord> {
    const auth = this.authorize(actor);
    if (typeof leadId !== 'string' || !UUID_RE.test(leadId)) throw new AiSalesCopilotError('INPUT_INVALID', 400);
    const parsed = parseCorrectionPayload(input);
    if (!parsed) throw new AiSalesCopilotError('INPUT_INVALID', 400);
    const state = await this.pilotLoop.get(leadId as LeadId);
    requirePilotLeadAccess(auth, state, this.leadAccessPolicy);
    return this.correctionStore.recordCorrection({
      workspaceId: auth.workspaceId, leadId, actorUserId: auth.userId,
      originalDraft: parsed.originalDraft, correctedDraft: parsed.correctedDraft, generationMode: parsed.generationMode,
      reason: parsed.reason, sourceDocumentIds: parsed.sourceDocumentIds, correlationId: parsed.correlationId,
      recordedAtIso: this.clock().toISOString(),
    });
  }

  async listCorrectionsForLead(actor: AuthContext | null, leadId: string): Promise<readonly CopilotCorrectionRecord[]> {
    const auth = this.authorize(actor);
    if (typeof leadId !== 'string' || !UUID_RE.test(leadId)) throw new AiSalesCopilotError('INPUT_INVALID', 400);
    const state = await this.pilotLoop.get(leadId as LeadId);
    requirePilotLeadAccess(auth, state, this.leadAccessPolicy);
    return this.correctionStore.listCorrectionsForLead(auth.workspaceId, leadId);
  }
  private recommendNextBestAction(
    utterances: readonly NormalizedUtterance[],
    latestCustomer: NormalizedUtterance | null,
    needs: readonly CopilotExtractedNeed[],
    objections: readonly CopilotObjection[],
    hasOverdueWork: boolean,
    phrasing: CopilotPhrasingTemplate,
  ): CopilotNextBestAction {
    const last = utterances.length > 0 ? utterances[utterances.length - 1] : null;
    const lastMs = last?.observedAt ? Date.parse(last.observedAt) : Number.NaN;
    const unansweredMin = last?.speaker === 'customer' && !Number.isNaN(lastMs) ? (this.clock().getTime() - lastMs) / 60_000 : 0;
    if (hasOverdueWork || unansweredMin >= UNANSWERED_SLA_MINUTES) {
      return { actionCode: 'ESCALATE_UNANSWERED_SLA', label: 'Ưu tiên xử lý cảnh báo SLA chưa phản hồi', rationale: hasOverdueWork ? 'Hồ sơ có công việc nội bộ quá hạn cần xử lý ngay để tránh đứt gãy tư vấn.' : `Tin nhắn gần nhất của khách hàng chưa được phản hồi trong hơn ${UNANSWERED_SLA_MINUTES} phút.` };
    }
    const corpus = utterances.filter((u) => u.speaker === 'customer').map((u) => u.text).join(' ');
    if (/đặt\s*cọc|đóng\s*cọc|giữ\s*chỗ|chuyển\s*khoản|đăng\s*ký\s*(ngay|luôn|học)|deposit|enroll/iu.test(corpus)) return { actionCode: 'FOLLOW_UP_DEPOSIT', label: phrasing.depositLabel, rationale: phrasing.depositRationale };
    if (objections.some((o) => o.kind === 'tuition' || o.kind === 'schedule') || /học\s*phí|lịch\s*khai\s*giảng|lịch\s*học|trả\s*góp|tuition|schedule|price|fee|báo\s*giá/iu.test(corpus)) return { actionCode: 'SEND_TUITION_AND_SCHEDULE', label: phrasing.pricingScheduleLabel, rationale: phrasing.pricingScheduleRationale };
    const course = needs.find((n) => n.field === 'courseInterest')?.value;
    const level = needs.find((n) => n.field === 'levelSignal')?.value;
    const goal = needs.find((n) => n.field === 'goalSignal')?.value;
    if (/test\s*đầu\s*vào|kiểm\s*tra\s*trình\s*độ|xếp\s*lớp|placement/iu.test(corpus) || ((course || goal) && (!level || level === 'Beginner / Mất gốc'))) {
      return { actionCode: 'BOOK_LEVEL_TEST', label: phrasing.assessmentLabel, rationale: latestCustomer ? phrasing.assessmentRationaleWithInquiry : phrasing.assessmentRationaleFallback };
    }
    return { actionCode: 'CLARIFY_NEEDS', label: phrasing.clarifyLabel, rationale: phrasing.clarifyRationale };
  }
}
