import { ArrowRight, ArrowRightLeft, Clock, ExternalLink, Flame } from 'lucide-react';
import { Link } from 'react-router';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { StatusChip } from '@/design-system/components';
import { formatLeadStatus, formatShortCode, formatStageAgeVi, formatStageLabel, isRawUuid } from '@/design-system/terminology';
import { formatVnd, type CrmDealRecord, type CrmPipelineStage } from '@/api/crm-types';
import { resolveAssigneeDisplayName, type AuthorizedAssigneeEntry } from './assignee-display';

export function formatDealExpectedValue(minor?: number | null): string {
  if (typeof minor !== 'number' || !Number.isFinite(minor)) return 'Chưa ước tính';
  return formatVnd(minor);
}

export function PipelineDealCard({
  deal,
  dealId,
  checked,
  canManage,
  canIntake,
  busy,
  nextStage,
  assigneeDirectory,
  currentUserId,
  onToggleSelect,
  onOpenTransition,
  onAdvanceNext,
}: {
  readonly deal: CrmDealRecord;
  readonly dealId: string;
  readonly checked: boolean;
  readonly canManage: boolean;
  readonly canIntake: boolean;
  readonly busy: boolean;
  readonly nextStage?: CrmPipelineStage;
  readonly assigneeDirectory: ReadonlyMap<string, AuthorizedAssigneeEntry>;
  readonly currentUserId?: string;
  readonly onToggleSelect: (id: string) => void;
  readonly onOpenTransition: (deal: CrmDealRecord) => void;
  readonly onAdvanceNext: (deal: CrmDealRecord, nextStageKey: string) => void;
}) {
  const leadLabel =
    deal.leadDisplayName?.trim() ||
    (isRawUuid(deal.leadId) ? formatShortCode(deal.leadId) : deal.leadId);
  const leadStatus = deal.canonicalLeadStatus ? formatLeadStatus(deal.canonicalLeadStatus) : null;
  const nextStageKey = nextStage ? (nextStage.stageKey ?? nextStage.key) : '';

  const isRotting = Boolean(deal.rotting?.isRotting);
  const isWarning = Boolean(deal.rotting?.isWarning);

  return (
    <Card
      className={
        isRotting
          ? 'border-rose-300 bg-rose-50/45 shadow-xs'
          : isWarning
            ? 'border-amber-200 bg-amber-50/25 shadow-xs'
            : 'border-border/80 bg-card shadow-xs'
      }
    >
      <CardContent className="space-y-2 p-3 text-xs">
        <div className="flex items-start gap-2">
          {canManage && dealId && (
            <input
              type="checkbox"
              aria-label={`Chọn cơ hội ${deal.title}`}
              checked={checked}
              onChange={() => onToggleSelect(dealId)}
              className="mt-0.5"
            />
          )}
          <p className="min-w-0 flex-1 font-semibold leading-5 text-foreground">{deal.title}</p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {deal.subStatusCategory && deal.subStatusCategory !== 'active' && (
            <StatusChip
              label={
                (deal.subStatusCategory === 'delay' ? 'Tạm hoãn' : 'Đã hủy') +
                (deal.subStatusReason ? `: ${deal.subStatusReason}` : '')
              }
              tone={deal.subStatusCategory === 'cancel' ? 'danger' : 'warning'}
            />
          )}
          {deal.rotting?.isRotting ? (
            <Badge variant="outline" className="gap-1 border-rose-200 bg-rose-50 text-[10px] text-rose-800">
              <Flame className="size-3" aria-hidden="true" /> Quá hạn {formatStageAgeVi(deal.rotting.daysInStage)}
            </Badge>
          ) : deal.rotting?.isWarning ? (
            <Badge variant="outline" className="gap-1 border-amber-200 bg-amber-50 text-[10px] text-amber-900">
              <Clock className="size-3" aria-hidden="true" /> Cảnh báo {formatStageAgeVi(deal.rotting.daysInStage)}
            </Badge>
          ) : typeof deal.rotting?.daysInStage === 'number' ? (
            <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
              <Clock className="size-3" aria-hidden="true" /> {formatStageAgeVi(deal.rotting.daysInStage)}
            </span>
          ) : null}
          {deal.episodeKind && deal.episodeKind !== 'initial' && (
            <Badge variant="secondary" className="text-[10px]">
              {deal.episodeKind === 'renewal' ? 'Gia hạn' : 'Tái mua'}
            </Badge>
          )}
        </div>

        <div className="space-y-1 text-muted-foreground">
          <p className="truncate">
            Khách hàng: <strong className="font-medium text-foreground">{leadLabel}</strong>
          </p>
          {deal.ownerUserId && (
            <p className="truncate">
              Phụ trách:{' '}
              <span className="font-medium text-foreground">
                {resolveAssigneeDisplayName(deal.ownerUserId, assigneeDirectory, { currentUserId })}
              </span>
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <p className="font-semibold tabular-nums text-foreground">
            {formatDealExpectedValue(deal.expectedValueMinor)}
          </p>
          {leadStatus && <StatusChip label={leadStatus.label} tone={leadStatus.tone} />}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-1.5 border-t border-border/60 pt-2">
          <Link
            to={`/leads/${encodeURIComponent(deal.leadId)}/show`}
            className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
          >
            Mở hồ sơ <ExternalLink className="size-3" aria-hidden="true" />
          </Link>
          {canIntake && dealId && (
            <div className="flex flex-wrap gap-1">
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-7 px-1.5 text-[11px]"
                disabled={busy}
                onClick={() => onOpenTransition(deal)}
                title="Đổi giai đoạn / Tạm hoãn / Hủy"
              >
                <ArrowRightLeft className="size-3" aria-hidden="true" />
              </Button>
              {nextStage && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 px-2 text-[11px]"
                  disabled={busy}
                  onClick={() => onAdvanceNext(deal, nextStageKey)}
                  data-testid={`advance-deal-${dealId}`}
                >
                  {formatStageLabel(nextStage.label)} <ArrowRight className="ml-1 size-3" aria-hidden="true" />
                </Button>
              )}
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
