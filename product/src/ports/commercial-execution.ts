import type { AuthContext } from './auth';

/**
 * Persistent commercial execution port for Waves B & C:
 * BG-04 Qualification Candidates, BG-07 Lead Pool & Reclaim + Assignment History,
 * BG-09 Persistent Nurture Enrollment, BG-13 Versioned Bounded Workflow DAG.
 */
export const COMMERCIAL_EXECUTION_STORE = Symbol('COMMERCIAL_EXECUTION_STORE');

export class CommercialExecutionError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
    message?: string,
  ) {
    super(message ?? code);
  }
}

export type CandidateSourceKind = 'conversation' | 'lead_form' | 'csv_import' | 'manual';
export type CandidateIntentClass = 'sales_inquiry' | 'support' | 'order_follow_up' | 'repeat_inquiry' | 'spam' | 'unknown';
export type CandidateStatus =
  | 'pending_review' | 'confirmed_new_lead' | 'linked_existing_lead'
  | 'routed_support_case' | 'returned_for_info' | 'deferred_revisit' | 'rejected_unqualified';

export interface QualificationCandidateRecord {
  readonly id: string;
  readonly workspaceId: string;
  readonly sourceKind: CandidateSourceKind;
  readonly sourceRef: string;
  readonly customerId: string | null;
  readonly intentClass: CandidateIntentClass;
  readonly productCode: string | null;
  readonly missingRequiredFields: readonly string[];
  readonly evidenceRefs: readonly string[];
  readonly status: CandidateStatus;
  readonly dispositionReason: string | null;
  readonly revisitAt: string | null;
  readonly promotedLeadId: string | null;
  readonly assignedTo: string | null;
  readonly confidence?: number | null;
  readonly proposalId?: string | null;
  readonly sourceConnectionId?: string | null;
  readonly sourcePageId?: string | null;
  readonly sourceObservedAt?: string | null;
  readonly extractedFields?: Readonly<Record<string, unknown>>;
  readonly decidedBy: string | null;
  readonly decidedAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export type LeadPoolStatus = 'assigned' | 'reminder_sent' | 'grace_period' | 'protected' | 'in_pool';

export interface LeadReclaimStateRecord {
  readonly workspaceId: string;
  readonly leadId: string;
  readonly poolStatus: LeadPoolStatus;
  readonly protectedUntil: string | null;
  readonly protectionReason: string | null;
  readonly reclaimDueAt: string | null;
  readonly updatedAt: string;
}

export type AssignmentActionKind = 'assigned' | 'accepted' | 'reassigned' | 'returned_to_pool' | 'offboarding_transfer';

export interface LeadAssignmentHistoryRecord {
  readonly id: string;
  readonly workspaceId: string;
  readonly leadId: string;
  readonly previousOwner: string | null;
  readonly newOwner: string | null;
  readonly actionKind: AssignmentActionKind;
  readonly reason: string;
  readonly actorUserId: string;
  readonly recordedAt: string;
}

export type NurtureDisposition =
  | 'delayed_demand' | 'revisit_scheduled' | 'nurture_active' | 'paused'
  | 'stopped_reply' | 'stopped_won' | 'stopped_complaint' | 'stopped_opt_out';

export interface LeadNurtureEnrollmentRecord {
  readonly id: string;
  readonly workspaceId: string;
  readonly leadId: string;
  readonly customerId: string | null;
  readonly disposition: NurtureDisposition;
  readonly revisitAt: string | null;
  readonly frequencyCapPerWeek: number;
  readonly reclaimProtectedUntil: string | null;
  readonly stopReason: string | null;
  readonly updatedBy: string;
  readonly updatedAt: string;
}

export interface WorkflowTemplateVersionRecord {
  readonly id: string;
  readonly workspaceId: string;
  readonly templateKey: string;
  readonly version: number;
  readonly displayName: string;
  readonly requiredBranchStepKeys: readonly string[];
  readonly active: boolean;
  readonly createdBy: string;
  readonly createdAt: string;
}

export interface WorkflowStepExecutionRecord {
  readonly id: string;
  readonly workspaceId: string;
  readonly instanceId: string;
  readonly stepKey: string;
  readonly attemptNumber: number;
  readonly status: 'pending' | 'completed' | 'returned_rework' | 'rejected' | 'cancelled';
  readonly actorUserId: string | null;
  readonly outputJson: Readonly<Record<string, unknown>>;
  readonly recordedAt: string;
}

export interface WorkflowInstanceRecord {
  readonly id: string;
  readonly workspaceId: string;
  readonly templateVersionId: string;
  readonly templateKey: string;
  readonly pinnedVersion: number;
  readonly requiredBranchStepKeys: readonly string[];
  readonly targetEntityType: string;
  readonly targetEntityId: string;
  readonly status: 'running' | 'paused' | 'waiting' | 'completed' | 'cancelled' | 'compensated';
  readonly startedBy: string;
  readonly startedAt: string;
  readonly updatedAt: string;
  readonly steps: readonly WorkflowStepExecutionRecord[];
}

export interface CommercialExecutionStore {
  createCandidate(ctx: AuthContext, input: {
    readonly sourceKind: CandidateSourceKind;
    readonly sourceRef: string;
    readonly customerId: string | null;
    readonly intentClass: CandidateIntentClass;
    readonly productCode: string | null;
    readonly missingRequiredFields: readonly string[];
    readonly evidenceRefs: readonly string[];
    readonly assignedTo: string | null;
  }): Promise<QualificationCandidateRecord>;
  getCandidate(workspaceId: string, id: string): Promise<QualificationCandidateRecord | null>;
  listCandidates(workspaceId: string, filter: { readonly status?: CandidateStatus; readonly assignedTo?: string; readonly sourceRef?: string; readonly limit: number }): Promise<readonly QualificationCandidateRecord[]>;
  updateCandidateDecision(ctx: AuthContext, input: {
    readonly candidateId: string;
    readonly status: CandidateStatus;
    readonly dispositionReason: string;
    readonly revisitAt: string | null;
    readonly promotedLeadId: string | null;
    readonly intentClass?: CandidateIntentClass;
    readonly productCode?: string | null;
  }): Promise<QualificationCandidateRecord | null>;
  attachCandidatePromotedLead(ctx: AuthContext, input: {
    readonly candidateId: string;
    readonly promotedLeadId: string;
  }): Promise<QualificationCandidateRecord | null>;

