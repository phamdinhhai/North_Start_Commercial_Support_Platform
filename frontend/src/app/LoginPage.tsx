import { ArrowUpRight, Compass, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useSession } from '@/providers/north-start';
import { useSessionActions } from './useSessionActions';

export function LoginPage() {
  const { session } = useSession();
  const { pending, error, run } = useSessionActions();
  return (
    <main className="grid min-h-svh place-items-center p-page">
      <section aria-labelledby="sign-in-title" className="w-full max-w-md rounded-xl border bg-card p-6 shadow-panel sm:p-10">
        <div className="mb-7 flex items-center gap-3 font-semibold">
          <span className="grid size-10 place-items-center rounded-lg bg-primary text-primary-foreground"><Compass /></span>
          North Start
        </div>
        <h1 id="sign-in-title" className="text-2xl font-semibold tracking-tight">Đăng nhập</h1>
        {session.syntheticOnly && <p className="mt-2 text-sm text-muted-foreground">Môi trường cách ly · Dữ liệu giả lập</p>}
        {session.loginAvailable ? <>
          <p className="mt-3 text-sm leading-6 text-muted-foreground">Xác thực bằng tài khoản được cấp quyền. Trang xác thực mở trong thẻ mới.</p>
          <Button className="mt-6 w-full" size="lg" onClick={() => window.open('/v1/auth/login', '_blank', 'noopener')}>
            Đăng nhập bằng North Start <ArrowUpRight />
          </Button>
        </> : <p role="status" className="mt-3 text-sm text-muted-foreground">Đăng nhập hiện không khả dụng. Hãy kiểm tra lại hoặc liên hệ quản trị viên.</p>}
        <Button className="mt-3 w-full" variant="outline" disabled={pending} onClick={() => void run('refresh')}>
          {pending ? 'Đang kiểm tra phiên…' : session.loginAvailable ? 'Tôi đã đăng nhập — mở workspace' : 'Kiểm tra lại'} <RefreshCw />
        </Button>
        {error && <p role="alert" className="mt-3 text-sm text-destructive">{error}</p>}
      </section>
    </main>
  );
}
