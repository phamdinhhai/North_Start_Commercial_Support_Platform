/**
 * §7 / AG-02 Explicit Commercial Intake Semantics Policy (pure port module).
 *
 * Replaces naive per-message Lead seeding and permanent "1 conversation = 1 Lead"
 * assumptions with explicit commercial semantics supporting:
 * 1. Missing identity / conversation ID quarantine
 * 2. Customer service / support / post-order interactions (retained WITHOUT creating a Lead)
 * 3. Existing customer conversations (attached to Customer timeline without spurious Lead)
 * 4. Existing open commercial opportunities (aligned to existing Lead, preserving WorkItems/Deals)
 * 5. Legitimate new opportunities (new Lead seeded on explicit trigger or post-close re-inquiry)
 * 6. Ambiguous identity held for human review (I-01 Customer != Lead, I-06 no auto-merge)
 */

export type CommercialIntakeAction =
  | 'quarantine_missing_identity'
  | 'retain_conversation_only'
  | 'attach_customer_timeline_only'
  | 'align_existing_lead'
  | 'create_new_lead'
  | 'hold_for_manual_review';

export type CommercialInteractionCategory =
  | 'sales_inquiry'
  | 'customer_service'
  | 'support_ticket'
  | 'order_follow_up'
  | 'unknown';

export interface CommercialIntakeContext {
  readonly workspaceId: string;
  readonly nativeSystem: string | null;
  readonly pageId: string | null;
  readonly conversationId: string | null;
  readonly messageId: string | null;
  readonly interactionCategory: CommercialInteractionCategory;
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
  return Object.freeze({
    action: 'retain_conversation_only',
    targetLeadId: null,
    targetCustomerId: ctx.existingCustomerId,
    createsNewLead: false,
    preservesExistingRelationships: true as const,
    reason: 'Raw message arrival without explicit commercial trigger retained as conversation without auto-seeding a Lead.',
  });
}
