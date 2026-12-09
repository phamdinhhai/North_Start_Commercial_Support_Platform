import type {
  ConnectorBlockerClass,
  ConnectorLifecycleStage,
  ConnectorManifest,
  IntegrationCatalogProviderId,
} from '../../ports/integration-catalog';
import { ADS_CONNECTORS, caps } from './connector-registry-ads';

export const DEFAULT_COMPOSED_CONNECTOR_IDS: ReadonlySet<string> = new Set([
  'pancake-page-token-api', 'pancake-remote-mcp', 'pancake-pos-api', 'pancake-pos-mcp',
  'zalo-oa-oauth', 'zalo-personal-companion', 'hubspot-oauth', 'hubspot-private-app',
  'meta-ads-oauth', 'meta-system-user-token', 'meta-lead-ads-oauth', 'meta-ads-mcp',
  'google-ads-oauth', 'google-ads-mcp', 'google-ads-service-account',
  'tiktok-ads-oauth', 'tiktok-ads-mcp',
]);

const PANCAKE_CONNECTORS: readonly ConnectorManifest[] = [
  {
    connectorId: 'pancake-page-token-api',
    providerId: 'pancake',
    displayName: 'Pancake Chat · Page Access Token (Direct REST API)',
    version: '1.0.0',
    official: true,
    authStrategies: ['page-access-token'],
    executionMechanisms: ['rest-api'],
    runtimeLocation: 'server',
    fields: [
      {
        name: 'pageId',
        label: 'Mã Trang Pancake (Page ID)',
        type: 'text',
        required: true,
        placeholder: 'page-demo-1',
        helperText: 'Mã định danh Trang trong Pancake Chat cần đồng bộ hội thoại chỉ đọc.',
      },
      {
        name: 'pageAccessToken',
        label: 'Pancake Page Access Token',
        type: 'secret',
        required: true,
        placeholder: 'pk_page_...',
        helperText: 'Token truy cập cấp Trang do Pancake cấp trong phần Cài đặt tích hợp Trang.',
      },
      {
        name: 'baseUrl',
        label: 'Pancake API Origin',
        type: 'url',
        required: false,
        placeholder: 'http://127.0.0.1:49152',
        helperText: 'Tùy chọn: chỉ định origin hợp lệ (loopback http://127.0.0.1 trong môi trường synthetic hoặc origin HTTPS chính thức của Pancake khi được phép).',
      },
    ],
    status: 'CONFIGURATION_REQUIRED',
    implemented: true,
    syntheticVerified: true,
    liveVerified: false,
    blockerClass: 'OWNER_AUTHORIZATION_REQUIRED',
    lifecycleStage: 'composed',
    productDestination: 'inbox',
    connectEndpoint: '/v1/integrations/connectors/pancake-token/connect',
    syncExecutable: true,
    officialAdminUrl: 'https://pages.fm',
    capabilities: caps('provider-api-key', {
      resourceDiscovery: true,
      initialSync: true,
      incrementalSync: true,
      webhooks: false,
      historicalBackfill: true,
    }),
    prerequisites: [
      'Cấp Pancake Page Access Token hợp lệ cho Trang thử nghiệm',
      'Bật chế độ thực thi live đã phê duyệt và cấu hình kho lưu trữ bí mật kết nối',
    ],
  },
  {
    connectorId: 'pancake-remote-mcp',
    providerId: 'pancake',
    displayName: 'Pancake Official Remote MCP (MCP Token)',
    version: '1.0.0',
    official: true,
    authStrategies: ['mcp-token'],
    executionMechanisms: ['remote-mcp'],
    runtimeLocation: 'server',
    fields: [
      {
        name: 'mcpServerUrl',
        label: 'Pancake Remote MCP URL',
        type: 'url',
        required: true,
        placeholder: 'https://mcp.pancake.vn/sse',
        helperText: 'Địa chỉ HTTPS chính thức của Pancake Remote MCP server đã nằm trong allowlist.',
      },
      {
        name: 'mcpToken',
        label: 'Pancake MCP Access Token',
        type: 'secret',
        required: true,
        placeholder: 'mcp_tok_...',
        helperText: 'Bearer token xác thực cho phiên Pancake Remote MCP chỉ đọc.',
      },
      {
        name: 'pageId',
        label: 'Phạm vi Trang mặc định (Page ID)',
        type: 'text',
        required: true,
        placeholder: 'page-demo-1',
        helperText: 'Giới hạn phạm vi đồng bộ vào một Trang cụ thể theo nguyên tắc phân quyền.',
      },
    ],
    status: 'CONFIGURATION_REQUIRED',
    implemented: true,
    syntheticVerified: true,
    liveVerified: false,
    blockerClass: 'OWNER_AUTHORIZATION_REQUIRED',
    lifecycleStage: 'composed',
    productDestination: 'inbox',
    connectEndpoint: '/v1/integrations/pancake-mcp/connect',
    syncExecutable: true,
    officialAdminUrl: 'https://docs.pancake.biz/pancake/st-f12/st-p3?lang=vi',
    capabilities: caps('provider-api-key', {
      resourceDiscovery: true,
      initialSync: true,
    }),
    prerequisites: [
      'Cấp Pancake Remote MCP URL chính thức (https://mcp.pancake.vn, https://pages.fm hoặc https://pos.pages.fm) và MCP Access Token chỉ đọc',
      'Bật chế độ thực thi live đã phê duyệt và xác nhận quyền truy cập Trang mục tiêu',
    ],
  },
  {
    connectorId: 'pancake-pos-api',
    providerId: 'pancake',
    displayName: 'Pancake POS · Shop API Key (REST API)',
    version: '1.0.0',
    official: true,
    authStrategies: ['api-key'],
    executionMechanisms: ['rest-api'],
    runtimeLocation: 'server',
    fields: [
      {
        name: 'shopId',
        label: 'Pancake POS Shop ID',
        type: 'text',
        required: true,
        placeholder: 'shop-1001',
        helperText: 'Mã cửa hàng trên Pancake POS cần đối soát đơn hàng và sản phẩm.',
      },
      {
        name: 'posApiKey',
        label: 'Pancake POS API Key',
        type: 'secret',
        required: true,
        placeholder: 'pos_key_...',
        helperText: 'Khóa API của cửa hàng trong Pancake POS (chỉ dùng cho tác vụ đọc & đối soát).',
      },
      {
        name: 'baseUrl',
        label: 'Pancake POS API Origin',
        type: 'url',
        required: false,
        placeholder: 'http://127.0.0.1:49154',
        helperText: 'Tùy chọn: chỉ định origin hợp lệ (loopback http://127.0.0.1 trong môi trường synthetic hoặc https://pos.pages.fm khi chạy live).',
      },
    ],
    status: 'CONFIGURATION_REQUIRED',
    implemented: true,
    syntheticVerified: true,
    liveVerified: false,
    blockerClass: 'OWNER_AUTHORIZATION_REQUIRED',
    lifecycleStage: 'composed',
    productDestination: 'crm-context',
    connectEndpoint: '/v1/integrations/connectors/pancake-pos/connect',
    syncExecutable: true,
    officialAdminUrl: 'https://pos.pages.fm',
    capabilities: caps('provider-api-key', {
      resourceDiscovery: true,
      initialSync: true,
      incrementalSync: true,
      webhooks: false,
      historicalBackfill: true,
    }),
    prerequisites: [
      'Cấp Pancake POS Shop ID và API Key chỉ đọc cho cửa hàng thử nghiệm',
      'Bật kho lưu trữ bí mật kết nối live và cấu hình đồng bộ chỉ đọc qua REST API',
    ],
  },
  {
    connectorId: 'pancake-pos-mcp', providerId: 'pancake',
    displayName: 'Pancake POS · Official Remote MCP (API Key / Bearer)', version: '1.0.0', official: true,
    authStrategies: ['mcp-token', 'api-key'], executionMechanisms: ['remote-mcp'], runtimeLocation: 'server',
    fields: [
      { name: 'shopId', label: 'Pancake POS Shop ID', type: 'text', required: true, placeholder: 'shop-1001', helperText: 'Mã cửa hàng Pancake POS mục tiêu cho phiên MCP chỉ đọc.' },
      { name: 'token', label: 'Pancake POS MCP API Key / Token', type: 'secret', required: true, placeholder: 'pos_mcp_...', helperText: 'Khóa X-Api-Key hoặc Bearer token chỉ đọc cho https://mcp-pos.pancake.biz/mcp.' },
      { name: 'endpointUrl', label: 'Pancake POS MCP Endpoint', type: 'url', required: false, placeholder: 'https://mcp-pos.pancake.biz/mcp', helperText: 'Tùy chọn: mặc định https://mcp-pos.pancake.biz/mcp (hoặc loopback trong synthetic).' },
      { name: 'authHeaderMode', label: 'Header xác thực MCP', type: 'select', required: false, placeholder: 'x-api-key', helperText: 'Chọn X-Api-Key (mặc định) hoặc Authorization Bearer.', options: [{ value: 'x-api-key', label: 'X-Api-Key' }, { value: 'authorization-bearer', label: 'Authorization: Bearer' }] },
    ],
    status: 'CONFIGURATION_REQUIRED', implemented: true, syntheticVerified: true, liveVerified: false,
    blockerClass: 'OWNER_AUTHORIZATION_REQUIRED', lifecycleStage: 'composed', productDestination: 'crm-context',
    connectEndpoint: '/v1/integrations/mcp/pancake-pos-mcp/connect', syncExecutable: true,
    officialAdminUrl: 'https://pos.pages.fm',
    capabilities: caps('provider-api-key', { resourceDiscovery: true, initialSync: true }),
    prerequisites: [
      'Cấp Pancake POS MCP API Key (X-Api-Key hoặc Bearer) cho https://mcp-pos.pancake.biz/mcp',
      'Chỉ cho phép công cụ đọc POS (pos_shop, pos_order, pos_product, pos_customer)',
    ],
  },
];

