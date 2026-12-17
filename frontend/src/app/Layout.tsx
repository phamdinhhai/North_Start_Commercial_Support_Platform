/** Adapted from Atomic CRM components/admin/layout.tsx and app-sidebar.tsx (MIT). */
import { Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router';
import {
  BarChart3, BookOpen, Building2, ChartNoAxesCombined, ChevronDown, Compass, ContactRound,
  KanbanSquare, LayoutDashboard, ListChecks, LogOut, MessagesSquare, Package, Plug, RefreshCw,
  ScanLine, Settings, SlidersHorizontal, Sparkles, Users, type LucideIcon,
} from 'lucide-react';
import {
  SidebarProvider, SidebarTrigger, Sidebar, SidebarHeader, SidebarContent, SidebarGroup,
  SidebarGroupLabel, SidebarGroupContent, SidebarMenu, SidebarMenuItem, SidebarMenuButton, useSidebar,
} from '@/components/ui/sidebar';
import { Badge } from '@/components/ui/badge';
import { StatusChip } from '@/design-system/components';
import {
  getVisibleNavGroups, matchesNavPath, resolveNavCapabilities, resolveNavPageTitle, type NavIconKey,
} from '@/design-system/navigation';
import { formatRoleLabel, type SemanticTone } from '@/design-system/terminology';
import { buildLoginHref, isCommercialStable, subjectLabel, useSession, workspaceDisplayLabel } from '@/providers/north-start';
import { UniversalCopilotTrigger } from '@/modules/assist/UniversalCopilotDrawer';
import { QuickCommandPalette } from './QuickCommandPalette';
import { useSessionActions } from './useSessionActions';

const NAV_ICONS: Readonly<Record<NavIconKey, LucideIcon>> = {
  overview: LayoutDashboard,
  tasks: ListChecks,
  inbox: MessagesSquare,
  leads: Users,
  customers: ContactRound,
  pipeline: KanbanSquare,
  products: Package,
  operations: SlidersHorizontal,
  ads: ChartNoAxesCombined,
  reports: BarChart3,
  intelligence: ScanLine,
  knowledge: BookOpen,
  aiCenter: Sparkles,
  integrations: Plug,
  settings: Settings,
};

function roleTone(role?: string): SemanticTone {
  switch ((role ?? '').trim().toLowerCase()) {
    case 'admin':
      return 'info';
    case 'manager':
      return 'success';
    case 'sales':
      return 'warning';
    default:
      return 'neutral';
  }
}

function initialsOf(label: string): string {
  const cleaned = label.replace(/\([^)]*\)/g, ' ').replace(/[^A-Za-zÀ-ỹ0-9\s]/g, ' ').trim();
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'NS';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] ?? ''}${parts[parts.length - 1][0] ?? ''}`.toUpperCase();
}

function AppSidebar() {
  const { session } = useSession();
  const { pathname } = useLocation();
  const { setOpenMobile } = useSidebar();
  const groups = getVisibleNavGroups(resolveNavCapabilities(session.context?.role));
  const workspaceName = workspaceDisplayLabel(session);
  const commercialStable = isCommercialStable(session);

  return (
    <Sidebar variant="sidebar" collapsible="icon" className="border-r border-border bg-card">
      <SidebarHeader className="border-b border-border/70 pb-3 pt-3.5">
        <Link to="/" aria-label="North Start · Tổng quan" className="flex min-w-0 items-center gap-2.5 px-2">
          <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-[#2457D6] text-xs font-bold text-white shadow-xs">
            <Compass className="size-4" aria-hidden="true" />
          </span>
          <span className="min-w-0 group-data-[collapsible=icon]:hidden">
            <strong className="block truncate text-[15px] font-bold leading-tight tracking-tight text-[#17233B]">North Start</strong>
            <span className="block truncate text-[11px] font-normal text-muted-foreground" title={workspaceName}>{workspaceName}</span>
          </span>
        </Link>
      </SidebarHeader>
      <SidebarContent className="px-1 py-1">
        <nav aria-label="Primary navigation · Điều hướng chính" className="flex flex-col gap-0.5">
          {groups.map(group => (
            <SidebarGroup key={group.key} className="px-1.5 py-1">
              <SidebarGroupLabel className="h-6 px-2 text-[10px] font-semibold tracking-wider text-muted-foreground/80 uppercase">
                {group.label}
              </SidebarGroupLabel>
              <SidebarGroupContent>
                <SidebarMenu className="gap-0.5">
                  {group.items.map(item => {
                    const Icon = NAV_ICONS[item.icon];
                    const active = matchesNavPath(pathname, item.to);
                    const disabledInStable = commercialStable && (item.to === '/ai-center' || item.to === '/automation');
                    const navTooltip = disabledInStable
                      ? `${item.label} (đang tắt trong chế độ Commercial Stable)`
                      : item.label;
                    return (
                      <SidebarMenuItem key={item.to}>
                        <SidebarMenuButton
                          className={`h-8 rounded-lg px-2.5 text-[13px] font-medium data-[active=true]:bg-[#EEF4FF] data-[active=true]:font-semibold data-[active=true]:text-[#2457D6]${disabledInStable ? ' text-muted-foreground opacity-75' : ''}`}
                          isActive={active}
                          tooltip={navTooltip}
                          render={
                            <Link
                              to={item.to}
                              aria-current={active ? 'page' : undefined}
                              aria-description={disabledInStable ? 'Tắt trong chế độ Commercial Stable' : undefined}
                              data-commercial-stable-disabled={disabledInStable ? 'true' : undefined}
                              onClick={() => setOpenMobile(false)}
                            />
                          }
                        >
                          <Icon className="size-4 shrink-0" aria-hidden="true" />
                          <span className="truncate">{item.shortLabel ?? item.label}</span>
                          {disabledInStable && (
                            <span
                              data-testid={`nav-disabled-badge-${item.icon}`}
                              className="ml-auto rounded border border-slate-300 bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 group-data-[collapsible=icon]:hidden"
                            >
                              Tắt
                            </span>
                          )}
                        </SidebarMenuButton>
                      </SidebarMenuItem>
                    );
                  })}
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
          ))}
        </nav>
      </SidebarContent>
    </Sidebar>
  );
}

