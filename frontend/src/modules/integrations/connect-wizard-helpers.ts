import { HttpError } from 'ra-core';

export const PANCAKE_PAGE_TOKEN_CONNECTOR_ID = 'pancake-page-token-api';
export const PANCAKE_REMOTE_MCP_CONNECTOR_ID = 'pancake-remote-mcp';
export const PANCAKE_POS_CONNECTOR_ID = 'pancake-pos-api';
export const HUBSPOT_PRIVATE_APP_CONNECTOR_ID = 'hubspot-private-app';
export const META_SYSTEM_USER_CONNECTOR_ID = 'meta-system-user-token';

export interface DirectCredentialSpec {
  readonly defaultEndpoint: string;
  readonly requiredFields: readonly string[];
  readonly optionalSyntheticBaseUrl: boolean;
  readonly missingMessage: string;
  readonly resourceLabel: string;
}

export const DIRECT_CREDENTIAL_CONNECTORS: Readonly<Record<string, DirectCredentialSpec>> = {
  [PANCAKE_PAGE_TOKEN_CONNECTOR_ID]: {
    defaultEndpoint: '/v1/integrations/connectors/pancake-token/connect',
    requiredFields: ['pageId', 'pageAccessToken'],
    optionalSyntheticBaseUrl: true,
    missingMessage: 'Vui lòng nhập đầy đủ Page ID và Pancake Page Access Token.',
    resourceLabel: 'Trang',
  },
  [PANCAKE_REMOTE_MCP_CONNECTOR_ID]: {
    defaultEndpoint: '/v1/integrations/pancake-mcp/connect',
    requiredFields: ['pageId', 'mcpServerUrl', 'mcpToken'],
    optionalSyntheticBaseUrl: false,
    missingMessage: 'Vui lòng nhập đầy đủ Page ID, Pancake Remote MCP URL và MCP Access Token.',
    resourceLabel: 'Trang',
  },
  [PANCAKE_POS_CONNECTOR_ID]: {
    defaultEndpoint: '/v1/integrations/connectors/pancake-pos/connect',
    requiredFields: ['shopId', 'posApiKey'],
    optionalSyntheticBaseUrl: true,
    missingMessage: 'Vui lòng nhập đầy đủ Pancake POS Shop ID và API Key.',
    resourceLabel: 'Cửa hàng POS',
  },
  [HUBSPOT_PRIVATE_APP_CONNECTOR_ID]: {
    defaultEndpoint: '/v1/integrations/connectors/hubspot-private-app/connect',
    requiredFields: ['portalId', 'privateAppToken'],
    optionalSyntheticBaseUrl: true,
    missingMessage: 'Vui lòng nhập đầy đủ HubSpot Portal ID và Private App Access Token.',
    resourceLabel: 'HubSpot Portal',
  },
  [META_SYSTEM_USER_CONNECTOR_ID]: {
    defaultEndpoint: '/v1/integrations/connectors/meta-system-user/connect',
    requiredFields: ['adAccountId', 'systemUserToken'],
    optionalSyntheticBaseUrl: true,
    missingMessage: 'Vui lòng nhập đầy đủ Meta Ad Account ID và System User Access Token.',
    resourceLabel: 'Tài khoản quảng cáo Meta',
  },
};

export interface DirectConnectResult {
  readonly connectionId: string;
  readonly provider: string;
  readonly authStrategy: string;
  readonly pageId?: string;
  readonly shopId?: string;
  readonly portalId?: string;
  readonly adAccountId?: string;
  readonly advertiserId?: string;
  readonly customerId?: string;
  readonly accountAlias?: string;
  readonly oaId?: string;
  readonly credentialVersion: number;
  readonly status: 'active' | 'revoked';
  readonly executionMode: 'synthetic' | 'live';
  readonly validatedAt: string;
}

export interface IntegrationSyncResult {
  readonly syncJobId: string;
  readonly connectionId: string;
  readonly provider: string;
  readonly connectorId?: string;
  readonly mode: 'initial' | 'manual';
  readonly state: 'QUEUED' | 'RUNNING' | 'COMPLETED' | 'FAILED' | 'REAUTHORIZATION_REQUIRED';
  readonly executionMode: 'disabled' | 'synthetic' | 'live';
  readonly completeness: 'UNKNOWN';
  readonly recordsAcquired: number | null;
  readonly idempotentReplay: boolean;
  readonly requestedAt: string;
  readonly nextAction: string;
}

