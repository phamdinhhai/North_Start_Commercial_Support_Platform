import { useState } from 'react';
import { ChevronDown, ChevronUp, Compass, Layers, Plug, UserPlus, Users } from 'lucide-react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { StatusChip } from '@/design-system/components';
import { useRemote } from '@/app/shared';
import { useSession } from '@/providers/north-start';
import type { CrmProfileResponse } from '@/api/crm-types';

function scrollToSection(sectionId: string) {
  if (typeof document === 'undefined') return;
  const el = document.getElementById(sectionId);
  if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

/**
 * Dismissible & resumable Guided First-Time Native-CRM-First Onboarding Card (§10, §43).
 * Visible to workspace admin/manager in SettingsPage; hidden from ordinary sales/viewer.
 */
export function WorkspaceOnboardingCard() {
  const { session } = useSession();
  const role = session.context?.role;
  const isAdmin = role === 'admin';
  const isManager = role === 'manager';
  const [dismissed, setDismissed] = useState(false);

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

  if (dismissed) {
    return (
      <div
        className="flex max-w-4xl flex-wrap items-center justify-between gap-3 rounded-xl border border-border/80 bg-card/90 px-4 py-3 text-xs"
        data-testid="workspace-onboarding-card"
      >
        <div className="flex min-w-0 items-center gap-2 text-muted-foreground">
          <Compass className="size-4 shrink-0 text-primary" aria-hidden="true" />
          <span className="truncate">
            Hướng dẫn thiết lập nhanh 4 bước đang thu gọn · Cấu hình hiện tại: <strong className="text-foreground">{activeProfileName}</strong>
          </span>
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-7 shrink-0 text-xs"
          onClick={() => setDismissed(false)}
          data-testid="resume-onboarding-btn"
        >
          <ChevronDown className="mr-1 size-3.5" aria-hidden="true" /> Mở lại hướng dẫn
        </Button>
      </div>
    );
  }

  return (
    <Card className="max-w-4xl border-teal-200/80 bg-teal-50/25 shadow-panel" data-testid="workspace-onboarding-card">
      <CardHeader className="space-y-2 pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2 text-base text-teal-950">
            <Compass className="size-4 shrink-0 text-primary" aria-hidden="true" />
            Bắt đầu nhanh với CRM tích hợp (4 bước thiết lập)
          </CardTitle>
          <div className="flex flex-wrap items-center gap-2">
            <StatusChip label="Sẵn sàng vận hành ngay · Không cần CRM ngoài" tone="success" />
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-7 text-xs text-muted-foreground"
              onClick={() => setDismissed(true)}
              data-testid="dismiss-onboarding-btn"
            >
              <ChevronUp className="mr-1 size-3.5" aria-hidden="true" /> Thu gọn
            </Button>
          </div>
        </div>
        <p className="text-xs leading-5 text-muted-foreground">
          Không gian làm việc sẵn sàng vận hành ngay từ ngày đầu với cấu hình <strong>{activeProfileName}</strong>.
          Thực hiện 4 bước bên dưới theo nhịp độ của doanh nghiệp hoặc thu gọn khi đã hoàn tất:
        </p>
      </CardHeader>

      <CardContent className="space-y-3">
        <div aria-live="polite" aria-atomic="true">
          {profile.loading && <p className="text-xs text-muted-foreground">Đang kiểm tra trạng thái khởi tạo không gian làm việc…</p>}
        </div>

        <ol className="grid gap-3 sm:grid-cols-2">
          <li className="flex flex-col justify-between gap-2.5 rounded-lg border bg-card p-3.5 text-xs" data-testid="onboarding-step-1">
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 font-semibold text-foreground">
                  <Layers className="size-3.5 shrink-0 text-primary" aria-hidden="true" />
                  1. Chọn Bộ khởi tạo (Starter Kit)
                </span>
                <StatusChip label="Sẵn sàng" tone="success" />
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

          <li className="flex flex-col justify-between gap-2.5 rounded-lg border bg-card p-3.5 text-xs" data-testid="onboarding-step-2">
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 font-semibold text-foreground">
                  <Users className="size-3.5 shrink-0 text-primary" aria-hidden="true" />
                  2. Mời nhân sự vào không gian làm việc
                </span>
                {isAdmin && memberCount > 0 && (
                  <StatusChip label={`${memberCount} thành viên`} tone="info" dot={false} />
                )}
              </div>
              <p className="leading-5 text-muted-foreground">
                Cấp quyền Nhân viên kinh doanh, Quản lý hoặc Người xem bằng tên hiển thị và email công việc mà không cần cấu hình kỹ thuật phức tạp.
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
                <span className="text-[11px] text-muted-foreground">Liên hệ Quản trị viên để mời thêm thành viên.</span>
              )}
            </div>
          </li>

          <li className="flex flex-col justify-between gap-2.5 rounded-lg border bg-card p-3.5 text-xs" data-testid="onboarding-step-3">
            <div className="space-y-1">
              <span className="flex items-center gap-1.5 font-semibold text-foreground">
                <UserPlus className="size-3.5 shrink-0 text-primary" aria-hidden="true" />
                3. Tạo khách tiềm năng &amp; khách hàng đầu tiên
              </span>
              <p className="leading-5 text-muted-foreground">
                Tiếp nhận khách tiềm năng thủ công hoặc nhập CSV, theo dõi cơ hội trên Tiến độ bán hàng và hồ sơ Khách hàng 360 tách biệt.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" className="h-7 text-xs" render={<Link to="/leads/create" />}>
                Tạo khách tiềm năng đầu tiên
              </Button>
              <Button size="sm" variant="outline" className="h-7 text-xs" render={<Link to="/customers" />}>
                Khách hàng 360
              </Button>
            </div>
          </li>

          <li className="flex flex-col justify-between gap-2.5 rounded-lg border border-dashed bg-card/80 p-3.5 text-xs" data-testid="onboarding-step-4">
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 font-semibold text-foreground">
                  <Plug className="size-3.5 shrink-0 text-primary" aria-hidden="true" />
                  4. Kết nối kênh nguồn
                </span>
                <StatusChip label="Tùy chọn" tone="neutral" dot={false} />
              </div>
              <p className="leading-5 text-muted-foreground">
                Không yêu cầu CRM ngoài. Khi cần đồng bộ hội thoại Pancake, Zalo hoặc Quảng cáo, kết nối trực tiếp tại Trung tâm tích hợp.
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
