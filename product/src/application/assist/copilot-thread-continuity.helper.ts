import type { LeadId } from '../../domain/lead/lead';
import type { AuthContext } from '../../ports/auth';
import type { CopilotThreadTurn } from '../../ports/copilot-thread-store';
import type { GovernedRagSource } from '../../ports/governed-rag';
import type { PilotLoopStore } from '../../ports/pilot-loop.store';
import type { LeadAccessPolicy } from '../../ports/rbac';
import type { NativeCrmService } from '../crm/native-crm.service';
import type { KnowledgeService } from '../knowledge/knowledge.service';
import { canViewPilotLead } from '../pilot/lead-access';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function protectHistoricalTurn(turn: CopilotThreadTurn): CopilotThreadTurn {
  return {
    turnId: turn.turnId,
    turnNumber: turn.turnNumber,
    createdAt: turn.createdAt,
    intent: turn.intent,
    sufficiencyStatus: turn.sufficiencyStatus,
    skillsUsed: turn.skillsUsed,
    routeProvider: turn.routeProvider,
    traceId: null,
    question: 'Câu hỏi được bảo vệ',
    answer: 'Nội dung được bảo vệ. Hãy hỏi lại để kiểm tra quyền truy cập hiện tại.',
    citations: [],
    suggestedActions: [],
  };
}

export function deriveSafeThreadTitle(question: string, intent: CopilotThreadTurn['intent']): string {
  if (intent === 'abstained_policy_violation') return 'Cuộc trò chuyện';
  const cleaned = question.replace(/[\x00-\x1f\x7f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!cleaned) return 'Cuộc trò chuyện';
  return cleaned.length <= 72 ? cleaned : `${cleaned.slice(0, 69).trim()}…`;
}

export interface TurnRevalidationDeps {
  readonly pilotStore: Pick<PilotLoopStore, 'load'>;
  readonly leadAccessPolicy: LeadAccessPolicy;
  readonly nativeCrm?: Pick<NativeCrmService, 'getCustomer'>;
  readonly knowledge?: Partial<Pick<KnowledgeService, 'getDocument'>>;
  readonly governedRagSource?: Pick<GovernedRagSource, 'getDocumentAuthorization'>;
  readonly nowMs: number;
}

function extractKbDocId(sourceId: string): string | null {
  if (UUID_RE.test(sourceId)) return sourceId;
  const m = sourceId.match(/^(?:kb|tool:kb\.search_approved):([0-9a-f-]{36})(?::|$)/i);
  return m?.[1] ?? null;
}

async function isKbCitationStillAuthorized(
  deps: TurnRevalidationDeps,
  auth: AuthContext,
  sourceId: string,
): Promise<boolean> {
  const docId = extractKbDocId(sourceId);
  if (!docId) return false;
  if (deps.governedRagSource) {
    const doc = await deps.governedRagSource.getDocumentAuthorization(auth.workspaceId, docId).catch(() => null);
    if (!doc || doc.isRemoved || doc.excludeFromAiRetrieval) return false;
    if (doc.documentStatus !== 'active' || doc.approvalStatus !== 'approved') return false;
    if (doc.allowedRoles && doc.allowedRoles.length > 0 && !doc.allowedRoles.includes(auth.role)) return false;
    if (doc.effectiveFrom && Date.parse(doc.effectiveFrom) > deps.nowMs) return false;
    if (doc.effectiveUntil && Date.parse(doc.effectiveUntil) <= deps.nowMs) return false;
    return true;
  }
  if (typeof deps.knowledge?.getDocument === 'function') {
    const doc = await deps.knowledge.getDocument(auth, docId).catch(() => null);
    if (!doc || doc.status !== 'active' || doc.approvalStatus !== 'approved') return false;
    if (doc.excludeFromAiRetrieval) return false;
    if (doc.allowedRoles && doc.allowedRoles.length > 0 && !doc.allowedRoles.includes(auth.role)) return false;
    if (doc.effectiveFrom && Date.parse(doc.effectiveFrom) > deps.nowMs) return false;
    if (doc.effectiveUntil && Date.parse(doc.effectiveUntil) <= deps.nowMs) return false;
    return true;
  }
  // Fail-closed when a KB citation cannot be revalidated against any live authorization store.
  return false;
}

/**
 * Wave J Section 6 — Governed Per-Turn History Revalidation (I-09).
 *
 * Allows the authenticated thread owner to read their real conversation history across
 * reloads and process restarts while dynamically redacting any turn whose referenced
 * Lead, Customer, or Knowledge citation is no longer authorized.
 */
export async function revalidateHistoricalTurn(
  deps: TurnRevalidationDeps,
  auth: AuthContext,
  turn: CopilotThreadTurn,
): Promise<CopilotThreadTurn> {
  if (turn.intent === 'abstained_emergency_pause' || turn.intent === 'abstained_policy_violation') {
    return turn;
  }
  if (turn.intent === 'customer_summary' && auth.role === 'viewer') {
    return protectHistoricalTurn(turn);
  }
  if (turn.resolvedEntityRef) {
    if (turn.resolvedEntityRef.entityType === 'lead') {
      const state = await deps.pilotStore.load(turn.resolvedEntityRef.entityId as LeadId);
      if (!state || state.lead.workspaceId !== auth.workspaceId || !canViewPilotLead(auth, state, deps.leadAccessPolicy)) {
        return protectHistoricalTurn(turn);
      }
    } else if (turn.resolvedEntityRef.entityType === 'customer') {
      if (!deps.nativeCrm) return protectHistoricalTurn(turn);
      try {
        await deps.nativeCrm.getCustomer(auth, turn.resolvedEntityRef.entityId);
      } catch {
        return protectHistoricalTurn(turn);
      }
    }
  }
  for (const cite of turn.citations ?? []) {
    if (cite.href === '/knowledge' || cite.sourceId.startsWith('kb:') || cite.sourceId.startsWith('tool:kb.search_approved:') || UUID_RE.test(cite.sourceId)) {
      const ok = await isKbCitationStillAuthorized(deps, auth, cite.sourceId);
      if (!ok) return protectHistoricalTurn(turn);
    }
  }
  return turn;
}
