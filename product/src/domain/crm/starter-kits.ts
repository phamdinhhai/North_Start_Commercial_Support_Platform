/**
 * Wave 7 — Layer 3 Versioned CRM Starter Kits.
 *
 * Pure frozen domain configuration bundles (zero industry code forks).
 * - ADR-011 (CE-1): Pipeline stages, optional levelCode, and sub-status reasons never mutate canonical Lead state.
 * - I-08: Intake stages NEVER require mandatory exit fields; contextual mandatory fields apply only on downstream stage exit with UNKNOWN exception support.
 */

import type {
  CrmCanonicalStateHint,
  CrmCustomFieldDefinition,
  CrmCustomFieldType,
  CrmOperatingMode,
  CrmPipelineDefinition,
  CrmPipelineStageDefinition,
  CrmStageSubStatusReasons,
  CrmStarterKitDefinition,
  CrmWorkspaceProfile,
} from './crm.types';
import { EDUCATION_DEFAULT_CUSTOM_FIELDS, EDUCATION_STARTER_COURSES } from './education-profile';

export const STARTER_KIT_GENERAL_SALES_KEY = 'general_sales_default';
export const STARTER_KIT_EDUCATION_SASHI_KEY = 'education_telesales_sashi';
export const STARTER_KIT_B2B_CONSULTATIVE_KEY = 'b2b_consultative_sales';
export const STARTER_KIT_RETAIL_B2C_KEY = 'retail_b2c_high_volume';

export type CrmStarterKitKey =
  | typeof STARTER_KIT_GENERAL_SALES_KEY
  | typeof STARTER_KIT_EDUCATION_SASHI_KEY
  | typeof STARTER_KIT_B2B_CONSULTATIVE_KEY
  | typeof STARTER_KIT_RETAIL_B2C_KEY;

function freezeField(
  key: string,
  label: string,
  type: CrmCustomFieldType,
  options?: readonly string[],
): CrmCustomFieldDefinition {
  return Object.freeze({
    key,
    label,
    type,
    required: false,
    tier: 'standard',
    sensitivity: 'internal',
    reportEligible: true,
    deprecated: false,
    defaultVisibleInCockpit: true,
    ...(options ? { options: Object.freeze(options) } : {}),
  });
}

function freezeStage(spec: {
  key: string;
  label: string;
  order: number;
  canonicalStateHint: CrmCanonicalStateHint;
  levelCode: string | null;
  probabilityPct: number;
  rottingAfterDays: number | null;
  mandatoryFieldsOnExit?: readonly string[];
  subStatusReasons?: CrmStageSubStatusReasons;
  isTerminal?: boolean;
}): CrmPipelineStageDefinition {
  return Object.freeze({
    key: spec.key,
    label: spec.label,
    order: spec.order,
    canonicalStateHint: spec.canonicalStateHint,
    levelCode: spec.levelCode,
    probabilityPct: spec.probabilityPct,
    rottingAfterDays: spec.rottingAfterDays,
    mandatoryFieldsOnExit: Object.freeze(spec.mandatoryFieldsOnExit ?? []),
    ...(spec.subStatusReasons ? { subStatusReasons: spec.subStatusReasons } : {}),
    isTerminal: spec.isTerminal ?? false,
  });
}

// ----------------------------------------------------------------------------
// 1. General Sales Default (Clean 5-stage human-readable, NO levelCode)
// ----------------------------------------------------------------------------

const GENERAL_REASONS: CrmStageSubStatusReasons = Object.freeze({
  delay: Object.freeze(['Requested callback later', 'Awaiting internal approval', 'Budget review pending']),
  cancel: Object.freeze(['No longer interested', 'Chose competitor', 'Invalid contact / Unreachable']),
});

