import { useState } from 'react';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  LAYOUT_PRESET_LABELS,
  type CrmCockpitLayoutPreset,
  type CrmCustomFieldDefinition,
  type CrmPipelineDefinition,
  type CrmPipelineStage,
} from '@/api/crm-types';
import { CrmCustomFieldsEditor } from './CrmCustomFieldsEditor';

const CANONICAL_STATE_HINTS = [
  'New',
  'Accepted',
  'Contacting',
  'FollowUp',
  'Won',
  'Lost',
  'Unknown',
] as const;

const STAGE_KEY_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/i;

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
  savedCustomFieldKeys,
  onLayoutPresetChange,
  onPipelineSelect,
  onStageFieldChange,
  onAddStage,
  onRemoveStage,
  onMoveStage,
  onAddCustomField,
  onUpdateCustomField,
  onRemoveCustomField,
}: {
  readonly isAdmin: boolean;
  readonly layoutPreset: CrmCockpitLayoutPreset;
  readonly pipelines: readonly CrmPipelineDefinition[];
  readonly activePipelineId: string;
  readonly draftStages: readonly EditableStage[];
  readonly customFields: readonly CrmCustomFieldDefinition[];
  readonly savedCustomFieldKeys: ReadonlySet<string>;
  readonly onLayoutPresetChange: (preset: CrmCockpitLayoutPreset) => void;
  readonly onPipelineSelect: (pipelineId: string) => void;
  readonly onStageFieldChange: (idx: number, field: keyof EditableStage, value: string) => void;
  readonly onAddStage: (stage: EditableStage) => void;
  readonly onRemoveStage: (idx: number) => void;
  readonly onMoveStage: (idx: number, direction: -1 | 1) => void;
  readonly onAddCustomField: (field: CrmCustomFieldDefinition) => void;
  readonly onUpdateCustomField: (idx: number, patch: Partial<CrmCustomFieldDefinition>) => void;
  readonly onRemoveCustomField: (idx: number) => void;
}) {
  const [newStageKey, setNewStageKey] = useState('');
  const [newStageLabel, setNewStageLabel] = useState('');
  const [newStageHint, setNewStageHint] = useState<string>('Contacting');
  const [stageError, setStageError] = useState('');

  function handleAddStage() {
    if (!isAdmin) return;
    const key = newStageKey.trim();
    const label = newStageLabel.trim();
    if (!STAGE_KEY_PATTERN.test(key)) {
      setStageError('Stage key phải bắt đầu bằng chữ/số và chỉ chứa a-z, 0-9, _, -.');
      return;
    }
    if (draftStages.some(s => s.key.toLowerCase() === key.toLowerCase())) {
      setStageError(`Stage key "${key}" đã tồn tại trong pipeline.`);
      return;
    }
    if (!label) {
      setStageError('Vui lòng nhập tên giai đoạn mới.');
      return;
    }
    setStageError('');
    onAddStage({
      key,
      label,
      order: draftStages.length + 1,
      canonicalStateHint: newStageHint,
      levelCode: '',
      probabilityPct: '50',
      rottingAfterDays: '7',
      mandatoryFieldsText: '',
    });
    setNewStageKey('');
    setNewStageLabel('');
    setNewStageHint('Contacting');
  }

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

      <div className="space-y-3 rounded-lg border p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">
            Giai đoạn Pipeline ({draftStages.length}/20 · levelCode là tùy chọn — bỏ trống nếu không dùng L1–L8)
          </h3>
        </div>
        <div className="space-y-2">
          {draftStages.map((st, idx) => {
            const labelId = `stage-${st.key}-label`;
            const levelId = `stage-${st.key}-level`;
            const probId = `stage-${st.key}-probability`;
            const rotId = `stage-${st.key}-rotting`;
            const mandId = `stage-${st.key}-mandatory`;
            const hintId = `stage-${st.key}-hint`;

            return (
              <div
                key={st.key}
                className="space-y-2 rounded-md border bg-muted/20 p-2.5 text-xs"
                data-testid={`pipeline-stage-row-${st.key}`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-muted-foreground">
                    #{idx + 1} · {st.key}
                  </span>
                  {isAdmin && (
                    <div className="flex items-center gap-1">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={idx === 0}
                        onClick={() => onMoveStage(idx, -1)}
                        aria-label={`Di chuyển giai đoạn ${st.label} lên`}
                        data-testid={`move-stage-up-${st.key}`}
                        className="h-7 px-2"
                      >
                        <ArrowUp className="size-3.5" />
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={idx === draftStages.length - 1}
                        onClick={() => onMoveStage(idx, 1)}
                        aria-label={`Di chuyển giai đoạn ${st.label} xuống`}
                        data-testid={`move-stage-down-${st.key}`}
                        className="h-7 px-2"
                      >
                        <ArrowDown className="size-3.5" />
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={draftStages.length <= 1}
                        onClick={() => onRemoveStage(idx)}
                        aria-label={`Xóa giai đoạn ${st.label}`}
                        data-testid={`remove-stage-${st.key}`}
                        className="h-7 px-2 text-red-700 hover:bg-red-50 hover:text-red-800"
                      >
                        <Trash2 className="size-3.5" />
                      </Button>
                    </div>
                  )}
                </div>

                <div className="grid gap-2 sm:grid-cols-12">
                  <div className="sm:col-span-3">
                    <Label htmlFor={labelId} className="text-[10px] text-muted-foreground">Tên giai đoạn ({st.key})</Label>
                    <Input id={labelId} disabled={!isAdmin} value={st.label} onChange={e => onStageFieldChange(idx, 'label', e.target.value)} className="mt-0.5 h-8 text-xs" />
                  </div>
                  <div className="sm:col-span-2">
                    <Label htmlFor={hintId} className="text-[10px] text-muted-foreground">Gợi ý CE-1</Label>
                    <select
                      id={hintId}
                      disabled={!isAdmin}
                      value={st.canonicalStateHint}
                      onChange={e => onStageFieldChange(idx, 'canonicalStateHint', e.target.value)}
                      className="mt-0.5 h-8 w-full rounded-md border bg-background px-2 text-xs"
                    >
                      {CANONICAL_STATE_HINTS.map(hint => (
                        <option key={hint} value={hint}>{hint}</option>
                      ))}
                    </select>
                  </div>
                  <div className="sm:col-span-1">
                    <Label htmlFor={levelId} className="text-[10px] text-muted-foreground">Level</Label>
                    <Input id={levelId} disabled={!isAdmin} value={st.levelCode} onChange={e => onStageFieldChange(idx, 'levelCode', e.target.value)} placeholder="L1" className="mt-0.5 h-8 text-xs" />
                  </div>
                  <div className="sm:col-span-2">
                    <Label htmlFor={probId} className="text-[10px] text-muted-foreground">Trọng số %</Label>
                    <Input id={probId} disabled={!isAdmin} type="number" min={0} max={100} value={st.probabilityPct} onChange={e => onStageFieldChange(idx, 'probabilityPct', e.target.value)} className="mt-0.5 h-8 text-xs" />
                  </div>
                  <div className="sm:col-span-1">
                    <Label htmlFor={rotId} className="text-[10px] text-muted-foreground">SLA (ngày)</Label>
                    <Input id={rotId} disabled={!isAdmin} type="number" min={1} max={365} value={st.rottingAfterDays} onChange={e => onStageFieldChange(idx, 'rottingAfterDays', e.target.value)} placeholder="-" className="mt-0.5 h-8 text-xs" />
                  </div>
                  <div className="sm:col-span-3">
                    <Label htmlFor={mandId} className="text-[10px] text-muted-foreground">Trường bắt buộc khi rời</Label>
                    <Input id={mandId} disabled={!isAdmin} value={st.mandatoryFieldsText} onChange={e => onStageFieldChange(idx, 'mandatoryFieldsText', e.target.value)} placeholder="VD: current_level" className="mt-0.5 h-8 text-xs" />
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {isAdmin && (
          <div className="space-y-2 rounded-md border border-dashed p-3 text-xs">
            <p className="font-semibold">Thêm giai đoạn Pipeline mới</p>
            {stageError && <p role="alert" className="text-xs text-red-700">{stageError}</p>}
            <div className="grid gap-2 sm:grid-cols-12 sm:items-end">
              <div className="sm:col-span-3">
                <Label htmlFor="new-stage-key" className="text-[10px] text-muted-foreground">Stage key *</Label>
                <Input
                  id="new-stage-key"
                  value={newStageKey}
                  onChange={e => setNewStageKey(e.target.value)}
                  placeholder="VD: trial_class"
                  className="mt-0.5 h-8 text-xs"
                  data-testid="new-stage-key"
                />
              </div>
              <div className="sm:col-span-4">
                <Label htmlFor="new-stage-label" className="text-[10px] text-muted-foreground">Tên giai đoạn *</Label>
                <Input
                  id="new-stage-label"
                  value={newStageLabel}
                  onChange={e => setNewStageLabel(e.target.value)}
                  placeholder="VD: Học thử / Đánh giá"
                  className="mt-0.5 h-8 text-xs"
                  data-testid="new-stage-label"
                />
              </div>
              <div className="sm:col-span-3">
                <Label htmlFor="new-stage-hint" className="text-[10px] text-muted-foreground">Gợi ý CE-1</Label>
                <select
                  id="new-stage-hint"
                  value={newStageHint}
                  onChange={e => setNewStageHint(e.target.value)}
                  className="mt-0.5 h-8 w-full rounded-md border bg-background px-2 text-xs"
                  data-testid="new-stage-hint"
                >
                  {CANONICAL_STATE_HINTS.map(hint => (
                    <option key={hint} value={hint}>{hint}</option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-2">
                <Button
                  type="button"
                  size="sm"
                  className="h-8 w-full text-xs"
                  disabled={draftStages.length >= 20}
                  onClick={handleAddStage}
                  data-testid="add-stage-btn"
                >
                  <Plus className="mr-1 size-3.5" /> Thêm tầng
                </Button>
              </div>
            </div>
          </div>
        )}
      </div>

      <CrmCustomFieldsEditor
        isAdmin={isAdmin}
        customFields={customFields}
        savedFieldKeys={savedCustomFieldKeys}
        onAddField={onAddCustomField}
        onUpdateField={onUpdateCustomField}
        onRemoveField={onRemoveCustomField}
      />
    </div>
  );
}
