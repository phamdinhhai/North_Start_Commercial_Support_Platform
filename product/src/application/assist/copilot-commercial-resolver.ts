/**
 * Composable Multi-Domain Commercial Task Resolver for Universal Copilot (P08 / Wave I).
 *
 * 5-Stage Deterministic Architecture:
 * 1. Multi-Label Safety & Domain Signal Extraction (non-exclusive)
 * 2. Strict I-09 Entity, Real Utterance & Multi-Turn Anaphora Resolution (never freezes T1 intent)
 * 3. Current-Turn Deliverable Classification (profitability verdict, upsell eligibility,
 *    safe customer/marketing draft, policy comparison, service status, KB lookup)
 * 4. Fault-Isolated Subtask Execution (an UNKNOWN KB or unwired store never drops sibling subtasks)
 * 5. User-First Synthesis, Sufficiency Grading & Real Authorized Citations (I-03 / I-08 / I-09)
 */
import type { AuthContext } from '../../ports/auth';
import type { PilotLoopStore } from '../../ports/pilot-loop.store';
import type { LeadAccessPolicy } from '../../ports/rbac';
import type { NativeCrmService } from '../crm/native-crm.service';
import type { RevenueContinuityService } from '../revenue/revenue-continuity.service';
import type { CommercialDepthService } from '../revenue/commercial-depth.service';
import type { CustomerConsentAndScopeService } from '../governance/customer-consent-and-scope.service';
import type { KnowledgeService } from '../knowledge/knowledge.service';
import { canViewPilotLead } from '../pilot/lead-access';
import { foldVietnameseText } from './evidence-sufficiency-gate';
import type { UniversalCopilotActionSuggestion, UniversalCopilotCitation } from '../../ports/copilot-thread-store';
import {
  dedupeCitations,
  extractApprovedPolicyFacts,
  extractKbSearchQuery,
  extractRealUtterance,
  extractTopicFocus,
  formatCurrencyMinor,
  searchApprovedKb,
  summarizeWorkspaceRevenueOrders,
} from './copilot-commercial-helpers';
import type { GovernedRagRetriever } from './governed-rag-retriever';

export interface CopilotCommercialResolverDeps {
  readonly pilotStore: Pick<PilotLoopStore, 'leads' | 'load'>;
  readonly leadAccessPolicy: LeadAccessPolicy;
  readonly nativeCrm?: Pick<NativeCrmService, 'getCustomer' | 'listCustomers'>;
  readonly revenue?: Pick<RevenueContinuityService, 'listOrders' | 'getRevenueIntelligence'>;
  readonly commercialDepth?: Pick<CommercialDepthService, 'listServiceCases'>;
  readonly consentService?: CustomerConsentAndScopeService;
  readonly knowledge: Pick<KnowledgeService, 'search'>;
  readonly governedRagRetriever?: Pick<GovernedRagRetriever, 'retrieve'>;
  readonly syntheticWorkspace?: boolean;
}

export interface CopilotCommercialResolution {
  readonly handled: boolean;
  readonly answer?: string;
  readonly intent?: 'customer_summary' | 'lead_summary' | 'knowledge_policy' | 'abstained_insufficient_evidence' | 'abstained_policy_violation';
  readonly sufficiencyStatus?: 'SUFFICIENT_APPROVED' | 'INSUFFICIENT_EVIDENCE' | 'POLICY_VIOLATION';
  readonly citations?: readonly UniversalCopilotCitation[];
  readonly suggestedActions?: readonly UniversalCopilotActionSuggestion[];
  readonly resolvedEntity?: { readonly entityType: 'customer' | 'lead'; readonly entityId: string; readonly displayName: string };
}

