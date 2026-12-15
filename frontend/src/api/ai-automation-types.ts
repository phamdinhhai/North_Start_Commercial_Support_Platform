/** AIX-01 / AUT-01 API contracts: Copilot corrections, model telemetry, and governed automation actions. */

import type { BoundedAutomationRuleKey, AutomationTargetEntityType } from './w4-types';

export type CopilotGenerationMode =
  | 'DETERMINISTIC_RULES'
  | 'MODEL_ASSISTED'
  | 'MODEL_ASSISTED_TEST_DOUBLE';

export type CopilotProfileFamily = 'generic' | 'education';

export interface CopilotModelTelemetry {
  readonly providerId: string;
  readonly modelId: string;
  readonly promptTokens: number;
  readonly completionTokens: number;
  readonly totalTokens: number;
  readonly estimatedCostMicroUsd: number;
  readonly vendorBillingCapEnforced: false;
  readonly budgetDisclosure: string;
  readonly latencyMs: number;
  readonly timedOut: boolean;
}

export interface CopilotCorrectionRecord {
  readonly correctionId: string;
  readonly workspaceId: string;
  readonly leadId: string;
  readonly actorUserId: string;
  readonly originalDraft: string;
  readonly correctedDraft: string;
  readonly generationMode: CopilotGenerationMode;
  readonly reason: string | null;
  readonly sourceDocumentIds: readonly string[];
  readonly correlationId: string | null;
  readonly recordedAt: string;
  readonly review: 'HUMAN_CORRECTED_DRAFT_RECORDED';
  readonly autoSendForbidden: true;
  readonly commercialStateMutated: false;
}

export interface CopilotCorrectionListResponse {
  readonly items: readonly CopilotCorrectionRecord[];
}

export type AutomationGovernedActionStatus = 'open' | 'resolved' | 'cancelled';

export interface AutomationGovernedActionRecord {
  readonly actionId: string;
  readonly findingId: string;
  readonly runId: string;
  readonly workspaceId: string;
  readonly actionType: string;
  readonly status: AutomationGovernedActionStatus;
  readonly ruleId: string;
  readonly ruleKey: BoundedAutomationRuleKey;
  readonly ruleVersion: string;
  readonly leadId: string;
  readonly targetEntityType: AutomationTargetEntityType;
  readonly targetEntityId: string;
  readonly occurrenceKey: string;
  readonly workerTopology: string;
  readonly workItemId: string | null;
  readonly workItemCreationMode: 'authoritative_pilot_work_item' | 'audit_proposal_only';
  readonly workItemAssignedActor: string | null;
  readonly workItemStatus: string | null;
  readonly title: string;
  readonly summary: string;
  readonly recommendedAction: string;
  readonly createdAt: string;
  readonly resolvedAt: string | null;
  readonly resolvedBy: string | null;
  readonly resolutionEvidence: string | null;
  readonly cancelledAt: string | null;
  readonly cancelledBy: string | null;
  readonly cancellationReason: string | null;
}

export interface AutomationGovernedActionsListResponse {
  readonly items: readonly AutomationGovernedActionRecord[];
  readonly limit: number;
  readonly workerTopology: string;
}

export interface AutomationSyncCompletedResponse {
  readonly syncedCount: number;
  readonly items: readonly AutomationGovernedActionRecord[];
  readonly workerTopology: string;
}

export interface AgentActionRecommendation {
  readonly code: string;
  readonly priority: 'high' | 'medium' | 'low';
  readonly title: string;
  readonly rationale: string;
  readonly href: string;
  readonly requiresHumanAction: true;
}

export interface ManagerOpsBriefResponse {
  readonly agentId: 'AG-03_MANAGER_OPS_COPILOT';
  readonly generationMode: CopilotGenerationMode;
  readonly workspaceId: string;
  readonly generatedAt: string;
  readonly summary: string;
  readonly metrics: {
    readonly killSwitchActive: boolean;
    readonly enabledRulesCount: number;
    readonly openGovernedActionsCount: number;
    readonly latestRunFindingsCount: number;
    readonly kbDraftPendingCount: number;
    readonly kbApprovedActiveCount: number;
  };
  readonly openActionsPreview: ReadonlyArray<{
    readonly findingId: string;
    readonly ruleKey: string;
    readonly title: string;
    readonly leadId: string;
    readonly workItemStatus: string | null;
    readonly href: string;
  }>;
  readonly recommendations: readonly AgentActionRecommendation[];
  readonly toolsInvoked: readonly string[];
  readonly review: 'REQUIRES_HUMAN_REVIEW';
  readonly autoSendForbidden: true;
  readonly commercialStateMutated: false;
  readonly completeness: 'UNKNOWN';
}

export interface CustomerCurrencySummary {
  readonly currency: string;
  readonly grossOrdersMinor: number;
  readonly verifiedRevenueMinor: number;
  readonly corroboratedOrdersCount: number;
  readonly uncorroboratedOrdersCount: number;
}

export interface CustomerIntelligenceResponse {
  readonly agentId: 'AG-04_CUSTOMER_INTELLIGENCE';
  readonly generationMode: CopilotGenerationMode;
  readonly workspaceId: string;
  readonly customerId: string;
  readonly customerDisplayName: string;
  readonly generatedAt: string;
  readonly summary: string;
  readonly linkedLeadsCount: number;
  readonly ordersCount: number;
  readonly quotesCount: number;
  readonly openQuotesCount: number;
  readonly acceptedQuotesCount: number;
  readonly repeatCustomer: boolean;
  readonly revenueByCurrency: readonly CustomerCurrencySummary[];
  readonly revenueVerificationDisclosure: string;
  readonly recommendations: readonly AgentActionRecommendation[];
  readonly toolsInvoked: readonly string[];
  readonly review: 'REQUIRES_HUMAN_REVIEW';
  readonly autoSendForbidden: true;
  readonly commercialStateMutated: false;
  readonly completeness: 'UNKNOWN';
}

export interface KnowledgeStewardBriefResponse {
  readonly agentId: 'AG-09_KNOWLEDGE_STEWARD';
  readonly generationMode: CopilotGenerationMode;
  readonly workspaceId: string;
  readonly generatedAt: string;
  readonly summary: string;
  readonly counts: {
    readonly totalDocuments: number;
    readonly approvedActive: number;
    readonly draftPendingApproval: number;
    readonly expiredOrExpiringSoon: number;
    readonly tombstoned: number;
  };
  readonly draftsAwaitingReview: ReadonlyArray<{
    readonly documentId: string;
    readonly title: string;
    readonly revisionNumber: number;
    readonly category: string;
    readonly href: string;
  }>;
  readonly expiringSoon: ReadonlyArray<{
    readonly documentId: string;
    readonly title: string;
    readonly effectiveUntil: string | null;
    readonly href: string;
  }>;
  readonly recommendations: readonly AgentActionRecommendation[];
  readonly toolsInvoked: readonly string[];
  readonly review: 'REQUIRES_HUMAN_REVIEW';
  readonly autoSendForbidden: true;
  readonly commercialStateMutated: false;
  readonly completeness: 'UNKNOWN';
}