const GENERAL_PIPELINE: CrmPipelineDefinition = Object.freeze({
  id: 'general-sales-default',
  name: 'Standard Sales Pipeline',
  stages: Object.freeze([
    freezeStage({ key: 'new_inquiry', label: 'New Inquiry', order: 1, canonicalStateHint: 'New', levelCode: null, probabilityPct: 10, rottingAfterDays: 2, subStatusReasons: GENERAL_REASONS }),
    freezeStage({ key: 'qualified', label: 'Qualified', order: 2, canonicalStateHint: 'Contacting', levelCode: null, probabilityPct: 35, rottingAfterDays: 4, subStatusReasons: GENERAL_REASONS }),
    freezeStage({ key: 'proposal_sent', label: 'Proposal Sent', order: 3, canonicalStateHint: 'Follow-up', levelCode: null, probabilityPct: 65, rottingAfterDays: 7, mandatoryFieldsOnExit: ['expected_budget'], subStatusReasons: GENERAL_REASONS }),
    freezeStage({ key: 'won_claimed', label: 'Won (Claimed)', order: 4, canonicalStateHint: 'Won', levelCode: null, probabilityPct: 100, rottingAfterDays: null, isTerminal: true }),
    freezeStage({ key: 'lost_closed', label: 'Lost / Closed', order: 5, canonicalStateHint: 'Lost', levelCode: null, probabilityPct: 0, rottingAfterDays: null, isTerminal: true }),
  ]),
});

export const GENERAL_SALES_STARTER_KIT: CrmStarterKitDefinition = Object.freeze({
  key: STARTER_KIT_GENERAL_SALES_KEY,
  version: '1.0.0',
  displayName: 'General Sales (Standard 5-Stage)',
  description: 'Clean human-readable 5-stage sales pipeline with light standard fields and standard cockpit layout.',
  layoutPreset: 'standard_cockpit',
  branchesEnabled: false,
  slaRottingDefaults: Object.freeze({ warningRatio: 0.75, defaultRottingDays: 5 }),
  customFields: Object.freeze([
    freezeField('expected_budget', 'Expected Budget', 'number'),
    freezeField('decision_timeline', 'Decision Timeline', 'select', ['Immediate (< 2 weeks)', 'This Month', 'This Quarter', 'Exploring / Later']),
  ]),
  pipelines: Object.freeze([GENERAL_PIPELINE]),
  starterCatalogItems: Object.freeze([]),
  recommendedSmartViews: Object.freeze([
    Object.freeze({
      name: 'New Inquiries',
      entityKind: 'deal',
      filters: Object.freeze({ pipelineId: 'general-sales-default', stageKeys: Object.freeze(['new_inquiry']) }),
      displayPrefs: Object.freeze({ layoutPreset: 'standard_cockpit', sortBy: 'stageEnteredAt', sortDirection: 'asc' }),
      isPinned: true,
    }),
    Object.freeze({
      name: 'Rotting Deals (SLA Risk)',
      entityKind: 'deal',
      filters: Object.freeze({ pipelineId: 'general-sales-default', onlyRotting: true }),
      displayPrefs: Object.freeze({ layoutPreset: 'standard_cockpit', sortBy: 'stageEnteredAt', sortDirection: 'asc' }),
      isPinned: true,
    }),
  ]),
});

// ----------------------------------------------------------------------------
// 2. Education Telesales (Sashi-inspired L0–L8 + delay/cancel + contextual gates)
// ----------------------------------------------------------------------------

const SASHI_REASONS: CrmStageSubStatusReasons = Object.freeze({
  delay: Object.freeze(['Hẹn gọi lại sau', 'Chờ hỏi phụ huynh', 'Chưa đủ ngân sách', 'Chờ lịch khai giảng phù hợp']),
  cancel: Object.freeze(['Sai số / Không nhu cầu', 'Đã đăng ký nơi khác', 'Không nghe máy nhiều lần', 'Không phù hợp độ tuổi / trình độ']),
});

