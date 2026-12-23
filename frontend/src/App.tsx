/** Atomic CRM root adaptation: injected North Start providers; no Supabase or persisted cache. */
import {Suspense,lazy,useEffect,useMemo,useState} from 'react';
import {CoreAdminContext,CoreAdminUI,CustomRoutes,Resource,memoryStore} from 'ra-core';
import {QueryClient} from '@tanstack/react-query';
import {ErrorBoundary,type FallbackProps} from 'react-error-boundary';
import {Navigate,Route} from 'react-router';
import {SessionProvider,useSession,NorthStartDataProvider,NorthStartAuthProvider,NorthStartPermissionProvider} from '@/providers/north-start';
import {i18nProvider} from '@/lib/i18nProvider';
import {Layout} from '@/app/Layout';
import {LoginPage} from '@/app/LoginPage';
import {Overview} from '@/modules/dashboard/Overview';
import {PermissionRecoveryNotice} from '@/design-system/components';

const LeadList = lazy(() => import('@/modules/crm/LeadList').then(module => ({ default: module.LeadList })));
const LeadCreate = lazy(() => import('@/modules/crm/LeadCreate').then(module => ({ default: module.LeadCreate })));
const LeadDetail = lazy(() => import('@/modules/crm/LeadDetail').then(module => ({ default: module.LeadDetail })));
const CustomerDirectoryPage = lazy(() => import('@/modules/crm/CustomerDirectoryPage').then(module => ({ default: module.CustomerDirectoryPage })));
const EducationPipelinePage = lazy(() => import('@/modules/crm/EducationPipelinePage').then(module => ({ default: module.EducationPipelinePage })));
const ProductCatalogPage = lazy(() => import('@/modules/crm/ProductCatalogPage').then(module => ({ default: module.ProductCatalogPage })));
const TasksPage = lazy(() => import('@/modules/tasks/TasksPage').then(module => ({ default: module.TasksPage })));
const IntegrationsPage = lazy(() => import('@/modules/integrations/IntegrationsPage').then(module => ({ default: module.IntegrationsPage })));
const ReportsPage = lazy(() => import('@/modules/settings/ReportsPage').then(module => ({ default: module.ReportsPage })));
const SettingsPage = lazy(() => import('@/modules/settings/SettingsPage').then(module => ({ default: module.SettingsPage })));
const InboxPage = lazy(() => import('@/modules/inbox/InboxPage'));
const AdsPage = lazy(() => import('@/modules/ads/AdsPage'));
const KnowledgePage = lazy(() => import('@/modules/knowledge/KnowledgePage').then(module => ({ default: module.KnowledgePage })));
const AiCenterPage = lazy(() => import('@/modules/assist/AiCenterPage').then(module => ({ default: module.AiCenterPage })));
const OperationsCenterPage = lazy(() => import('@/modules/operations/OperationsCenterPage').then(module => ({ default: module.OperationsCenterPage })));
const RevenueIntelligencePage = lazy(() => import('@/modules/revenue/RevenueIntelligencePage').then(module => ({ default: module.RevenueIntelligencePage })));
const InviteAcceptPage = lazy(() => import('@/modules/settings/InviteAcceptPage').then(module => ({ default: module.InviteAcceptPage })));
const CreateEnterprisePage = lazy(() => import('@/modules/settings/CreateEnterprisePage').then(module => ({ default: module.CreateEnterprisePage })));

const isInviteAcceptHash = (hash: string) => /^#\/invite\/accept(?:[?/]|$)/.test(hash);

const RouteFallback = (
  <div role="status" aria-live="polite" className="grid min-h-[40vh] place-items-center text-sm text-muted-foreground">
    Đang tải không gian làm việc…
  </div>
);

function AppErrorFallback({ error, resetErrorBoundary }: FallbackProps) {
  const detail = error instanceof Error ? error.message : 'Lỗi hiển thị không xác định';
  return (
    <div role="alert" className="mx-auto my-12 max-w-lg rounded-xl border border-red-200 bg-white p-6 text-center shadow-sm">
      <h2 className="text-base font-semibold text-foreground">Đã xảy ra lỗi hiển thị màn hình</h2>
      <p className="mt-2 text-xs text-muted-foreground">
        Dữ liệu phiên làm việc vẫn được giữ an toàn. Vui lòng thử tải lại khung này hoặc làm mới trình duyệt.
      </p>
      <p className="mt-2 truncate rounded bg-muted px-2 py-1 font-mono text-[11px] text-muted-foreground">{detail}</p>
      <div className="mt-4 flex justify-center gap-2">
        <button
          type="button"
          onClick={resetErrorBoundary}
          className="rounded-lg bg-primary px-3.5 py-1.5 text-xs font-medium text-primary-foreground hover:opacity-90"
        >
          Thử lại
        </button>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="rounded-lg border border-border bg-white px-3.5 py-1.5 text-xs font-medium text-foreground hover:bg-muted"
        >
          Tải lại trang
        </button>
      </div>
    </div>
  );
}

