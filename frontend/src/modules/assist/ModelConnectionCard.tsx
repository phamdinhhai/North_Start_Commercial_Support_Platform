import { useMemo, useState } from 'react';
import { CheckCircle2, KeyRound, Loader2, Power, Search, Sparkles, Trash2, Wrench } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { northStart } from '@/providers/north-start';
import type { ManagedConnectionItem, ModelQualificationCapability } from './ModelManagementCenterPanel';

interface DiscoveredCatalogModel {
  readonly modelId: string;
  readonly displayName: string;
  readonly contextLength?: number | null;
  readonly supportsVision?: boolean;
  readonly pricingHint?: string | null;
}

const CAPABILITY_OPTIONS: readonly { value: ModelQualificationCapability; label: string }[] = [
  { value: 'structured_output', label: 'Đầu ra có cấu trúc' },
  { value: 'tool_calling', label: 'Gọi công cụ (Tools)' },
  { value: 'text_generation', label: 'Sinh văn bản' },
];

export interface ModelConnectionCardProps {
  readonly conn: ManagedConnectionItem;
  readonly busy: boolean;
  readonly credValue: string;
  readonly modelForm: { readonly modelId: string; readonly displayName: string };
  readonly capSelection: Readonly<Record<string, ModelQualificationCapability>>;
  readonly onCredChange: (val: string) => void;
  readonly onSaveCredential: () => void;
  readonly onRevokeCredential: () => void;
  readonly onTestConnection: () => void;
  readonly onDisableConnection: () => void;
  readonly onModelFormChange: (next: { readonly modelId: string; readonly displayName: string }) => void;
  readonly onRegisterModel: (override?: { readonly modelId: string; readonly displayName: string }) => void;
  readonly onCapChange: (capKey: string, cap: ModelQualificationCapability) => void;
  readonly onQualifyModel: (modelId: string) => void;
}

