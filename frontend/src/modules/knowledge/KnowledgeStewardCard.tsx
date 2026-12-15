import { useState } from 'react';
import { BookCheck, ShieldAlert, Sparkles } from 'lucide-react';
import { Link } from 'react-router';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ErrorNotice } from '@/app/shared';
import { northStart } from '@/providers/north-start';
import type { KnowledgeStewardBriefResponse } from '@/api/ai-automation-types';

/**
 * AG-09 Knowledge Steward Agent (H1 vertical slice).
 * Surfaces drafts awaiting explicit approval & expiring documents; never auto-approves.
 */
export function KnowledgeStewardCard() {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [steward, setSteward] = useState<KnowledgeStewardBriefResponse | null>(null);

  async function runAudit() {
    if (loading) return;
    const ticket = northStart.generation;
    setLoading(true);
    setError('');
    try {
      const resp = await northStart.request<KnowledgeStewardBriefResponse>('/v1/copilot/knowledge-steward', {
        method: 'POST',
        body: JSON.stringify({}),
        redirectOnForbidden: false,
      });
      if (ticket !== northStart.generation) return;
      setSteward(resp);
    } catch (cause: any) {
      if (ticket !== northStart.generation) return;
      setError(cause?.status === 403 ? 'Chỉ Admin/Manager được chạy Knowledge Steward.' : cause?.message || 'Không thể rà soát Kho tri thức.');
    } finally {
      if (ticket === northStart.generation) setLoading(false);
    }
  }

  return (
    <section className="rounded-xl border border-teal-200/80 bg-card p-4 space-y-3 text-xs" data-testid="knowledge-steward-card">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
            <BookCheck className="size-4 text-teal-700" aria-hidden="true" />
            Knowledge Steward (AI) · Rà soát chất lượng & bản nháp
          </h2>
          <div className="mt-1 flex flex-wrap gap-1.5">
            <Badge variant="outline" className="border-amber-300 bg-amber-50 text-[10px] text-amber-950">
              <ShieldAlert className="mr-1 size-3" aria-hidden="true" /> Không tự phê duyệt (GR02-G-04)
            </Badge>
            <Badge variant="outline" className="text-[10px]">Quy tắc xác định (Model tắt)</Badge>
          </div>
        </div>
        <Button type="button" size="sm" variant="outline" disabled={loading} onClick={() => void runAudit()} data-testid="knowledge-steward-run-btn">
          <Sparkles className="mr-1.5 size-3.5" aria-hidden="true" />
          {loading ? 'Đang rà soát…' : 'Rà soát Kho tri thức (AI Steward)'}
        </Button>
      </div>
      <ErrorNotice message={error} />
      {steward && (
        <div className="space-y-2.5 border-t pt-2.5" data-testid="knowledge-steward-result">
          <p className="text-sm text-foreground">{steward.summary}</p>
          <div className="flex flex-wrap gap-1.5">
            <Badge variant="secondary">Đã duyệt hiệu lực: {steward.counts.approvedActive}</Badge>
            <Badge variant="secondary">Bản nháp chờ duyệt: {steward.counts.draftPendingApproval}</Badge>
            <Badge variant="secondary">Sắp/đã hết hạn: {steward.counts.expiredOrExpiringSoon}</Badge>
          </div>
          {steward.draftsAwaitingReview.length > 0 && (
            <div className="space-y-1">
              <p className="font-semibold text-muted-foreground">Bản nháp chờ phê duyệt thủ công:</p>
              <ul className="space-y-1">
                {steward.draftsAwaitingReview.map((d) => (
                  <li key={d.documentId}>
                    <Link to={d.href} className="text-primary underline">{d.title} (v{d.revisionNumber})</Link>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
