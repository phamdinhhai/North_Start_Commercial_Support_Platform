import { Link } from 'react-router';
import { useState } from 'react';
import { useSession, workspaceClassification } from '@/providers/north-start';
import { Clock, ArrowUpRight, ListChecks } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { PageTitle, useRemote, StatusBadge, ErrorNotice, EmptyState } from '@/app/shared';

const WORK_ITEM_STATUS_OPTIONS: ReadonlyArray<readonly [string, string]> = [
  ['proposed', 'Đề xuất / Chờ nhận'],
  ['accepted', 'Đã nhận bàn giao'],
  ['open', 'Đang thực hiện'],
  ['completed', 'Đã hoàn thành'],
  ['cancelled', 'Đã hủy'],
  ['rescheduled', 'Đã dời lịch'],
  ['awaiting-external', 'Chờ phản hồi bên ngoài'],
];

const BOARD_COLUMNS: ReadonlyArray<readonly [string, string]> = [
  ['proposed', 'Đề xuất / Chờ nhận'],
  ['accepted', 'Đã nhận'],
  ['open', 'Đang thực hiện'],
  ['completed', 'Hoàn thành'],
];

export function TasksPage({ board = false }: { board?: boolean }) {
  const [status, setStatus] = useState('');
  const { session } = useSession();
  const { data, error, loading } = useRemote<any>(
    '/v1/pilot/queue?classification=' + workspaceClassification(session) + '&limit=100' + (status ? '&status=' + status : ''),
  );
  const items = data?.items ?? [];

  return (
    <>
      <PageTitle
        eyebrow={board ? 'Kinh doanh · Bảng trạng thái công việc' : 'Kinh doanh · Công việc & Theo dõi'}
        title={board ? 'Tiến độ công việc Sales' : 'Công việc & Theo dõi'}
        description={
          board
            ? 'Bảng theo dõi tiến độ các công việc chăm sóc khách hàng. Trạng thái công việc tách biệt với giai đoạn cơ hội và không phải dự báo doanh thu.'
            : 'Theo dõi và xử lý các công việc chăm sóc khách hàng trong phạm vi được phân quyền. Mở hồ sơ Lead để nhận, hoàn thành, dời lịch hoặc tạo bước tiếp theo.'
        }
      />
      <ErrorNotice message={error} />
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-4">
        <p className="text-sm text-muted-foreground">
          {loading ? 'Đang tải…' : `${items.length} công việc trong trang`}
        </p>
        <select
          aria-label="Lọc trạng thái công việc"
          className="h-9 rounded-md border bg-white px-3 text-sm"
          value={status}
          onChange={e => setStatus(e.target.value)}
        >
          <option value="">Tất cả trạng thái</option>
          {WORK_ITEM_STATUS_OPTIONS.map(([val, label]) => (
            <option key={val} value={val}>{label}</option>
          ))}
        </select>
      </div>
      {board ? (
        <div className="grid items-start gap-4 md:grid-cols-2 xl:grid-cols-4">
          {BOARD_COLUMNS.map(([key, title]) => (
            <section key={key} className="rounded-xl bg-slate-100 p-3">
              <div className="mb-4 flex items-center justify-between p-1">
                <h2 className="text-sm font-semibold">{title}</h2>
                <span className="rounded bg-white px-2 text-xs">
                  {items.filter((w: any) => w.status === key).length}
                </span>
              </div>
              <div className="space-y-3">
                {items.filter((w: any) => w.status === key).map((w: any) => (
                  <WorkCard key={w.id} item={w} />
                ))}
                {!items.some((w: any) => w.status === key) && (
                  <p className="p-5 text-center text-xs text-muted-foreground">Chưa có công việc</p>
                )}
              </div>
            </section>
          ))}
        </div>
      ) : items.length ? (
        <div className="grid gap-3">
          {items.map((w: any) => <WorkCard key={w.id} item={w} />)}
        </div>
      ) : (
        <EmptyState title="Chưa có công việc trong bộ lọc">
          <ListChecks className="mx-auto my-4 size-8 text-teal-600" />
          Mở một hồ sơ khách tiềm năng để ghi nhận bước theo dõi tiếp theo.
        </EmptyState>
      )}
      <p className="mt-5 text-xs text-muted-foreground">
        {data?.nextCursor
          ? 'Còn trang sau. Màn hình hiện giới hạn 100 công việc mỗi lần tải.'
          : 'Hiển thị các công việc trong phạm vi quyền truy cập hiện tại.'}{' '}
        Cập nhật trạng thái được thực hiện trong chi tiết hồ sơ để bảo toàn lịch sử kiểm toán.
      </p>
    </>
  );
}

function WorkCard({ item: w }: { item: any }) {
  return (
    <Card>
      <CardContent className="p-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-xs font-medium text-teal-800">{w.lead?.displayName ?? 'Lead'}</p>
            <h3 className="mt-2 text-sm font-semibold leading-6">{w.action}</h3>
          </div>
          <StatusBadge value={w.status} />
        </div>
        <p className="my-4 flex items-center gap-2 text-xs text-muted-foreground">
          <Clock className="size-3" />
          {w.dueAt ? new Date(w.dueAt).toLocaleString('vi-VN') : 'Chưa đặt hạn xử lý'}
        </p>
        <Button size="sm" variant="outline" render={<Link to={'/leads/' + w.leadId + '/show'} />}>
          Mở hồ sơ &amp; thao tác <ArrowUpRight />
        </Button>
      </CardContent>
    </Card>
  );
}