const EDUCATION_SASHI_PIPELINE: CrmPipelineDefinition = Object.freeze({
  id: 'edu-telesales-sashi',
  name: 'Tuyển sinh & Telesales (L0–L8)',
  stages: Object.freeze([
    freezeStage({ key: 'c3_l0_new', label: 'C3/L0 — Tiếp nhận mới', order: 1, canonicalStateHint: 'New', levelCode: 'L0', probabilityPct: 5, rottingAfterDays: 1, subStatusReasons: SASHI_REASONS }),
    freezeStage({ key: 'l1_contacted', label: 'L1 — Đã liên hệ / Khai thác nhu cầu', order: 2, canonicalStateHint: 'Contacting', levelCode: 'L1', probabilityPct: 15, rottingAfterDays: 2, subStatusReasons: SASHI_REASONS }),
    freezeStage({ key: 'l2_assessment', label: 'L2 — Kiểm tra trình độ / Học thử', order: 3, canonicalStateHint: 'Contacting', levelCode: 'L2', probabilityPct: 30, rottingAfterDays: 3, mandatoryFieldsOnExit: ['current_level'], subStatusReasons: SASHI_REASONS }),
    freezeStage({ key: 'l4_counseling', label: 'L4 — Tư vấn lộ trình & Học phí', order: 4, canonicalStateHint: 'Follow-up', levelCode: 'L4', probabilityPct: 55, rottingAfterDays: 4, mandatoryFieldsOnExit: ['target_course'], subStatusReasons: SASHI_REASONS }),
    freezeStage({ key: 'l6_deposit_pending', label: 'L6 — Chốt đăng ký / Chờ đặt cọc', order: 5, canonicalStateHint: 'Follow-up', levelCode: 'L6', probabilityPct: 80, rottingAfterDays: 5, subStatusReasons: SASHI_REASONS }),
    freezeStage({ key: 'l7_enrolled_claimed', label: 'L7 — Đã đóng cọc / Xếp lớp', order: 6, canonicalStateHint: 'Follow-up', levelCode: 'L7', probabilityPct: 95, rottingAfterDays: 7, subStatusReasons: SASHI_REASONS }),
    freezeStage({ key: 'l8_completed_won', label: 'L8 — Hoàn tất nhập học (Chờ đối soát)', order: 7, canonicalStateHint: 'Won', levelCode: 'L8', probabilityPct: 100, rottingAfterDays: null, isTerminal: true }),
  ]),
});

export const EDUCATION_SASHI_STARTER_KIT: CrmStarterKitDefinition = Object.freeze({
  key: STARTER_KIT_EDUCATION_SASHI_KEY,
  version: '1.0.0',
  displayName: 'Education & Telesales (Sashi L0–L8)',
  description: 'High-velocity education admissions pipeline with L0–L8 level codes, delay/cancel reasons, contextual exit gates, and starter courses.',
  layoutPreset: 'telesales_high_velocity',
  branchesEnabled: true,
  slaRottingDefaults: Object.freeze({ warningRatio: 0.75, defaultRottingDays: 3 }),
  customFields: EDUCATION_DEFAULT_CUSTOM_FIELDS,
  pipelines: Object.freeze([EDUCATION_SASHI_PIPELINE]),
  starterCatalogItems: EDUCATION_STARTER_COURSES,
  recommendedSmartViews: Object.freeze([
    Object.freeze({
      name: 'C3/L0 — Cần gọi ngay',
      entityKind: 'deal',
      filters: Object.freeze({ pipelineId: 'edu-telesales-sashi', stageKeys: Object.freeze(['c3_l0_new']) }),
      displayPrefs: Object.freeze({ layoutPreset: 'telesales_high_velocity', sortBy: 'stageEnteredAt', sortDirection: 'asc' }),
      isPinned: true,
    }),
    Object.freeze({
      name: 'Học viên Delay — Hẹn gọi lại',
      entityKind: 'deal',
      filters: Object.freeze({ pipelineId: 'edu-telesales-sashi', onlyDelay: true }),
      displayPrefs: Object.freeze({ layoutPreset: 'telesales_high_velocity', sortBy: 'updatedAt', sortDirection: 'desc' }),
      isPinned: true,
    }),
    Object.freeze({
      name: 'Cơ hội quá hạn SLA (Rotting)',
      entityKind: 'deal',
      filters: Object.freeze({ pipelineId: 'edu-telesales-sashi', onlyRotting: true }),
      displayPrefs: Object.freeze({ layoutPreset: 'telesales_high_velocity', sortBy: 'stageEnteredAt', sortDirection: 'asc' }),
      isPinned: true,
    }),
  ]),
});

// ----------------------------------------------------------------------------
// 3. B2B Consultative Sales (Different sales model purely via typed config)
// ----------------------------------------------------------------------------

const B2B_REASONS: CrmStageSubStatusReasons = Object.freeze({
  delay: Object.freeze(['Waiting on security/legal review', 'Budget frozen until next quarter', 'Stakeholder reschedule']),
  cancel: Object.freeze(['Lost to competitor', 'No executive sponsor', 'Project cancelled']),
});

