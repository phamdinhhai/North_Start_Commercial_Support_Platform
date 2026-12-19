import { useRef, useState } from 'react';
import { Sparkles, Square } from 'lucide-react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { isCommercialStable, northStart, useSession } from '@/providers/north-start';

/**
 * W06-08 Live Embedded AI Diagnosis Card for Ads Reporting.
 * Replaces static hardcoded AiIntelligenceBanner placeholder with real grounded Core Brain execution
 * and AbortController cancellation.
 */
export function AdsAiDiagnosisCard({
  activeScopeId,
  activeCurrency,
}: {
  readonly activeScopeId: string | null;
  readonly activeCurrency: string;
}) {
  const { session } = useSession();
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState('');
  const [error, setError] = useState('');
  const abortRef = useRef<AbortController | null>(null);

  if (isCommercialStable(session)) return null;

  async function runDiagnosis() {
    if (busy) return;
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setBusy(true);
    setError('');
    setAnswer('');
    try {
      const prompt = `Tóm tắt hiệu suất quảng cáo hiện tại theo tiền tệ ${activeCurrency} (phạm vi ${activeScopeId ?? 'toàn bộ'}) và nêu rõ điểm thiếu dữ liệu UNKNOWN nếu có.`;
      const resp = await northStart.request<{ answer?: string; executionMode?: string }>(
        '/v1/ai-center/core-brain/ask',
        {
          method: 'POST',
          body: JSON.stringify({ question: prompt, maxToolSteps: 2 }),
          signal: ctrl.signal,
          redirectOnForbidden: false,
        },
      );
      setAnswer(resp.answer || 'Chưa có đủ dữ liệu quảng cáo để kết luận.');
    } catch (cause: unknown) {
      if (ctrl.signal.aborted) {
        setAnswer('Đã hủy yêu cầu chẩn đoán AI.');
      } else {
        const msg = cause && typeof cause === 'object' && 'message' in cause ? String((cause as { message: unknown }).message) : '';
        setError(msg || 'Không thể chạy chẩn đoán AI quảng cáo.');
      }
    } finally {
      abortRef.current = null;
      setBusy(false);
    }
  }

  return (
    <div
      className="rounded-lg border border-teal-200 bg-teal-50/50 p-3 text-xs space-y-2"
      data-testid="ads-live-ai-diagnosis-card"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 font-semibold text-teal-950">
          <Sparkles className="size-3.5 text-[#0D9488]" aria-hidden="true" /> Chẩn đoán AI theo dữ liệu thật
        </span>
        <div className="flex items-center gap-1.5">
          {busy ? (
            <Button type="button" size="sm" variant="outline" className="h-7 gap-1 text-xs" onClick={() => abortRef.current?.abort()}>
              <Square className="size-3" /> Hủy
            </Button>
          ) : (
            <Button type="button" size="sm" variant="outline" className="h-7 text-xs bg-white" onClick={() => void runDiagnosis()} data-testid="ads-run-ai-diagnosis-btn">
              Phân tích phạm vi này
            </Button>
          )}
          <Link
            to={activeScopeId ? `/ai-center?adsScope=${encodeURIComponent(activeScopeId)}` : '/ai-center'}
            data-testid="ads-ai-workspace-link"
            className="font-medium text-[#0D9488] hover:underline"
          >
            Mở AI Workspace →
          </Link>
        </div>
      </div>
      {error && <p role="alert" className="text-rose-800">{error}</p>}
      {answer && <p className="whitespace-pre-wrap text-teal-950" data-testid="ads-ai-diagnosis-answer">{answer}</p>}
    </div>
  );
}
