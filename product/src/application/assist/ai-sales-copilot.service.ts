import type { LeadId } from '../../domain/lead/lead';
import type { AuthContext, AuthRole } from '../../ports/auth';
import { KnowledgeError } from '../../ports/knowledge';
import type { LeadAccessPolicy } from '../../ports/rbac';
import { SourceIntegrationError, type SourceProvider } from '../../ports/source-observation';
import type { KnowledgeService } from '../knowledge/knowledge.service';
import { requirePilotLeadAccess } from '../pilot/lead-access';
import type { PilotLoopService } from '../pilot/pilot-loop.service';
import type { SourceIntegrationService } from '../source-integration/source-integration.service';
import { getCopilotPhrasing, type CopilotPhrasingTemplate } from './copilot-phrasing';

export type CopilotProvider = 'pancake' | 'meta-page' | 'zalo-personal' | 'zalo-oa';
export type CopilotEvidenceTier = 'Confirmed' | 'Inferred' | 'Unknown';
export type CopilotNeedField = 'courseInterest' | 'levelSignal' | 'schedulePreference' | 'goalSignal' | 'phoneMentioned';
export type CopilotObjectionKind = 'tuition' | 'schedule' | 'distance_or_online';
export type CopilotNextBestActionCode = 'BOOK_LEVEL_TEST' | 'SEND_TUITION_AND_SCHEDULE' | 'FOLLOW_UP_DEPOSIT' | 'CLARIFY_NEEDS' | 'ESCALATE_UNANSWERED_SLA';
export type CopilotDraftStatus = 'DRAFT_AVAILABLE' | 'NO_SUPPORTED_KNOWLEDGE' | 'INSUFFICIENT_CONTEXT';

export interface CopilotExtractedNeed {
  readonly field: CopilotNeedField; readonly value: string | null;
  readonly evidenceTier: CopilotEvidenceTier; readonly receiptId: string | null; readonly excerpt: string | null;
}
export interface CopilotObjection {
  readonly kind: CopilotObjectionKind; readonly evidenceTier: Exclude<CopilotEvidenceTier, 'Unknown'>;
  readonly receiptId: string | null; readonly excerpt: string;
}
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
export type CopilotGenerationMode = 'DETERMINISTIC_RULES' | 'MODEL_ASSISTED';

