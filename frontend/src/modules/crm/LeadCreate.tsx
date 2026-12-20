import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { CreateBase, required } from 'ra-core';
import { AlertTriangle, CheckCircle2, ExternalLink, FileSpreadsheet, GraduationCap, UserPlus } from 'lucide-react';
import { Link, useSearchParams } from 'react-router';
import { SimpleForm, FormToolbar } from '@/components/admin/simple-form';
import { TextInput } from '@/components/admin/text-input';
import { SaveButton } from '@/components/admin/form';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { EmptyState, ErrorNotice, PageTitle, useRemote } from '@/app/shared';
import { formatDefaultFieldLabel } from '@/design-system/terminology';
import { northStart, NorthStartPermissionProvider, useSession, workspaceClassification } from '@/providers/north-start';
import {
  formatVnd,
  isCustomFieldRequiredAtIntake,
  resolveProfileCustomFields,
  type CrmCustomFieldDefinition,
  type CrmIntakeResponse,
  type CrmProfileResponse,
} from '@/api/crm-types';
import { CsvLeadImportCard } from './CsvLeadImportCard';
import {
  buildManualLeadIntakePayload,
  CRM_SOURCE_CHANNELS,
  type CrmSourceChannelValue,
} from './crm-payload-contracts';

function SyntheticLeadCreate() {
  return (
    <>
      <PageTitle
        eyebrow="CRM / Nguồn gốc bất biến"
        title="Tạo khách tiềm năng"
        description="Lưu hội thoại gốc giả lập, giữ nguyên bằng chứng và tạo một Lead có ID ổn định. Không nhập dữ liệu thật."
      />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(240px,1fr)]">
        <div className="rounded-xl border bg-white p-6">
          <CreateBase redirect="show" transform={data => ({ ...data, speaker: 'customer', occurredAt: 'unknown', isSynthetic: true })}>
            <SimpleForm
              defaultValues={{ connection: 'synthetic-owner-preview', externalRecordId: crypto.randomUUID() }}
              toolbar={
                <FormToolbar>
                  <div className="flex justify-end gap-3">
                    <Button variant="outline" render={<Link to="/leads" />}>Hủy</Button>
                    <SaveButton label="Lưu Lead" />
                  </div>
                </FormToolbar>
              }
            >
              <TextInput source="displayName" label="Tên Lead" validate={required()} helperText="Dùng tên hoàn toàn bịa đặt." />
              <TextInput source="utterance" label="Nội dung hội thoại gốc" multiline rows={5} validate={required()} helperText="Bằng chứng raw bất biến, không tự suy diễn ý định." />
              <TextInput source="connection" label="Nguồn hội thoại giả lập" validate={required()} />
              <TextInput source="externalRecordId" label="Mã bản ghi nguồn" validate={required()} />
            </SimpleForm>
          </CreateBase>
        </div>
        <aside className="h-fit rounded-xl border border-teal-100 bg-teal-50/60 p-6">
          <h2 className="font-semibold text-teal-900">Tách biệt sự thật và nhận định</h2>
          <ul className="mt-4 space-y-3 text-sm leading-6 text-teal-900/80">
            <li>Lead ≠ Customer</li>
            <li>Hội thoại ≠ doanh thu</li>
            <li>Thời điểm phát sinh chưa biết: UNKNOWN</li>
            <li>Mọi hành động tiếp theo đều có quyền và kiểm toán.</li>
          </ul>
        </aside>
      </div>
    </>
  );
}

