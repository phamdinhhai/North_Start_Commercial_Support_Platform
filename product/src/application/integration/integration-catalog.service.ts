import type { AuthContext } from '../../ports/auth';
import type { SourceIntegrationStore } from '../../ports/source-observation';
import type {
  IntegrationCatalogProviderId,
  IntegrationCatalogResponse,
  ProviderCatalogEntry,
} from '../../ports/integration-catalog';
import type { RuntimeClassification } from '../../ports/runtime-policy';
import {
  CONNECTOR_REGISTRY,
  DEFAULT_COMPOSED_CONNECTOR_IDS,
  validateExecutableRegistry,
} from './connector-registry';
import { isSyntheticSourceRoute } from './provider-scoped-activation';

const PROVIDER_MAP: Readonly<Record<string, IntegrationCatalogProviderId>> = {
  'meta-page': 'meta',
  'meta-ads': 'meta',
  'google-ads': 'google-ads',
  'tiktok-ads': 'tiktok',
  pancake: 'pancake',
  'zalo-oa': 'zalo-oa',
  'zalo-personal': 'zalo-personal',
  hubspot: 'hubspot',
};

/**
 * Server-authoritative provider capability catalog for Integration Center.
 * Reports exact availability, prerequisites, and active workspace connections
 * from explicit runtime classification without conflating non-production with synthetic.
 */
export class IntegrationCatalogService {
  constructor(
    private readonly sources: Pick<SourceIntegrationStore, 'listConnections'> | null,
    private readonly runtime: Pick<RuntimeClassification, 'deploymentMode' | 'providerExecutionMode' | 'liveProvidersAuthorized'>,
    private readonly composedConnectorIds: ReadonlySet<string> = DEFAULT_COMPOSED_CONNECTOR_IDS,
  ) {}