export interface CopilotAnalysisResult {
  readonly mode: 'CONVERSATION_ANALYSIS' | 'LEAD_ANALYSIS';
  readonly generationMode: 'DETERMINISTIC_RULES';
  readonly subject: Record<string, string | null>;
  readonly summary: string;
  readonly speakerBreakdown: { readonly customer: number; readonly staff: number; readonly unknown: number; readonly total: number };
  readonly latestCustomerInquiry: string | null;
  readonly extractedNeeds: readonly CopilotExtractedNeed[];
  readonly objections: readonly CopilotObjection[];
  readonly suggestedQualification: CopilotSuggestedQualification;
  readonly nextBestAction: CopilotNextBestAction;
  readonly draftStatus: CopilotDraftStatus;
  readonly replyDraft: string | null;
  readonly handoffBrief: string;
  readonly sources: readonly CopilotSourceCitation[];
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

interface NormalizedUtterance {
  readonly speaker: 'customer' | 'staff' | 'unknown';
  readonly text: string;
  readonly receiptId: string | null;
  readonly observedAt: string | null;
}

const ALLOWED_ROLES = new Set<AuthRole>(['admin', 'manager', 'sales']);
const ALLOWED_PROVIDERS = new Set<string>(['pancake', 'meta-page', 'zalo-personal', 'zalo-oa']);
const ALLOWED_CONVERSATION_KEYS = new Set(['connectionId', 'conversationId', 'pageId', 'provider', 'workspaceProfileKey']);
const ALLOWED_LEAD_KEYS = new Set(['leadId', 'workspaceProfileKey']);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const IDENTIFIER_RE = /^[A-Za-z0-9=+\/_.:-]{1,256}$/;
const CONTROL_CHAR_RE = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/;
const PHONE_RE = /(?:\+?84|0)(?:[\s.-]?\d){8,9}\b/;
const UNANSWERED_SLA_MINUTES = 30;

const COURSE_RULES: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bkaiwa\s*1\s*[-–/]\s*1\b|kèm\s*1\s*[-–/]\s*1/iu, 'KAIWA-1-1 (Kèm 1-1 Giao tiếp & Phỏng vấn)'],
  [/\bkaiwa\b|giao\s*tiếp\s*(sơ\s*cấp|tiếng\s*nhật)?/iu, 'KAIWA-SO-CAP (Kaiwa Sơ cấp)'],
  [/\b(jlpt\s*)?n3\b/iu, 'JLPT-N3 (Luyện thi JLPT N3)'],
  [/\b(jlpt\s*)?n4\b/iu, 'JLPT-N4 (Luyện thi JLPT N4)'],
  [/\b(jlpt\s*)?n5\b/iu, 'JLPT N5 / Sơ cấp'],
  [/\b(jlpt\s*)?n2\b/iu, 'JLPT N2'],
  [/\b(jlpt\s*)?n1\b/iu, 'JLPT N1'],
  [/\bielts\b/iu, 'Luyện thi IELTS'],
  [/\btoeic\b/iu, 'Luyện thi TOEIC'],
  [/tiếng\s*nhật|khóa\s*học\s*nhật/iu, 'Khóa học Tiếng Nhật'],
  [/tiếng\s*anh/iu, 'Khóa học Tiếng Anh'],
];
const LEVEL_RULES: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bn5\b|\ba1\b|sơ\s*cấp/iu, 'N5 / A1'],
  [/\bn4\b|\ba2\b/iu, 'N4 / A2'],
  [/\bn3\b|\bb1\b|trung\s*cấp/iu, 'N3 / B1'],
  [/\bn2\b|\bb2\b/iu, 'N2 / B2'],
  [/\bn1\b|\bc1\b/iu, 'N1 / C1'],
];
const OBJECTION_SPECS: ReadonlyArray<{ readonly kind: CopilotObjectionKind; readonly pattern: RegExp }> = [
  { kind: 'tuition', pattern: /học\s*phí|trả\s*góp|đắt|mắc|chi\s*phí|ưu\s*đãi|giảm\s*giá|bao\s*nhiêu\s*tiền|tuition|installment|fee|price/iu },
  { kind: 'schedule', pattern: /bận|không\s*có\s*thời\s*gian|trùng\s*lịch|tăng\s*ca|lịch\s*học|giờ\s*học|schedule|busy/iu },
  { kind: 'distance_or_online', pattern: /\bxa\b|đi\s*lại|ở\s*tỉnh|\bonline\b|trực\s*tuyến|từ\s*xa|distance|remote/iu },
];

function hasValidIdentity(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= 256 && !CONTROL_CHAR_RE.test(value);
}

function maskPhone(raw: string): string {
  const digits = raw.replace(/[^\d+]/g, '');
  return digits.length < 7 ? '***' : `${digits.slice(0, 4)}***${digits.slice(-3)}`;
}