const ZALO_OA_CONNECTORS: readonly ConnectorManifest[] = [
  {
    connectorId: 'zalo-oa-oauth',
    providerId: 'zalo-oa',
    displayName: 'Zalo Official Account · OAuth 2.0 (PKCE)',
    version: '1.0.0',
    official: true,
    authStrategies: ['oauth2-pkce', 'oauth2-auth-code'],
    executionMechanisms: ['rest-api'],
    runtimeLocation: 'server',
    fields: [
      { name: 'oaId', label: 'Zalo Official Account ID', type: 'text', required: true, placeholder: '2345678901234567890', helperText: 'Mã Official Account đã xác thực doanh nghiệp và kích hoạt gói phù hợp.' },
      { name: 'accessToken', label: 'Zalo OA Access Token', type: 'secret', required: true, placeholder: 'zalo_oa_...', helperText: 'Access Token chỉ đọc do Zalo OA cấp (truyền qua header access_token, không ghi log).' },
      { name: 'baseUrl', label: 'Zalo OA API Origin', type: 'url', required: false, placeholder: 'http://127.0.0.1:49181', helperText: 'Tùy chọn: loopback http://127.0.0.1 trong synthetic hoặc https://openapi.zalo.me khi chạy live.' },
    ],
    status: 'CONFIGURATION_REQUIRED',
    implemented: true,
    syntheticVerified: true,
    liveVerified: false,
    blockerClass: 'OWNER_AUTHORIZATION_REQUIRED',
    lifecycleStage: 'composed',
    productDestination: 'inbox',
    connectEndpoint: '/v1/integrations/connectors/zalo-oa/connect',
    syncExecutable: true,
    officialAdminUrl: 'https://developers.zalo.me/apps',
    capabilities: caps('oauth2', { resourceDiscovery: true, initialSync: true, incrementalSync: true, webhooks: false, credentialRefresh: true }),
    prerequisites: [
      'Cấu hình Zalo App, domain callback HTTPS và OA Secret Key',
      'Hoàn tất xét duyệt Zalo App và xác nhận gói OA hỗ trợ truy vấn hội thoại chỉ đọc qua REST API',
    ],
  },
];

