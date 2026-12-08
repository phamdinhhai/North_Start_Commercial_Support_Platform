import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  LAYOUT_PRESET_LABELS,
  type CrmCockpitLayoutPreset,
  type CrmCustomFieldDefinition,
  type CrmPipelineDefinition,
  type CrmPipelineStage,
} from '@/api/crm-types';

export interface EditableStage {
  readonly key: string;
  readonly label: string;
  readonly order: number;
  readonly canonicalStateHint: string;
  readonly levelCode: string;
  readonly probabilityPct: string;
  readonly rottingAfterDays: string;
  readonly mandatoryFieldsText: string;
  readonly isTerminal?: boolean;
  readonly subStatusReasons?: Readonly<Record<string, readonly string[]>>;
}

export function toEditableStages(pipeline: CrmPipelineDefinition): EditableStage[] {
  return pipeline.stages.map((s, idx) => ({
    key: s.stageKey ?? s.key,
    label: s.label,
    order: s.order ?? idx + 1,
    canonicalStateHint: s.canonicalStateHint ?? 'Unknown',
    levelCode: s.levelCode ?? '',
    probabilityPct: typeof s.probabilityPct === 'number' ? String(s.probabilityPct) : '',
    rottingAfterDays: typeof s.rottingAfterDays === 'number' ? String(s.rottingAfterDays) : '',
    mandatoryFieldsText: (s.mandatoryFieldsOnExit ?? []).join(', '),
    isTerminal: s.isTerminal,
    subStatusReasons: s.subStatusReasons,
  }));
}

export function parseEditableStage(s: EditableStage, idx: number): CrmPipelineStage {
  const pctRaw = s.probabilityPct.trim();
  const rotRaw = s.rottingAfterDays.trim();
  const mandatory = s.mandatoryFieldsText.split(',').map(v => v.trim()).filter(Boolean);
  return {
    key: s.key,
    label: s.label.trim() || s.key,
    order: idx + 1,
    canonicalStateHint: s.canonicalStateHint || 'Unknown',
    levelCode: s.levelCode.trim() ? s.levelCode.trim() : null,
    ...(pctRaw !== '' && Number.isFinite(Number(pctRaw))
      ? { probabilityPct: Math.max(0, Math.min(100, Math.round(Number(pctRaw)))) }
      : {}),
    rottingAfterDays: rotRaw !== '' && Number.isFinite(Number(rotRaw))
      ? Math.max(1, Math.min(365, Math.round(Number(rotRaw))))
      : null,
    mandatoryFieldsOnExit: mandatory,
    ...(s.subStatusReasons ? { subStatusReasons: s.subStatusReasons } : {}),
    ...(s.isTerminal !== undefined ? { isTerminal: s.isTerminal } : {}),
  };
}

export function CrmConfigBusinessTier({
  isAdmin,
  layoutPreset,
  pipelines,
  activePipelineId,
  draftStages,
  customFields,
  onLayoutPresetChange,
  onPipelineSelect,
  onStageFieldChange,
}: {
  readonly isAdmin: boolean;
  readonly layoutPreset: CrmCockpitLayoutPreset;
  readonly pipelines: readonly CrmPipelineDefinition[];
  readonly activePipelineId: string;
  readonly draftStages: readonly EditableStage[];
  readonly customFields: readonly CrmCustomFieldDefinition[];
  readonly onLayoutPresetChange: (preset: CrmCockpitLayoutPreset) => void;
  readonly onPipelineSelect: (pipelineId: string) => void;
  readonly onStageFieldChange: (idx: number, field: keyof EditableStage, value: string) => void;
}) {
  return (
    <div className="space-y-4" data-testid="crm-config-tier2-panel">
      <div className="grid gap-3 rounded-lg border p-4 sm:grid-cols-2">
        <div className="grid gap-1.5">
          <Label htmlFor="crm-layout-preset">Bố cục Lead Care Cockpit</Label>
          <select
            id="crm-layout-preset"
            disabled={!isAdmin}
            value={layoutPreset}
            onChange={e => onLayoutPresetChange(e.target.value as CrmCockpitLayoutPreset)}
            className="h-9 rounded-md border bg-background px-2.5 text-xs"
            data-testid="layout-preset-select"
          >
            {(Object.keys(LAYOUT_PRESET_LABELS) as CrmCockpitLayoutPreset[]).map(k => (
              <option key={k} value={k}>{LAYOUT_PRESET_LABELS[k]}</option>
            ))}
          </select>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="crm-edit-pipeline">Business Pipeline</Label>
          <select
            id="crm-edit-pipeline"
            value={activePipelineId}
            onChange={e => onPipelineSelect(e.target.value)}
            className="h-9 rounded-md border bg-background px-2.5 text-xs"
          >
            {pipelines.map(p => <option key={p.id} value={p.id}>{p.name} ({p.stages.length} tầng)</option>)}
          </select>
        </div>
      </div>

      <div className="space-y-2 rounded-lg border p-4">
        <h3 className="text-sm font-semibold">Giai đoạn Pipeline (levelCode là tùy chọn — bỏ trống nếu không dùng L1–L8)</h3>
        <div className="space-y-2">
          {draftStages.map((st, idx) => (
            <div key={st.key} className="grid gap-2 rounded-md border bg-muted/20 p-2.5 text-xs sm:grid-cols-12">
              <div className="sm:col-span-3">
                <Label className="text-[10px] text-muted-foreground">Tên giai đoạn ({st.key})</Label>
                <Input disabled={!isAdmin} value={st.label} onChange={e => onStageFieldChange(idx, 'label', e.target.value)} className="mt-0.5 h-8 text-xs" />
              </div>
              <div className="sm:col-span-2">
                <Label className="text-[10px] text-muted-foreground">Level (tùy chọn)</Label>
                <Input disabled={!isAdmin} value={st.levelCode} onChange={e => onStageFieldChange(idx, 'levelCode', e.target.value)} placeholder="Trống = không" className="mt-0.5 h-8 text-xs" />
              </div>
              <div className="sm:col-span-2">
                <Label className="text-[10px] text-muted-foreground">Trọng số %</Label>
                <Input disabled={!isAdmin} type="number" min={0} max={100} value={st.probabilityPct} onChange={e => onStageFieldChange(idx, 'probabilityPct', e.target.value)} className="mt-0.5 h-8 text-xs" />
              </div>
              <div className="sm:col-span-2">
                <Label className="text-[10px] text-muted-foreground">SLA Rotting (ngày)</Label>
                <Input disabled={!isAdmin} type="number" min={1} max={365} value={st.rottingAfterDays} onChange={e => onStageFieldChange(idx, 'rottingAfterDays', e.target.value)} placeholder="Không" className="mt-0.5 h-8 text-xs" />
              </div>
              <div className="sm:col-span-3">
                <Label className="text-[10px] text-muted-foreground">Trường bắt buộc khi rời</Label>
                <Input disabled={!isAdmin} value={st.mandatoryFieldsText} onChange={e => onStageFieldChange(idx, 'mandatoryFieldsText', e.target.value)} placeholder="VD: current_level" className="mt-0.5 h-8 text-xs" />
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="rounded-lg border p-4 text-xs">
        <h3 className="font-semibold">Trường dữ liệu nghiệp vụ ({customFields.length})</h3>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {customFields.map(f => (
            <Badge key={f.key} variant="outline">{f.label} ({f.key} · {f.type ?? 'text'})</Badge>
          ))}
        </div>
      </div>
    </div>
  );
}
