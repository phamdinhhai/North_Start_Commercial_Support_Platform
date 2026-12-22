import type { AuthContext } from '../../ports/auth';
import type { ModelGenerationMode } from '../../ports/model-provider';
import type { LeadAccessPolicy } from '../../ports/rbac';
import type { NativeCrmService } from '../crm/native-crm.service';
import type { KnowledgeService } from '../knowledge/knowledge.service';
import type { PilotLoopService } from '../pilot/pilot-loop.service';
import type { RevenueContinuityService } from '../revenue/revenue-continuity.service';
import type { WorkflowAutomationService } from '../automation/workflow-automation.service';
import type { GovernedRagRetriever } from './governed-rag-retriever';

export interface AgentActionRecommendation {
  readonly code: string;
  readonly priority: 'high' | 'medium' | 'low';
  readonly title: string;
  readonly rationale: string;
  readonly href: string;
  readonly requiresHumanAction: true;
}

export interface ManagerOpsBriefResult {
  readonly agentId: 'AG-03_MANAGER_OPS_COPILOT';
  readonly generationMode: ModelGenerationMode;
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

export interface CurrencyAmountSummary {
  readonly currency: string;
  readonly grossOrdersMinor: number;
  readonly verifiedRevenueMinor: number;
  readonly corroboratedOrdersCount: number;
  readonly uncorroboratedOrdersCount: number;
}

export interface CustomerIntelligenceResult {
  readonly agentId: 'AG-04_CUSTOMER_INTELLIGENCE';
  readonly generationMode: ModelGenerationMode;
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
  readonly revenueByCurrency: readonly CurrencyAmountSummary[];
  readonly revenueVerificationDisclosure: string;
  readonly recommendations: readonly AgentActionRecommendation[];
  readonly toolsInvoked: readonly string[];
  readonly review: 'REQUIRES_HUMAN_REVIEW';
  readonly autoSendForbidden: true;
  readonly commercialStateMutated: false;
  readonly completeness: 'UNKNOWN';
}

export interface KnowledgeStewardBriefResult {
  readonly agentId: 'AG-09_KNOWLEDGE_STEWARD';
  readonly generationMode: ModelGenerationMode;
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

export interface CommercialIntelligenceDeps {
  readonly pilotLoop: Pick<PilotLoopService, 'get'>;
  readonly pilotStore?: Pick<import('../../ports/pilot-loop.store').PilotLoopStore, 'leads'>;
  readonly leadAccessPolicy: LeadAccessPolicy;
  readonly nativeCrm: Pick<NativeCrmService, 'getCustomer' | 'getProfile'> & Partial<Pick<NativeCrmService, 'listCustomers'>>;
  readonly revenue: Pick<RevenueContinuityService, 'listOrders' | 'listQuotes'> & Partial<Pick<RevenueContinuityService, 'getRevenueIntelligence'>>;
  readonly automation: Pick<WorkflowAutomationService, 'getRules' | 'listActions' | 'listRuns'>;
  readonly knowledge: Pick<KnowledgeService, 'listDocuments' | 'search'>;
  readonly governedRagRetriever?: Pick<GovernedRagRetriever, 'retrieve'>;
  readonly commercialDepth?: {
    listServiceCases(ctx: AuthContext, filter?: { customerId?: string; limit?: number }): Promise<{ readonly items: ReadonlyArray<{ readonly status: string }> }>;
  };
  readonly consentScope?: {
    evaluateCommunicationPolicy(workspaceId: string, customerId: string, channel: string, purpose: string): Promise<{ readonly allowed: boolean; readonly status: string }>;
  };
  readonly adsReporting?: Pick<import('../../ports/ads-reporting').AdsReportingPageStore, 'summarize'>;
  readonly inboxSummaryReader?: import('./commercial-tool-extensions.helper').InboxConversationSummaryReader;
  readonly dataQualityReader?: import('../../ports/connected-data-quality').ConnectedDataQualityReaderPort;
  readonly orgTeamReader?: import('./commercial-tool-extensions.helper').ExtendedCommercialToolDeps['orgTeamReader'];
  readonly permissionEvaluator?: import('./commercial-tool-registry.service').CommercialToolEffectivePermissionEvaluator;
  readonly syntheticWorkspace?: boolean;
  readonly clock?: () => Date;
}
