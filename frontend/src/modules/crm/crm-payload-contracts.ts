/**
 * Native CRM Intake & Customer 360 request payload builders and RBAC helpers.
 * Aligned strictly with backend validators (`validateIntakeBody`,
 * `validateCreateCustomerBody`, `validateLinkLeadBody`, `validateUnlinkLeadBody`)
 * and `NativeCrmService` role gates (ADR-006, ADR-012, I-01, I-05, I-06, I-09, I-12).
 */

export const CRM_SOURCE_CHANNELS = [
  ['walk_in', 'Trực tiếp tại trung tâm'],
  ['hotline', 'Hotline / Điện thoại đến'],
  ['pancake', 'Pancake / Messenger'],
  ['zalo', 'Zalo'],
  ['website', 'Biểu mẫu Website'],
  ['meta', 'Meta Lead Ads'],
  ['tiktok', 'TikTok Lead'],
  ['csv_import', 'Nhập từ CSV'],
] as const;

export type CrmSourceChannelValue = (typeof CRM_SOURCE_CHANNELS)[number][0];

export const CRM_SOURCE_CHANNEL_SET: ReadonlySet<string> = new Set(
  CRM_SOURCE_CHANNELS.map(([value]) => value),
);

export type CrmContactPointKind = 'phone' | 'email' | 'zalo' | 'facebook' | 'other';

export interface CrmContactPointInput {
  readonly kind: CrmContactPointKind;
  readonly value: string;
  readonly isPrimary?: boolean;
}

export interface ManualLeadIntakeFormInput {
  readonly displayName: string;
  readonly sourceChannel: string;
  readonly phone?: string;
  readonly email?: string;
  readonly utterance: string;
  readonly customFieldValues?: Readonly<Record<string, unknown>>;
  readonly customFieldDefs?: ReadonlyArray<{
    readonly key: string;
    readonly label?: string;
    readonly type?: string;
    readonly required?: boolean;
    readonly mandatoryContext?: 'none' | 'intake' | 'qualification' | 'stage_exit' | 'action' | 'outcome';
    readonly deprecated?: boolean;
  }>;
  readonly currentLevel?: string;
  readonly targetCourse?: string;
  readonly learningGoal?: string;
  readonly preferredSchedule?: string;
  readonly expectedStartDate?: string;
  readonly createDeal?: boolean;
  readonly expectedValueMinor?: string;
}

export interface ManualLeadIntakePayload {
  readonly intakeMode: 'manual_capture';
  readonly displayName: string;
  readonly sourceChannel: CrmSourceChannelValue;
  readonly utterance: string;
  readonly phone?: string;
  readonly email?: string;
  readonly customFieldValues?: Readonly<Record<string, unknown>>;
  readonly createDeal?: true;
  readonly expectedValueMinor?: number;
}

export function buildManualLeadIntakePayload(
  input: ManualLeadIntakeFormInput,
): { readonly ok: true; readonly payload: ManualLeadIntakePayload } | { readonly ok: false; readonly error: string } {
  const displayName = input.displayName.trim();
  if (!displayName) {
    return { ok: false, error: 'Vui lòng nhập họ tên học viên / khách tiềm năng.' };
  }
  const utterance = input.utterance.trim();
  if (!utterance) {
    return { ok: false, error: 'Vui lòng nhập nội dung trao đổi / nhu cầu ban đầu (bằng chứng gốc theo I-12).' };
  }
  if (!CRM_SOURCE_CHANNEL_SET.has(input.sourceChannel)) {
    return { ok: false, error: 'Kênh tiếp nhận không hợp lệ.' };
  }

  const defByKey = new Map((input.customFieldDefs ?? []).map(d => [d.key, d]));
  const customFieldValues: Record<string, unknown> = {};
  if (input.customFieldValues) {
    for (const [k, v] of Object.entries(input.customFieldValues)) {
      if (v === undefined || v === null) continue;
      const def = defByKey.get(k);
      if (def?.type === 'boolean') {
        if (v === '' || (typeof v === 'string' && v.trim() === '')) continue;
        if (v === true || v === 'true') customFieldValues[k] = true;
        else if (v === false || v === 'false') customFieldValues[k] = false;
        else return { ok: false, error: `Trường "${def.label ?? k}" chỉ nhận giá trị Có, Không hoặc Chưa rõ (UNKNOWN).` };
      } else if (def?.type === 'number') {
        if (typeof v === 'string') {
          const trimmed = v.trim();
          if (trimmed === '') continue;
          const num = Number(trimmed);
          if (!Number.isFinite(num)) {
            return { ok: false, error: `Trường "${def.label ?? k}" phải là một số hợp lệ.` };
          }
          customFieldValues[k] = num;
        } else if (typeof v === 'number' && Number.isFinite(v)) {
          customFieldValues[k] = v;
        } else {
          return { ok: false, error: `Trường "${def.label ?? k}" phải là một số hợp lệ.` };
        }
      } else if (typeof v === 'string') {
        const trimmed = v.trim();
        if (trimmed !== '') customFieldValues[k] = trimmed;
      } else {
        customFieldValues[k] = v;
      }
    }
  }
  if (input.currentLevel?.trim()) customFieldValues.current_level = input.currentLevel.trim();
  if (input.targetCourse?.trim()) customFieldValues.target_course = input.targetCourse.trim();
  if (input.learningGoal?.trim()) customFieldValues.learning_goal = input.learningGoal.trim();
  if (input.preferredSchedule?.trim()) customFieldValues.preferred_schedule = input.preferredSchedule.trim();
  if (input.expectedStartDate?.trim()) customFieldValues.expected_start_date = input.expectedStartDate.trim();

  for (const def of input.customFieldDefs ?? []) {
    if (def.deprecated) continue;
    const requiredAtIntake = def.mandatoryContext !== undefined ? def.mandatoryContext === 'intake' : Boolean(def.required);
    if (requiredAtIntake && !(def.key in customFieldValues)) {
      return { ok: false, error: `Vui lòng điền trường bắt buộc khi tiếp nhận: ${def.label ?? def.key}.` };
    }
  }

  const rawValue = input.expectedValueMinor?.trim() ?? '';
  const parsedValue = rawValue ? Number(rawValue) : undefined;
  if (input.createDeal && rawValue && (!Number.isFinite(parsedValue) || (parsedValue ?? -1) < 0)) {
    return { ok: false, error: 'Giá trị học phí dự kiến (VND) phải là số không âm.' };
  }

  const phone = input.phone?.trim();
  const email = input.email?.trim();

  const payload: ManualLeadIntakePayload = {
    intakeMode: 'manual_capture',
    displayName,
    sourceChannel: input.sourceChannel as CrmSourceChannelValue,
    utterance,
    ...(phone ? { phone } : {}),
    ...(email ? { email } : {}),
    ...(Object.keys(customFieldValues).length > 0 ? { customFieldValues } : {}),
    ...(input.createDeal
      ? {
          createDeal: true,
          ...(parsedValue !== undefined ? { expectedValueMinor: Math.round(parsedValue) } : {}),
        }
      : {}),
  };

  return { ok: true, payload };
}

