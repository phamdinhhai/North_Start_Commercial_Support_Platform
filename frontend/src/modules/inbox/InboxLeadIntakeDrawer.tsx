import { useEffect, useRef, useState, type FormEvent } from 'react';
import { AlertTriangle, CheckCircle2, ExternalLink, GraduationCap, UserPlus } from 'lucide-react';
import { Link } from 'react-router';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { ErrorNotice } from '@/app/shared';
import { northStart, NorthStartPermissionProvider, useSession } from '@/providers/north-start';
import type { CrmIntakeResponse } from '@/api/crm-types';
import type { ProtectedConversationItem } from './protected-conversation-context';
import {
  hasResolvedDisplayName,
  inferIntakeSourceChannel,
  maskShortId,
  nativePlatformLabel,
  resolveConversationDisplayTitle,
} from './inbox-display-helpers';

function initialDisplayName(conversation: ProtectedConversationItem): string {
  return hasResolvedDisplayName(conversation) ? resolveConversationDisplayTitle(conversation) : '';
}

function latestCustomerUtterance(conversation: ProtectedConversationItem): string {
  const customerMsgs = conversation.messages.filter(m => m.speaker === 'customer' && !m.isRemoved && m.utterance?.trim());
  if (customerMsgs.length > 0) {
    return customerMsgs[customerMsgs.length - 1]!.utterance!.trim();
  }
  const anyMsgs = conversation.messages.filter(m => !m.isRemoved && m.utterance?.trim());
  return anyMsgs.length > 0 ? anyMsgs[anyMsgs.length - 1]!.utterance!.trim() : '';
}

function latestReceiptId(conversation: ProtectedConversationItem): string {
  const last = conversation.messages[conversation.messages.length - 1];
  return last?.receiptId || conversation.conversationId;
}

