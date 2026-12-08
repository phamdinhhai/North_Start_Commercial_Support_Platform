/**
 * Native CRM Core & Education/Training Business Profile — Domain Types.
 *
 * Canonical invariants:
 * - I-01 & I-02: Customer != Lead != ContactPoint != Deal — separate entities, never collapsed.
 * - I-05: Append-audited, reversible associations & deal stage history.
 * - I-06 & ID-1: Duplicate detection is candidate observation only — NEVER auto-merge.
 * - CE-1: Deal pipeline stages are configurable CRM state and never mutate canonical Lead state.
 */

export type CrmOperatingMode = 'native_crm' | 'crm_connected';

export type CrmCustomFieldType = 'text' | 'select' | 'date' | 'number' | 'boolean';

export type CrmCanonicalStateHint = 'New' | 'Accepted' | 'Contacting' | 'Follow-up' | 'Won' | 'Lost' | 'Unknown';

export interface CrmCustomFieldDefinition {
  readonly key: string;
  readonly label: string;
  readonly type: CrmCustomFieldType;
  readonly required?: boolean;
  readonly options?: readonly string[];
}

// OPEN: CE-1 — see ADR-011 — Deal stages carry a canonicalStateHint for operator guidance only; moving a Deal stage never mutates canonical Lead status.
export interface CrmPipelineStageDefinition {
  readonly key: string;
  readonly label: string;
  readonly order: number;
  readonly canonicalStateHint: CrmCanonicalStateHint;
}

export interface CrmPipelineDefinition {
  readonly id: string;
  readonly name: string;
  readonly stages: readonly CrmPipelineStageDefinition[];
}

export interface CrmWorkspaceProfile {
  readonly workspaceId: string;
  readonly profileKey: string;
  readonly displayName: string;
  readonly operatingMode: CrmOperatingMode;
  readonly customFields: readonly CrmCustomFieldDefinition[];
  readonly pipelines: readonly CrmPipelineDefinition[];
  readonly isDefault: boolean;
  readonly updatedBy: string | null;
  readonly updatedAt: string | null;
}

