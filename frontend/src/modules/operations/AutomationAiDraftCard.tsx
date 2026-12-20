import { useState } from 'react';
import { CheckCircle2, Play, Save, ShieldAlert, Sparkles } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { northStart } from '@/providers/north-start';
import { AutomationSavedDraftsPanel } from './AutomationSavedDraftsPanel';

interface NlDraftResponse {
  readonly draftOnly: true;
  readonly activated: false;
  readonly prompt: string;
  readonly matchedRuleKey: string;
  readonly displayName: string;
  readonly suggestedThresholdMinutes: number;
  readonly suggestedSeverity: string;
  readonly triggerSummary: string;
  readonly impactPreview: string;
}

interface DraftDryRunResponse {
  readonly valid: boolean;
  readonly permissionErrors: readonly string[];
  readonly schemaErrors: readonly string[];
  readonly estimatedAffectedEntities: number;
  readonly sideEffectsBlocked: true;
  readonly killSwitchActive: boolean;
  readonly readyToSaveAsDraft: boolean;
  readonly previewSummary: string;
}

interface SavedDraftResponse {
  readonly draftId: string;
  readonly version: number;
  readonly activated: boolean;
  readonly activationState?: 'DRAFT_INACTIVE' | 'ACTIVATED' | 'PAUSED';
  readonly requiresExplicitActivation: true;
  readonly matchedRuleKey: string;
  readonly displayName: string;
}

interface ActivationReceiptResponse {
  readonly activationReceiptId: string;
  readonly status: 'ACTIVATED' | 'PAUSED';
  readonly runId: string | null;
  readonly findingsCount: number;
  readonly actionsCreated: number;
  readonly ruleKey: string;
}

const NL_STARTER_PROMPTS: readonly string[] = [
  'Cảnh báo khẩn cấp nếu khách hàng nhắn tin quá 15 phút chưa được phản hồi SLA',
  'Nhắc nhở nếu Lead chưa được phân công Sales quá 30 phút',
  'Cảnh báo khi công việc nội bộ quá hạn quá 30 phút',
];

