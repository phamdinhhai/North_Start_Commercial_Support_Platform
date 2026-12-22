import { randomUUID } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';

export interface QualificationSqlExecutor {
  query<T extends Record<string, unknown> = Record<string, unknown>>(sql: string, params?: readonly unknown[]): Promise<{ readonly rows: readonly T[] }>;
}

export interface QualificationDbPort extends QualificationSqlExecutor {
  withTransaction<T>(fn: (tx: QualificationSqlExecutor) => Promise<T>): Promise<T>;
}

export interface ConversationQualificationEvidenceRef {
  readonly receiptId: string;
  readonly observedAt: string;
  readonly speaker: string;
  readonly excerpt: string;
}

export interface ConversationQualificationProposalResult {
  readonly proposalId: string;
  readonly candidateId: string;
  readonly createdNewCandidate: boolean;
  readonly draftOnly: true;
  readonly autoSendForbidden: true;
  readonly commercialStateMutated: false;
  readonly conversationId: string;
  readonly connectionId: string;
  readonly pageId: string;
  readonly customerId: string | null;
  readonly intentClass: 'sales_inquiry' | 'support' | 'order_follow_up' | 'repeat_inquiry' | 'spam' | 'unknown';
  readonly proposedStage: 'Qualified' | 'Inquiry' | 'Support' | 'Needs Clarification';
  readonly productInterest: string | null;
  readonly confidence: number;
  readonly confidenceBand: 'high' | 'medium' | 'low';
  readonly purchaseIntentSignals: readonly string[];
  readonly serviceComplaintSignals: readonly string[];
  readonly unresolvedQuestions: readonly string[];
  readonly missingRequiredFields: readonly string[];
  readonly duplicateLeadIds: readonly string[];
  readonly evidenceRefs: readonly ConversationQualificationEvidenceRef[];
  readonly recommendedHumanAction: 'confirm_new_lead' | 'link_existing_lead' | 'open_service_case' | 'collect_missing_info';
  readonly applicablePolicyNote: string;
}

export class ConversationQualificationError extends Error {
  constructor(readonly code: string, readonly status: number, message?: string) {
    super(message ?? code);
  }
}

function foldVi(text: string): string {
  return text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase();
}

/**
 * Governed Conversation Intelligence -> AI Qualification Proposal Service (Sec 8 / I-01 / I-03 / I-06 / I-08).
 *
 * Reads authorized conversation receipts & customer context, extracts evidence-grounded commercial signals,
 * detects duplicate Leads, and creates a durable draft-only `agent_action_proposal` + idempotent
 * `commercial_qualification_candidate`. NEVER auto-creates a Lead without human review.
 */
export class ConversationQualificationProposalService {
  constructor(private readonly db: QualificationDbPort) {}