export interface CrmProductCatalogItem {
  readonly id: string;
  readonly workspaceId: string;
  readonly code: string;
  readonly name: string;
  readonly category: string;
  readonly priceMinor: number;
  readonly currency: string;
  readonly durationLabel: string | null;
  readonly active: boolean;
  readonly createdBy: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export type CrmIntakeMode = 'manual_capture' | 'conversation_link' | 'csv_import';

export type CrmSourceChannel =
  | 'pancake'
  | 'meta'
  | 'tiktok'
  | 'zalo'
  | 'hotline'
  | 'walk_in'
  | 'website'
  | 'csv_import';

export type CrmContactPointKind = 'phone' | 'email' | 'zalo' | 'facebook' | 'other';

export interface CrmContactPoint {
  readonly id: string;
  readonly workspaceId: string;
  readonly customerId: string;
  readonly kind: CrmContactPointKind;
  readonly maskedValue: string;
  readonly isPrimary: boolean;
  readonly createdBy: string;
  readonly createdAt: string;
}

/** Separate Customer entity (I-01: Customer != Lead). */
export interface CrmCustomer {
  readonly id: string;
  readonly workspaceId: string;
  readonly displayName: string;
  readonly notes: string | null;
  readonly customFields: Readonly<Record<string, unknown>>;
  readonly createdBy: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

// OPEN: ID-1 — see ADR-012 — Customer-Lead association is manual, evidence-backed, append-audited, and reversible.
export type CrmCustomerLeadLinkAction = 'link' | 'unlink';

export interface CrmCustomerLeadLinkRecord {
  readonly id: string;
  readonly workspaceId: string;
  readonly customerId: string;
  readonly leadId: string;
  readonly action: CrmCustomerLeadLinkAction;
  readonly reason: string;
  readonly evidenceRef: string | null;
  readonly supersedesLinkId: string | null;
  readonly actorId: string;
  readonly recordedAt: string;
}

export interface CrmCustomerDetail {
  readonly customer: CrmCustomer;
  readonly contactPoints: readonly CrmContactPoint[];
  readonly linkedLeadIds: readonly string[];
  readonly linkHistory: readonly CrmCustomerLeadLinkRecord[];
  readonly deals: readonly CrmDeal[];
}

export interface CrmLeadExtension {
  readonly workspaceId: string;
  readonly leadId: string;
  readonly intakeMode: CrmIntakeMode;
  readonly sourceChannel: CrmSourceChannel;
  readonly conversationId: string | null;
  readonly connectionId: string | null;
  readonly phoneMasked: string | null;
  readonly emailMasked: string | null;
  readonly customFieldValues: Readonly<Record<string, unknown>>;
  readonly isSynthetic: boolean;
  readonly createdBy: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

// OPEN: ID-1 — see ADR-012 — NCB-SASHI-02 duplicate candidate observation only; NEVER auto-merge.
export interface CrmDuplicateCandidate {
  readonly entityType: 'customer' | 'lead';
  readonly entityId: string;
  readonly displayName: string;
  readonly matchKind: 'phone' | 'email';
  readonly maskedValue: string;
  readonly autoMerged: false;
}

/** Separate Deal entity (I-01: Deal != Lead != Customer; CE-1: stageKey separate from canonical Lead state). */
export interface CrmDeal {
  readonly id: string;
  readonly workspaceId: string;
  readonly leadId: string;
  readonly customerId: string | null;
  readonly productId: string | null;
  readonly pipelineId: string;
  readonly stageKey: string;
  readonly title: string;
  readonly expectedValueMinor: number;
  readonly currency: string;
  readonly customFieldValues: Readonly<Record<string, unknown>>;
  readonly createdBy: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface CrmDealStageHistoryEntry {
  readonly id: string;
  readonly workspaceId: string;
  readonly dealId: string;
  readonly pipelineId: string;
  readonly fromStageKey: string | null;
  readonly toStageKey: string;
  readonly reason: string | null;
  readonly actorId: string;
  readonly recordedAt: string;
}

export interface CrmLeadContext {
  readonly leadId: string;
  readonly extension: CrmLeadExtension | null;
  readonly linkedCustomer: {
    readonly customer: CrmCustomer;
    readonly link: CrmCustomerLeadLinkRecord;
  } | null;
  readonly deals: readonly CrmDeal[];
  readonly duplicateCandidates: readonly CrmDuplicateCandidate[];
}

export interface CrmDealsListResult {
  readonly items: readonly CrmDeal[];
  readonly stages: readonly CrmPipelineStageDefinition[];
}

export interface CrmIntakeResult {
  readonly leadId: string;
  readonly status: string;
  readonly isSynthetic: boolean;
  readonly dealId: string | null;
  readonly duplicateCandidates: readonly CrmDuplicateCandidate[];
}

export interface CrmCsvPreviewRow {
  readonly rowIndex: number;
  readonly valid: boolean;
  readonly errors: readonly string[];
  readonly phoneMasked: string | null;
  readonly emailMasked: string | null;
  readonly isDuplicate: boolean;
  readonly duplicateCandidates: readonly CrmDuplicateCandidate[];
  readonly batchDuplicateOfRow: number | null;
}

export interface CrmCsvPreviewResult {
  readonly totalRows: number;
  readonly validCount: number;
  readonly invalidCount: number;
  readonly duplicateCount: number;
  readonly rows: readonly CrmCsvPreviewRow[];
}

export interface CrmCsvCommitRowResult {
  readonly rowIndex: number;
  readonly outcome: 'imported' | 'skipped_duplicate' | 'invalid';
  readonly leadId: string | null;
  readonly dealId: string | null;
  readonly errors: readonly string[];
  readonly duplicateCandidates: readonly CrmDuplicateCandidate[];
}

export interface CrmCsvCommitResult {
  readonly totalRows: number;
  readonly importedCount: number;
  readonly skippedDuplicateCount: number;
  readonly failedCount: number;
  readonly results: readonly CrmCsvCommitRowResult[];
}
