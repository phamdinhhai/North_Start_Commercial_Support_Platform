import { useState } from 'react';
import { Link, useParams } from 'react-router';
import {
  AlertTriangle, ArrowLeft, ArrowRightLeft, CalendarPlus, FileText,
  Flag, Pencil, Phone, RefreshCw, ShieldCheck,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { northStart, useSession, type LeadDetail as BaseDetail } from '@/providers/north-start';
import type { CrmLeadContextResponse } from '@/api/crm-types';
import { ErrorNotice, useRemote } from '@/app/shared';
import { DisclosureSection, PageHeader, StatusChip } from '@/design-system/components';
import { formatLeadStatus, formatOutcomeLabel, formatUnavailableState } from '@/design-system/terminology';
import { SourceAssociationPanel } from './SourceAssociationPanel';
import { LeadQualificationPanel } from './LeadQualificationPanel';
import { ProtectedSalesContact } from './ProtectedSalesContact';
import { LeadCrmContextPanel } from './LeadCrmContextPanel';
import { LeadCareCockpitBar } from './LeadCareCockpitBar';
import { LeadSalesDecisionHeader } from './LeadSalesDecisionHeader';
import { LeadReadableAuditTimeline } from './LeadReadableAuditTimeline';
import { LeadOutcomesCard, LeadWorkItemsList } from './LeadWorkAndOutcomes';
import {AiCopilotPanel} from '@/modules/assist/AiCopilotPanel';
import { LeadHandoffLifecyclePanel } from './LeadHandoffLifecyclePanel';
import {LeadOrdersPanel} from '@/modules/revenue/LeadOrdersPanel';
import { resolveAssigneeDisplayName, type AuthorizedAssigneeEntry } from './assignee-display';
import { useAssigneeDirectory } from './use-assignee-directory';

type Detail = BaseDetail & { handoff?: { evidenceRefs: ReadonlyArray<{ envelopeId: string }> } };
type CurrentQualification = { item?: { leadId: string; decision: string; sourceEvidenceRef: string } };
type Action =
  | 'advance-contact' | 'advance-follow' | 'context' | 'handoff' | 'accept'
  | 'task' | 'contact' | 'outcome' | 'correct' | 'complete' | 'reschedule' | 'reopen';

const titles: Record<Action, string> = {
  'advance-contact': 'Bắt đầu liên hệ', 'advance-follow': 'Chuyển sang theo dõi',
  context: 'Bổ sung ngữ cảnh', handoff: 'Bàn giao cho Sales', accept: 'Nhận bàn giao',
  task: 'Tạo công việc tiếp theo', contact: 'Ghi nhận lần liên hệ', outcome: 'Ghi nhận kết quả tư vấn',
  correct: 'Đính chính kết quả', complete: 'Hoàn thành công việc', reschedule: 'Dời lịch công việc', reopen: 'Mở công việc kế tiếp',
};

const CHANNEL_LABELS: Readonly<Record<string, string>> = {
  phone: 'Điện thoại', message: 'Tin nhắn', email: 'Email', other: 'Kênh khác',
  zalo_personal: 'Zalo cá nhân', zalo: 'Zalo', facebook: 'Facebook', tiktok: 'TikTok', pancake: 'Pancake',
};

const RESULT_LABELS: Readonly<Record<string, string>> = {
  reached: 'Đã liên hệ được', 'no-answer': 'Không trả lời', 'left-message': 'Đã để lại lời nhắn', unknown: 'Chưa xác định',
};

function truthLabel(status?: string): string {
  if (!status || status.toLowerCase() === 'unknown') return formatUnavailableState('incomplete_data');
  if (status.toLowerCase() === 'recorded') return 'Đã ghi nhận';
  if (status.toLowerCase() === 'verified') return 'Đã xác minh';
  return status;
}

export function LeadDetail() {
  const { id = '' } = useParams();
  const { session } = useSession();
  const assigneeDirectory = useAssigneeDirectory();
  const [revision, setRevision] = useState(0);
  const [qualificationRevision, setQualificationRevision] = useState(0);
  const { data: d, error, loading } = useRemote<Detail>('/v1/pilot/leads/' + encodeURIComponent(id), revision, { redirectOnForbidden: true });
  const { data: crmContext } = useRemote<CrmLeadContextResponse>('/v1/crm/leads/' + encodeURIComponent(id) + '/context', revision);
  const [command, setCommand] = useState<{ action: Action; target?: string } | null>(null);
  const [tab, setTab] = useState('context');
  const [message, setMessage] = useState('');

  const owner = d?.lead.owner === session.context?.userId && ['admin', 'manager', 'sales'].includes(session.context?.role ?? '');
  const { data: qualification } = useRemote<CurrentQualification>(
    d?.isSynthetic ? '/v1/pilot/leads/' + encodeURIComponent(id) + '/qualification' : null,
    revision + qualificationRevision,
  );
  const qualifiedRef =
    qualification?.item?.leadId === id &&
    qualification.item.decision === 'qualified' &&
    qualification.item.sourceEvidenceRef !== d?.sourceEnvelopeId
      ? qualification.item.sourceEvidenceRef
      : undefined;
  const handoffRef =
    qualifiedRef && d?.handoff?.evidenceRefs.some(ref => ref.envelopeId === qualifiedRef) ? qualifiedRef : undefined;
  const isSalesOwner = owner && session.context?.role === 'sales';
  const reload = () => setRevision(v => v + 1);

  if (loading) return <p className="text-sm text-muted-foreground">Đang tải hồ sơ khách tiềm năng…</p>;
  if (!d) return <ErrorNotice message={error} />;

  const leadStatus = formatLeadStatus(d.lead.status);
  const latestOutcome = d.outcomes.length ? d.outcomes[d.outcomes.length - 1]?.value : undefined;
  const closedOutcome = ['won', 'lost'].includes(d.lead.status.toLowerCase())
    ? d.lead.status
    : latestOutcome && ['won', 'lost'].includes(latestOutcome.toLowerCase()) ? latestOutcome : null;
  const supersededIds = new Set(d.workItems.map(w => w.supersedesWorkId));
  const openWorkCount = d.workItems.filter(w => !supersededIds.has(w.id) && ['open', 'accepted', 'proposed'].includes(w.status.toLowerCase())).length;
  const openDealCount = (crmContext?.deals ?? []).filter(deal => deal.subStatusCategory !== 'cancel' && !/(^|_)(won|lost|closed)(_|$)/i.test(deal.stageKey)).length;
  const openSummaryParts = [openWorkCount > 0 ? `${openWorkCount} công việc` : null, openDealCount > 0 ? `${openDealCount} cơ hội` : null].filter(Boolean);

  return (
    <div className="space-y-4">
      <Link to="/leads" className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground">
        <ArrowLeft className="size-3.5" aria-hidden="true" /> Quay lại Khách tiềm năng
      </Link>

      <PageHeader
        title={d.lead.displayName}
        meta={
          <div className="flex flex-wrap items-center gap-1.5">
            <StatusChip label={leadStatus.label} tone={leadStatus.tone} />
            {d.isSynthetic && <StatusChip label="Dữ liệu giả lập" tone="warning" />}
            <StatusChip label={`Doanh thu: ${formatUnavailableState('revenue_unknown')}`} tone="neutral" dot={false} />
          </div>
        }
        actions={
          <Button variant="outline" size="sm" onClick={reload}>
            <RefreshCw className="mr-1.5 size-3.5" aria-hidden="true" /> Làm mới
          </Button>
        }
      />

      <ErrorNotice message={error} />
      {message && (
        <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-sm text-emerald-900">
          {message}
        </p>
      )}
      {closedOutcome && openSummaryParts.length > 0 && (
        <div data-testid="outcome-open-exception-notice" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-300 bg-amber-50/90 px-4 py-3 text-sm text-amber-950">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-700" aria-hidden="true" />
            <p className="leading-5">
              Hồ sơ đã ghi nhận kết quả <strong>{formatOutcomeLabel(closedOutcome).label}</strong> nhưng vẫn còn <strong>{openSummaryParts.join(' và ')}</strong> đang mở — cần rà soát hoàn tất hoặc đóng.
            </p>
          </div>
          <Button type="button" size="sm" variant="outline" className="border-amber-300 bg-white text-amber-950 hover:bg-amber-100" onClick={() => setTab('work')}>
            Mở tab Công việc
          </Button>
        </div>
      )}

      <LeadSalesDecisionHeader detail={d} assignees={assigneeDirectory} userId={session.context?.userId} onOpenWork={() => setTab('work')} onOpenHistory={() => setTab('history')} />
      <LeadCareCockpitBar leadId={id} revision={revision} onMutated={reload} />

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="min-w-0">
          <Tabs value={tab} onValueChange={value => setTab(String(value))}>
            <TabsList className="mb-4">
              <TabsTrigger value="context">Ngữ cảnh</TabsTrigger>
              <TabsTrigger value="work">Công việc ({d.workItems.length})</TabsTrigger>
              <TabsTrigger value="history">Lịch sử &amp; Bằng chứng</TabsTrigger>
            </TabsList>

            <TabsContent value="context" className="space-y-4">
              <Card>
                <CardHeader className="flex-row items-center justify-between gap-2">
                  <CardTitle className="flex items-center gap-2 text-base">
                    <FileText className="size-4 text-primary" aria-hidden="true" /> Ngữ cảnh tư vấn
                  </CardTitle>
                  <Button size="sm" variant="ghost" disabled={!owner} onClick={() => setCommand({ action: 'context' })}>
                    <Pencil className="mr-1.5 size-3.5" aria-hidden="true" /> Bổ sung
                  </Button>
                </CardHeader>
                <CardContent>
                  <p className="whitespace-pre-wrap text-sm leading-6">
                    {typeof d.currentContext === 'object'
                      ? d.currentContext?.text || 'Chưa có ngữ cảnh được ghi nhận.'
                      : d.currentContext || 'Chưa có ngữ cảnh được ghi nhận.'}
                  </p>
                </CardContent>
              </Card>

              <ContactHistory id={id} revision={revision} />
              <LeadCrmContextPanel leadId={id} revision={revision}/>
              {(d.isSynthetic || Boolean(qualification?.item)) && <LeadQualificationPanel leadId={id} version={d.version} sourceEvidenceRef={d.sourceEnvelopeId} onQualified={() => setQualificationRevision(v => v + 1)} />}
              {isSalesOwner && handoffRef && (
                <ProtectedSalesContact key={id + ':' + d.version + ':' + handoffRef} leadId={id} evidenceRef={handoffRef} />
              )}

              <LeadOutcomesCard outcomes={d.outcomes} owner={owner} assignees={assigneeDirectory} onCorrect={target => setCommand({ action: 'correct', target })} />
              <DisclosureSection title="Đơn hàng & thanh toán" summary="Ghi nhận đơn hàng và chứng từ đối soát">
                <LeadOrdersPanel leadId={id} revision={revision}/>
              </DisclosureSection>
            </TabsContent>

            <TabsContent value="work">
              <LeadWorkItemsList workItems={d.workItems} owner={owner} currentUserId={session.context?.userId} onAccept={target => setCommand({ action: 'accept', target })} onComplete={target => setCommand({ action: 'complete', target })} onReschedule={target => setCommand({ action: 'reschedule', target })} onReopen={target => setCommand({ action: 'reopen', target })} />
            </TabsContent>

            <TabsContent value="history" className="space-y-4">
              <LeadReadableAuditTimeline key={id} leadId={id} revision={revision} canInspectRaw={['admin', 'manager'].includes(session.context?.role ?? '')} assignees={assigneeDirectory} technicalMeta={{ leadId: id, version: d.version, sourceEnvelopeId: d.sourceEnvelopeId }} />
              <SourceAssociationPanel leadId={id} leadOwnerUserId={d.lead.owner}/>
            </TabsContent>
          </Tabs>
        </div>

        <aside className="min-w-0 space-y-4">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base">Trách nhiệm &amp; hành động</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <dl className="grid gap-3 text-sm">
                <div>
                  <dt className="text-xs text-muted-foreground">Người phụ trách</dt>
                  <dd className="mt-0.5 break-words font-medium text-foreground">
                    {resolveAssigneeDisplayName(d.lead.owner, assigneeDirectory, { emptyLabel: formatUnavailableState('unassigned'), includeRole: true, currentUserId: session.context?.userId })}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">Người nhận bàn giao</dt>
                  <dd className="mt-0.5 break-words text-foreground">
                    {resolveAssigneeDisplayName(d.lead.handoffRecipient, assigneeDirectory, { emptyLabel: 'Chưa bàn giao', includeRole: true, currentUserId: session.context?.userId })}
                  </dd>
                </div>
              </dl>

              <div className="grid gap-2">
                {d.lead.status === 'Accepted' && <Button variant="outline" disabled={!owner} onClick={() => setCommand({ action: 'advance-contact' })}>Bắt đầu liên hệ</Button>}
                {d.lead.status === 'Contacting' && <Button variant="outline" disabled={!owner} onClick={() => setCommand({ action: 'advance-follow' })}>Chuyển sang theo dõi</Button>}
                <Button disabled={!owner} onClick={() => setCommand({ action: 'handoff' })}><ArrowRightLeft className="mr-1.5 size-4" aria-hidden="true" /> Bàn giao Sales</Button>
                <Button variant="outline" disabled={!owner} onClick={() => setCommand({ action: 'task' })}><CalendarPlus className="mr-1.5 size-4" aria-hidden="true" /> Tạo công việc</Button>
                <Button variant="outline" disabled={!owner} onClick={() => setCommand({ action: 'contact' })}><Phone className="mr-1.5 size-4" aria-hidden="true" /> Ghi nhận liên hệ</Button>
                <Button variant="outline" disabled={!owner || !['FollowUp','Follow-up','Unknown'].includes(d.lead.status)} onClick={() => setCommand({ action: 'outcome' })}><Flag className="mr-1.5 size-4" aria-hidden="true" /> Ghi nhận kết quả</Button>
              </div>

              {!owner && (
                <p className="text-xs leading-5 text-muted-foreground">
                  Chỉ nhân sự phụ trách mới được cập nhật hồ sơ này. Người được bàn giao có thể xác nhận tiếp nhận trong tab Công việc.
                </p>
              )}
            </CardContent>
          </Card>

          {/* Contextual AI Copilot at point-of-work (§37) */}
          <AiCopilotPanel mode="lead" leadId={id}/>
          <LeadHandoffLifecyclePanel leadId={id} canMutate={owner || session.context?.role === 'admin' || session.context?.role === 'manager'} />

          <div className="rounded-xl border border-border/80 bg-muted/25 p-4 text-xs leading-5 text-muted-foreground">
            <div className="mb-1.5 flex items-center gap-1.5 font-semibold text-foreground">
              <ShieldCheck className="size-4 text-primary" aria-hidden="true" />
              <span>Bằng chứng trước, kết luận sau</span>
            </div>
            Hệ thống giữ nguyên trạng thái chưa đủ dữ liệu khi thiếu bằng chứng xác minh và không tự động gộp hồ sơ hay tự xác nhận doanh thu.
          </div>
        </aside>
      </div>

      {command && (
        <CommandDialog
          key={command.action + (command.target ?? '')}
          id={id}
          detail={d}
          evidenceRef={command.action === 'handoff' ? qualifiedRef : command.action === 'contact' ? handoffRef : undefined}
          command={command}
          close={() => setCommand(null)}
          done={() => {
            setCommand(null);
            reload();
            setMessage('Đã ghi nhận thay đổi. Lịch sử trước đó vẫn được bảo toàn.');
          }}
        />
      )}
    </div>
  );
}

function ContactHistory({ id, revision }: { readonly id: string; readonly revision: number }) {
  const { data } = useRemote<any>('/v1/pilot/leads/' + id + '/contact-attempts?limit=50', revision);
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Phone className="size-4 text-primary" aria-hidden="true" /> Lịch sử liên hệ
        </CardTitle>
      </CardHeader>
      <CardContent>
        {data?.items?.length ? (
          <div className="space-y-3">
            {data.items.map((a: any) => (
              <div key={a.id} className="border-b border-border/70 pb-3 text-sm last:border-b-0 last:pb-0">
                <p className="font-medium text-foreground">
                  {CHANNEL_LABELS[a.channel] ?? a.channel} · {RESULT_LABELS[a.claimedResult] ?? a.claimedResult}
                </p>
                <p className="mt-1 text-muted-foreground">{a.reason}</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {a.occurredAt === 'unknown'
                    ? 'Thời điểm: Chưa rõ'
                    : new Date(a.occurredAt).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' })} · Do nhân sự ghi nhận
                </p>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">Chưa ghi nhận lần liên hệ. Không có tin nhắn nào được gửi từ màn hình này.</p>
        )}
        <div className="mt-3 rounded-lg bg-muted/35 px-3 py-2 text-xs leading-5 text-muted-foreground">
          Nguồn hội thoại: {truthLabel(data?.truth?.conversationSource?.status)} · Kênh tiếp nhận: {truthLabel(data?.truth?.acquisitionLineage?.status)} · Phân bổ doanh thu: {truthLabel(data?.truth?.revenueAttribution?.status)}
        </div>
      </CardContent>
    </Card>
  );
}

function CommandDialog({
  id, detail, evidenceRef, command, close, done,
}: {
  readonly id: string;
  readonly detail: Detail;
  readonly evidenceRef?: string;
  readonly command: { action: Action; target?: string };
  readonly close: () => void;
  readonly done: () => void;
}) {
  const { action, target } = command;
  const [operationKey] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState(false);
  const { data: assignees } = useRemote<{ items: Array<AuthorizedAssigneeEntry> }>(
    action === 'handoff' ? '/v1/pilot/assignees' : null,
  );

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    const form = new FormData(event.currentTarget);
    const value = (name: string) => String(form.get(name) ?? '').trim();
    const reason = value('reason');
    let path = '';
    let body: Record<string, unknown> = { reason };
    try {
      if (action === 'advance-contact' || action === 'advance-follow') {
        path = '/commands/advance';
        body.to = action === 'advance-contact' ? 'Contacting' : 'Follow-up';
      }
      if (action === 'context') { path = '/context'; body.text = value('text'); }
      if (action === 'handoff') {
        path = '/commands/handoff';
        Object.assign(body, {
          context: value('context'), proposedAction: value('action'),
          recipientUserId: value('recipient'), responsibleParty: 'internal', origin: 'explicit-request',
        });
      }
      if (action === 'accept') { path = '/commands/accept'; body.workId = target; }
      if (action === 'task') { path = '/next-actions'; body.action = value('action'); }
      if (['task', 'handoff', 'reopen'].includes(action) && value('dueAt')) body.dueAt = new Date(value('dueAt')).toISOString();
      if (action === 'contact') {
        path = '/contact-attempts';
        Object.assign(body, {
          occurredAt: 'unknown', channel: value('channel'),
          claimedResult: value('claimedResult'), followUpImplication: value('followUpImplication'),
        });
      }
      if (evidenceRef && form.get('citeQualifiedEvidence') === 'on' && (action === 'handoff' || action === 'contact')) body.evidenceRef = evidenceRef;
      if (action === 'outcome' || action === 'correct') {
        path = action === 'correct' ? '/outcomes/' + target + '/correct' : '/commands/outcome';
        body.value = value('value');
      }
      if (action === 'complete') {
        path = '/next-actions/' + target + '/complete';
        body = { evidence: 'declared', declaration: value('declaration'), confirmed: form.get('confirmed') === 'on' };
      }
      if (action === 'reschedule') { path = '/next-actions/' + target + '/reschedule'; body.newDueAt = new Date(value('dueAt')).toISOString(); }
      if (action === 'reopen') path = '/next-actions/' + target + '/reopen';
      await northStart.command(id, detail.version, path, body, operationKey);
      done();
    } catch (e: any) {
      setError(e.status === 409 ? 'Hồ sơ đã thay đổi. Đóng hộp thoại, làm mới và kiểm tra lại trước khi ghi. Không tự gửi lại.' : e.message);
      setConflict(e.status === 409 || !e.status);
    } finally {
      setBusy(false);
    }
  }

  const field = (name: string, label: string, multiline = false, required = true, defaultValue = '') => (
    <div className="grid gap-1.5">
      <Label htmlFor={name}>{label}</Label>
      {multiline
        ? <Textarea id={name} name={name} required={required} defaultValue={defaultValue} rows={3} maxLength={16000} />
        : <Input id={name} name={name} required={required} defaultValue={defaultValue} maxLength={2000} />}
    </div>
  );

  return (
    <Dialog open onOpenChange={open => { if (!open && !busy) close(); }}>
      <DialogContent className="max-h-[90svh] overflow-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{titles[action]}</DialogTitle>
          <DialogDescription>
            {detail.isSynthetic ? 'Thao tác trên Lead giả lập' : 'Thao tác trên Lead vận hành'} · Có lưu lịch sử kiểm toán
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          <ErrorNotice message={error} />
          {action === 'context' && field('text', 'Ngữ cảnh mới', true, true, typeof detail.currentContext === 'string' ? detail.currentContext : detail.currentContext?.text ?? '')}
          {action === 'handoff' && (
            <>
              <div className="grid gap-1.5">
                <Label htmlFor="recipient">Người nhận</Label>
                <select id="recipient" name="recipient" required className="h-10 rounded-md border px-3 text-sm">
                  {assignees?.items.map(a => (
                    <option key={a.userId} value={a.userId}>{resolveAssigneeDisplayName(a.userId, assignees.items, { includeRole: true })}</option>
                  ))}
                </select>
              </div>
              {field('context', 'Ngữ cảnh bàn giao', true)}
              {field('action', 'Hành động đề xuất', true)}
            </>
          )}
          {action === 'task' && field('action', 'Công việc cần thực hiện', true)}
          {['task', 'handoff', 'reschedule', 'reopen'].includes(action) && (
            <div className="grid gap-1.5">
              <Label htmlFor="dueAt">Thời hạn {action === 'reschedule' ? '' : '(tùy chọn)'}</Label>
              <Input type="datetime-local" id="dueAt" name="dueAt" required={action === 'reschedule'} />
            </div>
          )}
          {action === 'contact' && (
            <>
              <div className="grid grid-cols-2 gap-3">
                <div className="grid gap-1.5">
                  <Label htmlFor="channel">Kênh liên hệ</Label>
                  <select className="h-10 rounded-md border px-3 text-sm" id="channel" name="channel">
                    <option value="phone">Điện thoại</option>
                    <option value="message">Tin nhắn (nhân sự tự ghi nhận)</option>
                    <option value="zalo_personal">Zalo cá nhân</option>
                    <option value="email">Email</option>
                    <option value="meeting">Họp / Trao đổi</option>
                    <option value="appointment">Lịch hẹn tư vấn</option>
                    <option value="offline_visit">Gặp trực tiếp tại cơ sở</option>
                    <option value="other">Khác</option>
                  </select>
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor="claimedResult">Kết quả theo người ghi</Label>
                  <select className="h-10 rounded-md border px-3 text-sm" id="claimedResult" name="claimedResult">
                    <option value="unknown">Chưa rõ</option>
                    <option value="reached">Đã liên hệ được</option>
                    <option value="no-answer">Không trả lời</option>
                    <option value="left-message">Đã để lại lời nhắn</option>
                  </select>
                </div>
              </div>
              {field('followUpImplication', 'Đề xuất bước theo dõi tiếp theo (không tự tạo công việc)', true)}
            </>
          )}
          {evidenceRef && (
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="citeQualifiedEvidence" defaultChecked /> Dẫn bằng chứng Meta đã xác nhận
            </label>
          )}
          {['outcome', 'correct'].includes(action) && (
            <div className="grid gap-1.5">
              <Label htmlFor="value">Kết quả (không phải doanh thu xác minh)</Label>
              <select id="value" name="value" className="h-10 rounded-md border px-3 text-sm">
                <option value="Unknown">Chưa xác định</option>
                <option value="Won">Chốt thành công</option>
                <option value="Lost">Không thành công</option>
              </select>
            </div>
          )}
          {action === 'complete' ? (
            <>
              {field('declaration', 'Tuyên bố hoàn thành của tôi', true)}
              <label className="flex items-start gap-2 text-sm">
                <input name="confirmed" type="checkbox" required className="mt-1" />
                Tôi xác nhận đây là tuyên bố của mình, không phải bằng chứng hệ thống tự quan sát.
              </label>
            </>
          ) : field('reason', 'Lý do ghi nhận', true)}
          <div className="flex justify-end gap-3 border-t pt-4">
            <Button type="button" variant="outline" disabled={busy} onClick={close}>Đóng</Button>
            <Button type="submit" disabled={busy || conflict}>{busy ? 'Đang ghi…' : 'Ghi nhận'}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
