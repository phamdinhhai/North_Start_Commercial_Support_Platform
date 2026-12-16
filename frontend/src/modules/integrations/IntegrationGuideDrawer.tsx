import { BookOpen, CheckCircle2, ExternalLink, HelpCircle, MapPin, RefreshCw, ShieldCheck } from 'lucide-react';
import { PlatformLogo } from '@/components/PlatformLogo';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';

interface ConnectionModeSummary {
  readonly title: string;
  readonly examples: string;
  readonly description: string;
}

const CONNECTION_MODES: readonly ConnectionModeSummary[] = [
  {
    title: 'OAuth 1 chạm (Không cần tạo App)',
    examples: 'TikTok Ads MCP',
    description: 'Nhấn Tiếp tục với TikTok để đăng nhập và cấp quyền chỉ đọc trực tiếp mà không cần đăng ký ứng dụng thủ công.',
  },
  {
    title: 'Token trực tiếp không cần tạo App',
    examples: 'Meta Ads MCP / System User Token, Pancake Page Token',
    description: 'Lấy mã truy cập chỉ đọc trên trang quản trị nền tảng và dán trực tiếp vào North Start — không cần tạo ứng dụng OAuth.',
  },
  {
    title: 'OAuth cần App doanh nghiệp',
    examples: 'Google Ads OAuth, Meta OAuth / Lead Forms, Zalo OA',
    description: 'Quản trị viên lưu Client ID, Client Secret và URL gọi lại cố định một lần cho không gian làm việc trước khi đăng nhập.',
  },
  {
    title: 'Self-hosted Sidecar do hạ tầng vận hành',
    examples: 'Google Ads MCP',
    description: 'Chỉ dùng khi đội hạ tầng đã triển khai dịch vụ Google Ads MCP nội bộ; nếu chưa, hệ thống tự động ưu tiên Google Ads OAuth.',
  },
];

interface GuideSection {
  readonly id: string;
  readonly title: string;
  readonly logo: string;
  readonly destination: string;
  readonly summary: string;
  readonly steps: readonly string[];
  readonly docsUrl: string;
  readonly docsLabel: string;
}

