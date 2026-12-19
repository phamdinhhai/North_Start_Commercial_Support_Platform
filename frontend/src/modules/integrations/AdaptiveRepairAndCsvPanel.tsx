import { useState, type FormEvent } from 'react';
import { CheckCircle2, FileSpreadsheet, ShieldOff, Wrench } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { northStart } from '@/providers/north-start';

interface JobDto {
  readonly jobId: string;
  readonly routeId: string;
  readonly status: string;
  readonly mode: string;
  readonly recordsAcquired: number;
  readonly recordsPersisted: number;
  readonly checkpointCursor: string | null;
  readonly updatedAt: string;
}

interface CsvReconcileResult {
  readonly reconciledExact?: boolean;
  readonly matchedRows?: number;
  readonly mismatchedRows?: number;
  readonly duplicateNativeKeysMerged?: number;
  readonly completeness?: string;
}

interface ProposalSummaryDto {
  readonly proposalId: string;
  readonly routeId: string;
  readonly status: string;
  readonly dispatchedJobId: string | null;
}

/**
 * W06-06 Integration Center Operator Controls:
 * - Durable adaptive job progress (checkpointCursor, acquired/persisted counts)
 * - Gap resolution verification (`POST /v1/integrations/adaptive/proposals/:proposalId/verify-gap-resolution`)
 * - Provider kill-switch toggle (`POST /v1/integrations/adaptive/kill-switch`)
 * - Native Ads CSV reconciliation (`POST /v1/integrations/adaptive/ads/reconcile-csv`)
 */
