import { HttpError } from 'ra-core';

export interface DirectCredentialSpec {
  readonly defaultEndpoint: string;
  readonly requiredFields: readonly string[];
  readonly optionalSyntheticBaseUrl: boolean;
  readonly missingMessage: string;
  readonly resourceLabel: string;
}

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
