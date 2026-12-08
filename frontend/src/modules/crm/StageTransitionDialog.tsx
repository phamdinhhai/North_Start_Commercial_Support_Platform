import { useMemo, useState, type FormEvent } from 'react';
import { AlertTriangle, ArrowRightLeft, ShieldAlert } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ErrorNotice } from '@/app/shared';
import { northStart } from '@/providers/north-start';
import {
  EDUCATION_FIELD_LABELS,
  type CrmCustomFieldDefinition,
  type CrmDealRecord,
  type CrmPipelineStage,
  type CrmSubStatusCategory,
} from '@/api/crm-types';

function resolveStageKey(stage: CrmPipelineStage): string {
  return stage.stageKey ?? stage.key;
}

function resolveDealId(deal: CrmDealRecord): string {
  return deal.dealId ?? deal.id ?? '';
}

export interface StageTransitionDialogProps {
  readonly deal: CrmDealRecord;
  readonly stages: readonly CrmPipelineStage[];
  readonly customFields?: readonly CrmCustomFieldDefinition[];
  readonly existingFieldValues?: Readonly<Record<string, unknown>>;
  readonly initialTargetStageKey?: string;
  readonly initialSubStatusCategory?: CrmSubStatusCategory;
  readonly initialMissingFieldKeys?: readonly string[];
  readonly onClose: () => void;
  readonly onCompleted: (message: string) => void;
}

