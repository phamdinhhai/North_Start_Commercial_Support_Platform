/**
 * ADR-006-Compliant Functional Permission Bundles & Effective Permission Evaluator (P04).
 *
 * Canonical frozen base roles remain strictly: `admin`, `manager`, `sales`, `viewer`.
 * Functional bundles (Marketing Manager, Sales Manager, CSKH Agent, Finance Reviewer, etc.)
 * may ONLY specialize or narrow privileges within the actor's base role ceiling —
 * they NEVER escalate above ADR-006 ceilings.
 */
export type CanonicalBaseRole = 'admin' | 'manager' | 'sales' | 'viewer';

export type EnterpriseCapability =
  | 'workspace:admin'
  | 'membership:manage'
  | 'org:manage'
  | 'kill_switch:manage'
  | 'data:export_delete'
  | 'crm:lead_read_workspace'
  | 'crm:lead_read_assigned'
  | 'crm:lead_write'
  | 'crm:lead_claim'
  | 'crm:lead_reclaim'
  | 'crm:outcome_mutate'
  | 'crm:identity_merge_approve'
  | 'pricing:policy_write'
  | 'sales:quote_order_write'
  | 'sales:discount_approve'
  | 'revenue:payment_record'
  | 'revenue:payment_corroborate'
  | 'revenue:read'
  | 'ads:read'
  | 'ads:optimization_manage'
  | 'inbox:read_assigned'
  | 'inbox:manage_sla'
  | 'service:case_write'
  | 'service:onboarding_retention_write'
  | 'service:consent_manage'
  | 'ai:copilot_use'
  | 'ai:proposal_review'
  | 'ai:model_admin'
  | 'automation:author_draft'
  | 'automation:activate';

export interface PermissionBundleSpec {
  readonly key: string;
  readonly labelVi: string;
  readonly baseRoleCeiling: CanonicalBaseRole;
  readonly allowed: readonly EnterpriseCapability[];
  readonly denied: readonly EnterpriseCapability[];
}

export const BASE_ROLE_CEILINGS: Readonly<Record<CanonicalBaseRole, readonly EnterpriseCapability[]>> = Object.freeze({
  admin: Object.freeze<readonly EnterpriseCapability[]>([
    'workspace:admin', 'membership:manage', 'org:manage', 'kill_switch:manage', 'data:export_delete',
    'crm:lead_read_workspace', 'crm:lead_read_assigned', 'crm:lead_write', 'crm:lead_claim', 'crm:lead_reclaim',
    'crm:outcome_mutate', 'crm:identity_merge_approve', 'pricing:policy_write', 'sales:quote_order_write',
    'sales:discount_approve', 'revenue:payment_record', 'revenue:payment_corroborate', 'revenue:read',
    'ads:read', 'ads:optimization_manage', 'inbox:read_assigned', 'inbox:manage_sla',
    'service:case_write', 'service:onboarding_retention_write', 'service:consent_manage',
    'ai:copilot_use', 'ai:proposal_review', 'ai:model_admin', 'automation:author_draft', 'automation:activate',
  ]),
  manager: Object.freeze<readonly EnterpriseCapability[]>([
    'org:manage', 'membership:manage',
    'crm:lead_read_workspace', 'crm:lead_read_assigned', 'crm:lead_write', 'crm:lead_claim', 'crm:lead_reclaim',
    'crm:outcome_mutate', 'crm:identity_merge_approve', 'pricing:policy_write', 'sales:quote_order_write',
    'sales:discount_approve', 'revenue:payment_record', 'revenue:payment_corroborate', 'revenue:read',
    'ads:read', 'ads:optimization_manage', 'inbox:read_assigned', 'inbox:manage_sla',
    'service:case_write', 'service:onboarding_retention_write', 'service:consent_manage',
    'ai:copilot_use', 'ai:proposal_review', 'ai:model_admin', 'automation:author_draft', 'automation:activate',
  ]),
  sales: Object.freeze<readonly EnterpriseCapability[]>([
    'crm:lead_read_assigned', 'crm:lead_write', 'crm:lead_claim', 'crm:outcome_mutate',
    'sales:quote_order_write', 'revenue:payment_record', 'revenue:read', 'ads:read',
    'inbox:read_assigned', 'service:case_write', 'service:onboarding_retention_write', 'service:consent_manage',
    'ai:copilot_use',
  ]),
  viewer: Object.freeze<readonly EnterpriseCapability[]>([
    'crm:lead_read_assigned', 'revenue:read', 'ads:read', 'ai:copilot_use',
  ]),
});