const B2B_CONSULTATIVE_PIPELINE: CrmPipelineDefinition = Object.freeze({
  id: 'b2b-consultative-default',
  name: 'B2B Consultative Pipeline',
  stages: Object.freeze([
    freezeStage({ key: 'discovery', label: 'Discovery', order: 1, canonicalStateHint: 'New', levelCode: null, probabilityPct: 10, rottingAfterDays: 5, subStatusReasons: B2B_REASONS }),
    freezeStage({ key: 'solution_design', label: 'Solution Design', order: 2, canonicalStateHint: 'Contacting', levelCode: null, probabilityPct: 30, rottingAfterDays: 7, mandatoryFieldsOnExit: ['company_size'], subStatusReasons: B2B_REASONS }),
    freezeStage({ key: 'proposal_review', label: 'Proposal Review', order: 3, canonicalStateHint: 'Follow-up', levelCode: null, probabilityPct: 55, rottingAfterDays: 10, mandatoryFieldsOnExit: ['decision_maker_role', 'implementation_quarter'], subStatusReasons: B2B_REASONS }),
    freezeStage({ key: 'negotiation', label: 'Negotiation', order: 4, canonicalStateHint: 'Follow-up', levelCode: null, probabilityPct: 80, rottingAfterDays: 10, mandatoryFieldsOnExit: ['implementation_quarter'], subStatusReasons: B2B_REASONS }),
    freezeStage({ key: 'closed_won_claimed', label: 'Closed Won (Claimed)', order: 5, canonicalStateHint: 'Won', levelCode: null, probabilityPct: 100, rottingAfterDays: null, isTerminal: true }),
    freezeStage({ key: 'closed_lost', label: 'Closed Lost', order: 6, canonicalStateHint: 'Lost', levelCode: null, probabilityPct: 0, rottingAfterDays: null, isTerminal: true }),
  ]),
});

export const B2B_CONSULTATIVE_STARTER_KIT: CrmStarterKitDefinition = Object.freeze({
  key: STARTER_KIT_B2B_CONSULTATIVE_KEY,
  version: '1.0.0',
  displayName: 'B2B Consultative Sales',
  description: 'Multi-stakeholder B2B consultative pipeline with solution design, proposal review, negotiation gates, and consultative cockpit preset.',
  layoutPreset: 'consultative_b2b',
  branchesEnabled: false,
  slaRottingDefaults: Object.freeze({ warningRatio: 0.75, defaultRottingDays: 10 }),
  customFields: Object.freeze([
    freezeField('company_size', 'Company Size', 'select', ['1–50', '51–200', '201–1000', '1000+']),
    freezeField('decision_maker_role', 'Decision Maker Role', 'text'),
    freezeField('implementation_quarter', 'Target Implementation Quarter', 'select', ['Q1', 'Q2', 'Q3', 'Q4', 'TBD']),
  ]),
  pipelines: Object.freeze([B2B_CONSULTATIVE_PIPELINE]),
  starterCatalogItems: Object.freeze([]),
  recommendedSmartViews: Object.freeze([
    Object.freeze({
      name: 'Active Negotiation & Proposal',
      entityKind: 'deal',
      filters: Object.freeze({ pipelineId: 'b2b-consultative-default', stageKeys: Object.freeze(['proposal_review', 'negotiation']) }),
      displayPrefs: Object.freeze({ layoutPreset: 'consultative_b2b', sortBy: 'expectedValueMinor', sortDirection: 'desc' }),
      isPinned: true,
    }),
  ]),
});

