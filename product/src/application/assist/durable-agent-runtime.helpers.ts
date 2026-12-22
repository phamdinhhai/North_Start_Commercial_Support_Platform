import { createHash } from 'node:crypto';
import type { AuthRole } from '../../ports/auth';
import {
  DurableAgentRuntimeError,
  resolveProposalExecutionSupport,
  type AgentActionProposalRecord,
  type AgentCatalogEntry,
  type AgentProposalKind,
  type AgentProposalStatus,
  type AgentTriggerKind,
  type DurableAgentId,
} from '../../ports/durable-agent-runtime';
import type { WorkStatus } from '../../ports/pilot-loop.types';

export const ALL_AUTH_ROLES = new Set<AuthRole>(['admin', 'manager', 'sales', 'viewer']);
export const OPERATOR_AND_SALES_ROLES = new Set<AuthRole>(['admin', 'manager', 'sales']);
export const MANAGER_ROLES = new Set<AuthRole>(['admin', 'manager']);
export const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/g;
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const ISO_TS_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;
export const VALID_AGENT_IDS = new Set<DurableAgentId>([
  'AG-03_MANAGER_OPS_COPILOT',
  'AG-04_CUSTOMER_INTELLIGENCE',
  'AG-05_MARKETING_INTELLIGENCE',
  'AG-06_SALES_FOLLOWUP_AGENT',
  'AG-07_SERVICE_RETENTION',
  'AG-08_REVENUE_ANALYST',
  'AG-09_KNOWLEDGE_STEWARD',
  'AG-10_EXECUTIVE_MASTER',
]);
export const VALID_PROPOSAL_STATUSES = new Set<AgentProposalStatus>([
  'pending_review',
  'approved',
  'rejected',
  'executed',
  'cancelled',
]);
export const VALID_TRIGGERS = new Set<AgentTriggerKind>(['manual', 'fixture', 'scheduled_preview']);
export const VALID_REVIEW_DECISIONS = new Set<'approved' | 'rejected' | 'cancelled'>([
  'approved',
  'rejected',
  'cancelled',
]);
export const ACTIVE_WORK_STATUSES = new Set<WorkStatus>(['open', 'accepted', 'proposed']);
export const MAX_PROPOSAL_EMIT = 10;
export const MAX_STALE_RETRIES = 3;

export const PROPOSAL_EXECUTION_SUPPORT: Readonly<Record<AgentProposalKind, 'executable' | 'proposal_only'>> = Object.freeze({
  follow_up_work_item: 'executable',
  kb_review_reminder: 'proposal_only',
  quote_follow_up: 'proposal_only',
  handoff_review: 'proposal_only',
  service_retention_action: 'proposal_only',
  revenue_reconciliation_review: 'proposal_only',
  executive_action_plan: 'proposal_only',
  proactive_anomaly_alert: 'proposal_only',
});

export const AGENT_CATALOG_SPECS: ReadonlyArray<
  Omit<AgentCatalogEntry, 'generationMode' | 'autoSendForbidden' | 'commercialStateMutated'> & {
    readonly deterministicOnly: boolean;
  }
