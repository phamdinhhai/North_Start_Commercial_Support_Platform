/** Adapted from Atomic CRM components/admin/layout.tsx and app-sidebar.tsx (MIT). */
import { Suspense, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router';
import {
  BarChart3, BookOpen, ChartNoAxesCombined, Compass, ContactRound, KanbanSquare, LayoutDashboard,
  ListChecks, LogOut, MessagesSquare, Plug, RefreshCw, ScanLine, Settings, SlidersHorizontal, Users,
} from 'lucide-react';
import {
  SidebarProvider, SidebarTrigger, Sidebar, SidebarHeader, SidebarContent, SidebarGroup,
  SidebarGroupContent, SidebarMenu, SidebarMenuItem, SidebarMenuButton, useSidebar,
} from '@/components/ui/sidebar';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { NorthStartPermissionProvider, useSession, subjectLabel } from '@/providers/north-start';
import { useSessionActions } from './useSessionActions';

const navigation = [
  ['/', 'Tổng quan', LayoutDashboard],
  ['/inbox', 'Hộp thư đa kênh', MessagesSquare],
  ['/leads', 'CRM · Khách tiềm năng', Users],
  ['/customers', 'Khách hàng 360', ContactRound],
  ['/pipeline', 'Tiến độ bán hàng', KanbanSquare],
  ['/tasks', 'Công việc & Theo dõi', ListChecks],
  ['/ads', 'Quảng cáo & Chiến dịch', ChartNoAxesCombined],
  ['/knowledge', 'Kho tri thức', BookOpen],
  ['/operations', 'Điều hành & SLA', SlidersHorizontal],
  ['/intelligence', 'Thông tin thương mại', ScanLine],
  ['/integrations', 'Trung tâm tích hợp', Plug],
  ['/reports', 'Báo cáo & Phân tích', BarChart3],
  ['/settings', 'Cài đặt', Settings],
] as const;

function matches(pathname: string, path: string) {
  return pathname === path || (path !== '/' && pathname.startsWith(path + '/'));
}

function AppSidebar() {
  const { session } = useSession();
  const canManage = NorthStartPermissionProvider.canManage(session);
  const { pathname } = useLocation();
  const { setOpenMobile } = useSidebar();
  const visibleNavigation = navigation.filter(([to]) => to !== '/operations' || canManage);
  return (
    <Sidebar variant="floating" collapsible="icon">
      <SidebarHeader className="pb-5 pt-4">
        <Link to="/" aria-label="North Start · Tổng quan" className="flex items-center gap-3 px-2">
          <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground">
            <Compass className="size-5" aria-hidden="true" />
          </span>
          <strong className="text-lg tracking-tight group-data-[collapsible=icon]:hidden">North Start</strong>
        </Link>
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupContent>
            <nav aria-label="Primary navigation · Điều hướng chính">
              <SidebarMenu>
                {visibleNavigation.map(([to, label, Icon]) => {
                  const active = matches(pathname, to);
                  return <SidebarMenuItem key={to}>
                    <SidebarMenuButton className="h-10" isActive={active} tooltip={label}
                      render={<Link to={to} aria-current={active ? 'page' : undefined} onClick={() => setOpenMobile(false)} />}>
                      <Icon className="size-4" aria-hidden="true" /><span>{label}</span>
                    </SidebarMenuButton>
                  </SidebarMenuItem>;
                })}
              </SidebarMenu>
            </nav>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>
    </Sidebar>
  );
}

export function Layout({ children }: { children?: ReactNode }) {
  const { session } = useSession();
  const { pathname } = useLocation();
  const { pending, error, run } = useSessionActions();
  const title = navigation.find(([path]) => matches(pathname, path))?.[1] ?? 'Chi tiết hồ sơ';
  return (
    <SidebarProvider>
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-primary focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-primary-foreground focus:shadow-lg"
        onClick={event => {
          event.preventDefault();
          const main = document.getElementById('main-content');
          main?.focus();
          main?.scrollIntoView({ block: 'start' });
        }}
      >
        Skip to main content
      </a>
      <AppSidebar />
      <div className="ml-auto flex h-svh w-full min-w-0 flex-col peer-data-[state=expanded]:md:w-[calc(100%-var(--sidebar-width))] peer-data-[state=collapsed]:md:w-[calc(100%-var(--sidebar-width-icon)-1rem)]">
        <header className="flex h-16 shrink-0 items-center gap-3 border-b bg-card px-page">
          <SidebarTrigger aria-label="Bật hoặc tắt điều hướng" />
          <p className="min-w-0 flex-1 truncate text-sm font-semibold">{title}</p>
          {session.syntheticOnly && <Badge variant="outline" className="hidden sm:inline-flex">Dữ liệu giả lập</Badge>}
          <Button size="icon" variant="ghost" title="Làm mới phiên" aria-label="Làm mới phiên" disabled={pending} onClick={() => void run('refresh')}>
            <RefreshCw aria-hidden="true" />
          </Button>
          <p className="hidden max-w-44 truncate border-l pl-4 text-right text-xs font-semibold sm:block">{subjectLabel(session)}</p>
          <Button size="icon" variant="ghost" title="Đăng xuất" aria-label="Đăng xuất" disabled={pending} onClick={() => void run('logout')}>
            <LogOut aria-hidden="true" />
          </Button>
        </header>
        <div aria-live="polite" aria-atomic="true" className="sr-only">
          {pending ? 'Đang cập nhật phiên làm việc…' : ''}
        </div>
        {error && <p role="alert" aria-live="assertive" className="border-b bg-red-50 px-page py-3 text-sm text-red-800">{error}</p>}
        <main id="main-content" tabIndex={-1} aria-label="Workspace content" className="flex-1 overflow-auto p-page focus:outline-none">
          <Suspense fallback={<p role="status" aria-live="polite" className="py-8 text-sm text-muted-foreground">Đang tải không gian làm việc…</p>}>{children}</Suspense>
        </main>
      </div>
    </SidebarProvider>
  );
}
