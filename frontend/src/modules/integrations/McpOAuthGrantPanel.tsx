import { useEffect, useState } from 'react';
import { CheckCircle2, XCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { northStart } from '@/providers/north-start';
import type { DirectConnectResult } from './connect-wizard-helpers';
import { resolveEpxErrorRecovery, type EpxErrorRecoveryGuide } from './epx-profiles';
import { extractErrorCode, extractErrorMessage } from './EpxInlineAppConfig';
import { MultiResourcePicker } from './MultiResourcePicker';

interface McpResource { readonly resourceId: string; readonly displayName: string; readonly resourceType: string; }
interface GrantActivateRes {
  readonly connectionId: string; readonly provider: string; readonly resourceId: string;
  readonly credentialVersion?: number; readonly executionMode?: 'synthetic' | 'live'; readonly activatedAt?: string;
}
interface BulkActivateRes {
  readonly activated: readonly { readonly resourceId: string; readonly connectionId: string; readonly credentialVersion: number }[];
  readonly failed: readonly { readonly resourceId: string; readonly code: string; readonly message: string }[];
}

function toRecovery(cause: unknown): { readonly guide: EpxErrorRecoveryGuide; readonly detail?: string } {
  const code = extractErrorCode(cause);
  const detail = extractErrorMessage(cause, 'Không thể tải hoặc kích hoạt nguồn dữ liệu.');
  return { guide: resolveEpxErrorRecovery(code, detail), detail };
}

export function McpOAuthGrantPanel({
  pendingGrantId,
  connectorId,
  providerFamily,
  resourceLabel,
  defaultExecMode,
  onError,
  onClearGrant,
  onActivated,
}: {
  readonly pendingGrantId: string;
  readonly connectorId: string;
  readonly providerFamily: string;
  readonly resourceLabel: string;
  readonly defaultExecMode: 'synthetic' | 'live';
  readonly onError: (err: { readonly guide: EpxErrorRecoveryGuide; readonly detail?: string } | null) => void;
  readonly onClearGrant: () => void;
  readonly onActivated: (result: DirectConnectResult) => void;
}) {
  const [resources, setResources] = useState<readonly McpResource[]>([]);
  const [selectedIds, setSelectedIds] = useState<readonly string[]>([]);
  const [partialSummary, setPartialSummary] = useState<string | null>(null);
  const [busy, setBusy] = useState<'idle' | 'loading' | 'retry' | 'activating'>('loading');

  useEffect(() => {
    let alive = true;
    const controller = new AbortController();
    setBusy('loading'); onError(null); setPartialSummary(null);
    void northStart.request<{ resources?: readonly McpResource[]; discoveryState?: string }>(
      `/v1/integrations/oauth/grants/${encodeURIComponent(pendingGrantId)}/resources`,
      { signal: controller.signal, redirectOnForbidden: false },
    ).then((res) => {
      if (!alive) return;
      const items = res.resources ?? [];
      setResources(items);
      setSelectedIds(items.length > 0 ? [items[0].resourceId] : []);
      if (!items.length) {
        const code = res.discoveryState === 'DISCOVERY_FAILED_RETRYABLE' ? 'DISCOVERY_FAILED_RETRYABLE' : 'NO_RESOURCES';
        onError({ guide: resolveEpxErrorRecovery(code, 'Tài khoản đã xác thực nhưng chưa tải được danh sách nguồn khả dụng.') });
      }
    }).catch((cause) => {
      if (alive && !(cause instanceof DOMException && cause.name === 'AbortError')) onError(toRecovery(cause));
    }).finally(() => { if (alive) setBusy('idle'); });
    return () => { alive = false; controller.abort(); };
  }, [pendingGrantId, onError]);

  async function retryDiscovery() {
    if (busy !== 'idle') return;
    setBusy('retry'); onError(null);
    try {
      const res = await northStart.request<{ resources?: readonly McpResource[] }>(
        `/v1/integrations/oauth/grants/${encodeURIComponent(pendingGrantId)}/discover`,
        { method: 'POST', body: '{}', redirectOnForbidden: false },
      );
      const items = res.resources ?? [];
      setResources(items);
      setSelectedIds(items.length > 0 ? [items[0].resourceId] : []);
      if (!items.length) onError({ guide: resolveEpxErrorRecovery('NO_RESOURCES', 'Tài khoản hợp lệ nhưng chưa có nguồn khả dụng.') });
    } catch (cause) { onError(toRecovery(cause)); }
    finally { setBusy('idle'); }
  }

  async function activate() {
    if (selectedIds.length === 0 || busy !== 'idle') return;
    setBusy('activating'); onError(null); setPartialSummary(null);
    try {
      if (selectedIds.length === 1) {
        const res = await northStart.request<GrantActivateRes>(
          `/v1/integrations/oauth/grants/${encodeURIComponent(pendingGrantId)}/activate`,
          { method: 'POST', body: JSON.stringify({ resourceId: selectedIds[0] }), redirectOnForbidden: false },
        );
        onClearGrant();
        onActivated({
          connectionId: res.connectionId, provider: res.provider, authStrategy: 'mcp-oauth2', pageId: res.resourceId,
          credentialVersion: res.credentialVersion ?? 1, status: 'active', executionMode: res.executionMode ?? defaultExecMode,
          validatedAt: res.activatedAt ?? new Date().toISOString(),
        });
        return;
      }
      const bulk = await northStart.request<BulkActivateRes>(
        `/v1/integrations/oauth/grants/${encodeURIComponent(pendingGrantId)}/activate-bulk`,
        {
          method: 'POST',
          body: JSON.stringify({
            resources: selectedIds.map((rid) => ({ resourceId: rid, resourceName: resources.find((g) => g.resourceId === rid)?.displayName })),
          }),
          redirectOnForbidden: false,
        },
      );
      if (bulk.activated.length === 0) {
        onError({ guide: resolveEpxErrorRecovery(bulk.failed[0]?.code ?? 'ACTIVATION_FAILED', bulk.failed[0]?.message) });
        return;
      }
      if (bulk.failed.length > 0) setPartialSummary(`Đã kích hoạt ${bulk.activated.length}/${selectedIds.length} nguồn.`);
      const primary = bulk.activated[0];
      onClearGrant();
      onActivated({
        connectionId: primary.connectionId, provider: providerFamily || connectorId, authStrategy: 'mcp-oauth2', pageId: primary.resourceId,
        credentialVersion: primary.credentialVersion ?? 1, status: 'active', executionMode: defaultExecMode,
        validatedAt: new Date().toISOString(),
      });
    } catch (cause) { onError(toRecovery(cause)); }
    finally { setBusy('idle'); }
  }

  async function cancel() {
    if (busy !== 'idle') return;
    setBusy('activating');
    try { await northStart.request(`/v1/integrations/oauth/grants/${encodeURIComponent(pendingGrantId)}`, { method: 'DELETE', redirectOnForbidden: false }); }
    catch { /* Expired grants are cleared locally */ }
    setResources([]); setSelectedIds([]); setBusy('idle'); onClearGrant();
  }

  return (
    <div className="space-y-3 rounded-xl border bg-background p-4 text-left" data-testid="mcp-oauth-grant-activation">
      <p className="flex items-center gap-1.5 text-sm font-semibold text-foreground"><CheckCircle2 className="size-4 text-emerald-600" aria-hidden="true" />Chọn một hoặc nhiều nguồn dữ liệu cần đồng bộ</p>
      {partialSummary && <p className="rounded-md border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs text-amber-900">{partialSummary}</p>}
      <MultiResourcePicker
        resources={resources} selectedIds={selectedIds} onChangeSelected={setSelectedIds}
        disabled={busy !== 'idle'} loading={busy === 'loading'}
        onRetryDiscovery={() => void retryDiscovery()} retryingDiscovery={busy === 'retry'} ariaLabel={resourceLabel}
      />
      <div className="flex flex-wrap gap-2">
        <Button type="button" className="flex-1" disabled={busy !== 'idle' || selectedIds.length === 0} onClick={() => void activate()}>
          {busy === 'activating' ? 'Đang kích hoạt…' : selectedIds.length > 1 ? `Kích hoạt ${selectedIds.length} nguồn đã chọn` : 'Tiếp tục'}
        </Button>
        <Button type="button" variant="outline" disabled={busy !== 'idle'} onClick={() => void cancel()}><XCircle className="mr-1 size-3.5" aria-hidden="true" />Hủy</Button>
      </div>
    </div>
  );
}
