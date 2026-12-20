/**
 * Wave F (GR-A05 / BG-10 / BG-23 / BD-J33 / BD-J54) — Evidence-Backed Customer Intelligence Analyzer.
 *
 * Strictly distinguishes:
 * - `verifiedRepeatPurchase` (>= 2 distinct non-cancelled corroborated orders)
 * - `repeatInquiry` (>= 2 linked leads or distinct inquiry conversations without repeat verified purchases)
 * - `hasActiveSupportOrComplaint` (suppresses aggressive sales outreach when support/complaint is open)
 * - `unconvertedAcceptedQuotesCount` (never recommends converting quotes already converted to orders)
 */

export interface CustomerIntelOrderInput {
  readonly id: string;
  readonly quoteId?: string | null;
  readonly currency: string;
  readonly grossAmountMinor: number;
  readonly orderStatus?: string;
  readonly verifiedRevenueStatus: string;
  readonly verifiedRevenueMinor?: number | null;
}

export interface CustomerIntelQuoteInput {
  readonly id: string;
  readonly status: string;
}

export interface CustomerIntelConversationSnippet {
  readonly speaker: string;
  readonly utterance: string | null;
}

export interface CustomerIntelRecommendation {
  readonly code: string;
  readonly priority: 'high' | 'medium' | 'low';
  readonly title: string;
  readonly rationale: string;
  readonly href: string;
  readonly requiresHumanAction: true;
}

export interface CustomerIntelCurrencySummary {
  readonly currency: string;
  readonly grossOrdersMinor: number;
  readonly verifiedRevenueMinor: number;
  readonly corroboratedOrdersCount: number;
  readonly uncorroboratedOrdersCount: number;
}

export interface AnalyzedCustomerIntelligence {
  readonly activeOrdersCount: number;
  readonly cancelledOrdersCount: number;
  readonly verifiedCorroboratedOrdersCount: number;
  readonly repeatCustomer: boolean;
  readonly verifiedRepeatPurchase: boolean;
  readonly repeatInquiry: boolean;
  readonly openQuotesCount: number;
  readonly unconvertedAcceptedQuotesCount: number;
  readonly hasActiveSupportOrComplaint: boolean;
  readonly purchaseIntentDetected: boolean;
  readonly optOutSalesDetected: boolean;
  readonly revenueByCurrency: readonly CustomerIntelCurrencySummary[];
  readonly recommendations: readonly CustomerIntelRecommendation[];
}

const SUPPORT_COMPLAINT_RE = /(khiếu\s*nại|khieu\s*nai|bảo\s*hành|bao\s*hanh|hoàn\s*tiền|hoan\s*tien|lỗi|loi\s*hệ\s*thống|hỗ\s*trợ|ho\s*tro|chưa\s*nhận|phàn\s*nàn|complaint|refund|support|broken|not\s*working)/iu;
const PURCHASE_INTENT_RE = /(học\s*phí|hoc\s*phi|giá\s*khóa|gia\s*khoa|đăng\s*ký|dang\s*ky|mua\s*thêm|gia\s*hạn|báo\s*giá|bao\s*gia|tư\s*vấn\s*khóa|enroll|pricing|quote|renew|buy)/iu;
const OPT_OUT_RE = /(không\s*nhắn\s*nữa|khong\s*nhan\s*nua|hủy\s*nhận\s*tin|ngừng\s*tư\s*vấn|opt[\s-]?out|unsubscribe|stop\s*messaging)/iu;

