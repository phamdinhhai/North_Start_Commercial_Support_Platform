import { randomUUID } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import { DurableAgentRuntimeError } from '../../ports/durable-agent-runtime';
import type { KnowledgeService } from '../knowledge/knowledge.service';
import { rankHybridKnowledgeHits } from '../knowledge/hybrid-retrieval-ranker';
import type { AiSalesCopilotService } from './ai-sales-copilot.service';
import type { CommercialIntelligenceAgentsService } from './commercial-intelligence-agents.service';
import type { CommercialSemanticLayerService } from './commercial-semantic-layer.service';
import type { GovernedRagRetriever } from './governed-rag-retriever';
import {
  COMMERCIAL_SKILL_REGISTRY,
  type CommercialSkillDefinition,
  type CommercialSkillId,
} from './commercial-skill-registry';
import {
  COURSE_RULES, detectGoal, detectLevel, detectObjections, detectSchedule,
  findSignal, matchFirst, type NormalizedUtterance,
} from './copilot-signal-extractors';
import {
  evaluateEvidenceSufficiency,
  foldVietnameseText,
  type EvidenceSufficiencyStatus,
} from './evidence-sufficiency-gate';
import { validateGeneratedOutput } from './output-claim-validator';
import { safeEvidenceExcerpt, sanitizeUntrustedExcerpt } from './safe-evidence-excerpt';

export interface CommercialSkillCitation {
  readonly sourceId: string; readonly title: string; readonly excerpt: string; readonly href: string;
}

export interface CommercialSkillTrace {
  readonly traceId: string; readonly skillId: CommercialSkillId; readonly version: string;
  readonly durationMs: number; readonly authorityLevel: 'R0_READ' | 'R1_PROPOSAL'; readonly executedAt: string;
}

export interface CommercialSkillExecutionResult {
  readonly skillId: CommercialSkillId; readonly version: string; readonly status: 'executed' | 'abstained';
  readonly sufficiencyStatus: EvidenceSufficiencyStatus; readonly summary: string;
  readonly artifact: Readonly<Record<string, unknown>>; readonly citations: readonly CommercialSkillCitation[];
  readonly trace: CommercialSkillTrace; readonly autoSendForbidden: true;
  readonly commercialStateMutated: false; readonly completeness: 'UNKNOWN';
}

export interface CommercialSkillRunnerDeps {
  readonly semanticLayer: CommercialSemanticLayerService;
  readonly knowledge: Pick<KnowledgeService, 'search'>;
  readonly governedRagRetriever?: Pick<GovernedRagRetriever, 'retrieve'>;
  readonly agents?: Partial<Pick<CommercialIntelligenceAgentsService, 'generateCustomerIntelligence' | 'generateManagerOpsBrief' | 'generateKnowledgeStewardBrief'>>;
  readonly salesCopilot?: Pick<AiSalesCopilotService, 'analyzeLead' | 'analyzeConversation'>;
  readonly syntheticWorkspace?: boolean;
  readonly clock?: () => Date;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SKILL_MAP = new Map<string, CommercialSkillDefinition>(
  COMMERCIAL_SKILL_REGISTRY.map((s) => [s.skillId, s]),
);

export function isAdsReportTopic(topic: string): boolean {
  const folded = foldVietnameseText(topic);
  // Do not hijack revenue-reconciliation / verified-cash / net-profitability questions into Ads reporting (P08/Wave I).
  if (/\b(doanh\s+thu\s+(?:da\s+)?(?:xac\s+minh|thuc\s+thu)|tong\s+gia\s+tri\s+don\s+hang|doi\s+soat\s+(?:sao\s+ke|thanh\s+toan|chung\s+tu)|tien\s+thuc\s+thu|loi\s+nhuan\s+rong|lai\s+rong)\b/.test(folded)) {
    return false;
  }
  return /\b(chien\s+dich|quang\s+cao|meta|tiktok|google\s+ads|roas|cpl|ads)\b/.test(folded);
}

function parseObjectInput(raw: unknown): Record<string, unknown> {
  if (raw === undefined || raw === null) return {};
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'Skill input must be a JSON object');
  }
  return raw as Record<string, unknown>;
}

function readBoundedText(raw: unknown, maxLen = 1200): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, ' ').trim().slice(0, maxLen);
}

