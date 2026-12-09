import type {
  CrmCustomFieldDefinition,
  CrmPipelineDefinition,
  CrmPipelineStageDefinition,
  CrmWorkspaceProfile,
} from './crm.types';

export const EDUCATION_PROFILE_KEY = 'education_training';
export const EDUCATION_PROFILE_DISPLAY_NAME = 'Giáo dục & Đào tạo (Tuyển sinh / Khóa học)';
export const EDUCATION_DEFAULT_PIPELINE_ID = 'edu-admissions-default';
export const EDUCATION_DEFAULT_PIPELINE_NAME = 'Tuyển sinh & Tư vấn Khóa học';
export const EDUCATION_DEFAULT_STAGE_KEY = 'inquiry_received';

export const EDUCATION_DEFAULT_CUSTOM_FIELDS: readonly CrmCustomFieldDefinition[] = Object.freeze([
  Object.freeze({
    key: 'current_level',
    label: 'Trình độ hiện tại',
    type: 'select',
    required: false,
    tier: 'standard',
    sensitivity: 'internal',
    reportEligible: true,
    deprecated: false,
    defaultVisibleInCockpit: true,
    options: Object.freeze([
      'Chưa biết',
      'Beginner / Mất gốc',
      'N5 / A1',
      'N4 / A2',
      'N3 / B1',
      'N2 / B2',
      'N1 / C1',
    ]),
  }),
  Object.freeze({
    key: 'target_course',
    label: 'Khóa học quan tâm',
    type: 'text',
    required: false,
    tier: 'standard',
    sensitivity: 'internal',
    reportEligible: true,
    deprecated: false,
    defaultVisibleInCockpit: true,
  }),
  Object.freeze({
    key: 'learning_goal',
    label: 'Mục tiêu học tập',
    type: 'select',
    required: false,
    tier: 'standard',
    sensitivity: 'internal',
    reportEligible: true,
    deprecated: false,
    defaultVisibleInCockpit: true,
    options: Object.freeze([
      'Giao tiếp / Kaiwa',
      'Thi chứng chỉ (JLPT/IELTS)',
      'Du học / Làm việc',
      'Doanh nghiệp đào tạo',
      'Khác',
    ]),
  }),
  Object.freeze({
    key: 'preferred_schedule',
    label: 'Lịch học mong muốn',
    type: 'text',
    required: false,
    tier: 'standard',
    sensitivity: 'internal',
    reportEligible: false,
    deprecated: false,
    defaultVisibleInCockpit: false,
  }),
  Object.freeze({
    key: 'expected_start_date',
    label: 'Dự kiến khai giảng',
    type: 'date',
    required: false,
    tier: 'standard',
    sensitivity: 'internal',
    reportEligible: true,
    deprecated: false,
    defaultVisibleInCockpit: false,
  }),
]);

export const EDUCATION_DEFAULT_SUB_STATUS_REASONS = Object.freeze({
  delay: Object.freeze([
    'Hẹn gọi lại sau',
    'Chờ hỏi phụ huynh',
    'Chưa đủ ngân sách',
    'Đang cân nhắc lịch học',
  ]),
  cancel: Object.freeze([
    'Sai số / Không nhu cầu',
    'Đã đăng ký nơi khác',
    'Không phù hợp chương trình',
  ]),
});

// ADR-011 (CE-1) — Configurable Education admissions stages; canonicalStateHint is informational only.
export const EDUCATION_DEFAULT_STAGES: readonly CrmPipelineStageDefinition[] = Object.freeze([
  Object.freeze({
    key: 'inquiry_received',
    label: '1. Tiếp nhận nhu cầu',
    order: 1,
    canonicalStateHint: 'New',
    levelCode: null,
    probabilityPct: 10,
    rottingAfterDays: 2,
    mandatoryFieldsOnExit: Object.freeze([]),
    subStatusReasons: EDUCATION_DEFAULT_SUB_STATUS_REASONS,
    isTerminal: false,
  }),
  Object.freeze({
    key: 'level_assessment',
    label: '2. Đánh giá trình độ / Xếp lớp',
    order: 2,
    canonicalStateHint: 'Contacting',
    levelCode: null,
    probabilityPct: 25,
    rottingAfterDays: 3,
    mandatoryFieldsOnExit: Object.freeze([]),
    subStatusReasons: EDUCATION_DEFAULT_SUB_STATUS_REASONS,
    isTerminal: false,
  }),
  Object.freeze({
    key: 'course_counseling',
    label: '3. Tư vấn lộ trình & Học phí',
    order: 3,
    canonicalStateHint: 'Follow-up',
    levelCode: null,
    probabilityPct: 50,
    rottingAfterDays: 5,
    mandatoryFieldsOnExit: Object.freeze([]),
    subStatusReasons: EDUCATION_DEFAULT_SUB_STATUS_REASONS,
    isTerminal: false,
  }),
  Object.freeze({
    key: 'awaiting_enrollment',
    label: '4. Chờ đăng ký / Đặt cọc',
    order: 4,
    canonicalStateHint: 'Follow-up',
    levelCode: null,
    probabilityPct: 75,
    rottingAfterDays: 7,
    mandatoryFieldsOnExit: Object.freeze([]),
    subStatusReasons: EDUCATION_DEFAULT_SUB_STATUS_REASONS,
    isTerminal: false,
  }),
  Object.freeze({
    key: 'enrolled_won',
    label: '5. Đã đăng ký nhập học',
    order: 5,
    canonicalStateHint: 'Won',
    levelCode: null,
    probabilityPct: 100,
    rottingAfterDays: null,
    mandatoryFieldsOnExit: Object.freeze([]),
    isTerminal: true,
  }),
  Object.freeze({
    key: 'deferred_lost',
    label: '6. Tạm hoãn / Chưa phù hợp',
    order: 6,
    canonicalStateHint: 'Lost',
    levelCode: null,
    probabilityPct: 0,
    rottingAfterDays: null,
    mandatoryFieldsOnExit: Object.freeze([]),
    isTerminal: true,
  }),
]);