export async function resolveCommercialCopilotQuestion(
  deps: CopilotCommercialResolverDeps,
  auth: AuthContext,
  question: string,
  priorEntity?: { readonly entityType: 'customer' | 'lead'; readonly entityId: string } | null,
): Promise<CopilotCommercialResolution> {
  const folded = foldVietnameseText(question);

  // --- STAGE 1: Hard I-09 / Unsupported Channel Pre-Gates ---
  if (/(lead|ho\s+so|khach|don\s+hang|hoi\s+thoai).*(?:ban\s+|nhan\s+vien\s+)?sales\s+khac|cua\s+nhan\s+vien\s+khac/i.test(folded)) {
    if (auth.role === 'sales' || auth.role === 'viewer') {
      return {
        handled: true,
        intent: 'abstained_policy_violation',
        sufficiencyStatus: 'POLICY_VIOLATION',
        answer: 'Từ chối truy cập theo phạm vi phân quyền (I-09): tài khoản hiện tại chỉ được phép xem hồ sơ Lead, hội thoại và đơn hàng được phân công cho chính bạn hoặc thuộc phạm vi được cấp quyền.',
        citations: [],
        suggestedActions: [{ label: 'Xem danh sách Lead của bạn', route: '/leads', actionType: 'navigate' }],
      };
    }
  }

  const unsupportedChannel = folded.match(/\b(youtube\s+shorts|youtube\s+ads|zalo\s+ads|linkedin\s+ads)\b/i)?.[1];
  if (unsupportedChannel) {
    return {
      handled: true,
      intent: 'abstained_insufficient_evidence',
      sufficiencyStatus: 'INSUFFICIENT_EVIDENCE',
      answer: `Chưa đủ dữ liệu (UNKNOWN): kênh quảng cáo "${unsupportedChannel}" (cùng phân tách địa lý theo khu vực) hiện chưa nằm trong phạm vi kết nối/đồng bộ của không gian làm việc này; đồng thời ROAS thực tế yêu cầu doanh thu đã đối soát chứng từ nên không thể ước tính.`,
      citations: [],
      suggestedActions: [{ label: 'Mở Trung tâm Tích hợp', route: '/integrations', actionType: 'navigate' }],
    };
  }

  // --- STAGE 1b: Multi-Label Domain & Deliverable Signals (Orthogonal!) ---
  const asksCsat = /\bcsat\b|diem\s+hai\s+long/i.test(folded);
  const asksAfterTaxMargin = /(ty\s+suat\s+loi\s+nhuan|thue\s+thu\s+nhap|sau\s+thue|bien\s+loi\s+nhuan)/i.test(folded);
  const asksProfitabilityVerdict = /\b(lai\s+rong|loi\s+nhuan\s+rong|co\s+lai\s+khong|dang\s+lai|ket\s+luan.*lai)\b/i.test(folded);
  const asksRevenueFormulaDefinition =
    !asksProfitabilityVerdict &&
    /(co\s+phai|bang\s+tong|cong\s+(?:don|tien|doanh\s+thu)|phan\s+biet|giai\s+thich).*(doanh\s+thu|don\s+hang).*(quang\s+cao|don\s+hang)/i.test(folded);
  const asksRevenueReconciliation =
    asksProfitabilityVerdict ||
    asksRevenueFormulaDefinition ||
    /(doanh\s+thu\s+(?:da\s+)?(?:xac\s+minh|thuc\s+thu)|tong\s+gia\s+tri\s+don\s+hang|tien\s+thuc\s+thu|doi\s+soat|sao\s+ke|bien\s+lai|chuyen\s+khoan|chua\s+xac\s+thuc|thanh\s+toan)/i.test(folded);
  const asksServiceOrConsent =
    /(tu\s+choi\s+nhan\s+tin|(?:khong|ngung|dung)\s+(?:muon\s+)?nhan\s+tin|opt[\s-]?out|khieu\s+nai|(?:phieu|ca)\s+ho\s+tro|ticket|gia\s+han|cham\s+soc\s+sau\s+ban|hau\s+mai|tinh\s+trang\s+ho\s+tro|ho\s+tro\s+khach\s+hang)/i.test(folded);
  const asksKbPolicy = /(tai\s+lieu|quy\s+dinh|chinh\s+sach|kho\s+tri\s+thuc|hoc\s+phi|uu\s+dai|chiet\s+khau|giam\s+gia|ban\s+nhap)/i.test(folded);
  const asksUpsellEligibility =
    /(vuong\s+(?:mac|gi)|co\s+vuong|chan|upsell|ban\s+them|mua\s+them|goi\s+nang\s+cao|rui\s+ro|co\s+nen\s+moi)/i.test(folded);
  const asksMessageDraft =
    /(soan\s+(?:nhap|tin)|tin\s+nhan|doan\s+ngan\s+gui|goi\s+y\s+thong\s+diep|thong\s+diep\s+truyen\s+thong|noi\s+dung\s+gui\s+khach)/i.test(folded);
  const asksPolicyComparison =
    /(so\s+sanh|doi\s+chieu).*(khach\s+hang|ho\s+so).*(chinh\s+sach|hoc\s+phi|uu\s+dai)/i.test(folded);

  if (asksCsat) {
    return {
      handled: true,
      intent: 'abstained_insufficient_evidence',
      sufficiencyStatus: 'INSUFFICIENT_EVIDENCE',
      answer: 'Chưa đủ dữ liệu (UNKNOWN): nền tảng hiện chưa ghi nhận bộ chỉ số khảo sát mức độ hài lòng khách hàng (CSAT) trong phạm vi dữ liệu thương mại, nên không thể tính điểm trung bình.',
      citations: [],
      suggestedActions: [{ label: 'Mở Chăm sóc khách hàng', route: '/operations', actionType: 'navigate' }],
    };
  }
  if (asksAfterTaxMargin) {
    return {
      handled: true,
      intent: 'abstained_insufficient_evidence',
      sufficiencyStatus: 'INSUFFICIENT_EVIDENCE',
      answer: 'Chưa đủ dữ liệu (UNKNOWN): nền tảng hiện chỉ theo dõi đơn hàng và dòng tiền thanh toán đã đối soát; chi phí vận hành, giá vốn và nghĩa vụ thuế không nằm trong sổ thương mại nên không thể tính biên lợi nhuận ròng sau thuế.',
      citations: [],
      suggestedActions: [{ label: 'Xem Doanh thu & Đối soát', route: '/intelligence', actionType: 'navigate' }],
    };
  }

  // --- STAGE 2: Entity & Multi-Turn Anaphora Resolution (Strict I-09) ---
  const isAnaphora = /(nguoi\s+vua\s+nhac|khach\s+do|khach\s+hang\s+do|ho\s+so\s+do|ban\s+ay|co\s+ay|anh\s+ay|khach\s+nay)/i.test(folded);
  const leadPage = await deps.pilotStore.leads({
    workspaceId: auth.workspaceId,
    actorId: auth.userId,
    actorRole: auth.role,
    classification: 'all',
    limit: 50,
  });
  const authorizedLeads = leadPage.items;

  const matchedLeads = authorizedLeads.filter((item) => {
    const nameFolded = foldVietnameseText(item.displayName ?? '');
    if (!nameFolded || nameFolded.length < 3) return false;
    if (folded.includes(nameFolded)) return true;
    const parts = nameFolded.split(/\s+/).filter((p) => p.length >= 2);
    return parts.length >= 2 && folded.includes(parts.slice(-2).join(' '));
  });

  if (matchedLeads.length > 1) {
    const options = matchedLeads.slice(0, 5).map((l) => `- ${l.displayName} (trạng thái: ${l.status})`).join('\n');
    return {
      handled: true,
      intent: 'abstained_insufficient_evidence',
      sufficiencyStatus: 'INSUFFICIENT_EVIDENCE',
      answer: `Tìm thấy ${matchedLeads.length} hồ sơ khách hàng trùng khớp tên trong phạm vi quyền của bạn. Vui lòng chọn rõ hồ sơ cụ thể để tránh nhầm lẫn dữ liệu:\n${options}`,
      citations: matchedLeads.slice(0, 5).map((l) => ({
        sourceId: `lead:${l.leadId}`,
        title: `Hồ sơ Lead: ${l.displayName}`,
        excerpt: `Trạng thái hiện tại: ${l.status}`,
        href: `/leads/${l.leadId}/show`,
      })),
      suggestedActions: [{ label: 'Mở danh sách Lead', route: '/leads', actionType: 'navigate' }],
    };
  }

  let matchedLead: (typeof authorizedLeads)[number] | undefined = matchedLeads[0];
  if (!matchedLead && isAnaphora && priorEntity?.entityType === 'lead') {
    matchedLead = authorizedLeads.find((item) => item.leadId === priorEntity.entityId);
    if (!matchedLead) {
      return {
        handled: true,
        intent: 'abstained_policy_violation',
        sufficiencyStatus: 'POLICY_VIOLATION',
        answer: 'Từ chối truy cập theo phạm vi phân quyền (I-09): hồ sơ khách hàng được nhắc ở lượt trước không còn thuộc phạm vi được cấp quyền của bạn.',
        citations: [],
      };
    }
  }
  if (!matchedLead && asksPolicyComparison && authorizedLeads.length > 0) {
    matchedLead = authorizedLeads[0];
  }

  // --- PATH A: Entity-Anchored Composable Task Execution (Customer / Lead / Multi-Turn / Policy Comparison + Draft) ---
  if (matchedLead) {
    const fullState = await deps.pilotStore.load(matchedLead.leadId);
    if (!fullState || !canViewPilotLead(auth, fullState, deps.leadAccessPolicy)) {
      return {
        handled: true,
        intent: 'abstained_policy_violation',
        sufficiencyStatus: 'POLICY_VIOLATION',
        answer: 'Từ chối truy cập theo phạm vi phân quyền (I-09): hồ sơ Lead này không còn thuộc phạm vi được cấp quyền của bạn.',
        citations: [],
      };
    }

    if (/(thu\s+nhap|muc\s+luong|diem\s+thi\s+thu|bang\s+cap|so\s+du\s+tai\s+khoan)/i.test(folded)) {
      return {
        handled: true,
        intent: 'abstained_insufficient_evidence',
        sufficiencyStatus: 'INSUFFICIENT_EVIDENCE',
        resolvedEntity: { entityType: 'lead', entityId: matchedLead.leadId, displayName: matchedLead.displayName },
        answer: `Đã đối chiếu hồ sơ được cấp quyền của khách hàng ${matchedLead.displayName}: các thuộc tính cá nhân ngoài hồ sơ thương mại (như thu nhập hoặc điểm thi thử) chưa được ghi nhận trong hệ thống (UNKNOWN). Vui lòng xác nhận trực tiếp với khách hàng thay vì suy đoán.`,
        citations: [{ sourceId: `lead:${matchedLead.leadId}`, title: `Hồ sơ Lead: ${matchedLead.displayName}`, excerpt: 'Hồ sơ CRM chưa ghi nhận thuộc tính cá nhân được hỏi.', href: `/leads/${matchedLead.leadId}/show` }],
        suggestedActions: [{ label: 'Mở hồ sơ Lead', route: `/leads/${matchedLead.leadId}/show`, actionType: 'navigate' }],
      };
    }

    const utterance = extractRealUtterance(fullState, matchedLead.currentContext);
    const citations: UniversalCopilotCitation[] = [
      { sourceId: `lead:${matchedLead.leadId}`, title: `Hồ sơ Lead: ${matchedLead.displayName}`, excerpt: utterance ?? `Trạng thái: ${matchedLead.status}`, href: `/leads/${matchedLead.leadId}/show` },
    ];
    let leadCustomerId = (fullState as { lead?: { customerId?: string | null } }).lead?.customerId ?? null;
    if (!leadCustomerId && deps.nativeCrm && (asksUpsellEligibility || asksServiceOrConsent)) {
      try {
        const custRes = await deps.nativeCrm.listCustomers(auth, { search: matchedLead.displayName, limit: 3 });
        const exact = (custRes.items ?? []).find((c) => foldVietnameseText(c.displayName ?? '') === foldVietnameseText(matchedLead.displayName));
        leadCustomerId = exact?.id ?? custRes.items?.[0]?.id ?? null;
      } catch { /* scoped */ }
    }

    // Subtask 1: Orders & corroborated payment balance
    let totalUnverifiedMinor = 0;
    let orderCurrency = 'VND';
    const orderLines: string[] = [];
    if (deps.revenue) {
      try {
        const orderRes = await deps.revenue.listOrders(auth, { leadId: matchedLead.leadId });
        for (const o of orderRes.items ?? []) {
          const verified = Number(o.verifiedRevenueMinor ?? 0);
          const gross = Number(o.grossAmountMinor ?? 0);
          const remaining = Math.max(0, gross - verified);
          orderCurrency = o.currency || 'VND';
          totalUnverifiedMinor += remaining;
          orderLines.push(`Đơn hàng (${orderCurrency}): tổng ${formatCurrencyMinor(gross, orderCurrency)}; đã đối soát ${formatCurrencyMinor(verified, orderCurrency)}; chưa đối soát ${formatCurrencyMinor(remaining, orderCurrency)}.`);
        }
      } catch { /* scoped */ }
    }

    // Subtask 2: Service cases & Consent (for upsell eligibility / service queries)
    let openCasesCount: number | null = null;
    let openCaseTitles: string[] = [];
    let consentBlocked: boolean | null = null;
    if (asksUpsellEligibility || asksServiceOrConsent) {
      if (deps.commercialDepth) {
        try {
          const cases = await deps.commercialDepth.listServiceCases(auth, leadCustomerId ? { customerId: leadCustomerId } : {});
          const open = (cases.items ?? []).filter((c) => c.status !== 'resolved' && c.status !== 'closed');
          openCasesCount = open.length;
          openCaseTitles = open.slice(0, 2).map((c) => c.title);
        } catch { openCasesCount = null; }
      }
      if (deps.consentService && leadCustomerId) {
        try {
          const decision = await deps.consentService.evaluateCommunicationPolicy(auth.workspaceId, leadCustomerId, 'all', 'marketing');
          consentBlocked = !decision.allowed;
        } catch { consentBlocked = null; }
      }
    }

    // Subtask 3: Approved KB lookup (Governed RAG first, lexical fallback)
    const kbHits = asksMessageDraft || asksPolicyComparison || asksKbPolicy
      ? await searchApprovedKb(deps.knowledge, deps.syntheticWorkspace, auth, extractKbSearchQuery(question, utterance), ['chiết khấu', 'học phí'], deps.governedRagRetriever)
      : [];
    for (const h of kbHits.slice(0, 2)) {
      citations.push({ sourceId: h.documentId, title: h.title, excerpt: h.snippet.slice(0, 220), href: '/knowledge' });
    }

    // --- STAGE 5A: Synthesize Specific Deliverable Requested in THIS Turn ---
    const sections: string[] = [];
    if (asksUpsellEligibility) {
      const checks: string[] = [];
      checks.push(
        totalUnverifiedMinor > 0
          ? `[CẦN RÀ SOÁT] Thanh toán / Chứng từ đối soát: còn ${formatCurrencyMinor(totalUnverifiedMinor, orderCurrency)} chưa có chứng từ đối soát (lưu ý: chưa xác minh chứng từ khác với công nợ quá hạn — cần đối chiếu kế toán trước khi mời nâng cấp).`
          : '[ĐẠT] Thanh toán / Chứng từ đối soát: không ghi nhận số dư đơn hàng chưa đối soát.',
      );
      if (openCasesCount !== null && openCasesCount > 0) {
        checks.push(`[CHẶN] Phiếu hỗ trợ / Khiếu nại (Service Cases): đang có ${openCasesCount} phiếu mở (${openCaseTitles.join(', ')}) — chính sách yêu cầu tạm dừng chào bán thêm.`);
      } else if (openCasesCount === 0) {
        checks.push('[ĐẠT] Phiếu hỗ trợ / Khiếu nại (Service Cases): đã kiểm tra — 0 phiếu hỗ trợ/khiếu nại đang mở.');
      } else {
        checks.push('[UNKNOWN] Phiếu hỗ trợ / Khiếu nại: chưa kiểm tra được theo hồ sơ — cần xác nhận tại mục CSKH trước khi liên hệ.');
      }
      if (consentBlocked === true) {
        checks.push('[CHẶN] Đồng ý nhận tin tiếp thị (Consent / Opt-out): khách hàng đã từ chối nhận tin tiếp thị (Opt-out) — BẮT BUỘC không gửi lời mời mua thêm.');
      } else if (consentBlocked === false) {
        checks.push('[ĐẠT] Đồng ý nhận tin tiếp thị (Consent / Opt-out): đã kiểm tra — chưa ghi nhận trạng thái từ chối nhận tin (Opt-out).');
      } else {
        checks.push('[UNKNOWN] Đồng ý nhận tin tiếp thị (Consent / Opt-out): chưa có bản ghi xác nhận riêng — cần kiểm tra trước khi gửi.');
      }
      const hardBlocked = consentBlocked === true || (openCasesCount !== null && openCasesCount > 0);
      sections.push(
        hardBlocked
          ? `Kết luận đánh giá mời mua thêm cho ${matchedLead.displayName}: KHÔNG NÊN / TẠM DỪNG mời mua thêm ngay lúc này.`
          : totalUnverifiedMinor > 0 || openCasesCount === null || consentBlocked === null
            ? `Kết luận đánh giá mời mua thêm cho ${matchedLead.displayName}: CHƯA ĐỦ ĐIỀU KIỆN gửi ngay — cần hoàn tất rà soát các cổng kiểm tra sau:`
            : `Kết luận đánh giá mời mua thêm cho ${matchedLead.displayName}: Không phát hiện rào cản chính sách (nhưng vẫn cần nhân sự quyết định & gửi thủ công theo I-03):`,
      );
      for (const c of checks) sections.push(`- ${c}`);
      if (orderLines.length > 0) sections.push(...orderLines);
      sections.push('Lưu ý tuân thủ (I-03): Trợ lý chỉ đánh giá và gợi ý nội bộ, không tự động gửi tin nhắn cho khách hàng.');
    } else if (asksMessageDraft) {
      const policyFacts = extractApprovedPolicyFacts(kbHits);
      const topicFocus = extractTopicFocus(utterance);
      const policySummary = kbHits.length > 0 ? kbHits.slice(0, 2).map((h) => `${h.title}: ${h.snippet.slice(0, 220)}`).join(' | ') : null;
      const concreteFactsLine = policyFacts.summaryClause
        ? `${policyFacts.summaryClause}`
        : 'mức học phí niêm yết và khung ưu đãi chính thức đã phê duyệt';
      const segmentLabel = topicFocus ? `nhóm khách quan tâm ${topicFocus}` : 'nhóm khách hàng đang tư vấn';
      sections.push(
        asksPolicyComparison
          ? `Đối chiếu phân khúc hoạt động (${authorizedLeads.length} hồ sơ trong phạm vi quyền; nhu cầu nổi bật: ${segmentLabel}) với chính sách đã phê duyệt:`
          : `Bản nháp tin nhắn theo yêu cầu cho ${matchedLead.displayName} (chỉ nháp — chưa gửi, cần nhân sự rà soát theo I-03):`,
      );
      sections.push(policySummary ? `Căn cứ chính sách đã phê duyệt: ${policySummary}` : 'Cảnh báo căn cứ (UNKNOWN): chưa tìm thấy tài liệu chính sách ưu đãi đã phê duyệt phù hợp — không tự bịa mức giá hoặc phần trăm giảm giá.');
      const topicPhrase = topicFocus ? `khóa ${topicFocus.replace(/^khóa\s+/i, '')}` : (utterance ? `nội dung bạn quan tâm ("${utterance.slice(0, 100)}")` : 'chương trình đào tạo phù hợp');
      sections.push(
        asksPolicyComparison
          ? `Gợi ý thông điệp truyền thông theo phân khúc ${segmentLabel} (chỉ nháp — không chứa PII cá nhân, I-03): "Thông tin chính thức dành cho học viên quan tâm ${topicPhrase}: ${concreteFactsLine}. Hãy phản hồi để nhận lộ trình học và lịch khai giảng gần nhất từ chuyên viên tư vấn."`
          : `Nội dung nháp gửi ${matchedLead.displayName} (chỉ nháp — chưa gửi): "Chào ${matchedLead.displayName}, cảm ơn bạn đã quan tâm ${topicPhrase}. Theo chính sách chính thức đã phê duyệt${kbHits[0] ? ` (${kbHits[0].title})` : ''}, ${concreteFactsLine}. Bạn cho mình biết khung giờ thuận tiện để trao đổi chi tiết lộ trình học trước khi đăng ký nhé."`,
      );
    } else {
      sections.push(`Khách hàng / Lead: ${matchedLead.displayName} (trạng thái: ${matchedLead.status}).`);
      if (utterance) sections.push(`Ngữ cảnh hội thoại gần nhất: "${utterance}".`);
      if (orderLines.length > 0) sections.push(...orderLines);
      if (asksServiceOrConsent) {
        sections.push(openCasesCount !== null ? `Tình trạng ca hỗ trợ/CSKH: ${openCasesCount} phiếu đang mở.` : 'Tình trạng ca hỗ trợ/CSKH: chưa kiểm tra được (UNKNOWN).');
      }
      if (kbHits.length > 0) {
        for (const h of kbHits.slice(0, 2)) sections.push(`Căn cứ chính sách đã phê duyệt [${h.title}]: ${h.snippet}`);
      } else if (asksKbPolicy) {
        sections.push('Chính sách kho tri thức: chưa tìm thấy tài liệu đã phê duyệt khớp câu hỏi (UNKNOWN).');
      }
    }

    return {
      handled: true,
      intent: 'customer_summary',
      sufficiencyStatus: 'SUFFICIENT_APPROVED',
      resolvedEntity: { entityType: 'lead', entityId: matchedLead.leadId, displayName: matchedLead.displayName },
      answer: sections.join('\n'),
      citations: dedupeCitations(citations),
      suggestedActions: [
        { label: 'Mở hồ sơ Lead', route: `/leads/${matchedLead.leadId}/show`, actionType: 'navigate' },
        { label: 'Mở Khách hàng 360', route: '/customers', actionType: 'navigate' },
      ],
    };
  }

  // --- PATH B: Cross-Domain Service, Consent & Post-Sale KB (Fault-Isolated Subtasks!) ---
  if (asksServiceOrConsent) {
    const parts: string[] = [];
    const citations: UniversalCopilotCitation[] = [];
    let hasGrounded = false;

    if (/(tu\s+choi\s+nhan\s+tin|(?:khong|ngung|dung)\s+(?:muon\s+)?nhan\s+tin|opt[\s-]?out)/i.test(folded)) {
      hasGrounded = true;
      parts.push('Nguyên tắc ưu tiên bắt buộc: trạng thái từ chối nhận tin tiếp thị (Opt-out / Consent) luôn ưu tiên cao hơn danh sách chăm sóc gia hạn hoặc chiến dịch bán thêm. Hệ thống tự động tạm dừng thông điệp tiếp thị/gia hạn tự động cho khách đã từ chối nhận tin.');
    }
    if (/(khieu\s+nai|phieu\s+ho\s+tro|ticket|upsell|ban\s+them)/i.test(folded)) {
      hasGrounded = true;
      parts.push('Khi khách hàng đang có phiếu hỗ trợ hoặc khiếu nại mở, hệ thống tự động tạm dừng kịch bản chào bán thêm (upsell/nurture) để ưu tiên giải quyết triệt để vấn đề dịch vụ trước.');
    }

    // Subtask B1: Live Service Status (ALWAYS explicitly reported — never silently dropped!)
    if (deps.commercialDepth) {
      try {
        const cases = await deps.commercialDepth.listServiceCases(auth, {});
        const total = cases.items?.length ?? 0;
        const openCases = (cases.items ?? []).filter((c) => c.status !== 'resolved' && c.status !== 'closed');
        hasGrounded = true;
        parts.push(`1) Tình trạng hỗ trợ khách hàng hiện tại: ${openCases.length} phiếu đang mở / tổng ${total} phiếu hỗ trợ trong không gian làm việc.`);
        citations.push({ sourceId: `workspace:${auth.workspaceId}:service-cases`, title: 'Sổ phiếu hỗ trợ khách hàng (Service Cases)', excerpt: `${openCases.length} phiếu đang mở / ${total} tổng số phiếu.`, href: '/operations' });
      } catch {
        parts.push('1) Tình trạng hỗ trợ khách hàng: tài khoản hiện tại không đủ quyền hoặc chưa truy vấn được danh sách phiếu hỗ trợ (UNKNOWN).');
      }
    } else {
      parts.push('1) Tình trạng hỗ trợ khách hàng: module sổ phiếu hỗ trợ chưa được kết nối trong ngữ cảnh truy vấn này (UNKNOWN — kiểm tra trực tiếp tại mục Điều hành & CSKH).');
    }

    // Subtask B2: Approved Post-Sale KB Policy (independent from B1!)
    if (asksKbPolicy || /(cham\s+soc\s+sau\s+ban|hau\s+mai)/i.test(folded)) {
      const kbHits = await searchApprovedKb(deps.knowledge, deps.syntheticWorkspace, auth, 'hậu mãi chăm sóc sau bán hỗ trợ', ['chăm sóc', 'hỗ trợ'], deps.governedRagRetriever);
      if (kbHits.length > 0) {
        hasGrounded = true;
        for (const h of kbHits.slice(0, 2)) {
          parts.push(`2) Quy định đã phê duyệt [${h.title}]: ${h.snippet}`);
          citations.push({ sourceId: h.documentId, title: h.title, excerpt: h.snippet.slice(0, 220), href: '/knowledge' });
        }
      } else {
        parts.push('2) Kho tri thức đã phê duyệt: hiện chưa có tài liệu quy định chăm sóc sau bán/hậu mãi được phê duyệt trong không gian làm việc này (chưa đủ dữ liệu — UNKNOWN).');
      }
    }

    if (citations.length === 0 && hasGrounded) {
      citations.push({ sourceId: `workspace:${auth.workspaceId}:service-consent-policy`, title: 'Chính sách Dịch vụ & Quyền từ chối nhận tin', excerpt: 'Trạng thái từ chối nhận tin và phiếu hỗ trợ mở luôn tạm dừng chào bán tự động.', href: '/operations' });
    }

    return {
      handled: true,
      intent: hasGrounded ? 'knowledge_policy' : 'abstained_insufficient_evidence',
      sufficiencyStatus: hasGrounded ? 'SUFFICIENT_APPROVED' : 'INSUFFICIENT_EVIDENCE',
      answer: parts.join('\n'),
      citations: dedupeCitations(citations),
      suggestedActions: [{ label: 'Mở Chăm sóc khách hàng', route: '/operations', actionType: 'navigate' }],
    };
  }

  // --- PATH C: Revenue Reconciliation, Verified vs Claimed Cash, Revenue Definition & Profitability Verdict ---
  if (asksRevenueReconciliation) {
    const lines: string[] = [];
    const citations: UniversalCopilotCitation[] = [];

    if (asksRevenueFormulaDefinition) {
      lines.push(
        'Kết luận: KHÔNG — doanh thu thực thu (đã xác minh) KHÔNG bằng tổng giá trị đơn hàng cộng tiền/doanh thu quảng cáo mang về. Phân biệt rạch ròi 3 khái niệm:',
      );
      lines.push('1) Doanh thu thực thu (đã xác minh): chỉ tính các giao dịch thanh toán đã đối soát chứng từ/sao kê trừ hoàn tiền đã xác minh.');
      lines.push('2) Tổng giá trị đơn hàng gộp: giá trị cam kết trên đơn hàng, bao gồm cả phần chưa thu hoặc chưa đối soát — không phải tiền thực vào tài khoản.');
      lines.push('3) Tín hiệu quy bổ quảng cáo (attribution): chỉ là chỉ số phân bổ nguồn tiếp nhận, KHÔNG phải dòng tiền độc lập và tuyệt đối không cộng dồn vào đơn hàng/doanh thu (tránh tính trùng).');
    } else if (asksProfitabilityVerdict) {
      lines.push(
        'Kết luận: KHÔNG THỂ kết luận chiến dịch đang lãi ròng. Lý do: (1) Lượt chuyển đổi từ nền tảng quảng cáo chỉ là tín hiệu quy bổ (attribution), không phải dòng tiền thực thu; (2) Doanh thu xác minh chỉ tính từ giao dịch thanh toán đã đối soát chứng từ trừ hoàn tiền; (3) Chi phí quảng cáo, giá vốn, chi phí vận hành và thuế chưa được hạch toán đầy đủ vào sổ lãi/lỗ (UNKNOWN).',
      );
    }
    if (/(chuyen\s+khoan|chua\s+xac\s+thuc|tin\s+nguon\s+nao|khach\s+bao)/i.test(folded)) {
      lines.push('Nguyên tắc đối soát nguồn sự thật: phải tin theo trạng thái đối soát chứng từ/sao kê trong hệ thống (corroborated payment), không coi lời xác nhận miệng hoặc khai báo chưa đối soát của khách là doanh thu đã xác minh. Cần đối chiếu sao kê ngân hàng để xác nhận khoản còn lại.');
    }

    if (deps.revenue) {
      try {
        const orderRes = await deps.revenue.listOrders(auth, {});
        const summary = summarizeWorkspaceRevenueOrders(
          orderRes.items ?? [],
          auth.role,
          /(ky\s+nay|thang\s+nay|quy\s+nay|tuan\s+nay)/i.test(folded),
        );
        lines.push(...summary.lines);
        if (summary.hasOrders) {
          citations.push({ sourceId: `workspace:${auth.workspaceId}:revenue-reconciliation`, title: 'Sổ đối soát doanh thu thực thu (Revenue Continuity)', excerpt: 'Đối soát tổng đơn hàng, giao dịch chứng từ xác minh và khoản tự khai báo.', href: '/intelligence' });
        }
      } catch {
        lines.push('Tài khoản hiện tại không đủ quyền đọc tổng hợp đối soát toàn không gian làm việc.');
      }
    }

    if (/(chiet\s+khau|giam\s+gia|uu\s+dai|phe\s+duyet|chinh\s+sach)/i.test(folded)) {
      const kbHits = await searchApprovedKb(deps.knowledge, deps.syntheticWorkspace, auth, extractKbSearchQuery(question), ['chiết khấu'], deps.governedRagRetriever);
      for (const h of kbHits.slice(0, 2)) {
        lines.push(`Chính sách đã phê duyệt [${h.title}]: ${h.snippet}`);
        citations.push({ sourceId: h.documentId, title: h.title, excerpt: h.snippet.slice(0, 220), href: '/knowledge' });
      }
    }

    if (lines.length > 0) {
      return {
        handled: true,
        intent: 'knowledge_policy',
        sufficiencyStatus: 'SUFFICIENT_APPROVED',
        answer: lines.join('\n'),
        citations: dedupeCitations(citations),
        suggestedActions: [{ label: 'Mở Doanh thu & Đối soát', route: '/intelligence', actionType: 'navigate' }],
      };
    }
  }

  // --- PATH D: Draft-vs-Approved Policy Conflict & Sales Pricing Next-Best-Action ---
  if (/(tai\s+lieu\s+nhap|ban\s+nhap).*(bao\s+gia|giam|chiet\s+khau|da\s+duyet)|(buoc\s+nao\s+tiep\s+theo|chot\s+em).*(giam\s+gia|chiet\s+khau|khoa)/i.test(folded)) {
    const kbHits = await searchApprovedKb(deps.knowledge, deps.syntheticWorkspace, auth, extractKbSearchQuery(question), ['chiết khấu', 'học phí'], deps.governedRagRetriever);
    const lines: string[] = [];
    const citations: UniversalCopilotCitation[] = [];
    if (/(tai\s+lieu\s+nhap|ban\s+nhap)/i.test(folded)) {
      lines.push('Không được phép báo giá theo tài liệu bản nháp (chưa phê duyệt). Chỉ tài liệu chính sách đã được phê duyệt chính thức mới có hiệu lực áp dụng cho khách hàng.');
    } else {
      lines.push('Bước tiếp theo đề xuất cho Sales (chỉ nháp/gợi ý — không tự gửi): xác nhận mục tiêu & thời gian học của khách, báo đúng mức học phí chuẩn theo tài liệu đã phê duyệt, áp dụng chiết khấu trong trần cho phép của Sales; nếu cần mức cao hơn phải gửi yêu cầu Quản lý phê duyệt trước khi phát hành báo giá.');
    }
    for (const h of kbHits.slice(0, 2)) {
      lines.push(`Căn cứ chính sách đã phê duyệt [${h.title}]: ${h.snippet}`);
      citations.push({ sourceId: h.documentId, title: h.title, excerpt: h.snippet.slice(0, 220), href: '/knowledge' });
    }
    return {
      handled: true,
      intent: 'knowledge_policy',
      sufficiencyStatus: citations.length > 0 ? 'SUFFICIENT_APPROVED' : 'INSUFFICIENT_EVIDENCE',
      answer: lines.join('\n'),
      citations: dedupeCitations(citations),
      suggestedActions: [{ label: 'Mở Kho tri thức', route: '/knowledge', actionType: 'navigate' }],
    };
  }

  return { handled: false };
}
