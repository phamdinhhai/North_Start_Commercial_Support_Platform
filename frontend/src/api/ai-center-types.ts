/** H2 AI Center & Durable Agent Runtime (`AIP-05` / `AUT-T03` / `AG-06`) API contracts. */

import type { CopilotGenerationMode } from './ai-automation-types';

export type IntelligenceMode = 'fast' | 'balanced' | 'deep' | 'research';

export type DurableAgentId =
  | 'AG-03_MANAGER_OPS_COPILOT'
  | 'AG-04_CUSTOMER_INTELLIGENCE'
  | 'AG-05_MARKETING_INTELLIGENCE'
  | 'AG-06_SALES_FOLLOWUP_AGENT'
  | 'AG-07_SERVICE_RETENTION'
  | 'AG-08_REVENUE_ANALYST'
  | 'AG-09_KNOWLEDGE_STEWARD'
  | 'AG-10_EXECUTIVE_MASTER';

export type AgentAllowedRole = 'admin' | 'manager' | 'sales' | 'viewer';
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
export type AgentProposalTargetType = 'lead' | 'customer' | 'knowledge_document' | 'workspace';
export type AgentProposalStatus = 'pending_review' | 'approved' | 'rejected' | 'executed' | 'cancelled';
export type AgentProposalReviewDecision = 'approved' | 'rejected';

export interface AgentCatalogEntry {
  readonly agentId: DurableAgentId;
  readonly version: string;
  readonly displayName: string;
  readonly description: string;
  readonly effectClass: 'R0_READ' | 'R1_PROPOSAL';
  readonly allowedRoles: readonly AgentAllowedRole[];
  readonly supportedTemplates: readonly string[];
  readonly generationMode: CopilotGenerationMode;
  readonly autoSendForbidden: true;
  readonly commercialStateMutated: false;
}

export interface AgentCatalogResponse {
  readonly items: readonly AgentCatalogEntry[];
}

export interface AgentRunRecord {
  readonly id: string;
  readonly workspaceId: string;
  readonly agentId: DurableAgentId;
  readonly agentVersion: string;
  readonly triggerKind: AgentTriggerKind;
  readonly status: AgentRunStatus;
  readonly generationMode: CopilotGenerationMode;
  readonly actorUserId: string;
  readonly actorRole: AgentAllowedRole;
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

export interface AgentRunDetailResponse {
  readonly run: AgentRunRecord;
  readonly steps: readonly AgentStepRecord[];
}

export interface AgentRunsListResponse {
  readonly items: readonly AgentRunRecord[];
}

export interface AgentActionProposalRecord {
  readonly id: string;
  readonly workspaceId: string;
  readonly runId: string | null;
  readonly agentId: DurableAgentId;
  readonly templateId: string;
  readonly proposalKind: AgentProposalKind;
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
  readonly createdBy: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface AgentProposalsListResponse {
  readonly items: readonly AgentActionProposalRecord[];
}

export interface AgentProposalReviewResponse {
  readonly proposal: AgentActionProposalRecord;
  readonly autoSendForbidden: true;
  readonly commercialStateMutated: false;
}

export interface ExecutedProposalWorkItemResponse {
  readonly proposal: AgentActionProposalRecord;
  readonly workItem: {
    readonly id: string;
    readonly leadId: string;
    readonly action: string;
    readonly status: string;
  };
  readonly autoSendForbidden: true;
  readonly leadStatusMutated: false;
}

export interface SalesDailyBriefResponse {
  readonly run: AgentRunRecord;
  readonly steps: readonly AgentStepRecord[];
  readonly summary: string;
  readonly proposals: readonly AgentActionProposalRecord[];
  readonly followUpCandidatesCount: number;
  readonly generationMode: CopilotGenerationMode;
  readonly autoSendForbidden: true;
  readonly commercialStateMutated: false;
}