const ZALO_PERSONAL_CONNECTORS: readonly ConnectorManifest[] = [
  {
    connectorId: 'zalo-personal-companion',
    providerId: 'zalo-personal',
    displayName: 'Zalo cá nhân · Local Companion (Phiên không chính thức)',
    version: '1.0.0',
    official: false,
    authStrategies: ['unofficial-session'],
    executionMechanisms: ['browser-companion', 'local-mcp'],
    runtimeLocation: 'local-companion',
    fields: [
      {
        name: 'accountAlias',
        label: 'Mã tài khoản Zalo thử nghiệm',
        type: 'text',
        required: true,
        placeholder: 'zalo-acct-1',
        helperText: 'Nhãn nhận diện tài khoản cá nhân được phê duyệt riêng trên máy trạm nội bộ.',
      },
      {
        name: 'companionMode',
        label: 'Chế độ chạy Local Companion',
        type: 'select',
        required: true,
        placeholder: 'Chọn chế độ',
        helperText: 'Chỉ chạy cục bộ trên máy trạm được cấp phép; không lưu mật khẩu trên máy chủ.',
        options: [
          { value: 'browser-companion', label: 'Browser Companion (chỉ đọc)' },
          { value: 'local-mcp', label: 'Local MCP Bridge (chỉ đọc)' },
        ],
      },
      {
        name: 'pairingSecret',
        label: 'Khóa ghép nối Local Companion (≥ 16 ký tự)',
        type: 'secret',
        required: true,
        placeholder: 'zalo_pair_secret_...',
        helperText: 'Khóa bí mật tối thiểu 16 ký tự dùng để xác thực header x-companion-secret khi Companion đẩy hội thoại chỉ đọc.',
      },
      {
        name: 'ownerApprovalRef',
        label: 'Mã phê duyệt ngoại lệ chủ sở hữu',
        type: 'text',
        required: true,
        placeholder: 'RISK-APPROVAL-2026-01',
        helperText: 'Mã hồ sơ phê duyệt rủi ro nội bộ cho tài khoản Zalo cá nhân thử nghiệm.',
      },
    ],
    status: 'CONFIGURATION_REQUIRED',
    implemented: true,
    syntheticVerified: true,
    liveVerified: false,
    blockerClass: 'OWNER_AUTHORIZATION_REQUIRED',
    lifecycleStage: 'composed',
    productDestination: 'inbox',
    connectEndpoint: '/v1/integrations/connectors/zalo-personal-companion/connect',
    syncExecutable: true,
    officialAdminUrl: 'https://oa.zalo.me/manage/',
    capabilities: caps('unofficial-session', {
      initialSync: true,
      incrementalSync: true,
      reauthorization: false,
    }),
    prerequisites: [
      'Bị giới hạn chính sách: Zalo không cung cấp OAuth/API chính thức cho tài khoản cá nhân',
      'Cần phê duyệt ngoại lệ quản trị rủi ro và cài đặt Local Companion được ký số',
    ],
  },
];