function Workspace() {
  const { session, generation } = useSession();
  const [hash, setHash] = useState(() => (typeof window !== 'undefined' ? window.location.hash : ''));
  useEffect(() => {
    const onHash = () => setHash(window.location.hash);
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  if (isInviteAcceptHash(hash)) {
    return <Suspense fallback={RouteFallback}><InviteAcceptPage /></Suspense>;
  }
  if (session.authenticated && session.hasMembership === false) {
    return <Suspense fallback={RouteFallback}><CreateEnterprisePage /></Suspense>;
  }
  return session.authenticated ? <WorkspaceAdmin key={generation} /> : <LoginPage />;
}
function WorkspaceAdmin() {
  const { session } = useSession();
  const queryClient = useMemo(() => new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false, staleTime: 30_000, gcTime: 5 * 60_000 }, mutations: { retry: false } },
  }), []);
  const store = useMemo(() => memoryStore(), []);
  useEffect(() => () => { void queryClient.cancelQueries(); queryClient.clear(); }, [queryClient]);
  return <CoreAdminContext dataProvider={NorthStartDataProvider} authProvider={NorthStartAuthProvider}
    queryClient={queryClient} store={store} i18nProvider={i18nProvider}>
    <Suspense fallback={RouteFallback}>
      <CoreAdminUI layout={Layout} dashboard={Overview} disableTelemetry loginPage={LoginPage}>
        <Resource name="leads" options={{ label: 'Khách tiềm năng' }} list={LeadList} show={LeadDetail}
          create={NorthStartPermissionProvider.canIntake(session) ? LeadCreate : undefined} />
        <CustomRoutes>
          <Route
            path="/access-denied"
            element={
              <div className="py-10">
                <PermissionRecoveryNotice
                  title="Bạn không có quyền truy cập mục này"
                  description="Vai trò hiện tại không bao gồm quyền mở trang này. Hãy quay về Tổng quan hoặc chọn mục được cấp phép trong thanh điều hướng."
                  recoveryTo="/"
                  recoveryLabel="Quay về Tổng quan"
                />
              </div>
            }
          />
          <Route path="/inbox" element={<InboxPage />} />
          <Route path="/customers" element={<CustomerDirectoryPage />} />
          <Route path="/pipeline" element={<EducationPipelinePage />} />
          <Route path="/products" element={<ProductCatalogPage />} />
          <Route path="/tasks" element={<TasksPage />} />
          <Route path="/ads" element={<AdsPage />} />
          <Route path="/knowledge" element={<KnowledgePage />} />
          <Route path="/ai-center" element={<AiCenterPage />} />
          <Route path="/operations" element={<OperationsCenterPage />} />
          <Route path="/intelligence" element={<RevenueIntelligencePage />} />
          <Route path="/integrations" element={<IntegrationsPage />} />
          <Route path="/reports" element={<ReportsPage />} />
          <Route path="/settings" element={<SettingsPage />} />
          {/* PDX-01 canonical route aliases preserving legacy routes */}
          <Route path="/home" element={<Navigate to="/" replace />} />
          <Route path="/sales" element={<Navigate to="/pipeline" replace />} />
          <Route path="/marketing" element={<Navigate to="/ads" replace />} />
          <Route path="/work" element={<Navigate to="/tasks" replace />} />
          <Route path="/analytics" element={<Navigate to="/reports" replace />} />
          <Route path="/ai" element={<Navigate to="/ai-center" replace />} />
          <Route path="/automation" element={<Navigate to="/operations" replace />} />
          <Route path="/admin" element={<Navigate to="/settings" replace />} />
        </CustomRoutes>
      </CoreAdminUI>
    </Suspense>
  </CoreAdminContext>;
}
export default function App() {
  return <ErrorBoundary FallbackComponent={AppErrorFallback}>
    <SessionProvider>
      {document.documentElement.dataset.aiLab === 'true' && (
        <aside aria-label="Môi trường thử nghiệm" className="fixed right-3 bottom-2 z-40 rounded-md border bg-background px-3 py-1 text-xs shadow-sm">
          AI Intelligence Lab · Dữ liệu giả lập · Mô hình ngoài đã tắt
        </aside>
      )}
      <ErrorBoundary FallbackComponent={AppErrorFallback}>
        <Workspace />
      </ErrorBoundary>
    </SessionProvider>
  </ErrorBoundary>;
}