function DynamicCustomFieldInput({
  field,
  value,
  onChange,
}: {
  readonly field: CrmCustomFieldDefinition;
  readonly value: string;
  readonly onChange: (nextValue: string) => void;
}) {
  const inputId = `cf-intake-${field.key}`;
  const displayLabel = formatDefaultFieldLabel(field.label, field.key);
  const requiredAtIntake = isCustomFieldRequiredAtIntake(field);
  const labelText = requiredAtIntake ? `${displayLabel} *` : displayLabel;
  const downstreamHint =
    field.mandatoryContext && field.mandatoryContext !== 'none' && field.mandatoryContext !== 'intake'
      ? 'Bắt buộc ở bước sau — không ép khi tiếp nhận'
      : null;

  if (field.type === 'boolean') {
    return (
      <div className="grid gap-1.5">
        <Label htmlFor={inputId}>{labelText}</Label>
        <select
          id={inputId}
          required={requiredAtIntake}
          value={value}
          onChange={e => onChange(e.target.value)}
          className="h-10 rounded-md border bg-background px-3 text-sm"
          data-testid={`intake-cf-${field.key}`}
        >
          <option value="">Chưa rõ (UNKNOWN)</option>
          <option value="true">Có</option>
          <option value="false">Không</option>
        </select>
        {downstreamHint && <p className="text-[11px] text-muted-foreground">{downstreamHint}</p>}
      </div>
    );
  }

  if (field.type === 'select' && field.options?.length) {
    return (
      <div className="grid gap-1.5">
        <Label htmlFor={inputId}>{labelText}</Label>
        <select
          id={inputId}
          required={requiredAtIntake}
          value={value}
          onChange={e => onChange(e.target.value)}
          className="h-10 rounded-md border bg-background px-3 text-sm"
          data-testid={`intake-cf-${field.key}`}
        >
          <option value="">-- Chọn {displayLabel} --</option>
          {field.options.map(opt => (
            <option key={opt} value={opt}>{opt}</option>
          ))}
        </select>
        {downstreamHint && <p className="text-[11px] text-muted-foreground">{downstreamHint}</p>}
      </div>
    );
  }

  const inputType = field.type === 'date' ? 'date' : field.type === 'number' ? 'number' : 'text';
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={inputId}>{labelText}</Label>
      <Input
        id={inputId}
        type={inputType}
        required={requiredAtIntake}
        value={value}
        onChange={e => onChange(e.target.value)}
        placeholder={field.placeholder ?? `Nhập ${displayLabel.toLowerCase()}...`}
        data-testid={`intake-cf-${field.key}`}
      />
      {downstreamHint && <p className="text-[11px] text-muted-foreground">{downstreamHint}</p>}
    </div>
  );
}

