import { useEffect, useRef, useState, type FormEvent } from 'react';
import { CreateBase, required } from 'ra-core';
import { AlertTriangle, CheckCircle2, ExternalLink, FileSpreadsheet, GraduationCap, UserPlus } from 'lucide-react';
import { Link } from 'react-router';
import { SimpleForm, FormToolbar } from '@/components/admin/simple-form';
import { TextInput } from '@/components/admin/text-input';
import { SaveButton } from '@/components/admin/form';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { EmptyState, ErrorNotice, PageTitle } from '@/app/shared';
import { northStart, NorthStartPermissionProvider, useSession, workspaceClassification } from '@/providers/north-start';
import type { CrmIntakeResponse } from '@/api/crm-types';
import { CsvLeadImportCard } from './CsvLeadImportCard';

const SOURCE_CHANNELS = [
  ['walk_in', 'Trực tiếp tại trung tâm'],
  ['phone_inbound', 'Hotline / Điện thoại đến'],
  ['facebook_messenger', 'Facebook / Messenger'],
  ['zalo', 'Zalo'],
  ['website_form', 'Biểu mẫu Website'],
  ['meta_lead_ads', 'Meta Lead Ads'],
  ['tiktok_lead', 'TikTok Lead'],
  ['referral', 'Giới thiệu từ học viên / phụ huynh'],
  ['other', 'Kênh khác'],
] as const;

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

