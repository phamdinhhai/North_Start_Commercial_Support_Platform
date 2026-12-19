import { CheckCircle2, KeyRound, Power, Trash2, Wrench } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { ManagedConnectionItem, ModelQualificationCapability } from './ModelManagementCenterPanel';

const CAPABILITY_OPTIONS: readonly { value: ModelQualificationCapability; label: string }[] = [
  { value: 'structured_output', label: 'Structured Output' },
  { value: 'tool_calling', label: 'Tool Calling' },
  { value: 'text_generation', label: 'Text Generation' },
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
  readonly onRegisterModel: () => void;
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
  return (
    <div
      data-testid={`model-mgmt-conn-${conn.connectionId}`}
      className="rounded-lg border bg-background p-3 space-y-2.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-semibold text-foreground">{conn.displayName}</span>
          <Badge variant="outline" className="font-mono text-[10px]">{conn.provider}</Badge>
          <Badge variant={disabled ? 'destructive' : 'secondary'} className="text-[10px]">{conn.status}</Badge>
          <Badge variant={conn.credentialConfigured ? 'default' : 'outline'} className="text-[10px]">
            <KeyRound className="mr-1 size-3" aria-hidden="true" />
            {conn.credentialConfigured ? 'Khóa đã mã hóa AES-GCM' : 'Chưa lưu khóa API'}
          </Badge>
          {conn.lastCheckedAt && (
            <span className="text-[10px] text-muted-foreground">Kiểm tra: {conn.lastCheckedAt}</span>
          )}
        </div>
        {!disabled && (
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={onTestConnection}
              data-testid={`model-mgmt-test-${conn.connectionId}`}
            >
              <CheckCircle2 className="mr-1 size-3.5" aria-hidden="true" /> Kiểm tra transport
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={onDisableConnection}
              data-testid={`model-mgmt-disable-${conn.connectionId}`}
            >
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
            placeholder="Nhập API Key mới (mã hóa phía máy chủ, không lưu trên trình duyệt)"
            value={credValue}
            onChange={(e) => onCredChange(e.target.value)}
            className="h-7 max-w-sm text-xs"
            data-testid={`model-mgmt-cred-input-${conn.connectionId}`}
          />
          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled={busy || !credValue.trim()}
            onClick={onSaveCredential}
            data-testid={`model-mgmt-cred-save-${conn.connectionId}`}
          >
            <KeyRound className="mr-1 size-3" aria-hidden="true" /> Lưu / Xoay vòng khóa
          </Button>
          {conn.credentialConfigured && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={onRevokeCredential}
              data-testid={`model-mgmt-cred-revoke-${conn.connectionId}`}
            >
              <Trash2 className="mr-1 size-3" aria-hidden="true" /> Thu hồi khóa
            </Button>
          )}
        </div>
      )}

      <div className="space-y-1.5">
        {conn.models.map((m) => {
          const capKey = `${conn.connectionId}:${m.modelId}`;
          return (
            <div key={m.modelId} className="flex flex-wrap items-center justify-between gap-2 rounded border bg-muted/10 px-2.5 py-1.5">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-mono font-medium text-foreground">{m.modelId}</span>
                <span className="text-muted-foreground">({m.displayName})</span>
                <Badge variant={m.qualification === 'registry_only' ? 'outline' : 'secondary'} className="font-mono text-[10px]">
                  {m.qualification}
                </Badge>
                {(m.qualifiedCapabilities ?? []).map((cap) => (
                  <Badge key={cap} variant="default" className="font-mono text-[10px]">✓ {cap}</Badge>
                ))}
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
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => onQualifyModel(m.modelId)}
                    data-testid={`model-mgmt-qualify-${m.modelId}`}
                  >
                    <Wrench className="mr-1 size-3" aria-hidden="true" /> Kiểm định
                  </Button>
                </div>
              )}
            </div>
          );
        })}

        {!disabled && (
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <Input
              placeholder="Model ID (VD: gpt-4o-mini / synthetic-v1)"
              value={modelForm.modelId}
              onChange={(e) => onModelFormChange({ ...modelForm, modelId: e.target.value })}
              className="h-7 max-w-52 text-xs font-mono"
              data-testid={`model-mgmt-add-model-id-${conn.connectionId}`}
            />
            <Input
              placeholder="Tên hiển thị model"
              value={modelForm.displayName}
              onChange={(e) => onModelFormChange({ ...modelForm, displayName: e.target.value })}
              className="h-7 max-w-52 text-xs"
              data-testid={`model-mgmt-add-model-name-${conn.connectionId}`}
            />
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy || !modelForm.modelId.trim() || !modelForm.displayName.trim()}
              onClick={onRegisterModel}
              data-testid={`model-mgmt-add-model-btn-${conn.connectionId}`}
            >
              Đăng ký Model
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
