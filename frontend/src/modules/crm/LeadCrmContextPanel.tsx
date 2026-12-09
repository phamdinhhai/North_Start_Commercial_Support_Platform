import { useEffect, useState } from 'react';
import { AlertTriangle, ContactRound, ExternalLink, GraduationCap, KanbanSquare } from 'lucide-react';
import { Link } from 'react-router';
import { HttpError } from 'ra-core';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { northStart, useSession } from '@/providers/north-start';
import {
  EDUCATION_FIELD_LABELS,
  formatVnd,
  type CrmCustomerRecord,
  type CrmLeadContextResponse,
} from '@/api/crm-types';

export function LeadCrmContextPanel({ leadId, revision }: { readonly leadId: string; readonly revision: number }) {
  const { generation } = useSession();
  const [data, setData] = useState<CrmLeadContextResponse | null>(null);
  const [unavailable, setUnavailable] = useState(false);

  useEffect(() => {
    let alive = true;
    const controller = new AbortController();
    setData(null);
    setUnavailable(false);
    if (!leadId) return () => { alive = false; controller.abort(); };

    northStart
      .request<CrmLeadContextResponse>(`/v1/crm/leads/${encodeURIComponent(leadId)}/context`, {
        signal: controller.signal,
        redirectOnForbidden: false,
      })
      .then(result => {
        if (alive) setData(result);
      })
      .catch(cause => {
        if (!alive) return;
        if (cause instanceof HttpError && (cause.status === 404 || cause.status === 403)) {
          setUnavailable(true);
        } else {
          setUnavailable(true);
        }
      });

    return () => {
      alive = false;
      controller.abort();
    };
  }, [leadId, revision, generation]);

  if (unavailable || !data) return null;

  const fieldEntries = Object.entries({
    ...(data.extension?.customFieldValues ?? {}),
    ...(data.customFields ?? {}),
    ...(data.educationFields ?? {}),
  }).filter(([, value]) => value !== null && value !== undefined && String(value).trim() !== '');

  const deals = data.deals ?? [];
  const duplicates = data.duplicateCandidates ?? [];
  const rawLinked = data.customer ?? data.linkedCustomer ?? null;
  const customer: CrmCustomerRecord | null = rawLinked
    ? ('customer' in rawLinked ? (rawLinked.customer ?? null) : (rawLinked as CrmCustomerRecord))
    : null;

  return (
    <Card className="mt-5" data-testid="lead-crm-context-panel">
      <CardHeader className="flex-row flex-wrap items-center justify-between gap-2">
        <CardTitle className="flex items-center gap-2 text-base">
          <GraduationCap className="size-4 text-primary" />
          Ngữ cảnh Native CRM · Hồ sơ & Cơ hội
        </CardTitle>
        <div className="flex flex-wrap gap-2 text-xs">
          <Link to="/pipeline" className="inline-flex items-center gap-1 text-primary hover:underline">
            Pipeline <ExternalLink className="size-3" />
          </Link>
          <Link to="/customers" className="inline-flex items-center gap-1 text-primary hover:underline">
            Khách hàng 360 <ExternalLink className="size-3" />
          </Link>
        </div>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        <div>
          <p className="text-xs font-semibold text-muted-foreground">Trường thông tin nghiệp vụ (Custom Fields)</p>
          {fieldEntries.length > 0 ? (
            <dl className="mt-2 grid gap-2 sm:grid-cols-2">
              {fieldEntries.map(([key, value]) => (
                <div key={key} className="rounded-lg border bg-muted/20 p-2.5 text-xs">
                  <dt className="text-muted-foreground">{EDUCATION_FIELD_LABELS[key] ?? key}</dt>
                  <dd className="mt-1 font-medium text-foreground">{String(value)}</dd>
                </div>
              ))}
            </dl>
          ) : (
            <p className="mt-1 text-xs text-muted-foreground">Chưa có trường thông tin nghiệp vụ nào được ghi nhận.</p>
          )}
        </div>

        <div className="border-t pt-3">
          <p className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
            <KanbanSquare className="size-3.5" /> Cơ hội kinh doanh (Deals · {deals.length})
          </p>
          {deals.length > 0 ? (
            <div className="mt-2 space-y-2">
              {deals.map(deal => (
                <div key={deal.dealId ?? deal.id ?? deal.title} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-2.5 text-xs">
                  <div>
                    <p className="font-semibold">{deal.title}</p>
                    <p className="mt-0.5 text-muted-foreground">Giá trị dự kiến: {formatVnd(deal.expectedValueMinor)} · Không phải doanh thu xác minh</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge variant="secondary">Giai đoạn cơ hội: {deal.stageKey}</Badge>
                    <Badge variant="outline">Trạng thái Lead độc lập</Badge>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="mt-1 text-xs text-muted-foreground">Chưa gắn cơ hội tuyển sinh nào.</p>
          )}
        </div>

        <div className="border-t pt-3">
          <p className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
            <ContactRound className="size-3.5" /> Khách hàng 360 đã liên kết
          </p>
          {customer ? (
            <div className="mt-2 rounded-lg border bg-muted/20 p-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-semibold">{customer.displayName}</p>
                <Link to="/customers" className="text-primary hover:underline">Quản lý liên kết</Link>
              </div>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {customer.phone && <Badge variant="outline">SĐT: {customer.phone}</Badge>}
                {customer.email && <Badge variant="outline">Email: {customer.email}</Badge>}
                {(customer.channels ?? []).map((ch, idx) => (
                  <Badge key={`${ch.channel}-${ch.handle}-${idx}`} variant="secondary">{ch.channel}: {ch.handle}</Badge>
                ))}
              </div>
            </div>
          ) : (
            <p className="mt-1 text-xs text-muted-foreground">Chưa liên kết với Khách hàng 360 (hồ sơ Khách hàng và Lead tách biệt).</p>
          )}
        </div>

        {duplicates.length > 0 && (
          <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950" data-testid="lead-duplicate-candidates">
            <p className="flex items-center gap-1.5 font-semibold">
              <AlertTriangle className="size-4 shrink-0 text-amber-700" />
              Cảnh báo hồ sơ có thể trùng ({duplicates.length}) — Hệ thống không tự động gộp
            </p>
            <ul className="mt-2 space-y-1">
              {duplicates.map((candidate, idx) => {
                const candidateId = candidate.leadId ?? candidate.entityId ?? `candidate-${idx}`;
                const isLeadCandidate = candidate.entityType !== 'customer' && Boolean(candidate.leadId ?? candidate.entityId);
                return (
                  <li key={`${candidate.entityType ?? 'lead'}-${candidateId}-${idx}`} className="flex flex-wrap items-center justify-between gap-2">
                    <span>{candidate.displayName ?? candidateId}{candidate.phone || candidate.maskedValue ? ` · ${candidate.phone ?? candidate.maskedValue}` : ''}</span>
                    {isLeadCandidate ? (
                      <Link to={`/leads/${encodeURIComponent(candidateId)}/show`} className="font-medium underline">
                        Xem hồ sơ
                      </Link>
                    ) : (
                      <Link to="/customers" className="font-medium underline">
                        Khách hàng 360
                      </Link>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
