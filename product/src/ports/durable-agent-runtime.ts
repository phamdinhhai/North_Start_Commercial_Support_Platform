import type { AuthRole } from './auth';
import type { ModelGenerationMode } from './model-provider';

export type DurableAgentId =
  | 'AG-03_MANAGER_OPS_COPILOT'
  | 'AG-04_CUSTOMER_INTELLIGENCE'
  | 'AG-05_MARKETING_INTELLIGENCE'
  | 'AG-06_SALES_FOLLOWUP_AGENT'
  | 'AG-07_SERVICE_RETENTION'
  | 'AG-08_REVENUE_ANALYST'
  | 'AG-09_KNOWLEDGE_STEWARD'
  | 'AG-10_EXECUTIVE_MASTER';

export type AgentTriggerKind = 'manual' | 'fixture' | 'scheduled_preview';
export type AgentRunStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
export type AgentStepKind = 'context_load' | 'tool_call' | 'proposal_emit' | 'verify' | 'fallback';
export type AgentStepStatus = 'completed' | 'failed' | 'skipped';

export type AgentProposalKind =
  | 'follow_up_work_item'
  | 'kb_review_reminder'
  | 'quote_follow_up'
  | 'handoff_review'
  | 'service_retention_action'
  | 'revenue_reconciliation_review'
  | 'executive_action_plan'
  | 'proactive_anomaly_alert';

export type AgentProposalExecutionSupport = 'executable' | 'proposal_only';

export function resolveProposalExecutionSupport(kind: AgentProposalKind): AgentProposalExecutionSupport {
  return kind === 'follow_up_work_item' ? 'executable' : 'proposal_only';
}

export type AgentProposalTargetType = 'lead' | 'customer' | 'knowledge_document' | 'workspace';

export type AgentProposalStatus =
  | 'pending_review'
  | 'approved'
  | 'rejected'
  | 'executed'
  | 'cancelled';

export interface AgentCatalogEntry {
  readonly agentId: DurableAgentId;
  readonly version: string;
  readonly displayName: string;
  readonly description: string;
  readonly effectClass: 'R0_READ' | 'R1_PROPOSAL';
  readonly allowedRoles: readonly AuthRole[];
  readonly supportedTemplates: readonly string[];
  readonly generationMode: ModelGenerationMode;
  readonly autoSendForbidden: true;
  readonly commercialStateMutated: false;
}

export interface AgentRunRecord {
  readonly id: string;
  readonly workspaceId: string;
  readonly agentId: DurableAgentId;
  readonly agentVersion: string;
  readonly triggerKind: AgentTriggerKind;
  readonly status: AgentRunStatus;
  readonly generationMode: ModelGenerationMode;
  readonly actorUserId: string;
  readonly actorRole: AuthRole;
  readonly inputSummary: Readonly<Record<string, unknown>>;
  readonly outputJson: Readonly<Record<string, unknown>> | null;
  readonly toolsInvoked: readonly string[];
  readonly stepCount: number;
  readonly budgetTokensMax: number;
  readonly timeoutMs: number;
  readonly errorCode: string | null;
  readonly startedAt: string;
  readonly completedAt: string | null;
  readonly createdAt: string;
}

export interface AgentStepRecord {
  readonly id: string;
  readonly workspaceId: string;
  readonly runId: string;
  readonly stepIndex: number;
  readonly stepKind: AgentStepKind;
  readonly toolId: string | null;
  readonly status: AgentStepStatus;
  readonly provenanceJson: Readonly<Record<string, unknown>>;
  readonly durationMs: number;
  readonly createdAt: string;
}