export function analyzeCustomerCommercialIntelligence(input: {
  readonly orders: readonly CustomerIntelOrderInput[];
  readonly quotes: readonly CustomerIntelQuoteInput[];
  readonly linkedLeadsCount: number;
  readonly conversationSnippets?: readonly CustomerIntelConversationSnippet[];
  readonly openServiceCasesCount?: number;
  readonly salesOptedOut?: boolean;
}): AnalyzedCustomerIntelligence {
  const activeOrders = input.orders.filter((o) => o.orderStatus !== 'cancelled');
  const cancelledOrdersCount = input.orders.length - activeOrders.length;

  const byCurrency = new Map<string, { gross: number; verified: number; corroborated: number; uncorroborated: number }>();
  let verifiedCorroboratedOrdersCount = 0;
  const convertedQuoteIds = new Set<string>();

  for (const ord of activeOrders) {
    if (ord.quoteId) convertedQuoteIds.add(ord.quoteId);
    const cur = byCurrency.get(ord.currency) ?? { gross: 0, verified: 0, corroborated: 0, uncorroborated: 0 };
    cur.gross += ord.grossAmountMinor;
    if (ord.verifiedRevenueStatus === 'CORROBORATED') {
      cur.verified += ord.verifiedRevenueMinor ?? 0;
      cur.corroborated += 1;
      verifiedCorroboratedOrdersCount += 1;
    } else {
      cur.uncorroborated += 1;
    }
    byCurrency.set(ord.currency, cur);
  }

  const revenueByCurrency: CustomerIntelCurrencySummary[] = [...byCurrency.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([currency, stats]) => Object.freeze({
      currency,
      grossOrdersMinor: stats.gross,
      verifiedRevenueMinor: stats.verified,
      corroboratedOrdersCount: stats.corroborated,
      uncorroboratedOrdersCount: stats.uncorroborated,
    }));

  const openQuotesCount = input.quotes.filter((q) => q.status === 'draft' || q.status === 'issued').length;
  const unconvertedAcceptedQuotesCount = input.quotes.filter(
    (q) => q.status === 'accepted' && !convertedQuoteIds.has(q.id),
  ).length;

  // GR-A05 / BD-J33 / BD-J54: Two leads WITHOUT purchases is repeat inquiry, NEVER repeat customer/purchase!
  const verifiedRepeatPurchase = verifiedCorroboratedOrdersCount >= 2;
  const repeatInquiry = input.linkedLeadsCount >= 2 && !verifiedRepeatPurchase;
  const repeatCustomer = verifiedRepeatPurchase;

  const customerText = (input.conversationSnippets ?? [])
    .filter((s) => s.speaker === 'customer' && s.utterance)
    .map((s) => s.utterance!)
    .join('\n');

  const hasActiveSupportOrComplaint =
    (input.openServiceCasesCount ?? 0) > 0 || SUPPORT_COMPLAINT_RE.test(customerText);
  const purchaseIntentDetected = PURCHASE_INTENT_RE.test(customerText);
  const optOutSalesDetected = Boolean(input.salesOptedOut) || OPT_OUT_RE.test(customerText);

  const totalUncorroborated = revenueByCurrency.reduce((acc, r) => acc + r.uncorroboratedOrdersCount, 0);
  const recommendations: CustomerIntelRecommendation[] = [];

  if (hasActiveSupportOrComplaint) {
    recommendations.push(Object.freeze({
      code: 'PRIORITIZE_SUPPORT_RESOLUTION',
      priority: 'high',
      title: 'Ưu tiên giải quyết hỗ trợ/khiếu nại trước khi đề xuất bán hàng',
      rationale: 'Phát hiện tín hiệu hỗ trợ hoặc khiếu nại chưa đóng; tạm hoãn tiếp cận chào bán để bảo vệ trải nghiệm khách hàng.',
      href: '/inbox',
      requiresHumanAction: true,
    }));
  }

  if (optOutSalesDetected) {
    recommendations.push(Object.freeze({
      code: 'RESPECT_COMMUNICATION_OPTOUT',
      priority: 'high',
      title: 'Khách hàng có tín hiệu từ chối nhận tin quảng bá / chăm sóc bán hàng',
      rationale: 'Không gửi chiến dịch nurture hoặc tin bán hàng ngoài phạm vi cho phép (BG-30 / BD-J32).',
      href: '/customers',
      requiresHumanAction: true,
    }));
  }

  if (unconvertedAcceptedQuotesCount > 0 && !optOutSalesDetected) {
    recommendations.push(Object.freeze({
      code: 'CONVERT_ACCEPTED_QUOTE',
      priority: 'high',
      title: `Có ${unconvertedAcceptedQuotesCount} báo giá đã chấp thuận chưa chuyển thành Đơn hàng W1`,
      rationale: 'Thực hiện chuyển đổi thủ công trong hộp thoại Đơn hàng & Báo giá để giữ nguyên snapshot giá.',
      href: '/customers',
      requiresHumanAction: true,
    }));
  }

  if (totalUncorroborated > 0) {
    recommendations.push(Object.freeze({
      code: 'VERIFY_PAYMENT_EVIDENCE',
      priority: 'medium',
      title: `${totalUncorroborated} đơn hàng chưa có bằng chứng thanh toán xác minh (UNKNOWN)`,
      rationale: 'Đơn hàng chưa đồng nghĩa doanh thu đã thu; cần ghi nhận và đối chiếu bằng chứng thanh toán.',
      href: '/customers',
      requiresHumanAction: true,
    }));
  }

  if (
    activeOrders.length === 0 &&
    input.quotes.length === 0 &&
    !hasActiveSupportOrComplaint &&
    !optOutSalesDetected &&
    (purchaseIntentDetected || input.linkedLeadsCount > 0)
  ) {
    recommendations.push(Object.freeze({
      code: 'PREPARE_FIRST_QUOTE_OR_ORDER',
      priority: 'low',
      title: 'Chưa có Báo giá hoặc Đơn hàng W1 gắn với nhu cầu mua đã xác định',
      rationale: 'Có thể tạo Đơn hàng trực tiếp hoặc Báo giá nháp từ danh mục sản phẩm chính thức.',
      href: '/customers',
      requiresHumanAction: true,
    }));
  }

  if (recommendations.length === 0) {
    recommendations.push(Object.freeze({
      code: 'NO_ACTION_REQUIRED_EVIDENCE_REVIEW',
      priority: 'low',
      title: 'Chưa đủ tín hiệu mua hàng mới — giữ trạng thái theo dõi thụ động',
      rationale: repeatInquiry
        ? 'Khách có nhiều lượt hỏi nhưng chưa phát sinh đơn hàng xác minh; cần rà soát nhu cầu thực tế trước khi mở báo giá.'
        : 'Chưa ghi nhận hành động thương mại cần ưu tiên tại thời điểm này.',
      href: '/customers',
      requiresHumanAction: true,
    }));
  }

  return Object.freeze({
    activeOrdersCount: activeOrders.length,
    cancelledOrdersCount,
    verifiedCorroboratedOrdersCount,
    repeatCustomer,
    verifiedRepeatPurchase,
    repeatInquiry,
    openQuotesCount,
    unconvertedAcceptedQuotesCount,
    hasActiveSupportOrComplaint,
    purchaseIntentDetected,
    optOutSalesDetected,
    revenueByCurrency: Object.freeze(revenueByCurrency),
    recommendations: Object.freeze(recommendations),
  });
}
