import { useEffect, useRef, useState } from 'react';
import { ErrorNotice, useRemote } from '@/app/shared';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { northStart } from '@/providers/north-start';

interface AvailableTag {
  connectionId: string;
  target: { resourceId: string; accountId: string };
  tagRef: string;
}

interface TagProposal {
  id: string;
  state: string;
  proposedByCurrentOperator: boolean;
  evidenceRefs: string[];
  preview?: {
    beforeState: { status: string; value?: { tagRef?: string } };
    reviewedArgumentDigest: string;
    reviewedPreviewDigest: string;
  } | null;
  outcome?: { state: string; observation?: string } | null;
}

interface FixtureExample {
  fixture: {
    originalMeta?: unknown;
    payload: { page_id: string; data: { conversation: { id: string }; message: { page_id: string; conversation_id: string } } };
  };
}

const proposalId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u;

export function GovernedTagFixturePanel() {
  const available = useRemote<{ executionEnvironment: string; items: AvailableTag[] }>('/v1/source-integrations/governed-tag-fixtures');
  const target = available.data?.executionEnvironment === 'synthetic_fixture' ? available.data.items[0] : undefined;
  const [lookup, setLookup] = useState('');
  const [proposal, setProposal] = useState<TagProposal>();
  const [error, setError] = useState('');
  const [running, setRunning] = useState(false);
  const current = useRef<AbortController | null>(null);
  const pendingRequest = useRef<string | null>(null);
  useEffect(() => () => { current.current?.abort(); }, []);

  async function run(kind: 'draft' | 'load' | 'preview' | 'authorize' | 'execute' | 'verify') {
    if (!target || current.current) return;
    const control = new AbortController();
    const generation = northStart.generation;
    current.current = control;
    setRunning(true);
    setError('');
    const source = `/v1/source-integrations/connections/${target.connectionId}`;
    const route = source + '/governed-tag-proposals';
    const options = { signal: control.signal, redirectOnForbidden: false };
    const post = <T,>(path: string, body: object) => northStart.request<T>(path, {
      ...options, method: 'POST', body: JSON.stringify(body),
    });
    const stillCurrent = () => !control.signal.aborted && generation === northStart.generation;
    try {
      let next: TagProposal;
      if (kind === 'draft') {
        const example = await northStart.request<FixtureExample>(source + '/example', options);
        const { originalMeta: _originalMeta, ...fixture } = example.fixture;
        fixture.payload.page_id = target.target.accountId;
        fixture.payload.data.conversation.id = target.target.resourceId;
        fixture.payload.data.message.page_id = target.target.accountId;
        fixture.payload.data.message.conversation_id = target.target.resourceId;
        const requestKey = pendingRequest.current ??= crypto.randomUUID();
        const result = await post<{ status: string; proposal?: { id: string } }>(route,
          { fixture, tagRef: target.tagRef, rationale: 'Mô phỏng phân loại hội thoại', requestKey });
        if (!result.proposal) throw new Error(result.status);
        next = await northStart.request<TagProposal>(route + '/' + result.proposal.id, options);
        pendingRequest.current = null;
      } else if (kind === 'load') {
        next = await northStart.request<TagProposal>(route + '/' + lookup.trim(), options);
      } else {
        if (!proposal) return;
        const preview = proposal.preview;
        const body = kind === 'authorize' && preview ? {
          reason: 'Đã xem trước hiệu ứng mô phỏng', reviewedArgumentDigest: preview.reviewedArgumentDigest,
          reviewedPreviewDigest: preview.reviewedPreviewDigest,
        } : {};
        next = await post<TagProposal>(route + '/' + proposal.id + '/' + kind, body);
      }
      if (stillCurrent()) {
        setProposal(next);
        setLookup(next.id);
      }
    } catch (cause) {
      if (stillCurrent()) setError(cause instanceof Error ? cause.message : 'Không thể thực hiện thao tác');
    } finally {
      current.current = null;
      if (stillCurrent()) setRunning(false);
    }
  }

  if (available.loading) return <p role="status" className="text-sm text-muted-foreground">Đang kiểm tra công cụ gắn thẻ…</p>;
  if (available.error) return <p role="alert" className="text-sm text-muted-foreground">Công cụ gắn thẻ hiện không khả dụng.</p>;
  if (!target) return <p role="status" className="text-sm text-muted-foreground">Chưa có cấu hình gắn thẻ trong không gian làm việc này.</p>;
  return (
    <Card className="mb-6">
      <CardHeader><CardTitle className="text-base">Mô phỏng gắn thẻ hội thoại Pancake</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        <p className="break-all text-sm">{target.target.resourceId} · Thẻ {target.tagRef}</p>
        <div className="flex flex-wrap items-end gap-3">
          <Button disabled={running} onClick={() => void run('draft')}>Tạo đề xuất gắn thẻ</Button>
          <label className="grid gap-1 text-sm">
            Mã đề xuất
            <input className="w-80 max-w-full rounded-md border bg-background px-3 py-2"
              value={lookup} onChange={event => setLookup(event.target.value)} disabled={running} />
          </label>
          <Button variant="outline" disabled={running || !proposalId.test(lookup.trim())} onClick={() => void run('load')}>Mở đề xuất</Button>
        </div>
        <ErrorNotice message={error} />
        {proposal && <div className="space-y-2 text-sm">
          <p role="status">Đề xuất · {proposal.state}{proposal.outcome?.observation ? ' · ' + proposal.outcome.observation : ''}</p>
          {proposal.preview && <p>Thẻ hiện tại · {proposal.preview.beforeState.value?.tagRef ?? proposal.preview.beforeState.status}</p>}
          {proposal.evidenceRefs.map(evidence => <p key={evidence} className="break-all">{evidence}</p>)}
          <div className="flex flex-wrap gap-2">
            {proposal.state === 'PROPOSED' && <Button disabled={running} onClick={() => void run('preview')}>Xem trước</Button>}
            {proposal.state === 'PREVIEWED' && (proposal.proposedByCurrentOperator
              ? <p>Cần một quản trị viên khác phê duyệt.</p>
              : <Button disabled={running} onClick={() => void run('authorize')}>Phê duyệt mô phỏng</Button>)}
            {proposal.state === 'AUTHORIZED' && <Button disabled={running} onClick={() => void run('execute')}>Chạy mô phỏng</Button>}
            {proposal.state === 'UNKNOWN' && <Button disabled={running} onClick={() => void run('verify')}>Kiểm tra lại hiệu ứng</Button>}
          </div>
        </div>}
      </CardContent>
    </Card>
  );
}