  async list(ctx: AuthContext): Promise<IntegrationCatalogResponse> {
    const counts = new Map<IntegrationCatalogProviderId, number>();
    const includeSyntheticRoutes = this.runtime.providerExecutionMode === 'synthetic';
    if (this.sources) {
      const connections = await this.sources.listConnections(ctx.workspaceId);
      for (const connection of connections) {
        if (connection.workspaceId !== ctx.workspaceId) continue;
        if (connection.status !== 'active') continue;
        if (!includeSyntheticRoutes && isSyntheticSourceRoute(connection.route)) continue;
        const family = PROVIDER_MAP[connection.provider];
        if (family) counts.set(family, (counts.get(family) ?? 0) + 1);
      }
    }

    const environment: IntegrationCatalogResponse['environment'] =
      this.runtime.deploymentMode === 'production'
        ? 'production'
        : this.runtime.liveProvidersAuthorized
          ? 'pilot'
          : 'isolated-synthetic';

    const providers: ProviderCatalogEntry[] = [
      {
        id: 'meta',
        name: 'Meta',
        scopeSummary: 'Báo cáo quảng cáo, biểu mẫu khách tiềm năng và hội thoại Trang',
        status: 'PROVIDER_APPROVAL_REQUIRED',
        liveConnectable: false,
        syntheticVerified: true,
        activeConnectionCount: counts.get('meta') ?? 0,
        destinationModules: ['Quảng cáo & Chiến dịch', 'CRM · Khách tiềm năng', 'Hộp thư đa kênh'],
        capabilities: {
          authMethod: 'oauth2',
          accountDiscovery: false,
          resourceDiscovery: true,
          initialSync: true,
          incrementalSync: true,
          webhooks: false,
          historicalBackfill: true,
          read: true,
          write: false,
          reauthorization: true,
          disconnection: true,
          credentialRefresh: true,
        },
        requirementsSummary: 'Hỗ trợ ứng dụng Meta OAuth do doanh nghiệp quản lý (cấu hình ngay trong không gian làm việc), System User Token trực tiếp hoặc Remote MCP chính thức với quyền đọc tương ứng.',
        missingPrerequisites: [
          'Quản trị không gian làm việc: cần cấu hình Meta App (Client ID / Client Secret) hoặc cung cấp System User Token / Remote MCP Token',
          'Chủ tài khoản nền tảng: cần hoàn tất phê duyệt quyền đọc trên Business Manager / Ad Account / Trang Meta thật',
        ],
        nextAction: 'Cấu hình Meta App ngay trong trình hướng dẫn kết nối hoặc dùng System User Token / Remote MCP chính thức.',
        connectors: validateExecutableRegistry(CONNECTOR_REGISTRY.meta, this.composedConnectorIds),
      },
      {
        id: 'google-ads',
        name: 'Google Ads',
        scopeSummary: 'Tài khoản quảng cáo và báo cáo hiệu suất chiến dịch',
        status: 'CONFIGURATION_REQUIRED',
        liveConnectable: false,
        syntheticVerified: true,
        activeConnectionCount: counts.get('google-ads') ?? 0,
        destinationModules: ['Quảng cáo & Chiến dịch'],
        capabilities: {
          authMethod: 'oauth2',
          accountDiscovery: false,
          resourceDiscovery: true,
          initialSync: true,
          incrementalSync: true,
          webhooks: false,
          historicalBackfill: true,
          read: true,
          write: false,
          reauthorization: true,
          disconnection: true,
          credentialRefresh: true,
        },
        requirementsSummary: 'Hỗ trợ Google OAuth 2.0 + Developer Token (cấu hình trong không gian làm việc), Service Account, hoặc Self-hosted Google Ads MCP Sidecar do tổ chức tự triển khai.',
        missingPrerequisites: [
          'Quản trị không gian làm việc: cần cấu hình Google OAuth Client + Developer Token, Service Account, hoặc kết nối Self-hosted MCP Sidecar',
          'Chủ tài khoản nền tảng: cần xác nhận Customer ID và quyền đọc trên Google Ads / MCC thử nghiệm',
        ],
        nextAction: 'Cấu hình Google OAuth Client & Developer Token ngay trong luồng kết nối, hoặc nhập URL HTTPS của Self-hosted MCP Sidecar.',
        connectors: validateExecutableRegistry(CONNECTOR_REGISTRY['google-ads'], this.composedConnectorIds),
      },
      {
        id: 'tiktok',
        name: 'TikTok Ads',
        scopeSummary: 'Tài khoản nhà quảng cáo và báo cáo chiến dịch, nhóm quảng cáo',
        status: 'PROVIDER_APPROVAL_REQUIRED',
        liveConnectable: false,
        syntheticVerified: true,
        activeConnectionCount: counts.get('tiktok') ?? 0,
        destinationModules: ['Quảng cáo & Chiến dịch'],
        capabilities: {
          authMethod: 'oauth2',
          accountDiscovery: false,
          resourceDiscovery: true,
          initialSync: true,
          incrementalSync: true,
          webhooks: false,
          historicalBackfill: true,
          read: true,
          write: false,
          reauthorization: true,
          disconnection: true,
          credentialRefresh: true,
        },
        requirementsSummary: 'Hỗ trợ TikTok Ads Official Remote MCP (tự động đăng ký DCR hoặc Bearer Token) hoặc ứng dụng TikTok Marketing API do doanh nghiệp quản lý với Advertiser ID đã cấp quyền.',
        missingPrerequisites: [
          'Quản trị không gian làm việc: cần kết nối TikTok Ads Remote MCP chính thức (Auto-DCR / Bearer) hoặc cấu hình TikTok Business App',
          'Chủ tài khoản nền tảng: cần phê duyệt quyền đọc báo cáo trên tài khoản Advertiser thật',
        ],
        nextAction: 'Ưu tiên kết nối TikTok Ads Remote MCP chính thức (không cần tạo App trước) hoặc cấu hình TikTok Business App ngay tại chỗ.',
        connectors: validateExecutableRegistry(CONNECTOR_REGISTRY.tiktok, this.composedConnectorIds),
      },
      {
        id: 'pancake',
        name: 'Pancake',
        scopeSummary: 'Hội thoại đa kênh, ngữ cảnh khách hàng và đơn hàng POS',
        status: 'CONFIGURATION_REQUIRED',
        liveConnectable: false,
        syntheticVerified: true,
        activeConnectionCount: counts.get('pancake') ?? 0,
        destinationModules: ['Hộp thư đa kênh', 'CRM · Khách tiềm năng'],
        capabilities: {
          authMethod: 'provider-api-key',
          accountDiscovery: false,
          resourceDiscovery: true,
          initialSync: true,
          incrementalSync: true,
          webhooks: false,
          historicalBackfill: true,
          read: true,
          write: false,
          reauthorization: true,
          disconnection: true,
          credentialRefresh: false,
        },
        requirementsSummary: 'Hỗ trợ Pancake Page Access Token, POS API Key hoặc hai dịch vụ Official Remote MCP của Pancake (Chat & POS) với quyền chỉ đọc.',
        missingPrerequisites: [
          'Quản trị không gian làm việc: cần nhập Page Access Token, POS API Key hoặc MCP Token chỉ đọc cho Trang / cửa hàng',
        ],
        nextAction: 'Nhập Page Access Token / POS API Key hoặc kết nối Pancake Official Remote MCP ngay trong trình hướng dẫn.',
        connectors: validateExecutableRegistry(CONNECTOR_REGISTRY.pancake, this.composedConnectorIds),
      },
      {
        id: 'zalo-oa',
        name: 'Zalo OA',
        scopeSummary: 'Tài khoản Official Account, webhook sự kiện và hội thoại',
        status: 'PROVIDER_APPROVAL_REQUIRED',
        liveConnectable: false,
        syntheticVerified: true,
        activeConnectionCount: counts.get('zalo-oa') ?? 0,
        destinationModules: ['Hộp thư đa kênh', 'CRM · Khách tiềm năng'],
        capabilities: {
          authMethod: 'oauth2',
          accountDiscovery: false,
          resourceDiscovery: false,
          initialSync: false,
          incrementalSync: false,
          webhooks: false,
          historicalBackfill: false,
          read: true,
          write: false,
          reauthorization: true,
          disconnection: true,
          credentialRefresh: true,
        },
        requirementsSummary: 'Cần Zalo App (cấu hình theo không gian làm việc), quyền quản trị Official Account, đường dẫn callback tin cậy (HTTPS trên staging/production) và gói OA phù hợp.',
        missingPrerequisites: [
          'Quản trị không gian làm việc: cần cấu hình Zalo App (App ID / Secret Key) hoặc cung cấp OA Access Token chỉ đọc',
          'Chủ tài khoản nền tảng: cần xác nhận trạng thái xét duyệt ứng dụng và gói OA doanh nghiệp',
        ],
        nextAction: 'Cấu hình Zalo App ngay tại chỗ với URL gọi lại tin cậy hoặc dùng OA Access Token trực tiếp.',
        connectors: validateExecutableRegistry(CONNECTOR_REGISTRY['zalo-oa'], this.composedConnectorIds),
      },
      {
        id: 'zalo-personal',
        name: 'Zalo cá nhân',
        scopeSummary: 'Hội thoại thuộc tài khoản cá nhân được phê duyệt riêng',
        status: 'RESTRICTED',
        liveConnectable: false,
        syntheticVerified: true,
        activeConnectionCount: counts.get('zalo-personal') ?? 0,
        destinationModules: ['Hộp thư đa kênh'],
        capabilities: {
          authMethod: 'unofficial-session',
          accountDiscovery: false,
          resourceDiscovery: false,
          initialSync: false,
          incrementalSync: false,
          webhooks: false,
          historicalBackfill: false,
          read: true,
          write: false,
          reauthorization: false,
          disconnection: true,
          credentialRefresh: false,
        },
        requirementsSummary: 'Không có OAuth chính thức từ Zalo cho tài khoản cá nhân; cần quyết định chính sách bảo vệ tài khoản trước khi bật kết nối trực tiếp.',
        missingPrerequisites: [
          'Bị giới hạn chính sách: tài khoản cá nhân không có API/OAuth chính thức và có rủi ro khóa tài khoản',
        ],
        nextAction: 'Ưu tiên Zalo OA cho vận hành doanh nghiệp hoặc phê duyệt riêng chính sách phiên Zalo cá nhân.',
        connectors: validateExecutableRegistry(CONNECTOR_REGISTRY['zalo-personal'], this.composedConnectorIds),
      },
      {
        id: 'hubspot',
        name: 'HubSpot',
        scopeSummary: 'Tùy chọn tương tác/di trú CRM ngoài (không bắt buộc để vận hành Native CRM của North Start)',
        status: 'CONFIGURATION_REQUIRED',
        liveConnectable: false,
        syntheticVerified: true,
        activeConnectionCount: counts.get('hubspot') ?? 0,
        destinationModules: ['CRM · Khách tiềm năng'],
        capabilities: {
          authMethod: 'oauth2',
          accountDiscovery: false,
          resourceDiscovery: false,
          initialSync: false,
          incrementalSync: false,
          webhooks: false,
          historicalBackfill: false,
          read: true,
          write: false,
          reauthorization: true,
          disconnection: true,
          credentialRefresh: true,
        },
        requirementsSummary: 'Tích hợp CRM ngoài tùy chọn cho nhu cầu di trú dữ liệu hoặc đồng tồn tại doanh nghiệp (ADR-013); North Start Native CRM vận hành độc lập mà không cần HubSpot.',
        missingPrerequisites: [
          'Đang ở trạng thái tùy chọn/hoãn ưu tiên (deferred) so với lộ trình Native CRM cốt lõi',
          'Chưa cấu hình HubSpot App và portal thử nghiệm cho kết nối trực tiếp',
        ],
        nextAction: 'Không bắt buộc khi khởi tạo. Chỉ bật khi có nhu cầu di trú hoặc đồng tồn tại HubSpot CRM (ADR-013).',
        connectors: validateExecutableRegistry(CONNECTOR_REGISTRY.hubspot, this.composedConnectorIds),
      },
    ];

    return {
      workspaceId: ctx.workspaceId,
      environment,
      providers,
      completeness: 'UNKNOWN',
    };
  }
}