function RealLeadIntakeForm() {
  const { session, generation } = useSession();
  const canManage = NorthStartPermissionProvider.canManage(session);

  const profile = useRemote<CrmProfileResponse>('/v1/crm/profile', 0);
  const activeCustomFields = useMemo(() => {
    const fields = resolveProfileCustomFields(profile.data);
    return fields.filter(f => !f.deprecated);
  }, [profile.data]);

  const [searchParams] = useSearchParams();
  const initialMode = canManage && searchParams.get('tab') === 'csv' ? 'csv' : 'manual';
  const [mode, setMode] = useState<'manual' | 'csv'>(initialMode);
  const [displayName, setDisplayName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [sourceChannel, setSourceChannel] = useState<CrmSourceChannelValue>('walk_in');
  const [utterance, setUtterance] = useState('');
  const [customFieldValues, setCustomFieldValues] = useState<Record<string, string>>({});
  const [createDeal, setCreateDeal] = useState(false);
  const [expectedValueMinor, setExpectedValueMinor] = useState('');

  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<CrmIntakeResponse | null>(null);
  const epochRef = useRef(0);

  useEffect(() => {
    epochRef.current += 1;
    setResult(null);
    setError('');
    setPending(false);
  }, [generation]);

  async function submitIntake(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;

    const built = buildManualLeadIntakePayload({
      displayName,
      sourceChannel,
      phone,
      email,
      utterance,
      customFieldValues,
      customFieldDefs: activeCustomFields,
      createDeal,
      expectedValueMinor,
    });
    if (!built.ok) {
      setError(built.error);
      return;
    }

    const token = ++epochRef.current;
    const ticket = northStart.generation;
    setPending(true);
    setError('');
    setResult(null);
    try {
      const created = await northStart.request<CrmIntakeResponse>('/v1/crm/intake', {
        method: 'POST',
        body: JSON.stringify(built.payload),
        redirectOnForbidden: false,
      });
      if (token !== epochRef.current || ticket !== northStart.generation) return;
      setResult(created);
      setDisplayName('');
      setPhone('');
      setEmail('');
      setUtterance('');
      setCustomFieldValues({});
      setCreateDeal(false);
      setExpectedValueMinor('');
    } catch (cause: any) {
      if (token !== epochRef.current || ticket !== northStart.generation) return;
      setError(cause?.status === 403
        ? 'Bạn không có quyền tiếp nhận hồ sơ khách tiềm năng.'
        : cause?.message || 'Không thể tiếp nhận hồ sơ. Kiểm tra dữ liệu và thử lại.');
    } finally {
      if (token === epochRef.current && ticket === northStart.generation) setPending(false);
    }
  }

  const manualFormContent = (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(260px,1fr)]">
      <div className="space-y-5">
        {result && (
          <Card className="border-emerald-200 bg-emerald-50/70" data-testid="intake-success-card">
            <CardContent className="space-y-3 p-5">
              <p className="flex items-center gap-2 text-sm font-semibold text-emerald-950">
                <CheckCircle2 className="size-4 text-emerald-700" />
                Đã tiếp nhận hồ sơ Lead mới: {result.displayName || result.leadId}
              </p>
              <div className="flex flex-wrap items-center gap-2 text-xs text-emerald-900">
                <Badge variant="outline">Lead ID: {result.leadId}</Badge>
                {result.dealId && <Badge variant="secondary">Đã tạo cơ hội: {result.dealId}</Badge>}
              </div>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" render={<Link to={`/leads/${encodeURIComponent(result.leadId)}/show`} />}>
                  Mở hồ sơ Lead <ExternalLink className="ml-1 size-3.5" />
                </Button>
                {result.dealId && (
                  <Button size="sm" variant="outline" render={<Link to="/pipeline" />}>
                    Xem trên Pipeline
                  </Button>
                )}
              </div>
            </CardContent>
          </Card>
        )}

        {result?.duplicateCandidates && result.duplicateCandidates.length > 0 && (
          /* I-06: never auto-merge duplicate contacts */
          <Card className="border-amber-300 bg-amber-50/80" data-testid="duplicate-candidates-warning">
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2 text-sm text-amber-950">
                <AlertTriangle className="size-4 shrink-0 text-amber-700" />
                Cảnh báo hồ sơ có thể trùng số điện thoại — Không tự động gộp
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-xs text-amber-950">
              <p>Phát hiện {result.duplicateCandidates.length} hồ sơ có dấu hiệu trùng lặp. Hãy rà soát thủ công trước khi liên kết Customer 360:</p>
              <ul className="space-y-1.5">
                {result.duplicateCandidates.map((candidate, idx) => {
                  const candidateId = candidate.leadId ?? candidate.entityId ?? `candidate-${idx}`;
                  const isLeadCandidate = candidate.entityType !== 'customer' && Boolean(candidate.leadId ?? candidate.entityId);
                  const matchedContact = candidate.phone ?? candidate.maskedValue ?? '';
                  const matchLabel = candidate.matchReason ?? (candidate.matchKind ? `Trùng ${candidate.matchKind}` : '');
                  return (
                    <li key={`${candidate.entityType ?? 'lead'}-${candidateId}-${idx}`} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-200 bg-white px-3 py-2">
                      <span>
                        <strong>{candidate.displayName || candidateId}</strong>
                        {matchedContact ? ` · ${matchedContact}` : ''}
                        {matchLabel ? ` · ${matchLabel}` : ''}
                      </span>
                      {isLeadCandidate ? (
                        <Link to={`/leads/${encodeURIComponent(candidateId)}/show`} className="font-medium text-primary underline">
                          Kiểm tra hồ sơ
                        </Link>
                      ) : (
                        <Link to="/customers" className="font-medium text-primary underline">
                          Mở Khách hàng 360
                        </Link>
                      )}
                    </li>
                  );
                })}
              </ul>
            </CardContent>
          </Card>
        )}

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <GraduationCap className="size-4 text-primary" /> Thông tin khách tiềm năng &amp; nhu cầu tư vấn
            </CardTitle>
          </CardHeader>
          <CardContent>
            <ErrorNotice message={error} />
            <form className="space-y-4" onSubmit={event => void submitIntake(event)}>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="grid gap-1.5">
                  <Label htmlFor="intake-display-name">Họ tên khách tiềm năng *</Label>
                  <Input id="intake-display-name" required value={displayName} onChange={e => setDisplayName(e.target.value)} placeholder="VD: Trần Minh Khang" />
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor="intake-source-channel">Kênh tiếp nhận</Label>
                  <select
                    id="intake-source-channel"
                    value={sourceChannel}
                    onChange={e => setSourceChannel(e.target.value as CrmSourceChannelValue)}
                    className="h-10 rounded-md border bg-background px-3 text-sm"
                  >
                    {CRM_SOURCE_CHANNELS.map(([val, label]) => <option key={val} value={val}>{label}</option>)}
                  </select>
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor="intake-phone">Số điện thoại</Label>
                  <Input id="intake-phone" value={phone} onChange={e => setPhone(e.target.value)} placeholder="09xx xxx xxx" />
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor="intake-email">Email</Label>
                  <Input id="intake-email" type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="hocvien@example.com" />
                </div>
              </div>

              <div className="grid gap-1.5">
                <Label htmlFor="intake-utterance">Nội dung trao đổi / Nhu cầu ban đầu *</Label>
                <Textarea id="intake-utterance" required rows={3} value={utterance} onChange={e => setUtterance(e.target.value)} placeholder="Ghi nhận nguyên văn yêu cầu tư vấn của khách hàng..." />
              </div>

              {activeCustomFields.length > 0 && (
                <div className="rounded-lg border bg-muted/20 p-4" data-testid="dynamic-custom-fields-section">
                  <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    {profile.data?.displayName ? `Trường dữ liệu · ${profile.data.displayName}` : 'Thông tin nghiệp vụ theo cấu hình Workspace'}
                  </p>
                  <div className="grid gap-3 sm:grid-cols-2">
                    {activeCustomFields.map(field => (
                      <DynamicCustomFieldInput
                        key={field.key}
                        field={field}
                        value={customFieldValues[field.key] ?? ''}
                        onChange={nextVal => setCustomFieldValues(prev => ({ ...prev, [field.key]: nextVal }))}
                      />
                    ))}
                  </div>
                </div>
              )}

              <div className="space-y-3 rounded-lg border bg-muted/20 p-4">
                <label className="flex items-center gap-2 text-sm font-medium">
                  <input type="checkbox" checked={createDeal} onChange={e => setCreateDeal(e.target.checked)} data-testid="intake-create-deal-checkbox" />
                  Tạo ngay Cơ hội kinh doanh (Deal) trên Pipeline
                </label>
                {createDeal && (
                  <div className="grid gap-1.5 sm:max-w-xs">
                    <Label htmlFor="intake-expected-value">Giá trị dự kiến (VND)</Label>
                    <Input
                      id="intake-expected-value"
                      type="number"
                      min={0}
                      step={100000}
                      value={expectedValueMinor}
                      onChange={e => setExpectedValueMinor(e.target.value)}
                      placeholder="VD: 12000000"
                    />
                    {expectedValueMinor.trim() !== '' && Number.isFinite(Number(expectedValueMinor)) && Number(expectedValueMinor) >= 0 && (
                      <p className="text-xs font-medium text-teal-800" data-testid="intake-expected-value-preview">
                        Hiển thị: {formatVnd(Number(expectedValueMinor))}
                      </p>
                    )}
                    <p className="text-xs text-muted-foreground">Giá trị dự kiến không phải doanh thu đã xác minh (Chưa xác nhận).</p>
                  </div>
                )}
              </div>

              <div className="flex justify-end gap-3 border-t pt-4">
                <Button type="button" variant="outline" render={<Link to="/leads" />}>Hủy</Button>
                <Button type="submit" disabled={pending} data-testid="intake-submit-btn">
                  {pending ? 'Đang ghi nhận…' : 'Lưu hồ sơ khách tiềm năng'}
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      </div>

      <aside className="h-fit space-y-4">
        {/* Canonical safeguards enforced in user-friendly business terms (I-01, I-06, I-07, I-08, CE-1). */}
        <div className="rounded-xl border border-teal-100 bg-teal-50/60 p-5">
          <h2 className="font-semibold text-teal-900">Nguyên tắc ghi nhận hồ sơ</h2>
          <ul className="mt-3 space-y-2.5 text-xs leading-6 text-teal-900/80">
            <li><strong>Tách biệt hồ sơ:</strong> Hồ sơ Khách hàng 360 và cơ hội tư vấn (Lead) được lưu tách biệt để bảo toàn lịch sử.</li>
            <li><strong>Chống gộp nhầm:</strong> Số điện thoại trùng sẽ cảnh báo để nhân sự kiểm tra thủ công, tuyệt đối không tự gộp.</li>
            <li><strong>Mã hồ sơ cố định:</strong> Mỗi khách tiềm năng có một mã Lead cố định xuyên suốt quá trình chăm sóc.</li>
            <li><strong>Giá trị dự kiến:</strong> Tạo cơ hội hoặc ước tính giá trị không phải doanh thu đã xác minh.</li>
          </ul>
        </div>
      </aside>
    </div>
  );

  return (
    <div data-testid="real-lead-intake-page">
      <PageTitle
        eyebrow={profile.data?.displayName ? `Quản lý khách hàng · ${profile.data.displayName}` : 'Quản lý khách hàng · Tiếp nhận hồ sơ'}
        title="Tiếp nhận Khách tiềm năng"
        description="Ghi nhận hồ sơ theo trường nghiệp vụ của không gian làm việc và tùy chọn tạo cơ hội. Hệ thống cảnh báo trùng lặp để nhân sự đối chiếu, không tự động gộp."
        action={<Button variant="outline" render={<Link to="/leads" />}>Danh sách khách tiềm năng</Button>}
      />

      {canManage ? (
        <Tabs value={mode} onValueChange={v => setMode(v as 'manual' | 'csv')} className="space-y-5">
          <TabsList aria-label="Phương thức tiếp nhận">
            <TabsTrigger value="manual" data-testid="intake-tab-manual">
              <UserPlus className="mr-1.5 size-4" /> Tiếp nhận thủ công
            </TabsTrigger>
            <TabsTrigger value="csv" data-testid="intake-tab-csv">
              <FileSpreadsheet className="mr-1.5 size-4" /> Nhập danh sách CSV
            </TabsTrigger>
          </TabsList>
          <TabsContent value="manual">{manualFormContent}</TabsContent>
          <TabsContent value="csv"><CsvLeadImportCard /></TabsContent>
        </Tabs>
      ) : manualFormContent}
    </div>
  );
}

export function LeadCreate() {
  const { session } = useSession();
  if (!NorthStartPermissionProvider.canIntake(session)) {
    return (
      <EmptyState title="Bạn không có quyền tiếp nhận hồ sơ">
        Chỉ tài khoản Quản trị viên (Admin), Quản lý (Manager) hoặc Sales mới được tạo hồ sơ khách tiềm năng.
      </EmptyState>
    );
  }
  return workspaceClassification(session) === 'synthetic' ? <SyntheticLeadCreate /> : <RealLeadIntakeForm />;
}
