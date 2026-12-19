import { Database, ShieldAlert } from 'lucide-react';
import { DATASET_GATE_LABELS, type DatasetOption } from './integration-onboarding-helpers';

export interface CapabilityDataPlanPickerProps {
  readonly options: readonly DatasetOption[];
  readonly selectedIds: readonly string[];
  readonly disabled?: boolean;
  readonly onToggle: (id: string) => void;
}

export function CapabilityDataPlanPicker({
  options,
  selectedIds,
  disabled = false,
  onToggle,
}: CapabilityDataPlanPickerProps) {
  const coreOptions = options.filter((o) => o.group === 'core');
  const extendedOptions = options.filter((o) => o.group === 'extended');

  return (
    <div className="space-y-3" data-testid="capability-data-plan-picker">
      <div className="space-y-1.5">
        <p className="flex items-center gap-1.5 font-semibold text-foreground">
          <Database className="size-3.5 text-primary" aria-hidden="true" />
          Cốt lõi (Khuyến nghị · Chỉ đọc)
        </p>
        <div className="space-y-1.5">
          {coreOptions.map((ds) => {
            const checked = selectedIds.includes(ds.id);
            return (
              <label
                key={ds.id}
                className={`flex cursor-pointer items-start gap-2 rounded-md border px-2.5 py-2 text-xs transition-colors ${
                  checked ? 'border-primary/40 bg-primary/5' : 'border-border/70 bg-background'
                }`}
              >
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={disabled}
                  onChange={() => onToggle(ds.id)}
                  data-testid={`explorer-dataset-${ds.id}`}
                  className="mt-0.5 size-3.5 shrink-0 rounded border-input accent-primary"
                />
                <span className="min-w-0 flex-1 space-y-0.5">
                  <span className="block font-medium text-foreground">{ds.label}</span>
                  <span className="block text-[11px] leading-4 text-muted-foreground">{ds.retentionNote}</span>
                </span>
              </label>
            );
          })}
        </div>
      </div>

      {extendedOptions.length > 0 && (
        <div className="space-y-1.5" data-testid="capability-extended-group">
          <p className="flex items-center gap-1.5 font-semibold text-amber-950">
            <ShieldAlert className="size-3.5 text-amber-700" aria-hidden="true" />
            Mở rộng / Cần quyền riêng (mặc định tắt)
          </p>
          <div className="space-y-1.5">
            {extendedOptions.map((ds) => {
              const checked = selectedIds.includes(ds.id);
              return (
                <label
                  key={ds.id}
                  className={`flex cursor-pointer items-start gap-2 rounded-md border px-2.5 py-2 text-xs transition-colors ${
                    checked ? 'border-amber-400 bg-amber-50/70' : 'border-border/70 bg-background/80'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={disabled}
                    onChange={() => onToggle(ds.id)}
                    data-testid={`explorer-dataset-${ds.id}`}
                    className="mt-0.5 size-3.5 shrink-0 rounded border-input accent-amber-600"
                  />
                  <span className="min-w-0 flex-1 space-y-0.5">
                    <span className="flex flex-wrap items-center gap-1.5">
                      <span className="font-medium text-foreground">{ds.label}</span>
                      {ds.gateTag && (
                        <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-900">
                          {DATASET_GATE_LABELS[ds.gateTag]}
                        </span>
                      )}
                    </span>
                    <span className="block text-[11px] leading-4 text-muted-foreground">{ds.retentionNote}</span>
                    {ds.requirementNote && (
                      <span className="block text-[11px] text-amber-800">{ds.requirementNote}</span>
                    )}
                  </span>
                </label>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