function RealLeadIntakeForm() {
  const { session, generation } = useSession();
  const canManage = NorthStartPermissionProvider.canManage(session);

  const [mode, setMode] = useState<'manual' | 'csv'>('manual');
  const [displayName, setDisplayName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [sourceChannel, setSourceChannel] = useState('walk_in');
  const [utterance, setUtterance] = useState('');
  const [currentLevel, setCurrentLevel] = useState('');
  const [targetCourse, setTargetCourse] = useState('');
  const [learningGoal, setLearningGoal] = useState('');
  const [preferredSchedule, setPreferredSchedule] = useState('');
  const [expectedStartDate, setExpectedStartDate] = useState('');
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
    const trimmedName = displayName.trim();
    if (!trimmedName) {
      setError('Vui lòng nhập họ tên học viên / khách tiềm năng.');
      return;
    }

    const customFields: Record<string, string> = {};
    if (currentLevel.trim()) customFields.current_level = currentLevel.trim();
    if (targetCourse.trim()) customFields.target_course = targetCourse.trim();
    if (learningGoal.trim()) customFields.learning_goal = learningGoal.trim();
    if (preferredSchedule.trim()) customFields.preferred_schedule = preferredSchedule.trim();
    if (expectedStartDate.trim()) customFields.expected_start_date = expectedStartDate.trim();

    const parsedValue = expectedValueMinor.trim() ? Number(expectedValueMinor.trim()) : undefined;
    if (createDeal && expectedValueMinor.trim() && (!Number.isFinite(parsedValue) || (parsedValue ?? -1) < 0)) {
      setError('Giá trị học phí dự kiến (VND) phải là số không âm.');
      return;
    }

    const payload: Record<string, unknown> = {
      intakeMode: 'manual_capture',
      displayName: trimmedName,
      sourceChannel,
      ...(phone.trim() ? { phone: phone.trim() } : {}),
      ...(email.trim() ? { email: email.trim() } : {}),
      ...(utterance.trim() ? { utterance: utterance.trim() } : {}),
      ...(Object.keys(customFields).length > 0 ? { customFields } : {}),
      ...(createDeal ? { createDeal: true, ...(parsedValue !== undefined ? { expectedValueMinor: Math.round(parsedValue) } : {}) } : {}),
    };

    const token = ++epochRef.current;
    const ticket = northStart.generation;
    setPending(true);
    setError('');
    setResult(null);
    try {
      const created = await northStart.request<CrmIntakeResponse>('/v1/crm/intake', {
        method: 'POST',
        body: JSON.stringify(payload),
        redirectOnForbidden: false,
      });
      if (token !== epochRef.current || ticket !== northStart.generation) return;
      setResult(created);
      setDisplayName('');
      setPhone('');
      setEmail('');
      setUtterance('');
      setCurrentLevel('');
      setTargetCourse('');
      setLearningGoal('');
      setPreferredSchedule('');
      setExpectedStartDate('');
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

  return (
    <div data-testid="real-lead-intake-page">
      <PageTitle
        eyebrow="Native CRM · Giáo dục & Đào tạo"
        title="Tiếp nhận Khách tiềm năng / Học viên thật"
        description="Ghi nhận hồ sơ học viên, nhu cầu khóa học và tùy chọn cơ hội tuyển sinh có kiểm toán. Không tự động gộp hồ sơ trùng lặp (I-06)."
        action={<Button variant="outline" render={<Link to="/leads" />}>Danh sách khách tiềm năng</Button>}
      />

      {canManage && (
        <div className="mb-5 flex flex-wrap gap-2" role="tablist" aria-label="Phương thức tiếp nhận">
          <Button type="button" size="sm" variant={mode === 'manual' ? 'default' : 'outline'} onClick={() => setMode('manual')} data-testid="intake-tab-manual">
            <UserPlus className="mr-1.5 size-4" /> Tiếp nhận thủ công
          </Button>
          <Button type="button" size="sm" variant={mode === 'csv' ? 'default' : 'outline'} onClick={() => setMode('csv')} data-testid="intake-tab-csv">
            <FileSpreadsheet className="mr-1.5 size-4" /> Nhập danh sách CSV
          </Button>
        </div>
      )}

      {mode === 'csv' && canManage ? (
        <CsvLeadImportCard />
      ) : (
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
                        Xem trên Pipeline Tuyển sinh
                      </Button>
                    )}
                  </div>
                </CardContent>
              </Card>
            )}

            {result?.duplicateCandidates && result.duplicateCandidates.length > 0 && (
              <Card className="border-amber-300 bg-amber-50/80" data-testid="duplicate-candidates-warning">
                <CardHeader className="pb-2">
                  <CardTitle className="flex items-center gap-2 text-sm text-amber-950">
                    <AlertTriangle className="size-4 shrink-0 text-amber-700" />
                    Cảnh báo hồ sơ có thể trùng số điện thoại (I-06 — Không tự động gộp)
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-2 text-xs text-amber-950">
                  <p>Phát hiện {result.duplicateCandidates.length} hồ sơ có dấu hiệu trùng lặp. Hãy rà soát thủ công trước khi liên kết Customer 360:</p>
                  <ul className="space-y-1.5">
                    {result.duplicateCandidates.map(candidate => (
                      <li key={candidate.leadId} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-200 bg-white px-3 py-2">
                        <span>
                          <strong>{candidate.displayName || candidate.leadId}</strong>
                          {candidate.phone ? ` · ${candidate.phone}` : ''}
                          {candidate.matchReason ? ` · ${candidate.matchReason}` : ''}
                        </span>
                        <Link to={`/leads/${encodeURIComponent(candidate.leadId)}/show`} className="font-medium text-primary underline">
                          Kiểm tra hồ sơ
                        </Link>
                      </li>
                    ))}
                  </ul>
                </CardContent>
              </Card>
            )}

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                  <GraduationCap className="size-4 text-primary" /> Thông tin học viên & nhu cầu tư vấn
                </CardTitle>
              </CardHeader>
              <CardContent>
                <ErrorNotice message={error} />
                <form className="space-y-4" onSubmit={event => void submitIntake(event)}>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="grid gap-1.5">
                      <Label htmlFor="intake-display-name">Họ tên học viên / khách tiềm năng *</Label>
                      <Input id="intake-display-name" required value={displayName} onChange={e => setDisplayName(e.target.value)} placeholder="VD: Trần Minh Khang" />
                    </div>
                    <div className="grid gap-1.5">
                      <Label htmlFor="intake-source-channel">Kênh tiếp nhận</Label>
                      <select id="intake-source-channel" value={sourceChannel} onChange={e => setSourceChannel(e.target.value)} className="h-10 rounded-md border bg-background px-3 text-sm">
                        {SOURCE_CHANNELS.map(([val, label]) => <option key={val} value={val}>{label}</option>)}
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
                    <Label htmlFor="intake-utterance">Nội dung trao đổi / Nhu cầu ban đầu</Label>
                    <Textarea id="intake-utterance" rows={3} value={utterance} onChange={e => setUtterance(e.target.value)} placeholder="Ghi nhận nguyên văn yêu cầu tư vấn của học viên hoặc phụ huynh..." />
                  </div>

                  <div className="rounded-lg border bg-muted/20 p-4">
                    <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Hồ sơ Giáo dục & Đào tạo</p>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="grid gap-1.5">
                        <Label htmlFor="edu-current-level">Trình độ hiện tại</Label>
                        <Input id="edu-current-level" value={currentLevel} onChange={e => setCurrentLevel(e.target.value)} placeholder="VD: Mất gốc / A2 / IELTS 5.0" />
                      </div>
                      <div className="grid gap-1.5">
                        <Label htmlFor="edu-target-course">Khóa học mục tiêu</Label>
                        <Input id="edu-target-course" value={targetCourse} onChange={e => setTargetCourse(e.target.value)} placeholder="VD: IELTS 6.5 Intensive" />
                      </div>
                      <div className="grid gap-1.5">
                        <Label htmlFor="edu-learning-goal">Mục tiêu học tập</Label>
                        <Input id="edu-learning-goal" value={learningGoal} onChange={e => setLearningGoal(e.target.value)} placeholder="VD: Du học / Thi chứng chỉ / Giao tiếp công việc" />
                      </div>
                      <div className="grid gap-1.5">
                        <Label htmlFor="edu-preferred-schedule">Lịch học mong muốn</Label>
                        <Input id="edu-preferred-schedule" value={preferredSchedule} onChange={e => setPreferredSchedule(e.target.value)} placeholder="VD: Tối 2-4-6 hoặc Cuối tuần" />
                      </div>
                      <div className="grid gap-1.5 sm:col-span-2">
                        <Label htmlFor="edu-start-date">Dự kiến khai giảng</Label>
                        <Input id="edu-start-date" type="date" value={expectedStartDate} onChange={e => setExpectedStartDate(e.target.value)} />
                      </div>
                    </div>
                  </div>

                  <div className="rounded-lg border bg-muted/20 p-4 space-y-3">
                    <label className="flex items-center gap-2 text-sm font-medium">
                      <input type="checkbox" checked={createDeal} onChange={e => setCreateDeal(e.target.checked)} data-testid="intake-create-deal-checkbox" />
                      Tạo ngay Cơ hội tuyển sinh (Deal) trên Pipeline Giáo dục
                    </label>
                    {createDeal && (
                      <div className="grid gap-1.5 sm:max-w-xs">
                        <Label htmlFor="intake-expected-value">Học phí dự kiến (VND)</Label>
                        <Input
                          id="intake-expected-value"
                          type="number"
                          min={0}
                          step={100000}
                          value={expectedValueMinor}
                          onChange={e => setExpectedValueMinor(e.target.value)}
                          placeholder="VD: 12000000"
                        />
                        <p className="text-xs text-muted-foreground">Giá trị dự kiến của Deal không phải doanh thu đã xác minh (UNKNOWN).</p>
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
            <div className="rounded-xl border border-teal-100 bg-teal-50/60 p-5">
              <h2 className="font-semibold text-teal-900">Nguyên tắc chuẩn hóa Native CRM</h2>
              <ul className="mt-3 space-y-2.5 text-xs leading-6 text-teal-900/80">
                <li><strong>I-01:</strong> Customer 360 và Lead được tách biệt rõ ràng.</li>
                <li><strong>I-06:</strong> Số điện thoại trùng sẽ cảnh báo để con người kiểm tra, tuyệt đối không tự gộp.</li>
                <li><strong>I-07:</strong> Mỗi Lead nhận một Lead ID bất biến ngay khi tiếp nhận.</li>
                <li><strong>I-08 / CE-1:</strong> Tạo Deal hoặc dự kiến học phí không xác minh doanh thu thực thu.</li>
              </ul>
            </div>
          </aside>
        </div>
      )}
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
