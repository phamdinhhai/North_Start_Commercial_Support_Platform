import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { northStart } from '@/providers/north-start';

interface ProtectedContact {
  kind: 'email';
  value: string;
  provenance: { source: 'SIGNED_WEBHOOK'; receiptId: string };
}

export function ProtectedSalesContact({ leadId, evidenceRef }: { leadId: string; evidenceRef: string }) {
  const pending = useRef<AbortController | null>(null);
  const [contact, setContact] = useState<ProtectedContact>();
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  useEffect(() => () => pending.current?.abort(), []);

  async function reveal() {
    pending.current?.abort();
    const read = new AbortController();
    pending.current = read;
    setContact(undefined);
    setError('');
    setLoading(true);
    try {
      const response = await northStart.request<ProtectedContact>('/v1/pilot/meta-observation-admissions/contact', {
        method: 'POST', body: JSON.stringify({ leadId, sourceEvidenceRef: evidenceRef }),
        redirectOnForbidden: false, signal: read.signal,
      });
      if (read.signal.aborted) return;
      if (response.kind !== 'email' || typeof response.value !== 'string' ||
        response.provenance?.source !== 'SIGNED_WEBHOOK' || !response.provenance.receiptId) {
        throw new Error('INVALID_PROTECTED_CONTACT');
      }
      setContact(response);
    } catch {
      if (!read.signal.aborted) setError('Không thể đọc liên hệ theo quyền và bằng chứng hiện tại.');
    } finally {
      if (!read.signal.aborted) setLoading(false);
    }
  }

  return <section className="mt-5 rounded-xl border p-4" aria-label="Liên hệ Sales được bảo vệ">
    <h2 className="font-semibold">Liên hệ Sales được bảo vệ</h2>
    <p className="mt-1 text-sm text-muted-foreground">Dữ liệu giả lập từ biên nhận Meta đã ký và được dẫn trong bàn giao. Danh tính và đồng ý liên hệ: UNKNOWN.</p>
    <Button className="mt-3" size="sm" variant="outline" disabled={loading} onClick={() => contact ? setContact(undefined) : void reveal()}>
      {loading ? 'Đang kiểm tra quyền…' : contact ? 'Ẩn liên hệ giả lập' : 'Xem liên hệ giả lập'}
    </Button>
    {error && <p role="alert" className="mt-2 text-sm">{error}</p>}
    {contact && <dl className="mt-3 grid gap-1 text-sm">
      <dt>Email giả lập</dt><dd className="break-all font-medium">{contact.value}</dd>
      <dt>Biên nhận Meta đã ký</dt><dd className="break-all text-muted-foreground">{contact.provenance.receiptId}</dd>
    </dl>}
  </section>;
}