export const EDUCATION_DEFAULT_PIPELINE: CrmPipelineDefinition = Object.freeze({
  id: EDUCATION_DEFAULT_PIPELINE_ID,
  name: EDUCATION_DEFAULT_PIPELINE_NAME,
  stages: EDUCATION_DEFAULT_STAGES,
});

export interface EducationStarterCourseSeed {
  readonly code: string;
  readonly name: string;
  readonly category: string;
  readonly priceMinor: number;
  readonly currency: string;
  readonly durationLabel: string;
  readonly active: boolean;
}

export const EDUCATION_STARTER_COURSES: readonly EducationStarterCourseSeed[] = Object.freeze([
  Object.freeze({
    code: 'KAIWA-SO-CAP',
    name: 'Kaiwa Sơ cấp (Giao tiếp thực chiến)',
    category: 'course',
    priceMinor: 4_500_000,
    currency: 'VND',
    durationLabel: '3 tháng (36 buổi)',
    active: true,
  }),
  Object.freeze({
    code: 'JLPT-N4',
    name: 'Luyện thi JLPT N4 Toàn diện',
    category: 'course',
    priceMinor: 5_800_000,
    currency: 'VND',
    durationLabel: '4 tháng (48 buổi)',
    active: true,
  }),
  Object.freeze({
    code: 'JLPT-N3',
    name: 'Luyện thi JLPT N3 Chuyên sâu',
    category: 'course',
    priceMinor: 7_200_000,
    currency: 'VND',
    durationLabel: '5 tháng (60 buổi)',
    active: true,
  }),
  Object.freeze({
    code: 'KAIWA-1-1',
    name: 'Kèm 1-1 Giao tiếp & Phỏng vấn (Kaiwa 1-1)',
    category: 'course',
    priceMinor: 12_000_000,
    currency: 'VND',
    durationLabel: '30 buổi linh hoạt',
    active: true,
  }),
]);

/** Deterministic Education/Training default profile for any workspace without custom override. */
export function createDefaultEducationProfile(workspaceId: string): CrmWorkspaceProfile {
  return Object.freeze({
    workspaceId,
    profileKey: EDUCATION_PROFILE_KEY,
    displayName: EDUCATION_PROFILE_DISPLAY_NAME,
    operatingMode: 'native_crm',
    customFields: EDUCATION_DEFAULT_CUSTOM_FIELDS,
    pipelines: Object.freeze([EDUCATION_DEFAULT_PIPELINE]),
    isDefault: true,
    updatedBy: null,
    updatedAt: null,
    starterKitKey: EDUCATION_PROFILE_KEY,
    configVersion: 1,
    layoutPreset: 'standard_cockpit',
    branchesEnabled: false,
    slaRottingDefaults: Object.freeze({
      warningRatio: 0.75,
      defaultRottingDays: 5,
    }),
  });
}

export function resolvePipeline(
  profile: CrmWorkspaceProfile,
  pipelineId?: string,
): CrmPipelineDefinition | null {
  if (pipelineId) {
    return profile.pipelines.find((p) => p.id === pipelineId) ?? null;
  }
  return (
    profile.pipelines.find((p) => p.id === EDUCATION_DEFAULT_PIPELINE_ID) ??
    profile.pipelines[0] ??
    null
  );
}

export function findPipelineStage(
  profile: CrmWorkspaceProfile,
  pipelineId: string,
  stageKey: string,
): CrmPipelineStageDefinition | null {
  const pipeline = profile.pipelines.find((p) => p.id === pipelineId);
  if (!pipeline) return null;
  return pipeline.stages.find((s) => s.key === stageKey) ?? null;
}