export function AdaptiveRepairAndCsvPanel({
  jobs,
  proposals = [],
  isAdmin,
  onMutated,
}: {
  readonly jobs: readonly JobDto[];
  readonly proposals?: readonly ProposalSummaryDto[];
  readonly isAdmin: boolean;
  readonly onMutated: () => Promise<void> | void;
}) {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [ksProvider, setKsProvider] = useState('pancake');
  const [ksEnabled, setKsEnabled] = useState(true);
  const defaultDate = new Date().toISOString().slice(0, 10);
  const [csvProvider, setCsvProvider] = useState('meta-ads');
  const [csvAccount, setCsvAccount] = useState('act_g1');
  const [csvCurrency, setCsvCurrency] = useState('VND');
  const [partitionStart, setPartitionStart] = useState(defaultDate);
  const [partitionEnd, setPartitionEnd] = useState(defaultDate);
  const [csvText, setCsvText] = useState('native_key,currency,spend,impressions,clicks\nact_g1/campaigns/c1,VND,2500000,50000,1200');
  const [csvResult, setCsvResult] = useState<CsvReconcileResult | null>(null);

  async function verifyGap(proposalId: string) {
    if (busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await northStart.request(`/v1/integrations/adaptive/proposals/${encodeURIComponent(proposalId)}/verify-gap-resolution`, {
        method: 'POST',
        body: JSON.stringify({ expectedCanonicalKeys: [] }),
        redirectOnForbidden: false,
      });
      setNotice(`Đã xác minh khôi phục khoảng trống cho đề xuất ${proposalId.slice(0, 8)}.`);
      await onMutated();
    } catch {
      setError('Không thể xác minh khôi phục khoảng trống cho đề xuất này (cần đề xuất đã dispatch).');
    } finally {
      setBusy(false);
    }
  }

  async function toggleKillSwitch() {
    if (!isAdmin || busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await northStart.request('/v1/integrations/adaptive/kill-switch', {
        method: 'POST',
        body: JSON.stringify({ provider: ksProvider, killed: ksEnabled, reason: 'Operator toggle via Integration Center' }),
        redirectOnForbidden: false,
      });
      setNotice(`Đã cập nhật công tắc khẩn cấp (${ksEnabled ? 'BẬT CHẶN' : 'MỞ LẠI'}) cho ${ksProvider}.`);
      await onMutated();
    } catch {
      setError('Chỉ Admin mới có quyền cập nhật công tắc khẩn cấp theo nhà cung cấp.');
    } finally {
      setBusy(false);
    }
  }

  async function submitCsvReconcile(event: FormEvent) {
    event.preventDefault();
    if (busy || !csvText.trim()) return;
    const start = partitionStart.trim();
    const end = partitionEnd.trim();
    if (!start || !end || start > end) {
      setError('Vui lòng chọn ngày bắt đầu và ngày kết thúc hợp lệ (Từ ngày phải trước hoặc bằng Đến ngày).');
      return;
    }
    setBusy(true);
    setError('');
    setCsvResult(null);
    try {
      const normalizedCurrency = csvCurrency.trim().toUpperCase();
      const res = await northStart.request<CsvReconcileResult>('/v1/integrations/adaptive/ads/reconcile-csv', {
        method: 'POST',
        body: JSON.stringify({
          provider: csvProvider,
          accountOrResource: csvAccount.trim(),
          ...(normalizedCurrency ? { currency: normalizedCurrency } : {}),
          partitionStart: start,
          partitionEnd: end,
          csvText: csvText.trim(),
        }),
        redirectOnForbidden: false,
      });
      setCsvResult(res);
      setNotice('Đã hoàn tất đối soát tệp CSV gốc của nền tảng quảng cáo.');
    } catch {
      setError('Không thể đối soát tệp CSV quảng cáo.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4 border-t border-border pt-4 text-xs" data-testid="adaptive-repair-and-csv-panel">
      {notice && (
        <p role="status" className="flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-emerald-900">
          <CheckCircle2 className="size-3.5 shrink-0" /> {notice}
        </p>
      )}
      {error && <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-rose-800">{error}</p>}

      {/* Adaptive Jobs with checkpoint & gap verification */}
      <div className="space-y-2">
        <div className="flex items-center gap-1.5 font-semibold text-[#17233B]">
          <Wrench className="size-3.5 text-[#2457D6]" /> Tiến trình đồng bộ &amp; Xác minh khoảng trống ({jobs.length})
        </div>
        {jobs.length === 0 ? (
          <p className="text-muted-foreground">Chưa có tác vụ đồng bộ thích ứng nào được ghi nhận.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-border text-muted-foreground">
                  <th className="py-1.5 pr-2">Tuyến</th>
                  <th className="py-1.5 pr-2">Trạng thái</th>
                  <th className="py-1.5 pr-2">Thu / Lưu</th>
                  <th className="py-1.5 pr-2">Checkpoint</th>
                  <th className="py-1.5 text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/70">
                {jobs.slice(0, 8).map((j) => (
                  <tr key={j.jobId} data-testid="adaptive-job-row">
                    <td className="py-1.5 pr-2 font-medium">{j.routeId}</td>
                    <td className="py-1.5 pr-2"><Badge variant="outline">{j.status}</Badge></td>
                    <td className="py-1.5 pr-2 tabular-nums">{j.recordsAcquired} / {j.recordsPersisted}</td>
                    <td className="py-1.5 pr-2 font-mono text-[10px] text-muted-foreground">{j.checkpointCursor ?? '—'}</td>
                    <td className="py-1.5 text-right">
                      {(() => {
                        const linkedProp = proposals.find((p) => p.dispatchedJobId === j.jobId || p.routeId === j.routeId);
                        return linkedProp ? (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-6 px-2 text-[11px]"
                            disabled={busy}
                            onClick={() => void verifyGap(linkedProp.proposalId)}
                            data-testid={`verify-gap-${linkedProp.proposalId}`}
                          >
                            Xác minh khoảng trống
                          </Button>
                        ) : (
                          <span className="text-[11px] text-muted-foreground">Không có đề xuất bù</span>
                        );
                      })()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Admin Kill Switch */}
      {isAdmin && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-200 bg-rose-50/50 p-3" data-testid="adaptive-kill-switch-box">
          <div className="flex items-center gap-2">
            <ShieldOff className="size-4 text-rose-700" />
            <span className="font-semibold text-rose-950">Công tắc khẩn cấp theo nhà cung cấp</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Chọn nhà cung cấp cho công tắc khẩn cấp"
              value={ksProvider}
              onChange={(e) => setKsProvider(e.target.value)}
              className="h-8 rounded-md border border-input bg-background px-2 text-xs"
            >
              <option value="pancake">Pancake</option>
              <option value="meta-ads">Meta Ads</option>
              <option value="tiktok-ads">TikTok Ads</option>
              <option value="google-ads">Google Ads</option>
            </select>
            <select
              aria-label="Chế độ công tắc khẩn cấp"
              value={ksEnabled ? 'block' : 'allow'}
              onChange={(e) => setKsEnabled(e.target.value === 'block')}
              className="h-8 rounded-md border border-input bg-background px-2 text-xs"
            >
              <option value="block">Bật chặn (Kill-Switch)</option>
              <option value="allow">Gỡ chặn</option>
            </select>
            <Button type="button" size="sm" variant="destructive" className="h-8 text-xs" disabled={busy} onClick={() => void toggleKillSwitch()} data-testid="adaptive-kill-switch-submit">
              Áp dụng
            </Button>
          </div>
        </div>
      )}

      {/* Native Ads CSV Reconciliation */}
      <form onSubmit={(e) => void submitCsvReconcile(e)} className="rounded-lg border border-border bg-muted/20 p-3 space-y-2" data-testid="ads-csv-reconcile-form">
        <div className="flex items-center gap-1.5 font-semibold text-[#17233B]">
          <FileSpreadsheet className="size-3.5 text-[#2457D6]" /> Đối soát CSV gốc nền tảng quảng cáo
        </div>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
          <select value={csvProvider} onChange={(e) => setCsvProvider(e.target.value)} aria-label="Nền tảng CSV" className="h-8 rounded-md border border-input bg-background px-2 text-xs">
            <option value="meta-ads">Meta Ads</option>
            <option value="tiktok-ads">TikTok Ads</option>
            <option value="google-ads">Google Ads</option>
          </select>
          <Input value={csvAccount} onChange={(e) => setCsvAccount(e.target.value)} placeholder="Tài khoản quảng cáo" aria-label="Tài khoản quảng cáo CSV" className="h-8 text-xs" />
          <Input value={csvCurrency} onChange={(e) => setCsvCurrency(e.target.value)} placeholder="Tiền tệ (VND/USD)" aria-label="Tiền tệ CSV" data-testid="ads-csv-currency-input" className="h-8 text-xs" />
          <Input type="date" value={partitionStart} onChange={(e) => setPartitionStart(e.target.value)} aria-label="Từ ngày đối soát CSV" data-testid="ads-csv-partition-start" className="h-8 text-xs" />
          <Input type="date" value={partitionEnd} onChange={(e) => setPartitionEnd(e.target.value)} aria-label="Đến ngày đối soát CSV" data-testid="ads-csv-partition-end" className="h-8 text-xs" />
        </div>
        <textarea
          value={csvText}
          onChange={(e) => setCsvText(e.target.value)}
          rows={3}
          aria-label="Nội dung CSV đối soát"
          className="w-full rounded-md border border-input bg-background p-2 font-mono text-[11px]"
          data-testid="ads-csv-textarea"
        />
        <div className="flex items-center justify-between gap-2">
          <Button type="submit" size="sm" variant="outline" className="h-8 text-xs" disabled={busy} data-testid="ads-csv-reconcile-submit">
            Chạy đối soát CSV
          </Button>
          {csvResult && (
            <span className="font-medium text-emerald-800" data-testid="ads-csv-reconcile-result">
              Khớp chính xác: {csvResult.reconciledExact ? 'CÓ' : 'CHƯA'} · Trùng khóa đã gộp: {csvResult.duplicateNativeKeysMerged ?? 0} · Completeness: {csvResult.completeness ?? 'UNKNOWN'}
            </span>
          )}
        </div>
      </form>
    </div>
  );
}