> = [
  {
    agentId: 'AG-03_MANAGER_OPS_COPILOT',
    version: '1.0',
    displayName: 'Manager Ops Copilot',
    description: 'Tổng hợp ngoại lệ tự động hóa, SLA quá hạn và trạng thái Kho tri thức cho Quản lý.',
    effectClass: 'R0_READ',
    allowedRoles: Object.freeze(['admin', 'manager'] as const),
    supportedTemplates: Object.freeze(['AG-03', 'AUT-T03']),
    deterministicOnly: true,
  },
  {
    agentId: 'AG-04_CUSTOMER_INTELLIGENCE',
    version: '1.0',
    displayName: 'Customer Intelligence 360',
    description: 'Phân tích hồ sơ Khách hàng 360, đơn hàng W1, báo giá đã chấp thuận và đề xuất chăm sóc.',
    effectClass: 'R1_PROPOSAL',
    allowedRoles: Object.freeze(['admin', 'manager', 'sales'] as const),
    supportedTemplates: Object.freeze(['AG-04', 'AUT-T03']),
    deterministicOnly: true,
  },
  {
    agentId: 'AG-05_MARKETING_INTELLIGENCE',
    version: '1.0',
    displayName: 'Marketing Intelligence & Optimization',
    description: 'Phân tích hiệu suất quảng cáo theo tiền tệ gốc, cảnh báo mệt mỏi nội dung và đề xuất tối ưu (không tự ghi nền tảng ngoài).',
    effectClass: 'R1_PROPOSAL',
    allowedRoles: Object.freeze(['admin', 'manager'] as const),
    supportedTemplates: Object.freeze(['AG-05', 'AUT-T03']),
    deterministicOnly: true,
  },
  {
    agentId: 'AG-06_SALES_FOLLOWUP_AGENT',
    version: '1.0',
    displayName: 'Sales Daily Brief & Follow-up',
    description: 'Rà soát Lead được phân công cần theo dõi/quá hạn và đề xuất WorkItem chờ duyệt (I-03).',
    effectClass: 'R1_PROPOSAL',
    allowedRoles: Object.freeze(['admin', 'manager', 'sales'] as const),
    supportedTemplates: Object.freeze(['AG-06', 'AUT-T03']),
    deterministicOnly: true,
  },
  {
    agentId: 'AG-07_SERVICE_RETENTION',
    version: '1.0',
    displayName: 'Service & Retention Intelligence',
    description: 'Giám sát phiếu CSKH, khiếu nại mở và tín hiệu rủi ro rời bỏ khách hàng để đề xuất chăm sóc ưu tiên.',
    effectClass: 'R1_PROPOSAL',
    allowedRoles: Object.freeze(['admin', 'manager', 'sales'] as const),
    supportedTemplates: Object.freeze(['AG-07', 'AUT-T03']),
    deterministicOnly: true,
  },
  {
    agentId: 'AG-08_REVENUE_ANALYST',
    version: '1.0',
    displayName: 'Revenue & Reconciliation Analyst',
    description: 'Đối soát doanh thu thực thu xác minh với tổng đơn hàng theo từng tiền tệ gốc và phát hiện sai lệch chứng từ.',
    effectClass: 'R1_PROPOSAL',
    allowedRoles: Object.freeze(['admin', 'manager'] as const),
    supportedTemplates: Object.freeze(['AG-08', 'AUT-T03']),
    deterministicOnly: true,
  },
  {
    agentId: 'AG-09_KNOWLEDGE_STEWARD',
    version: '1.0',
    displayName: 'Knowledge Steward',
    description: 'Kiểm tra tài liệu Kho tri thức bản nháp/sắp hết hạn và phát hành đề xuất phê duyệt.',
    effectClass: 'R1_PROPOSAL',
    allowedRoles: Object.freeze(['admin', 'manager'] as const),
    supportedTemplates: Object.freeze(['AG-09', 'AUT-T03']),
    deterministicOnly: true,
  },
  {
    agentId: 'AG-10_EXECUTIVE_MASTER',
    version: '1.0',
    displayName: 'Executive Master Cross-Domain Agent',
    description: 'Phối hợp song song 5 chuyên gia (Dữ liệu, Marketing, Khách hàng, Sales/CSKH, Vận hành/Doanh thu) để phân tích nguyên nhân gốc và đề xuất kế hoạch KPI.',
    effectClass: 'R1_PROPOSAL',
    allowedRoles: Object.freeze(['admin', 'manager'] as const),
    supportedTemplates: Object.freeze(['AG-10', 'AUT-T03']),
    deterministicOnly: false,
  },
];

export const sanitizeText = (raw: string, maxLen: number, fallback: string): string => {
  const cleaned = raw.replace(CONTROL_CHAR_RE, ' ').replace(/\s+/g, ' ').trim();
  return cleaned.length < 3 ? fallback : cleaned.slice(0, maxLen);
};

export function withExecutionSupport(proposal: AgentActionProposalRecord): AgentActionProposalRecord {
  const support = resolveProposalExecutionSupport(proposal.proposalKind);
  return proposal.executionSupport === support
    ? proposal
    : Object.freeze({ ...proposal, executionSupport: support });
}

export function deriveProposalWorkItemId(proposalId: string): string {
  const d = createHash('sha256').update(`agent_proposal:pilot_work_item:${proposalId}`, 'utf8').digest();
  d[6] = (d[6] & 0x0f) | 0x50;
  d[8] = (d[8] & 0x3f) | 0x80;
  const h = d.subarray(0, 16).toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

export function parsePlainObject(body: unknown, allowedKeys: ReadonlySet<string>): Record<string, unknown> {
  if (body === undefined || body === null) return {};
  if (typeof body !== 'object' || Array.isArray(body)) {
    throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'Request body must be a JSON object');
  }
  const obj = body as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (!allowedKeys.has(key)) throw new DurableAgentRuntimeError('INPUT_INVALID', 400, `Unknown field "${key}"`);
  }
  return obj;
}

export function clampQueryLimit(raw: unknown, fallback: number): number {
  if (raw === undefined || raw === null || raw === '') return fallback;
  const parsed = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(parsed) || parsed < 1) throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'limit must be positive');
  return Math.min(100, Math.floor(parsed));
}

export function requireExpectedVersion(raw: unknown): number {
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 1) {
    throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'expectedVersion must be a positive integer');
  }
  return raw;
}

export function parseAgentRunMeta(
  parsed: Readonly<Record<string, unknown>>,
): { readonly triggerKind: AgentTriggerKind; readonly idempotencyKey?: string } {
  let triggerKind: AgentTriggerKind = 'manual';
  if (parsed.triggerKind !== undefined) {
    if (!VALID_TRIGGERS.has(parsed.triggerKind as AgentTriggerKind)) {
      throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'Invalid triggerKind');
    }
    triggerKind = parsed.triggerKind as AgentTriggerKind;
  }
  if (parsed.idempotencyKey === undefined) return { triggerKind };
  if (typeof parsed.idempotencyKey !== 'string' || !parsed.idempotencyKey.trim() || parsed.idempotencyKey.trim().length > 128) {
    throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'Invalid idempotencyKey');
  }
  return { triggerKind, idempotencyKey: parsed.idempotencyKey.trim() };
}
