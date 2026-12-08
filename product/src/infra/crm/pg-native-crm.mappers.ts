import type {
  CrmContactPoint,
  CrmContactPointKind,
  CrmCustomFieldDefinition,
  CrmCustomer,
  CrmCustomerLeadLinkAction,
  CrmCustomerLeadLinkRecord,
  CrmDeal,
  CrmDealStageHistoryEntry,
  CrmIntakeMode,
  CrmLeadExtension,
  CrmOperatingMode,
  CrmPipelineDefinition,
  CrmProductCatalogItem,
  CrmSourceChannel,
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
}

export interface CrmDealRow {
  id: string;
  workspace_id: string;
  lead_id: string;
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
  });
}
