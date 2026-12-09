import { Compass, RefreshCw } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import type { DiscoveredPancakePage } from '@/api/crm-types';

export function PancakePageDiscoveryPanel({
  mcp = false,
  pages,
  selectedPageId,
  discovering,
  hasToken,
  disabled,
  error,
  onDiscover,
  onSelectPage,
}: {
  readonly mcp?: boolean;
  readonly pages: readonly DiscoveredPancakePage[];
  readonly selectedPageId: string;
  readonly discovering: boolean;
  readonly hasToken: boolean;
  readonly disabled: boolean;
  readonly error: string;
  readonly onDiscover: () => void;
  readonly onSelectPage: (page: DiscoveredPancakePage) => void;
}) {
  return (
    <div className="max-w-xl space-y-2.5 rounded-lg border bg-muted/20 p-3.5 text-xs" data-testid="pancake-page-discovery">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 font-semibold text-foreground">
          <Compass className="size-4 text-primary" aria-hidden="true" />
          {mcp ? 'Khám phá Trang qua Pancake MCP' : 'Khám phá Trang tự động (Pancake Account Token)'}
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={disabled || discovering || !hasToken}
          onClick={onDiscover}
          data-testid="pancake-discover-pages-btn"
        >
          <RefreshCw className={`mr-1.5 size-3.5 ${discovering ? 'animate-spin' : ''}`} aria-hidden="true" />
          {discovering ? 'Đang khám phá…' : mcp ? 'Khám phá Trang qua MCP' : 'Khám phá danh sách Trang từ Account Token'}
        </Button>
      </div>
      <p className="text-muted-foreground">
        {mcp ? 'Nhập URL và token MCP, sau đó chọn Trang để điền Page ID.' : 'Nhập Account / Page Access Token ở trên rồi nhấn nút để đọc danh sách Trang chỉ đọc và tự điền Page ID. Token và danh sách tạm sẽ tự xóa khi gửi hoặc đóng.'}
      </p>
      {error && (
        <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-2.5 py-2 text-red-800">
          {error}
        </p>
      )}
      {pages.length > 0 && (
        <ul className="space-y-1.5" data-testid="pancake-discovered-pages">
          {pages.map(page => {
            const active = selectedPageId.trim() === page.pageId;
            return (
              <li key={page.pageId}>
                <button
                  type="button"
                  onClick={() => onSelectPage(page)}
                  className={`flex w-full flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2 text-left transition ${
                    active ? 'border-primary bg-primary/10 font-semibold' : 'bg-background hover:border-primary/60'
                  }`}
                  data-testid={`pancake-discovered-page-${page.pageId}`}
                >
                  <span>
                    {page.name} · {page.platform ?? 'pancake'} · <span className="font-mono">{page.pageId}</span>
                  </span>
                  <Badge variant={active ? 'default' : 'outline'}>
                    {active ? 'Đã chọn' : 'Chọn Page ID'}
                  </Badge>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
