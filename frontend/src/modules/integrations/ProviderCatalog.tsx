import { useState } from 'react';
import { ArrowRight, CheckCircle2, Plug, ShieldAlert } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ErrorNotice, useRemote } from '@/app/shared';
import { useSession } from '@/providers/north-start';
import { ConnectWizard } from './ConnectWizard';

export type ProviderAvailabilityStatus =
  | 'NOT_IMPLEMENTED'
  | 'CONFIGURATION_REQUIRED'
  | 'PROVIDER_APPROVAL_REQUIRED'
  | 'AVAILABLE'
  | 'AUTHORIZATION_REQUIRED'
  | 'TEMPORARILY_UNAVAILABLE'
  | 'RESTRICTED';

export interface ProviderCatalogEntry {
  readonly id: string;
  readonly name: string;
  readonly scopeSummary: string;
  readonly status: ProviderAvailabilityStatus;
  readonly liveConnectable: boolean;
  readonly syntheticVerified: boolean;
  readonly activeConnectionCount: number;
  readonly destinationModules: readonly string[];
  readonly requirementsSummary: string;
  readonly missingPrerequisites: readonly string[];
  readonly nextAction: string;
}

export interface IntegrationCatalogResponse {
  readonly workspaceId: string;
  readonly environment: 'isolated-synthetic' | 'pilot' | 'production';
  readonly providers: readonly ProviderCatalogEntry[];
  readonly completeness: 'UNKNOWN';
}

const statusLabels: Readonly<Record<ProviderAvailabilityStatus, string>> = {
  NOT_IMPLEMENTED: 'Chưa hỗ trợ',
  CONFIGURATION_REQUIRED: 'Cần cấu hình hệ thống',
  PROVIDER_APPROVAL_REQUIRED: 'Cần ứng dụng & xét duyệt nền tảng',
  AVAILABLE: 'Sẵn sàng kết nối',
  AUTHORIZATION_REQUIRED: 'Cần cấp quyền tài khoản',
  TEMPORARILY_UNAVAILABLE: 'Tạm thời không khả dụng',
  RESTRICTED: 'Bị giới hạn chính sách',
};

export function ProviderCatalog({ onConnected }: { readonly onConnected?: () => void } = {}) {
  const { session } = useSession();
  const [selected, setSelected] = useState<string>();
  const [wizardProviderId, setWizardProviderId] = useState<string>();
  const [revision, setRevision] = useState(0);
  const catalog = useRemote<IntegrationCatalogResponse>('/v1/integrations/catalog', revision);
  const verified = catalog.data?.workspaceId === session.context?.workspaceId ? catalog.data : undefined;
  const providers = verified?.providers ?? [];
  const wizardProvider = providers.find(item => item.id === wizardProviderId);

  return (
    <section aria-labelledby="provider-catalog-title" className="mb-7">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 id="provider-catalog-title" className="text-base font-semibold">Khám phá nền tảng</h2>
        {verified && (
          <Badge variant="outline">
            {verified.environment === 'production'
              ? 'Môi trường vận hành'
              : verified.environment === 'pilot'
                ? 'Môi trường pilot'
                : 'Môi trường cách ly · Chưa bật kết nối live'}
          </Badge>
        )}
      </div>
      {catalog.error ? (
        <ErrorNotice message={catalog.error} />
      ) : catalog.loading && !verified ? (
        <p role="status" className="text-sm text-muted-foreground">Đang tải danh mục nền tảng…</p>
      ) : (
        <>
          <ul className="grid items-start gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {providers.map(provider => {
              const isSelected = selected === provider.id;
              return (
                <li key={provider.id}>
                  <button
                    type="button"
                    aria-pressed={isSelected}
                    aria-controls={isSelected ? 'selected-provider-detail' : undefined}
                    onClick={() => setSelected(current => (current === provider.id ? undefined : provider.id))}
                    className="flex w-full items-start gap-3 rounded-xl border bg-card p-4 text-left shadow-panel hover:border-primary aria-pressed:border-primary aria-pressed:bg-accent"
                  >
                    <Plug aria-hidden="true" className="mt-1 size-4 shrink-0 text-primary" />
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold">{provider.name}</span>
                        {provider.activeConnectionCount > 0 && (
                          <Badge variant="secondary">{provider.activeConnectionCount} kết nối</Badge>
                        )}
                      </span>
                      <span className="mt-1 block text-sm leading-5 text-muted-foreground">{provider.scopeSummary}</span>
                      <span className="mt-2 block text-xs text-muted-foreground">
                        {statusLabels[provider.status]}
                      </span>
                    </span>
                    <ArrowRight aria-hidden="true" className="mt-1 size-4 shrink-0 text-muted-foreground" />
                  </button>
                  {isSelected && (
                    <section
                      id="selected-provider-detail"
                      aria-labelledby="selected-provider-title"
                      aria-live="polite"
                      className="mt-2 rounded-xl border bg-card p-4 shadow-panel"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 id="selected-provider-title" className="font-semibold">{provider.name}</h3>
                        <Badge variant="outline">{statusLabels[provider.status]}</Badge>
                      </div>
                      <p className="mt-2 text-sm text-muted-foreground">{provider.requirementsSummary}</p>
                      {provider.destinationModules.length > 0 && (
                        <p className="mt-2 text-xs text-muted-foreground">
                          <span className="font-medium text-foreground">Phân hệ sử dụng dữ liệu:</span>{' '}
                          {provider.destinationModules.join(' · ')}
                        </p>
                      )}
                      {provider.missingPrerequisites.length > 0 && (
                        <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950">
                          <p className="flex items-center gap-1.5 font-semibold">
                            <ShieldAlert className="size-3.5 shrink-0" aria-hidden="true" />
                            Điều kiện cần trước khi kết nối trực tiếp
                          </p>
                          <ul className="mt-1.5 list-disc space-y-1 pl-4">
                            {provider.missingPrerequisites.map(item => (
                              <li key={item}>{item}</li>
                            ))}
                          </ul>
                        </div>
                      )}
                      <p className="mt-3 text-xs text-muted-foreground">
                        <span className="font-medium text-foreground">Bước tiếp theo:</span> {provider.nextAction}
                      </p>
                      <div className="mt-3 flex flex-wrap items-center gap-2">
                        <Button
                          type="button"
                          size="sm"
                          onClick={() => setWizardProviderId(provider.id)}
                        >
                          {provider.liveConnectable
                            ? `Kết nối ${provider.name}`
                            : `Mở hướng dẫn thiết lập ${provider.name}`}
                        </Button>
                        {provider.syntheticVerified && (
                          <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                            <CheckCircle2 className="size-3.5 text-emerald-600" aria-hidden="true" />
                            Đã kiểm chứng kỹ thuật trong môi trường cách ly
                          </span>
                        )}
                      </div>
                    </section>
                  )}
                </li>
              );
            })}
          </ul>
          {wizardProvider && verified && (
            <ConnectWizard
              provider={wizardProvider}
              environment={verified.environment}
              onClose={() => setWizardProviderId(undefined)}
              onConnected={() => {
                setRevision(v => v + 1);
                onConnected?.();
              }}
            />
          )}
        </>
      )}
    </section>
  );
}
