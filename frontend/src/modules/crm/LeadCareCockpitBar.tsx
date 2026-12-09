import { useEffect, useMemo, useState } from 'react';
import { ArrowRightLeft, Clock, Flame, History, LayoutGrid, PauseCircle, ShieldAlert, XCircle } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { northStart, NorthStartPermissionProvider, useSession } from '@/providers/north-start';
import {
  formatVnd,
  LAYOUT_PRESET_LABELS,
  resolveProfileCustomFields,
  resolveProfileStages,
  type CrmCockpitLayoutPreset,
  type CrmDealRecord,
  type CrmDealStageHistoryEntry,
  type CrmLeadContextResponse,
  type CrmProfileResponse,
  type CrmSubStatusCategory,
} from '@/api/crm-types';
import { StageTransitionDialog } from './StageTransitionDialog';

function resolveDealId(deal: CrmDealRecord): string {
  return deal.dealId ?? deal.id ?? '';
}

function subStatusBadgeClass(category?: CrmSubStatusCategory | null): string {
  if (category === 'delay') return 'border-amber-300 bg-amber-50 text-amber-900';
  if (category === 'cancel') return 'border-red-300 bg-red-50 text-red-900';
  return 'border-teal-200 bg-teal-50 text-teal-900';
}

function subStatusLabel(category?: CrmSubStatusCategory | null): string {
  if (category === 'delay') return 'Tạm hoãn';
  if (category === 'cancel') return 'Đã hủy';
  return 'Đang xử lý';
}