export function AutomationAiDraftCard() {
  const [prompt, setPrompt] = useState('');
  const [busy, setBusy] = useState(false);
  const [dryRunBusy, setDryRunBusy] = useState(false);
  const [saveBusy, setSaveBusy] = useState(false);
  const [activateBusy, setActivateBusy] = useState(false);
  const [error, setError] = useState('');
  const [draft, setDraft] = useState<NlDraftResponse | null>(null);
  const [dryRun, setDryRun] = useState<DraftDryRunResponse | null>(null);
  const [saved, setSaved] = useState<SavedDraftResponse | null>(null);
  const [receipt, setReceipt] = useState<ActivationReceiptResponse | null>(null);
  const [savedListRev, setSavedListRev] = useState(0);

  async function generateDraft() {
    if (busy || prompt.trim().length < 5) return;
    setBusy(true);
    setError('');
    setDryRun(null);
    setSaved(null);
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

  function buildDraftPayload(current: NlDraftResponse) {
    return {
      matchedRuleKey: current.matchedRuleKey,
      displayName: current.displayName,
      thresholdMinutes: current.suggestedThresholdMinutes,
      severity: current.suggestedSeverity,
      prompt: current.prompt,
      triggerSummary: current.triggerSummary,
      activated: false,
    };
  }

  async function runDryRun() {
    if (!draft || dryRunBusy) return;
    setDryRunBusy(true);
    setError('');
    try {
      const res = await northStart.request<DraftDryRunResponse>('/v1/automation/drafts/dry-run', {
        method: 'POST',
        body: JSON.stringify(buildDraftPayload(draft)),
        redirectOnForbidden: false,
      });
      setDryRun(res);
    } catch (cause: any) {
      setError(cause?.message || 'Không thể chạy thử (Dry-Run) bản nháp quy tắc.');
    } finally {
      setDryRunBusy(false);
    }
  }

  async function saveDraft() {
    if (!draft || saveBusy) return;
    setSaveBusy(true);
    setError('');
    setReceipt(null);
    try {
      const res = await northStart.request<SavedDraftResponse>('/v1/automation/drafts/save', {
        method: 'POST',
        body: JSON.stringify(buildDraftPayload(draft)),
        redirectOnForbidden: false,
      });
      setSaved(res);
      setSavedListRev((v) => v + 1);
    } catch (cause: any) {
      setError(cause?.message || 'Không thể lưu bản nháp quy tắc.');
    } finally {
      setSaveBusy(false);
    }
  }

  async function activateSavedDraft() {
    if (!saved || activateBusy) return;
    setActivateBusy(true);
    setError('');
    try {
      const res = await northStart.request<ActivationReceiptResponse>(
        `/v1/automation/drafts/${encodeURIComponent(saved.draftId)}/activate`,
        { method: 'POST', body: JSON.stringify({ confirmActivation: true }), redirectOnForbidden: false },
      );
      setReceipt(res);
      setSaved((prev) => (prev ? { ...prev, activated: true, activationState: 'ACTIVATED' } : prev));
      setSavedListRev((v) => v + 1);
    } catch (cause: any) {
      setError(cause?.message || 'Không thể kích hoạt quy tắc (kiểm tra quyền Admin/Manager hoặc Kill-Switch).');
    } finally {
      setActivateBusy(false);
    }
  }

  async function pauseSavedDraft() {
    if (!saved || activateBusy) return;
    setActivateBusy(true);
    setError('');
    try {
      const res = await northStart.request<ActivationReceiptResponse>(
        `/v1/automation/drafts/${encodeURIComponent(saved.draftId)}/pause`,
        { method: 'POST', body: '{}', redirectOnForbidden: false },
      );
      setReceipt(res);
      setSaved((prev) => (prev ? { ...prev, activated: false, activationState: 'PAUSED' } : prev));
      setSavedListRev((v) => v + 1);
    } catch (cause: any) {
      setError(cause?.message || 'Không thể tạm dừng quy tắc.');
    } finally {
      setActivateBusy(false);
    }
  }

  return (
    <div className="mt-3 rounded-lg border border-dashed bg-background p-3 text-xs space-y-2.5" data-testid="automation-ai-draft-card">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-1.5 font-semibold text-foreground">
          <Sparkles className="size-3.5 text-primary" aria-hidden="true" />
          Soạn bản nháp quy tắc tự động hóa bằng tiếng Việt (Chỉ tạo nháp)
        </p>
        <Badge variant="outline" className="text-[10px]">
          <ShieldAlert className="mr-1 size-3" aria-hidden="true" />Chưa kích hoạt tự động
        </Badge>
      </div>
      <div className="flex flex-wrap gap-1.5" data-testid="automation-nl-starter-chips">
        {NL_STARTER_PROMPTS.map((chip) => (
          <button
            key={chip}
            type="button"
            disabled={busy}
            onClick={() => setPrompt(chip)}
            className="rounded-full border border-border bg-muted/30 px-2.5 py-0.5 text-[11px] text-muted-foreground transition-colors hover:border-primary/40 hover:bg-primary/5 hover:text-foreground"
          >
            {chip}
          </button>
        ))}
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
        <div className="rounded-md border bg-muted/20 p-2.5 space-y-2" data-testid="automation-nl-draft-result">
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge variant="secondary" className="font-mono text-[10px]">{draft.matchedRuleKey}</Badge>
            <Badge variant="outline" className="text-[10px]">Ngưỡng: {draft.suggestedThresholdMinutes} phút</Badge>
            <Badge variant="outline" className="text-[10px]">Mức: {draft.suggestedSeverity}</Badge>
            <Badge variant="outline" className="border-amber-300 bg-amber-50 text-[10px] text-amber-950">Bản nháp — Cần Lưu & Chạy thử</Badge>
          </div>
          <p className="font-medium text-foreground">{draft.displayName}</p>
          <p className="text-muted-foreground">{draft.triggerSummary}</p>
          <p className="text-[11px] text-teal-800">{draft.impactPreview}</p>

          <div className="flex flex-wrap gap-2 pt-1">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={dryRunBusy}
              onClick={() => void runDryRun()}
              data-testid="automation-nl-dry-run-btn"
              className="h-7 gap-1 text-[11px]"
            >
              <Play className="size-3" aria-hidden="true" />
              {dryRunBusy ? 'Đang chạy thử…' : 'Chạy thử (Dry-Run & Xem tác động)'}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={saveBusy || (dryRun !== null && !dryRun.readyToSaveAsDraft)}
              onClick={() => void saveDraft()}
              data-testid="automation-nl-save-draft-btn"
              className="h-7 gap-1 text-[11px]"
            >
              <Save className="size-3" aria-hidden="true" />
              {saveBusy ? 'Đang lưu…' : 'Lưu bản nháp (chưa kích hoạt)'}
            </Button>
          </div>

          {dryRun && (
            <div
              className={`rounded-md border p-2 text-[11px] space-y-1 ${dryRun.valid ? 'border-emerald-200 bg-emerald-50 text-emerald-950' : 'border-rose-200 bg-rose-50 text-rose-900'}`}
              data-testid="automation-nl-dry-run-result"
            >
              <p className="font-semibold">
                {dryRun.valid ? 'Kiểm định Dry-Run đạt' : 'Kiểm định Dry-Run chưa đạt'} · Thực thể ước tính: {dryRun.estimatedAffectedEntities} · Chặn tác động phụ
              </p>
              <p>{dryRun.previewSummary}</p>
              {dryRun.schemaErrors.map((err) => <p key={err} className="text-rose-800">• {err}</p>)}
              {dryRun.permissionErrors.map((err) => <p key={err} className="text-rose-800">• {err}</p>)}
            </div>
          )}

          {saved && (
            <div className="space-y-2 rounded-md border border-sky-200 bg-sky-50 p-2 text-[11px] text-sky-950" data-testid="automation-nl-saved-draft">
              <p className="flex items-center gap-1.5">
                <CheckCircle2 className="size-3.5 shrink-0" aria-hidden="true" />
                {saved.activated
                  ? `Đã kích hoạt bản nháp v${saved.version} (${saved.matchedRuleKey}) — có thể tạm dừng hoặc tắt bằng Kill-Switch bất cứ lúc nào.`
                  : `Đã lưu bản nháp v${saved.version} (${saved.matchedRuleKey}) ở trạng thái chưa kích hoạt — cần Admin/Manager bật thủ công.`}
              </p>
              <div className="flex flex-wrap gap-1.5" data-testid="automation-nl-starter-chips">
        {NL_STARTER_PROMPTS.map((chip) => (
          <button
            key={chip}
            type="button"
            disabled={busy}
            onClick={() => setPrompt(chip)}
            className="rounded-full border border-border bg-muted/30 px-2.5 py-0.5 text-[11px] text-muted-foreground transition-colors hover:border-primary/40 hover:bg-primary/5 hover:text-foreground"
          >
            {chip}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
                {!saved.activated ? (
                  <Button
                    type="button"
                    size="sm"
                    disabled={activateBusy || dryRun?.killSwitchActive === true}
                    onClick={() => void activateSavedDraft()}
                    data-testid="automation-nl-activate-draft-btn"
                    className="h-7 text-[11px]"
                  >
                    {activateBusy ? 'Đang kích hoạt…' : 'Xác nhận & Kích hoạt quy tắc'}
                  </Button>
                ) : (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={activateBusy}
                    onClick={() => void pauseSavedDraft()}
                    data-testid="automation-nl-pause-draft-btn"
                    className="h-7 text-[11px]"
                  >
                    {activateBusy ? 'Đang tạm dừng…' : 'Tạm dừng quy tắc'}
                  </Button>
                )}
              </div>
              {receipt && (
                <p className="font-mono text-[10px] text-sky-900" data-testid="automation-nl-activation-receipt">
                  Biên nhận: {receipt.activationReceiptId} · Trạng thái: {receipt.status}
                  {receipt.runId ? ` · Run: ${receipt.runId} · Phát hiện: ${receipt.findingsCount} · Hành động tạo mới: ${receipt.actionsCreated}` : ''}
                </p>
              )}
            </div>
          )}
        </div>
      )}
      <AutomationSavedDraftsPanel refreshSignal={savedListRev} />
    </div>
  );
}
