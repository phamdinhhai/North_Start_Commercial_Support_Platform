import { useEffect, useRef, useState } from 'react';
import { Check, Search, UserRound } from 'lucide-react';
import { Link } from 'react-router';
import { Input } from '@/components/ui/input';
import { northStart, useSession, workspaceClassification, type LeadRecord } from '@/providers/north-start';
import { formatLeadStatus, formatShortCode } from '@/design-system/terminology';
import type { CrmCustomerRecord } from '@/api/crm-types';

/**
 * Shared RBAC-scoped Searchable Lead Picker (SYS-04 / NS-14 / NS-17).
 * Queries server-authorized `/v1/pilot/leads`, shows readable record previews,
 * supports keyboard selection, and avoids forcing raw Lead UUID entry.
 */
export function SearchableLeadPicker({
  id,
  value,
  onChange,
  onSelectLead,
  placeholder = 'Tìm theo tên khách tiềm năng, nhu cầu…',
  testId = 'searchable-lead-picker',
}: {
  readonly id: string;
  readonly value: string;
  readonly onChange: (leadId: string) => void;
  readonly onSelectLead?: (lead: LeadRecord) => void;
  readonly placeholder?: string;
  readonly testId?: string;
}) {
  const { session, generation } = useSession();
  const [query, setQuery] = useState('');
  const [items, setItems] = useState<readonly LeadRecord[]>([]);
  const [cachedSelected, setCachedSelected] = useState<LeadRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [manualOpen, setManualOpen] = useState(false);

  useEffect(() => {
    if (!value) setCachedSelected(null);
  }, [value]);

  useEffect(() => {
    let alive = true;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setLoading(true);
      const trimmed = query.trim();
      const searchParam = trimmed.length >= 2 ? `&search=${encodeURIComponent(trimmed)}` : '';
      northStart
        .request<{ items?: LeadRecord[] }>(
          `/v1/pilot/leads?classification=${workspaceClassification(session)}&limit=30${searchParam}`,
          { signal: controller.signal, redirectOnForbidden: false },
        )
        .then(res => {
          if (!alive) return;
          const fetched = res.items ?? [];
          if (trimmed.length === 1) {
            const needle = trimmed.toLowerCase();
            setItems(fetched.filter(l => `${l.displayName ?? ''} ${l.sourceChannel ?? ''}`.toLowerCase().includes(needle)));
          } else {
            setItems(fetched);
          }
        })
        .catch(() => { if (alive) setItems([]); })
        .finally(() => { if (alive) setLoading(false); });
    }, 180);
    return () => { alive = false; window.clearTimeout(timer); controller.abort(); };
  }, [query, session, generation]);

  const selectedLead = items.find(l => (l.leadId ?? l.id) === value) ?? ((cachedSelected && (cachedSelected.leadId ?? cachedSelected.id) === value) ? cachedSelected : null);

  return (
    <div className="space-y-2 min-w-0" data-testid={testId}>
      <div className="relative">
        <Search className="pointer-events-none absolute left-2.5 top-2.5 size-3.5 text-muted-foreground" aria-hidden="true" />
        <Input
          id={id}
          type="search"
          value={query}
          onChange={e => setQuery(e.target.value)}
          placeholder={placeholder}
          aria-label="Tìm hồ sơ Lead trong phạm vi quyền"
          className="h-9 pl-8 text-xs"
          data-testid={`${testId}-search`}
        />
      </div>

      {selectedLead && (
        <div className="flex items-center justify-between gap-2 rounded-md border border-[#2457D6]/30 bg-[#EEF4FF]/70 px-2.5 py-1.5 text-xs">
          <span className="min-w-0 truncate font-medium text-[#17233B]">
            Đã chọn: {selectedLead.displayName} <span className="font-mono text-[11px] text-muted-foreground">{formatShortCode(selectedLead.leadId ?? selectedLead.id)}</span>
          </span>
          <button type="button" onClick={() => onChange('')} className="shrink-0 text-[11px] font-medium text-[#2457D6] hover:underline">Đổi</button>
        </div>
      )}

      <div className="max-h-40 overflow-y-auto rounded-md border border-border bg-background divide-y divide-border/70" role="listbox" aria-label="Danh sách Lead có quyền truy cập">
        {loading ? (
          <p className="px-3 py-2.5 text-xs text-muted-foreground">Đang tìm hồ sơ khách tiềm năng…</p>
        ) : items.length === 0 ? (
          <div className="space-y-1.5 px-3 py-3 text-xs text-muted-foreground">
            <p>{query.trim() ? 'Không tìm thấy Lead khớp từ khóa trong phạm vi quyền.' : 'Chưa có hồ sơ Lead nào trong không gian hiện tại.'}</p>
            <div className="flex flex-wrap items-center gap-3">
              <Link to="/leads/create" className="font-medium text-[#2457D6] hover:underline">Tạo hồ sơ khách tiềm năng mới →</Link>
              <button type="button" onClick={() => setManualOpen(v => !v)} className="text-[11px] underline">
                {manualOpen ? 'Ẩn nhập mã thủ công' : 'Nhập mã Lead thủ công'}
              </button>
            </div>
          </div>
        ) : (
          items.map(lead => {
            const lid = lead.leadId ?? lead.id;
            const active = lid === value;
            const st = formatLeadStatus(lead.status);
            return (
              <button
                key={lid}
                type="button"
                role="option"
                aria-selected={active}
                onClick={() => { setCachedSelected(lead); onChange(lid); onSelectLead?.(lead); }}
                data-testid={`${testId}-option-${lid}`}
                className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs transition-colors ${active ? 'bg-[#EEF4FF] text-[#17233B]' : 'hover:bg-muted/40'}`}
              >
                <span className="min-w-0">
                  <span className="block truncate font-medium text-[#17233B]">{lead.displayName}</span>
                  <span className="block truncate text-[11px] text-muted-foreground">
                    {st.label}{lead.sourceChannel ? ` · ${lead.sourceChannel}` : ''} · {formatShortCode(lid)}
                  </span>
                </span>
                {active && <Check className="size-3.5 shrink-0 text-[#2457D6]" aria-hidden="true" />}
              </button>
            );
          })
        )}
      </div>

      {manualOpen && (
        <Input
          value={value}
          onChange={e => onChange(e.target.value)}
          placeholder="Nhập mã Lead (chỉ dùng khi cần đối chiếu trực tiếp)…"
          aria-label="Nhập mã Lead thủ công"
          className="h-8 font-mono text-xs"
          data-testid={`${testId}-manual-input`}
        />
      )}
    </div>
  );
}

/**
 * Shared RBAC-scoped Searchable Customer 360 Picker (SYS-04 / NS-38).
 * Replaces raw Customer UUID inputs in AI Workforce (AG-04) and commercial forms.
 */
export function SearchableCustomerPicker({
  id,
  value,
  onChange,
  placeholder = 'Tìm & chọn Khách hàng 360 theo tên, SĐT…',
  testId = 'searchable-customer-picker',
  inputTestId,
}: {
  readonly id?: string;
  readonly value: string;
  readonly onChange: (customerId: string, customer?: CrmCustomerRecord) => void;
  readonly placeholder?: string;
  readonly testId?: string;
  readonly inputTestId?: string;
}) {
  const { generation } = useSession();
  const rootRef = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState('');
  const [items, setItems] = useState<readonly CrmCustomerRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);
  const [selectedName, setSelectedName] = useState('');

  useEffect(() => {
    if (!value) setSelectedName('');
  }, [value]);

  useEffect(() => {
    if (!open) return;
    function onDocPointerDown(event: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') setOpen(false);
    }
    document.addEventListener('mousedown', onDocPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onDocPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setLoading(true);
      const trimmed = query.trim();
      const searchParam = trimmed ? `&search=${encodeURIComponent(trimmed)}` : '';
      northStart
        .request<{ items?: CrmCustomerRecord[] }>(`/v1/crm/customers?limit=20${searchParam}`, {
          signal: controller.signal, redirectOnForbidden: false,
        })
        .then(res => { if (alive) setItems(res.items ?? []); })
        .catch(() => { if (alive) setItems([]); })
        .finally(() => { if (alive) setLoading(false); });
    }, 180);
    return () => { alive = false; window.clearTimeout(timer); controller.abort(); };
  }, [open, query, generation]);

  return (
    <div ref={rootRef} className="relative min-w-0 flex-1 max-w-sm" data-testid={testId}>
      <div className="relative">
        <UserRound className="pointer-events-none absolute left-2.5 top-2 size-3.5 text-muted-foreground" aria-hidden="true" />
        <Input
          id={id}
          value={open ? query : (selectedName || value)}
          onFocus={() => setOpen(true)}
          onChange={e => { setQuery(e.target.value); setOpen(true); if (!e.target.value.trim()) { setSelectedName(''); onChange(''); } }}
          placeholder={placeholder}
          aria-label="Chọn Khách hàng 360"
          className="h-7 pl-8 text-xs"
          data-testid={inputTestId ?? `${testId}-input`}
        />
      </div>
      {open && (
        <div className="absolute left-0 right-0 z-30 mt-1 max-h-52 overflow-y-auto rounded-lg border border-border bg-card shadow-lg divide-y divide-border/70">
          {loading ? (
            <p className="px-3 py-2 text-[11px] text-muted-foreground">Đang tìm Khách hàng 360…</p>
          ) : items.length === 0 ? (
            <p className="px-3 py-2 text-[11px] text-muted-foreground">Không tìm thấy khách hàng phù hợp trong phạm vi quyền.</p>
          ) : (
            items.map(c => {
              const cid = c.customerId ?? c.id ?? '';
              return (
                <button
                  key={cid}
                  type="button"
                  onClick={() => {
                    setSelectedName(`${c.displayName}${c.pageName ? ` · ${c.pageName}` : ''}`);
                    onChange(cid, c);
                    setOpen(false);
                  }}
                  className="flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-xs hover:bg-muted/40"
                >
                  <span className="min-w-0">
                    <span className="block truncate font-medium text-[#17233B]">{c.displayName}</span>
                    <span className="block truncate text-[10px] text-muted-foreground">
                      {c.pageName || 'Khách hàng 360'}{typeof c.conversationCount === 'number' && c.conversationCount > 0 ? ` · ${c.conversationCount} hội thoại` : ''}
                    </span>
                  </span>
                  <span className="shrink-0 font-mono text-[10px] text-muted-foreground">{formatShortCode(cid)}</span>
                </button>
              );
            })
          )}
          <div className="flex justify-end bg-muted/20 px-2 py-1">
            <button type="button" onClick={() => setOpen(false)} className="text-[11px] text-muted-foreground hover:text-foreground">Đóng</button>
          </div>
        </div>
      )}
    </div>
  );
}
