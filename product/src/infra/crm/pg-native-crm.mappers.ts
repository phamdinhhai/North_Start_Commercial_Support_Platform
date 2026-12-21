import type {
  CrmCockpitLayoutPreset,
  CrmContactPoint,
  CrmContactPointKind,
  CrmCustomFieldDefinition,
  CrmCustomer,
  CrmCustomerLeadLinkAction,
  CrmCustomerLeadLinkRecord,
  CrmDeal,
  CrmDealStageHistoryEntry,
  CrmEpisodeKind,
  CrmIntakeMode,
  CrmLeadExtension,
  CrmOperatingMode,
  CrmPipelineDefinition,
  CrmProductCatalogItem,
  CrmSlaRottingDefaults,
  CrmSourceChannel,
  CrmSubStatusCategory,
  CrmWorkspaceProfile,
} from '../../domain/crm/crm.types';
import type { CrmLeadExtensionRecord } from '../../ports/native-crm';

export const toIso = (value: Date | string): string =>
  value instanceof Date ? value.toISOString() : new Date(value).toISOString();

export const toNullableIso = (value: Date | string | null): string | null =>
  value === null ? null : toIso(value);

export interface CrmWorkspaceProfileRow {
  workspace_id: string;
  profile_key: string;
  display_name: string;
  operating_mode: CrmOperatingMode;
  custom_fields: CrmCustomFieldDefinition[];
  pipelines: CrmPipelineDefinition[];
  updated_by: string;
  created_at: Date | string;
  updated_at: Date | string;
  starter_kit_key?: string;
  config_version?: number;
  layout_preset?: CrmCockpitLayoutPreset;
  branches_enabled?: boolean;
  sla_rotting_defaults?: CrmSlaRottingDefaults;
}

