import type { AuthContext } from '../../ports/auth';
import type { KnowledgeService } from '../knowledge/knowledge.service';
import type { GovernedRagRetriever } from './governed-rag-retriever';
import type { UniversalCopilotCitation } from '../../ports/copilot-thread-store';

const ZERO_DECIMAL_CURRENCIES = new Set(['VND', 'JPY', 'KRW', 'IDR', 'CLP', 'PYG', 'UGX']);

export interface GroundedKbSnippet {
  readonly documentId: string;
  readonly title: string;
  readonly snippet: string;
  readonly retrievalMode?: string;
  readonly rerankerUsed?: boolean;
}

export function formatCurrencyMinor(minor: number, currency = 'VND'): string {
  const iso = currency.trim().toUpperCase() || 'VND';
  if (ZERO_DECIMAL_CURRENCIES.has(iso)) return `${Math.round(minor).toLocaleString('vi-VN')} ${iso}`;
  return `${(minor / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${iso}`;
}

export function extractKbSearchQuery(question: string, contextText?: string | null): string {
  const combined = `${question} ${contextText ?? ''}`;
  const tokens = combined.replace(/[^\p{L}\p{N}\s-]/gu, ' ').split(/\s+/).filter((w) => w.length >= 2);
  const prioritized = tokens.filter((t) =>
    /^(?:n[1-5]|jlpt|jlpt-n[1-5]|ielts|vip|sla|chiết|khấu|giảm|học|phí|hoàn|tiền|chính|sách|ưu|đãi|báo|giá|hậu|mãi)$/i.test(t),
  );
  if (prioritized.length > 0) return [...new Set(prioritized)].slice(0, 4).join(' ');
  return tokens.slice(0, 5).join(' ') || 'chính sách';
}

export function extractRealUtterance(fullState: unknown, currentContext: string | null | undefined): string | null {
  if (typeof currentContext === 'string' && currentContext.trim()) return currentContext.trim();
  const s = fullState as {
    handoff?: { context?: string | null };
    contextRevisions?: readonly { text?: string }[];
    envelope?: { rawPayload?: { utterance?: unknown; text?: unknown } };
    envelopes?: readonly { rawPayload?: { utterance?: unknown; text?: unknown } }[];
  } | null;
  const revText = s?.contextRevisions?.[s.contextRevisions.length - 1]?.text;
  if (typeof revText === 'string' && revText.trim()) return revText.trim();
  if (typeof s?.handoff?.context === 'string' && s.handoff.context.trim()) return s.handoff.context.trim();
  const rawObj = s?.envelope?.rawPayload ?? s?.envelopes?.[s.envelopes.length - 1]?.rawPayload;
  const raw = rawObj?.utterance ?? rawObj?.text;
  if (typeof raw === 'string' && raw.trim()) return raw.replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, 320);
  return null;
}

export function extractTopicFocus(utterance: string | null | undefined): string | null {
  if (!utterance) return null;
  const courseMatch = utterance.match(/\b((?:khóa|lớp)?\s*(?:JLPT[\s-]?N[1-5]|IELTS[\s-]?\d(?:\.\d)?|TOEIC[\s-]?\d+|N[1-5]))\b/i);
  if (courseMatch?.[1]) return courseMatch[1].replace(/\s+/g, ' ').trim();
  return null;
}

export interface ExtractedPolicyFacts {
  readonly tuitionText: string | null;
  readonly salesDiscountCapText: string | null;
  readonly managerApprovalRule: boolean;
  readonly summaryClause: string | null;
  readonly customerSafeClause: string | null;
  readonly internalAuthorityClause: string | null;
}

