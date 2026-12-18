import type { DurableAgentId, DurableAgentRuntimeStore } from '../../ports/durable-agent-runtime';
import type {
  CoreBrainNumericVerification,
  CoreBrainReceiptInput,
  CoreBrainReceiptRecord,
  CoreBrainReceiptStore,
} from './core-brain.service';

export const CORE_BRAIN_AGENT_ID = 'CORE_BRAIN' as unknown as DurableAgentId;
const NUMBER_TOKEN_RE = /(?<![A-Za-z0-9_])(\d{1,3}(?:[.,]\d{3})+(?:[.,]\d+)?|\d+(?:[.,]\d+)?)(%?)(?![A-Za-z0-9_])/g;

function normalizeNumericToken(rawDigits: string): string {
  if (/^\d{1,3}(?:\.\d{3})+$/.test(rawDigits)) return rawDigits.replace(/\./g, '');
  if (/^\d{1,3}(?:,\d{3})+$/.test(rawDigits)) return rawDigits.replace(/,/g, '');
  if (/^\d{1,3}(?:\.\d{3})+,\d+$/.test(rawDigits)) return rawDigits.replace(/\./g, '').replace(',', '.');
  if (/^\d{1,3}(?:,\d{3})+\.\d+$/.test(rawDigits)) return rawDigits.replace(/,/g, '');
  if (/^\d+,\d+$/.test(rawDigits)) return rawDigits.replace(',', '.');
  return rawDigits;
}

function addNumericVariants(target: Set<string>, n: number): void {
  if (!Number.isFinite(n)) return;
  const abs = Math.abs(n);
  target.add(String(abs));
  if (!Number.isInteger(abs)) {
    target.add(Number(abs.toFixed(2)).toString());
    target.add(Number(abs.toFixed(1)).toString());
  }
  if (abs > 0 && abs <= 1) {
    const pct = abs * 100;
    target.add(String(pct));
    target.add(Number(pct.toFixed(2)).toString());
    target.add(Number(pct.toFixed(1)).toString());
    target.add(String(Math.round(pct)));
  }
}

function collectEvidenceNumbers(value: unknown, target: Set<string>, depth = 0): void {
  if (depth > 8 || value === null || value === undefined) return;
  if (typeof value === 'number') { addNumericVariants(target, value); return; }
  if (typeof value === 'string') {
    for (const m of value.matchAll(NUMBER_TOKEN_RE)) {
      const canonical = normalizeNumericToken(m[1]);
      target.add(canonical);
      const parsed = Number(canonical);
      if (Number.isFinite(parsed)) addNumericVariants(target, parsed);
    }
    return;
  }
  if (Array.isArray(value)) { for (const item of value) collectEvidenceNumbers(item, target, depth + 1); return; }
  if (typeof value === 'object') { for (const val of Object.values(value as Record<string, unknown>)) collectEvidenceNumbers(val, target, depth + 1); }
}

export function verifyNumericClaimsAgainstEvidence(answer: string, evidencePayloads: readonly unknown[]): CoreBrainNumericVerification {
  const evidenceNumbers = new Set<string>();
  for (const payload of evidencePayloads) collectEvidenceNumbers(payload, evidenceNumbers);
  const extracted: string[] = [];
  const supported: string[] = [];
  const unsupported: string[] = [];
  const seen = new Set<string>();
  for (const match of answer.matchAll(NUMBER_TOKEN_RE)) {
    const display = `${match[1]}${match[2]}`;
    if (seen.has(display)) continue;
    seen.add(display);
    extracted.push(display);
    const canonical = normalizeNumericToken(match[1]);
    const numVal = Number(canonical);
    if (evidenceNumbers.has(canonical) || (Number.isFinite(numVal) && evidenceNumbers.has(String(numVal)))) supported.push(display);
    else unsupported.push(display);
  }
  return Object.freeze({
    verified: unsupported.length === 0,
    extractedNumbers: Object.freeze(extracted),
    supportedNumbers: Object.freeze(supported),
    unsupportedNumbers: Object.freeze(unsupported),
    action: unsupported.length === 0 ? 'VERIFIED' : 'REFUSED_UNSUPPORTED_NUMBERS',
  });
}

/** Adapts `DurableAgentRuntimeStore` (`agent_run` + `agent_step`) as a durable Core Brain receipt store. */
export function createDurableCoreBrainReceiptStore(store: DurableAgentRuntimeStore): CoreBrainReceiptStore {
  return {
    async recordRunReceipt(input: CoreBrainReceiptInput): Promise<CoreBrainReceiptRecord> {
      const run = await store.createRun({
        workspaceId: input.workspaceId, agentId: CORE_BRAIN_AGENT_ID, agentVersion: '1.0', triggerKind: 'manual',
        generationMode: input.executionMode, actorUserId: input.actorUserId, actorRole: input.actorRole,
        inputSummary: { requestId: input.requestId, question: input.question.slice(0, 600), providerId: input.providerId },
        budgetTokensMax: 1200, timeoutMs: 30_000,
      });
      let stepIndex = 1;
      await store.appendStep({
        workspaceId: input.workspaceId, runId: run.id, stepIndex, stepKind: 'context_load', toolId: 'core_brain.plan',
        status: input.plan ? 'completed' : 'failed',
        provenanceJson: { requestId: input.requestId, providerId: input.providerId, executionMode: input.executionMode, plan: input.plan },
        durationMs: 0,
      });
      for (const inv of input.toolInvocations) {
        stepIndex += 1;
        await store.appendStep({
          workspaceId: input.workspaceId, runId: run.id, stepIndex, stepKind: 'tool_call', toolId: inv.toolId, status: inv.status,
          provenanceJson: { requestId: input.requestId, evidenceSourceId: inv.evidenceSourceId ?? null, errorCode: inv.errorCode ?? null },
          durationMs: inv.durationMs,
        });
      }
      stepIndex += 1;
      await store.appendStep({
        workspaceId: input.workspaceId, runId: run.id, stepIndex, stepKind: 'verify', toolId: 'core_brain.verify',
        status: input.status === 'completed' ? 'completed' : input.status === 'cancelled' ? 'skipped' : 'failed',
        provenanceJson: {
          requestId: input.requestId, providerId: input.providerId, citations: input.citations,
          numericVerification: input.numericVerification, autoSendForbidden: true, commercialStateMutated: false,
        },
        durationMs: 0,
      });
      const completed = await store.completeRun({
        workspaceId: input.workspaceId, runId: run.id, status: input.status,
        outputJson: {
          requestId: input.requestId, providerId: input.providerId, executionMode: input.executionMode,
          answer: input.answer, citations: input.citations, numericVerification: input.numericVerification,
          autoSendForbidden: true, commercialStateMutated: false,
        },
        toolsInvoked: input.toolInvocations.map((t) => t.toolId), stepCount: stepIndex, errorCode: input.errorCode ?? null,
      });
      return Object.freeze({ runId: completed.id, persistedAt: completed.completedAt ?? completed.createdAt });
    },
  };
}