export interface CrmProductCatalogRow {
  id: string;
  workspace_id: string;
  code: string;
  name: string;
  category: string;
  price_minor: string | number;
  currency: string;
  duration_label: string | null;
  active: boolean;
  created_by: string;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface CrmCustomerRow {
  id: string;
  workspace_id: string;
  display_name: string;
  notes: string | null;
  custom_fields: Record<string, unknown>;
  created_by: string;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface CrmContactPointRow {
  id: string;
  workspace_id: string;
  customer_id: string;
  kind: CrmContactPointKind;
  normalized_value: string;
  masked_value: string;
  is_primary: boolean;
  created_by: string;
  created_at: Date | string;
}

export interface CrmCustomerLeadLinkRow {
  id: string;
  workspace_id: string;
  customer_id: string;
  lead_id: string;
  action: CrmCustomerLeadLinkAction;
  reason: string;
  evidence_ref: string | null;
  supersedes_link_id: string | null;
  actor_id: string;
  recorded_at: Date | string;
}

export interface CrmLeadExtensionRow {
  workspace_id: string;
  lead_id: string;
  intake_mode: CrmIntakeMode;
  source_channel: CrmSourceChannel;
  conversation_id: string | null;
  connection_id: string | null;
  phone_normalized: string | null;
  phone_masked: string | null;
  email_normalized: string | null;
  email_masked: string | null;
  custom_field_values: Record<string, unknown>;
  is_synthetic: boolean;
  created_by: string;
  created_at: Date | string;
  updated_at: Date | string;
  branch_id?: string | null;
}

export interface CrmDealRow {
  id: string;
  workspace_id: string;
  lead_id: string;
  lead_display_name?: string | null;
  customer_id: string | null;
  product_id: string | null;
  pipeline_id: string;
  stage_key: string;
  title: string;
  expected_value_minor: string | number;
  currency: string;
  custom_field_values: Record<string, unknown>;
  created_by: string;
  created_at: Date | string;
  updated_at: Date | string;
  sub_status_category?: CrmSubStatusCategory;
  sub_status_reason?: string | null;
  stage_entered_at?: Date | string;
  branch_id?: string | null;
  episode_kind?: CrmEpisodeKind;
  parent_deal_id?: string | null;
  owner_user_id?: string | null;
  expected_close_date?: Date | string | null;
  forecast_category?: 'pipeline' | 'best_case' | 'commit' | 'omitted';
  alternative_group_id?: string | null;
}

export interface CrmDealStageHistoryRow {
  id: string;
  workspace_id: string;
  deal_id: string;
  pipeline_id: string;
  from_stage_key: string | null;
  to_stage_key: string;
  reason: string | null;
  actor_id: string;
  recorded_at: Date | string;
  from_sub_status_category?: CrmSubStatusCategory | null;
  to_sub_status_category?: CrmSubStatusCategory;
  to_sub_status_reason?: string | null;
  config_version?: number;
  unknown_exceptions?: Record<string, string>;
}

export function mapWorkspaceProfile(row: CrmWorkspaceProfileRow): CrmWorkspaceProfile {
  return Object.freeze({
    workspaceId: row.workspace_id,
    profileKey: row.profile_key,
    displayName: row.display_name,
    operatingMode: row.operating_mode,
    customFields: Array.isArray(row.custom_fields) ? row.custom_fields : [],
    pipelines: Array.isArray(row.pipelines) ? row.pipelines : [],
    isDefault: false,
    updatedBy: row.updated_by,
    updatedAt: toIso(row.updated_at),
    starterKitKey: row.starter_kit_key ?? row.profile_key,
    configVersion: typeof row.config_version === 'number' ? row.config_version : 1,
    layoutPreset: row.layout_preset ?? 'standard_cockpit',
    branchesEnabled: Boolean(row.branches_enabled),
    slaRottingDefaults: row.sla_rotting_defaults ?? {},
  });
}

export function mapProductCatalog(row: CrmProductCatalogRow): CrmProductCatalogItem {
  return Object.freeze({
    id: row.id,
    workspaceId: row.workspace_id,
    code: row.code,
    name: row.name,
    category: row.category,
    priceMinor: Number(row.price_minor),
    currency: row.currency,
    durationLabel: row.duration_label,
    active: Boolean(row.active),
    createdBy: row.created_by,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  });
}

export function mapCustomer(row: CrmCustomerRow): CrmCustomer {
  return Object.freeze({
    id: row.id,
    workspaceId: row.workspace_id,
    displayName: row.display_name,
    notes: row.notes,
    customFields: row.custom_fields ?? {},
    createdBy: row.created_by,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  });
}

export function mapContactPoint(row: CrmContactPointRow): CrmContactPoint {
  return Object.freeze({
    id: row.id,
    workspaceId: row.workspace_id,
    customerId: row.customer_id,
    kind: row.kind,
    maskedValue: row.masked_value,
    isPrimary: Boolean(row.is_primary),
    createdBy: row.created_by,
    createdAt: toIso(row.created_at),
  });
}

export function mapCustomerLeadLink(row: CrmCustomerLeadLinkRow): CrmCustomerLeadLinkRecord {
  return Object.freeze({
    id: row.id,
    workspaceId: row.workspace_id,
    customerId: row.customer_id,
    leadId: row.lead_id,
    action: row.action,
    reason: row.reason,
    evidenceRef: row.evidence_ref,
    supersedesLinkId: row.supersedes_link_id,
    actorId: row.actor_id,
    recordedAt: toIso(row.recorded_at),
  });
}

export function mapLeadExtension(row: CrmLeadExtensionRow): CrmLeadExtension {
  return Object.freeze({
    workspaceId: row.workspace_id,
    leadId: row.lead_id,
    intakeMode: row.intake_mode,
    sourceChannel: row.source_channel,
    conversationId: row.conversation_id,
    connectionId: row.connection_id,
    phoneMasked: row.phone_masked,
    emailMasked: row.email_masked,
    customFieldValues: row.custom_field_values ?? {},
    isSynthetic: Boolean(row.is_synthetic),
    createdBy: row.created_by,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
    branchId: row.branch_id ?? null,
  });
}

export function mapLeadExtensionRecord(row: CrmLeadExtensionRow): CrmLeadExtensionRecord {
  return Object.freeze({
    extension: mapLeadExtension(row),
    phoneNormalized: row.phone_normalized,
    emailNormalized: row.email_normalized,
  });
}

export function mapDeal(row: CrmDealRow): CrmDeal {
  return Object.freeze({
    id: row.id,
    workspaceId: row.workspace_id,
    leadId: row.lead_id,
    ...(row.lead_display_name ? { leadDisplayName: row.lead_display_name } : {}),
    customerId: row.customer_id,
    productId: row.product_id,
    pipelineId: row.pipeline_id,
    stageKey: row.stage_key,
    title: row.title,
    expectedValueMinor: Number(row.expected_value_minor),
    currency: row.currency,
    customFieldValues: row.custom_field_values ?? {},
    createdBy: row.created_by,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
    subStatusCategory: row.sub_status_category ?? 'active',
    subStatusReason: row.sub_status_reason ?? null,
    stageEnteredAt: row.stage_entered_at ? toIso(row.stage_entered_at) : toIso(row.updated_at),
    branchId: row.branch_id ?? null,
    episodeKind: row.episode_kind ?? 'initial',
    parentDealId: row.parent_deal_id ?? null,
    ownerUserId: row.owner_user_id ?? null,
    expectedCloseDate: row.expected_close_date
      ? (row.expected_close_date instanceof Date ? row.expected_close_date.toISOString().slice(0, 10) : String(row.expected_close_date).slice(0, 10))
      : null,
    forecastCategory: row.forecast_category ?? 'pipeline',
    alternativeGroupId: row.alternative_group_id ?? null,
  });
}

export function mapDealStageHistory(row: CrmDealStageHistoryRow): CrmDealStageHistoryEntry {
  return Object.freeze({
    id: row.id,
    workspaceId: row.workspace_id,
    dealId: row.deal_id,
    pipelineId: row.pipeline_id,
    fromStageKey: row.from_stage_key,
    toStageKey: row.to_stage_key,
    reason: row.reason,
    actorId: row.actor_id,
    recordedAt: toIso(row.recorded_at),
    fromSubStatusCategory: row.from_sub_status_category ?? null,
    toSubStatusCategory: row.to_sub_status_category ?? 'active',
    toSubStatusReason: row.to_sub_status_reason ?? null,
    configVersion: typeof row.config_version === 'number' ? row.config_version : 1,
    unknownExceptions: row.unknown_exceptions ?? {},
  });
}