function AccountIdentityMenu({
  pending,
  onAction,
}: {
  readonly pending: boolean;
  readonly onAction: (action: 'refresh' | 'logout') => void;
}) {
  const { session } = useSession();
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const displayName = subjectLabel(session);
  const roleLabelText = formatRoleLabel(session.context?.role);
  const workspaceName = workspaceDisplayLabel(session);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  return (
    <div ref={containerRef} className="relative shrink-0">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Tài khoản và không gian làm việc"
        data-testid="account-menu-trigger"
        onClick={() => setOpen(prev => !prev)}
        className="flex max-w-80 items-center gap-2.5 rounded-lg border border-border bg-card px-2.5 py-1.5 text-left transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span
          aria-hidden="true"
          className="grid size-7 shrink-0 place-items-center rounded-full bg-[#EEF4FF] text-xs font-semibold text-[#2457D6]"
        >
          {initialsOf(displayName)}
        </span>
        <span className="hidden min-w-0 sm:block">
          <span className="block truncate text-xs font-semibold text-foreground">{displayName}</span>
          <span className="block truncate text-[11px] text-muted-foreground" title={`${workspaceName} · ${roleLabelText}`}>
            {workspaceName} · {roleLabelText}
          </span>
        </span>
        <ChevronDown
          aria-hidden="true"
          className={`size-3.5 shrink-0 text-muted-foreground transition-transform ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {open && (
        <div
          role="menu"
          aria-label="Menu tài khoản"
          data-testid="account-menu-popover"
          className="absolute right-0 z-40 mt-2 w-72 max-w-[calc(100vw-2rem)] rounded-xl border border-border bg-card p-3 shadow-lg"
        >
          <div className="space-y-2 border-b border-border/70 pb-3">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-foreground" data-testid="account-menu-display-name">
                  {displayName}
                </p>
                <p
                  className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground"
                  data-testid="account-menu-workspace-name"
                >
                  <Building2 className="size-3.5 shrink-0" aria-hidden="true" />
                  <span className="truncate">{workspaceName}</span>
                </p>
              </div>
              <StatusChip label={roleLabelText} tone={roleTone(session.context?.role)} />
            </div>
          </div>

          <div className="mt-2 flex flex-col gap-1">
            {session.loginAvailable && (
              <a
                href={buildLoginHref('')}
                role="menuitem"
                className="flex items-center gap-2 rounded-md px-2.5 py-2 text-xs font-medium text-foreground hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <Building2 className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                Chuyển không gian làm việc
              </a>
            )}
            <Link
              to="/settings"
              role="menuitem"
              onClick={() => setOpen(false)}
              className="flex items-center gap-2 rounded-md px-2.5 py-2 text-xs font-medium text-foreground transition-colors hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Settings className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
              <span>Cài đặt</span>
            </Link>
            <button
              type="button"
              role="menuitem"
              disabled={pending}
              onClick={() => {
                setOpen(false);
                onAction('refresh');
              }}
              className="flex items-center gap-2 rounded-md px-2.5 py-2 text-left text-xs font-medium text-foreground transition-colors hover:bg-muted/60 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <RefreshCw className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
              <span>Làm mới phiên</span>
            </button>
            <button
              type="button"
              role="menuitem"
              disabled={pending}
              onClick={() => {
                setOpen(false);
                onAction('logout');
              }}
              className="flex items-center gap-2 rounded-md px-2.5 py-2 text-left text-xs font-medium text-rose-700 transition-colors hover:bg-rose-50 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <LogOut className="size-3.5 shrink-0" aria-hidden="true" />
              <span>Đăng xuất</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export function Layout({ children }: { children?: ReactNode }) {
  const { session } = useSession();
  const { pathname } = useLocation();
  const { pending, error, run } = useSessionActions();
  const title = resolveNavPageTitle(pathname);
  const commercialStable = isCommercialStable(session);

  return (
    <SidebarProvider className="overflow-x-hidden">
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
      <div className="ml-auto flex h-svh w-full min-w-0 flex-col overflow-x-hidden peer-data-[state=expanded]:md:w-[calc(100%-var(--sidebar-width))] peer-data-[state=collapsed]:md:w-[calc(100%-var(--sidebar-width-icon)-1rem)]">
        <header className="flex h-14 min-w-0 shrink-0 items-center gap-3 border-b border-border bg-card px-page">
          <SidebarTrigger aria-label="Bật hoặc tắt điều hướng" />
          <p className="min-w-0 flex-1 truncate text-sm font-semibold text-[#17233B]">{title}</p>
          <QuickCommandPalette />
          {(session.syntheticOnly || session.runtime?.dataClassification === 'synthetic') && (
            <Badge variant="outline" className="hidden shrink-0 border-amber-200 bg-amber-50/70 text-[11px] font-medium text-amber-900 sm:inline-flex">
              Không gian minh họa
            </Badge>
          )}
          {commercialStable ? (
            <Badge
              variant="outline"
              data-testid="commercial-stable-badge"
              title="Chế độ Commercial Stable đang bật: AI Copilot, AI Workforce và Tự động hóa đã được tắt ở máy chủ."
              className="inline-flex shrink-0 border-slate-300 bg-slate-100/80 text-[11px] font-medium text-slate-700"
            >
              Commercial Stable
            </Badge>
          ) : (
            <UniversalCopilotTrigger />
          )}
          <AccountIdentityMenu pending={pending} onAction={action => void run(action)} />
        </header>
        <div aria-live="polite" aria-atomic="true" className="sr-only">
          {pending ? 'Đang cập nhật phiên làm việc…' : ''}
        </div>
        {error && (
          <p role="alert" aria-live="assertive" className="border-b bg-red-50 px-page py-3 text-sm text-red-800">
            {error}
          </p>
        )}
        <main
          id="main-content"
          tabIndex={-1}
          aria-label="Workspace content"
          className="min-w-0 flex-1 overflow-x-hidden overflow-y-auto p-page focus:outline-none"
        >
          <Suspense
            fallback={
              <p role="status" aria-live="polite" className="py-8 text-sm text-muted-foreground">
                Đang tải không gian làm việc…
              </p>
            }
          >
            {children}
          </Suspense>
        </main>
      </div>
    </SidebarProvider>
  );
}