function toUtterances(input: Record<string, unknown>): readonly NormalizedUtterance[] {
  if (Array.isArray(input.messages)) {
    return input.messages
      .filter((m): m is Record<string, unknown> => Boolean(m && typeof m === 'object'))
      .slice(0, 30)
      .map((m): NormalizedUtterance => ({
        speaker: m.speaker === 'staff' ? 'staff' : m.speaker === 'customer' ? 'customer' : 'unknown',
        text: readBoundedText(m.text ?? m.utterance, 500),
        receiptId: typeof m.receiptId === 'string' ? m.receiptId : null,
        observedAt: typeof m.observedAt === 'string' ? m.observedAt : null,
      }))
      .filter((u) => u.text.length > 0);
  }
  const text = readBoundedText(input.transcript ?? input.text ?? input.question, 1200);
  return text ? [{ speaker: 'customer', text, receiptId: null, observedAt: null }] : [];
}

/**
 * §17 Executable 12-Skill Commercial Runner.
 * Executes every declared skill in `COMMERCIAL_SKILL_REGISTRY` with RBAC enforcement,
 * typed input validation, deterministic grounding, citations, and invocation trace.
 */
export class CommercialSkillRunnerService {
  private readonly clock: () => Date;
  private readonly syntheticWorkspace: boolean;

  constructor(private readonly deps: CommercialSkillRunnerDeps) {
    this.clock = deps.clock ?? (() => new Date());
    this.syntheticWorkspace = Boolean(deps.syntheticWorkspace);
  }

  async executeSkill(actor: AuthContext | null, skillId: string, rawInput?: unknown): Promise<CommercialSkillExecutionResult> {
    if (!actor || !actor.workspaceId?.trim() || !actor.userId?.trim()) {
      throw new DurableAgentRuntimeError('UNAUTHORIZED', 401, 'Authenticated session required');
    }
    if (actor.isDemo) {
      throw new DurableAgentRuntimeError('FORBIDDEN', 403, 'Demo actor cannot execute commercial skills');
    }
    const def = SKILL_MAP.get(skillId);
    if (!def) {
      throw new DurableAgentRuntimeError('NOT_FOUND', 404, `Unknown commercial skill "${skillId}"`);
    }
    if (!def.allowedRoles.includes(actor.role)) {
      throw new DurableAgentRuntimeError('FORBIDDEN', 403, `Role "${actor.role}" is not allowed to execute skill "${def.skillId}"`);
    }

    const input = parseObjectInput(rawInput);
    const startedMs = this.clock().getTime();
    const traceId = randomUUID();
    const outcome = await this.dispatch(actor, def, input);
    const now = this.clock();

    return Object.freeze({
      skillId: def.skillId, version: def.version, status: outcome.status,
      sufficiencyStatus: outcome.sufficiencyStatus, summary: outcome.summary,
      artifact: Object.freeze(outcome.artifact), citations: Object.freeze(outcome.citations),
      trace: Object.freeze({
        traceId, skillId: def.skillId, version: def.version,
        durationMs: Math.max(0, now.getTime() - startedMs), authorityLevel: def.effectClass, executedAt: now.toISOString(),
      }),
      autoSendForbidden: true as const, commercialStateMutated: false as const, completeness: 'UNKNOWN' as const,
    });
  }

  private async dispatch(
    actor: AuthContext,
    def: CommercialSkillDefinition,
    input: Record<string, unknown>,
  ): Promise<{
    readonly status: 'executed' | 'abstained';
    readonly sufficiencyStatus: EvidenceSufficiencyStatus;
    readonly summary: string;
    readonly artifact: Record<string, unknown>;
    readonly citations: readonly CommercialSkillCitation[];
  }> {
    switch (def.skillId) {
      case 'conversation_summarize':
        return this.runConversationSummarize(actor, input);
      case 'commercial_extract':
        return this.runCommercialExtract(input);
      case 'intent_classify':
        return this.runIntentClassify(input);
      case 'lead_qualify':
        return this.runLeadQualify(actor, input);
      case 'customer_context_assemble':
      case 'deal_analyze':
        return this.runCustomerOrDeal(actor, def.skillId, input);
      case 'product_match':
      case 'knowledge_draft_reply':
        return this.runKnowledgeGrounded(actor, def.skillId, input);
      case 'followup_plan':
      case 'workitem_prioritize':
        return this.runWorkQueueSkill(actor, def.skillId, input);
      case 'report_explain':
        return this.runReportExplain(actor, input);
      case 'data_quality_inspect':
        return this.runDataQualityInspect(actor);
    }
  }

