import { BookOpen, CheckCircle2, ExternalLink, HelpCircle, ShieldCheck } from 'lucide-react';
import { PlatformLogo } from '@/components/PlatformLogo';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';

interface GuideSection {
  readonly id: string;
  readonly title: string;
  readonly logo: string;
  readonly summary: string;
  readonly steps: readonly string[];
  readonly docsUrl: string;
  readonly docsLabel: string;
}

const GUIDE_SECTIONS: readonly GuideSection[] = [
  {
    id: 'meta',
    title: 'Meta Ads & Meta Lead Forms',
    logo: 'meta-ads-oauth',
    summary: 'Cần tài khoản Meta Business Manager có quyền đọc Tài khoản quảng cáo hoặc Trang.',
    steps: [
      'Sao chép URL gọi lại cố định từ mục thiết lập và dán vào Meta App của doanh nghiệp.',
      'Nhập App ID và App Secret một lần trong bước 1 (hoặc mục Quản lý ứng dụng OAuth).',
      'Nhấn Tiếp tục với Meta, chọn Tài khoản quảng cáo hoặc Trang cần đồng bộ.',
    ],
    docsUrl: 'https://developers.facebook.com/docs/marketing-apis/overview/authentication',
    docsLabel: 'Mở tài liệu Meta Developers',
  },
  {
    id: 'tiktok',
    title: 'TikTok Ads',
    logo: 'tiktok-ads-mcp',
    summary: 'Kết nối trực tiếp tài khoản TikTok for Business mà không cần tự tạo ứng dụng.',
    steps: [
      'Chọn TikTok Ads và nhấn Kết nối TikTok Ads.',
      'Đăng nhập tài khoản TikTok for Business để xác nhận quyền đọc báo cáo chiến dịch.',
      'Chọn Advertiser cần theo dõi và bắt đầu đồng bộ.',
    ],
    docsUrl: 'https://business-api.tiktok.com/portal/docs',
    docsLabel: 'Mở tài liệu TikTok Ads',
  },
  {
    id: 'google-ads',
    title: 'Google Ads',
    logo: 'google-ads-oauth',
    summary: 'Cần tài khoản Google Ads (10 chữ số) hoặc MCC cùng Google Ads Developer Token.',
    steps: [
      'Lưu Client ID, Client Secret và Developer Token trong bước thiết lập ban đầu.',
      'Nhấn Tiếp tục với Google Ads và cấp quyền đọc tài khoản quảng cáo.',
      'Chọn tài khoản cần theo dõi và chạy lượt đồng bộ đầu tiên.',
    ],
    docsUrl: 'https://developers.google.com/google-ads/api/docs/oauth/overview',
    docsLabel: 'Mở tài liệu Google Ads API',
  },
  {
    id: 'pancake',
    title: 'Pancake Chat & Pancake POS',
    logo: 'pancake-page-token-api',
    summary: 'Không cần tạo ứng dụng OAuth — kết nối nhanh bằng mã truy cập chỉ đọc.',
    steps: [
      'Lấy Page Access Token (cho Pancake Chat) hoặc API Key cửa hàng (cho Pancake POS) tại trang quản trị Pancake.',
      'Dán mã truy cập vào bước 1, chọn Trang hoặc nhập Shop ID.',
      'Nhấn Kiểm tra kết nối để xác minh và đồng bộ vào Hộp thư đa kênh hoặc Khách hàng 360.',
    ],
    docsUrl: 'https://developer.pancake.biz/',
    docsLabel: 'Mở tài liệu Pancake Developers',
  },
  {
    id: 'zalo-oa',
    title: 'Zalo OA & Các nền tảng khác',
    logo: 'zalo-oa-oauth',
    summary: 'Hỗ trợ Zalo Official Account doanh nghiệp; Zalo cá nhân chỉ áp dụng qua ứng dụng cục bộ được phê duyệt riêng.',
    steps: [
      'Với Zalo OA: xác thực doanh nghiệp trên Zalo Developers và cấp quyền đọc hội thoại.',
      'Với HubSpot CRM: chỉ cần dùng khi doanh nghiệp có nhu cầu di trú hoặc đối chiếu dữ liệu CRM ngoài.',
    ],
    docsUrl: 'https://developers.zalo.me/docs/official-account',
    docsLabel: 'Mở tài liệu Zalo Developers',
  },
];

