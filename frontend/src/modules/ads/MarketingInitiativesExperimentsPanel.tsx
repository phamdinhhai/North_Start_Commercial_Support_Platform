import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { FlaskConical, Megaphone, Plus, ShieldCheck } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { EmptyState, ErrorNotice, useRemote } from '@/app/shared';
import { northStart, useSession, NorthStartPermissionProvider } from '@/providers/north-start';
import type { MarketingInitiativeItem, OptimizationExperimentItem } from '@/api/governance-commercial-types';
import { reportingProviders, type AdsReportingEntitiesResponse, type AdsReportingEntityItem } from './ads-reporting-helpers';

export interface ExperimentPrefillRequest {
  readonly provider: string;
  readonly targetRef: string;
  readonly hypothesis: string;
  readonly nonce: number;
}

export function MarketingInitiativesExperimentsPanel({
  prefillExperiment,
}: {
  readonly prefillExperiment?: ExperimentPrefillRequest | null;
}) {
  const { session, generation } = useSession();
  const canManage = NorthStartPermissionProvider.canManage(session);
  const [rev, setRev] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Initiative form
  const [code, setCode] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [campaigns, setCampaigns] = useState('');
  const [pickedInitCampaign, setPickedInitCampaign] = useState('');

  // Experiment form
  const [provider, setProvider] = useState('meta-ads');
  const [targetRef, setTargetRef] = useState('');
  const [hypothesis, setHypothesis] = useState('');

  // Synced entities for dropdown selection (no forced manual ID typing)
  const [syncedCampaigns, setSyncedCampaigns] = useState<readonly AdsReportingEntityItem[]>([]);

  useEffect(() => {
    if (!canManage) return;
    const controller = new AbortController();
    void northStart.request<AdsReportingEntitiesResponse>(
      '/v1/ads/reporting/entities?entityLevel=campaign&dataOrigin=all&sortBy=spend&sortDir=desc&limit=100&offset=0',
      { signal: controller.signal, redirectOnForbidden: false },
    ).then((res) => {
      if (!controller.signal.aborted && Array.isArray(res?.items)) {
        setSyncedCampaigns(res.items);
      }
    }).catch(() => {});
    return () => controller.abort();
  }, [canManage, generation]);

  useEffect(() => {
    if (!prefillExperiment) return;
    setProvider(prefillExperiment.provider);
    setTargetRef(prefillExperiment.targetRef);
    setHypothesis(prefillExperiment.hypothesis);
  }, [prefillExperiment]);

  const providerCampaignOptions = useMemo(
    () => syncedCampaigns.filter((c) => c.provider === provider),
    [syncedCampaigns, provider],
  );

  const initiatives = useRemote<{ items: MarketingInitiativeItem[] }>(canManage ? '/v1/lifecycle/initiatives?limit=20' : null, rev);
  const experiments = useRemote<{ items: OptimizationExperimentItem[] }>(canManage ? '/v1/lifecycle/experiments?limit=20' : null, rev);

  if (!canManage) return null;

  function appendSyncedCampaignRef() {
    if (!pickedInitCampaign) return;
    const current = campaigns.split(',').map((s) => s.trim()).filter(Boolean);
    if (!current.includes(pickedInitCampaign)) current.push(pickedInitCampaign);
    setCampaigns(current.join(', '));
    setPickedInitCampaign('');
  }

  async function submitInitiative(e: FormEvent) {
    e.preventDefault();
    if (!code.trim() || !displayName.trim()) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await northStart.request('/v1/lifecycle/initiatives', {
        method: 'POST', redirectOnForbidden: false,
        body: JSON.stringify({
          code: code.trim(),
          displayName: displayName.trim(),
          linkedCampaignRefs: campaigns.split(',').map(s => s.trim()).filter(Boolean),
        }),
      });
      setCode('');
      setDisplayName('');
      setCampaigns('');
      setNotice('Đã tạo chiến dịch tổng hợp đa kênh.');
      setRev(v => v + 1);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Không thể tạo chiến dịch tổng hợp.');
    } finally {
      setBusy(false);
    }
  }

  async function submitExperiment(e: FormEvent) {
    e.preventDefault();
    if (!targetRef.trim() || !hypothesis.trim()) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await northStart.request('/v1/lifecycle/experiments', {
        method: 'POST', redirectOnForbidden: false,
        body: JSON.stringify({
          provider,
          targetEntityRef: targetRef.trim(),
          hypothesis: hypothesis.trim(),
          decision: 'accepted_manual_applied',
        }),
      });
      setTargetRef('');
      setHypothesis('');
      setNotice('Đã lưu thí nghiệm tối ưu quảng cáo (ghi nhận thủ công, không tự thay đổi ngân sách trên nền tảng ngoài).');
      setRev(v => v + 1);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Không thể lưu thí nghiệm tối ưu.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-4 lg:grid-cols-2" data-testid="marketing-initiatives-experiments-panel">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-sm">
            <Megaphone className="size-4 text-[#2457D6]" aria-hidden="true" /> Chiến dịch tổng hợp đa nền tảng
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-xs">
          <ErrorNotice message={error || initiatives.error} />
          {notice && <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-2 text-emerald-900">{notice}</p>}
          <form onSubmit={e => void submitInitiative(e)} className="grid gap-2">
            <div className="grid gap-2 sm:grid-cols-2">
              <div className="grid gap-1">
                <Label htmlFor="init-code" className="text-[11px]">Mã chiến dịch *</Label>
                <Input id="init-code" required value={code} onChange={e => setCode(e.target.value)} placeholder="VD: Q1-IELTS-2027" data-testid="init-code-input" />
              </div>
              <div className="grid gap-1">
                <Label htmlFor="init-name" className="text-[11px]">Tên chiến dịch *</Label>
                <Input id="init-name" required value={displayName} onChange={e => setDisplayName(e.target.value)} placeholder="Tuyển sinh IELTS Quý 1" data-testid="init-name-input" />
              </div>
            </div>
            {syncedCampaigns.length > 0 && (
              <div className="flex items-center gap-1.5">
                <select
                  aria-label="Chọn chiến dịch đã đồng bộ để liên kết"
                  value={pickedInitCampaign}
                  onChange={(e) => setPickedInitCampaign(e.target.value)}
                  className="h-8 min-w-0 flex-1 rounded-md border border-input bg-background px-2 text-xs"
                >
                  <option value="">Chọn nhanh chiến dịch đã đồng bộ ({syncedCampaigns.length})…</option>
                  {syncedCampaigns.map((c) => {
                    const ref = `${c.provider}:${c.entityId}`;
                    return (
                      <option key={`${c.provider}:${c.entityId}:${c.currency}`} value={ref}>
                        [{reportingProviders[c.provider] ?? c.provider}] {c.displayName || c.entityId}
                      </option>
                    );
                  })}
                </select>
                <Button type="button" size="sm" variant="outline" className="h-8 gap-1 px-2 text-xs" onClick={appendSyncedCampaignRef} disabled={!pickedInitCampaign}>
                  <Plus className="size-3" /> Thêm
                </Button>
              </div>
            )}
            <Input value={campaigns} onChange={e => setCampaigns(e.target.value)} placeholder="Danh sách chiến dịch liên kết (chọn ở trên hoặc nhập thủ công)" />
            <div className="flex justify-end">
              <Button type="submit" size="sm" disabled={busy} data-testid="init-create-submit">Tạo chiến dịch tổng hợp</Button>
            </div>
          </form>
          {(initiatives.data?.items ?? []).length === 0 ? (
            <EmptyState title="Chưa có chiến dịch tổng hợp">Gom các campaign Meta/TikTok/Google vào một mục tiêu kinh doanh chung.</EmptyState>
          ) : (
            <ul className="space-y-2">
              {(initiatives.data?.items ?? []).map(i => (
                <li key={i.id} className="rounded-lg border p-2.5" data-testid={`initiative-row-${i.id}`}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[#17233B]">{i.displayName}</span>
                    <Badge variant="outline">{i.code}</Badge>
                  </div>
                  {i.linkedCampaignRefs.length > 0 && (
                    <p className="mt-1 text-[11px] text-muted-foreground">Liên kết: {i.linkedCampaignRefs.join(', ')}</p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-sm">
            <FlaskConical className="size-4 text-teal-700" aria-hidden="true" /> Nhật ký thí nghiệm tối ưu quảng cáo
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-xs">
          <form onSubmit={e => void submitExperiment(e)} className="grid gap-2">
            <div className="grid gap-2 sm:grid-cols-2">
              <select value={provider} onChange={e => setProvider(e.target.value)} className="h-9 rounded-md border bg-background px-2 text-xs">
                <option value="meta-ads">Meta Ads</option>
                <option value="tiktok-ads">TikTok Ads</option>
                <option value="google-ads">Google Ads</option>
              </select>
              {providerCampaignOptions.length > 0 ? (
                <select
                  aria-label="Chọn chiến dịch áp dụng thí nghiệm"
                  value={providerCampaignOptions.some((c) => `${c.provider}:${c.entityId}` === targetRef) ? targetRef : ''}
                  onChange={(e) => { if (e.target.value) setTargetRef(e.target.value); }}
                  className="h-9 rounded-md border bg-background px-2 text-xs"
                >
                  <option value="">Chọn chiến dịch {reportingProviders[provider as keyof typeof reportingProviders] ?? provider}…</option>
                  {providerCampaignOptions.map((c) => (
                    <option key={`${c.entityId}:${c.currency}`} value={`${c.provider}:${c.entityId}`}>
                      {c.displayName || c.entityId}
                    </option>
                  ))}
                </select>
              ) : (
                <div className="flex items-center text-[11px] text-muted-foreground">Nhập hoặc chọn từ Hàng đợi tối ưu</div>
              )}
            </div>
            <Input required value={targetRef} onChange={e => setTargetRef(e.target.value)} placeholder="Mã campaign/adset áp dụng *" data-testid="exp-target-input" />
            <Input required value={hypothesis} onChange={e => setHypothesis(e.target.value)} placeholder="Giả thuyết & hành động tối ưu thủ công *" data-testid="exp-hypothesis-input" />
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1 text-[11px] text-muted-foreground">
                <ShieldCheck className="size-3.5 text-teal-700" aria-hidden="true" /> Chỉ ghi nhận nội bộ · không tự ghi lên nền tảng quảng cáo
              </span>
              <Button type="submit" size="sm" disabled={busy} data-testid="exp-create-submit">Ghi nhận thí nghiệm</Button>
            </div>
          </form>
          {(experiments.data?.items ?? []).map(exp => (
            <div key={exp.id} className="rounded-lg border p-2.5" data-testid={`experiment-row-${exp.id}`}>
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-[#17233B]">{exp.targetEntityRef}</span>
                <Badge variant="secondary">
                  {exp.provider === 'meta-ads' ? 'Meta Ads' : exp.provider === 'tiktok-ads' ? 'TikTok Ads' : exp.provider === 'google-ads' ? 'Google Ads' : exp.provider}
                </Badge>
              </div>
              <p className="mt-1 text-muted-foreground">{exp.hypothesis}</p>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