const BUNDLE_DEFS: PermissionBundleSpec[] = [
  {
    key: 'workspace_admin',
    labelVi: 'Quản trị viên không gian (Toàn quyền)',
    baseRoleCeiling: 'admin',
    allowed: BASE_ROLE_CEILINGS.admin,
    denied: [],
  },
  {
    key: 'sales_manager',
    labelVi: 'Quản lý Kinh doanh (Sales Manager)',
    baseRoleCeiling: 'manager',
    allowed: [
      'crm:lead_read_workspace', 'crm:lead_read_assigned', 'crm:lead_write', 'crm:lead_claim',
      'crm:lead_reclaim', 'crm:outcome_mutate', 'sales:quote_order_write', 'sales:discount_approve',
      'revenue:payment_record', 'revenue:read', 'ads:read', 'inbox:read_assigned', 'inbox:manage_sla',
      'ai:copilot_use', 'ai:proposal_review', 'automation:author_draft',
    ],
    denied: ['kill_switch:manage', 'membership:manage', 'revenue:payment_corroborate', 'pricing:policy_write'],
  },
  {
    key: 'marketing_manager',
    labelVi: 'Quản lý Marketing & Quảng cáo',
    baseRoleCeiling: 'manager',
    allowed: [
      'ads:read', 'ads:optimization_manage', 'revenue:read', 'crm:lead_read_workspace',
      'ai:copilot_use', 'ai:proposal_review', 'automation:author_draft',
    ],
    denied: [
      'sales:quote_order_write', 'sales:discount_approve', 'crm:lead_reclaim', 'crm:identity_merge_approve',
      'pricing:policy_write', 'revenue:payment_record', 'revenue:payment_corroborate', 'kill_switch:manage',
    ],
  },
  {
    key: 'ops_manager',
    labelVi: 'Quản lý Vận hành & CSKH (SLA / Quy trình)',
    baseRoleCeiling: 'manager',
    allowed: [
      'crm:lead_read_workspace', 'crm:lead_read_assigned', 'inbox:read_assigned', 'inbox:manage_sla',
      'service:case_write', 'service:onboarding_retention_write', 'service:consent_manage',
      'ai:copilot_use', 'ai:proposal_review', 'automation:author_draft', 'automation:activate',
    ],
    denied: ['sales:discount_approve', 'revenue:payment_corroborate', 'pricing:policy_write', 'kill_switch:manage'],
  },
  {
    key: 'finance_reviewer',
    labelVi: 'Kế toán / Đối soát doanh thu',
    baseRoleCeiling: 'admin',
    allowed: ['revenue:read', 'revenue:payment_corroborate', 'crm:lead_read_workspace', 'ai:copilot_use'],
    denied: ['crm:lead_write', 'crm:outcome_mutate', 'sales:quote_order_write', 'ads:optimization_manage'],
  },
  {
    key: 'sales_rep',
    labelVi: 'Nhân viên Kinh doanh (Sales Rep)',
    baseRoleCeiling: 'sales',
    allowed: [
      'crm:lead_read_assigned', 'crm:lead_write', 'crm:lead_claim', 'crm:outcome_mutate',
      'sales:quote_order_write', 'revenue:payment_record', 'revenue:read', 'inbox:read_assigned',
      'ai:copilot_use',
    ],
    denied: ['service:case_write', 'service:onboarding_retention_write', 'revenue:payment_corroborate'],
  },
  {
    key: 'cskh_agent',
    labelVi: 'Chuyên viên Chăm sóc Khách hàng (CSKH)',
    baseRoleCeiling: 'sales',
    allowed: [
      'crm:lead_read_assigned', 'inbox:read_assigned', 'service:case_write',
      'service:onboarding_retention_write', 'service:consent_manage', 'ai:copilot_use',
    ],
    denied: [
      'sales:quote_order_write', 'revenue:payment_record', 'revenue:payment_corroborate',
      'crm:lead_claim', 'crm:outcome_mutate',
    ],
  },
  {
    key: 'executive_viewer',
    labelVi: 'Lãnh đạo / Người xem báo cáo (Chỉ đọc)',
    baseRoleCeiling: 'viewer',
    allowed: BASE_ROLE_CEILINGS.viewer,
    denied: [],
  },
];

