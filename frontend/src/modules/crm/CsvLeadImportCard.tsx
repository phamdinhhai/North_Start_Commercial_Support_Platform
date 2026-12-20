import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { AlertTriangle, CheckCircle2, FileSpreadsheet, Upload } from 'lucide-react';
import { Link } from 'react-router';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { ErrorNotice } from '@/app/shared';
import { northStart, NorthStartPermissionProvider, useSession } from '@/providers/north-start';
import type { CrmCsvCommitResponse, CrmCsvPreviewResponse } from '@/api/crm-types';

const SAMPLE_CSV = [
  'displayName,phone,email,sourceChannel,utterance,current_level,target_course,learning_goal,preferred_schedule,expected_start_date',
  'Nguyễn Minh Anh,0912345678,minhanh@example.com,website_form,Quan tâm lớp IELTS 6.5 buổi tối,A2,IELTS 6.5 Intensive,Du học bậc đại học,Tối thứ 2-4-6,2026-09-01',
].join('\n');

export function CsvLeadImportCard({ onImported }: { readonly onImported?: () => void }) {
  const { session, generation } = useSession();
  const canManage = NorthStartPermissionProvider.canManage(session);

  const [csvText, setCsvText] = useState('');
  const [sourceChannel, setSourceChannel] = useState('csv_import');
  const [intakeKind, setIntakeKind] = useState<'contact_only' | 'prospect' | 'lead'>('contact_only');
  const [preview, setPreview] = useState<CrmCsvPreviewResponse | null>(null);
  const [commitResult, setCommitResult] = useState<CrmCsvCommitResponse | null>(null);
  const [busy, setBusy] = useState<'preview' | 'commit' | null>(null);
  const [error, setError] = useState('');
  const epochRef = useRef(0);

  useEffect(() => {
    epochRef.current += 1;
    setCsvText('');
    setPreview(null);
    setCommitResult(null);
    setBusy(null);
    setError('');
  }, [generation]);

  if (!canManage) {
    return (
      <Card data-testid="csv-import-denied">
        <CardContent className="p-6 text-sm text-muted-foreground">
          Chỉ Quản trị viên (Admin) hoặc Quản lý (Manager) mới được nhập danh sách Lead từ CSV.
        </CardContent>
      </Card>
    );
  }

  async function handleFileSelect(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      setError('Tệp CSV vượt quá giới hạn 2 MB.');
      return;
    }
    const text = await file.text();
    setCsvText(text);
    setPreview(null);
    setCommitResult(null);
    setError('');
  }

  async function runPreview() {
    if (busy || !csvText.trim()) {
      if (!csvText.trim()) setError('Vui lòng dán nội dung CSV hoặc chọn tệp .csv trước khi xem trước.');
      return;
    }
    const token = ++epochRef.current;
    const ticket = northStart.generation;
    setBusy('preview');
    setError('');
    setCommitResult(null);
    try {
      const result = await northStart.request<CrmCsvPreviewResponse>('/v1/crm/import/preview', {
        method: 'POST',
        body: JSON.stringify({ csvText: csvText.trim(), sourceChannel, intakeKind }),
        redirectOnForbidden: false,
      });
      if (token !== epochRef.current || ticket !== northStart.generation) return;
      setPreview(result);
    } catch (cause: any) {
      if (token !== epochRef.current || ticket !== northStart.generation) return;
      setPreview(null);
      setError(cause?.status === 403
        ? 'Bạn không có quyền xem trước nhập CSV.'
        : cause?.message || 'Không thể xem trước tệp CSV. Kiểm tra định dạng cột.');
    } finally {
      if (token === epochRef.current && ticket === northStart.generation) setBusy(null);
    }
  }

  async function runCommit() {
    if (busy || !csvText.trim()) return;
    const token = ++epochRef.current;
    const ticket = northStart.generation;
    setBusy('commit');
    setError('');
    try {
      const result = await northStart.request<CrmCsvCommitResponse>('/v1/crm/import/commit', {
        method: 'POST',
        body: JSON.stringify({ csvText: csvText.trim(), sourceChannel, intakeKind }),
        redirectOnForbidden: false,
      });
      if (token !== epochRef.current || ticket !== northStart.generation) return;
      setCommitResult(result);
      onImported?.();
    } catch (cause: any) {
      if (token !== epochRef.current || ticket !== northStart.generation) return;
      setError(cause?.status === 403
        ? 'Bạn không có quyền xác nhận nhập CSV.'
        : cause?.message || 'Không thể nhập danh sách CSV.');
    } finally {
      if (token === epochRef.current && ticket === northStart.generation) setBusy(null);
    }
  }

  const previewRows = preview?.rows ?? preview?.previewRows ?? [];

  return (
    <Card data-testid="csv-lead-import-card">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <FileSpreadsheet className="size-4 text-primary" />
          Nhập danh sách khách tiềm năng từ CSV (Admin / Manager)
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm text-muted-foreground">
          Xem trước, kiểm tra lỗi và cảnh báo trùng số điện thoại trước khi ghi nhận vào CRM. Hệ thống không tự động gộp hồ sơ trùng lặp (I-06).
        </p>
        <ErrorNotice message={error} />

        <div className="grid gap-4 sm:grid-cols-3">
          <div className="grid gap-1.5">
            <Label htmlFor="csv-file-input">Tải tệp .csv từ máy tính</Label>
            <input
              id="csv-file-input"
              type="file"
              accept=".csv,text/csv"
              onChange={event => void handleFileSelect(event)}
              className="block w-full rounded-md border bg-background px-3 py-2 text-sm"
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="csv-intake-kind">Mục đích nhập liệu</Label>
            <select
              id="csv-intake-kind"
              value={intakeKind}
              onChange={event => { setIntakeKind(event.target.value as 'contact_only' | 'prospect' | 'lead'); setPreview(null); setCommitResult(null); }}
              className="h-10 rounded-md border bg-background px-3 text-sm"
            >
              <option value="contact_only">Danh bạ khách hàng (không tạo Lead)</option>
              <option value="prospect">Khách tiềm năng (Prospect)</option>
              <option value="lead">Tạo Lead thương mại mới</option>
            </select>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="csv-source-channel">Kênh nguồn mặc định</Label>
            <select
              id="csv-source-channel"
              value={sourceChannel}
              onChange={event => setSourceChannel(event.target.value)}
              className="h-10 rounded-md border bg-background px-3 text-sm"
            >
              <option value="csv_import">Nhập CSV thủ công</option>
              <option value="event_offline">Sự kiện / Hội thảo giáo dục</option>
              <option value="website_form">Biểu mẫu Website</option>
              <option value="meta_lead_ads">Meta Lead Ads (xuất CSV)</option>
              <option value="referral">Giới thiệu / Đối tác</option>
            </select>
          </div>
        </div>

        <div className="grid gap-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Label htmlFor="csv-text-area">Nội dung CSV (UTF-8, dòng đầu là tiêu đề cột)</Label>
            <Button type="button" size="sm" variant="ghost" onClick={() => { setCsvText(SAMPLE_CSV); setPreview(null); setCommitResult(null); }}>
              Chèn mẫu giáo dục
            </Button>
          </div>
          <Textarea
            id="csv-text-area"
            rows={6}
            value={csvText}
            onChange={event => { setCsvText(event.target.value); setPreview(null); setCommitResult(null); }}
            placeholder="displayName,phone,email,sourceChannel,utterance,current_level,target_course..."
            className="font-mono text-xs"
          />
        </div>

        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" disabled={busy !== null} onClick={() => void runPreview()} data-testid="csv-preview-btn">
            <Upload className="mr-1.5 size-4" />
            {busy === 'preview' ? 'Đang kiểm tra…' : 'Bước 1 · Xem trước & Kiểm tra'}
          </Button>
          <Button
            type="button"
            disabled={busy !== null || !preview || preview.validRows === 0}
            onClick={() => void runCommit()}
            data-testid="csv-commit-btn"
          >
            <CheckCircle2 className="mr-1.5 size-4" />
            {busy === 'commit' ? 'Đang nhập vào CRM…' : `Bước 2 · Xác nhận nhập (${preview?.validRows ?? 0} dòng hợp lệ)`}
          </Button>
        </div>

        {preview && (
          <div className="space-y-3 rounded-lg border bg-muted/20 p-4" data-testid="csv-preview-summary">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <Badge variant="outline">Tổng dòng: {preview.totalRows}</Badge>
              <Badge variant="secondary">Hợp lệ: {preview.validRows}</Badge>
              <Badge variant="outline">Lỗi: {preview.invalidRows}</Badge>
              {typeof preview.duplicateCount === 'number' && preview.duplicateCount > 0 && (
                <Badge variant="outline" className="border-amber-300 bg-amber-50 text-amber-900">
                  Cảnh báo trùng SĐT: {preview.duplicateCount} (I-06)
                </Badge>
              )}
            </div>
            {previewRows.length > 0 && (
              <div className="max-h-64 overflow-auto rounded-md border bg-background">
                <table className="w-full text-left text-xs">
                  <thead className="border-b bg-muted/40">
                    <tr>
                      <th className="px-3 py-2">#</th>
                      <th className="px-3 py-2">Học viên / Lead</th>
                      <th className="px-3 py-2">Liên hệ</th>
                      <th className="px-3 py-2">Trạng thái</th>
                    </tr>
                  </thead>
                  <tbody>
                    {previewRows.slice(0, 20).map(row => (
                      <tr key={row.rowNumber} className="border-b last:border-0">
                        <td className="px-3 py-2 font-mono">{row.rowNumber}</td>
                        <td className="px-3 py-2 font-medium">{row.displayName || '—'}</td>
                        <td className="px-3 py-2 text-muted-foreground">{row.phone || row.email || 'UNKNOWN'}</td>
                        <td className="px-3 py-2">
                          {row.valid ? (
                            <span className="text-emerald-700">Hợp lệ</span>
                          ) : (
                            <span className="text-red-700">{row.errors?.join('; ') || 'Dòng không hợp lệ'}</span>
                          )}
                          {row.duplicateCandidates && row.duplicateCandidates.length > 0 && (
                            <span className="ml-2 inline-flex items-center gap-1 text-amber-800">
                              <AlertTriangle className="size-3" /> Có thể trùng ({row.duplicateCandidates.length})
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {commitResult && (
          <div className="space-y-2 rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-950" data-testid="csv-commit-result">
            <p className="font-semibold">
              Đã tạo {commitResult.createdCount} hồ sơ khách tiềm năng
              {commitResult.skippedCount ? ` · Bỏ qua ${commitResult.skippedCount}` : ''}
              {commitResult.errorCount ? ` · Lỗi ${commitResult.errorCount}` : ''}.
            </p>
            {(commitResult.items ?? []).length > 0 && (
              <div className="flex flex-wrap gap-2 pt-1">
                {commitResult.items!.slice(0, 8).map(item => (
                  <Link
                    key={item.leadId}
                    to={`/leads/${encodeURIComponent(item.leadId)}/show`}
                    className="rounded-md border border-emerald-300 bg-white px-2.5 py-1 text-xs font-medium hover:bg-emerald-100"
                  >
                    {item.displayName || item.leadId}
                  </Link>
                ))}
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
