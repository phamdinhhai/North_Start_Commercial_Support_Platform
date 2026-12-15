import { useState } from 'react';
import { Sparkles, ShieldAlert } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { northStart } from '@/providers/north-start';

interface NlDraftResponse {
  readonly draftOnly: true;
  readonly activated: false;
  readonly matchedRuleKey: string;
  readonly displayName: string;
  readonly suggestedThresholdMinutes: number;
  readonly suggestedSeverity: string;
  readonly triggerSummary: string;
  readonly impactPreview: string;
}

export function AutomationAiDraftCard() {
  const [prompt, setPrompt] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [draft, setDraft] = useState<NlDraftResponse | null>(null);

  async function generateDraft() {
    if (busy || prompt.trim().length < 5) return;
    setBusy(true);
    setError('');
    try {
      const res = await northStart.request<NlDraftResponse>('/v1/automation/draft-from-prompt', {
        method: 'POST',
        body: JSON.stringify({ prompt: prompt.trim() }),
        redirectOnForbidden: false,
      });
      setDraft(res);
    } catch (cause: any) {
      setError(cause?.message || 'Không thể sinh bản nháp quy tắc tự động hóa.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-3 rounded-lg border border-dashed bg-background p-3 text-xs space-y-2.5" data-testid="automation-ai-draft-card">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-1.5 font-semibold text-foreground">
          <Sparkles className="size-3.5 text-primary" aria-hidden="true" />
          Soạn bản nháp quy tắc tự động hóa bằng tiếng Việt (Draft-Only · §37)
        </p>
        <Badge variant="outline" className="text-[10px]">
          <ShieldAlert className="mr-1 size-3" aria-hidden="true" />Chưa kích hoạt tự động
        </Badge>
      </div>
      <div className="flex flex-wrap gap-2">
        <Input
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder="Ví dụ: Cảnh báo khẩn cấp nếu khách hàng nhắn tin quá 15 phút chưa được phản hồi SLA…"
          disabled={busy}
          className="h-8 flex-1 text-xs"
          data-testid="automation-nl-prompt-input"
        />
        <Button type="button" size="sm" variant="outline" disabled={busy || prompt.trim().length < 5} onClick={() => void generateDraft()} data-testid="automation-nl-draft-btn">
          {busy ? 'Đang phác thảo…' : 'Tạo bản nháp'}
        </Button>
      </div>
      {error && <p role="alert" className="text-rose-700">{error}</p>}
      {draft && (
        <div className="rounded-md border bg-muted/20 p-2.5 space-y-1" data-testid="automation-nl-draft-result">
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge variant="secondary" className="font-mono text-[10px]">{draft.matchedRuleKey}</Badge>
            <Badge variant="outline" className="text-[10px]">Ngưỡng: {draft.suggestedThresholdMinutes} phút</Badge>
            <Badge variant="outline" className="text-[10px]">Mức: {draft.suggestedSeverity}</Badge>
            <Badge variant="outline" className="border-amber-300 bg-amber-50 text-[10px] text-amber-950">Bản nháp — Cần Lưu & Chạy thử</Badge>
          </div>
          <p className="font-medium text-foreground">{draft.displayName}</p>
          <p className="text-muted-foreground">{draft.triggerSummary}</p>
          <p className="text-[11px] text-teal-800">{draft.impactPreview}</p>
        </div>
      )}
    </div>
  );
}
