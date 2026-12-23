import { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Info } from 'lucide-react';
import { northStart, useSession } from '@/providers/north-start';

export interface DataQualityDomainSummary {
  readonly status: string;
  readonly synchronizationState?: string;
  readonly freshness?: { readonly state?: string; readonly lastSyncedAt?: string | null };
  readonly truncation?: { readonly truncated?: boolean; readonly reason?: string };
  readonly warnings?: readonly string[];
}

export interface WorkspaceDataQualityPayload {
  readonly workspaceId: string;
  readonly overall: DataQualityDomainSummary;
  readonly ads: DataQualityDomainSummary;
  readonly messaging: DataQualityDomainSummary;
  readonly totals: {
    readonly activeConnections: number;
    readonly partialConnections: number;
    readonly reauthRequiredConnections: number;
  };
}

const STATUS_META: Record<string, { readonly label: string; readonly tone: 'ok' | 'warn' | 'muted' }> = {
  SOURCE_RECONCILED: { label: 'Đã đối soát nguồn gốc', tone: 'ok' },
  INTERNALLY_CONSISTENT: { label: 'Đồng bộ ổn định (chờ đối soát nguồn gốc)', tone: 'ok' },
  NO_ACTIVITY_CONFIRMED: { label: 'Đã xác nhận không có hoạt động', tone: 'ok' },
  PARTIAL_DATA: { label: 'Dữ liệu đồng bộ một phần (PARTIAL_DATA)', tone: 'warn' },
  STALE_DATA: { label: 'Dữ liệu đã cũ cần làm mới', tone: 'warn' },
  REAUTHORIZATION_REQUIRED: { label: 'Cần cấp quyền lại kết nối', tone: 'warn' },
  NO_RETURNED_ROWS: { label: 'Chưa ghi nhận dòng dữ liệu (chưa khẳng định bằng 0)', tone: 'muted' },
  MISSING_DATA: { label: 'Thiếu dữ liệu đồng bộ', tone: 'warn' },
  DISCONNECTED: { label: 'Chưa kết nối nguồn dữ liệu', tone: 'muted' },
  UNKNOWN: { label: 'Độ phủ chưa xác định (UNKNOWN)', tone: 'muted' },
};

const cacheBySessionKey = new Map<string, { readonly at: number; readonly data: WorkspaceDataQualityPayload }>();

export function ConnectedDataQualityStrip({
  scope,
  compact = true,
}: {
  readonly scope: 'overall' | 'ads' | 'messaging';
  readonly compact?: boolean;
}) {
  const { session, generation } = useSession();
  const cacheKey = `${session.context?.workspaceId ?? 'anon'}:${generation}`;
  const [snapshot, setSnapshot] = useState<WorkspaceDataQualityPayload | null>(() => {
    const hit = cacheBySessionKey.get(cacheKey);
    return hit && Date.now() - hit.at < 30_000 ? hit.data : null;
  });

  useEffect(() => {
    const hit = cacheBySessionKey.get(cacheKey);
    if (hit && Date.now() - hit.at < 30_000) {
      setSnapshot(hit.data);
      return;
    }
    setSnapshot(null);
    let active = true;
    northStart
      .request<WorkspaceDataQualityPayload>('/v1/integrations/data-quality', { redirectOnForbidden: false })
      .then((res) => {
        if (!res || typeof res !== 'object' || !res.overall || !res.totals) return;
        cacheBySessionKey.set(cacheKey, { at: Date.now(), data: res });
        if (cacheBySessionKey.size > 16) {
          const oldestKey = cacheBySessionKey.keys().next().value;
          if (oldestKey) cacheBySessionKey.delete(oldestKey);
        }
        if (active) setSnapshot(res);
      })
      .catch(() => undefined);
    return () => { active = false; };
  }, [cacheKey]);

  if (!snapshot || typeof snapshot !== 'object') return null;
  const domain = snapshot[scope] ?? snapshot.overall;
  if (!domain || typeof domain !== 'object') return null;
  const baseMeta = STATUS_META[domain.status] ?? STATUS_META.UNKNOWN;
  const reauthCount = snapshot.totals.reauthRequiredConnections ?? 0;
  const meta = reauthCount > 0 && baseMeta.tone !== 'warn'
    ? { label: `${reauthCount} nguồn cần cấp quyền lại để tiếp tục đồng bộ`, tone: 'warn' as const }
    : baseMeta;
  const warnings = domain.warnings ?? [];

  if (compact && meta.tone === 'ok' && warnings.length === 0 && reauthCount === 0) return null;

  const toneClasses = meta.tone === 'warn'
    ? 'border-amber-200/90 bg-amber-50/75 text-amber-950'
    : meta.tone === 'ok'
      ? 'border-emerald-200/90 bg-emerald-50/70 text-emerald-950'
      : 'border-border bg-muted/35 text-muted-foreground';

  const Icon = meta.tone === 'warn' ? AlertTriangle : meta.tone === 'ok' ? CheckCircle2 : Info;

  return (
    <div
      className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-1.5 text-xs ${toneClasses}`}
      data-testid={`data-quality-strip-${scope}`}
      data-quality-status={domain.status}
    >
      <div className="flex flex-wrap items-center gap-1.5 font-medium">
        <Icon className="size-3.5 shrink-0" aria-hidden="true" />
        <span>Chất lượng dữ liệu kết nối: {meta.label}</span>
        {reauthCount > 0 && baseMeta.tone === 'warn' && (
          <span className="font-semibold text-amber-900">· {reauthCount} nguồn cần cấp quyền lại</span>
        )}
        {snapshot.totals.partialConnections > 0 && scope !== 'ads' && (
          <span className="font-normal opacity-85">· {snapshot.totals.partialConnections} nguồn đang một phần</span>
        )}
      </div>
      {warnings.length > 0 && (
        <details className="text-[11px]">
          <summary className="cursor-pointer font-medium underline">Chi tiết ({warnings.length})</summary>
          <ul className="mt-1 list-disc pl-4">
            {warnings.slice(0, 3).map((w, i) => <li key={i}>{w}</li>)}
          </ul>
        </details>
      )}
    </div>
  );
}