export const PERMISSION_BUNDLE_CATALOG: readonly PermissionBundleSpec[] = Object.freeze(
  BUNDLE_DEFS.map((b) => Object.freeze(b)),
);

const BUNDLE_MAP = new Map(PERMISSION_BUNDLE_CATALOG.map((b) => [b.key, b]));

export function getPermissionBundleSpec(key: string): PermissionBundleSpec | null {
  return BUNDLE_MAP.get(key) ?? null;
}

export const ALL_ENTERPRISE_CAPABILITIES: readonly EnterpriseCapability[] = BASE_ROLE_CEILINGS.admin;
const ENTERPRISE_CAPABILITY_SET = new Set<string>(ALL_ENTERPRISE_CAPABILITIES);
export function isEnterpriseCapability(value: string): value is EnterpriseCapability {
  return ENTERPRISE_CAPABILITY_SET.has(value);
}

export interface EffectivePermissionEvaluation {
  readonly baseRole: CanonicalBaseRole;
  readonly activeBundles: readonly string[];
  readonly delegatedBundles: readonly string[];
  readonly capabilityGrants: readonly EnterpriseCapability[];
  readonly capabilityDenies: readonly EnterpriseCapability[];
  readonly effectiveCapabilities: readonly EnterpriseCapability[];
  readonly deniedCapabilities: readonly EnterpriseCapability[];
  readonly ceilingRestricted: boolean;
  readonly explanationVi: string;
}

/**
 * Evaluates effective server-side capabilities strictly obeying ADR-006:
 * 1. Base role ceiling (`admin`, `manager`, `sales`, `viewer`) is absolute.
 * 2. If zero bundles are assigned (and no historical bundle revoked), starts from baseRole ceiling;
 *    otherwise starts from union of assigned/delegated bundle allowances intersected with baseRole ceiling.
 * 3. Per-user `capabilityGrants` (strictly intersected with `baseRoleCeiling`) may grant or re-enable
 *    a bundle-restricted capability within the canonical ceiling; per-user explicit `capabilityDenies`
 *    ALWAYS win over bundles, grants, and base role ceiling.
 */
