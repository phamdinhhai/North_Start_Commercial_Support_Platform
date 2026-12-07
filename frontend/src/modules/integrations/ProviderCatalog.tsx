import { useState } from 'react';
import { ArrowRight, Plug } from 'lucide-react';
import { Badge } from '@/components/ui/badge';

const providers = [
  { id: 'meta', name: 'Meta', scope: 'Báo cáo quảng cáo, biểu mẫu khách tiềm năng và hội thoại Trang', requirements: 'Ứng dụng Meta và quyền trên tài khoản quảng cáo hoặc Trang cần kết nối. Một số quyền yêu cầu Meta xét duyệt.' },
  { id: 'google-ads', name: 'Google Ads', scope: 'Tài khoản quảng cáo và báo cáo chiến dịch', requirements: 'Ứng dụng OAuth, mã nhà phát triển Google Ads và quyền đọc trên tài khoản quảng cáo.' },
  { id: 'tiktok', name: 'TikTok Ads', scope: 'Tài khoản nhà quảng cáo và báo cáo chiến dịch', requirements: 'Ứng dụng TikTok Business được cấp quyền báo cáo và tài khoản nhà quảng cáo đã cấp quyền.' },
  { id: 'pancake', name: 'Pancake', scope: 'Hội thoại, đơn hàng và danh mục sản phẩm', requirements: 'Quyền trên Trang hoặc cửa hàng Pancake và phương thức tích hợp được Pancake hỗ trợ.' },
  { id: 'zalo-oa', name: 'Zalo OA', scope: 'Tài khoản Official Account và hội thoại', requirements: 'Ứng dụng Zalo, quyền quản trị OA và quyền tương ứng với tính năng cần dùng.' },
  { id: 'zalo-personal', name: 'Zalo cá nhân', scope: 'Hội thoại thuộc tài khoản được cấp quyền', requirements: 'Cần phương thức kết nối được phê duyệt và quy trình bảo vệ phiên tài khoản.' },
  { id: 'hubspot', name: 'HubSpot', scope: 'Danh bạ và cơ hội kinh doanh', requirements: 'Ứng dụng HubSpot có quyền đọc và người có quyền cài đặt ứng dụng vào tài khoản cần kết nối.' },
] as const;

export function ProviderCatalog() {
  const [selected, setSelected] = useState<string>();

  return (
    <section aria-labelledby="provider-catalog-title" className="mb-7">
      <h2 id="provider-catalog-title" className="mb-3 text-base font-semibold">Nền tảng</h2>
      <ul className="grid items-start gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {providers.map(provider => (
          <li key={provider.id}>
            <button type="button" aria-pressed={selected === provider.id}
              aria-controls={selected === provider.id ? 'selected-provider-detail' : undefined}
              onClick={() => setSelected(current => current === provider.id ? undefined : provider.id)}
              className="flex w-full items-start gap-3 rounded-xl border bg-card p-4 text-left shadow-panel hover:border-primary aria-pressed:border-primary aria-pressed:bg-accent">
              <Plug aria-hidden="true" className="mt-1 size-4 shrink-0 text-primary" />
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold">{provider.name}</span>
                <span className="mt-1 block text-sm leading-5 text-muted-foreground">{provider.scope}</span>
              </span>
              <ArrowRight aria-hidden="true" className="mt-1 size-4 shrink-0 text-muted-foreground" />
            </button>
            {selected === provider.id && <section id="selected-provider-detail"
              aria-labelledby="selected-provider-title" aria-live="polite"
              className="mt-2 rounded-xl border bg-card p-4 shadow-panel">
              <div className="flex flex-wrap items-center gap-3">
                <h3 id="selected-provider-title" className="font-semibold">{provider.name}</h3>
                <Badge variant="outline">Chưa xác minh kết nối trực tiếp</Badge>
              </div>
              <p className="mt-3 text-sm text-muted-foreground">Kết nối trực tiếp chưa khả dụng trong môi trường này.</p>
              <p className="mt-2 text-sm"><span className="font-medium">Yêu cầu kết nối.</span> {provider.requirements}</p>
            </section>}
          </li>
        ))}
      </ul>
    </section>
  );
}
