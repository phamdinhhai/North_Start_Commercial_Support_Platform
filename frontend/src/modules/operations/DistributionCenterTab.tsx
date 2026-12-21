import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, RefreshCw, ShieldAlert } from 'lucide-react';
import { Link } from 'react-router';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { EmptyState, ErrorNotice } from '@/app/shared';
import { northStart, useSession } from '@/providers/north-start';
import {
  formatDateTimeVi,
  type DistributionProposalListResponse,
  type DistributionProposalView,
} from '@/api/w4-types';
import { DistributionPolicyPanel } from './DistributionPolicyPanel';
import { resolveAssigneeDisplayName } from '@/modules/crm/assignee-display';
import { useAssigneeDirectory } from '@/modules/crm/use-assignee-directory';
import { labelStatus } from './business-labels';

type StatusFilter = 'all' | 'proposed' | 'expired' | 'stale';

function visibilityBadge(item: DistributionProposalView) {
  if (item.isStale || item.visibilityState === 'stale') {
    return <Badge variant="outline" className="border-amber-300 bg-amber-50 text-amber-900">Cần rà soát lại</Badge>;
  }
  if (item.isExpiredAsOfRead || item.visibilityState === 'expired') {
    return <Badge variant="outline" className="border-slate-300 bg-slate-100 text-slate-700">Đã hết hạn</Badge>;
  }
  if (item.visibilityState === 'active') {
    return <Badge variant="outline" className="border-teal-300 bg-teal-50 text-teal-900">Đang chờ xác nhận</Badge>;
  }
  return <Badge variant="outline">Chưa xác định</Badge>;
}