function excerptOf(text: string, maxLen = 180): string {
  const cleaned = text.replace(/(?:\+?84|0)(?:[\s.-]?\d){8,9}\b/g, maskPhone).replace(/\s+/g, ' ').trim();
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen - 1)}…` : cleaned;
}

function normalizeSpeaker(raw: unknown): 'customer' | 'staff' | 'unknown' {
  return raw === 'customer' || raw === 'staff' ? raw : 'unknown';
}

function matchFirst(text: string, rules: ReadonlyArray<readonly [RegExp, string]>): string | null {
  for (const [pattern, label] of rules) if (pattern.test(text)) return label;
  return null;
}

function detectLevel(text: string): string | null {
  if (/mất\s*gốc|mới\s*bắt\s*đầu|chưa\s*học\s*bao\s*giờ|beginner|số\s*0/iu.test(text)) return 'Beginner / Mất gốc';
  const stripped = text.replace(/(?:học\s*phí|khóa(?:\s*học)?|lớp|luyện\s*thi|đăng\s*ký|muốn\s*học|thi|hỏi)\s+(?:jlpt\s*)?n[1-5]\b/giu, ' ');
  return matchFirst(stripped, LEVEL_RULES);
}

function detectSchedule(text: string): string | null {
  const hits: string[] = [];
  if (/buổi\s*tối|tối\s*(thứ|2|3|4|5|6|7|cn)?|sau\s*giờ\s*làm|evening/iu.test(text)) hits.push('Buổi tối');
  if (/cuối\s*tuần|thứ\s*7|chủ\s*nhật|weekend/iu.test(text)) hits.push('Cuối tuần');
  if (/buổi\s*sáng|sáng\s*(thứ|2|3|4|5|6|7)?|morning/iu.test(text)) hits.push('Buổi sáng');
  if (/buổi\s*chiều|afternoon/iu.test(text)) hits.push('Buổi chiều');
  if (/\b2[\s,-]*4[\s,-]*6\b/u.test(text)) hits.push('Thứ 2-4-6');
  if (/\b3[\s,-]*5[\s,-]*7\b/u.test(text)) hits.push('Thứ 3-5-7');
  if (/\bonline\b|trực\s*tuyến|học\s*từ\s*xa/iu.test(text)) hits.push('Online');
  if (/\boffline\b|tại\s*trung\s*tâm|trực\s*tiếp/iu.test(text)) hits.push('Offline');
  if (/tháng\s*sau|tuần\s*sau|khai\s*giảng/iu.test(text) && hits.length === 0) hits.push('Dự kiến khai giảng gần nhất');
  return hits.length > 0 ? hits.join(', ') : null;
}

function detectGoal(text: string): string | null {
  if (/doanh\s*nghiệp|công\s*ty\s*đào\s*tạo|b2b/iu.test(text)) return 'Doanh nghiệp đào tạo';
  if (/du\s*học|đi\s*nhật|làm\s*việc|phỏng\s*vấn|kỹ\s*sư|xuất\s*khẩu/iu.test(text)) return 'Du học / Làm việc';
  if (/chứng\s*chỉ|thi\s*(jlpt|ielts|toeic|n[1-5])|luyện\s*thi|đỗ\s*n[1-5]/iu.test(text)) return 'Thi chứng chỉ (JLPT/IELTS)';
  if (/giao\s*tiếp|kaiwa|nói\s*chuyện|phản\s*xạ/iu.test(text)) return 'Giao tiếp / Kaiwa';
  return null;
}

function findSignal(
  utterances: readonly NormalizedUtterance[],
  field: CopilotNeedField,
  extractor: (text: string) => string | null,
): CopilotExtractedNeed {
  const reversed = [...utterances].reverse();
  for (const [tier, predicate] of [
    ['Confirmed', (u: NormalizedUtterance) => u.speaker === 'customer'],
    ['Inferred', (u: NormalizedUtterance) => u.speaker !== 'customer'],
  ] as const) {
    for (const msg of reversed) {
      if (!predicate(msg)) continue;
      const value = extractor(msg.text);
      if (value) return { field, value, evidenceTier: tier, receiptId: msg.receiptId, excerpt: excerptOf(msg.text) };
    }
  }
  return { field, value: null, evidenceTier: 'Unknown', receiptId: null, excerpt: null };
}

function detectObjections(utterances: readonly NormalizedUtterance[]): readonly CopilotObjection[] {
  const reversed = [...utterances].reverse();
  const found: CopilotObjection[] = [];
  for (const spec of OBJECTION_SPECS) {
    const customerHit = reversed.find((u) => u.speaker === 'customer' && spec.pattern.test(u.text));
    if (customerHit) {
      found.push({ kind: spec.kind, evidenceTier: 'Confirmed', receiptId: customerHit.receiptId, excerpt: excerptOf(customerHit.text) });
      continue;
    }
    const otherHit = reversed.find((u) => u.speaker !== 'customer' && spec.pattern.test(u.text));
    if (otherHit) found.push({ kind: spec.kind, evidenceTier: 'Inferred', receiptId: otherHit.receiptId, excerpt: excerptOf(otherHit.text) });
  }
  return Object.freeze(found);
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
    const latestCustomer = [...utterances].reverse().find((u) => u.speaker === 'customer') ?? null;
    const latestCustomerInquiry = latestCustomer ? excerptOf(latestCustomer.text, 240) : null;

    // Tier 1: Perception
    const courseNeed = findSignal(utterances, 'courseInterest', (t) => matchFirst(t, COURSE_RULES));
    const levelNeed = findSignal(utterances, 'levelSignal', detectLevel);
    const scheduleNeed = findSignal(utterances, 'schedulePreference', detectSchedule);
    const goalNeed = findSignal(utterances, 'goalSignal', detectGoal);
    const phoneNeed = findSignal(utterances, 'phoneMentioned', (t) => { const m = t.match(PHONE_RE); return m ? maskPhone(m[0]) : null; });
    const extractedNeeds = Object.freeze([courseNeed, levelNeed, scheduleNeed, goalNeed, phoneNeed]);
    const objections = detectObjections(utterances);
    const summary = input.mode === 'LEAD_ANALYSIS'
      ? `Hồ sơ Lead "${input.leadDisplayName ?? 'Chưa rõ'}" (trạng thái ${input.leadStatus ?? 'UNKNOWN'}) có ${utterances.length} bản ghi ngữ cảnh (${customerCount} khách hàng, ${staffCount} tư vấn viên). ${latestCustomerInquiry ? `Nhu cầu gần nhất: "${latestCustomerInquiry}"` : 'Chưa ghi nhận câu hỏi trực tiếp từ khách hàng.'}`
      : `Hội thoại gồm ${utterances.length} tin nhắn (${customerCount} khách hàng, ${staffCount} tư vấn viên${unknownCount > 0 ? `, ${unknownCount} chưa rõ vai trò` : ''}). ${latestCustomerInquiry ? `Nhu cầu gần nhất của khách: "${latestCustomerInquiry}"` : 'Chưa có tin nhắn trực tiếp từ khách hàng.'}`;

    // Tier 2: Recommendation (advisory-only)
    const suggestedQualification: CopilotSuggestedQualification = Object.freeze({
      advisoryOnly: true,
      fields: Object.freeze({ current_level: levelNeed.value, target_course: courseNeed.value, learning_goal: goalNeed.value, preferred_schedule: scheduleNeed.value }),
    });
    const nextBestAction = this.recommendNextBestAction(utterances, latestCustomer, extractedNeeds, objections, input.hasOverdueWork, phrasing);

    // Tier 3: Real-KB Grounded Reply Draft & Handoff Brief
    const terms = latestCustomer?.text.slice(0, 500).match(/[\p{L}\p{N}]{2,32}/gu)?.slice(0, 10).join(' ').slice(0, 256).trim();
    let draftStatus: CopilotDraftStatus = 'INSUFFICIENT_CONTEXT';
    let replyDraft: string | null = null;
    let sources: readonly CopilotSourceCitation[] = Object.freeze([]);

    if (latestCustomer && terms && !input.truncated) {
      try {
        const searchResult = await this.knowledge.search(actor, { query: terms, limit: 3 });
        const matched = searchResult.hits.filter((hit) => {
          if (hit.isSynthetic !== this.syntheticWorkspace) return false;
          const extra = hit as unknown as { approvalStatus?: string; status?: string };
          return (extra.approvalStatus === undefined || extra.approvalStatus === 'approved') && (extra.status === undefined || extra.status === 'active');
        });
        sources = Object.freeze(matched.map((hit) => ({
          documentId: hit.documentId, revisionNumber: hit.revisionNumber, title: hit.title,
          excerpt: hit.snippet.slice(0, 400), href: `/v1/knowledge/documents/${encodeURIComponent(hit.documentId)}`,
        })));
        if (sources.length > 0) {
          draftStatus = 'DRAFT_AVAILABLE';
          replyDraft = phrasing.draftIntro +
            sources.map((src, idx) => `[${idx + 1}] ${src.title}: ${src.excerpt}`).join('\n\n') +
            phrasing.draftOutro;
        } else {
          draftStatus = 'NO_SUPPORTED_KNOWLEDGE';
        }
      } catch (error) {
        if (error instanceof KnowledgeError && error.code === 'KNOWLEDGE_DISABLED') draftStatus = 'NO_SUPPORTED_KNOWLEDGE';
        else throw error;
      }
    }

    const confirmed = extractedNeeds.filter((n) => n.value !== null).map((n) => `${n.field}: ${n.value} (${n.evidenceTier})`).join('; ');
    const handoffBrief = `[Bàn giao tham khảo — I-03 Draft-Only] ${summary} Tín hiệu nhu cầu: ${confirmed || 'Chưa đủ dữ liệu (UNKNOWN)'}. Băn khoăn: ${objections.length > 0 ? objections.map((o) => o.kind).join(', ') : 'Chưa ghi nhận'}. Đề xuất tiếp theo: ${nextBestAction.label} (${nextBestAction.actionCode}). Nguồn tri thức trích dẫn: ${sources.length}.`;

    return Object.freeze({
      mode: input.mode, generationMode: 'DETERMINISTIC_RULES' as const,
      subject: Object.freeze(input.subject), summary,
      speakerBreakdown: Object.freeze({ customer: customerCount, staff: staffCount, unknown: unknownCount, total: utterances.length }),
      latestCustomerInquiry, extractedNeeds, objections, suggestedQualification, nextBestAction,
      draftStatus, replyDraft, handoffBrief, sources,
      review: 'REQUIRES_HUMAN_REVIEW', autoSendForbidden: true, completeness: 'UNKNOWN',
    });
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
      return {
        actionCode: 'ESCALATE_UNANSWERED_SLA', label: 'Ưu tiên xử lý cảnh báo SLA chưa phản hồi',
        rationale: hasOverdueWork ? 'Hồ sơ có công việc nội bộ quá hạn cần xử lý ngay để tránh đứt gãy tư vấn.'
          : `Tin nhắn gần nhất của khách hàng chưa được phản hồi trong hơn ${UNANSWERED_SLA_MINUTES} phút.`,
      };
    }
    const corpus = utterances.filter((u) => u.speaker === 'customer').map((u) => u.text).join(' ');
    if (/đặt\s*cọc|đóng\s*cọc|giữ\s*chỗ|chuyển\s*khoản|đăng\s*ký\s*(ngay|luôn|học)|deposit|enroll/iu.test(corpus)) {
      return { actionCode: 'FOLLOW_UP_DEPOSIT', label: phrasing.depositLabel, rationale: phrasing.depositRationale };
    }
    if (objections.some((o) => o.kind === 'tuition' || o.kind === 'schedule') || /học\s*phí|lịch\s*khai\s*giảng|lịch\s*học|trả\s*góp|tuition|schedule|price|fee|báo\s*giá/iu.test(corpus)) {
      return { actionCode: 'SEND_TUITION_AND_SCHEDULE', label: phrasing.pricingScheduleLabel, rationale: phrasing.pricingScheduleRationale };
    }
    const course = needs.find((n) => n.field === 'courseInterest')?.value;
    const level = needs.find((n) => n.field === 'levelSignal')?.value;
    const goal = needs.find((n) => n.field === 'goalSignal')?.value;
    if (/test\s*đầu\s*vào|kiểm\s*tra\s*trình\s*độ|xếp\s*lớp|placement/iu.test(corpus) || ((course || goal) && (!level || level === 'Beginner / Mất gốc'))) {
      return {
        actionCode: 'BOOK_LEVEL_TEST', label: phrasing.assessmentLabel,
        rationale: latestCustomer ? phrasing.assessmentRationaleWithInquiry : phrasing.assessmentRationaleFallback,
      };
    }
    return { actionCode: 'CLARIFY_NEEDS', label: phrasing.clarifyLabel, rationale: phrasing.clarifyRationale };
  }
}