const HUBSPOT_CONNECTORS: readonly ConnectorManifest[] = [
  {
    connectorId: 'hubspot-oauth',
    providerId: 'hubspot',
    displayName: 'HubSpot CRM · OAuth 2.0 App',
    version: '1.0.0',
    official: true,
    authStrategies: ['oauth2-auth-code'],
    executionMechanisms: ['rest-api', 'official-sdk'],
    runtimeLocation: 'server',
    fields: [
      { name: 'portalId', label: 'HubSpot Portal ID (Hub ID)', type: 'text', required: true, placeholder: '45678901', helperText: 'Mã cổng HubSpot mục tiêu được cấp quyền đọc danh bạ, công ty và deal.' },
      { name: 'accessToken', label: 'HubSpot OAuth Access Token', type: 'secret', required: true, placeholder: 'CNL...', helperText: 'OAuth Access Token chỉ đọc cho HubSpot CRM (không ghi log, không ghi đè dữ liệu).' },
      { name: 'baseUrl', label: 'HubSpot API Origin', type: 'url', required: false, placeholder: 'http://127.0.0.1:49182', helperText: 'Tùy chọn: loopback http://127.0.0.1 trong synthetic hoặc https://api.hubapi.com khi chạy live.' },
    ],
    status: 'CONFIGURATION_REQUIRED',
    implemented: true,
    syntheticVerified: true,
    liveVerified: false,
    blockerClass: 'OWNER_AUTHORIZATION_REQUIRED',
    lifecycleStage: 'composed',
    productDestination: 'crm-context',
    connectEndpoint: '/v1/integrations/connectors/hubspot-oauth/connect',
    syncExecutable: true,
    officialAdminUrl: 'https://developers.hubspot.com/',
    capabilities: caps('oauth2', { resourceDiscovery: true, initialSync: true, incrementalSync: true, credentialRefresh: true }),
    prerequisites: [
      'Cấu hình HubSpot Public/OAuth App (Client ID / Client Secret) cấp hệ thống',
      'Cấp quyền đọc crm.objects.contacts.read, crm.objects.companies.read, crm.objects.deals.read',
    ],
  },
  {
    connectorId: 'hubspot-private-app',
    providerId: 'hubspot',
    displayName: 'HubSpot CRM · Private App Token',
    version: '1.0.0',
    official: true,
    authStrategies: ['private-app-token'],
    executionMechanisms: ['rest-api'],
    runtimeLocation: 'server',
    fields: [
      {
        name: 'portalId',
        label: 'HubSpot Portal ID (Hub ID)',
        type: 'text',
        required: true,
        placeholder: '45678901',
        helperText: 'Mã cổng HubSpot nơi Private App được tạo.',
      },
      {
        name: 'privateAppToken',
        label: 'HubSpot Private App Access Token',
        type: 'secret',
        required: true,
        placeholder: 'pat-na1-...',
        helperText: 'Token chỉ đọc tạo trong Settings → Integrations → Private Apps (không được ghi log).',
      },
      {
        name: 'baseUrl',
        label: 'HubSpot API Origin',
        type: 'url',
        required: false,
        placeholder: 'http://127.0.0.1:49153',
        helperText: 'Tùy chọn: chỉ định origin hợp lệ (loopback http://127.0.0.1 trong môi trường synthetic hoặc https://api.hubapi.com khi chạy live).',
      },
    ],
    status: 'CONFIGURATION_REQUIRED',
    implemented: true,
    syntheticVerified: true,
    liveVerified: false,
    blockerClass: 'OWNER_AUTHORIZATION_REQUIRED',
    lifecycleStage: 'composed',
    productDestination: 'crm-context',
    connectEndpoint: '/v1/integrations/connectors/hubspot-private-app/connect',
    syncExecutable: true,
    officialAdminUrl: 'https://app.hubspot.com/',
    capabilities: caps('provider-api-key', {
      resourceDiscovery: true,
      initialSync: true,
      incrementalSync: true,
    }),
    prerequisites: [
      'Tạo HubSpot Private App chỉ đọc trong portal thử nghiệm',
      'Bật luồng lưu trữ bí mật kết nối live trên máy chủ trước khi nhập token thật',
    ],
  },
];