export function LeadCareCockpitBar({
  leadId,
  revision,
  onMutated,
}: {
  readonly leadId: string;
  readonly revision: number;
  readonly onMutated: () => void;
}) {
  const { session, generation } = useSession();
  const canOperate = NorthStartPermissionProvider.canIntake(session);

  const [profile, setProfile] = useState<CrmProfileResponse | null>(null);
  const [context, setContext] = useState<CrmLeadContextResponse | null>(null);
  const [selectedDealId, setSelectedDealId] = useState<string>('');
  const [dialogState, setDialogState] = useState<{
    deal: CrmDealRecord;
    targetStageKey?: string;
    subStatusCategory?: CrmSubStatusCategory;
  } | null>(null);
  const [notice, setNotice] = useState('');
  const [showHistory, setShowHistory] = useState(false);
  const [historyItems, setHistoryItems] = useState<readonly CrmDealStageHistoryEntry[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [localRev, setLocalRev] = useState(0);

  useEffect(() => {
    setNotice('');
    setDialogState(null);
    setShowHistory(false);
    setHistoryItems([]);
  }, [leadId, generation]);

  useEffect(() => {
    let alive = true;
    const controller = new AbortController();
    if (!leadId) return () => { alive = false; controller.abort(); };

    Promise.allSettled([
      northStart.request<CrmProfileResponse>('/v1/crm/profile', { signal: controller.signal, redirectOnForbidden: false }),
      northStart.request<CrmLeadContextResponse>(`/v1/crm/leads/${encodeURIComponent(leadId)}/context`, {
        signal: controller.signal,
        redirectOnForbidden: false,
      }),
    ]).then(([profRes, ctxRes]) => {
      if (!alive) return;
      if (profRes.status === 'fulfilled') setProfile(profRes.value);
      if (ctxRes.status === 'fulfilled') setContext(ctxRes.value);
    });

    return () => {
      alive = false;
      controller.abort();
    };
  }, [leadId, revision, localRev, generation]);

  const deals = context?.deals ?? [];
  const activeDeal = useMemo(() => {
    if (!deals.length) return null;
    return deals.find(d => resolveDealId(d) === selectedDealId) ?? deals[0];
  }, [deals, selectedDealId]);

  const stages = useMemo(
    () => resolveProfileStages(profile, activeDeal?.pipelineId),
    [profile, activeDeal?.pipelineId],
  );
  const customFields = useMemo(() => resolveProfileCustomFields(profile), [profile]);
  const layoutPreset: CrmCockpitLayoutPreset = profile?.layoutPreset ?? 'standard_cockpit';
  const existingFields = useMemo<Record<string, unknown>>(
    () => ({ ...(context?.customFields ?? {}), ...(context?.educationFields ?? {}) }),
    [context],
  );

  const currentStageIndex = activeDeal
    ? stages.findIndex(s => (s.stageKey ?? s.key) === activeDeal.stageKey)
    : -1;
  const nextStage = currentStageIndex >= 0 && currentStageIndex + 1 < stages.length
    ? stages[currentStageIndex + 1]
    : undefined;

  async function toggleHistory() {
    if (!activeDeal) return;
    if (showHistory) {
      setShowHistory(false);
      return;
    }
    const dealId = resolveDealId(activeDeal);
    if (!dealId) return;
    setShowHistory(true);
    setHistoryLoading(true);
    try {
      const res = await northStart.request<{ items?: CrmDealStageHistoryEntry[] }>(
        `/v1/crm/deals/${encodeURIComponent(dealId)}/history`,
        { redirectOnForbidden: false },
      );
      setHistoryItems(res.items ?? []);
    } catch {
      setHistoryItems([]);
    } finally {
      setHistoryLoading(false);
    }
  }

  if (!profile && !context) return null;

  const rotting = activeDeal?.rotting;
  const compact = layoutPreset === 'telesales_high_velocity';

  return (
    <Card
      className="mb-6 border-teal-200/80 bg-gradient-to-br from-slate-50/90 to-white"
      data-testid="lead-care-cockpit-bar"
      data-layout-preset={layoutPreset}
    >
      <CardContent className={compact ? 'space-y-3 p-4' : 'space-y-4 p-5'}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="outline" className="gap-1 bg-white text-xs" data-testid="cockpit-layout-preset">
              <LayoutGrid className="size-3.5 text-primary" />
              {LAYOUT_PRESET_LABELS[layoutPreset] ?? layoutPreset}
            </Badge>
            {/* Governance: ADR-011 Business Stage ≠ Canonical State; ADR-008 expected value ≠ Verified Revenue */}
            <Badge variant="secondary" className="gap-1 text-xs">
              <ShieldAlert className="size-3" />
              Giai đoạn cơ hội ≠ Trạng thái Lead
            </Badge>
            {profile?.configVersion !== undefined && (
              <Badge variant="outline" className="text-[11px]">Cấu hình v{profile.configVersion}</Badge>
            )}
          </div>
          {deals.length > 1 && (
            <select
              aria-label="Chọn cơ hội đang chăm sóc"
              value={activeDeal ? resolveDealId(activeDeal) : ''}
              onChange={e => { setSelectedDealId(e.target.value); setShowHistory(false); }}
              className="h-8 rounded-md border bg-white px-2.5 text-xs"
            >
              {deals.map(d => (
                <option key={resolveDealId(d)} value={resolveDealId(d)}>
                  {d.title} ({d.stageKey})
                </option>
              ))}
            </select>
          )}
        </div>

        {notice && (
          <p role="status" className="rounded-lg border border-teal-200 bg-teal-50 p-2.5 text-xs text-teal-900">
            {notice}
          </p>
        )}

        {activeDeal ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold text-foreground">{activeDeal.title}</span>
                  <Badge variant="outline" className={subStatusBadgeClass(activeDeal.subStatusCategory)} data-testid="cockpit-substatus-badge">
                    {subStatusLabel(activeDeal.subStatusCategory)}
                    {activeDeal.subStatusReason ? ` · ${activeDeal.subStatusReason}` : ''}
                  </Badge>
                  {rotting?.isRotting ? (
                    <Badge variant="outline" className="gap-1 border-red-300 bg-red-50 text-red-900" data-testid="cockpit-rotting-badge">
                      <Flame className="size-3" /> Quá hạn {rotting.daysInStage} ngày
                    </Badge>
                  ) : rotting?.isWarning ? (
                    <Badge variant="outline" className="gap-1 border-amber-300 bg-amber-50 text-amber-900" data-testid="cockpit-rotting-badge">
                      <Clock className="size-3" /> Cảnh báo {rotting.daysInStage} ngày
                    </Badge>
                  ) : typeof rotting?.daysInStage === 'number' ? (
                    <Badge variant="outline" className="gap-1 text-slate-600" data-testid="cockpit-rotting-badge">
                      <Clock className="size-3" /> {rotting.daysInStage} ngày tại tầng
                    </Badge>
                  ) : null}
                  {activeDeal.episodeKind && activeDeal.episodeKind !== 'initial' && (
                    <Badge variant="secondary" className="text-[11px]">
                      {activeDeal.episodeKind === 'renewal' ? 'Gia hạn' : 'Tái mua'}
                    </Badge>
                  )}
                </div>
                <p className="text-xs text-muted-foreground">
                  Dự kiến: <strong className="text-foreground">{formatVnd(activeDeal.expectedValueMinor)}</strong> · Chưa phải doanh thu xác thực
                </p>
              </div>

              {canOperate && (
                <div className="flex flex-wrap gap-2" data-testid="cockpit-quick-actions">
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => setDialogState({
                      deal: activeDeal,
                      targetStageKey: nextStage ? (nextStage.stageKey ?? nextStage.key) : activeDeal.stageKey,
                      subStatusCategory: 'active',
                    })}
                    data-testid="cockpit-move-stage-btn"
                  >
                    <ArrowRightLeft className="mr-1.5 size-3.5" /> Chuyển giai đoạn
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setDialogState({
                      deal: activeDeal,
                      targetStageKey: activeDeal.stageKey,
                      subStatusCategory: 'delay',
                    })}
                    data-testid="cockpit-delay-btn"
                  >
                    <PauseCircle className="mr-1.5 size-3.5" /> Đặt Delay
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setDialogState({
                      deal: activeDeal,
                      targetStageKey: activeDeal.stageKey,
                      subStatusCategory: 'cancel',
                    })}
                    data-testid="cockpit-cancel-btn"
                  >
                    <XCircle className="mr-1.5 size-3.5" /> Đánh dấu Cancel
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => void toggleHistory()}
                    data-testid="cockpit-deal-history-btn"
                  >
                    <History className="mr-1 size-3.5" /> Lịch sử tầng
                  </Button>
                </div>
              )}
            </div>

            <div className="flex flex-wrap gap-1.5" role="list" aria-label="Tiến độ giai đoạn Business Pipeline">
              {stages.map((stage, idx) => {
                const key = stage.stageKey ?? stage.key;
                const isCurrent = key === activeDeal.stageKey;
                const isPassed = currentStageIndex >= 0 && idx < currentStageIndex;
                return (
                  <button
                    key={key}
                    type="button"
                    disabled={!canOperate}
                    onClick={() => canOperate && setDialogState({ deal: activeDeal, targetStageKey: key, subStatusCategory: 'active' })}
                    className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs transition ${
                      isCurrent
                        ? 'border-primary bg-primary text-primary-foreground font-semibold'
                        : isPassed
                          ? 'border-teal-200 bg-teal-50 text-teal-900 hover:bg-teal-100'
                          : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                    }`}
                    data-testid={`cockpit-stage-pill-${key}`}
                  >
                    {stage.levelCode && (
                      <span className="rounded bg-black/10 px-1 py-0.5 font-mono text-[10px]">{stage.levelCode}</span>
                    )}
                    <span>{stage.label}</span>
                  </button>
                );
              })}
            </div>

            {showHistory && (
              <div className="rounded-lg border bg-white p-3 text-xs" data-testid="cockpit-deal-history">
                <p className="font-semibold text-muted-foreground">Lịch sử chuyển giai đoạn (chỉ bổ sung, không ghi đè)</p>
                <div aria-live="polite" aria-atomic="true">
                  {historyLoading && <p className="mt-1 text-muted-foreground">Đang tải lịch sử giai đoạn…</p>}
                </div>
                {!historyLoading && historyItems.length === 0 && (
                  <p className="mt-1 text-muted-foreground">Chưa ghi nhận chuyển giai đoạn nào.</p>
                )}
                {!historyLoading && historyItems.length > 0 && (
                  <ul className="mt-2 space-y-1.5">
                    {historyItems.map((entry, idx) => (
                      <li key={entry.historyId ?? entry.id ?? `${entry.toStageKey}-${idx}`} className="flex flex-wrap justify-between gap-2 border-b pb-1.5 last:border-b-0">
                        <span>
                          <strong>{entry.fromStageKey ?? 'Khởi tạo'}</strong> → <strong>{entry.toStageKey}</strong>
                          {entry.subStatusCategory ? ` (${entry.subStatusCategory}${entry.subStatusReason ? `: ${entry.subStatusReason}` : ''})` : ''}
                          {entry.reason ? ` — ${entry.reason}` : ''}
                        </span>
                        <span className="text-muted-foreground">
                          {entry.occurredAt ?? entry.createdAt ?? ''}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </>
        ) : (
          <p className="text-xs text-muted-foreground">
            Lead này chưa gắn cơ hội kinh doanh (Deal) nào trong Pipeline. Bạn vẫn có thể thực hiện đầy đủ các thao tác chăm sóc Lead bên dưới.
          </p>
        )}
      </CardContent>

      {dialogState && (
        <StageTransitionDialog
          deal={dialogState.deal}
          stages={stages}
          customFields={customFields}
          existingFieldValues={existingFields}
          initialTargetStageKey={dialogState.targetStageKey}
          initialSubStatusCategory={dialogState.subStatusCategory}
          onClose={() => setDialogState(null)}
          onCompleted={msg => {
            setDialogState(null);
            setNotice(msg);
            setLocalRev(v => v + 1);
            onMutated();
          }}
        />
      )}
    </Card>
  );
}
