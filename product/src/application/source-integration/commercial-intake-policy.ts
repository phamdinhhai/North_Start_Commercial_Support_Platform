/**
 * §7 Explicit Commercial Intake Semantics Policy.
 *
 * Replaces both naive per-message Lead creation AND any permanent "1 conversation = 1 Lead"
 * assumption with explicit commercial semantics supporting:
 * 1. Missing identity / conversation ID quarantine
 * 2. Customer service / non-commercial interactions (conversation retained WITHOUT creating a Lead)
 * 3. Existing customer conversations (attached to Customer timeline without spurious Lead)
 * 4. Existing open commercial opportunities (aligned to existing Lead, preserving WorkItems/Deals)
 * 5. Legitimate new opportunities (new Lead seeded on explicit commercial trigger or post-close re-inquiry)
 * 6. Ambiguous identity held for human review (I-01 Customer != Lead, I-06 no auto-merge)
 */

export type CommercialIntakeAction =
  | 'quarantine_missing_identity'
  | 'retain_conversation_only'
  | 'attach_customer_timeline_only'
  | 'align_existing_lead'
  | 'create_new_lead'
  | 'hold_for_manual_review';

export interface CommercialIntakeContext {
  readonly workspaceId: string;
  readonly nativeSystem: string | null;
  readonly pageId: string | null;
  readonly conversationId: string | null;
  readonly messageId: string | null;
  readonly interactionCategory: 'sales_inquiry' | 'customer_service' | 'support_ticket' | 'order_follow_up' | 'unknown';
  readonly hasExplicitCommercialTrigger: boolean;
  readonly existingOpenLeadId: string | null;
  readonly existingClosedLeadIds: readonly string[];
  readonly existingCustomerId: string | null;
  readonly hasAmbiguousDuplicateCandidates: boolean;
  /** Default false: prevents Lead creation based solely on raw message arrival! */
  readonly allowAutoSeedWithoutCommercialTrigger?: boolean;
}

export interface CommercialIntakeDecision {
  readonly action: CommercialIntakeAction;
  readonly targetLeadId: string | null;
  readonly targetCustomerId: string | null;
  readonly createsNewLead: boolean;
  readonly preservesExistingRelationships: true;
  readonly reason: string;
}

export function evaluateCommercialIntakePolicy(ctx: CommercialIntakeContext): CommercialIntakeDecision {
  // 1. Missing identity or conversation ID -> quarantine without creating any Lead.
  if (!ctx.nativeSystem || !ctx.pageId || !ctx.messageId || !ctx.conversationId) {
    return Object.freeze({
      action: 'quarantine_missing_identity',
      targetLeadId: null,
      targetCustomerId: null,
      createsNewLead: false,
      preservesExistingRelationships: true as const,
      reason: 'Missing native system, pageId, conversationId, or messageId; quarantined without Lead creation.',
    });
  }

  // 2. Active open opportunity on this conversation -> align to existing Lead (preserves Deals & WorkItems).
  if (ctx.existingOpenLeadId) {
    return Object.freeze({
      action: 'align_existing_lead',
      targetLeadId: ctx.existingOpenLeadId,
      targetCustomerId: ctx.existingCustomerId,
      createsNewLead: false,
      preservesExistingRelationships: true as const,
      reason: 'Conversation already has an active open commercial Lead; aligned without duplicating Lead or altering WorkItems.',
    });
  }

  // 3. Pure customer service / support / post-order follow-up -> NEVER fabricate a commercial Lead!
  if (
    ctx.interactionCategory === 'customer_service' ||
    ctx.interactionCategory === 'support_ticket' ||
    ctx.interactionCategory === 'order_follow_up'
  ) {
    return Object.freeze({
      action: ctx.existingCustomerId ? 'attach_customer_timeline_only' : 'retain_conversation_only',
      targetLeadId: null,
      targetCustomerId: ctx.existingCustomerId,
      createsNewLead: false,
      preservesExistingRelationships: true as const,
      reason: `Non-commercial ${ctx.interactionCategory} interaction retained without creating a commercial Lead.`,
    });
  }

  // 4. Existing customer with no explicit new buying trigger -> attach to Customer timeline only (I-01).
  if (ctx.existingCustomerId && !ctx.hasExplicitCommercialTrigger) {
    return Object.freeze({
      action: 'attach_customer_timeline_only',
      targetLeadId: null,
      targetCustomerId: ctx.existingCustomerId,
      createsNewLead: false,
      preservesExistingRelationships: true as const,
      reason: 'Existing customer interaction without explicit new commercial opportunity trigger; retained on Customer timeline.',
    });
  }

  // 5. Ambiguous identity candidates with no confirmed link -> hold for human review (I-06).
  if (ctx.hasAmbiguousDuplicateCandidates && !ctx.hasExplicitCommercialTrigger) {
    return Object.freeze({
      action: 'hold_for_manual_review',
      targetLeadId: null,
      targetCustomerId: null,
      createsNewLead: false,
      preservesExistingRelationships: true as const,
      reason: 'Ambiguous duplicate identity candidates require human review before commercial Lead creation (I-06).',
    });
  }

  // 6. Legitimate new opportunity (explicit commercial trigger OR post-closed-deal re-inquiry with buying signal).
  if (ctx.hasExplicitCommercialTrigger || ctx.allowAutoSeedWithoutCommercialTrigger === true) {
    const isRepeatOpportunity = ctx.existingClosedLeadIds.length > 0;
    return Object.freeze({
      action: 'create_new_lead',
      targetLeadId: null,
      targetCustomerId: ctx.existingCustomerId,
      createsNewLead: true,
      preservesExistingRelationships: true as const,
      reason: isRepeatOpportunity
        ? 'Previous opportunity closed; explicit new commercial inquiry qualifies for a distinct new Lead.'
        : 'Explicit commercial intake trigger qualifies for a new Lead.',
    });
  }

  // 7. Default fail-safe: raw message arrival alone does NOT auto-create a commercial Lead!
  return Object.freeze({
    action: 'retain_conversation_only',
    targetLeadId: null,
    targetCustomerId: ctx.existingCustomerId,
    createsNewLead: false,
    preservesExistingRelationships: true as const,
    reason: 'Raw message arrival without explicit commercial trigger retained as conversation without auto-seeding a Lead.',
  });
}