  private async runConversationSummarize(actor: AuthContext, input: Record<string, unknown>) {
    if (this.deps.salesCopilot && typeof input.leadId === 'string' && UUID_RE.test(input.leadId)) {
      const analysis = await this.deps.salesCopilot.analyzeLead(actor, { leadId: input.leadId });
      return {
        status: 'executed' as const, sufficiencyStatus: 'SUFFICIENT_APPROVED' as const,
        summary: analysis.summary,
        artifact: { mode: analysis.mode, speakerBreakdown: analysis.speakerBreakdown, latestCustomerInquiry: analysis.latestCustomerInquiry },
        citations: [{ sourceId: `lead:${input.leadId}`, title: `Hội thoại Lead ${input.leadId}`, excerpt: analysis.summary, href: `/leads/${input.leadId}` }],
      };
    }
    const utterances = toUtterances(input);
    if (utterances.length === 0) {
      throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'conversation_summarize requires leadId, messages, or transcript');
    }
    const customer = utterances.filter((u) => u.speaker === 'customer').length;
    const staff = utterances.filter((u) => u.speaker === 'staff').length;
    const latest = [...utterances].reverse().find((u) => u.speaker === 'customer') ?? utterances[utterances.length - 1];
    const safeLatest = sanitizeUntrustedExcerpt(latest.text, 180) || '[Nội dung đã được lọc]';
    const summary = `Tóm tắt ${utterances.length} lượt trao đổi (${customer} khách hàng, ${staff} tư vấn viên). Nội dung gần nhất: "${safeLatest}".`;
    return {
      status: 'executed' as const, sufficiencyStatus: 'SUFFICIENT_APPROVED' as const, summary,
      artifact: { messageCount: utterances.length, customerCount: customer, staffCount: staff, latestUtterance: sanitizeUntrustedExcerpt(latest.text, 240) },
      citations: utterances.filter((u) => u.receiptId).slice(0, 3).map((u) => ({
        sourceId: `receipt:${u.receiptId}`, title: `Receipt ${u.receiptId}`, excerpt: sanitizeUntrustedExcerpt(u.text, 160), href: '/inbox',
      })),
    };
  }

  private async runCommercialExtract(input: Record<string, unknown>) {
    const utterances = toUtterances(input);
    if (utterances.length === 0) {
      throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'commercial_extract requires text, transcript, or messages');
    }
    const needs = [
      findSignal(utterances, 'courseInterest', (t) => matchFirst(t, COURSE_RULES)),
      findSignal(utterances, 'levelSignal', detectLevel),
      findSignal(utterances, 'schedulePreference', detectSchedule),
      findSignal(utterances, 'goalSignal', detectGoal),
    ];
    const objections = detectObjections(utterances);
    const found = needs.filter((n) => n.value !== null).map((n) => `${n.field}=${n.value}`).join(', ');
    return {
      status: 'executed' as const, sufficiencyStatus: 'SUFFICIENT_APPROVED' as const,
      summary: found ? `Trích xuất tín hiệu thương mại: ${found}. Băn khoăn: ${objections.length}.` : 'Chưa phát hiện tín hiệu nhu cầu rõ ràng (UNKNOWN).',
      artifact: { extractedNeeds: needs, objections },
      citations: [],
    };
  }

  private async runIntentClassify(input: Record<string, unknown>) {
    const text = readBoundedText(input.text ?? input.question ?? input.transcript, 1000);
    if (text.length < 2) throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'intent_classify requires text or question');
    const folded = foldVietnameseText(text);
    const intent = /(khieu\s*nai|huy|hoan\s*tien|qua\s*han|sla|cham)/i.test(folded) ? 'complaint_or_sla_risk'
      : /(dat\s*coc|chuyen\s*khoan|dang\s*ky\s*ngay|mua\s*ngay)/i.test(folded) ? 'purchase_ready'
      : /(hoc\s*phi|bao\s*gia|gia|lich\s*hoc|tuition|price)/i.test(folded) ? 'pricing_schedule_inquiry'
      : 'general_consultation';
    const urgency = intent === 'complaint_or_sla_risk' || intent === 'purchase_ready' ? 'high' : 'normal';
    return {
      status: 'executed' as const, sufficiencyStatus: 'SUFFICIENT_APPROVED' as const,
      summary: `Phân loại ý định: ${intent} (mức độ ưu tiên: ${urgency}).`,
      artifact: { intent, urgency, advisoryOnly: true },
      citations: [],
    };
  }

  private async runLeadQualify(actor: AuthContext, input: Record<string, unknown>) {
    const leadId = typeof input.leadId === 'string' ? input.leadId.trim() : '';
    if (!UUID_RE.test(leadId)) throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'lead_qualify requires a valid leadId UUID');
    const snap = await this.deps.semanticLayer.query(actor, 'lead_context_snapshot', { leadId });
    return {
      status: 'executed' as const, sufficiencyStatus: 'SUFFICIENT_APPROVED' as const,
      summary: `[Đề xuất đánh giá Lead — I-03 Draft-Only] ${snap.summary} Không tự thay đổi trạng thái CE-1.`,
      artifact: { ...snap.data, advisoryOnly: true, ce1StateMutated: false },
      citations: snap.citations,
    };
  }

  private async runCustomerOrDeal(actor: AuthContext, skillId: 'customer_context_assemble' | 'deal_analyze', input: Record<string, unknown>) {
    const customerId = typeof input.customerId === 'string' ? input.customerId.trim() : '';
    if (!UUID_RE.test(customerId)) {
      throw new DurableAgentRuntimeError('INPUT_INVALID', 400, `${skillId} requires a valid customerId UUID`);
    }
    if (!this.deps.agents?.generateCustomerIntelligence) {
      throw new DurableAgentRuntimeError('NOT_FOUND', 404, 'Customer intelligence provider unavailable');
    }
    const intel = await this.deps.agents.generateCustomerIntelligence(actor, { customerId });
    const topRec = intel.recommendations[0];
    const dealActionSuffix = topRec ? ` Đề xuất ưu tiên: ${topRec.title} — ${topRec.rationale}` : '';
    return {
      status: 'executed' as const, sufficiencyStatus: 'SUFFICIENT_APPROVED' as const,
      summary: skillId === 'deal_analyze'
        ? `Phân tích cơ hội "${intel.customerDisplayName}": ${intel.acceptedQuotesCount} báo giá đã chấp thuận, ${intel.openQuotesCount} báo giá mở, ${intel.ordersCount} đơn hàng.${dealActionSuffix}`
        : intel.summary,
      artifact: {
        customerId: intel.customerId, displayName: intel.customerDisplayName,
        ordersCount: intel.ordersCount, quotesCount: intel.quotesCount,
        acceptedQuotesCount: intel.acceptedQuotesCount, openQuotesCount: intel.openQuotesCount,
        revenueByCurrency: intel.revenueByCurrency, recommendations: intel.recommendations,
      },
      citations: [{
        sourceId: `customer:${intel.customerId}`,
        title: `Khách hàng 360: ${intel.customerDisplayName}`,
        excerpt: `Đơn hàng: ${intel.ordersCount} · Báo giá đã chấp thuận: ${intel.acceptedQuotesCount} · Lead liên kết: ${intel.linkedLeadsCount}`,
        href: '/customers',
      }],
    };
  }

  private async runKnowledgeGrounded(actor: AuthContext, skillId: 'product_match' | 'knowledge_draft_reply', input: Record<string, unknown>) {
    const query = readBoundedText(input.query ?? input.question, 600);
    if (query.length < 2) throw new DurableAgentRuntimeError('INPUT_INVALID', 400, `${skillId} requires query or question`);
    if (this.deps.governedRagRetriever) {
      const rag = await this.deps.governedRagRetriever.retrieve(actor, { query, limit: 4 });
      if (rag.status !== 'GROUNDED' || rag.citations.length === 0) {
        const suf: EvidenceSufficiencyStatus =
          rag.abstentionReason === 'CONFLICTING_VERSIONS_UNRESOLVED' ? 'CONTRADICTORY_EVIDENCE' : 'INSUFFICIENT_EVIDENCE';
        return {
          status: 'abstained' as const, sufficiencyStatus: suf,
          summary: `Chưa đủ tài liệu đã phê duyệt trong Kho tri thức để trả lời chắc chắn câu hỏi này (trạng thái căn cứ: ${suf}). Không tự suy diễn chính sách hay báo giá — vui lòng bổ sung tài liệu vào Kho tri thức hoặc chuyển Quản lý xác nhận.`,
          artifact: { matchedDocumentsCount: 0, reasonCode: rag.abstentionReason ?? 'NO_AUTHORIZED_EVIDENCE' },
          citations: [],
        };
      }
      const ragCitations: CommercialSkillCitation[] = rag.citations
        .map((c) => ({
          sourceId: `kb:${c.documentId}:r${c.version}`,
          title: c.title,
          excerpt: safeEvidenceExcerpt(c.title, c.excerpt, query),
          href: '/knowledge',
        }))
        .filter((c) => Boolean(c.excerpt));
      if (ragCitations.length === 0) {
        return {
          status: 'abstained' as const,
          sufficiencyStatus: 'INSUFFICIENT_EVIDENCE' as const,
          summary: 'Không tìm thấy đoạn trích an toàn đủ căn cứ để trả lời câu hỏi này.',
          artifact: { matchedDocumentsCount: 0, retrievalMode: rag.retrievalMode, rerankerUsed: rag.rerankerUsed },
          citations: [],
        };
      }
      const answer = `Căn cứ tài liệu đã phê duyệt trong Kho tri thức:\n` + ragCitations.map((c, i) => `[${i + 1}] ${c.title}: ${c.excerpt}`).join('\n');
      const validation = validateGeneratedOutput({ outputText: answer, sources: ragCitations, userQuery: query });
      if (!validation.passed) {
        const policyBlock = validation.reasonCodes.includes('FORBIDDEN_TERM_ECHO') || validation.reasonCodes.includes('UNAUTHORIZED_COMMERCIAL_COMMITMENT');
        return {
          status: 'abstained' as const,
          sufficiencyStatus: policyBlock ? 'POLICY_VIOLATION' as const : 'INSUFFICIENT_EVIDENCE' as const,
          summary: 'Nội dung tổng hợp không vượt qua kiểm định căn cứ đầu ra (§12) nên Trợ lý AI từ chối xuất bản để bảo vệ tính chính xác thương mại.',
          artifact: { outputValidation: validation, retrievalMode: rag.retrievalMode, rerankerUsed: rag.rerankerUsed },
          citations: [],
        };
      }
      return {
        status: 'executed' as const, sufficiencyStatus: 'SUFFICIENT_APPROVED' as const,
        summary: answer,
        artifact: {
          matchedDocumentsCount: ragCitations.length,
          retrievalMode: rag.retrievalMode,
          rerankerUsed: rag.rerankerUsed,
          outputValidation: validation,
          draftOnly: true,
        },
        citations: ragCitations,
      };
    }
    const nowMs = this.clock().getTime();
    const search = await this.deps.knowledge.search(actor, { query: query.slice(0, 256), isSynthetic: this.syntheticWorkspace, limit: 5 }).catch(() => ({ hits: [] }));
    const rawCandidates = search.hits.map((h) => {
      const extra = h as unknown as { approvalStatus?: string; status?: string; effectiveFrom?: string | null; effectiveUntil?: string | null };
      return {
        documentId: h.documentId, revisionNumber: h.revisionNumber, title: h.title,
        snippet: h.snippet, matchedTerms: h.matchedTerms, isSynthetic: h.isSynthetic,
        approvalStatus: extra.approvalStatus, status: extra.status,
        effectiveFrom: extra.effectiveFrom ?? null, effectiveUntil: extra.effectiveUntil ?? null,
      };
    });
    const hybrid = rankHybridKnowledgeHits({ query, candidates: rawCandidates, expectedSynthetic: this.syntheticWorkspace, nowMs, limit: 4 });
    const gate = evaluateEvidenceSufficiency({
      rawQuery: query, candidates: hybrid.hits.length > 0 ? hybrid.hits.map((h) => h.candidate) : rawCandidates,
      expectedSynthetic: this.syntheticWorkspace, nowMs,
    });
    const acceptedDocIds = new Set(gate.accepted.map((h) => h.documentId));
    const activeHybridContradiction = hybrid.contradictions.some(
      (c) => acceptedDocIds.has(c.documentIdA) && acceptedDocIds.has(c.documentIdB),
    );
    const finalStatus: EvidenceSufficiencyStatus =
      activeHybridContradiction && gate.status === 'SUFFICIENT_APPROVED' ? 'CONTRADICTORY_EVIDENCE' : gate.status;

    if (finalStatus !== 'SUFFICIENT_APPROVED' || gate.accepted.length === 0) {
      return {
        status: 'abstained' as const, sufficiencyStatus: finalStatus,
        summary: `Chưa đủ tài liệu đã phê duyệt trong Kho tri thức để trả lời chắc chắn câu hỏi này (trạng thái căn cứ: ${finalStatus}). Không tự suy diễn chính sách hay báo giá — vui lòng bổ sung tài liệu vào Kho tri thức hoặc chuyển Quản lý xác nhận.`,
        artifact: { matchedDocumentsCount: 0, reasonCode: gate.reasonCode },
        citations: [],
      };
    }

    const citations: CommercialSkillCitation[] = gate.accepted.map((doc) => ({
      sourceId: `kb:${doc.documentId}:r${doc.revisionNumber}`, title: doc.title,
      excerpt: safeEvidenceExcerpt(doc.title, doc.snippet, query), href: '/knowledge',
    })).filter(citation => citation.excerpt);
    if (citations.length === 0) {
      return {
        status: 'abstained' as const,
        sufficiencyStatus: 'INSUFFICIENT_EVIDENCE' as const,
        summary: 'Không tìm thấy đoạn trích đủ căn cứ để trả lời câu hỏi này.',
        artifact: { matchedDocumentsCount: 0 },
        citations,
      };
    }
    const candidateAnswer = `Căn cứ tài liệu đã phê duyệt trong Kho tri thức:\n` + citations.map((c, i) => `[${i + 1}] ${c.title}: ${c.excerpt}`).join('\n');
    const validation = validateGeneratedOutput({ outputText: candidateAnswer, sources: citations, userQuery: query });
    if (!validation.passed) {
      const policyBlock = validation.reasonCodes.includes('FORBIDDEN_TERM_ECHO') || validation.reasonCodes.includes('UNAUTHORIZED_COMMERCIAL_COMMITMENT');
      return {
        status: 'abstained' as const,
        sufficiencyStatus: policyBlock ? 'POLICY_VIOLATION' as const : 'INSUFFICIENT_EVIDENCE' as const,
        summary: 'Nội dung tổng hợp không vượt qua kiểm định căn cứ đầu ra (§12) nên Trợ lý AI từ chối xuất bản để bảo vệ tính chính xác thương mại.',
        artifact: { outputValidation: validation },
        citations: [],
      };
    }
    return {
      status: 'executed' as const, sufficiencyStatus: 'SUFFICIENT_APPROVED' as const,
      summary: candidateAnswer,
      artifact: { matchedDocumentsCount: citations.length, outputValidation: validation, draftOnly: true },
      citations,
    };
  }

  private async runWorkQueueSkill(actor: AuthContext, skillId: 'followup_plan' | 'workitem_prioritize', input: Record<string, unknown>) {
    const queue = await this.deps.semanticLayer.query(actor, 'overdue_work_queue', input);
    const items = (queue.data.items as readonly { leadId: string; displayName: string; overdueCount: number }[]) ?? [];
    const summary = items.length > 0
      ? `Trong phạm vi quyền của bạn, có ${items.length} Lead ưu tiên hôm nay: ${items.map((u) => `${u.displayName} (${u.overdueCount > 0 ? `${u.overdueCount} việc quá hạn` : 'chưa có việc theo dõi mở'})`).join('; ')}. Bạn có thể chạy Sales Daily Brief để phát hành đề xuất WorkItem chờ duyệt.`
      : 'Tuyệt vời — hiện không có Lead nào trong phạm vi quyền của bạn bị quá hạn hoặc bỏ trống công việc theo dõi nội bộ.';
    return {
      status: 'executed' as const, sufficiencyStatus: 'SUFFICIENT_APPROVED' as const, summary,
      artifact: { mode: skillId, ...queue.data, provenance: queue.provenance, dateRange: queue.dateRange },
      citations: queue.citations,
    };
  }

  private async runReportExplain(actor: AuthContext, input: Record<string, unknown>) {
    const topic = foldVietnameseText(readBoundedText(input.topic ?? input.question, 300));
    const surfaceRoute = readBoundedText(input.surfaceRoute, 128);
    if (surfaceRoute === '/ads' || isAdsReportTopic(topic)) {
      const relativeWeek = /\b(tuan\s+vua\s+roi|tuan\s+truoc|tuan\s+nay|last\s+week)\b/.test(topic);
      const dayWindow = /\b(hom nay|today)\b/.test(topic)
        ? '1'
        : relativeWeek
          ? '7'
          : topic.match(/\b(7|30|90)\s*(?:ngay|days?)\b/)?.[1];
      const reportingDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(this.clock());
      const start = new Date(Date.parse(reportingDay) - (Number(dayWindow ?? 1) - 1) * 86_400_000);
      const range = dayWindow ? { from: start.toISOString().slice(0, 10), to: reportingDay } : {};
      const periodInterpretation = relativeWeek
        ? 'áp dụng cửa sổ 7 ngày gần nhất theo múi giờ Asia/Ho_Chi_Minh; nếu cần đối chiếu theo tuần lịch Thứ 2–Chủ nhật trước đó, vui lòng nêu rõ khoảng ngày'
        : undefined;
      const ads = await this.deps.semanticLayer.query(actor, 'ads_performance_summary', {
        ...input,
        ...range,
        ...(periodInterpretation ? { periodInterpretation } : {}),
      });
      const observed = typeof ads.data.rowCount === 'number' && ads.data.rowCount > 0;
      return {
        status: observed ? 'executed' as const : 'abstained' as const,
        sufficiencyStatus: observed ? 'SUFFICIENT_APPROVED' as const : 'INSUFFICIENT_EVIDENCE' as const,
        summary: ads.summary, artifact: { ...ads.data, currency: ads.currency, timezone: ads.timezone, dateRange: ads.dateRange, provenance: ads.provenance },
        citations: ads.citations,
      };
    }
    if ((actor.role === 'admin' || actor.role === 'manager') && /(ngoai\s+le|sla|van\s+hanh|manager|kill\s*switch|automation)/i.test(topic) && this.deps.agents?.generateManagerOpsBrief) {
      const brief = await this.deps.agents.generateManagerOpsBrief(actor);
      return {
        status: 'executed' as const, sufficiencyStatus: 'SUFFICIENT_APPROVED' as const,
        summary: brief.summary, artifact: { metrics: brief.metrics, recommendations: brief.recommendations },
        citations: [{
          sourceId: `ops:manager-brief:${actor.workspaceId}`, title: 'Bản tin Vận hành Quản lý (Manager Ops)',
          excerpt: `Hành động chờ xử lý: ${brief.metrics.openGovernedActionsCount} · Tài liệu KB chờ duyệt: ${brief.metrics.kbDraftPendingCount}`,
          href: '/operations',
        }],
      };
    }
    const pipeline = await this.deps.semanticLayer.query(actor, 'workspace_pipeline_summary', input);
    return {
      status: 'executed' as const, sufficiencyStatus: 'SUFFICIENT_APPROVED' as const,
      summary: pipeline.summary,
      artifact: { ...pipeline.data, currency: pipeline.currency, timezone: pipeline.timezone, dateRange: pipeline.dateRange, provenance: pipeline.provenance },
      citations: pipeline.citations,
    };
  }

  private async runDataQualityInspect(actor: AuthContext) {
    if (this.deps.agents?.generateKnowledgeStewardBrief) {
      const brief = await this.deps.agents.generateKnowledgeStewardBrief(actor);
      return {
        status: 'executed' as const, sufficiencyStatus: 'SUFFICIENT_APPROVED' as const,
        summary: brief.summary,
        artifact: { counts: brief.counts, draftsAwaitingReview: brief.draftsAwaitingReview, expiringSoon: brief.expiringSoon },
        citations: [{ sourceId: `kb:steward:${actor.workspaceId}`, title: 'Kiểm định Kho tri thức (Knowledge Steward)', excerpt: brief.summary, href: '/knowledge' }],
      };
    }
    const cov = await this.deps.semanticLayer.query(actor, 'knowledge_coverage_summary', {});
    return {
      status: 'executed' as const, sufficiencyStatus: 'SUFFICIENT_APPROVED' as const,
      summary: cov.summary, artifact: { ...cov.data, provenance: cov.provenance }, citations: cov.citations,
    };
  }
}