export function resolveEffectivePermissions(input: {
  readonly baseRole: CanonicalBaseRole;
  readonly activeBundles: readonly string[];
  readonly delegatedBundles?: readonly string[];
  readonly hadHistoricalBundle?: boolean;
  readonly capabilityGrants?: readonly EnterpriseCapability[];
  readonly capabilityDenies?: readonly EnterpriseCapability[];
}): EffectivePermissionEvaluation {
  const ceiling = new Set<EnterpriseCapability>(BASE_ROLE_CEILINGS[input.baseRole]);
  const direct = [...new Set(input.activeBundles.filter((k) => BUNDLE_MAP.has(k)))];
  const delegated = [...new Set((input.delegatedBundles ?? []).filter((k) => BUNDLE_MAP.has(k)))];
  const allBundleKeys = [...new Set([...direct, ...delegated])];
  const rawGrants = [...new Set((input.capabilityGrants ?? []).filter((c) => ENTERPRISE_CAPABILITY_SET.has(c)))];
  const rawDenies = [...new Set((input.capabilityDenies ?? []).filter((c) => ENTERPRISE_CAPABILITY_SET.has(c)))];

  const allowedUnion = new Set<EnterpriseCapability>();
  const deniedUnion = new Set<EnterpriseCapability>();
  let ceilingRestricted = false;

  if (allBundleKeys.length === 0) {
    if (input.hadHistoricalBundle) {
      ceilingRestricted = true;
      for (const cap of ceiling) deniedUnion.add(cap);
    } else {
      for (const cap of ceiling) allowedUnion.add(cap);
    }
  } else {
    for (const key of allBundleKeys) {
      const spec = BUNDLE_MAP.get(key)!;
      for (const cap of spec.allowed) {
        if (ceiling.has(cap)) allowedUnion.add(cap);
        else ceilingRestricted = true;
      }
      for (const cap of spec.denied) {
        deniedUnion.add(cap);
      }
    }
  }

  // Apply per-user capability grants strictly within base role ceiling (never escalates ADR-006 ceiling)
  for (const cap of rawGrants) {
    if (ceiling.has(cap)) {
      allowedUnion.add(cap);
      deniedUnion.delete(cap);
    } else {
      ceilingRestricted = true;
    }
  }

  // Per-user explicit denies ALWAYS win over everything (bundles, ceiling, grants)
  for (const cap of rawDenies) {
    deniedUnion.add(cap);
  }
  for (const cap of deniedUnion) {
    allowedUnion.delete(cap);
  }

  let explanationVi: string;
  if (allBundleKeys.length === 0 && input.hadHistoricalBundle && rawGrants.length === 0) {
    explanationVi = `Tất cả gói quyền chức năng đã bị thu hồi; quyền hiệu lực bị khóa về rỗng để ngăn tự động nâng quyền về trần vai trò (${input.baseRole}).`;
  } else if (allBundleKeys.length === 0) {
    explanationVi = rawDenies.length > 0
      ? `Quyền hiệu lực theo trần vai trò chuẩn (${input.baseRole}), trừ ${rawDenies.length} quyền bị từ chối tường minh.`
      : `Quyền hiệu lực theo trần vai trò chuẩn (${input.baseRole}); chưa gắn gói chức năng thu hẹp.`;
  } else {
    const labels = allBundleKeys.map((k) => BUNDLE_MAP.get(k)!.labelVi).join(', ');
    const overrideNote = rawGrants.length > 0 || rawDenies.length > 0
      ? ` (bổ sung +${rawGrants.length} / chặn -${rawDenies.length} quyền cá nhân)`
      : '';
    explanationVi = ceilingRestricted
      ? `Áp dụng gói quyền [${labels}]${overrideNote} và tự động giới hạn theo trần vai trò chuẩn (${input.baseRole}); từ chối tường minh luôn ưu tiên.`
      : `Áp dụng gói quyền [${labels}]${overrideNote} trong trần vai trò chuẩn (${input.baseRole}); từ chối tường minh luôn ưu tiên.`;
  }

  return Object.freeze({
    baseRole: input.baseRole,
    activeBundles: Object.freeze(direct),
    delegatedBundles: Object.freeze(delegated),
    capabilityGrants: Object.freeze(rawGrants),
    capabilityDenies: Object.freeze(rawDenies),
    effectiveCapabilities: Object.freeze([...allowedUnion]),
    deniedCapabilities: Object.freeze([...deniedUnion]),
    ceilingRestricted,
    explanationVi,
  });
}

export function hasEffectiveCapability(
  evaluation: EffectivePermissionEvaluation,
  capability: EnterpriseCapability,
): boolean {
  return evaluation.effectiveCapabilities.includes(capability);
}
