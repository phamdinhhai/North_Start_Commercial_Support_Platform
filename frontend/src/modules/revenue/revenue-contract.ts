import type {
  AcquisitionToRevenueRow,
  FunnelLeakageReport,
  RevenueOrderRecord,
  RevenuePaymentEntryKind,
  RevenuePaymentMethod,
} from '../../api/w4-types.ts';
import { formatChannelRoas, formatCurrencyRecord } from '../../api/w4-types.ts';

export const REVENUE_PAYMENT_ENTRY_KINDS: readonly RevenuePaymentEntryKind[] = ['payment', 'refund'];
export const REVENUE_PAYMENT_METHODS: readonly RevenuePaymentMethod[] = [
  'bank_transfer',
  'cash',
  'card',
  'cod',
  'other',
];

export interface RecordPaymentPayload {
  readonly entryKind: RevenuePaymentEntryKind;
  readonly amountMinor: number;
  readonly currency: string;
  readonly paymentMethod: RevenuePaymentMethod;
  readonly evidenceRef: string;
}

export interface CorroboratePaymentPayload {
  readonly evidenceRef: string;
  readonly note?: string;
}

export function buildRecordPaymentPayload(input: {
  readonly order: Pick<RevenueOrderRecord, 'currency'>;
  readonly entryKind: RevenuePaymentEntryKind;
  readonly amountMinor: number;
  readonly paymentMethod: RevenuePaymentMethod;
  readonly evidenceRef: string;
}): RecordPaymentPayload {
  const currency = (input.order.currency || 'VND').trim().toUpperCase();
  return {
    entryKind: input.entryKind,
    amountMinor: Math.round(input.amountMinor),
    currency,
    paymentMethod: input.paymentMethod,
    evidenceRef: input.evidenceRef.trim(),
  };
}

export function buildCorroboratePaymentPayload(input: {
  readonly evidenceRef: string;
  readonly note?: string;
}): CorroboratePaymentPayload {
  const trimmedRef = input.evidenceRef.trim();
  const trimmedNote = input.note?.trim();
  return trimmedNote ? { evidenceRef: trimmedRef, note: trimmedNote } : { evidenceRef: trimmedRef };
}

export interface FunnelStageDisplay {
  readonly key: string;
  readonly label: string;
  readonly count: number;
  readonly note?: string;
  readonly ratePct?: number | null;
}

export function buildFunnelStages(funnel: FunnelLeakageReport | undefined): readonly FunnelStageDisplay[] {
  if (!funnel) return [];
  const hasAny =
    funnel.totalLeads > 0 ||
    funnel.leadsWithDeal > 0 ||
    funnel.dealsWon > 0 ||
    funnel.ordersCreated > 0 ||
    funnel.ordersCorroborated > 0;
  if (!hasAny) return [];
  return [
    {
      key: 'totalLeads',
      label: 'Tổng số Lead',
      count: funnel.totalLeads,
      note: funnel.unassignedLeads > 0 ? `Chưa phân bổ (unassigned): ${funnel.unassignedLeads}` : undefined,
    },
    {
      key: 'leadsWithDeal',
      label: 'Lead có cơ hội (Deal)',
      count: funnel.leadsWithDeal,
      note: funnel.totalLeads > funnel.leadsWithDeal ? `Chưa mở Deal: ${funnel.totalLeads - funnel.leadsWithDeal}` : undefined,
    },
    {
      key: 'dealsWon',
      label: 'Deal Won (claim)',
      count: funnel.dealsWon,
      note: 'Won do nhân sự ghi nhận — chưa phải doanh thu xác minh',
    },
    {
      key: 'ordersCreated',
      label: 'Đơn ghi danh đã tạo',
      count: funnel.ordersCreated,
      ratePct: funnel.conversionLeadToOrderPct,
    },
    {
      key: 'ordersCorroborated',
      label: 'Đơn đã đối soát doanh thu',
      count: funnel.ordersCorroborated,
      note:
        funnel.ordersCreated > funnel.ordersCorroborated
          ? `Chưa đối soát (UNKNOWN): ${funnel.ordersCreated - funnel.ordersCorroborated}`
          : undefined,
      ratePct: funnel.conversionOrderToVerifiedPct,
    },
  ];
}

export function formatAcquisitionRowSummary(row: AcquisitionToRevenueRow): {
  readonly lastTouch: string;
  readonly firstTouch: string;
  readonly roas: string;
} {
  return {
    lastTouch: formatCurrencyRecord(row.lastTouchVerifiedByCurrency),
    firstTouch: formatCurrencyRecord(row.firstTouchVerifiedByCurrency),
    roas: formatChannelRoas(row),
  };
}
