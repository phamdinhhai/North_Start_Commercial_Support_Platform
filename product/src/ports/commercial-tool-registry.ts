/**
 * AIP-04 Commercial Tool / Skill Registry Port & Contracts.
 *
 * Architecture rule: ports may import ONLY `domain/*` and sibling `ports/*`.
 * Security & authority boundaries:
 * - Exposes strictly `R0_READ` and `R1_PROPOSAL` commercial capabilities over existing
 *   application services — ZERO raw SQL, shell, arbitrary HTTP, filesystem, or token access.
 * - Re-verifies authenticated `AuthContext`, role allowlist, workspace scope, input schema,
 *   timeout, and output bounds at execution time (I-03 / I-04 / I-09).
 */

import type { AuthContext, AuthRole } from './auth';
import type { EnterpriseCapability } from '../domain/governance/enterprise-permission-bundles';

export const COMMERCIAL_TOOL_REGISTRY = Symbol('COMMERCIAL_TOOL_REGISTRY');

export type CommercialToolEffectClass = 'R0_READ' | 'R1_PROPOSAL';

export type CommercialToolId =
  | 'crm.read_lead_context'
  | 'crm.read_customer_360'
  | 'crm.search_customers'
  | 'kb.search_approved'
  | 'ops.read_manager_exceptions'
  | 'ops.read_data_quality'
  | 'ops.read_work_queue'
  | 'ads.read_campaign_summary'
  | 'inbox.read_conversation_summary'
  | 'revenue.read_intelligence'
  | 'service.read_cases_and_retention'
  | 'analytics.compare_periods'
  | 'org.read_team_structure'
  | 'report.build_structured_summary'
  | 'assist.draft_qualification_proposal'
  | 'assist.draft_followup_proposal'
  | 'assist.draft_kb_steward_proposal';

export type CommercialToolErrorCode =
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'TOOL_NOT_FOUND'
  | 'INPUT_INVALID'
  | 'RESOURCE_NOT_FOUND'
  | 'OUTPUT_EXCEEDS_LIMIT'
  | 'EXECUTION_TIMEOUT';

export class CommercialToolError extends Error {
  constructor(
    readonly code: CommercialToolErrorCode,
    readonly status: number,
    message?: string,
  ) {
    super(message ?? code);
    this.name = 'CommercialToolError';
  }
}

export interface CommercialToolDescriptor {
  readonly toolId: CommercialToolId;
  readonly version: string;
  readonly effectClass: CommercialToolEffectClass;
  readonly allowedRoles: readonly AuthRole[];
  readonly requiredCapability?: EnterpriseCapability;
  readonly description: string;
  readonly inputSchema?: Readonly<Record<string, unknown>>;
  readonly maxOutputBytes: number;
  readonly timeoutMs: number;
  readonly draftOnly: true;
  readonly requiresHumanReviewForEffect: true;
}

export interface CommercialToolProvenance {
  readonly sourceService: string;
  readonly dataClassification: 'real' | 'synthetic' | 'mixed';
  readonly authoritative: boolean;
  readonly completeness: 'COMPLETE' | 'PARTIAL' | 'UNKNOWN';
}

export interface CommercialToolExecutionResult<TData = unknown> {
  readonly toolId: CommercialToolId;
  readonly version: string;
  readonly effectClass: CommercialToolEffectClass;
  readonly workspaceId: string;
  readonly actorUserId: string;
  readonly executedAt: string;
  readonly provenance: CommercialToolProvenance;
  readonly data: TData;
  readonly draftOnly: true;
  readonly autoSendForbidden: true;
  readonly commercialStateMutated: false;
}

export interface InboxConversationSummaryRow {
  readonly conversationId: string;
  readonly pageId: string | null;
  readonly pageName: string | null;
  readonly customerDisplayName: string | null;
  readonly lastMessagePreview: string | null;
  readonly lastActivityAt: string;
  readonly messageCount: number;
  readonly linkedLeadId: string | null;
}

export type InboxConversationSummaryReader = (
  actor: AuthContext,
  opts: { readonly limit: number; readonly query?: string },
) => Promise<{
  readonly items: readonly InboxConversationSummaryRow[];
  readonly totalConversations: number;
}>;

export interface CommercialToolRegistry {
  listAuthorizedTools(actor: AuthContext | null): readonly CommercialToolDescriptor[];
  listAuthorizedToolsAsync?(actor: AuthContext | null): Promise<readonly CommercialToolDescriptor[]>;
  executeTool<TData = unknown>(
    actor: AuthContext | null,
    toolId: CommercialToolId,
    input: unknown,
  ): Promise<CommercialToolExecutionResult<TData>>;
}