export const syncStateLabel: Readonly<Record<IntegrationSyncResult['state'], string>> = {
  QUEUED: 'Đã xếp hàng (QUEUED)',
  RUNNING: 'Đang chạy (RUNNING)',
  COMPLETED: 'Hoàn tất (COMPLETED)',
  FAILED: 'Thất bại (FAILED)',
  REAUTHORIZATION_REQUIRED: 'Cần cấp quyền lại (REAUTHORIZATION_REQUIRED)',
};

export const executionModeLabel: Readonly<Record<IntegrationSyncResult['executionMode'], string>> = {
  disabled: 'Tắt (disabled)',
  synthetic: 'Môi trường cách ly (synthetic)',
  live: 'Trực tiếp (live)',
};

export const destinationRouteByModule: Readonly<Record<string, string>> = {
  'Quảng cáo & Chiến dịch': '/ads',
  'Hộp thư đa kênh': '/inbox',
  'CRM · Khách tiềm năng': '/leads',
};

export function formatSyncError(cause: unknown): string {
  if (cause instanceof HttpError) {
    const code = typeof cause.body?.code === 'string' ? cause.body.code : '';
    if (cause.status === 403 && code === 'PROVIDER_EXECUTION_DISABLED') return '403 PROVIDER_EXECUTION_DISABLED: Môi trường hiện tại đang tắt thực thi nhà cung cấp. Bật PROVIDER_EXECUTION_MODE hoặc liên hệ quản trị hạ tầng rồi thử lại.';
    if (cause.status === 403) return `403 ${code || 'FORBIDDEN'}: Cần quyền Quản trị viên (Admin) ở phiên không phải demo để khởi tạo đồng bộ.`;
    if (cause.status === 409 && code === 'REAUTHORIZATION_REQUIRED') return '409 REAUTHORIZATION_REQUIRED: Kết nối đã bị thu hồi hoặc hết hiệu lực. Cần cấp quyền lại trước khi đồng bộ.';
    if (cause.status === 409) return `409 ${code || 'CONFLICT'}: Không thể đồng bộ kết nối ở trạng thái hiện tại.`;
    if (cause.status === 501 && code === 'SYNC_NOT_SUPPORTED') return '501 SYNC_NOT_SUPPORTED: Phương thức kết nối này chưa có bộ thực thi đồng bộ trực tiếp trên máy chủ.';
    return cause.message || 'Không thể khởi tạo đồng bộ.';
  }
  return cause instanceof Error ? cause.message : 'Lỗi mạng khi gọi đồng bộ. Vui lòng thử lại.';
}

export function formatConnectError(cause: unknown): string {
  if (cause instanceof HttpError) {
    const code = typeof cause.body?.code === 'string' ? cause.body.code : '';
    if (code === 'TOKEN_VALIDATION_FAILED') {
      return 'TOKEN_VALIDATION_FAILED: Không xác thực được thông tin bí mật chỉ đọc với endpoint đã cấu hình.';
    }
    if (code === 'BASE_URL_NOT_ALLOWED') {
      return 'BASE_URL_NOT_ALLOWED: API Origin không thuộc danh sách allowlist cho chế độ thực thi hiện tại.';
    }
    if (cause.status === 403 && code === 'PROVIDER_EXECUTION_DISABLED') {
      return '403 PROVIDER_EXECUTION_DISABLED: Thực thi nhà cung cấp đang tắt trong môi trường hiện tại.';
    }
    return code ? `${cause.status} ${code}` : 'Không thể tạo kết nối.';
  }
  return cause instanceof Error ? cause.message : 'Không thể tạo kết nối.';
}

export function resolveValidatedResourceId(connection: DirectConnectResult | null): string {
  if (!connection) return '';
  return (
    connection.pageId
    ?? connection.shopId
    ?? connection.portalId
    ?? connection.adAccountId
    ?? connection.advertiserId
    ?? connection.customerId
    ?? connection.accountAlias
    ?? connection.oaId
    ?? ''
  );
}
