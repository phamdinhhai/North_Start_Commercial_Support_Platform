import type { AuthContext } from './auth';

export const WORKFORCE_GOVERNANCE_STORE = Symbol('WORKFORCE_GOVERNANCE_STORE');

export interface AgentScheduleStateView {
  readonly workspaceId: string;
  readonly agentId: string;
  readonly paused: boolean;
  readonly scheduleCron: string | null;
  readonly updatedBy: string;
  readonly updatedAt: string;
}

export interface EditedProposalIntegrityResult {
  readonly proposalId: string;
  readonly status: string;
  readonly version: number;
  readonly payloadSha256: string;
  readonly approvalInvalidated: boolean;
}

export interface DispatchedProposalReceiptResult {
  readonly proposalId: string;
  readonly proposalKind: string;
  readonly status: 'executed';
  readonly version: number;
  readonly idempotentReplay: boolean;
  readonly payloadSha256: string;
  readonly receipt: Readonly<Record<string, unknown>>;
}

export interface WorkforceGovernanceStorePort {
  listAgentSchedules(workspaceId: string): Promise<readonly AgentScheduleStateView[]>;
  upsertAgentSchedule(
    actor: AuthContext,
    agentId: string,
    input: { readonly paused: boolean; readonly scheduleCron?: string | null },
  ): Promise<AgentScheduleStateView>;
  isAgentPaused(workspaceId: string, agentId: string): Promise<boolean>;
  editProposalAndInvalidateApproval(
    actor: AuthContext,
    proposalId: string,
    input: {
      readonly expectedVersion: number;
      readonly title?: string;
      readonly rationale?: string;
      readonly payloadJson?: Readonly<Record<string, unknown>>;
      readonly expiresAt?: string | null;
    },
  ): Promise<EditedProposalIntegrityResult>;
  sealApprovedPayloadHash(
    workspaceId: string,
    proposalId: string,
    expiresAt?: string | null,
  ): Promise<{ readonly payloadSha256: string }>;
  dispatchGovernedProposal(
    actor: AuthContext,
    proposalId: string,
    input: {
      readonly expectedVersion: number;
      readonly idempotencyKey: string;
      readonly killSwitchActive: boolean;
    },
  ): Promise<DispatchedProposalReceiptResult>;
}
