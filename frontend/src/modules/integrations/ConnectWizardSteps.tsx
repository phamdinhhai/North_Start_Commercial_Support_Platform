import { ArrowRight, CheckCircle2, ExternalLink, RefreshCw, ShieldAlert } from 'lucide-react';
import { Link } from 'react-router';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { PlatformLogo } from '@/components/PlatformLogo';
import {
  authStrategyLabels,
  executionMechanismLabels,
  statusLabels,
  type ConnectorManifest,
  type ProviderCatalogEntry,
} from './ProviderCatalog';
import {
  destinationRouteByModule,
  executionModeLabel,
  syncStateLabel,
  type DirectConnectResult,
  type IntegrationSyncResult,
} from './connect-wizard-helpers';

export function ConnectWizardPrerequisitesStep({
  provider,
  connectors,
  selectedConnector,
  activePrerequisites,
  isAdmin,
  connectorLiveReady,
  connectorLiveConfigurable,
  canCreateSyntheticConnection,
  onSelectConnector,
  onContinue,
}: {
  readonly provider: ProviderCatalogEntry;
  readonly connectors: readonly ConnectorManifest[];
  readonly selectedConnector: ConnectorManifest | undefined;
  readonly activePrerequisites: readonly string[];
  readonly isAdmin: boolean;
  readonly connectorLiveReady: boolean;
  readonly connectorLiveConfigurable: boolean;
  readonly canCreateSyntheticConnection: boolean;
  readonly onSelectConnector: (connector: ConnectorManifest) => void;
  readonly onContinue: () => void;
}) {
  return (
    <div className="mt-4 space-y-4 text-sm">
      {connectors.length > 0 && (
        <div className="space-y-2">
          <p className="text-xs font-semibold text-foreground">
            {connectors.length > 1 ? 'Chọn phương thức kết nối & xác thực' : 'Phương thức kết nối & xác thực'}
          </p>
          <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Phương thức kết nối">
            {connectors.map(connector => {
              const active = connector.connectorId === selectedConnector?.connectorId;
              return (
                <button
                  key={connector.connectorId}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => onSelectConnector(connector)}
                  className={`rounded-lg border p-3 text-left text-xs transition ${
                    active ? 'border-primary bg-accent/60' : 'bg-background hover:border-primary/60'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-foreground">
                      <PlatformLogo platform={connector.connectorId} size="sm" />
                      <span>{connector.displayName}</span>
                    </span>
                    <Badge variant={connector.official ? 'secondary' : 'outline'}>
                      {connector.official ? 'Chính thức' : 'Không chính thức'}
                    </Badge>
                  </div>
                  <p className="mt-1 text-muted-foreground">
                    {connector.authStrategies.map(s => authStrategyLabels[s]).join(' + ')} ·{' '}
                    {connector.executionMechanisms.map(m => executionMechanismLabels[m]).join(' · ')}
                  </p>
                  <p className="mt-1 text-muted-foreground">
                    Trạng thái: {statusLabels[connector.status]} ·{' '}
                    {connector.liveVerified
                      ? 'Sẵn sàng live'
                      : connector.syntheticVerified
                        ? 'Đã kiểm chứng cách ly'
                        : connector.implemented
                          ? 'Đã triển khai'
                          : 'Chưa triển khai'}
                  </p>
                </button>
              );
            })}
          </div>
        </div>
      )}
      <p className="text-muted-foreground">{provider.requirementsSummary}</p>
      {activePrerequisites.length > 0 && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950">
          <p className="flex items-center gap-1.5 font-semibold">
            <ShieldAlert className="size-4 shrink-0" aria-hidden="true" />
            {selectedConnector && !selectedConnector.implemented
              ? 'Phương thức này chưa sẵn sàng thực thi trong môi trường hiện tại'
              : 'Điều kiện cần cho kết nối live chưa hoàn tất'}
          </p>
          <ul className="mt-2 list-disc space-y-1 pl-4">
            {activePrerequisites.map(item => <li key={item}>{item}</li>)}
          </ul>
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        <span className="font-medium text-foreground">Hành động khuyến nghị:</span> {provider.nextAction}
      </p>
      <div className="flex flex-wrap items-center gap-2 pt-2">
        {connectorLiveReady ? (
          <Button type="button" size="sm" onClick={onContinue}>
            Tiếp tục cấp quyền live <ArrowRight className="ml-1 size-4" />
          </Button>
        ) : connectorLiveConfigurable ? (
          <Button type="button" size="sm" onClick={onContinue}>
            Tiếp tục nhập thông tin xác thực live <ArrowRight className="ml-1 size-4" />
          </Button>
        ) : canCreateSyntheticConnection ? (
          <Button type="button" size="sm" onClick={onContinue}>
            Tiếp tục thiết lập kết nối môi trường cách ly <ArrowRight className="ml-1 size-4" />
          </Button>
        ) : (
          <p className="text-xs text-muted-foreground">
            {!isAdmin
              ? 'Cần quyền Quản trị viên (Admin) của không gian làm việc để thiết lập kết nối.'
              : selectedConnector && !selectedConnector.implemented
                ? 'Phương thức đã chọn chưa triển khai runtime thực thi. Hãy chọn phương thức đã kiểm chứng ở trên hoặc liên hệ quản trị hạ tầng.'
                : 'Cần quản trị hạ tầng cấu hình ứng dụng nhà cung cấp trước khi bắt đầu kết nối trực tiếp.'}
          </p>
        )}
      </div>
    </div>
  );
}

export function ConnectWizardSyncStep({
  createdConnectionId,
  validatedConnection,
  resourceLabel,
  validatedResourceId,
  pending,
  hasError,
  onTriggerSync,
}: {
  readonly createdConnectionId: string | null;
  readonly validatedConnection: DirectConnectResult | null;
  readonly resourceLabel: string;
  readonly validatedResourceId: string;
  readonly pending: boolean;
  readonly hasError: boolean;
  readonly onTriggerSync: () => void;
}) {
  return (
    <div className="mt-4 space-y-3 text-sm">
      <p className="flex items-center gap-2 font-medium text-emerald-700">
        <CheckCircle2 className="size-4" aria-hidden="true" />
        Đã tạo kết nối thành công {createdConnectionId ? `(${createdConnectionId.slice(0, 8)}…)` : ''}.
      </p>
      {validatedConnection && (
        <p className="text-xs text-muted-foreground">
          Đã xác thực thông tin bí mật chỉ đọc cho {resourceLabel} <strong>{validatedResourceId}</strong> (phiên bản bí mật v{validatedConnection.credentialVersion} · chế độ {executionModeLabel[validatedConnection.executionMode]}).
        </p>
      )}
      <p className="text-xs text-muted-foreground">
        Kết nối chưa tự động coi là đã đồng bộ cho đến khi máy chủ thực thi đồng bộ và ghi nhận dữ liệu thực tế từ nguồn.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" disabled={pending} onClick={onTriggerSync}>
          <RefreshCw className="mr-1 size-4" />
          {pending ? 'Đang đồng bộ từ nguồn…' : hasError ? 'Thử khởi tạo đồng bộ lại' : 'Khởi tạo đồng bộ'}
        </Button>
      </div>
    </div>
  );
}

export function ConnectWizardDoneStep({
  provider,
  syncResult,
  onClose,
}: {
  readonly provider: ProviderCatalogEntry;
  readonly syncResult: IntegrationSyncResult | null;
  readonly onClose: () => void;
}) {
  return (
    <div className="mt-4 space-y-3 text-sm">
      <p className="flex items-center gap-2 font-medium text-emerald-700">
        <CheckCircle2 className="size-4" aria-hidden="true" />
        Kết nối đã sẵn sàng trong Trung tâm tích hợp.
      </p>
      {syncResult && (
        <dl className="grid gap-2 rounded-lg border bg-muted/30 p-3 text-xs sm:grid-cols-2">
          <div><dt className="text-muted-foreground">Trạng thái tác vụ</dt><dd className="font-semibold text-foreground">{syncStateLabel[syncResult.state]}</dd></div>
          <div><dt className="text-muted-foreground">Chế độ thực thi</dt><dd className="font-semibold text-foreground">{executionModeLabel[syncResult.executionMode]}</dd></div>
          <div><dt className="text-muted-foreground">Bản ghi đã ghi nhận</dt><dd className="font-semibold text-foreground">{syncResult.recordsAcquired === null ? 'UNKNOWN' : syncResult.recordsAcquired} · Độ đầy đủ {syncResult.completeness}</dd></div>
          <div><dt className="text-muted-foreground">Mã tác vụ</dt><dd className="font-mono text-[11px] text-foreground">{syncResult.syncJobId}</dd></div>
          <div className="sm:col-span-2"><dt className="text-muted-foreground">Bước tiếp theo</dt><dd className="text-foreground">{syncResult.nextAction}</dd></div>
        </dl>
      )}
      <div className="flex flex-wrap gap-2 pt-1">
        {provider.destinationModules.map(mod => {
          const route = destinationRouteByModule[mod];
          if (!route) return null;
          return (
            <Link key={mod} to={route} className="inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium hover:bg-accent">
              Mở {mod} <ExternalLink className="size-3.5" aria-hidden="true" />
            </Link>
          );
        })}
        <Button type="button" variant="outline" size="sm" onClick={onClose}>Hoàn tất</Button>
      </div>
    </div>
  );
}