export const RETAIL_B2C_STARTER_KIT: CrmStarterKitDefinition = Object.freeze({
  key: STARTER_KIT_RETAIL_B2C_KEY,
  version: '1.0.0',
  displayName: 'Bán lẻ đa kênh tốc độ cao (Retail B2C)',
  description: 'Quy trình bán lẻ nhanh cho đơn hàng trực tiếp, khuyến mãi theo nhóm sản phẩm và chăm sóc tái mua.',
  layoutPreset: 'telesales_high_velocity',
  branchesEnabled: true,
  slaRottingDefaults: Object.freeze({ warningRatio: 0.75, defaultRottingDays: 2 }),
  customFields: Object.freeze([
    freezeField('product_category', 'Nhóm sản phẩm quan tâm', 'text'),
    freezeField('delivery_area', 'Khu vực giao nhận', 'text'),
    freezeField('promotion_code', 'Mã ưu đãi áp dụng', 'text'),
  ]),
  pipelines: Object.freeze([
    Object.freeze({
      id: 'retail-b2c-default',
      name: 'Quy trình bán lẻ nhanh',
      stages: Object.freeze([
        freezeStage({ key: 'inquiry_intake', label: 'Tiếp nhận hỏi mua', order: 1, canonicalStateHint: 'New', levelCode: 'R1', probabilityPct: 20, rottingAfterDays: 1 }),
        freezeStage({ key: 'cart_quote', label: 'Tư vấn & chốt giỏ hàng', order: 2, canonicalStateHint: 'Contacting', levelCode: 'R2', probabilityPct: 60, rottingAfterDays: 2, mandatoryFieldsOnExit: ['product_category'] }),
        freezeStage({ key: 'order_confirmed', label: 'Đã xác nhận đơn', order: 3, canonicalStateHint: 'Won', levelCode: 'R3', probabilityPct: 100, rottingAfterDays: null, isTerminal: true }),
        freezeStage({ key: 'closed_lost', label: 'Không mua / Hủy', order: 4, canonicalStateHint: 'Lost', levelCode: 'R0', probabilityPct: 0, rottingAfterDays: null, isTerminal: true }),
      ]),
    }),
  ]),
  starterCatalogItems: Object.freeze([]),
  recommendedSmartViews: Object.freeze([
    Object.freeze({
      name: 'Đơn chờ chốt hôm nay',
      entityKind: 'deal',
      filters: Object.freeze({ pipelineId: 'retail-b2c-default', stageKeys: Object.freeze(['inquiry_intake', 'cart_quote']) }),
      displayPrefs: Object.freeze({ layoutPreset: 'telesales_high_velocity', sortBy: 'updatedAt', sortDirection: 'desc' }),
      isPinned: true,
    }),
  ]),
});

export const STARTER_KITS: readonly CrmStarterKitDefinition[] = Object.freeze([
  GENERAL_SALES_STARTER_KIT,
  EDUCATION_SASHI_STARTER_KIT,
  B2B_CONSULTATIVE_STARTER_KIT,
  RETAIL_B2C_STARTER_KIT,
]);

export function listStarterKits(): readonly CrmStarterKitDefinition[] {
  return STARTER_KITS;
}

export function getStarterKit(key: string): CrmStarterKitDefinition | null {
  return STARTER_KITS.find((kit) => kit.key === key) ?? null;
}

export interface MaterializeStarterKitOptions {
  readonly configVersion?: number;
  readonly operatingMode?: CrmOperatingMode;
  readonly updatedBy?: string | null;
  readonly updatedAt?: string | null;
}

export function materializeStarterKitProfile(
  workspaceId: string,
  key: string,
  options?: MaterializeStarterKitOptions,
): CrmWorkspaceProfile | null {
  const kit = getStarterKit(key);
  if (!kit) return null;

  return Object.freeze({
    workspaceId,
    profileKey: kit.key,
    starterKitKey: kit.key,
    displayName: kit.displayName,
    operatingMode: options?.operatingMode ?? 'native_crm',
    customFields: kit.customFields,
    pipelines: kit.pipelines,
    isDefault: false,
    updatedBy: options?.updatedBy ?? null,
    updatedAt: options?.updatedAt ?? null,
    configVersion: options?.configVersion ?? 1,
    layoutPreset: kit.layoutPreset,
    branchesEnabled: kit.branchesEnabled,
    slaRottingDefaults: kit.slaRottingDefaults,
  });
}

/**
 * Industry-neutral default workspace profile (CAP-W7-03 & ADR-010 2026-12-08 Addendum).
 * Any workspace without a saved profile override operates immediately on `general_sales_default`.
 */
export function createDefaultWorkspaceProfile(workspaceId: string): CrmWorkspaceProfile {
  const kit = GENERAL_SALES_STARTER_KIT;
  return Object.freeze({
    workspaceId,
    profileKey: kit.key,
    starterKitKey: kit.key,
    displayName: kit.displayName,
    operatingMode: 'native_crm',
    customFields: kit.customFields,
    pipelines: kit.pipelines,
    isDefault: true,
    updatedBy: null,
    updatedAt: null,
    configVersion: 1,
    layoutPreset: kit.layoutPreset,
    branchesEnabled: kit.branchesEnabled,
    slaRottingDefaults: kit.slaRottingDefaults,
  });
}