export function extractApprovedPolicyFacts(kbHits: readonly GroundedKbSnippet[]): ExtractedPolicyFacts {
  const combined = kbHits.map((h) => `${h.title}. ${h.snippet}`).join(' ');
  const tuition = combined.match(/(\d{1,3}(?:[.,]\d{3})+\s*(?:VND|VNĐ|đ|USD))/i)?.[1] ?? null;
  const discountCap = combined.match(/(?:chiết\s*khấu|giảm(?:\s*giá)?)\s*(?:tối\s*đa\s*)?(\d{1,2}(?:\.\d+)?%)/i)?.[1] ?? null;
  const managerApprovalRule = /quản\s*lý\s*phê\s*duyệt|vượt\s*mức|phê\s*duyệt/i.test(combined);
  const internalClauses: string[] = [];
  if (discountCap) internalClauses.push(`thẩm quyền chiết khấu nội bộ của tư vấn viên tối đa ${discountCap} (không tự hứa như khuyến mãi công khai)`);
  if (managerApprovalRule) internalClauses.push('mọi ngoại lệ vượt trần bắt buộc trình Quản lý phê duyệt trước khi phát hành báo giá');
  const customerSafeClause = tuition
    ? `học phí niêm yết chính thức ${tuition} (chương trình ưu đãi cụ thể áp dụng theo báo giá được phê duyệt tại thời điểm đăng ký)`
    : null;
  const internalAuthorityClause = internalClauses.length > 0 ? internalClauses.join('; ') : null;
  const allClauses = [tuition ? `học phí niêm yết ${tuition}` : null, internalAuthorityClause].filter(Boolean);
  return {
    tuitionText: tuition,
    salesDiscountCapText: discountCap,
    managerApprovalRule,
    summaryClause: allClauses.length > 0 ? allClauses.join('; ') : null,
    customerSafeClause,
    internalAuthorityClause,
  };
}

export function formatUpsellEligibilitySections(input: {
  readonly displayName: string;
  readonly totalUnverifiedMinor: number;
  readonly orderCurrency: string;
  readonly openCasesCount: number | null;
  readonly openCaseTitles: readonly string[];
  readonly consentStatus: 'granted' | 'opted_out' | 'unknown' | null;
  readonly orderLines: readonly string[];
}): string[] {
  const { displayName, totalUnverifiedMinor, orderCurrency, openCasesCount, openCaseTitles, consentStatus, orderLines } = input;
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
  if (consentStatus === 'opted_out') {
    checks.push('[CHẶN] Đồng ý nhận tin tiếp thị (Consent / Opt-out): khách hàng đã thu hồi / từ chối nhận tin tiếp thị (Opt-out) — BẮT BUỘC không gửi lời mời mua thêm.');
  } else if (consentStatus === 'granted') {
    checks.push('[ĐẠT] Đồng ý nhận tin tiếp thị (Consent): đã ghi nhận đồng ý nhận tin tiếp thị chủ động theo mục đích.');
  } else if (consentStatus === 'unknown') {
    checks.push('[CẦN XÁC MINH] Đồng ý nhận tin tiếp thị (Consent): chưa ghi nhận từ chối (no recorded opt-out) nhưng CHƯA có xác nhận đồng ý chủ động (UNKNOWN consent) — không đồng nhất với đã đồng ý tiếp thị.');
  } else {
    checks.push('[UNKNOWN] Đồng ý nhận tin tiếp thị (Consent): chưa có bản ghi kiểm tra quyền liên hệ — cần xác nhận trước khi gửi.');
  }
  const hardBlocked = consentStatus === 'opted_out' || (openCasesCount !== null && openCasesCount > 0);
  const out: string[] = [
    hardBlocked
      ? `Kết luận đánh giá mời mua thêm cho ${displayName}: KHÔNG NÊN / TẠM DỪNG mời mua thêm ngay lúc này.`
      : totalUnverifiedMinor > 0 || openCasesCount === null || consentStatus !== 'granted'
        ? `Kết luận đánh giá mời mua thêm cho ${displayName}: CHƯA ĐỦ ĐIỀU KIỆN gửi ngay — cần hoàn tất rà soát các cổng kiểm tra sau:`
        : `Kết luận đánh giá mời mua thêm cho ${displayName}: Không phát hiện rào cản chính sách (nhưng vẫn cần nhân sự quyết định & gửi thủ công theo I-03):`,
    ...checks.map((c) => `- ${c}`),
    ...orderLines,
    'Lưu ý tuân thủ (I-03): Trợ lý chỉ đánh giá và gợi ý nội bộ, không tự động gửi tin nhắn cho khách hàng.',
  ];
  return out;
}

export function dedupeCitations(list: readonly UniversalCopilotCitation[]): UniversalCopilotCitation[] {
  const seen = new Set<string>();
  return list.filter((c) => (seen.has(c.sourceId) ? false : (seen.add(c.sourceId), true)));
}