  getReclaimState(workspaceId: string, leadId: string): Promise<LeadReclaimStateRecord | null>;
  listPoolStates(workspaceId: string, filter: { readonly poolStatus?: LeadPoolStatus; readonly limit: number }): Promise<readonly LeadReclaimStateRecord[]>;
  upsertReclaimState(ctx: AuthContext, input: {
    readonly leadId: string;
    readonly poolStatus: LeadPoolStatus;
    readonly protectedUntil: string | null;
    readonly protectionReason: string | null;
    readonly reclaimDueAt: string | null;
    readonly previousOwner: string | null;
    readonly newOwner: string | null;
    readonly actionKind: AssignmentActionKind;
    readonly reason: string;
  }): Promise<LeadReclaimStateRecord>;
  /** Optimistic claim from pool: succeeds ONLY if current pool_status = 'in_pool'. */
  claimLeadFromPool(ctx: AuthContext, input: {
    readonly leadId: string;
    readonly reason: string;
  }): Promise<{ readonly state: LeadReclaimStateRecord; readonly assignment: LeadAssignmentHistoryRecord } | null>;
  listAssignmentHistory(workspaceId: string, leadId: string): Promise<readonly LeadAssignmentHistoryRecord[]>;

  enrollNurture(ctx: AuthContext, input: {
    readonly leadId: string;
    readonly customerId: string | null;
    readonly disposition: NurtureDisposition;
    readonly revisitAt: string | null;
    readonly frequencyCapPerWeek: number;
    readonly reclaimProtectedUntil: string | null;
  }): Promise<LeadNurtureEnrollmentRecord>;
  getNurtureEnrollment(workspaceId: string, id: string): Promise<LeadNurtureEnrollmentRecord | null>;
  listNurtureEnrollments(workspaceId: string, filter: { readonly leadId?: string; readonly limit: number }): Promise<readonly LeadNurtureEnrollmentRecord[]>;
  updateNurtureDisposition(ctx: AuthContext, input: {
    readonly enrollmentId: string;
    readonly disposition: NurtureDisposition;
    readonly stopReason: string | null;
  }): Promise<LeadNurtureEnrollmentRecord | null>;

  publishWorkflowTemplate(ctx: AuthContext, input: {
    readonly templateKey: string;
    readonly displayName: string;
    readonly requiredBranchStepKeys: readonly string[];
  }): Promise<WorkflowTemplateVersionRecord>;
  listWorkflowTemplates(workspaceId: string): Promise<readonly WorkflowTemplateVersionRecord[]>;
  getLatestWorkflowTemplate(workspaceId: string, templateKey: string): Promise<WorkflowTemplateVersionRecord | null>;
  startWorkflowInstance(ctx: AuthContext, input: {
    readonly templateVersionId: string;
    readonly targetEntityType: string;
    readonly targetEntityId: string;
    readonly initialSteps: readonly string[];
  }): Promise<WorkflowInstanceRecord>;
  getWorkflowInstance(workspaceId: string, instanceId: string): Promise<WorkflowInstanceRecord | null>;
  listWorkflowInstances(workspaceId: string, limit: number): Promise<readonly WorkflowInstanceRecord[]>;
  appendWorkflowStepAndRefresh(ctx: AuthContext, input: {
    readonly instanceId: string;
    readonly stepKey: string;
    readonly attemptNumber: number;
    readonly status: 'completed' | 'returned_rework' | 'rejected';
    readonly outputJson: Readonly<Record<string, unknown>>;
    readonly nextInstanceStatus: 'running' | 'completed' | 'cancelled';
  }): Promise<WorkflowInstanceRecord | null>;
}