export function InboxLeadIntakeDrawer({
  conversation,
  onCreated,
}: {
  readonly conversation: ProtectedConversationItem;
  readonly onCreated?: (leadId: string) => void;
}) {
  const { session, generation } = useSession();
  const canIntake = NorthStartPermissionProvider.canIntake(session);

  const [open, setOpen] = useState(false);
  const [displayName, setDisplayName] = useState(() => initialDisplayName(conversation));
  const [phone, setPhone] = useState(() => conversation.customerProfile?.phoneNumbers?.[0] ?? '');
  const [email, setEmail] = useState(() => conversation.customerProfile?.emails?.[0] ?? '');
  const [sourceChannel, setSourceChannel] = useState(() =>
    inferIntakeSourceChannel(conversation.pagePlatform, conversation.provider),
  );
  const [utterance, setUtterance] = useState(() => latestCustomerUtterance(conversation));
  const [currentLevel, setCurrentLevel] = useState('');
  const [targetCourse, setTargetCourse] = useState('');
  const [learningGoal, setLearningGoal] = useState('');
  const [preferredSchedule, setPreferredSchedule] = useState('');
  const [expectedStartDate, setExpectedStartDate] = useState('');

  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<CrmIntakeResponse | null>(null);
  const epochRef = useRef(0);

  useEffect(() => {
    epochRef.current += 1;
    setOpen(false);
    setDisplayName(initialDisplayName(conversation));
    setPhone(conversation.customerProfile?.phoneNumbers?.[0] ?? '');
    setEmail(conversation.customerProfile?.emails?.[0] ?? '');
    setSourceChannel(inferIntakeSourceChannel(conversation.pagePlatform, conversation.provider));
    setUtterance(latestCustomerUtterance(conversation));
    setCurrentLevel('');
    setTargetCourse('');
    setLearningGoal('');
    setPreferredSchedule('');
    setExpectedStartDate('');
    setPending(false);
    setError('');
    setResult(null);
  }, [conversation.canonicalId, conversation.displayName, conversation.pagePlatform, generation]);

  if (!canIntake) return null;

  const externalRecordId = latestReceiptId(conversation);
  const platformLabel = nativePlatformLabel(conversation.pagePlatform, conversation.provider);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    if (!displayName.trim()) {
      setError('Vui lòng nhập tên học viên / khách tiềm năng do nhân viên xác nhận.');
      return;
    }

    const customFields: Record<string, string> = {};
    if (currentLevel.trim()) customFields.current_level = currentLevel.trim();
    if (targetCourse.trim()) customFields.target_course = targetCourse.trim();
    if (learningGoal.trim()) customFields.learning_goal = learningGoal.trim();
    if (preferredSchedule.trim()) customFields.preferred_schedule = preferredSchedule.trim();
    if (expectedStartDate.trim()) customFields.expected_start_date = expectedStartDate.trim();

    const payload: Record<string, unknown> = {
      intakeMode: 'conversation_link',
      displayName: displayName.trim(),
      sourceChannel,
      connectionId: conversation.connectionId,
      conversationId: conversation.conversationId,
      externalRecordId,
      ...(phone.trim() ? { phone: phone.trim() } : {}),
      ...(email.trim() ? { email: email.trim() } : {}),
      ...(utterance.trim() ? { utterance: utterance.trim() } : {}),
      ...(Object.keys(customFields).length > 0 ? { customFields } : {}),
    };

    const token = ++epochRef.current;
    const ticket = northStart.generation;
    setPending(true);
    setError('');
    try {
      const created = await northStart.request<CrmIntakeResponse>('/v1/crm/intake', {
        method: 'POST',
        body: JSON.stringify(payload),
        redirectOnForbidden: false,
      });
      if (token !== epochRef.current || ticket !== northStart.generation) return;
      setResult(created);
      onCreated?.(created.leadId);
    } catch (cause: any) {
      if (token !== epochRef.current || ticket !== northStart.generation) return;
      setError(cause?.status === 403
        ? 'Bạn không có quyền tạo Lead từ hội thoại này.'
        : cause?.message || 'Không thể tiếp nhận Lead từ hội thoại.');
    } finally {
      if (token === epochRef.current && ticket === northStart.generation) setPending(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-background p-2.5" data-testid="inbox-intake-bar">
      <div className="text-xs">
        <p className="font-semibold text-foreground">Chuyển đổi hội thoại thành Lead CRM</p>
        <p className="text-muted-foreground">
          Giữ nguyên bằng chứng nguồn ({platformLabel} · {conversation.pageName?.trim() || maskShortId(conversation.pageId)}) — không gửi tin nhắn ra ngoài.
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {result && (
          <Link
            to={`/leads/${encodeURIComponent(result.leadId)}/show`}
            className="inline-flex items-center gap-1 rounded-md border border-emerald-300 bg-emerald-50 px-2.5 py-1.5 text-xs font-semibold text-emerald-900 hover:bg-emerald-100"
            data-testid="inbox-created-lead-link"
          >
            <CheckCircle2 className="size-3.5" /> Mở Lead vừa tạo <ExternalLink className="size-3" />
          </Link>
        )}
        <Button
          type="button"
          size="sm"
          onClick={() => { setError(''); setOpen(true); }}
          data-testid="inbox-intake-trigger"
        >
          <UserPlus className="mr-1.5 size-4" /> Tạo Lead từ hội thoại
        </Button>
      </div>

      {open && (
        <Dialog open onOpenChange={next => { if (!next && !pending) setOpen(false); }}>
          <DialogContent className="max-h-[90svh] overflow-auto sm:max-w-lg" data-testid="inbox-intake-drawer">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <GraduationCap className="size-4 text-primary" /> Tiếp nhận Lead từ hội thoại
              </DialogTitle>
              <DialogDescription>
                Chế độ conversation_link · Liên kết bằng chứng nguồn mà không tự suy diễn danh tính Customer (I-01, I-08).
              </DialogDescription>
            </DialogHeader>

            {result ? (
              <div className="space-y-3 text-sm" data-testid="inbox-intake-result">
                <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-emerald-950">
                  <p className="flex items-center gap-2 font-semibold">
                    <CheckCircle2 className="size-4 text-emerald-700" />
                    Đã tạo Lead thành công: {result.displayName || result.leadId}
                  </p>
                  <p className="mt-1 font-mono text-xs">Lead ID: {result.leadId}</p>
                </div>
                {result.duplicateCandidates && result.duplicateCandidates.length > 0 && (
                  <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950">
                    <p className="flex items-center gap-1.5 font-semibold">
                      <AlertTriangle className="size-4 text-amber-700" />
                      Phát hiện {result.duplicateCandidates.length} hồ sơ có thể trùng (I-06 — không tự gộp)
                    </p>
                    <ul className="mt-1.5 space-y-1">
                      {result.duplicateCandidates.map((c, idx) => {
                        const cid = c.leadId ?? c.entityId ?? `candidate-${idx}`;
                        const isLeadCandidate = c.entityType !== 'customer' && Boolean(c.leadId ?? c.entityId);
                        return (
                          <li key={`${c.entityType ?? 'lead'}-${cid}-${idx}`} className="flex items-center justify-between gap-2">
                            <span>{c.displayName ?? cid}</span>
                            {isLeadCandidate ? (
                              <Link to={`/leads/${encodeURIComponent(cid)}/show`} className="underline">Kiểm tra</Link>
                            ) : (
                              <Link to="/customers" className="underline">Khách hàng 360</Link>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}
                <div className="flex justify-end gap-2 border-t pt-3">
                  <Button type="button" variant="outline" onClick={() => setOpen(false)}>Đóng</Button>
                  <Button render={<Link to={`/leads/${encodeURIComponent(result.leadId)}/show`} />}>
                    Mở hồ sơ Lead <ExternalLink className="ml-1 size-3.5" />
                  </Button>
                </div>
              </div>
            ) : (
              <form className="space-y-3" onSubmit={event => void submit(event)}>
                <ErrorNotice message={error} />
                <div className="flex flex-wrap gap-1.5 rounded-md border bg-muted/30 p-2.5 text-[11px] text-muted-foreground">
                  <Badge variant="outline">Nền tảng: {platformLabel}</Badge>
                  <Badge variant="outline">Trang: {conversation.pageName?.trim() || maskShortId(conversation.pageId)}</Badge>
                  <Badge variant="outline" className="font-mono">Ref: {maskShortId(externalRecordId, 8)}</Badge>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="grid gap-1.5">
                    <Label htmlFor="inbox-intake-name">Tên học viên / khách tiềm năng *</Label>
                    <Input id="inbox-intake-name" required value={displayName} onChange={e => setDisplayName(e.target.value)} placeholder="Nhân viên xác nhận tên hiển thị" />
                  </div>
                  <div className="grid gap-1.5">
                    <Label htmlFor="inbox-intake-channel">Kênh nguồn</Label>
                    <select id="inbox-intake-channel" value={sourceChannel} onChange={e => setSourceChannel(e.target.value)} className="h-10 rounded-md border bg-background px-3 text-sm">
                      <option value="facebook_messenger">Facebook Messenger</option>
                      <option value="tiktok">TikTok</option>
                      <option value="instagram">Instagram</option>
                      <option value="zalo">Zalo / Zalo OA</option>
                      <option value="whatsapp">WhatsApp</option>
                      <option value="phone_inbound">Điện thoại</option>
                      <option value="other">Kênh khác</option>
                    </select>
                  </div>
                  <div className="grid gap-1.5">
                    <Label htmlFor="inbox-intake-phone">Số điện thoại</Label>
                    <Input id="inbox-intake-phone" value={phone} onChange={e => setPhone(e.target.value)} placeholder="09xx xxx xxx" />
                  </div>
                  <div className="grid gap-1.5">
                    <Label htmlFor="inbox-intake-email">Email</Label>
                    <Input id="inbox-intake-email" type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="hocvien@example.com" />
                  </div>
                </div>

                <div className="grid gap-1.5">
                  <Label htmlFor="inbox-intake-utterance">Nội dung khách hàng gần nhất (trích sẵn)</Label>
                  <Textarea id="inbox-intake-utterance" rows={3} value={utterance} onChange={e => setUtterance(e.target.value)} />
                </div>

                <div className="grid gap-2.5 rounded-lg border bg-muted/20 p-3 sm:grid-cols-2">
                  <div className="grid gap-1">
                    <Label htmlFor="inbox-edu-level" className="text-xs">Trình độ hiện tại</Label>
                    <Input id="inbox-edu-level" value={currentLevel} onChange={e => setCurrentLevel(e.target.value)} placeholder="VD: A2 / Mất gốc" />
                  </div>
                  <div className="grid gap-1">
                    <Label htmlFor="inbox-edu-course" className="text-xs">Khóa học mục tiêu</Label>
                    <Input id="inbox-edu-course" value={targetCourse} onChange={e => setTargetCourse(e.target.value)} placeholder="VD: IELTS 6.5" />
                  </div>
                  <div className="grid gap-1">
                    <Label htmlFor="inbox-edu-goal" className="text-xs">Mục tiêu học tập</Label>
                    <Input id="inbox-edu-goal" value={learningGoal} onChange={e => setLearningGoal(e.target.value)} placeholder="VD: Du học / Giao tiếp" />
                  </div>
                  <div className="grid gap-1">
                    <Label htmlFor="inbox-edu-schedule" className="text-xs">Lịch học mong muốn</Label>
                    <Input id="inbox-edu-schedule" value={preferredSchedule} onChange={e => setPreferredSchedule(e.target.value)} placeholder="VD: Tối 2-4-6" />
                  </div>
                  <div className="grid gap-1 sm:col-span-2">
                    <Label htmlFor="inbox-edu-start" className="text-xs">Dự kiến khai giảng</Label>
                    <Input id="inbox-edu-start" type="date" value={expectedStartDate} onChange={e => setExpectedStartDate(e.target.value)} />
                  </div>
                </div>

                <div className="flex justify-end gap-2 border-t pt-3">
                  <Button type="button" variant="outline" disabled={pending} onClick={() => setOpen(false)}>Hủy</Button>
                  <Button type="submit" disabled={pending} data-testid="inbox-intake-submit">
                    {pending ? 'Đang tạo Lead…' : 'Xác nhận tạo Lead'}
                  </Button>
                </div>
              </form>
            )}
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
