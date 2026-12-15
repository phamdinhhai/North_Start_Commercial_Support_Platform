/**
 * Grouped, capability-aware Product Information Architecture (CONTROLLED-PILOT-02 §10, §11).
 * Pure module (zero React imports) so navigation visibility is unit-tested independently
 * and matches backend RBAC without exposing unauthorized dead-end destinations.
 */

export type NavIconKey =
  | 'overview'
  | 'tasks'
  | 'inbox'
  | 'leads'
  | 'customers'
  | 'pipeline'
  | 'products'
  | 'operations'
  | 'ads'
  | 'reports'
  | 'intelligence'
  | 'knowledge'
  | 'aiCenter'
  | 'integrations'
  | 'settings';

export type NavGroupKey =
  | 'workspace'
  | 'sales'
  | 'operations'
  | 'marketing'
  | 'intelligence'
  | 'administration';

export interface NavCapabilities {
  readonly role?: string;
  readonly canAdmin: boolean;
  readonly canManage: boolean;
  readonly canWrite: boolean;
  readonly canIntake: boolean;
}

export interface NavItemSpec {
  readonly to: string;
  readonly label: string;
  readonly shortLabel?: string;
  readonly group: NavGroupKey;
  readonly icon: NavIconKey;
  readonly isVisible: (caps: NavCapabilities) => boolean;
}

export interface NavGroupSpec {
  readonly key: NavGroupKey;
  readonly label: string;
  readonly items: readonly NavItemSpec[];
}

export const NAV_GROUP_LABELS: Readonly<Record<NavGroupKey, string>> = {
  workspace: 'Không gian làm việc',
  sales: 'Khách hàng & Bán hàng',
  operations: 'Vận hành thương mại',
  marketing: 'Tiếp thị & Quảng cáo',
  intelligence: 'Báo cáo & Tri thức',
  administration: 'Quản trị',
};

const isOperator = (caps: NavCapabilities) => caps.canIntake;
const isManagerOrAdmin = (caps: NavCapabilities) => caps.canManage;
const canViewAdsOrRevenue = (caps: NavCapabilities) => caps.canManage || caps.role === 'viewer';

export const PRODUCT_NAV_ITEMS: readonly NavItemSpec[] = [
  { to: '/', label: 'Tổng quan', group: 'workspace', icon: 'overview', isVisible: () => true },
  { to: '/tasks', label: 'Công việc & Theo dõi', shortLabel: 'Công việc', group: 'workspace', icon: 'tasks', isVisible: isOperator },

  { to: '/inbox', label: 'Hộp thư đa kênh', group: 'sales', icon: 'inbox', isVisible: isOperator },
  { to: '/leads', label: 'Khách tiềm năng', group: 'sales', icon: 'leads', isVisible: () => true },
  { to: '/customers', label: 'Khách hàng 360', group: 'sales', icon: 'customers', isVisible: isOperator },
  { to: '/pipeline', label: 'Tiến độ bán hàng', group: 'sales', icon: 'pipeline', isVisible: isOperator },
  { to: '/products', label: 'Sản phẩm & Dịch vụ', group: 'sales', icon: 'products', isVisible: () => true },

  { to: '/operations', label: 'Điều hành & SLA', group: 'operations', icon: 'operations', isVisible: isManagerOrAdmin },

  { to: '/ads', label: 'Quảng cáo & Chiến dịch', group: 'marketing', icon: 'ads', isVisible: canViewAdsOrRevenue },

  { to: '/reports', label: 'Báo cáo & Phân tích', group: 'intelligence', icon: 'reports', isVisible: isManagerOrAdmin },
  { to: '/intelligence', label: 'Doanh thu & Đối soát', group: 'intelligence', icon: 'intelligence', isVisible: isManagerOrAdmin },
  { to: '/knowledge', label: 'Kho tri thức', group: 'intelligence', icon: 'knowledge', isVisible: () => true },
  { to: '/ai-center', label: 'Trung tâm AI', group: 'intelligence', icon: 'aiCenter', isVisible: isOperator },

  { to: '/integrations', label: 'Trung tâm tích hợp', group: 'administration', icon: 'integrations', isVisible: isManagerOrAdmin },
  { to: '/settings', label: 'Cài đặt', group: 'administration', icon: 'settings', isVisible: () => true },
];

const GROUP_ORDER: readonly NavGroupKey[] = [
  'workspace',
  'sales',
  'operations',
  'marketing',
  'intelligence',
  'administration',
];

export function resolveNavCapabilities(role?: string): NavCapabilities {
  const normalized = (role ?? '').trim().toLowerCase();
  return {
    role: normalized,
    canAdmin: normalized === 'admin',
    canManage: normalized === 'admin' || normalized === 'manager',
    canWrite: normalized === 'sales',
    canIntake: normalized === 'admin' || normalized === 'manager' || normalized === 'sales',
  };
}

export function getVisibleNavGroups(caps: NavCapabilities): readonly NavGroupSpec[] {
  return GROUP_ORDER
    .map((groupKey) => ({
      key: groupKey,
      label: NAV_GROUP_LABELS[groupKey],
      items: PRODUCT_NAV_ITEMS.filter((item) => item.group === groupKey && item.isVisible(caps)),
    }))
    .filter((group) => group.items.length > 0);
}

export function matchesNavPath(pathname: string, target: string): boolean {
  return pathname === target || (target !== '/' && pathname.startsWith(`${target}/`));
}

export function resolveNavPageTitle(pathname: string): string {
  return PRODUCT_NAV_ITEMS.find((item) => matchesNavPath(pathname, item.to))?.label ?? 'Chi tiết hồ sơ';
}