export interface CreateCustomerFormInput {
  readonly displayName: string;
  readonly phone?: string;
  readonly email?: string;
  readonly zaloHandle?: string;
  readonly facebookHandle?: string;
}

export interface CreateCustomerPayload {
  readonly displayName: string;
  readonly phone?: string;
  readonly email?: string;
  readonly contactPoints?: readonly CrmContactPointInput[];
}

export function buildCreateCustomerPayload(
  input: CreateCustomerFormInput,
): { readonly ok: true; readonly payload: CreateCustomerPayload } | { readonly ok: false; readonly error: string } {
  const displayName = input.displayName.trim();
  if (!displayName) {
    return { ok: false, error: 'Vui lòng nhập tên Khách hàng 360.' };
  }

  const phone = input.phone?.trim();
  const email = input.email?.trim();
  const zalo = input.zaloHandle?.trim();
  const facebook = input.facebookHandle?.trim();

  const contactPoints: CrmContactPointInput[] = [];
  if (zalo) contactPoints.push({ kind: 'zalo', value: zalo, isPrimary: !phone && !email });
  if (facebook) {
    contactPoints.push({
      kind: 'facebook',
      value: facebook,
      isPrimary: !phone && !email && contactPoints.length === 0,
    });
  }

  const payload: CreateCustomerPayload = {
    displayName,
    ...(phone ? { phone } : {}),
    ...(email ? { email } : {}),
    ...(contactPoints.length > 0 ? { contactPoints } : {}),
  };

  return { ok: true, payload };
}

export interface LinkLeadPayload {
  readonly leadId: string;
  readonly reason: string;
  readonly evidenceRef: string;
}

export interface UnlinkLeadPayload {
  readonly leadId: string;
  readonly reason: string;
}

export function buildCustomerLeadLinkPayload(input: {
  readonly mode: 'link' | 'unlink';
  readonly leadId: string;
  readonly reason: string;
  readonly evidenceRef?: string;
}):
  | { readonly ok: true; readonly endpoint: 'link-lead'; readonly payload: LinkLeadPayload }
  | { readonly ok: true; readonly endpoint: 'unlink-lead'; readonly payload: UnlinkLeadPayload }
  | { readonly ok: false; readonly error: string } {
  const leadId = input.leadId.trim();
  const reason = input.reason.trim();
  if (!leadId || !reason) {
    return { ok: false, error: 'Cần chọn Lead và ghi rõ lý do trước khi xác nhận.' };
  }
  if (input.mode === 'link') {
    const evidenceRef = (input.evidenceRef ?? '').trim();
    if (!evidenceRef) {
      return {
        ok: false,
        error: 'Cần nhập mã bằng chứng (evidenceRef) khi liên kết thủ công Customer ↔ Lead (ADR-012 / I-06).',
      };
    }
    return {
      ok: true,
      endpoint: 'link-lead',
      payload: { leadId, reason, evidenceRef },
    };
  }
  return {
    ok: true,
    endpoint: 'unlink-lead',
    payload: { leadId, reason },
  };
}

export interface CustomerDirectoryCapabilities {
  readonly canViewDirectory: boolean;
  readonly canCreateCustomer: boolean;
  readonly canManageLinks: boolean;
  readonly canCreateRepeatEpisode: boolean;
}

/**
 * Mirrors `NativeCrmService` & `CrmOperationsService` RBAC (ADR-006 / ADR-012):
 * - GET /v1/crm/customers, POST link-lead, POST unlink-lead: admin | manager
 * - POST /v1/crm/customers, POST repeat-episode: admin | manager | sales
 * - viewer: read-only denied on /v1/crm/customers
 */
export function resolveCustomerDirectoryCapabilities(role?: string | null): CustomerDirectoryCapabilities {
  const isManager = role === 'admin' || role === 'manager';
  const isIntake = isManager || role === 'sales';
  return {
    canViewDirectory: isManager,
    canCreateCustomer: isIntake,
    canManageLinks: isManager,
    canCreateRepeatEpisode: isIntake,
  };
}
