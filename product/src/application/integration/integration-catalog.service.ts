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
    if (this.sources) {
      const connections = await this.sources.listConnections(ctx.workspaceId);
      for (const connection of connections) {
        if (connection.status !== 'active') continue;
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
        requirementsSummary: 'Cần Meta App được cấu hình cấp hệ thống, Business/Ad Account/Trang được chỉ định và phê duyệt quyền đọc tương ứng.',
        missingPrerequisites: [
          'Chưa cấu hình Meta App (Client ID / Client Secret) cho kết nối trực tiếp',
          'Chưa hoàn tất App Review / xác minh quyền đọc trên tài khoản Meta thật',
        ],
        nextAction: 'Cấu hình Meta App cấp hệ thống và cấp quyền đọc cho tài khoản thử nghiệm.',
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
        requirementsSummary: 'Cần ứng dụng Google OAuth 2.0, Google Ads Developer Token và Customer ID được cấp quyền đọc.',
        missingPrerequisites: [
          'Chưa cấu hình Google Cloud OAuth Client cho kết nối trực tiếp',
          'Chưa cấp Google Ads Developer Token và Customer ID thử nghiệm',
        ],
        nextAction: 'Cấu hình OAuth Client và Developer Token trong kho bí mật triển khai.',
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
        requirementsSummary: 'Cần TikTok for Business App được phê duyệt quyền Marketing API và Advertiser ID đã cấp quyền.',
        missingPrerequisites: [
          'Chưa cấu hình TikTok Business App cho kết nối trực tiếp',
          'Chưa có phê duyệt quyền đọc báo cáo trên tài khoản Advertiser thật',
        ],
        nextAction: 'Đăng ký và phê duyệt ứng dụng TikTok Marketing API cấp hệ thống.',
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
        requirementsSummary: 'Cần xác nhận phương thức tích hợp Pancake được hỗ trợ cho Trang/cửa hàng và quyền đọc dữ liệu.',
        missingPrerequisites: [
          'Chưa cấu hình khóa/phương thức kết nối Pancake chính thức cho Trang hoặc cửa hàng',
        ],
        nextAction: 'Xác nhận phương thức tích hợp Pancake và cấp quyền đọc cho Trang thử nghiệm.',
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
        requirementsSummary: 'Cần Zalo App, quyền quản trị Official Account, callback HTTPS và gói OA phù hợp.',
        missingPrerequisites: [
          'Chưa cấu hình Zalo App và đường dẫn callback HTTPS cho OA thật',
          'Chưa xác nhận trạng thái xét duyệt ứng dụng và gói OA',
        ],
        nextAction: 'Cấu hình Zalo App, domain HTTPS và quyền quản trị OA thử nghiệm.',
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
