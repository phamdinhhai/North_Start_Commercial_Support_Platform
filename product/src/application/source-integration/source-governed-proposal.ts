import type { AuthContext } from '../../ports/auth';
import type { SourceObservation, SourceReceipt } from '../../ports/source-observation';
import type { ActionProposal, ActionPrincipal } from '../../domain/governed-action/governed-action.types';
import type { GovernedActionService } from '../governed-action/governed-action.service';
import { SourceIntegrationError } from '../../ports/source-observation';
import { SourceIntegrationService } from './source-integration.service';

/**
 * WP-EXT-01: one bounded synthetic observation can become a governed draft only.
 * There is deliberately no execute call here. The proposal remains subject to the
 * normal GovernedAction policy, approval, kill switch and readback gates.
 */
export interface SourceGovernedProposalCommand {
  readonly requestKey: string;
  readonly observation: SourceObservation;
  readonly tagRef: string;
  readonly rationale: string;
}

export type SourceGovernedProposalResult =
  | { readonly status: 'PROPOSED'; readonly receipt: SourceReceipt; readonly proposal: ActionProposal }
  | { readonly status: 'UNKNOWN'; readonly receipt: SourceReceipt; readonly reason: 'NATIVE_CONVERSATION_ID_UNKNOWN' };

export class SourceGovernedProposalService {
  constructor(
    private readonly source: SourceIntegrationService,
    private readonly actions: GovernedActionService,
  ) {}

  async proposeTag(ctx: AuthContext, connectionId: string, command: SourceGovernedProposalCommand): Promise<SourceGovernedProposalResult> {
    if (!command || Object.keys(command).sort().join() !== 'observation,rationale,requestKey,tagRef' ||
        !text(command.requestKey, 128) || !text(command.tagRef, 128) || !text(command.rationale, 2000)) {
      throw new SourceIntegrationError('INPUT_INVALID', 400);
    }
    // Intake is the only source of the evidence pointer; caller-supplied receipts are not trusted.
    const receipt = await this.source.intake(ctx, connectionId, command.observation, { claimResponsibility: false });
    const conversationId = command.observation.native.conversationId;
    if (conversationId === null) return { status: 'UNKNOWN', receipt, reason: 'NATIVE_CONVERSATION_ID_UNKNOWN' };

    const principal: ActionPrincipal = { id: ctx.userId, workspaceId: ctx.workspaceId };
    const proposal = await this.actions.propose(principal, {
      requestKey: command.requestKey,
      capabilityId: 'pancake.conversation.tag.update',
      target: {
        provider: 'pancake',
        accountId: command.observation.accountId,
        resourceType: 'conversation',
        resourceId: conversationId,
      },
      arguments: { tagRef: command.tagRef, operation: 'ADD' },
      rationale: command.rationale,
      evidenceRefs: [`source-receipt:${receipt.receiptId}`],
    });
    return { status: 'PROPOSED', receipt, proposal };
  }
}

function text(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= max && !/[\x00-\x1f\x7f]/.test(value);
}