export function IntegrationGuideDrawer({
  open,
  onOpenChange,
  focusPlatform,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly focusPlatform?: string;
}) {
  const orderedSections = focusPlatform
    ? [
        ...GUIDE_SECTIONS.filter((s) => focusPlatform.includes(s.id)),
        ...GUIDE_SECTIONS.filter((s) => !focusPlatform.includes(s.id)),
      ]
    : GUIDE_SECTIONS;

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="overflow-y-auto sm:max-w-lg" data-testid="integration-guide-drawer">
        <SheetHeader>
          <SheetTitle className="flex items-center gap-2">
            <BookOpen className="size-4 text-primary" aria-hidden="true" />
            Hướng dẫn kết nối nền tảng
          </SheetTitle>
          <SheetDescription>
            Quy trình chuẩn bị tài khoản, cấp quyền chỉ đọc và xử lý nhanh khi kết nối nguồn dữ liệu vào North Start.
          </SheetDescription>
        </SheetHeader>

        <div className="space-y-4 px-4 pb-6 text-xs">
          <div className="rounded-lg border border-emerald-200/80 bg-emerald-50/60 p-3 text-emerald-950">
            <p className="flex items-center gap-1.5 font-semibold">
              <ShieldCheck className="size-4 shrink-0 text-emerald-700" aria-hidden="true" />
              Cam kết bảo mật &amp; chỉ đọc
            </p>
            <p className="mt-1 leading-5 text-emerald-900/90">
              North Start chỉ đọc dữ liệu được bạn chọn. Hệ thống không tự động gửi tin nhắn, không chỉnh sửa chiến dịch và giữ nguyên lịch sử CRM khi bạn ngắt kết nối.
            </p>
          </div>

          <div className="space-y-3">
            {orderedSections.map((section) => (
              <div key={section.id} className="rounded-lg border bg-card p-3.5">
                <div className="flex items-center gap-2">
                  <PlatformLogo platform={section.logo} size="sm" framed />
                  <h3 className="text-sm font-semibold text-foreground">{section.title}</h3>
                </div>
                <p className="mt-1.5 leading-5 text-muted-foreground">{section.summary}</p>
                <ol className="mt-2 space-y-1.5 pl-4 text-foreground/90 list-decimal">
                  {section.steps.map((step) => (
                    <li key={step} className="leading-5">{step}</li>
                  ))}
                </ol>
                <a
                  href={section.docsUrl}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="mt-2.5 inline-flex items-center gap-1 font-medium text-primary hover:underline"
                >
                  {section.docsLabel}
                  <ExternalLink className="size-3" aria-hidden="true" />
                </a>
              </div>
            ))}
          </div>

          <div className="rounded-lg border bg-muted/30 p-3 text-muted-foreground">
            <p className="flex items-center gap-1.5 font-medium text-foreground">
              <CheckCircle2 className="size-3.5 text-primary" aria-hidden="true" />
              Tài liệu vận hành đầy đủ cho Quản trị viên
            </p>
            <p className="mt-1 leading-5">
              Tham khảo chi tiết cấu hình máy chủ, URL gọi lại và thu hồi quyền tại tài liệu nội bộ{' '}
              <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11px] text-foreground">
                docs/guides/integration-connection-guide.md
              </code>.
            </p>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}

export function IntegrationGuideTrigger({
  label = 'Hướng dẫn kết nối',
  onClick,
  className = '',
}: {
  readonly label?: string;
  readonly onClick: () => void;
  readonly className?: string;
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      onClick={onClick}
      className={`h-auto px-1.5 py-1 text-xs font-normal text-muted-foreground hover:text-foreground ${className}`}
    >
      <HelpCircle className="mr-1 size-3.5" aria-hidden="true" />
      {label}
    </Button>
  );
}
