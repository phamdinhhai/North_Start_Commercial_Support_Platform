import { useEffect, useState } from 'react';
import { CheckSquare, Compass, RefreshCw, Square } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import type { DiscoveredPancakePage } from '@/api/crm-types';
import { northStart } from '@/providers/north-start';
import { formatConnectError, type DirectConnectResult } from './connect-wizard-helpers';

export function PancakePageDiscoveryPanel({
  mcp = false,
  pages,
  selectedPageId,
  discovering,
  hasToken,
  disabled,
  error,
  accountToken = '',
  syntheticBaseUrl = '',
  onDiscover,
  onSelectPage,
  onBulkConnected,
}: {
  readonly mcp?: boolean;
  readonly pages: readonly DiscoveredPancakePage[];
  readonly selectedPageId: string;
  readonly discovering: boolean;
  readonly hasToken: boolean;
  readonly disabled: boolean;
  readonly error: string;
  readonly accountToken?: string;
  readonly syntheticBaseUrl?: string;
  readonly onDiscover: () => void;
  readonly onSelectPage: (page: DiscoveredPancakePage) => void;
  readonly onBulkConnected?: (primary: DirectConnectResult) => void;
}) {
  const [checkedIds, setCheckedIds] = useState<readonly string[]>([]);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkError, setBulkError] = useState('');

  useEffect(() => {
    setCheckedIds(pages.length > 0 ? pages.map((p) => p.pageId) : []);
    setBulkError('');
  }, [pages]);

  const checkedSet = new Set(checkedIds);
  const allChecked = pages.length > 0 && pages.every((p) => checkedSet.has(p.pageId));

  function togglePage(page: DiscoveredPancakePage) {
    onSelectPage(page);
    setCheckedIds(checkedSet.has(page.pageId) ? checkedIds.filter((id) => id !== page.pageId) : [...checkedIds, page.pageId]);
  }

  async function connectSelected() {
    if (bulkBusy || disabled || mcp || checkedIds.length === 0 || !accountToken.trim() || !onBulkConnected) return;
    setBulkBusy(true); setBulkError('');
    try {
      const res = await northStart.request<{ activated: readonly DirectConnectResult[]; failed: readonly { message: string }[] }>(
        '/v1/integrations/connectors/pancake-token/connect-account',
        {
          method: 'POST',
          body: JSON.stringify({ accessToken: accountToken.trim(), pageIds: checkedIds, ...(syntheticBaseUrl ? { baseUrl: syntheticBaseUrl } : {}) }),
          redirectOnForbidden: false,
        },
      );
      if (!res.activated?.length) {
        setBulkError(res.failed?.[0]?.message || 'Không kích hoạt được Trang Pancake đã chọn.');
        return;
      }
      onBulkConnected(res.activated[0]);
    } catch (cause) {
      setBulkError(formatConnectError(cause));
    } finally {
      setBulkBusy(false);
    }
  }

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
        {mcp
          ? 'Nhập URL và token MCP, sau đó chọn Trang để điền Page ID.'
          : 'Nhập Account / Page Access Token ở trên rồi nhấn nút để tự động tải tất cả Trang bạn quản lý và kích hoạt nhiều Trang cùng lúc — không cần tra Page ID thủ công.'}
      </p>
      {(error || bulkError) && (
        <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-2.5 py-2 text-red-800">
          {bulkError || error}
        </p>
      )}
      {pages.length > 0 && (
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
            <span>Đã chọn <strong className="text-foreground">{checkedIds.length}</strong> / {pages.length} Trang</span>
            <button type="button" className="font-medium text-primary hover:underline" onClick={() => setCheckedIds(allChecked ? [] : pages.map((p) => p.pageId))}>
              {allChecked ? 'Bỏ chọn tất cả' : 'Chọn tất cả'}
            </button>
          </div>
          <ul className="space-y-1.5" data-testid="pancake-discovered-pages">
            {pages.map((page) => {
              const active = selectedPageId.trim() === page.pageId;
              const checked = checkedSet.has(page.pageId);
              return (
                <li key={page.pageId}>
                  <button
                    type="button"
                    onClick={() => togglePage(page)}
                    className={`flex w-full flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2 text-left transition ${
                      checked || active ? 'border-primary bg-primary/10 font-semibold' : 'bg-background hover:border-primary/60'
                    }`}
                    data-testid={`pancake-discovered-page-${page.pageId}`}
                  >
                    <span className="flex items-center gap-2">
                      {checked ? <CheckSquare className="size-3.5 text-primary" aria-hidden="true" /> : <Square className="size-3.5 text-muted-foreground" aria-hidden="true" />}
                      <span>{page.name} · {page.platform ?? 'pancake'} · <span className="font-mono">{page.pageId}</span></span>
                    </span>
                    <Badge variant={checked || active ? 'default' : 'outline'}>{checked || active ? 'Đã chọn' : 'Chọn Page ID'}</Badge>
                  </button>
                </li>
              );
            })}
          </ul>
          {!mcp && onBulkConnected && checkedIds.length > 0 && (
            <Button
              type="button"
              size="sm"
              className="w-full"
              disabled={disabled || bulkBusy}
              onClick={() => void connectSelected()}
              data-testid="pancake-connect-selected-pages-btn"
            >
              {bulkBusy ? 'Đang kích hoạt các Trang…' : `Kết nối ${checkedIds.length} Trang đã chọn (Account-First)`}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