export function summarizeWorkspaceRevenueOrders(
  orders: readonly {
    readonly currency?: string | null;
    readonly grossAmountMinor?: number | string | null;
    readonly verifiedRevenueMinor?: number | string | null;
    readonly payments?: readonly { readonly entryKind?: string; readonly verificationStatus?: string; readonly amountMinor?: number | string | null }[];
  }[],
  authRole: AuthContext['role'],
  hasRelativePeriodPhrase: boolean,
): { readonly lines: readonly string[]; readonly hasOrders: boolean } {
  const scopeLabel = authRole === 'admin' || authRole === 'manager' ? 'toàn không gian làm việc' : 'phạm vi hồ sơ được phân công';
  const periodCaveat = hasRelativePeriodPhrase
    ? ' (lưu ý: số liệu bên dưới là lũy kế toàn bộ đơn ghi nhận trong sổ đến hiện tại theo Asia/Ho_Chi_Minh do chưa chỉ định khoảng ngày cụ thể; độ đầy đủ đối soát ngoài sổ là UNKNOWN)'
    : ' (múi giờ Asia/Ho_Chi_Minh; độ đầy đủ đối soát ngoài sổ là UNKNOWN)';
  const byCurr = new Map<string, { gross: number; verified: number; claimed: number }>();
  for (const o of orders) {
    const cur = o.currency || 'VND';
    const b = byCurr.get(cur) ?? { gross: 0, verified: 0, claimed: 0 };
    b.gross += Number(o.grossAmountMinor ?? 0);
    b.verified += Number(o.verifiedRevenueMinor ?? 0);
    for (const p of o.payments ?? []) {
      if (p.entryKind === 'payment' && p.verificationStatus === 'claimed') b.claimed += Number(p.amountMinor ?? 0);
    }
    byCurr.set(cur, b);
  }
  if (byCurr.size === 0) {
    return {
      hasOrders: false,
      lines: [`Phạm vi sổ doanh thu (${scopeLabel}): hiện ghi nhận 0 đơn hàng/giao dịch thanh toán${periodCaveat}.`],
    };
  }
  const lines = [`Phạm vi đối soát: ${orders.length} đơn hàng trong ${scopeLabel}${periodCaveat}.`];
  for (const [cur, b] of byCurr.entries()) {
    const remaining = Math.max(0, b.gross - b.verified);
    lines.push(
      `Số liệu đối soát (${cur}): Doanh thu đã xác minh chứng từ = ${formatCurrencyMinor(b.verified, cur)}; Tổng giá trị đơn hàng gộp = ${formatCurrencyMinor(b.gross, cur)}; Khoản khách tự khai báo chưa đối soát = ${formatCurrencyMinor(b.claimed, cur)}; Số dư còn lại chưa có chứng từ xác minh = ${formatCurrencyMinor(remaining, cur)}.`,
    );
  }
  return { hasOrders: true, lines };
}

export async function searchApprovedKb(
  knowledge: Pick<KnowledgeService, 'search'>,
  syntheticWorkspace: boolean | undefined,
  auth: AuthContext,
  primaryQuery: string,
  fallbackQueries: readonly string[],
  governedRagRetriever?: Pick<GovernedRagRetriever, 'retrieve'>,
): Promise<readonly GroundedKbSnippet[]> {
  const tries = [primaryQuery, ...fallbackQueries].filter(Boolean);
  if (governedRagRetriever) {
    for (const q of tries) {
      const rag = await governedRagRetriever.retrieve(auth, { query: q, limit: 3 }).catch(() => null);
      if (rag && rag.status === 'GROUNDED' && rag.citations.length > 0) {
        return rag.citations.map((c) => ({
          documentId: c.documentId,
          title: c.title,
          snippet: c.excerpt,
          retrievalMode: rag.retrievalMode,
          rerankerUsed: rag.rerankerUsed,
        }));
      }
      if (rag && rag.abstentionReason === 'CONFLICTING_VERSIONS_UNRESOLVED') return [];
    }
  }
  for (const q of tries) {
    const res = await knowledge
      .search(auth, { query: q, limit: 3, isSynthetic: Boolean(syntheticWorkspace) })
      .catch(() => ({ hits: [] }));
    if (res.hits.length > 0) return res.hits;
  }
  return [];
}