export function DistributionCenterTab() {
  const { session, generation } = useSession();
  const assigneeDirectory = useAssigneeDirectory();
  const [filter, setFilter] = useState<StatusFilter>('all');
  const [subTab, setSubTab] = useState<'queue' | 'policy'>('queue');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [data, setData] = useState<DistributionProposalListResponse | null>(null);
  const [revision, setRevision] = useState(0);
  const epochRef = useRef(0);

  useEffect(() => {
    const token = ++epochRef.current;
    const ticket = northStart.generation;
    const controller = new AbortController();
    setLoading(true);
    setError('');
    setData(null);

    if (session.distributionEnabled === false) {
      setError('Tính năng Điều phối phân bổ hiện đang tắt trên không gian làm việc này theo cấu hình quản trị.');
      setLoading(false);
      return () => {
        epochRef.current += 1;
        controller.abort();
      };
    }

    const params = new URLSearchParams({ limit: '50' });
    if (filter !== 'all') params.set('status', filter);

    northStart
      .request<DistributionProposalListResponse>(`/v1/distribution/proposals?${params}`, {
        signal: controller.signal,
        redirectOnForbidden: false,
      })
      .then(result => {
        if (token !== epochRef.current || ticket !== northStart.generation) return;
        setData(result);
      })
      .catch((cause: any) => {
        if (token !== epochRef.current || ticket !== northStart.generation) return;
        if (cause?.name === 'AbortError') return;
        setError(
          cause?.status === 404
            ? 'Tính năng Điều phối phân bổ (Distribution) hiện đang tắt trên máy chủ.'
            : cause?.status === 403
              ? 'Bạn không có quyền xem danh sách đề xuất phân bổ.'
              : cause?.message || 'Không thể tải danh sách đề xuất phân bổ.',
        );
      })
      .finally(() => {
        if (token === epochRef.current && ticket === northStart.generation) setLoading(false);
      });

    return () => {
      epochRef.current += 1;
      controller.abort();
    };
  }, [filter, revision, generation, session.distributionEnabled]);

  const items = data?.items ?? [];
  const activeCount = items.filter(item => item.visibilityState === 'active' && !item.isExpiredAsOfRead && !item.isStale).length;
  const expiredCount = items.filter(item => item.isExpiredAsOfRead || item.visibilityState === 'expired').length;
  const reviewCount = items.filter(item => item.isStale || item.visibilityState === 'stale' || item.visibilityState === 'unknown').length;

  return (
    <div className="space-y-5" data-testid="distribution-center-tab">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2">
        <div className="inline-flex gap-2" role="tablist" aria-label="Phân mục điều phối Lead">
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'queue'}
            onClick={() => setSubTab('queue')}
            className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${subTab === 'queue' ? 'bg-primary text-primary-foreground' : 'bg-muted/50 text-muted-foreground hover:text-foreground'}`}
          >
            Hàng đợi đề xuất ({items.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'policy'}
            onClick={() => setSubTab('policy')}
            className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${subTab === 'policy' ? 'bg-primary text-primary-foreground' : 'bg-muted/50 text-muted-foreground hover:text-foreground'}`}
          >
            Cấu hình chính sách phân bổ
          </button>
        </div>
        {/* Governance invariant: I-03 / DIST-POL-04 (proposal-only distribution) */}
        <span className="inline-flex items-center gap-1.5 text-xs text-amber-800" data-testid="distribution-policy-notice">
          <ShieldAlert className="size-3.5 shrink-0" aria-hidden="true" />
          Đề xuất phân bổ không tự đổi người chịu trách nhiệm cho tới khi Sales xác nhận.
        </span>
      </div>

      {subTab === 'policy' ? (
        <DistributionPolicyPanel />
      ) : (
        <>
      <div className="grid gap-4 sm:grid-cols-3">
        <Card>
          <CardContent className="p-4">
            <p className="text-xs font-medium text-muted-foreground">Đề xuất đang chờ</p>
            <p className="mt-2 text-2xl font-semibold tabular-nums" data-testid="dist-active-count">
              {loading ? '…' : activeCount}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">Chờ Sales xác nhận nhận bàn giao</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs font-medium text-muted-foreground">Đã hết hạn</p>
            <p className="mt-2 text-2xl font-semibold tabular-nums" data-testid="dist-expired-count">
              {loading ? '…' : expiredCount}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">Quá thời hạn TTL cấu hình</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs font-medium text-muted-foreground">Cần rà soát</p>
            <p className="mt-2 text-2xl font-semibold tabular-nums" data-testid="dist-review-count">
              {loading ? '…' : reviewCount}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">Hồ sơ đã thay đổi hoặc chưa đủ dữ liệu xác minh</p>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="flex-row flex-wrap items-center justify-between gap-3">
          <div>
            <CardTitle className="text-base">Danh sách đề xuất phân bổ Lead</CardTitle>
            <p className="mt-1 text-xs text-muted-foreground">
              {data?.asOf ? `Cập nhật lúc ${formatDateTimeVi(data.asOf)} · Phạm vi: ${data.scope === 'workspace' ? 'Toàn không gian' : 'Trong phạm vi phụ trách'}` : 'Danh sách chỉ đọc, chờ tải dữ liệu đề xuất phân bổ'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Lọc trạng thái đề xuất phân bổ"
              value={filter}
              onChange={event => setFilter(event.target.value as StatusFilter)}
              className="h-9 rounded-md border bg-background px-2.5 text-xs"
            >
              <option value="all">Tất cả trạng thái</option>
              <option value="proposed">Đang chờ xác nhận</option>
              <option value="expired">Đã hết hạn</option>
              <option value="stale">Cần rà soát</option>
            </select>
            <Button
              size="sm"
              variant="outline"
              disabled={loading}
              title={loading ? 'Đang tải danh sách đề xuất phân bổ…' : 'Làm mới danh sách đề xuất phân bổ'}
              onClick={() => setRevision(v => v + 1)}
            >
              <RefreshCw className={`mr-1.5 size-3.5 ${loading ? 'animate-spin' : ''}`} />
              Làm mới
            </Button>
          </div>
        </CardHeader>
        <CardContent aria-busy={loading}>
          <ErrorNotice message={error} />
          <div aria-live="polite" aria-atomic="true">
            {loading && !error && <p className="py-6 text-sm text-muted-foreground">Đang tải danh sách đề xuất phân bổ…</p>}
          </div>
          {!loading && !error && items.length === 0 && (
            <EmptyState title="Chưa có đề xuất phân bổ nào">
              <span>Bạn có thể tạo đề xuất phân bổ từ trang{' '}
                <Link to="/reports" className="font-medium text-primary hover:underline">Báo cáo &amp; Ngoại lệ quản lý</Link>{' '}
                mà không làm thay đổi trách nhiệm tự động.
              </span>
            </EmptyState>
          )}
          {!loading && !error && items.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs" aria-label="Danh sách đề xuất phân bổ Lead">
                <thead>
                  <tr className="border-b text-muted-foreground">
                    <th scope="col" className="py-2.5 pr-3 font-medium">Lead</th>
                    <th scope="col" className="py-2.5 pr-3 font-medium">Sales đề xuất</th>
                    <th scope="col" className="py-2.5 pr-3 font-medium">Trạng thái</th>
                    <th scope="col" className="py-2.5 pr-3 font-medium">Công suất / Chiến lược</th>
                    <th scope="col" className="py-2.5 pr-3 font-medium">Hạn hiệu lực</th>
                    <th scope="col" className="py-2.5 text-right font-medium">Hồ sơ</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {items.map(item => (
                    <tr key={item.proposalId} className="align-top">
                      <td className="py-3 pr-3 text-xs">
                        <Link
                          to={`/leads/${encodeURIComponent(item.leadId)}/show`}
                          className="font-semibold text-primary hover:underline"
                          title={item.leadId}
                        >
                          Khách tiềm năng ({item.leadId.slice(0, 8)})
                        </Link>
                        {item.staleReasons.length > 0 && (
                          <p className="mt-1 font-sans text-amber-800">Lý do: {item.staleReasons.join(', ')}</p>
                        )}
                      </td>
                      <td className="py-3 pr-3">
                        <p className="font-medium">{resolveAssigneeDisplayName(item.proposedRecipientUserId, assigneeDirectory, { includeRole: true })}</p>
                        <p className="text-[11px] text-muted-foreground">Đề xuất bởi: {resolveAssigneeDisplayName(item.proposedByActorId, assigneeDirectory)}</p>
                      </td>
                      <td className="py-3 pr-3">{visibilityBadge(item)}</td>
                      <td className="py-3 pr-3">
                        <p>{item.fairnessDisclosure?.strategy ? labelStatus(item.fairnessDisclosure.strategy) : 'Chưa xác định'}</p>
                        <p className="text-[11px] text-muted-foreground">
                          {item.capacity?.status === 'known'
                            ? `Đã giữ ${item.capacity.reservedCount}/${item.capacity.capacityLimit} (còn ${item.capacity.remainingCapacity})`
                            : 'Công suất: Chưa xác định'}
                        </p>
                      </td>
                      <td className="py-3 pr-3 text-muted-foreground">
                        {formatDateTimeVi(item.expiresAt)}
                      </td>
                      <td className="py-3 text-right">
                        <Button size="sm" variant="outline" render={<Link to={`/leads/${encodeURIComponent(item.leadId)}/show`} />}>
                          Mở Lead <ArrowUpRight className="ml-1 size-3.5" />
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
        </>
      )}
    </div>
  );
}
