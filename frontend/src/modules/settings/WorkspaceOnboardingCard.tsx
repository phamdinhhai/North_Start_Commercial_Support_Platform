import { CheckCircle2, Compass, Layers, Plug, UserPlus, Users } from 'lucide-react';
import { Link } from 'react-router';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useRemote } from '@/app/shared';
import { useSession } from '@/providers/north-start';
import type { CrmProfileResponse } from '@/api/crm-types';

function scrollToSection(sectionId: string) {
  if (typeof document === 'undefined') return;
  const el = document.getElementById(sectionId);
  if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

/**
 * Guided First-Time Native-CRM-First Onboarding Card (§10 / GR02-F05).
 * Visible to workspace admin/manager at top of SettingsPage; hidden from ordinary sales/viewer.
 */
export function WorkspaceOnboardingCard() {
  const { session } = useSession();
  const role = session.context?.role;
  const isAdmin = role === 'admin';
  const isManager = role === 'manager';

  const canView = isAdmin || isManager;
  const profile = useRemote<CrmProfileResponse>(canView ? '/v1/crm/profile' : null, 0);
  const members = useRemote<readonly unknown[] | { items?: readonly unknown[] }>(
    isAdmin ? '/v1/workspace/memberships?status=active' : null,
    0,
  );

  if (!canView) return null;

  const activeProfileName =
    profile.data?.displayName ?? profile.data?.templateName ?? 'General Sales (Mặc định dùng ngay)';
  const memberCount = Array.isArray(members.data)
    ? members.data.length
    : (members.data && 'items' in members.data ? (members.data.items?.length ?? 0) : 0);

  return (
    <Card className="mb-6 max-w-4xl border-teal-200 bg-teal-50/30 shadow-panel" data-testid="workspace-onboarding-card">
      <CardHeader className="space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2 text-base text-teal-950">
            <Compass className="size-4 text-primary" aria-hidden="true" />
            Bắt đầu nhanh với CRM tích hợp (4 bước thiết lập)
          </CardTitle>
          <Badge variant="secondary">Sẵn sàng vận hành ngay · Không cần CRM ngoài</Badge>
        </div>
        <p className="text-xs leading-5 text-muted-foreground">
          Workspace của bạn sẵn sàng vận hành ngay từ ngày đầu với cấu hình chuẩn <strong>{activeProfileName}</strong>.
          Thực hiện 4 bước bên dưới theo nhịp độ của doanh nghiệp:
        </p>
      </CardHeader>

      <CardContent className="space-y-3">
        <div aria-live="polite" aria-atomic="true">
          {profile.loading && <p className="text-xs text-muted-foreground">Đang kiểm tra trạng thái khởi tạo Workspace…</p>}
        </div>

        <ol className="grid gap-3 sm:grid-cols-2">
          <li className="flex flex-col justify-between gap-2 rounded-lg border bg-white p-3.5 text-xs" data-testid="onboarding-step-1">
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 font-semibold text-foreground">
                  <Layers className="size-3.5 text-primary" aria-hidden="true" />
                  1. Chọn Bộ khởi tạo (Starter Kit)
                </span>
                <Badge variant="outline" className="text-[10px]">
                  <CheckCircle2 className="mr-1 size-3 text-teal-700" aria-hidden="true" /> Sẵn sàng
                </Badge>
              </div>
              <p className="leading-5 text-muted-foreground">
                Giữ mặc định <strong>General Sales</strong> dùng ngay, hoặc chuyển sang <strong>Education Telesales (L0–L8)</strong> / <strong>B2B Consultative</strong> bằng 1 thao tác.
              </p>
            </div>
            <div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7 text-xs"
                onClick={() => scrollToSection('crm-workspace-config')}
              >
                Mở Cấu hình quy trình bán hàng
              </Button>
            </div>
          </li>

          <li className="flex flex-col justify-between gap-2 rounded-lg border bg-white p-3.5 text-xs" data-testid="onboarding-step-2">
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 font-semibold text-foreground">
                  <Users className="size-3.5 text-primary" aria-hidden="true" />
                  2. Mời nhân sự vào không gian làm việc
                </span>
                {isAdmin && memberCount > 0 && (
                  <Badge variant="outline" className="text-[10px]">{memberCount} thành viên</Badge>
                )}
              </div>
              <p className="leading-5 text-muted-foreground">
                Cấp quyền Sales, Quản lý hoặc Chỉ xem bằng tên hiển thị và email / mã đăng nhập mà không cần cấu hình kỹ thuật phức tạp.
              </p>
            </div>
            <div>
              {isAdmin ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 text-xs"
                  onClick={() => scrollToSection('workspace-members')}
                >
                  Mời nhân sự ngay
                </Button>
              ) : (
                <span className="text-[11px] text-muted-foreground">Liên hệ Quản trị viên (Admin) để mời thêm thành viên.</span>
              )}
            </div>
          </li>

          <li className="flex flex-col justify-between gap-2 rounded-lg border bg-white p-3.5 text-xs" data-testid="onboarding-step-3">
            <div className="space-y-1">
              <span className="flex items-center gap-1.5 font-semibold text-foreground">
                <UserPlus className="size-3.5 text-primary" aria-hidden="true" />
                3. Tạo Lead / Khách hàng đầu tiên
              </span>
              <p className="leading-5 text-muted-foreground">
                Tiếp nhận khách tiềm năng thủ công hoặc nhập CSV, tạo cơ hội trên Pipeline và theo dõi hồ sơ Khách hàng 360 tách biệt.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" className="h-7 text-xs" render={<Link to="/leads/create" />}>
                Tạo Lead đầu tiên
              </Button>
              <Button size="sm" variant="outline" className="h-7 text-xs" render={<Link to="/customers" />}>
                Khách hàng 360
              </Button>
            </div>
          </li>

          <li className="flex flex-col justify-between gap-2 rounded-lg border border-dashed bg-white/80 p-3.5 text-xs" data-testid="onboarding-step-4">
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 font-semibold text-foreground">
                  <Plug className="size-3.5 text-primary" aria-hidden="true" />
                  4. Kết nối kênh nguồn
                </span>
                <Badge variant="outline" className="text-[10px]">Tùy chọn</Badge>
              </div>
              <p className="leading-5 text-muted-foreground">
                Không yêu cầu CRM ngoài. Khi cần đồng bộ hội thoại Pancake, Zalo hoặc Ads, kết nối trực tiếp tại Trung tâm tích hợp.
              </p>
            </div>
            <div>
              <Button size="sm" variant="outline" className="h-7 text-xs" render={<Link to="/integrations" />}>
                Mở Trung tâm tích hợp (Tùy chọn)
              </Button>
            </div>
          </li>
        </ol>
      </CardContent>
    </Card>
  );
}