export function ModelConnectionCard({
  conn,
  busy,
  credValue,
  modelForm,
  capSelection,
  onCredChange,
  onSaveCredential,
  onRevokeCredential,
  onTestConnection,
  onDisableConnection,
  onModelFormChange,
  onRegisterModel,
  onCapChange,
  onQualifyModel,
}: ModelConnectionCardProps) {
  const disabled = conn.status === 'disabled';
  const [catalogOpen, setCatalogOpen] = useState(false);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [catalogSource, setCatalogSource] = useState<'live' | 'preset' | null>(null);
  const [catalogItems, setCatalogItems] = useState<readonly DiscoveredCatalogModel[]>([]);
  const [catalogSearch, setCatalogSearch] = useState('');

  const registeredIds = useMemo(() => new Set(conn.models.map((m) => m.modelId)), [conn.models]);
  const filteredCatalog = useMemo(() => {
    const q = catalogSearch.trim().toLowerCase();
    return catalogItems.filter((m) => !q || m.modelId.toLowerCase().includes(q) || m.displayName.toLowerCase().includes(q)).slice(0, 30);
  }, [catalogItems, catalogSearch]);

  async function handleDiscoverCatalog() {
    setCatalogOpen(true);
    setCatalogLoading(true);
    try {
      const res = await northStart.request<{ readonly source: 'live' | 'preset'; readonly models: readonly DiscoveredCatalogModel[] }>(
        `/v1/ai-center/models/connections/${encodeURIComponent(conn.connectionId)}/discover`,
        { redirectOnForbidden: false },
      );
      setCatalogSource(res.source);
      setCatalogItems(Array.isArray(res.models) ? res.models : []);
    } catch {
      setCatalogItems([]);
    } finally {
      setCatalogLoading(false);
    }
  }

  return (
    <div data-testid={`model-mgmt-conn-${conn.connectionId}`} className="rounded-lg border bg-background p-3 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-semibold text-foreground">{conn.displayName}</span>
          <Badge variant="outline" className="font-mono text-[10px]">{conn.provider}</Badge>
          <Badge variant={disabled ? 'destructive' : 'secondary'} className="text-[10px]">
            {disabled ? 'Đã tắt' : conn.status === 'offline_verified' ? 'Đang hoạt động' : 'Chưa kiểm tra'}
          </Badge>
          <Badge variant={conn.credentialConfigured ? 'default' : 'outline'} className="text-[10px]">
            <KeyRound className="mr-1 size-3" aria-hidden="true" />
            {conn.credentialConfigured ? 'Đã lưu khóa API' : 'Chưa lưu khóa API'}
          </Badge>
        </div>
        {!disabled && (
          <div className="flex flex-wrap items-center gap-1.5">
            <Button type="button" size="sm" variant="outline" disabled={busy} onClick={onTestConnection} data-testid={`model-mgmt-test-${conn.connectionId}`}>
              <CheckCircle2 className="mr-1 size-3.5" aria-hidden="true" /> Kiểm tra kết nối
            </Button>
            <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={onDisableConnection} data-testid={`model-mgmt-disable-${conn.connectionId}`}>
              <Power className="mr-1 size-3.5" aria-hidden="true" /> Tắt
            </Button>
          </div>
        )}
      </div>

      {!disabled && conn.provider !== 'deterministic' && (
        <div className="flex flex-wrap items-center gap-2 rounded-md border bg-muted/20 p-2">
          <Input
            type="password"
            autoComplete="new-password"
            placeholder="Nhập hoặc thay đổi API Key…"
            value={credValue}
            onChange={(e) => onCredChange(e.target.value)}
            className="h-7 max-w-sm text-xs"
            data-testid={`model-mgmt-cred-input-${conn.connectionId}`}
          />
          <Button type="button" size="sm" variant="secondary" disabled={busy || !credValue.trim()} onClick={onSaveCredential} data-testid={`model-mgmt-cred-save-${conn.connectionId}`}>
            <KeyRound className="mr-1 size-3" aria-hidden="true" /> Lưu / Đổi khóa
          </Button>
          {conn.credentialConfigured && (
            <Button type="button" size="sm" variant="outline" disabled={busy} onClick={onRevokeCredential} data-testid={`model-mgmt-cred-revoke-${conn.connectionId}`}>
              <Trash2 className="mr-1 size-3" aria-hidden="true" /> Thu hồi khóa
            </Button>
          )}
        </div>
      )}

      <div className="space-y-1.5">
        {conn.models.map((m) => {
          const capKey = `${conn.connectionId}:${m.modelId}`;
          const isReady = m.qualification !== 'registry_only';
          return (
            <div key={m.modelId} className="flex flex-wrap items-center justify-between gap-2 rounded border bg-muted/10 px-2.5 py-1.5">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-mono font-medium text-foreground">{m.modelId}</span>
                <span className="text-muted-foreground">({m.displayName})</span>
                <Badge variant={isReady ? 'secondary' : 'outline'} className="text-[10px]">
                  {isReady ? 'Đã sẵn sàng' : 'Chờ kiểm định'}
                </Badge>
              </div>
              {!disabled && (
                <div className="flex items-center gap-1.5">
                  <select
                    aria-label={`Năng lực kiểm định cho ${m.modelId}`}
                    value={capSelection[capKey] ?? 'structured_output'}
                    onChange={(e) => onCapChange(capKey, e.target.value as ModelQualificationCapability)}
                    className="h-7 rounded border bg-background px-1.5 text-[11px]"
                    data-testid={`model-mgmt-cap-select-${m.modelId}`}
                  >
                    {CAPABILITY_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>{opt.label}</option>
                    ))}
                  </select>
                  <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => onQualifyModel(m.modelId)} data-testid={`model-mgmt-qualify-${m.modelId}`}>
                    <Wrench className="mr-1 size-3" aria-hidden="true" /> Kiểm định
                  </Button>
                </div>
              )}
            </div>
          );
        })}

        {!disabled && (
          <div className="space-y-2 pt-1">
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busy || catalogLoading}
                onClick={() => void handleDiscoverCatalog()}
                data-testid={`model-mgmt-discover-${conn.connectionId}`}
              >
                {catalogLoading ? <Loader2 className="mr-1 size-3 animate-spin" /> : <Sparkles className="mr-1 size-3 text-[#2457D6]" />}
                Chọn model từ {conn.provider}
              </Button>
              <Input
                placeholder="Hoặc nhập Model ID tùy chỉnh (VD: google/gemini-2.5-flash)"
                value={modelForm.modelId}
                onChange={(e) => onModelFormChange({ ...modelForm, modelId: e.target.value })}
                className="h-7 max-w-64 text-xs font-mono"
                data-testid={`model-mgmt-add-model-id-${conn.connectionId}`}
              />
              <Input
                placeholder="Tên hiển thị"
                value={modelForm.displayName}
                onChange={(e) => onModelFormChange({ ...modelForm, displayName: e.target.value })}
                className="h-7 max-w-44 text-xs"
                data-testid={`model-mgmt-add-model-name-${conn.connectionId}`}
              />
              <Button
                type="button"
                size="sm"
                disabled={busy || !modelForm.modelId.trim() || !modelForm.displayName.trim()}
                onClick={() => onRegisterModel()}
                data-testid={`model-mgmt-add-model-submit-${conn.connectionId}`}
              >
                Thêm model
              </Button>
            </div>

            {catalogOpen && (
              <div className="rounded-lg border border-[#C9DBFD] bg-[#F8FAFF] p-2.5 space-y-2" data-testid={`model-mgmt-catalog-picker-${conn.connectionId}`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="relative flex-1 min-w-[200px]">
                    <Search className="absolute left-2 top-1.5 size-3.5 text-muted-foreground" aria-hidden="true" />
                    <Input
                      type="search"
                      value={catalogSearch}
                      onChange={(e) => setCatalogSearch(e.target.value)}
                      placeholder="Tìm model theo tên hoặc mã (VD: gemini, claude, gpt, qwen, free)…"
                      className="h-7 pl-7 text-xs bg-white"
                    />
                  </div>
                  <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
                    {catalogSource && <span>{catalogSource === 'live' ? `Danh mục trực tiếp (${catalogItems.length})` : `Gợi ý phổ biến (${catalogItems.length})`}</span>}
                    <button type="button" onClick={() => setCatalogOpen(false)} className="text-[#2457D6] hover:underline">Đóng</button>
                  </div>
                </div>
                {catalogLoading ? (
                  <p className="py-3 text-center text-[11px] text-muted-foreground">Đang tải danh sách model…</p>
                ) : filteredCatalog.length === 0 ? (
                  <p className="py-2 text-center text-[11px] text-muted-foreground">Không tìm thấy model phù hợp.</p>
                ) : (
                  <div className="max-h-52 space-y-1 overflow-y-auto pr-1">
                    {filteredCatalog.map((item) => {
                      const exists = registeredIds.has(item.modelId);
                      return (
                        <div key={item.modelId} className="flex items-center justify-between gap-2 rounded-md border border-border/70 bg-white px-2.5 py-1.5 text-[11px]">
                          <div className="min-w-0">
                            <p className="truncate font-medium text-[#18273A]">{item.displayName}</p>
                            <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-muted-foreground">
                              <span className="font-mono">{item.modelId}</span>
                              {item.supportsVision && <span className="rounded bg-[#EEF4FF] px-1 text-[#2457D6]">Vision</span>}
                              {item.pricingHint && <span className="rounded bg-[#E4F4EC] px-1 text-[#136342]">{item.pricingHint}</span>}
                            </div>
                          </div>
                          <Button
                            type="button"
                            size="sm"
                            variant={exists ? 'ghost' : 'outline'}
                            className="h-6 shrink-0 px-2 text-[10px]"
                            disabled={busy || exists}
                            onClick={() => onRegisterModel({ modelId: item.modelId, displayName: item.displayName })}
                          >
                            {exists ? 'Đã thêm' : '+ Chọn'}
                          </Button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
