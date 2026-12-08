/** Native CRM (Education & Training), Dashboard Summary, and Discovery API contracts. */

export interface CrmDuplicateCandidate {
  readonly leadId: string;
  readonly displayName?: string;
  readonly status?: string;
  readonly phone?: string | null;
  readonly matchField?: string;
  readonly matchReason?: string;
  readonly customerId?: string | null;
}

export interface EducationCustomFields {
  readonly current_level?: string;
  readonly target_course?: string;
  readonly learning_goal?: string;
  readonly preferred_schedule?: string;
  readonly expected_start_date?: string;
  readonly [key: string]: string | undefined;
}

export interface CrmIntakeResponse {
  readonly leadId: string;
  readonly displayName?: string;
  readonly customerId?: string | null;
  readonly dealId?: string | null;
  readonly isSynthetic?: boolean;
  readonly duplicateCandidates?: readonly CrmDuplicateCandidate[];
  readonly warnings?: readonly string[];
}

export interface CrmCsvPreviewRow {
  readonly rowNumber: number;
  readonly displayName?: string;
  readonly phone?: string | null;
  readonly email?: string | null;
  readonly sourceChannel?: string | null;
  readonly valid: boolean;
  readonly errors?: readonly string[];
  readonly duplicateCandidates?: readonly CrmDuplicateCandidate[];
}

export interface CrmCsvPreviewResponse {
  readonly totalRows: number;
  readonly validRows: number;
  readonly invalidRows: number;
  readonly duplicateCount?: number;
  readonly rows?: readonly CrmCsvPreviewRow[];
  readonly previewRows?: readonly CrmCsvPreviewRow[];
  readonly errors?: readonly string[];
}

export interface CrmCsvCommitResponse {
  readonly createdCount: number;
  readonly skippedCount?: number;
  readonly errorCount?: number;
  readonly createdLeadIds?: readonly string[];
  readonly items?: ReadonlyArray<{ readonly leadId: string; readonly displayName?: string }>;
  readonly errors?: readonly string[];
}

export interface CrmPipelineStage {
  readonly key: string;
  readonly stageKey?: string;
  readonly label: string;
  readonly order?: number;
  readonly isTerminal?: boolean;
  readonly description?: string;
}

export interface CrmProfileResponse {
  readonly workspaceId?: string;
  readonly templateKey?: string;
  readonly templateName?: string;
  readonly vertical?: string;
  readonly stages?: readonly CrmPipelineStage[];
  readonly customFieldDefinitions?: ReadonlyArray<{
    readonly key: string;
    readonly label: string;
    readonly type?: string;
  }>;
}

export interface CrmCatalogItem {
  readonly catalogItemId?: string;
  readonly id?: string;
  readonly code?: string;
  readonly name: string;
  readonly category?: string;
  readonly tuitionMinor?: number | null;
  readonly priceMinor?: number | null;
  readonly currency?: string;
  readonly durationLabel?: string | null;
  readonly active?: boolean;
}

export interface CrmDealRecord {
  readonly dealId?: string;
  readonly id?: string;
  readonly leadId: string;
  readonly leadDisplayName?: string;
  readonly customerId?: string | null;
  readonly title: string;
  readonly stageKey: string;
  readonly canonicalLeadStatus?: string | null;
  readonly catalogItemId?: string | null;
  readonly catalogItemName?: string | null;
  readonly expectedValueMinor?: number | null;
  readonly currency?: string;
  readonly ownerUserId?: string | null;
  readonly updatedAt?: string;
  readonly createdAt?: string;
  readonly notes?: string | null;
}

export interface CrmCustomerChannel {
  readonly channel: string;
  readonly handle: string;
  readonly label?: string;
  readonly verified?: boolean;
}

export interface CrmCustomerLinkedLead {
  readonly leadId: string;
  readonly displayName?: string;
  readonly status?: string;
  readonly linkedAt?: string;
  readonly reason?: string;
}

export interface CrmCustomerRecord {
  readonly customerId?: string;
  readonly id?: string;
  readonly displayName: string;
  readonly phone?: string | null;
  readonly email?: string | null;
  readonly channels?: readonly CrmCustomerChannel[];
  readonly linkedLeads?: readonly CrmCustomerLinkedLead[];
  readonly linkedLeadIds?: readonly string[];
  readonly notes?: string | null;
  readonly createdAt?: string;
  readonly updatedAt?: string;
}

export interface CrmLeadContextResponse {
  readonly leadId?: string;
  readonly customFields?: Record<string, unknown>;
  readonly educationFields?: EducationCustomFields;
  readonly deals?: readonly CrmDealRecord[];
  readonly duplicateCandidates?: readonly CrmDuplicateCandidate[];
  readonly customer?: CrmCustomerRecord | null;
  readonly linkedCustomer?: CrmCustomerRecord | null;
}

export interface DashboardSummaryResponse {
  readonly window?: '7d' | '30d' | 'all';
  readonly classification?: string;
  readonly generatedAt?: string;
  readonly leads?: {
    readonly total?: number;
    readonly unassigned?: number;
    readonly newInWindow?: number;
  };
  readonly workItems?: {
    readonly open?: number;
    readonly dueToday?: number;
    readonly overdue?: number;
    readonly pendingAcceptance?: number;
  };
  readonly attention?: {
    readonly open?: number;
    readonly overdue?: number;
    readonly breaching?: number;
    readonly reconciliationRequired?: number;
  };
  readonly integrations?: {
    readonly activeConnections?: number;
    readonly totalConnections?: number;
    readonly healthyStreams?: number;
    readonly degradedStreams?: number;
    readonly syncHealthStatus?: string;
  };
  readonly revenue?: {
    readonly verifiedStatus?: string;
    readonly completeness?: string;
  };
  readonly recentLeads?: ReadonlyArray<{
    readonly leadId: string;
    readonly displayName: string;
    readonly status: string;
    readonly ownerUserId?: string;
  }>;
}

export interface DiscoveredPancakePage {
  readonly pageId: string;
  readonly name: string;
  readonly platform?: string;
  readonly username?: string | null;
}

export const DEFAULT_EDUCATION_STAGES: readonly CrmPipelineStage[] = [
  { key: 'inquiry', label: 'Tiếp nhận tư vấn', order: 1 },
  { key: 'placement_test', label: 'Kiểm tra đầu vào', order: 2 },
  { key: 'consultation', label: 'Tư vấn lộ trình', order: 3 },
  { key: 'trial_class', label: 'Học thử', order: 4 },
  { key: 'tuition_offer', label: 'Đề xuất học phí', order: 5 },
  { key: 'enrolled', label: 'Đã ghi danh', order: 6 },
];

export const EDUCATION_FIELD_LABELS: Readonly<Record<string, string>> = {
  current_level: 'Trình độ hiện tại',
  target_course: 'Khóa học mục tiêu',
  learning_goal: 'Mục tiêu học tập',
  preferred_schedule: 'Lịch học mong muốn',
  expected_start_date: 'Dự kiến khai giảng',
};

export function formatVnd(minor: number | null | undefined): string {
  if (typeof minor !== 'number' || !Number.isFinite(minor)) return 'UNKNOWN';
  return new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND', maximumFractionDigits: 0 }).format(minor);
}
