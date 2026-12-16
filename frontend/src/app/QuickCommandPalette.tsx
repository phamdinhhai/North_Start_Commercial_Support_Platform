import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, Search, X } from 'lucide-react';
import { useNavigate } from 'react-router';
import { getVisibleNavGroups, resolveNavCapabilities } from '@/design-system/navigation';
import { useSession } from '@/providers/north-start';

/**
 * MISA AMIS global search + Attio ⌘K Quick Actions command bar.
 * Strictly filters destinations via resolveNavCapabilities(role) so unauthorized routes never appear.
 */
export function QuickCommandPalette() {
  const { session } = useSession();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  const visibleItems = useMemo(() => {
    const groups = getVisibleNavGroups(resolveNavCapabilities(session.context?.role));
    return groups.flatMap((g) => g.items.map((item) => ({ ...item, groupLabel: g.label })));
  }, [session.context?.role]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return visibleItems;
    return visibleItems.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        item.groupLabel.toLowerCase().includes(q) ||
        item.to.toLowerCase().includes(q),
    );
  }, [visibleItems, query]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setOpen((prev) => !prev);
      } else if (event.key === 'Escape') {
        setOpen(false);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    if (open) {
      setTimeout(() => inputRef.current?.focus(), 20);
    } else {
      setQuery('');
    }
  }, [open]);

  if (!session.authenticated) return null;

  function go(to: string) {
    setOpen(false);
    setQuery('');
    void navigate(to);
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Tìm nhanh hoặc chuyển trang (Ctrl+K)"
        data-testid="global-quick-search-trigger"
        className="hidden h-8 w-56 items-center justify-between gap-2 rounded-lg border border-border bg-muted/40 px-2.5 text-xs text-muted-foreground transition-colors hover:border-[#2457D6]/40 hover:bg-card md:inline-flex lg:w-64"
      >
        <span className="flex min-w-0 items-center gap-1.5 truncate">
          <Search className="size-3.5 shrink-0" aria-hidden="true" />
          <span className="truncate">Tìm nhanh, chuyển trang…</span>
        </span>
        <kbd className="rounded border border-border bg-card px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
          Ctrl K
        </kbd>
      </button>

      {open && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center bg-slate-900/25 px-4 pt-20 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
          aria-label="Tìm nhanh và điều hướng"
          onClick={() => setOpen(false)}
          data-testid="global-quick-search-dialog"
        >
          <div
            className="w-full max-w-lg overflow-hidden rounded-xl border border-border bg-card shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-2 border-b border-border px-3.5 py-2.5">
              <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <input
                ref={inputRef}
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Nhập tên mục (Hộp thư, Khách tiềm năng, AI Workspace, Báo cáo…)"
                aria-label="Tìm nhanh không gian làm việc"
                className="w-full bg-transparent text-sm text-foreground focus:outline-none"
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && filtered[0]) {
                    e.preventDefault();
                    go(filtered[0].to);
                  }
                }}
              />
              <button
                type="button"
                aria-label="Đóng tìm nhanh"
                onClick={() => setOpen(false)}
                className="rounded p-1 text-muted-foreground hover:bg-muted"
              >
                <X className="size-4" />
              </button>
            </div>

            <div className="max-h-80 overflow-y-auto p-2">
              {filtered.length === 0 ? (
                <p className="py-6 text-center text-xs text-muted-foreground">
                  Không tìm thấy mục phù hợp trong phạm vi quyền của bạn.
                </p>
              ) : (
                <ul className="space-y-0.5">
                  {filtered.map((item) => (
                    <li key={item.to}>
                      <button
                        type="button"
                        onClick={() => go(item.to)}
                        className="flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-xs transition-colors hover:bg-[#EEF4FF] hover:text-[#2457D6]"
                      >
                        <div>
                          <p className="font-semibold text-[#17233B]">{item.label}</p>
                          <p className="text-[11px] text-muted-foreground">{item.groupLabel}</p>
                        </div>
                        <ArrowRight className="size-3.5 text-muted-foreground" aria-hidden="true" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
