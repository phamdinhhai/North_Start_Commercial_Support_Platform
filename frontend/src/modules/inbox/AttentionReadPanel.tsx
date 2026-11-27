import { useEffect, useRef, useState } from 'react';
import { AlertCircle, Clock, RefreshCw } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { northStart, useSession } from '@/providers/north-start';

interface AttentionItem {
  obligationId: string;
  lifecycleState: string;
  effectiveLifecycleState: string;
  deadlineStatus: string;
  dueAt: string | null;
  conversationRef: { sourceSystem: string; nativeConversationId: string; pageId: string | null };
  completeness: string;
  verification: string;
}

/** Read-only Attention obligations panel; fails closed when disabled or unauthorized. */
export function AttentionReadPanel() {
  const { generation } = useSession();
  const [items, setItems] = useState<AttentionItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState('');
  const epoch = useRef(0);

  async function load() {
    const token = ++epoch.current;
    setLoading(true);
    setNotice('');
    try {
      const page = await northStart.request<{ items: AttentionItem[] }>('/v1/attention/obligations?limit=25');
      if (token !== epoch.current) return;
      setItems(page.items);
      if (!page.items.length) setNotice('Chưa có nghĩa vụ phản hồi trong phạm vi được phép. Độ đầy đủ: UNKNOWN.');
    } catch (error: any) {
      if (token !== epoch.current) return;
      setItems([]);
      setNotice(error?.status === 404 ? 'Tính năng Attention đang tắt trên máy chủ.' : 'Không thể đọc danh sách Attention trong phạm vi hiện tại.');
    } finally {
      if (token === epoch.current) setLoading(false);
    }
  }

  useEffect(() => {
    epoch.current++;
    setItems([]);
    setNotice('');
    void load();
    return () => { epoch.current++; };
  }, [generation]);

  return (
    <Card data-testid="attention-read-panel">
      <CardHeader className="flex-row items-center justify-between gap-3">
        <CardTitle className="flex items-center gap-2 text-base"><Clock className="size-4" /> Nghĩa vụ phản hồi (chỉ đọc)</CardTitle>
        <Button size="sm" variant="outline" onClick={() => void load()} disabled={loading}>
          <RefreshCw className={`mr-2 size-4 ${loading ? 'animate-spin' : ''}`} /> Làm mới
        </Button>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-xs text-muted-foreground">Không thay đổi trạng thái Lead (CE-1), không tự động phân bổ và không xác nhận nguồn đã hoàn chỉnh.</p>
        {notice && <p role="status" className="flex items-center gap-2 rounded-lg bg-muted/50 p-3 text-xs text-muted-foreground"><AlertCircle className="size-4 shrink-0" /> {notice}</p>}
        {items.map((item) => (
          <div key={item.obligationId} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 text-xs">
            <div className="min-w-0">
              <div className="font-medium break-all">{item.conversationRef.sourceSystem} · {item.conversationRef.nativeConversationId}</div>
              <div className="mt-1 text-muted-foreground">Due: {item.dueAt ?? 'UNKNOWN'} · Deadline: {item.deadlineStatus}</div>
            </div>
            <div className="flex flex-wrap gap-1.5">
              <Badge variant="outline">{item.effectiveLifecycleState}</Badge>
              <Badge variant="outline">{item.verification}</Badge>
              <Badge variant="outline">{item.completeness}</Badge>
            </div>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
