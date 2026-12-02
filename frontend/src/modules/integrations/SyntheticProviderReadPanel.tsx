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
  readonly leadDiscoveryEnabled?: boolean;
  readonly credential?: {
    readonly state: 'AUTHORIZATION_REQUIRED' | 'UNAVAILABLE' | 'READY' | 'EXPIRED' | 'REVOKED';
    readonly credentialId?: string;
    readonly version?: number;
    readonly scopes?: readonly string[];
  };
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
  readonly nativeObservationSummary?: { firstSeen: number; seenBefore: number };
}

interface PendingRead {
  readonly connectionId: string;
  readonly captureId: string;
  readonly grant: EnrollmentGrant;
  readonly operationKey: string;
}

const displayNames: Record<string, string> = {
  'meta-ads': 'Meta Ads', 'tiktok-marketing': 'TikTok Marketing', 'google-ads': 'Google Ads',
  'pancake-pos': 'Pancake POS', 'zalo-oa': 'Zalo OA',
  'tiktok-campaigns': 'TikTok Campaigns', 'google-ads-ad-groups': 'Google Ads Ad Groups',
  'tiktok-ad-groups': 'TikTok Ad Groups', 'tiktok-ads': 'TikTok Ads',
  'meta-page-conversations': 'Meta Messenger ? H?i tho?i',
  'meta-page-message-history': 'Meta Messenger ? L?ch s? tin nh?n',
  'meta-lead-forms': 'Meta Lead Forms',
  'pancake-pos-orders': 'Pancake POS Orders',
  'pancake-pos-product-variations': 'Pancake POS Product Variations',
  'pancake-conversations': 'Pancake Conversations',
};

const credentialLabels = {
  AUTHORIZATION_REQUIRED: 'Chưa cấp quyền OAuth',
  UNAVAILABLE: 'Credential không khả dụng',
  READY: 'Credential OAuth đang hoạt động',
  EXPIRED: 'Credential hết hạn, sẽ thử làm mới khi đọc',
  REVOKED: 'Credential đã thu hồi',
};