  async proposeFromConversation(
    actor: AuthContext | null,
    input: { readonly conversationId: string; readonly connectionId?: string | null },
  ): Promise<ConversationQualificationProposalResult> {
    if (!actor?.workspaceId || !actor.userId) throw new ConversationQualificationError('UNAUTHORIZED', 401);
    if (actor.isDemo || actor.role === 'viewer') throw new ConversationQualificationError('FORBIDDEN', 403);
    const conversationId = String(input?.conversationId ?? '').trim();
    if (!conversationId || conversationId.length > 256) throw new ConversationQualificationError('INPUT_INVALID', 400);

    // 1. Load conversation head with workspace isolation & optional sales assignee RBAC check (I-09)
    const headRes = await this.db.query<{
      connection_id: string; page_id: string; conversation_id: string; display_name: string | null;
      pancake_page_customer_id: string | null; assignee_user_ids: string[] | null;
      ad_ids: string[] | null; last_activity_at: Date | string | null;
    }>(
      `SELECT connection_id::text, page_id, conversation_id, display_name,
              pancake_page_customer_id, assignee_user_ids, ad_ids, last_activity_at
         FROM conversation_head_projection
        WHERE workspace_id = $1 AND conversation_id = $2
          AND ($3::text IS NULL OR connection_id::text = $3)
        ORDER BY last_activity_at DESC NULLS LAST LIMIT 1`,
      [actor.workspaceId, conversationId, input.connectionId ?? null],
    );
    const head = headRes.rows[0];
    if (!head) throw new ConversationQualificationError('CONVERSATION_NOT_FOUND', 404);

    if (actor.role === 'sales') {
      const assignees = Array.isArray(head.assignee_user_ids) ? head.assignee_user_ids : [];
      if (!assignees.includes(actor.userId)) {
        // I-09 fail-closed: unassigned leadless conversations require explicit active page assignment for sales
        const pageAccess = head.page_id
          ? await this.db.query<{ allowed: number }>(
              `SELECT 1 AS allowed FROM workspace_resource_assignment
                WHERE workspace_id = $1 AND user_id = $2 AND resource_kind = 'page'
                  AND resource_id = $3 AND active = TRUE LIMIT 1`,
              [actor.workspaceId, actor.userId, head.page_id],
            )
          : { rows: [] };
        if (pageAccess.rows.length === 0) {
          throw new ConversationQualificationError('FORBIDDEN', 403, 'Conversation is not assigned to this staff member');
        }
      }
    }

    // 2. Load chronological source receipts (evidence-grounded messages)
    const receiptRes = await this.db.query<{
      id: string; created_at: Date | string; observation: Record<string, unknown> | null;
    }>(
      `SELECT id::text, created_at, observation
         FROM source_receipt
        WHERE workspace_id = $1 AND connection_id = $2::uuid AND conversation_id = $3
        ORDER BY created_at ASC LIMIT 40`,
      [actor.workspaceId, head.connection_id, conversationId],
    );

    const evidenceRefs: ConversationQualificationEvidenceRef[] = [];
    const purchaseIntentSignals: string[] = [];
    const serviceComplaintSignals: string[] = [];
    const unresolvedQuestions: string[] = [];
    let productInterest: string | null = null;
    let hasPhoneInText = false;

    for (const r of receiptRes.rows) {
      const obs = r.observation ?? {};
      const rawText = String(obs.text ?? obs.message ?? obs.utterance ?? obs.snippet ?? '').replace(/[\x00-\x1f\x7f]/g, ' ').trim();
      if (!rawText) continue;
      const speaker = String(obs.speaker ?? obs.senderRole ?? obs.direction ?? 'customer');
      const observedAt = r.created_at instanceof Date ? r.created_at.toISOString() : new Date(r.created_at).toISOString();
      const folded = foldVi(rawText);

      const courseMatch = rawText.match(/\b((?:JLPT[\s-]?N[1-5]|IELTS[\s-]?\d(?:\.\d)?|TOEIC[\s-]?\d+|Kaiwa|Tokutei\s+Gino|N[1-5]))\b/i);
      if (courseMatch?.[1] && !productInterest) productInterest = courseMatch[1].replace(/\s+/g, ' ').trim();
      if (/\b0\d{9}\b|\+84\d{9}\b/.test(rawText)) hasPhoneInText = true;

      let matched = false;
      if (/(hoc\s*phi|bao\s*nhieu|dang\s*ky|tu\s*van|lo\s*trinh|khai\s*giang|mua|chot|gia\s*khoa|tra\s*gop)/i.test(folded)) {
        purchaseIntentSignals.push(rawText.slice(0, 140));
        matched = true;
      }
      if (/(khieu\s*nai|loi|khong\s*vao\s*duoc|hoan\s*tien|huy\s*khoa|buc\s*xuc|cham\s*tra\s*loi)/i.test(folded)) {
        serviceComplaintSignals.push(rawText.slice(0, 140));
        matched = true;
      }
      if (rawText.includes('?') || /(co\s+duoc\s+khong|khi\s+nao|may\s+gio|bao\s+lau)/i.test(folded)) {
        unresolvedQuestions.push(rawText.slice(0, 140));
        matched = true;
      }
      if (matched && evidenceRefs.length < 8) {
        evidenceRefs.push(Object.freeze({ receiptId: r.id, observedAt, speaker, excerpt: rawText.slice(0, 180) }));
      }
    }

    // 3. Resolve canonical CRM customer (page-scoped deterministic identity) & detect duplicate Leads
    let customerId: string | null = null;
    if (head.pancake_page_customer_id) {
      const custRes = await this.db.query<{ id: string }>(
        `SELECT id::text FROM crm_customer
          WHERE workspace_id = $1
            AND custom_fields->>'pancakePageId' = $2
            AND custom_fields->>'pancakePageCustomerId' = $3
          LIMIT 1`,
        [actor.workspaceId, head.page_id, head.pancake_page_customer_id],
      );
      customerId = custRes.rows[0]?.id ?? null;
    }

    const dupLeadRes = await this.db.query<{ lead_id: string }>(
      `SELECT DISTINCT lead_id::text AS lead_id FROM (
         SELECT lead_id FROM crm_lead_extension WHERE workspace_id = $1 AND conversation_id = $2
         UNION
         SELECT lead_id FROM crm_customer_lead_link WHERE workspace_id = $1 AND $3::uuid IS NOT NULL AND customer_id = $3::uuid
       ) t WHERE lead_id IS NOT NULL`,
      [actor.workspaceId, conversationId, customerId],
    );
    const duplicateLeadIds = dupLeadRes.rows.map((r) => r.lead_id);

    const missingRequiredFields: string[] = [];
    if (!hasPhoneInText) missingRequiredFields.push('phone_or_contact_confirmation');
    if (!productInterest) missingRequiredFields.push('product_or_course_interest');
    if (evidenceRefs.length === 0) missingRequiredFields.push('explicit_customer_utterance_evidence');

    const intentClass: ConversationQualificationProposalResult['intentClass'] =
      serviceComplaintSignals.length > 0 && purchaseIntentSignals.length === 0
        ? 'support'
        : duplicateLeadIds.length > 0 && purchaseIntentSignals.length > 0
          ? 'repeat_inquiry'
          : purchaseIntentSignals.length > 0
            ? 'sales_inquiry'
            : evidenceRefs.length > 0
              ? 'order_follow_up'
              : 'unknown';

    const rawConfidence = Math.min(0.95, 0.25 + (purchaseIntentSignals.length > 0 ? 0.35 : 0) + (productInterest ? 0.2 : 0) + (hasPhoneInText ? 0.1 : 0));
    const confidence = Number(rawConfidence.toFixed(3));
    const confidenceBand: 'high' | 'medium' | 'low' = confidence >= 0.75 ? 'high' : confidence >= 0.5 ? 'medium' : 'low';

    const recommendedHumanAction: ConversationQualificationProposalResult['recommendedHumanAction'] =
      duplicateLeadIds.length > 0
        ? 'link_existing_lead'
        : intentClass === 'support'
          ? 'open_service_case'
          : purchaseIntentSignals.length > 0
            ? 'confirm_new_lead'
            : 'collect_missing_info';

    const sourceObservedAt = head.last_activity_at
      ? (head.last_activity_at instanceof Date ? head.last_activity_at.toISOString() : new Date(head.last_activity_at).toISOString())
      : new Date().toISOString();

    // 4. Persist draft-only agent_run + agent_action_proposal + idempotent commercial_qualification_candidate (NEVER auto-creates Lead!)
    return this.db.withTransaction(async (tx) => {
      const runId = randomUUID();
      await tx.query(
        `INSERT INTO agent_run (
           id, workspace_id, agent_id, agent_version, trigger_kind, status, generation_mode,
           actor_user_id, actor_role, input_summary, output_json, tools_invoked, step_count, budget_tokens_max, timeout_ms, completed_at
         ) VALUES ($1::uuid, $2, 'AG-06_SALES_FOLLOWUP_AGENT', '1.0', 'manual', 'completed', 'DETERMINISTIC_RULES',
           $3, $4, $5::jsonb, $6::jsonb, ARRAY['inbox.read_conversation_summary'], 1, 0, 10000, now())`,
        [
          runId, actor.workspaceId, actor.userId, actor.role,
          JSON.stringify({ conversationId, connectionId: head.connection_id }),
          JSON.stringify({ intentClass, productInterest, confidence, duplicateLeadIds }),
        ],
      );

      const proposalId = randomUUID();
      const idemKey = `qual-proposal:${head.connection_id}:${conversationId}`;
      const propRes = await tx.query<{ id: string }>(
        `INSERT INTO agent_action_proposal (
           id, workspace_id, run_id, agent_id, template_id, proposal_kind, target_entity_type,
           target_entity_id, title, rationale, payload_json, idempotency_key, status, version, created_by
         ) VALUES (
           $1::uuid, $2, $3::uuid, 'AG-06_SALES_FOLLOWUP_AGENT', 'AG-06', 'qualification_candidate', 'conversation',
           $4, $5, $6, $7::jsonb, $8, 'pending_review', 1, $9
         ) ON CONFLICT (workspace_id, idempotency_key) DO UPDATE SET updated_at = now()
         RETURNING id::text`,
        [
          proposalId, actor.workspaceId, runId, conversationId,
          `Đề xuất sơ loại hội thoại: ${head.display_name ?? conversationId.slice(0, 12)}`,
          `Phân tích ${evidenceRefs.length} bằng chứng hội thoại (ý định: ${intentClass}, độ tin cậy: ${confidenceBand}). Chỉ nháp — cần nhân sự duyệt trước khi tạo Lead (I-03).`,
          JSON.stringify({ conversationId, connectionId: head.connection_id, pageId: head.page_id, customerId, intentClass, productInterest, confidence, missingRequiredFields, duplicateLeadIds, recommendedHumanAction }),
          idemKey, actor.userId,
        ],
      );
      const effectiveProposalId = propRes.rows[0]!.id;

      const proposedStage: ConversationQualificationProposalResult['proposedStage'] =
        intentClass === 'support'
          ? 'Support'
          : intentClass === 'sales_inquiry' && missingRequiredFields.length === 0
            ? 'Qualified'
            : intentClass === 'sales_inquiry' || intentClass === 'repeat_inquiry' || intentClass === 'order_follow_up'
              ? 'Inquiry'
              : 'Needs Clarification';

      const existingCand = await tx.query<{ id: string }>(
        `SELECT id::text FROM commercial_qualification_candidate
          WHERE workspace_id = $1 AND source_kind = 'conversation' AND source_ref = $2
            AND status IN ('pending_review', 'returned_for_info', 'deferred_revisit')
          LIMIT 1`,
        [actor.workspaceId, conversationId],
      );
      let candidateId: string;
      let createdNewCandidate = false;
      if (existingCand.rows[0]) {
        candidateId = existingCand.rows[0].id;
      } else {
        candidateId = randomUUID();
        createdNewCandidate = true;
        await tx.query(
          `INSERT INTO commercial_qualification_candidate (
             id, workspace_id, source_kind, source_ref, customer_id, intent_class, product_code,
             missing_required_fields, evidence_refs, status, confidence, proposal_id,
             source_connection_id, source_page_id, source_observed_at, extracted_fields, assigned_to
           ) VALUES (
             $1::uuid, $2, 'conversation', $3, $4::uuid, $5, $6,
             $7::jsonb, $8::jsonb, 'pending_review', $9, $10::uuid,
             $11::uuid, $12, $13::timestamptz, $14::jsonb, $15
           )`,
          [
            candidateId, actor.workspaceId, conversationId, customerId, intentClass, productInterest,
            JSON.stringify(missingRequiredFields), JSON.stringify(evidenceRefs.map((e) => e.receiptId)),
            confidence, effectiveProposalId, head.connection_id, head.page_id, sourceObservedAt,
            JSON.stringify({
              proposedStage, purchaseIntentSignals, serviceComplaintSignals, unresolvedQuestions,
              duplicateLeadIds, adIds: head.ad_ids ?? [], evidenceExcerpts: evidenceRefs,
            }),
            actor.userId,
          ],
        );
      }

      return Object.freeze({
        proposalId: effectiveProposalId,
        candidateId,
        createdNewCandidate,
        draftOnly: true as const,
        autoSendForbidden: true as const,
        commercialStateMutated: false as const,
        conversationId,
        connectionId: head.connection_id,
        pageId: head.page_id,
        customerId,
        intentClass,
        proposedStage,
        productInterest,
        confidence,
        confidenceBand,
        purchaseIntentSignals: Object.freeze(purchaseIntentSignals),
        serviceComplaintSignals: Object.freeze(serviceComplaintSignals),
        unresolvedQuestions: Object.freeze(unresolvedQuestions),
        missingRequiredFields: Object.freeze(missingRequiredFields),
        duplicateLeadIds: Object.freeze(duplicateLeadIds),
        evidenceRefs: Object.freeze(evidenceRefs),
        recommendedHumanAction,
        applicablePolicyNote: 'I-01/I-03: Hội thoại không tự động sinh Lead; nhân sự có thẩm quyền phải rà soát bằng chứng và quyết định tạo Lead mới, gắn Lead hiện có hoặc từ chối.',
      });
    });
  }
}