const GUIDE_SECTIONS: readonly GuideSection[] = [
  {
    id: 'meta',
    title: 'Meta Ads & Meta Lead Forms',
    logo: 'meta-ads-mcp',
    destination: 'Quảng cáo & Chiến dịch (/ads) · Khách tiềm năng (/leads)',
    summary: 'Ưu tiên Meta Ads MCP + Employee System User Token (không cần tạo Meta App). Có thể chuyển sang Meta OAuth cho Lead Forms hoặc quy trình có sẵn App.',
    steps: [
      'Với Meta Ads (khuyến nghị): tạo Employee System User Token có quyền ads_read trong Meta Business Settings rồi dán vào bước 1.',
      'Nhấn Kiểm tra & Tải nguồn dữ liệu để chọn Tài khoản quảng cáo (act_...) và bắt đầu đồng bộ.',
      'Với Meta Lead Forms hoặc Meta OAuth: lưu App ID, App Secret và URL gọi lại cố định một lần rồi nhấn Tiếp tục với Meta.',
    ],
    docsUrl: 'https://developers.facebook.com/docs/marketing-apis/overview/authentication',
    docsLabel: 'Mở tài liệu Meta Developers',
  },
  {
    id: 'tiktok',
    title: 'TikTok Ads',
    logo: 'tiktok-ads-mcp',
    destination: 'Quảng cáo & Chiến dịch (/ads)',
    summary: 'OAuth 1 chạm qua TikTok Business MCP (chế độ Layered mặc định hoặc Flat đầy đủ) — kết nối ngay mà không cần tự tạo ứng dụng.',
    steps: [
      'Chọn TikTok Ads và nhấn Tiếp tục với TikTok.',
      'Đăng nhập tài khoản TikTok for Business để xác nhận quyền đọc báo cáo chiến dịch.',
      'Chọn Advertiser cần theo dõi; nếu cần có thể mở Cách kết nối khác để dùng Bearer Token hoặc TikTok OAuth App.',
    ],
    docsUrl: 'https://business-api.tiktok.com/portal/docs',
    docsLabel: 'Mở tài liệu TikTok Ads',
  },
  {
    id: 'google-ads',
    title: 'Google Ads',
    logo: 'google-ads-oauth',
    destination: 'Quảng cáo & Chiến dịch (/ads)',
    summary: 'Tự động dùng Google Ads OAuth (cần OAuth Client của Google Cloud Project; từ 09/2026 không còn bắt buộc Developer Token) khi hạ tầng chưa bật Self-hosted Google Ads MCP Sidecar.',
    steps: [
      'Lưu Client ID và Client Secret từ Google Cloud Console (hỗ trợ URL gọi lại 127.0.0.1 khi kiểm thử; không cần Developer Token).',
      'Nhấn Tiếp tục với Google Ads, chọn tài khoản Customer ID (10 chữ số) hoặc MCC và bắt đầu đồng bộ.',
      'Hoặc chọn Service Account (không cần App OAuth) hay Google Ads MCP khi đội hạ tầng đã triển khai URL HTTPS sidecar nội bộ.',
    ],
    docsUrl: 'https://developers.google.com/google-ads/api/docs/oauth/overview',
    docsLabel: 'Mở tài liệu Google Ads API',
  },
  {
    id: 'pancake',
    title: 'Pancake Chat & Pancake POS',
    logo: 'pancake-page-token-api',
    destination: 'Hộp thư đa kênh (/inbox) · Khách hàng 360 (/customers)',
    summary: 'Token trực tiếp không cần tạo ứng dụng OAuth. Hỗ trợ thêm Pancake Remote MCP (mcp.pancake.biz/mcp) trong Cách kết nối khác.',
    steps: [
      'Lấy mã truy cập Trang (Page Access Token) cho Pancake Chat hoặc API Key cửa hàng cho Pancake POS tại trang quản trị Pancake.',
      'Dán mã truy cập vào bước 1, chọn Trang từ danh sách khám phá hoặc nhập mã Trang / Shop ID.',
      'Nhấn Kiểm tra kết nối để xác minh quyền chỉ đọc và bắt đầu đồng bộ vào Hộp thư đa kênh hoặc Khách hàng 360.',
    ],
    docsUrl: 'https://developer.pancake.biz/',
    docsLabel: 'Mở tài liệu Pancake Developers',
  },
  {
    id: 'zalo-oa',
    title: 'Zalo OA & Các nền tảng khác',
    logo: 'zalo-oa-oauth',
    destination: 'Hộp thư đa kênh (/inbox) · Khách tiềm năng (/leads)',
    summary: 'Hỗ trợ Zalo Official Account doanh nghiệp; Zalo cá nhân chỉ áp dụng qua ứng dụng cục bộ được phê duyệt riêng.',
    steps: [
      'Với Zalo OA: xác thực doanh nghiệp trên Zalo Developers, lưu ứng dụng OAuth và cấp quyền đọc hội thoại.',
      'Với HubSpot CRM: chỉ dùng khi doanh nghiệp có nhu cầu di trú hoặc đối chiếu dữ liệu CRM ngoài.',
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
            Phân biệt 4 mô hình kết nối, nơi dữ liệu hiển thị và cách kết nối lại hoặc thu hồi quyền an toàn.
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

          <div className="space-y-2 rounded-lg border bg-card p-3.5" data-testid="guide-connection-modes">
            <h3 className="text-sm font-semibold text-foreground">4 mô hình kết nối</h3>
            <ul className="space-y-2">
              {CONNECTION_MODES.map((mode) => (
                <li key={mode.title} className="rounded-md bg-muted/35 p-2.5">
                  <p className="font-semibold text-foreground">{mode.title}</p>
                  <p className="text-[11px] font-medium text-primary">{mode.examples}</p>
                  <p className="mt-0.5 leading-5 text-muted-foreground">{mode.description}</p>
                </li>
              ))}
            </ul>
          </div>

          <div className="space-y-3">
            {orderedSections.map((section) => (
              <div key={section.id} className="rounded-lg border bg-card p-3.5">
                <div className="flex items-center gap-2">
                  <PlatformLogo platform={section.logo} size="sm" framed />
                  <h3 className="text-sm font-semibold text-foreground">{section.title}</h3>
                </div>
                <p className="mt-1.5 flex items-center gap-1 text-[11px] font-medium text-primary">
                  <MapPin className="size-3 shrink-0" aria-hidden="true" />
                  <span>Dữ liệu hiển thị tại: {section.destination}</span>
                </p>
                <p className="mt-1.5 leading-5 text-muted-foreground">{section.summary}</p>
                <ol className="mt-2 list-decimal space-y-1.5 pl-4 text-foreground/90">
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

          <div className="space-y-1.5 rounded-lg border bg-muted/30 p-3 text-muted-foreground" data-testid="guide-reconnect-revoke">
            <p className="flex items-center gap-1.5 font-semibold text-foreground">
              <RefreshCw className="size-3.5 text-primary" aria-hidden="true" />
              Kết nối lại &amp; Thu hồi quyền
            </p>
            <p className="leading-5">
              Vào <strong className="text-foreground">Kết nối của tôi → Quản lý</strong> để nhấn <strong className="text-foreground">Kết nối lại</strong> khi token hết hạn hoặc chọn <strong className="text-foreground">Thu hồi</strong> để dừng đồng bộ mới (lịch sử CRM, Quảng cáo &amp; Chiến dịch và Hộp thư đa kênh vẫn được giữ nguyên). Sau đó thu hồi token tương ứng trên cổng quản trị nhà cung cấp.
            </p>
            <p className="flex items-center gap-1.5 pt-1 font-medium text-foreground">
              <CheckCircle2 className="size-3.5 text-primary" aria-hidden="true" />
              Tài liệu đầy đủ:{' '}
              <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11px] text-foreground">
                docs/guides/integration-connection-guide.md
              </code>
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
