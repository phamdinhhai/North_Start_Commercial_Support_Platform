import { createHash } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import type { SourceObservation, SourceReceipt } from '../../ports/source-observation';
import type { ActionProposal, ActionPrincipal } from '../../domain/governed-action/governed-action.types';
import type { GovernedActionService } from '../governed-action/governed-action.service';
import { SourceIntegrationError } from '../../ports/source-observation';
import type { SourceIntegrationService } from './source-integration.service';
import { validateSourceObservation } from './validation';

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
  | { readonly status: 'UNKNOWN'; readonly receipt: SourceReceipt; readonly reason:
    'NATIVE_CONVERSATION_ID_UNKNOWN' | 'SOURCE_TARGET_NOT_CURRENT' | 'SOURCE_RECEIPT_QUARANTINED' };

export class SourceGovernedProposalService {
  constructor(
    private readonly source: SourceIntegrationService,
    private readonly actions: Pick<GovernedActionService, 'propose'>,
    private readonly authorizeFixtureTarget?: (ctx: AuthContext, connectionId: string, observation: SourceObservation, tagRef: string) => Promise<void>,
  ) {}

  async proposeTag(ctx: AuthContext, connectionId: string, command: SourceGovernedProposalCommand): Promise<SourceGovernedProposalResult> {
    if (!command || Object.keys(command).sort().join() !== 'observation,rationale,requestKey,tagRef' ||
        !text(command.requestKey, 128) || !text(command.tagRef, 128) || !text(command.rationale, 2000)) {
      throw new SourceIntegrationError('INPUT_INVALID', 400);
    }
    const observation = validateSourceObservation(command.observation);
    if (observation.provider !== 'pancake' || observation.native.system !== 'pancake' ||
        observation.native.pageId !== observation.accountId) {
      throw new SourceIntegrationError('SOURCE_SCOPE_MISMATCH', 403);
    }
    await this.authorizeFixtureTarget?.(ctx, connectionId, observation, command.tagRef);
    // Intake owns receipt creation and checks whether a retry's observation matches that receipt.
    const receipt = await this.source.intake(ctx, connectionId, observation, { claimResponsibility: false });
    const conversationId = observation.native.conversationId;
    if (conversationId === null) return { status: 'UNKNOWN', receipt, reason: 'NATIVE_CONVERSATION_ID_UNKNOWN' };
    if (observation.lifecycle !== 'upsert-observed') return { status: 'UNKNOWN', receipt, reason: 'SOURCE_TARGET_NOT_CURRENT' };
    if (receipt.quarantineReason !== null || receipt.envelopeId === null) {
      return { status: 'UNKNOWN', receipt, reason: 'SOURCE_RECEIPT_QUARANTINED' };
    }

    const current = await this.source.connection(ctx, connectionId);
    if (current.status !== 'active') throw new SourceIntegrationError('CONNECTION_REVOKED', 403);
    if (current.provider !== observation.provider || current.route !== observation.route || current.pageId !== observation.accountId) {
      throw new SourceIntegrationError('SOURCE_SCOPE_MISMATCH', 403);
    }

    const principal: ActionPrincipal = { id: ctx.userId, workspaceId: ctx.workspaceId };
    const key = createHash('sha256').update(JSON.stringify([principal.id, connectionId, command.requestKey])).digest('hex');
    const proposal = await this.actions.propose(principal, {
      requestKey: `source-tag:${key}`,
      capabilityId: 'pancake.conversation.tag.update',
      target: {
        provider: 'pancake',
        accountId: observation.accountId,
        resourceType: 'conversation',
        resourceId: conversationId,
      },
      arguments: { tagRef: command.tagRef, operation: 'ADD' },
      rationale: command.rationale,
      evidenceRefs: [`source-envelope:${receipt.envelopeId}`],
    });
    if (proposal.rationale !== command.rationale) throw new SourceIntegrationError('REQUEST_KEY_CONFLICT', 409);
    return { status: 'PROPOSED', receipt, proposal };
  }
}

function text(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= max && !/[\x00-\x1f\x7f]/.test(value);
}