export function StageTransitionDialog({
  deal,
  stages,
  customFields = [],
  existingFieldValues,
  initialTargetStageKey,
  initialSubStatusCategory,
  initialMissingFieldKeys = [],
  onClose,
  onCompleted,
}: StageTransitionDialogProps) {
  const dealId = resolveDealId(deal);
  const currentStage = useMemo(
    () => stages.find(s => resolveStageKey(s) === deal.stageKey),
    [stages, deal.stageKey],
  );
  const [targetStageKey, setTargetStageKey] = useState(initialTargetStageKey || deal.stageKey);
  const [subStatusCategory, setSubStatusCategory] = useState<CrmSubStatusCategory>(
    initialSubStatusCategory ?? (deal.subStatusCategory ?? 'active'),
  );
  const [subStatusReason, setSubStatusReason] = useState(deal.subStatusReason ?? '');
  const [reason, setReason] = useState('');
  const [serverMissingKeys, setServerMissingKeys] = useState<readonly string[]>(initialMissingFieldKeys);
  const [fieldValues, setFieldValues] = useState<Record<string, string>>({});
  const [unknownToggles, setUnknownToggles] = useState<Record<string, boolean>>({});
  const [unknownReasons, setUnknownReasons] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const targetStage = useMemo(
    () => stages.find(s => resolveStageKey(s) === targetStageKey),
    [stages, targetStageKey],
  );

  const stageChangeRequested = targetStageKey !== deal.stageKey;

  const requiredFieldKeys = useMemo(() => {
    const keys = new Set<string>(serverMissingKeys);
    if (stageChangeRequested && currentStage?.mandatoryFieldsOnExit?.length) {
      for (const key of currentStage.mandatoryFieldsOnExit) {
        const existing = existingFieldValues?.[key];
        if (existing === undefined || existing === null || String(existing).trim() === '') {
          keys.add(key);
        }
      }
    }
    return Array.from(keys);
  }, [serverMissingKeys, stageChangeRequested, currentStage, existingFieldValues]);

  const suggestedSubReasons = useMemo(() => {
    const fromTarget = targetStage?.subStatusReasons?.[subStatusCategory];
    if (fromTarget?.length) return fromTarget;
    const fromCurrent = currentStage?.subStatusReasons?.[subStatusCategory];
    return fromCurrent ?? [];
  }, [targetStage, currentStage, subStatusCategory]);

  function fieldLabel(key: string): string {
    const def = customFields.find(f => f.key === key);
    return def?.label ?? EDUCATION_FIELD_LABELS[key] ?? key;
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !dealId) return;

    if ((subStatusCategory === 'delay' || subStatusCategory === 'cancel') && !subStatusReason.trim()) {
      setError('Vui lòng ghi rõ lý do Delay / Cancel để phục vụ báo cáo phễu thương mại.');
      return;
    }

    const customFieldUpdates: Record<string, string> = {};
    const unknownExceptions: Record<string, { reason: string }> = {};

    for (const key of requiredFieldKeys) {
      if (unknownToggles[key]) {
        const excReason = (unknownReasons[key] ?? '').trim();
        if (!excReason) {
          setError(`Vui lòng nhập lý do ngoại lệ UNKNOWN cho trường "${fieldLabel(key)}" (I-08).`);
          return;
        }
        unknownExceptions[key] = { reason: excReason };
      } else {
        const val = (fieldValues[key] ?? '').trim();
        if (!val) {
          setError(`Vui lòng nhập "${fieldLabel(key)}" hoặc đánh dấu "Chưa rõ (UNKNOWN) — ghi nhận ngoại lệ có lý do".`);
          return;
        }
        customFieldUpdates[key] = val;
      }
    }

    const ticket = northStart.generation;
    setBusy(true);
    setError('');
    try {
      await northStart.request(`/v1/crm/deals/${encodeURIComponent(dealId)}/stage`, {
        method: 'POST',
        body: JSON.stringify({
          stageKey: targetStageKey,
          subStatusCategory,
          ...(subStatusReason.trim() ? { subStatusReason: subStatusReason.trim() } : {}),
          reason: reason.trim() || `Cập nhật giai đoạn ${targetStageKey} (${subStatusCategory})`,
          ...(Object.keys(customFieldUpdates).length > 0 ? { customFieldUpdates } : {}),
          ...(Object.keys(unknownExceptions).length > 0 ? { unknownExceptions } : {}),
        }),
        redirectOnForbidden: false,
      });
      if (ticket !== northStart.generation) return;
      const targetLabel = targetStage?.label ?? targetStageKey;
      onCompleted(
        `Đã cập nhật cơ hội "${deal.title}" → ${targetLabel} (${subStatusCategory}). Trạng thái chuẩn CE-1 của Lead không bị thay đổi (ADR-011).`,
      );
    } catch (cause: any) {
      if (ticket !== northStart.generation) return;
      const body = cause?.body;
      if (cause?.status === 422 && body?.code === 'MANDATORY_EXIT_FIELDS_MISSING') {
        const missing = Array.isArray(body?.details?.missingFieldKeys)
          ? (body.details.missingFieldKeys as string[])
          : [];
        if (missing.length > 0) {
          setServerMissingKeys(prev => Array.from(new Set([...prev, ...missing])));
        }
        setError(
          'Cần bổ sung trường bắt buộc theo ngữ cảnh trước khi rời giai đoạn, hoặc xác nhận "Chưa rõ (UNKNOWN) — ghi nhận ngoại lệ có lý do" (I-08).',
        );
      } else {
        setError(cause?.status === 403
          ? 'Bạn không có quyền cập nhật giai đoạn cơ hội này.'
          : cause?.message || 'Không thể cập nhật giai đoạn cơ hội.');
      }
    } finally {
      if (ticket === northStart.generation) setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={open => { if (!open && !busy) onClose(); }}>
      <DialogContent className="max-h-[90svh] overflow-auto sm:max-w-lg" data-testid="stage-transition-dialog">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ArrowRightLeft className="size-4 text-primary" /> Chuyển giai đoạn & Trạng thái cơ hội
          </DialogTitle>
          <DialogDescription>
            Cơ hội: <strong>{deal.title}</strong>. Mọi cập nhật đều được ghi lịch sử append-only.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-teal-200 bg-teal-50/70 p-2.5 text-xs text-teal-950">
          <ShieldAlert className="size-4 shrink-0 text-teal-700" />
          <Badge variant="secondary">ADR-011</Badge>
          <span>Business Pipeline Stage ≠ Canonical Lead CommercialState. Chuyển giai đoạn Deal không tự đổi trạng thái Lead.</span>
        </div>

        <form className="space-y-4" onSubmit={event => void submit(event)}>
          <ErrorNotice message={error} />

          <div className="grid gap-1.5">
            <Label htmlFor="stage-transition-target">Giai đoạn Business Pipeline</Label>
            <select
              id="stage-transition-target"
              value={targetStageKey}
              onChange={e => setTargetStageKey(e.target.value)}
              className="h-10 rounded-md border bg-background px-3 text-sm"
            >
              {stages.map(s => {
                const key = resolveStageKey(s);
                return (
                  <option key={key} value={key}>
                    {s.levelCode ? `[${s.levelCode}] ` : ''}{s.label}
                  </option>
                );
              })}
            </select>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <Label htmlFor="stage-sub-status">Phân loại trạng thái (Sub-status)</Label>
              <select
                id="stage-sub-status"
                value={subStatusCategory}
                onChange={e => setSubStatusCategory(e.target.value as CrmSubStatusCategory)}
                className="h-10 rounded-md border bg-background px-3 text-sm"
              >
                <option value="active">Active · Đang chăm sóc</option>
                <option value="delay">Delay · Tạm hoãn / Chờ</option>
                <option value="cancel">Cancel · Hủy / Dừng chăm sóc</option>
              </select>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="stage-sub-reason">
                Lý do trạng thái {subStatusCategory === 'active' ? '(tùy chọn)' : '*'}
              </Label>
              <Input
                id="stage-sub-reason"
                value={subStatusReason}
                required={subStatusCategory !== 'active'}
                onChange={e => setSubStatusReason(e.target.value)}
                placeholder={subStatusCategory === 'delay' ? 'VD: Chờ lịch thi / Chờ gia đình' : 'VD: Chọn trung tâm khác / Chưa có nhu cầu'}
              />
            </div>
          </div>

          {suggestedSubReasons.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {suggestedSubReasons.map(item => (
                <Button
                  key={item}
                  type="button"
                  size="sm"
                  variant={subStatusReason === item ? 'default' : 'outline'}
                  className="h-7 px-2 text-xs"
                  onClick={() => setSubStatusReason(item)}
                >
                  {item}
                </Button>
              ))}
            </div>
          )}

          {requiredFieldKeys.length > 0 && (
            <div className="space-y-3 rounded-xl border border-amber-300 bg-amber-50/70 p-3.5" data-testid="mandatory-exit-fields-section">
              <p className="flex items-center gap-1.5 text-xs font-semibold text-amber-950">
                <AlertTriangle className="size-4 shrink-0 text-amber-700" />
                Thông tin bắt buộc theo ngữ cảnh khi rời giai đoạn ({requiredFieldKeys.length})
              </p>
              <p className="text-xs text-amber-900">
                Điền thông tin thật từ khách hàng. Nếu chưa biết, chọn <strong>Chưa rõ (UNKNOWN)</strong> kèm lý do thay vì nhập dữ liệu giả (I-08).
              </p>
              {requiredFieldKeys.map(key => {
                const isUnknown = Boolean(unknownToggles[key]);
                return (
                  <div key={key} className="space-y-2 rounded-lg border bg-white p-3">
                    <Label htmlFor={`mandatory-field-${key}`} className="text-xs font-semibold">
                      {fieldLabel(key)} <span className="font-mono text-[10px] text-muted-foreground">({key})</span>
                    </Label>
                    <Input
                      id={`mandatory-field-${key}`}
                      disabled={isUnknown}
                      value={fieldValues[key] ?? ''}
                      onChange={e => setFieldValues(prev => ({ ...prev, [key]: e.target.value }))}
                      placeholder={isUnknown ? 'Đã ghi nhận ngoại lệ UNKNOWN' : `Nhập ${fieldLabel(key)}…`}
                    />
                    <label className="flex items-center gap-2 text-xs text-slate-700">
                      <input
                        type="checkbox"
                        checked={isUnknown}
                        onChange={e => setUnknownToggles(prev => ({ ...prev, [key]: e.target.checked }))}
                        data-testid={`unknown-exception-toggle-${key}`}
                      />
                      <span>Chưa rõ (UNKNOWN) — ghi nhận ngoại lệ có lý do</span>
                    </label>
                    {isUnknown && (
                      <Input
                        value={unknownReasons[key] ?? ''}
                        onChange={e => setUnknownReasons(prev => ({ ...prev, [key]: e.target.value }))}
                        placeholder="Lý do chưa rõ (VD: Khách hẹn cung cấp sau khi kiểm tra đầu vào)…"
                        data-testid={`unknown-exception-reason-${key}`}
                      />
                    )}
                  </div>
                );
              })}
            </div>
          )}

          <div className="grid gap-1.5">
            <Label htmlFor="stage-transition-reason">Ghi chú kiểm toán (tùy chọn)</Label>
            <Input
              id="stage-transition-reason"
              value={reason}
              onChange={e => setReason(e.target.value)}
              placeholder="VD: Khách xác nhận đặt lịch kiểm tra trình độ thứ 5"
            />
          </div>

          <div className="flex justify-end gap-2 border-t pt-3">
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>Đóng</Button>
            <Button type="submit" disabled={busy} data-testid="stage-transition-submit">
              {busy ? 'Đang cập nhật…' : 'Xác nhận chuyển giai đoạn'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
