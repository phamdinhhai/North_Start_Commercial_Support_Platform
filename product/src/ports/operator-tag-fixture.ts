import type { ActionPrincipal, ActionProposal, TargetResource } from '../domain/governed-action/governed-action.types';
import type { AuthContext } from './auth';

export const OPERATOR_TAG_FIXTURE = Symbol('OPERATOR_TAG_FIXTURE');

export interface OperatorTagFixtureTarget {
  readonly connectionId: string;
  readonly target: TargetResource;
  readonly tagRef: string;
  readonly capabilityId: string;
}

export interface OperatorTagFixtureCommands {
  discover(ctx: AuthContext): Promise<readonly OperatorTagFixtureTarget[]>;
  get(ctx: AuthContext, connectionId: string, proposalId: string): Promise<{ proposal: ActionProposal; active: boolean }>;
  preview(principal: ActionPrincipal, proposalId: string): Promise<ActionProposal>;
  authorize(principal: ActionPrincipal, proposalId: string, approval: {
    reviewedArgumentDigest: string; reviewedPreviewDigest: string; reason: string;
  }): Promise<ActionProposal>;
  execute(principal: ActionPrincipal, proposalId: string): Promise<ActionProposal>;
  verify(principal: ActionPrincipal, proposalId: string): Promise<ActionProposal>;
}
