import { useState } from 'react';
import { Archive, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import type { CrmCustomFieldDefinition, CrmFieldMandatoryContext } from '@/api/crm-types';

const CUSTOM_FIELD_TYPES = ['text', 'number', 'select', 'date', 'boolean'] as const;
type CustomFieldType = (typeof CUSTOM_FIELD_TYPES)[number];

const MANDATORY_CONTEXT_OPTIONS: ReadonlyArray<readonly [CrmFieldMandatoryContext, string]> = [
  ['none', 'Không bắt buộc'],
  ['intake', 'Khi tiếp nhận (Intake)'],
  ['qualification', 'Đánh giá nhu cầu'],
  ['stage_exit', 'Khi rời giai đoạn'],
  ['action', 'Trước hành động'],
  ['outcome', 'Khi chốt kết quả'],
];

const KEY_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/i;

function parseOptionsText(raw: string): string[] {
  return raw
    .split(',')
    .map(item => item.trim())
    .filter(Boolean);
}

export function CrmCustomFieldsEditor({
  isAdmin,
  customFields,
  savedFieldKeys,
  onAddField,
  onUpdateField,
  onRemoveField,
}: {
  readonly isAdmin: boolean;
  readonly customFields: readonly CrmCustomFieldDefinition[];
  readonly savedFieldKeys: ReadonlySet<string>;
  readonly onAddField: (field: CrmCustomFieldDefinition) => void;
  readonly onUpdateField: (idx: number, patch: Partial<CrmCustomFieldDefinition>) => void;
  readonly onRemoveField: (idx: number) => void;
}) {
  const [newKey, setNewKey] = useState('');
  const [newLabel, setNewLabel] = useState('');
  const [newType, setNewType] = useState<CustomFieldType>('text');
  const [newMandatoryContext, setNewMandatoryContext] = useState<CrmFieldMandatoryContext>('none');
  const [newOptionsText, setNewOptionsText] = useState('');
  const [fieldError, setFieldError] = useState('');

  function handleAddField() {
    if (!isAdmin) return;
    const key = newKey.trim();
    const label = newLabel.trim();
    if (!KEY_PATTERN.test(key)) {
      setFieldError('Key phải bắt đầu bằng chữ/số và chỉ chứa a-z, 0-9, _, - (tối đa 64 ký tự).');
      return;
    }
    if (customFields.some(f => f.key.toLowerCase() === key.toLowerCase())) {
      setFieldError(`Key "${key}" đã tồn tại trong cấu hình.`);
      return;
    }
    if (!label) {
      setFieldError('Vui lòng nhập nhãn hiển thị cho trường dữ liệu.');
      return;
    }
    const options = newType === 'select' ? parseOptionsText(newOptionsText) : undefined;
    if (newType === 'select' && (!options || options.length === 0)) {
      setFieldError('Trường loại select cần ít nhất 1 lựa chọn (phân tách bằng dấu phẩy).');
      return;
    }

    setFieldError('');
    onAddField({
      key,
      label,
      type: newType,
      required: newMandatoryContext === 'intake',
      mandatoryContext: newMandatoryContext,
      deprecated: false,
      ...(options ? { options } : {}),
    });
    setNewKey('');
    setNewLabel('');
    setNewType('text');
    setNewMandatoryContext('none');
    setNewOptionsText('');
  }

  return (
    <div className="space-y-3 rounded-lg border p-4 text-xs" data-testid="crm-custom-fields-editor">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">Trường dữ liệu nghiệp vụ ({customFields.length}/50)</h3>
        <Badge variant="outline">Tối đa 50 trường</Badge>
      </div>

      <div className="space-y-2">
        {customFields.map((field, idx) => {
          const currentType = (field.type && CUSTOM_FIELD_TYPES.includes(field.type as CustomFieldType)
            ? field.type
            : 'text') as CustomFieldType;
          const currentContext: CrmFieldMandatoryContext = field.mandatoryContext ?? (field.required ? 'intake' : 'none');
          const isSavedField = savedFieldKeys.has(field.key);
          const isDeprecated = Boolean(field.deprecated);
          const labelId = `cf-${field.key}-label`;
          const typeId = `cf-${field.key}-type`;
          const ctxId = `cf-${field.key}-mandatory-context`;
          const optsId = `cf-${field.key}-options`;

          return (
            <div
              key={field.key}
              className={`grid gap-2 rounded-md border p-2.5 sm:grid-cols-12 sm:items-end ${isDeprecated ? 'border-dashed bg-muted/40 opacity-75' : 'bg-muted/20'}`}
              data-testid={`custom-field-row-${field.key}`}
            >
              <div className="sm:col-span-3">
                <Label htmlFor={labelId} className="flex flex-wrap items-center gap-1.5 text-[10px] text-muted-foreground">
                  <span>Nhãn ({field.key})</span>
                  {isDeprecated && <Badge variant="outline" className="text-[10px]">Đã lưu trữ</Badge>}
                </Label>
                <Input
                  id={labelId}
                  disabled={!isAdmin || isDeprecated}
                  value={field.label}
                  onChange={e => onUpdateField(idx, { label: e.target.value })}
                  className="mt-0.5 h-8 text-xs"
                />
              </div>

              <div className="sm:col-span-2">
                <Label htmlFor={typeId} className="text-[10px] text-muted-foreground">Loại</Label>
                <select
                  id={typeId}
                  disabled={!isAdmin || isDeprecated}
                  value={currentType}
                  onChange={e => {
                    const nextType = e.target.value as CustomFieldType;
                    onUpdateField(idx, {
                      type: nextType,
                      ...(nextType === 'select' && !field.options?.length ? { options: ['Lựa chọn 1'] } : {}),
                    });
                  }}
                  className="mt-0.5 h-8 w-full rounded-md border bg-background px-2 text-xs"
                >
                  {CUSTOM_FIELD_TYPES.map(t => (
                    <option key={t} value={t}>{t}</option>
                  ))}
                </select>
              </div>

              <div className="sm:col-span-3">
                {currentType === 'select' ? (
                  <>
                    <Label htmlFor={optsId} className="text-[10px] text-muted-foreground">
                      Lựa chọn (phân tách dấu phẩy)
                    </Label>
                    <Input
                      id={optsId}
                      disabled={!isAdmin || isDeprecated}
                      value={(field.options ?? []).join(', ')}
                      onChange={e => onUpdateField(idx, { options: parseOptionsText(e.target.value) })}
                      placeholder="VD: Sáng, Chiều, Tối"
                      className="mt-0.5 h-8 text-xs"
                    />
                  </>
                ) : (
                  <p className="pb-1.5 text-[11px] text-muted-foreground">
                    {isDeprecated
                      ? 'Ẩn khi tạo mới · Dữ liệu lịch sử & báo cáo được giữ nguyên'
                      : field.tier ? `Cấp: ${field.tier}` : 'Trường tùy chỉnh'}
                  </p>
                )}
              </div>

              <div className="sm:col-span-2">
                <Label htmlFor={ctxId} className="text-[10px] text-muted-foreground">Bối cảnh bắt buộc</Label>
                <select
                  id={ctxId}
                  disabled={!isAdmin || isDeprecated}
                  value={currentContext}
                  onChange={e => {
                    const nextCtx = e.target.value as CrmFieldMandatoryContext;
                    onUpdateField(idx, { mandatoryContext: nextCtx, required: nextCtx === 'intake' });
                  }}
                  className="mt-0.5 h-8 w-full rounded-md border bg-background px-2 text-xs"
                  data-testid={`custom-field-mandatory-context-${field.key}`}
                >
                  {MANDATORY_CONTEXT_OPTIONS.map(([val, text]) => (
                    <option key={val} value={val}>{text}</option>
                  ))}
                </select>
              </div>

              <div className="flex justify-end sm:col-span-2">
                {isSavedField ? (
                  isDeprecated ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={!isAdmin}
                      onClick={() => onUpdateField(idx, { deprecated: false })}
                      aria-label={`Khôi phục trường ${field.label}`}
                      data-testid={`restore-custom-field-${field.key}`}
                      className="h-8 px-2 text-xs text-teal-800 hover:bg-teal-50"
                    >
                      <RotateCcw className="mr-1 size-3.5" /> Khôi phục
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled={!isAdmin}
                      onClick={() => onUpdateField(idx, { deprecated: true })}
                      aria-label={`Lưu trữ trường ${field.label}`}
                      data-testid={`archive-custom-field-${field.key}`}
                      className="h-8 px-2 text-xs text-amber-800 hover:bg-amber-50"
                    >
                      <Archive className="mr-1 size-3.5" /> Lưu trữ
                    </Button>
                  )
                ) : (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={!isAdmin}
                    onClick={() => onRemoveField(idx)}
                    aria-label={`Xóa bản nháp trường ${field.label}`}
                    data-testid={`remove-custom-field-${field.key}`}
                    className="h-8 px-2 text-xs text-red-700 hover:bg-red-50 hover:text-red-800"
                  >
                    <Trash2 className="mr-1 size-3.5" /> Xóa nháp
                  </Button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {isAdmin && (
        <div className="space-y-2 rounded-md border border-dashed p-3">
          <p className="font-semibold">Thêm trường dữ liệu mới</p>
          {fieldError && <p role="alert" className="text-xs text-red-700">{fieldError}</p>}
          <div className="grid gap-2 sm:grid-cols-12 sm:items-end">
            <div className="sm:col-span-3">
              <Label htmlFor="new-cf-key" className="text-[10px] text-muted-foreground">Mã trường (key) *</Label>
              <Input
                id="new-cf-key"
                value={newKey}
                onChange={e => setNewKey(e.target.value)}
                placeholder="VD: budget_range"
                className="mt-0.5 h-8 text-xs"
                data-testid="new-custom-field-key"
              />
            </div>
            <div className="sm:col-span-3">
              <Label htmlFor="new-cf-label" className="text-[10px] text-muted-foreground">Nhãn hiển thị *</Label>
              <Input
                id="new-cf-label"
                value={newLabel}
                onChange={e => setNewLabel(e.target.value)}
                placeholder="VD: Ngân sách dự kiến"
                className="mt-0.5 h-8 text-xs"
                data-testid="new-custom-field-label"
              />
            </div>
            <div className="sm:col-span-2">
              <Label htmlFor="new-cf-type" className="text-[10px] text-muted-foreground">Kiểu dữ liệu</Label>
              <select
                id="new-cf-type"
                value={newType}
                onChange={e => setNewType(e.target.value as CustomFieldType)}
                className="mt-0.5 h-8 w-full rounded-md border bg-background px-2 text-xs"
                data-testid="new-custom-field-type"
              >
                {CUSTOM_FIELD_TYPES.map(t => (
                  <option key={t} value={t}>{t}</option>
                ))}
              </select>
            </div>
            <div className="sm:col-span-2">
              <Label htmlFor="new-cf-mandatory-context" className="text-[10px] text-muted-foreground">Bối cảnh bắt buộc</Label>
              <select
                id="new-cf-mandatory-context"
                value={newMandatoryContext}
                onChange={e => setNewMandatoryContext(e.target.value as CrmFieldMandatoryContext)}
                className="mt-0.5 h-8 w-full rounded-md border bg-background px-2 text-xs"
                data-testid="new-custom-field-mandatory-context"
              >
                {MANDATORY_CONTEXT_OPTIONS.map(([val, text]) => (
                  <option key={val} value={val}>{text}</option>
                ))}
              </select>
            </div>
            <div className="flex items-center gap-2 pb-1.5 sm:col-span-2">
              <input
                id="new-cf-required"
                type="checkbox"
                checked={newMandatoryContext === 'intake'}
                onChange={e => setNewMandatoryContext(e.target.checked ? 'intake' : 'none')}
                data-testid="new-custom-field-required"
              />
              <Label htmlFor="new-cf-required" className="text-xs font-normal">Bắt buộc khi tạo</Label>
            </div>
            <div className="sm:col-span-12 sm:flex sm:justify-end">
              <Button
                type="button"
                size="sm"
                className="h-8 text-xs"
                disabled={customFields.length >= 50}
                onClick={handleAddField}
                data-testid="add-custom-field-btn"
              >
                <Plus className="mr-1 size-3.5" /> Thêm trường
              </Button>
            </div>
            {newType === 'select' && (
              <div className="sm:col-span-12">
                <Label htmlFor="new-cf-options" className="text-[10px] text-muted-foreground">
                  Danh sách lựa chọn (phân tách bằng dấu phẩy) *
                </Label>
                <Input
                  id="new-cf-options"
                  value={newOptionsText}
                  onChange={e => setNewOptionsText(e.target.value)}
                  placeholder="VD: Dưới 5tr, 5tr - 15tr, Trên 15tr"
                  className="mt-0.5 h-8 text-xs"
                  data-testid="new-custom-field-options"
                />
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
