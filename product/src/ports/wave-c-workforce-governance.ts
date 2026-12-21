import type { AuthContext } from './auth';

export const WORKFORCE_GOVERNANCE_STORE = Symbol('WORKFORCE_GOVERNANCE_STORE');

export interface AgentScheduleStateView {
  readonly workspaceId: string;
  readonly agentId: string;
  readonly paused: boolean;
  readonly scheduleCron: string | null;
  readonly ownerUserId?: string | null;
  readonly allowedToolIds?: readonly string[];
  readonly scopeFilterJson?: Readonly<Record<string, unknown>>;
  readonly dailyBudgetMicroUsd?: number;
  readonly maxRunsPerDay?: number;
  readonly updatedBy: string;
  readonly updatedAt: string;
}

export interface AgentGovernancePolicyEnforcementResult {
  readonly allowed: boolean;
  readonly refusalCode?: 'AGENT_PAUSED' | 'AGENT_DAILY_RUN_LIMIT_EXCEEDED' | 'AGENT_TOOL_NOT_ALLOWED' | 'AGENT_DAILY_BUDGET_EXCEEDED';
  readonly message?: string;
  readonly runsToday: number;
  readonly maxRunsPerDay: number;
  readonly ownerUserId: string | null;
}

export interface AiWorkspaceRuntimePolicyRecord {
  readonly workspaceId: string;
  readonly emergencyDisabled: boolean;
  readonly emergencyReason: string | null;
  readonly customRoutesJson: Readonly<Record<string, unknown>>;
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
    input: {
      readonly paused: boolean;
      readonly scheduleCron?: string | null;
      readonly ownerUserId?: string | null;
      readonly allowedToolIds?: readonly string[];
      readonly scopeFilterJson?: Readonly<Record<string, unknown>>;
      readonly dailyBudgetMicroUsd?: number;
      readonly maxRunsPerDay?: number;
    },
  ): Promise<AgentScheduleStateView>;
  isAgentPaused(workspaceId: string, agentId: string): Promise<boolean>;
  enforceAgentExecutionPolicy?(
    workspaceId: string,
    agentId: string,
    plannedTools?: readonly string[],
  ): Promise<AgentGovernancePolicyEnforcementResult>;
  transferAgentOwner?(actor: AuthContext, agentId: string, ownerUserId: string): Promise<AgentScheduleStateView>;
  revokeAgentPolicy?(actor: AuthContext, agentId: string): Promise<AgentScheduleStateView>;
  getAiWorkspaceRuntimePolicy?(workspaceId: string): Promise<AiWorkspaceRuntimePolicyRecord | null>;
  upsertAiWorkspaceRuntimePolicy?(
    actor: AuthContext,
    input: { readonly emergencyDisabled: boolean; readonly emergencyReason?: string | null; readonly customRoutesJson?: Readonly<Record<string, unknown>> },
  ): Promise<AiWorkspaceRuntimePolicyRecord>;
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
