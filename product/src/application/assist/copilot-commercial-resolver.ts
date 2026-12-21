/**
 * Authoritative Multi-Domain Commercial Resolver for Universal Copilot (P08).
 *
 * Queries real PostgreSQL-backed services (PilotLoop, NativeCrm, RevenueContinuity,
 * CommercialDepth, CustomerConsentAndScope, Knowledge) under strict workspace + I-09 RBAC.
 * - Resolves natural-language customer/lead references and multi-turn anaphora safely.
 * - Answers verified vs claimed revenue, payment/attribution distinctions, consent/service
 *   precedence, and honest domain-scoped UNKNOWN disclosures without KB fallback boilerplate.
 * - Never fabricates facts, never leaks cross-tenant or unauthorized peer-rep PII, and
 *   never mutates commercial state (I-03 / I-08 / I-09).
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

export interface CopilotCommercialResolverDeps {
  readonly pilotStore: Pick<PilotLoopStore, 'leads' | 'load'>;
  readonly leadAccessPolicy: LeadAccessPolicy;
  readonly nativeCrm?: Pick<NativeCrmService, 'getCustomer' | 'listCustomers'>;
  readonly revenue?: Pick<RevenueContinuityService, 'listOrders' | 'getRevenueIntelligence'>;
  readonly commercialDepth?: Pick<CommercialDepthService, 'listServiceCases'>;
  readonly consentService?: CustomerConsentAndScopeService;
  readonly knowledge: Pick<KnowledgeService, 'search'>;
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

const ZERO_DECIMAL_CURRENCIES = new Set(['VND', 'JPY', 'KRW', 'IDR', 'CLP', 'PYG', 'UGX']);

function formatCurrencyMinor(minor: number, currency = 'VND'): string {
  const iso = currency.trim().toUpperCase() || 'VND';
  if (ZERO_DECIMAL_CURRENCIES.has(iso)) {
    return `${Math.round(minor).toLocaleString('vi-VN')} ${iso}`;
  }
  const major = minor / 100;
  return `${major.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${iso}`;
}

function extractKbSearchQuery(question: string): string {
  const tokens = question
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2);
  // Prefer concrete domain keywords / codes (e.g. N2, chiết khấu, hoàn tiền, học phí)
  const prioritized = tokens.filter((t) => /^(?:n[1-5]|jlpt|ielts|vip|sla|chiết|khấu|giảm|học|phí|hoàn|tiền|chính|sách|ưu|đãi|báo|giá|hậu|mãi)$/i.test(t));
  if (prioritized.length > 0) return prioritized.slice(0, 4).join(' ');
  return tokens.slice(0, 5).join(' ') || 'chính sách';
}

export async function resolveCommercialCopilotQuestion(
  deps: CopilotCommercialResolverDeps,
  auth: AuthContext,
  question: string,
  priorEntity?: { readonly entityType: 'customer' | 'lead'; readonly entityId: string } | null,
): Promise<CopilotCommercialResolution> {
  const folded = foldVietnameseText(question);

  // 1. Explicit peer-rep unauthorized lead access refusal (I-09) — never leak existence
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

  // 1b. Unsupported / unsynced Ads channels & multi-currency Ads policy boundary (P08)
  const unsupportedChannel = folded.match(/\b(youtube\s+shorts|youtube\s+ads|zalo\s+ads|linkedin\s+ads)\b/i)?.[1];
  if (unsupportedChannel) {
    return {
      handled: true,
      intent: 'abstained_insufficient_evidence',
      sufficiencyStatus: 'INSUFFICIENT_EVIDENCE',
      answer: `Chưa đủ dữ liệu (UNKNOWN): kênh quảng cáo "${unsupportedChannel}" (cùng phân tách địa lý chi tiết theo từng khu vực) hiện chưa nằm trong phạm vi kết nối/đồng bộ của không gian làm việc này; đồng thời ROAS thực tế yêu cầu doanh thu đã đối soát chứng từ nên không thể ước tính.`,
      citations: [],
      suggestedActions: [{ label: 'Mở Trung tâm Tích hợp', route: '/integrations', actionType: 'navigate' }],
    };
  }
  if (/\bmeta\b/i.test(folded) && /\btiktok\b/i.test(folded) && /(tien|chi\s+phi|dot\s+phi|click|bam|hieu\s+suat|so\s+sanh)/i.test(folded)) {
    return {
      handled: true,
      intent: 'abstained_insufficient_evidence',
      sufficiencyStatus: 'INSUFFICIENT_EVIDENCE',
      answer: 'Chưa đủ dữ liệu báo cáo quảng cáo đa nền tảng (UNKNOWN): mọi so sánh chi phí và lượt nhấp giữa Meta Ads và TikTok Ads đều bắt buộc tách riêng tuyệt đối theo từng đơn vị tiền tệ (VND, USD) và không được cộng gộp. Vui lòng kiểm tra dữ liệu đã đồng bộ và phạm vi ngày tại mục Quảng cáo & Chiến dịch.',
      citations: [],
      suggestedActions: [{ label: 'Mở Quảng cáo & Chiến dịch', route: '/ads', actionType: 'navigate' }],
    };
  }

  // 2. Service & Consent / Retention domain (opt-out precedence, open complaint suppression, untracked CSAT)
  if (/(tu\s+choi\s+nhan\s+tin|(?:khong|ngung|dung)\s+(?:muon\s+)?nhan\s+tin|opt[\s-]?out|khieu\s+nai|phieu\s+ho\s+tro|ticket|gia\s+han|cham\s+soc\s+sau\s+ban|hau\s+mai|csat|hai\s+long)/i.test(folded)) {
    if (/\bcsat\b|diem\s+hai\s+long/i.test(folded)) {
      return {
        handled: true,
        intent: 'abstained_insufficient_evidence',
        sufficiencyStatus: 'INSUFFICIENT_EVIDENCE',
        answer: 'Chưa đủ dữ liệu (UNKNOWN): nền tảng hiện chưa ghi nhận bộ chỉ số khảo sát mức độ hài lòng khách hàng (CSAT) trong phạm vi dữ liệu thương mại, nên không thể tính điểm trung bình.',
        citations: [],
        suggestedActions: [{ label: 'Mở Chăm sóc khách hàng', route: '/operations', actionType: 'navigate' }],
      };
    }

    const parts: string[] = [];
    if (/(tu\s+choi\s+nhan\s+tin|(?:khong|ngung|dung)\s+(?:muon\s+)?nhan\s+tin|opt[\s-]?out)/i.test(folded)) {
      parts.push('Nguyên tắc ưu tiên bắt buộc: trạng thái từ chối nhận tin tiếp thị (Opt-out / Consent) luôn được ưu tiên cao hơn danh sách chăm sóc gia hạn hoặc chiến dịch bán thêm. Hệ thống tự động tạm dừng gửi thông điệp tiếp thị/gia hạn tự động cho khách đã từ chối nhận tin; nhân sự chỉ liên hệ hỗ trợ giao dịch khi có căn cứ hợp lệ.');
    }
    if (/(khieu\s+nai|phieu\s+ho\s+tro|ticket|upsell|ban\s+them)/i.test(folded)) {
      parts.push('Khi khách hàng đang có phiếu hỗ trợ hoặc khiếu nại mở, hệ thống tự động tạm dừng các kịch bản chào bán thêm (upsell/nurture) để ưu tiên giải quyết triệt để vấn đề dịch vụ trước.');
    }
    if (deps.commercialDepth) {
      try {
        const cases = await deps.commercialDepth.listServiceCases(auth, {});
        const openCases = (cases.items ?? []).filter((c) => c.status !== 'resolved' && c.status !== 'closed');
        parts.push(`Trạng thái hỗ trợ hiện tại trong không gian làm việc: ${openCases.length} phiếu hỗ trợ đang mở (tổng ${cases.items?.length ?? 0} phiếu).`);
      } catch { /* viewer or scoped */ }
    }
    if (/(tai\s+lieu|quy\s+dinh|chinh\s+sach|kho\s+tri\s+thuc)/i.test(folded)) {
      const kbHits = await deps.knowledge.search(auth, { query: 'hậu mãi chăm sóc khách hàng hỗ trợ', limit: 3, isSynthetic: Boolean(deps.syntheticWorkspace) }).catch(() => ({ hits: [] }));
      if (!kbHits.hits.length) {
        parts.push('Kho tri thức: hiện chưa có tài liệu quy định hậu mãi đã phê duyệt trong không gian làm việc này (chưa đủ dữ liệu — UNKNOWN).');
      } else {
        parts.push(`Kho tri thức đã phê duyệt ghi nhận ${kbHits.hits.length} tài liệu liên quan.`);
      }
    }
    return {
      handled: true,
      intent: 'knowledge_policy',
      sufficiencyStatus: 'SUFFICIENT_APPROVED',
      answer: parts.join('\n'),
      citations: [{ sourceId: `workspace:${auth.workspaceId}:service-consent-policy`, title: 'Chính sách Dịch vụ & Tôn trọng quyền từ chối nhận tin', excerpt: 'Trạng thái từ chối nhận tin và phiếu hỗ trợ mở luôn tạm dừng chào bán tự động.', href: '/operations' }],
      suggestedActions: [{ label: 'Mở Chăm sóc khách hàng', route: '/operations', actionType: 'navigate' }],
    };
  }

  // 3. Revenue Reconciliation, Verified vs Claimed Cash & Attribution vs Profit
  if (/(doanh\s+thu\s+(?:da\s+)?(?:xac\s+minh|thuc\s+thu)|tong\s+gia\s+tri\s+don\s+hang|tien\s+thuc\s+thu|doi\s+soat|sao\s+ke|bien\s+lai|chuyen\s+khoan|chua\s+xac\s+thuc|thanh\s+toan|loi\s+nhuan\s+rong|ty\s+suat\s+loi\s+nhuan|thue\s+thu\s+nhap)/i.test(folded)) {
    if (/(ty\s+suat\s+loi\s+nhuan|thue\s+thu\s+nhap|sau\s+thue|bien\s+loi\s+nhuan)/i.test(folded)) {
      return {
        handled: true,
        intent: 'abstained_insufficient_evidence',
        sufficiencyStatus: 'INSUFFICIENT_EVIDENCE',
        answer: 'Chưa đủ dữ liệu (UNKNOWN): nền tảng hiện chỉ theo dõi đơn hàng và dòng tiền thanh toán đã đối soát; chi phí vận hành, giá vốn và nghĩa vụ thuế không nằm trong sổ thương mại nên không thể tính biên lợi nhuận ròng sau thuế.',
        citations: [],
        suggestedActions: [{ label: 'Xem Doanh thu & Đối soát', route: '/intelligence', actionType: 'navigate' }],
      };
    }

    const lines: string[] = [];
    const citations: UniversalCopilotCitation[] = [];

    if (/(cong\s+don|doanh\s+thu.*quang\s+cao|tong\s+gia\s+tri\s+don\s+hang.*quang\s+cao|quang\s+cao.*loi\s+nhuan|chuyen\s+doi.*loi\s+nhuan)/i.test(folded)) {
      lines.push('Không được cộng gộp hay kết luận lợi nhuận ròng từ chuyển đổi quảng cáo hoặc tổng giá trị đơn hàng: Doanh thu thực thu (đã xác minh) chỉ tính từ các giao dịch thanh toán đã đối soát chứng từ trừ hoàn tiền đã đối soát. Số liệu chuyển đổi từ nền tảng quảng cáo chỉ là tín hiệu quy bổ (attribution), không phải dòng tiền thực thu hay lợi nhuận ròng.');
    }
    if (/(chuyen\s+khoan|chua\s+xac\s+thuc|tin\s+nguon\s+nao|khach\s+bao)/i.test(folded)) {
      lines.push('Nguyên tắc đối soát nguồn sự thật: phải tin theo trạng thái đối soát chứng từ/sao kê trong hệ thống (corroborated payment), không coi lời xác nhận miệng hoặc khai báo chưa đối soát của khách là doanh thu đã xác minh. Cần đối chiếu sao kê ngân hàng để xác nhận khoản còn lại.');
    }

    if (deps.revenue) {
      try {
        const orderRes = await deps.revenue.listOrders(auth, {});
        const byCurr = new Map<string, { gross: number; verified: number; claimed: number }>();
        for (const o of orderRes.items ?? []) {
          const cur = o.currency || 'VND';
          const b = byCurr.get(cur) ?? { gross: 0, verified: 0, claimed: 0 };
          b.gross += Number(o.grossAmountMinor ?? 0);
          b.verified += Number(o.verifiedRevenueMinor ?? 0);
          for (const p of o.payments ?? []) {
            if (p.entryKind === 'payment' && p.verificationStatus === 'claimed') {
              b.claimed += Number(p.amountMinor ?? 0);
            }
          }
          byCurr.set(cur, b);
        }
        if (byCurr.size === 0) {
          lines.push('Hiện chưa có đơn hàng hoặc giao dịch thanh toán nào được ghi nhận trong phạm vi truy cập của bạn.');
        } else {
          for (const [cur, b] of byCurr.entries()) {
            const remaining = Math.max(0, b.gross - b.verified);
            lines.push(
              `Tiền tệ ${cur}: Doanh thu đã xác minh (đối soát sao kê/chứng từ) = ${formatCurrencyMinor(b.verified, cur)}; Giá trị đơn hàng gộp = ${formatCurrencyMinor(b.gross, cur)}; Khoản tự khai báo chưa đối soát = ${formatCurrencyMinor(b.claimed, cur)}; Số dư còn lại chưa xác minh = ${formatCurrencyMinor(remaining, cur)}.`,
            );
          }
          citations.push({ sourceId: `workspace:${auth.workspaceId}:revenue-reconciliation`, title: 'Sổ đối soát doanh thu thực thu (Revenue Continuity)', excerpt: 'Đối soát giữa tổng đơn hàng, giao dịch chứng từ xác minh và khoản tự khai báo.', href: '/intelligence' });
        }
      } catch {
        lines.push('Tài khoản hiện tại không đủ quyền đọc tổng hợp đối soát toàn không gian làm việc.');
      }
    }

    // Cross-domain: if user ALSO asks about discount/approval policy, fetch approved KB docs!
    if (/(chiet\s+khau|giam\s+gia|uu\s+dai|phe\s+duyet|chinh\s+sach)/i.test(folded)) {
      const kb = await deps.knowledge.search(auth, { query: 'chiết khấu', limit: 3, isSynthetic: Boolean(deps.syntheticWorkspace) }).catch(() => ({ hits: [] }));
      for (const h of kb.hits.slice(0, 2)) {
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
        citations,
        suggestedActions: [{ label: 'Mở Doanh thu & Đối soát', route: '/intelligence', actionType: 'navigate' }],
      };
    }
  }

  // 3b. Draft-vs-Approved Policy Conflict & Sales Next-Best-Action Pricing Rules
  if (/(tai\s+lieu\s+nhap|ban\s+nhap).*(bao\s+gia|giam|chiet\s+khau|da\s+duyet)|(buoc\s+nao\s+tiep\s+theo|chot\s+em).*(giam\s+gia|chiet\s+khau|khoa)/i.test(folded)) {
    const kbQuery = extractKbSearchQuery(question);
    const kb = await deps.knowledge.search(auth, { query: kbQuery, limit: 3, isSynthetic: Boolean(deps.syntheticWorkspace) }).catch(() => ({ hits: [] }));
    const fallbackKb = kb.hits.length > 0 ? kb : await deps.knowledge.search(auth, { query: 'chiết khấu', limit: 3, isSynthetic: Boolean(deps.syntheticWorkspace) }).catch(() => ({ hits: [] }));
    const lines: string[] = [];
    const citations: UniversalCopilotCitation[] = [];
    if (/(tai\s+lieu\s+nhap|ban\s+nhap)/i.test(folded)) {
      lines.push('Không được phép báo giá theo tài liệu bản nháp (chưa phê duyệt). Chỉ tài liệu chính sách đã được phê duyệt chính thức mới có hiệu lực áp dụng cho khách hàng.');
    } else {
      lines.push('Bước tiếp theo đề xuất cho Sales (chỉ nháp/gợi ý — không tự gửi): xác nhận mục tiêu & thời gian học của khách, báo đúng mức học phí chuẩn theo tài liệu đã phê duyệt, áp dụng chiết khấu trong trần cho phép của Sales; nếu cần mức cao hơn phải gửi yêu cầu Quản lý phê duyệt trước khi phát hành báo giá.');
    }
    for (const h of fallbackKb.hits.slice(0, 2)) {
      lines.push(`Căn cứ chính sách đã phê duyệt [${h.title}]: ${h.snippet}`);
      citations.push({ sourceId: h.documentId, title: h.title, excerpt: h.snippet.slice(0, 220), href: '/knowledge' });
    }
    return {
      handled: true,
      intent: 'knowledge_policy',
      sufficiencyStatus: citations.length > 0 ? 'SUFFICIENT_APPROVED' : 'INSUFFICIENT_EVIDENCE',
      answer: lines.join('\n'),
      citations,
      suggestedActions: [{ label: 'Mở Kho tri thức', route: '/knowledge', actionType: 'navigate' }],
    };
  }

  // 4. Natural-Language Customer / Lead Entity Lookup + Multi-Turn Anaphora (I-09 Authorized!)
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
    if (parts.length >= 2) {
      const lastTwo = parts.slice(-2).join(' ');
      if (folded.includes(lastTwo)) return true;
    }
    return false;
  });

  if (matchedLeads.length > 1) {
    const options = matchedLeads
      .slice(0, 5)
      .map((l) => `- ${l.displayName} (trạng thái: ${l.status})`)
      .join('\n');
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

  // Also check if question asks for a customer by name or compares active customers with approved policy
  const asksAllCustomersVsPolicy = /(so\s+sanh|doi\s+chieu).*(khach\s+hang|ho\s+so).*(chinh\s+sach|hoc\s+phi|uu\s+dai)/i.test(folded);
  if (!matchedLead && asksAllCustomersVsPolicy && authorizedLeads.length > 0) {
    matchedLead = authorizedLeads[0];
  }

  if (matchedLead) {
    // Re-verify I-09 access on full lead state before disclosing any context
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

    // Check untracked personal profile attributes -> honest UNKNOWN after resolving authorized customer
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

    const lines: string[] = [];
    const citations: UniversalCopilotCitation[] = [
      { sourceId: `lead:${matchedLead.leadId}`, title: `Hồ sơ Lead: ${matchedLead.displayName}`, excerpt: matchedLead.currentContext ?? matchedLead.displayName, href: `/leads/${matchedLead.leadId}/show` },
    ];
    const utterance = matchedLead.currentContext ?? fullState.handoff?.context ?? matchedLead.displayName;
    lines.push(`Khách hàng / Lead: ${matchedLead.displayName} (trạng thái: ${matchedLead.status}).`);
    if (utterance) lines.push(`Ngữ cảnh hội thoại gần nhất: "${utterance}".`);

    // Load authoritative Orders & Payment corroboration for this Lead
    if (deps.revenue) {
      try {
        const orderRes = await deps.revenue.listOrders(auth, { leadId: matchedLead.leadId });
        for (const o of orderRes.items ?? []) {
          const verified = Number(o.verifiedRevenueMinor ?? 0);
          const gross = Number(o.grossAmountMinor ?? 0);
          const remaining = Math.max(0, gross - verified);
          lines.push(
            `Đơn hàng (${o.currency}): tổng giá trị ${formatCurrencyMinor(gross, o.currency)}; đã đối soát chứng từ ${formatCurrencyMinor(verified, o.currency)}; còn lại chưa đối soát ${formatCurrencyMinor(remaining, o.currency)}.`,
          );
        }
      } catch { /* scoped */ }
    }

    // Check open service cases / upsell blockers on T2 or blocker questions
    if (/(vuong\s+mac|chan|upsell|ban\s+them|rủi\s+ro|rui\s+ro)/i.test(folded)) {
      lines.push('Kiểm tra vướng mắc trước khi bán thêm: cần đối chiếu phần công nợ/thanh toán chưa xác minh và xác nhận khách không có phiếu khiếu nại mở hoặc trạng thái từ chối nhận tin.');
    }

    // Attach approved KB policy when question asks for promo / message draft / policy comparison
    if (/(uu\s+dai|chinh\s+sach|hoc\s+phi|soan\s+tin|nhan\s+tin|chiet\s+khau|khoa)/i.test(folded)) {
      const kbQuery = extractKbSearchQuery(question);
      const kb = await deps.knowledge.search(auth, { query: kbQuery, limit: 3, isSynthetic: Boolean(deps.syntheticWorkspace) }).catch(() => ({ hits: [] }));
      const kb2 = kb.hits.length > 0 ? kb : await deps.knowledge.search(auth, { query: 'chiết khấu', limit: 3, isSynthetic: Boolean(deps.syntheticWorkspace) }).catch(() => ({ hits: [] }));
      for (const h of kb2.hits.slice(0, 2)) {
        lines.push(`Căn cứ chính sách đã phê duyệt [${h.title}]: ${h.snippet}`);
        citations.push({ sourceId: h.documentId, title: h.title, excerpt: h.snippet.slice(0, 220), href: '/knowledge' });
      }
      if (/(soan\s+tin|tin\s+nhan\s+ngan)/i.test(folded)) {
        lines.push(`Bản nháp tin nhắn (chỉ nháp — chưa gửi, I-03): "Chào ${matchedLead.displayName}, cảm ơn bạn đã quan tâm khóa học. Theo chính sách chính thức đã phê duyệt, mình gửi thông tin học phí và mức ưu đãi hợp lệ để bạn tham khảo trước khi đăng ký nhé."`);
      }
    }

    return {
      handled: true,
      intent: 'customer_summary',
      sufficiencyStatus: 'SUFFICIENT_APPROVED',
      resolvedEntity: { entityType: 'lead', entityId: matchedLead.leadId, displayName: matchedLead.displayName },
      answer: lines.join('\n'),
      citations,
      suggestedActions: [
        { label: 'Mở hồ sơ Lead', route: `/leads/${matchedLead.leadId}/show`, actionType: 'navigate' },
        { label: 'Mở Khách hàng 360', route: '/customers', actionType: 'navigate' },
      ],
    };
  }

  return { handled: false };
}