export const CONNECTOR_REGISTRY: Readonly<Record<IntegrationCatalogProviderId, readonly ConnectorManifest[]>> = {
  ...ADS_CONNECTORS,
  pancake: PANCAKE_CONNECTORS,
  'zalo-oa': ZALO_OA_CONNECTORS,
  'zalo-personal': ZALO_PERSONAL_CONNECTORS,
  hubspot: HUBSPOT_CONNECTORS,
};

export const ALL_CONNECTOR_MANIFESTS: readonly ConnectorManifest[] = Object.freeze(
  Object.values(CONNECTOR_REGISTRY).flat(),
);

/**
 * Composition-time executable registry projector (§11 & §4.4).
 *
 * Guarantees truthful catalog metadata against the concrete set of composed
 * connector handlers:
 * - Unimplemented connectors (`implemented === false`) are ALWAYS forced to
 *   `blockerClass: 'ENGINEERING_INCOMPLETE'`, `lifecycleStage: 'research'`,
 *   `connectEndpoint: null`, and `syncExecutable: false`.
 * - Connectors not present in `composedConnectorIds` NEVER advertise
 *   `syncExecutable: true`, a live `connectEndpoint`, `lifecycleStage: 'composed'`,
 *   or `OWNER_AUTHORIZATION_REQUIRED` / `LIVE_VERIFICATION_REQUIRED` / `OPERATIONALLY_READY`.
 */
export function validateExecutableRegistry(
  manifests: readonly ConnectorManifest[],
  composedConnectorIds: ReadonlySet<string>,
): readonly ConnectorManifest[] {
  return manifests.map((manifest) => {
    if (!manifest.implemented) {
      return {
        ...manifest,
        syntheticVerified: false,
        liveVerified: false,
        blockerClass: 'ENGINEERING_INCOMPLETE',
        lifecycleStage: 'research',
        connectEndpoint: null,
        syncExecutable: false,
      };
    }

    const isComposed = composedConnectorIds.has(manifest.connectorId);
    const canSync =
      manifest.capabilities.initialSync ||
      manifest.capabilities.incrementalSync ||
      manifest.capabilities.historicalBackfill;
    const syncExecutable = isComposed && canSync;

    let lifecycleStage: ConnectorLifecycleStage = manifest.lifecycleStage;
    if (!isComposed) {
      lifecycleStage = 'implemented';
    } else if (manifest.liveVerified) {
      lifecycleStage = 'verified';
    } else if (lifecycleStage === 'research' || lifecycleStage === 'implemented') {
      lifecycleStage = 'composed';
    }

    let blockerClass: ConnectorBlockerClass = manifest.blockerClass;
    if (!isComposed) {
      if (
        blockerClass === 'OWNER_AUTHORIZATION_REQUIRED' ||
        blockerClass === 'LIVE_VERIFICATION_REQUIRED' ||
        blockerClass === 'OPERATIONALLY_READY'
      ) {
        blockerClass = 'ENGINEERING_INCOMPLETE';
      }
    } else if (!manifest.liveVerified && blockerClass === 'OPERATIONALLY_READY') {
      blockerClass = 'LIVE_VERIFICATION_REQUIRED';
    }

    return {
      ...manifest,
      blockerClass,
      lifecycleStage,
      connectEndpoint: isComposed ? manifest.connectEndpoint : null,
      syncExecutable,
    };
  });
}
