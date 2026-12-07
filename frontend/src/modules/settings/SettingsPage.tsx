import { LogOut, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ErrorNotice, PageTitle } from '@/app/shared';
import { useSessionActions } from '@/app/useSessionActions';
import { roleLabel, useSession } from '@/providers/north-start';
import { WorkspaceMembersPanel } from './WorkspaceMembersPanel';

export function SettingsPage() {
  const { session } = useSession();
  const { pending, error, run } = useSessionActions();
  const fields = [
    ['Không gian làm việc', session.context?.workspaceId],
    ['Người dùng', session.context?.displayName ?? session.context?.userId],
    ['Vai trò', roleLabel(session.context?.role)],
    ['Phương thức đăng nhập', session.runtime?.authMode ?? 'OpenID Connect'],
    ['Phiên bản hệ thống', session.runtime ? `${session.runtime.version}${session.runtime.buildSha ? ` (${session.runtime.buildSha})` : ''}` : 'Chưa xác định'],
    ['Chế độ vận hành', session.runtime?.deploymentMode ?? 'Chưa xác định'],
    ['Chế độ kết nối nền tảng', session.runtime?.providerExecutionMode ?? 'Chưa xác định'],
  ];
  return (
    <>
      <PageTitle title="Cài đặt không gian làm việc" />
      <Card className="max-w-3xl shadow-panel">
        <CardHeader><CardTitle>Phiên và danh tính</CardTitle></CardHeader>
        <CardContent>
          <ErrorNotice message={error} />
          <dl className="grid gap-5 sm:grid-cols-2">
            {fields.map(([label, value]) => <div key={label}>
              <dt className="text-sm text-muted-foreground">{label}</dt>
              <dd className="mt-1 break-all text-sm font-medium">{value ?? 'Chưa xác định'}</dd>
            </div>)}
          </dl>
          <div className="mt-6 flex flex-wrap gap-3">
            <Button variant="outline" disabled={pending} onClick={() => void run('refresh')}><RefreshCw /> Kiểm tra phiên</Button>
            <Button variant="outline" disabled={pending} onClick={() => void run('logout')}><LogOut /> Đăng xuất</Button>
          </div>
        </CardContent>
      </Card>
      <WorkspaceMembersPanel />
    </>
  );
}