export function SyntheticProviderReadPanel({ workspaceId, onReceipt }: { workspaceId: string; onReceipt: () => void }) {
  const [targetRevision, setTargetRevision] = useState(0);
  const targets = useRemote<{ workspaceId: string; executionEnvironment: string; items: readonly ReadTarget[] }>(
    '/v1/integration/provider-read/targets', targetRevision,
  );
  const [selected, setSelected] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [receipt, setReceipt] = useState<Receipt>();
  const [since, setSince] = useState('');
  const [until, setUntil] = useState('');
  const pending = useRef<PendingRead | null>(null);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => { active.current?.abort(); pending.current = null; }, []);

  const items = targets.data?.workspaceId === workspaceId && targets.data.executionEnvironment === 'synthetic_fixture'
    ? targets.data.items : [];
  const resource = items.find(item => item.connectionId === selected);
  const credential = resource?.credential;
  const blocked = credential && !['READY', 'EXPIRED'].includes(credential.state);
  const validWindow = Boolean(since && until && Date.parse(until) > Date.parse(since) &&
    Date.parse(until) - Date.parse(since) <= 7 * 86_400_000);

  async function read(target: ReadTarget, scan = false) {
    if (scan && (!target.leadDiscoveryEnabled || !validWindow)) return;
    if (active.current) return;
    const window = scan ? { since: new Date(since).toISOString(), until: new Date(until).toISOString() } : undefined;
    const operationKey = window ? JSON.stringify(window) : 'resource';
    const controller = new AbortController();
    active.current = controller;
    const { signal } = controller;
    const generation = northStart.generation;
    setError('');
    setReceipt(undefined);
    setLoading(true);
    try {
      if (pending.current?.connectionId !== target.connectionId || pending.current.operationKey !== operationKey ||
        Date.parse(pending.current.grant.expiresAt) <= Date.now()) {
        const grant = await northStart.request<EnrollmentGrant>('/v1/integration/enrollments', {
          method: 'POST', body: JSON.stringify({ connectionId: target.connectionId }), redirectOnForbidden: false, signal,
        });
        if (signal.aborted || generation !== northStart.generation) return;
        pending.current = { connectionId: target.connectionId, operationKey, grant, captureId: 'fixture-' + crypto.randomUUID() };
      }
      const { grant, captureId } = pending.current;
      const response = await fetch(window ? '/v1/hybrid/meta-lead-ads/fixture/discover' : '/v1/hybrid/provider-read', {
        method: 'POST', credentials: 'omit', cache: 'no-store', redirect: 'error', signal,
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + grant.token },
        body: JSON.stringify({ enrollmentId: grant.enrollmentId, captureId, sequence: 1, ...window }),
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
      setReceipt({ receiptId: body.receiptId, disposition: body.disposition, completeness: body.completeness,
        nativeObservationSummary: body.nativeObservationSummary });
      onReceipt();
      if (target.credential) setTargetRevision(value => value + 1);
    } catch (cause) {
      if (!signal.aborted && generation === northStart.generation) {
        setError(cause instanceof Error ? cause.message : 'PROVIDER_READ_FAILED');
      }
    } finally {
      active.current = null;
      if (!signal.aborted) setLoading(false);
    }
  }

  async function revoke(credentialId: string) {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    const generation = northStart.generation;
    setLoading(true);
    setError('');
    try {
      await northStart.request('/v1/integration/oauth-fixture/revoke', {
        method: 'POST', body: JSON.stringify({ credentialId }), redirectOnForbidden: false, signal: controller.signal,
      });
      if (!controller.signal.aborted && generation === northStart.generation) {
        pending.current = null;
        setReceipt(undefined);
        setTargetRevision(value => value + 1);
      }
    } catch (cause) {
      if (!controller.signal.aborted && generation === northStart.generation) {
        setError(cause instanceof Error ? cause.message : 'CREDENTIAL_REVOKE_FAILED');
      }
    } finally {
      active.current = null;
      if (!controller.signal.aborted) setLoading(false);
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
          <Button type="button" disabled={!resource || loading || blocked} onClick={() => { if (resource) void read(resource); }}>
            {loading ? 'Đang đọc…' : 'Đọc và lưu receipt'}
          </Button>
        </div>
        {resource?.leadDiscoveryEnabled && <div className="mt-3 flex flex-wrap items-end gap-3">
          <label className="grid gap-1 text-sm">Từ ngày UTC
            <input className="rounded-md border bg-background px-3 py-2" type="date"
              value={since} disabled={loading} onChange={event => setSince(event.target.value)} />
          </label>
          <label className="grid gap-1 text-sm">Đến trước ngày UTC
            <input className="rounded-md border bg-background px-3 py-2" type="date"
              value={until} disabled={loading} onChange={event => setUntil(event.target.value)} />
          </label>
          <Button type="button" variant="outline" disabled={loading || blocked || !validWindow}
            onClick={() => void read(resource, true)}>Tìm lead theo form</Button>
        </div>}
        {credential && <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">
          <p>{credentialLabels[credential.state]}{credential.scopes?.length ? ' · ' + credential.scopes.join(', ') : ''}</p>
          {!blocked && credential.credentialId && <Button type="button" variant="outline" disabled={loading}
            onClick={() => { if (credential.credentialId) void revoke(credential.credentialId); }}>Thu hồi credential</Button>}
        </div>}
        {error && <div className="mt-3"><ErrorNotice message={error} /></div>}
        {receipt && <p role="status" className="mt-3 break-all text-sm">Receipt {receipt.receiptId} · {receipt.completeness}
          {receipt.nativeObservationSummary && <> · Mới {receipt.nativeObservationSummary.firstSeen}
            {' · Đã thấy ' + receipt.nativeObservationSummary.seenBefore}</>}
        </p>}
      </CardContent>
    </Card>
  );
}