export interface AgentActionProposalRecord {
  readonly id: string;
  readonly workspaceId: string;
  readonly runId: string | null;
  readonly agentId: DurableAgentId;
  readonly templateId: string;
  readonly proposalKind: AgentProposalKind;
  readonly executionSupport?: AgentProposalExecutionSupport;
  readonly targetEntityType: AgentProposalTargetType;
  readonly targetEntityId: string;
  readonly title: string;
  readonly rationale: string;
  readonly payloadJson: Readonly<Record<string, unknown>>;
  readonly idempotencyKey: string;
  readonly status: AgentProposalStatus;
  readonly version: number;
  readonly reviewedBy: string | null;
  readonly reviewedAt: string | null;
  readonly reviewNote: string | null;
  readonly executedWorkItemId: string | null;
  readonly payloadSha256?: string | null;
  readonly expiresAt?: string | null;
  readonly createdBy: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface CreateAgentRunInput {
  readonly workspaceId: string;
  readonly agentId: DurableAgentId;
  readonly agentVersion: string;
  readonly triggerKind: AgentTriggerKind;
  readonly generationMode: ModelGenerationMode;
  readonly actorUserId: string;
  readonly actorRole: AuthRole;
  readonly inputSummary: Readonly<Record<string, unknown>>;
  readonly budgetTokensMax: number;
  readonly timeoutMs: number;
}

export interface CompleteAgentRunInput {
  readonly workspaceId: string;
  readonly runId: string;
  readonly status: 'completed' | 'failed' | 'cancelled';
  readonly outputJson: Readonly<Record<string, unknown>> | null;
  readonly toolsInvoked: readonly string[];
  readonly stepCount: number;
  readonly errorCode?: string | null;
}

export interface AppendAgentStepInput {
  readonly workspaceId: string;
  readonly runId: string;
  readonly stepIndex: number;
  readonly stepKind: AgentStepKind;
  readonly toolId?: string | null;
  readonly status: AgentStepStatus;
  readonly provenanceJson: Readonly<Record<string, unknown>>;
  readonly durationMs: number;
}

export interface UpsertActionProposalInput {
  readonly workspaceId: string;
  readonly runId: string | null;
  readonly agentId: DurableAgentId;
  readonly templateId: string;
  readonly proposalKind: AgentProposalKind;
  readonly executionSupport?: AgentProposalExecutionSupport;
  readonly targetEntityType: AgentProposalTargetType;
  readonly targetEntityId: string;
  readonly title: string;
  readonly rationale: string;
  readonly payloadJson: Readonly<Record<string, unknown>>;
  readonly idempotencyKey: string;
  readonly createdBy: string;
}

export interface ReviewActionProposalInput {
  readonly workspaceId: string;
  readonly proposalId: string;
  readonly expectedVersion: number;
  readonly nextStatus: 'approved' | 'rejected' | 'cancelled';
  readonly actorUserId: string;
  readonly reviewNote: string | null;
}

export interface MarkProposalExecutedInput {
  readonly workspaceId: string;
  readonly proposalId: string;
  readonly expectedVersion: number;
  readonly actorUserId: string;
  readonly workItemId: string;
}

export interface DurableAgentRuntimeStore {
  createRun(input: CreateAgentRunInput): Promise<AgentRunRecord>;
  completeRun(input: CompleteAgentRunInput): Promise<AgentRunRecord>;
  appendStep(input: AppendAgentStepInput): Promise<AgentStepRecord>;
  getRun(workspaceId: string, runId: string): Promise<{ readonly run: AgentRunRecord; readonly steps: readonly AgentStepRecord[] } | null>;
  listRuns(workspaceId: string, options?: { readonly agentId?: DurableAgentId; readonly limit?: number }): Promise<readonly AgentRunRecord[]>;
  upsertProposal(input: UpsertActionProposalInput): Promise<{ readonly proposal: AgentActionProposalRecord; readonly created: boolean }>;
  getProposal(workspaceId: string, proposalId: string): Promise<AgentActionProposalRecord | null>;
  listProposals(workspaceId: string, options?: { readonly status?: AgentProposalStatus; readonly limit?: number }): Promise<readonly AgentActionProposalRecord[]>;
  reviewProposal(input: ReviewActionProposalInput): Promise<AgentActionProposalRecord>;
  markProposalExecuted(input: MarkProposalExecutedInput): Promise<AgentActionProposalRecord>;
}

export class DurableAgentRuntimeError extends Error {
  constructor(
    readonly code:
      | 'UNAUTHORIZED'
      | 'FORBIDDEN'
      | 'INPUT_INVALID'
      | 'NOT_FOUND'
      | 'VERSION_CONFLICT'
      | 'INVALID_STATE_TRANSITION'
      | 'KILL_SWITCH_ACTIVE',
    readonly status: number,
    message?: string,
  ) {
    super(message ?? code);
    this.name = 'DurableAgentRuntimeError';
  }
}

export const DURABLE_AGENT_RUNTIME_STORE = Symbol('DURABLE_AGENT_RUNTIME_STORE');
