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
}

export function extractApprovedPolicyFacts(kbHits: readonly GroundedKbSnippet[]): ExtractedPolicyFacts {
  const combined = kbHits.map((h) => `${h.title}. ${h.snippet}`).join(' ');
  const tuition = combined.match(/(\d{1,3}(?:[.,]\d{3})+\s*(?:VND|VNĐ|đ|USD))/i)?.[1] ?? null;
  const discountCap = combined.match(/(?:chiết\s*khấu|giảm(?:\s*giá)?)\s*(?:tối\s*đa\s*)?(\d{1,2}(?:\.\d+)?%)/i)?.[1] ?? null;
  const managerApprovalRule = /quản\s*lý\s*phê\s*duyệt|vượt\s*mức|phê\s*duyệt/i.test(combined);
  const clauses: string[] = [];
  if (tuition) clauses.push(`học phí niêm yết ${tuition}`);
  if (discountCap) clauses.push(`ưu đãi trực tiếp tối đa ${discountCap} trong thẩm quyền tư vấn`);
  if (managerApprovalRule) clauses.push('mọi mức ưu đãi cao hơn đều cần Quản lý phê duyệt trước khi phát hành báo giá');
  return {
    tuitionText: tuition,
    salesDiscountCapText: discountCap,
    managerApprovalRule,
    summaryClause: clauses.length > 0 ? clauses.join('; ') : null,
  };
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
