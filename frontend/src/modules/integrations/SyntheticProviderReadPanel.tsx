import { useEffect, useRef, useState } from 'react';
import { ErrorNotice, useRemote } from '@/app/shared';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { northStart } from '@/providers/north-start';

interface ReadTarget {
  readonly connectionId: string;
  readonly providerSurface: string;
  readonly accountId: string;
  readonly target: Readonly<Record<string, string>>;
}

interface EnrollmentGrant {
  readonly enrollmentId: string;
  readonly token: string;
  readonly expiresAt: string;
}

interface Receipt {
  readonly receiptId: string;
  readonly disposition: 'stored' | 'duplicate';
  readonly completeness: 'UNKNOWN';
}

interface PendingRead {
  readonly connectionId: string;
  readonly captureId: string;
  readonly grant: EnrollmentGrant;
}

const displayNames: Record<string, string> = {
  'meta-ads': 'Meta Ads', 'tiktok-marketing': 'TikTok Marketing', 'google-ads': 'Google Ads',
  'pancake-pos': 'Pancake POS', 'zalo-oa': 'Zalo OA',
  'tiktok-campaigns': 'TikTok Campaigns', 'google-ads-ad-groups': 'Google Ads Ad Groups',
  'tiktok-ad-groups': 'TikTok Ad Groups', 'tiktok-ads': 'TikTok Ads',
  'pancake-pos-orders': 'Pancake POS Orders',
};

export function SyntheticProviderReadPanel({ workspaceId, onReceipt }: { workspaceId: string; onReceipt: () => void }) {
  const targets = useRemote<{ workspaceId: string; executionEnvironment: string; items: readonly ReadTarget[] }>(
    '/v1/integration/provider-read/targets',
  );
  const [selected, setSelected] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [receipt, setReceipt] = useState<Receipt>();
  const pending = useRef<PendingRead | null>(null);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => { active.current?.abort(); pending.current = null; }, []);

  const items = targets.data?.workspaceId === workspaceId && targets.data.executionEnvironment === 'synthetic_fixture'
    ? targets.data.items : [];
  const resource = items.find(item => item.connectionId === selected);

  async function read(target: ReadTarget) {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    const { signal } = controller;
    const generation = northStart.generation;
    setError('');
    setReceipt(undefined);
    setLoading(true);
    try {
      if (pending.current?.connectionId !== target.connectionId || Date.parse(pending.current.grant.expiresAt) <= Date.now()) {
        const grant = await northStart.request<EnrollmentGrant>('/v1/integration/enrollments', {
          method: 'POST', body: JSON.stringify({ connectionId: target.connectionId }), redirectOnForbidden: false, signal,
        });
        if (signal.aborted || generation !== northStart.generation) return;
        pending.current = { connectionId: target.connectionId, grant, captureId: 'fixture-' + crypto.randomUUID() };
      }
      const { grant, captureId } = pending.current;
      const response = await fetch('/v1/hybrid/provider-read', {
        method: 'POST', credentials: 'omit', cache: 'no-store', redirect: 'error', signal,
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + grant.token },
        body: JSON.stringify({ enrollmentId: grant.enrollmentId, captureId, sequence: 1 }),
      });
      const body = await response.json() as Partial<Receipt> & { code?: string };
      if (signal.aborted || generation !== northStart.generation) return;
      if (!response.ok) {
        if (response.status === 401 || response.status === 403) pending.current = null;
        setError(body.code ?? 'PROVIDER_READ_FAILED');
        return;
      }
      if (typeof body.receiptId !== 'string' || body.completeness !== 'UNKNOWN' ||
        (body.disposition !== 'stored' && body.disposition !== 'duplicate')) {
        setError('INVALID_RESPONSE');
        return;
      }
      pending.current = null;
      setReceipt({ receiptId: body.receiptId, disposition: body.disposition, completeness: body.completeness });
      onReceipt();
    } catch (cause) {
      if (!signal.aborted && generation === northStart.generation) {
        setError(cause instanceof Error ? cause.message : 'PROVIDER_READ_FAILED');
      }
    } finally {
      active.current = null;
      if (!signal.aborted) setLoading(false);
    }
  }

  if (targets.loading || items.length === 0) return null;
  return (
    <Card className="mb-6">
      <CardHeader><CardTitle className="text-base">Chạy lượt đọc synthetic</CardTitle></CardHeader>
      <CardContent>
        <div className="flex flex-wrap items-end gap-3">
          <label className="grid gap-1 text-sm">
            Tài nguyên
            <select className="max-w-full rounded-md border bg-background px-3 py-2" value={selected}
              disabled={loading} onChange={event => {
                setSelected(event.target.value);
                setReceipt(undefined);
                setError('');
              }}>
              <option value="">Chọn tài nguyên</option>
              {items.map(item => <option key={item.connectionId} value={item.connectionId}>
                {displayNames[item.providerSurface] ?? item.providerSurface} · {item.accountId} · {Object.values(item.target).join(', ')}
              </option>)}
            </select>
          </label>
          <Button type="button" disabled={!resource || loading} onClick={() => { if (resource) void read(resource); }}>
            {loading ? 'Đang đọc…' : 'Đọc và lưu receipt'}
          </Button>
        </div>
        {error && <div className="mt-3"><ErrorNotice message={error} /></div>}
        {receipt && <p role="status" className="mt-3 break-all text-sm">Receipt {receipt.receiptId} · {receipt.completeness}</p>}
      </CardContent>
    </Card>
  );
}
