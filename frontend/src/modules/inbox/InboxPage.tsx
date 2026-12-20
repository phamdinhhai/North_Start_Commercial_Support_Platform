import { useEffect, useRef, useState } from 'react';
import { Clock, Database, LockKeyhole, RefreshCw } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { northStart, useSession, workspaceClassification } from '@/providers/north-start';
import { type AccessibleLead, type SourceEvidence } from './inbox-model';
import { NativeConversationPanel } from './NativeConversationPanel';
import { AttentionReadPanel } from './AttentionReadPanel';

const emptyEvidence = 'Chưa có bằng chứng nguồn trên trang này. Chưa thể xác định đầy đủ lịch sử.';

export function InboxPage() {
  const { generation, session } = useSession();
  const [mode, setMode] = useState<'evidence' | 'native' | 'attention'>('native');
  const [mobileThreadOpen, setMobileThreadOpen] = useState(false);
  const [leads, setLeads] = useState<AccessibleLead[]>([]);
  const [leadId, setLeadId] = useState('');
  const [evidence, setEvidence] = useState<SourceEvidence[]>([]);
  const [selectedReceipt, setSelectedReceipt] = useState('');
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(false);
  const epoch = useRef(0);

  useEffect(() => {
    epoch.current++;
    setLeads([]); setLeadId(''); setEvidence([]); setSelectedReceipt(''); setNotice(''); setLoading(false);
    return () => { epoch.current++; };
  }, [generation]);

  const activeEvidence = evidence.find(item => item.receipt.receiptId === selectedReceipt) ?? evidence[0];

  async function loadLeads() {
    const token = ++epoch.current; setLoading(true); setNotice(''); setEvidence([]); setSelectedReceipt('');
    try {
      const page = await northStart.request<{ items: AccessibleLead[] }>('/v1/pilot/leads?classification=' + workspaceClassification(session) + '&limit=25');
      if (token !== epoch.current) return;
      setLeads(page.items); setLeadId('');
      setNotice(page.items.length ? 'Chọn Lead được phép truy cập để đọc bằng chứng đã lưu.' : 'Không có Lead trong trang kết quả được phép truy cập.');
    } catch { if (token === epoch.current) { setLeads([]); setLeadId(''); setEvidence([]); setNotice('Không thể tải danh sách. Kiểm tra phiên đăng nhập và quyền truy cập.'); } }
    finally { if (token === epoch.current) setLoading(false); }
  }

  async function loadEvidence(id: string) {
    const token = ++epoch.current; setLeadId(id); setEvidence([]); setSelectedReceipt(''); setNotice('');
    if (!id) return;
    setLoading(true);
    try {
      const page = await northStart.request<{ items: SourceEvidence[]; nextCursor?: string | null }>('/v1/source-integrations/leads/' + encodeURIComponent(id) + '/evidence?limit=25');
      if (token !== epoch.current) return;
      setEvidence(page.items); setSelectedReceipt(page.items[0]?.receipt.receiptId ?? '');
      setNotice(page.items.length ? `${page.items.length} quan sát trong trang hiện tại. Độ đầy đủ: UNKNOWN${page.nextCursor ? ' · Còn trang tiếp theo.' : '.'}` : emptyEvidence);
    } catch { if (token === epoch.current) { setEvidence([]); setNotice('Bằng chứng không khả dụng hoặc không được phép truy cập. Không hiển thị dữ liệu đã tải trước.'); } }
    finally { if (token === epoch.current) setLoading(false); }
  }

  function changeMode(next: 'evidence' | 'native' | 'attention') {
    epoch.current++; setMode(next); setEvidence([]); setLeads([]); setLeadId(''); setSelectedReceipt(''); setNotice(''); setLoading(false);
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2.5" data-testid="inbox-page">
      <div className={`${mobileThreadOpen && mode === 'native' ? 'hidden lg:flex' : 'flex'} shrink-0 flex-wrap items-center justify-between gap-2.5`}>
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-[22px] leading-tight font-bold tracking-[-0.02em] text-[#18273A]">Hộp thư đa kênh</h1>
          <div className="inline-flex flex-wrap gap-1 rounded-lg border border-border bg-card p-0.5 shadow-2xs">
            <Button size="sm" className="h-7 rounded-md px-2.5 text-xs" data-testid="inbox-conversations" aria-pressed={mode === 'native'} variant={mode === 'native' ? 'default' : 'ghost'} onClick={() => changeMode('native')}>
              <Database className="mr-1.5 size-3.5" aria-hidden="true" />Hội thoại
            </Button>
            <Button size="sm" className="h-7 rounded-md px-2.5 text-xs" aria-pressed={mode === 'attention'} variant={mode === 'attention' ? 'default' : 'ghost'} onClick={() => changeMode('attention')}>
              <Clock className="mr-1.5 size-3.5" aria-hidden="true" />Theo dõi phản hồi
            </Button>
            <Button size="sm" className="h-7 rounded-md px-2.5 text-xs" aria-pressed={mode === 'evidence'} disabled={session.sourceIntegration === false} variant={mode === 'evidence' ? 'default' : 'ghost'} onClick={() => changeMode('evidence')}>
              <Database className="mr-1.5 size-3.5" aria-hidden="true" />Bằng chứng theo Lead
            </Button>
          </div>
        </div>
        <Badge variant="outline" className="gap-1.5 rounded-[5px] border-[#DCE4ED] bg-[#E9EFF8] px-2.5 py-1 text-xs font-semibold text-[#344E73]">
          <LockKeyhole className="size-3.5" aria-hidden="true" /> Chỉ đọc
        </Badge>
      </div>

      {mode === 'native' ? (
        session.sourceIntegration === false && !session.scopedPancakeInbox ? (
          <Card>
            <CardContent className="py-10 text-center text-sm text-muted-foreground" role="status">
              Hộp thư chưa khả dụng. Liên hệ quản trị viên để kiểm tra quyền truy cập và kết nối của không gian làm việc.
            </CardContent>
          </Card>
        ) : (
          <NativeConversationPanel onMobileThreadOpenChange={setMobileThreadOpen} />
        )
      ) : mode === 'attention' ? (
        <div className="min-h-0 flex-1 overflow-y-auto pr-0.5">
          <AttentionReadPanel />
        </div>
      ) : (
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto pr-0.5">
          <Card>
            <CardHeader><CardTitle className="text-base">Quan sát đã lưu theo phạm vi Lead</CardTitle></CardHeader>
            <CardContent className="space-y-4">
              <p className="text-sm text-muted-foreground">Chọn Lead để xem các bản ghi và bằng chứng đã lưu từ nguồn.</p>
              <div className="flex flex-wrap gap-3">
                <Button variant="outline" onClick={loadLeads} disabled={loading}>
                  <RefreshCw className={`mr-2 size-4 ${loading ? 'animate-spin' : ''}`} />Tải Lead được phép truy cập
                </Button>
                <select aria-label="Lead đọc bằng chứng" className="h-10 min-w-0 flex-1 rounded-md border bg-background px-3 text-sm" value={leadId} onChange={event => void loadEvidence(event.target.value)} disabled={!leads.length || loading}>
                  <option value="">Chọn Lead...</option>
                  {leads.map(lead => <option key={lead.leadId} value={lead.leadId}>{lead.displayName ?? lead.lead?.displayName ?? lead.leadId}</option>)}
                </select>
              </div>
              <p className="text-sm text-muted-foreground" role="status">{loading ? 'Đang đọc dữ liệu được phép truy cập...' : notice || 'Tải danh sách để chọn Lead.'}</p>
            </CardContent>
          </Card>
          <div className="grid gap-4 lg:grid-cols-[340px_minmax(0,1fr)]">
            <Card>
              <CardHeader><CardTitle className="text-base">Bản ghi nguồn</CardTitle></CardHeader>
              <CardContent className="space-y-2">
                {evidence.map(item => (
                  <button key={item.receipt.receiptId} aria-pressed={activeEvidence?.receipt.receiptId === item.receipt.receiptId} className={`w-full rounded-lg border p-3 text-left hover:bg-muted ${activeEvidence?.receipt.receiptId === item.receipt.receiptId ? 'border-primary bg-primary/5' : ''}`} onClick={() => setSelectedReceipt(item.receipt.receiptId)}>
                    <div className="text-sm font-medium">{item.observation.displayName}</div>
                    <div className="mt-1 text-xs text-muted-foreground">{item.observation.provider} · {item.receipt.disposition}</div>
                    <Badge variant="outline" className="mt-2">{item.receipt.verification}</Badge>
                  </button>
                ))}
                {!evidence.length && <p className="py-6 text-center text-sm text-muted-foreground">Chưa có bản ghi nguồn để hiển thị.</p>}
              </CardContent>
            </Card>
            <Card>
              <CardHeader><CardTitle className="text-base">Chi tiết bằng chứng</CardTitle></CardHeader>
              <CardContent>
                {activeEvidence ? (
                  <dl className="space-y-4 text-sm">
                    {[['Receipt', activeEvidence.receipt.receiptId], ['Nhà cung cấp', activeEvidence.observation.provider], ['Mã hội thoại từ nguồn', activeEvidence.observation.native.conversationId], ['Mã tin nhắn từ nguồn', activeEvidence.observation.native.messageId], ['Thời điểm quan sát', activeEvidence.observation.observedAt], ['Xác minh', activeEvidence.receipt.verification], ['Độ đầy đủ', activeEvidence.receipt.completeness]].map(([key, value]) => (
                      <div key={key}><dt className="text-xs text-muted-foreground">{key}</dt><dd className="mt-1 break-all font-medium">{value ?? 'UNKNOWN'}</dd></div>
                    ))}
                    <p className="rounded-lg bg-muted p-3 text-xs leading-relaxed text-muted-foreground">Bản ghi đã lưu không xác nhận danh tính khách hàng, trạng thái đã đọc hoặc kết quả gửi tin.</p>
                  </dl>
                ) : (
                  <div className="py-12 text-center text-sm text-muted-foreground">
                    <Database className="mx-auto mb-3 size-8" />Chọn một bản ghi để kiểm tra nguồn và độ đầy đủ.
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        </div>
      )}
    </div>
  );
}
export default InboxPage;
