import { randomUUID } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import { DurableAgentRuntimeError } from '../../ports/durable-agent-runtime';
import { ModelProviderError, type ModelGenerationMode, type ModelStructuredOutputContract } from '../../ports/model-provider';
import type { AiModelGatewayService } from './ai-model-gateway.service';

const MAX_PAYLOAD_CHARS = 512 * 1024;
const MAX_ROWS = 500;
const MAX_COLS = 30;

export interface TabularColumnStats {
  readonly column: string;
  readonly nonNullCount: number;
  readonly nullCount: number;
  readonly numericCount: number;
  readonly sum: number | null;
  readonly mean: number | null;
  readonly min: number | null;
  readonly max: number | null;
  readonly stdDev: number | null;
}

export interface TabularOutlierRow {
  readonly rowIndex: number;
  readonly column: string;
  readonly value: number;
  readonly zScore: number;
}

export interface TabularOrDocumentAnalysisResult {
  readonly requestId: string;
  readonly format: 'csv' | 'tsv' | 'json' | 'document_text';
  readonly generationMode: ModelGenerationMode;
  readonly rowCount: number;
  readonly columnCount: number;
  readonly columns: readonly TabularColumnStats[];
  readonly outliers: readonly TabularOutlierRow[];
  readonly chartSpec: Readonly<{
    readonly chartType: 'bar';
    readonly title: string;
    readonly metricColumn: string | null;
    readonly series: ReadonlyArray<{ readonly label: string; readonly value: number }>;
  }> | null;
  readonly summary: string;
  readonly caveats: readonly string[];
  readonly review: 'REQUIRES_HUMAN_REVIEW';
  readonly autoSendForbidden: true;
  readonly commercialStateMutated: false;
}

const NARRATIVE_CONTRACT: ModelStructuredOutputContract<{ readonly summary: string }> = Object.freeze({
  schemaId: 'north_start_tabular_narrative',
  schemaVersion: '1',
  parse(raw: unknown) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new ModelProviderError('SCHEMA_VALIDATION_FAILED', 502, 'Invalid narrative object');
    const summary = typeof (raw as Record<string, unknown>).summary === 'string' ? String((raw as Record<string, unknown>).summary).trim().slice(0, 1500) : '';
    if (!summary) throw new ModelProviderError('SCHEMA_VALIDATION_FAILED', 502, 'summary required');
    return Object.freeze({ summary });
  },
});

function parseDelimited(content: string, delimiter: ',' | '\t'): { headers: string[]; rows: Record<string, string>[] } {
  const lines = content.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.length > 0);
  if (lines.length === 0) return { headers: [], rows: [] };
  const splitLine = (line: string): string[] => {
    const out: string[] = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i]!;
      if (ch === '"') { inQuotes = !inQuotes; continue; }
      if (ch === delimiter && !inQuotes) { out.push(cur.trim()); cur = ''; continue; }
      cur += ch;
    }
    out.push(cur.trim());
    return out;
  };
  const headers = splitLine(lines[0]!).slice(0, MAX_COLS).map((h, i) => h || `col_${i + 1}`);
  const rows: Record<string, string>[] = [];
  for (const line of lines.slice(1, MAX_ROWS + 1)) {
    const cells = splitLine(line);
    const obj: Record<string, string> = {};
    headers.forEach((h, i) => { obj[h] = cells[i] ?? ''; });
    rows.push(obj);
  }
  return { headers, rows };
}

/**
 * Section III.09 — Multimodal Document, Tabular (CSV/TSV/JSON) & Chart Intelligence Service.
 * Computes exact deterministic column statistics, Z-score anomalies, and chart specs outside the LLM,
 * then optionally generates an evidence-grounded Vietnamese narrative via the governed Model Gateway.
 */
export class MultimodalTabularService {
  constructor(
    private readonly gateway: Pick<AiModelGatewayService, 'executeStructured'> | null,
    private readonly syntheticWorkspace: boolean = false,
  ) {}

  async analyzeTabularOrDocument(
    actor: AuthContext | null,
    input: { readonly format: 'csv' | 'tsv' | 'json' | 'document_text'; readonly content: string; readonly title?: string; readonly question?: string },
  ): Promise<TabularOrDocumentAnalysisResult> {
    if (!actor?.workspaceId?.trim() || !actor.userId?.trim()) {
      throw new DurableAgentRuntimeError('UNAUTHORIZED', 401, 'Authenticated session required');
    }
    if (actor.isDemo || (actor.role !== 'admin' && actor.role !== 'manager' && actor.role !== 'sales')) {
      throw new DurableAgentRuntimeError('FORBIDDEN', 403, 'Role not authorized for multimodal tabular/document analysis');
    }
    if (!input || typeof input.content !== 'string' || input.content.trim().length < 2 || input.content.length > MAX_PAYLOAD_CHARS) {
      throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'content must be 2..524288 characters');
    }
    const format = input.format;
    if (format !== 'csv' && format !== 'tsv' && format !== 'json' && format !== 'document_text') {
      throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'format must be csv, tsv, json, or document_text');
    }

    const requestId = randomUUID();
    const title = typeof input.title === 'string' && input.title.trim() ? input.title.trim().slice(0, 120) : 'Phân tích dữ liệu đa phương thức';
    const caveats: string[] = ['Bản phân tích nháp AI (I-03); không tự động xác minh thanh toán hoặc ghi đè dữ liệu nghiệp vụ.'];

    let headers: string[] = [];
    let rows: Record<string, unknown>[] = [];
    if (format === 'csv' || format === 'tsv') {
      const parsed = parseDelimited(input.content, format === 'csv' ? ',' : '\t');
      headers = parsed.headers;
      rows = parsed.rows;
    } else if (format === 'json') {
      let parsed: unknown;
      try { parsed = JSON.parse(input.content); } catch { throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'Invalid JSON tabular payload'); }
      const arr = Array.isArray(parsed) ? parsed : [parsed];
      rows = arr.slice(0, MAX_ROWS).filter((r): r is Record<string, unknown> => Boolean(r) && typeof r === 'object' && !Array.isArray(r));
      const keySet = new Set<string>();
      for (const r of rows) for (const k of Object.keys(r)) if (keySet.size < MAX_COLS) keySet.add(k);
      headers = [...keySet];
    }

    const columns: TabularColumnStats[] = [];
    const outliers: TabularOutlierRow[] = [];
    let primaryMetricCol: string | null = null;
    let labelCol: string | null = null;

    if (headers.length > 0 && rows.length > 0) {
      const currencyCol = headers.find((h) => /currency|tien_te|tiền_tệ/i.test(h)) ?? null;
      const distinctCurrencies = new Set<string>();
      if (currencyCol) {
        for (const r of rows) {
          const val = Object.prototype.hasOwnProperty.call(r, currencyCol) ? r[currencyCol] : undefined;
          const norm = val === null || val === undefined ? '' : String(val).trim().toUpperCase();
          if (norm) distinctCurrencies.add(norm);
        }
      }
      const isMixedCurrency = distinctCurrencies.size > 1;
      if (isMixedCurrency) {
        caveats.push(`Phát hiện nhiều đơn vị tiền tệ (${[...distinctCurrencies].join(', ')}): không cộng gộp hoặc tính trung bình/Z-score xuyên tiền tệ.`);
      } else if (currencyCol) {
        caveats.push(`Phát hiện cột tiền tệ (${[...distinctCurrencies][0] ?? 'đơn nhất'}): chỉ số được giữ nguyên theo nguyên tệ.`);
      }
      for (const col of headers) {
        let nonNull = 0;
        const nums: Array<{ idx: number; val: number }> = [];
        rows.forEach((r, idx) => {
          const raw = Object.prototype.hasOwnProperty.call(r, col) ? r[col] : undefined;
          const str = raw === null || raw === undefined ? '' : String(raw).trim();
          if (str.length > 0) {
            nonNull += 1;
            const n = Number(str.replace(/,/g, ''));
            if (Number.isFinite(n)) nums.push({ idx, val: n });
          }
        });
        if (!labelCol && nums.length === 0 && nonNull > 0) labelCol = col;
        if (nums.length > 0) {
          if (!primaryMetricCol) primaryMetricCol = col;
          if (isMixedCurrency) {
            columns.push(Object.freeze({
              column: col, nonNullCount: nonNull, nullCount: rows.length - nonNull, numericCount: nums.length,
              sum: null, mean: null, min: null, max: null, stdDev: null,
            }));
            continue;
          }
          const sum = nums.reduce((s, x) => s + x.val, 0);
          const mean = sum / nums.length;
          const variance = nums.reduce((s, x) => s + (x.val - mean) ** 2, 0) / nums.length;
          const stdDev = Math.sqrt(variance);
          const finiteStats = Number.isFinite(sum) && Number.isFinite(mean) && Number.isFinite(stdDev);
          if (finiteStats && stdDev > 0 && nums.length >= 4) {
            for (const item of nums) {
              const z = (item.val - mean) / stdDev;
              if (Number.isFinite(z) && Math.abs(z) >= 2.0 && outliers.length < 10) {
                outliers.push(Object.freeze({ rowIndex: item.idx + 1, column: col, value: item.val, zScore: Number(z.toFixed(2)) }));
              }
            }
          }
          columns.push(Object.freeze({
            column: col, nonNullCount: nonNull, nullCount: rows.length - nonNull, numericCount: nums.length,
            sum: finiteStats ? Number(sum.toFixed(2)) : null,
            mean: finiteStats ? Number(mean.toFixed(2)) : null,
            min: Math.min(...nums.map((x) => x.val)),
            max: Math.max(...nums.map((x) => x.val)),
            stdDev: finiteStats ? Number(stdDev.toFixed(2)) : null,
          }));
        } else {
          columns.push(Object.freeze({
            column: col, nonNullCount: nonNull, nullCount: rows.length - nonNull, numericCount: 0,
            sum: null, mean: null, min: null, max: null, stdDev: null,
          }));
        }
      }
    }

    const chartSpec = primaryMetricCol && rows.length > 0
      ? Object.freeze({
          chartType: 'bar' as const,
          title: `${title} — ${primaryMetricCol}`,
          metricColumn: primaryMetricCol,
          series: Object.freeze(
            rows.slice(0, 10).map((r, idx) => ({
              label: labelCol && r[labelCol] ? String(r[labelCol]).slice(0, 40) : `Dòng ${idx + 1}`,
              value: Number(String(r[primaryMetricCol!] ?? '0').replace(/,/g, '')) || 0,
            })),
          ),
        })
      : null;

    let generationMode: ModelGenerationMode = 'DETERMINISTIC_RULES';
    let summary = format === 'document_text'
      ? `Tài liệu "${title}" có ${input.content.trim().length} ký tự (${input.content.trim().split(/\s+/).length} từ). Đã trích xuất ngữ cảnh an toàn ở chế độ bản nháp.`
      : `Bảng "${title}" gồm ${rows.length} dòng × ${headers.length} cột; phát hiện ${outliers.length} điểm bất thường thống kê (|Z| >= 2.0).`;

    if (this.gateway) {
      const sourceId = `multimodal:${format}:${requestId}`;
      const exec = await this.gateway.executeStructured({
        actor,
        taskClass: 'complex_reasoning',
        dataClassification: this.syntheticWorkspace ? 'synthetic' : 'real',
        request: {
          context: {
            auth: actor, workspaceId: actor.workspaceId, correlationId: `tabular:${requestId}`,
            purpose: 'copilot_analysis', timeoutMs: 45_000, maxOutputTokens: 1_500,
            requireEvidenceCitations: true, draftOnly: true,
          },
          systemPrompt: `Summarize this commercial ${format} analysis in Vietnamese (I-03 draft-only). Return ONLY JSON: {"summary":"...","citations":[{"sourceId":"${sourceId}","quote":"..."}]}. Use ONLY exact computed figures.`,
          userPrompt: JSON.stringify({ title, question: input.question ?? null, rowCount: rows.length, columns: columns.slice(0, 8), outliers, documentPreview: format === 'document_text' ? input.content.slice(0, 1200) : undefined }),
          evidence: [{ sourceId, sourceKind: 'source_receipt', excerpt: JSON.stringify({ rowCount: rows.length, columns: columns.slice(0, 6), outliers }).slice(0, 1200) }],
          outputContract: NARRATIVE_CONTRACT,
        },
      }).catch(() => ({ ok: false as const, result: undefined }));
      if (exec.ok && exec.result) {
        generationMode = exec.result.generationMode;
        summary = exec.result.output.summary;
      }
    }

    return Object.freeze({
      requestId,
      format,
      generationMode,
      rowCount: rows.length,
      columnCount: headers.length,
      columns: Object.freeze(columns),
      outliers: Object.freeze(outliers),
      chartSpec,
      summary,
      caveats: Object.freeze(caveats),
      review: 'REQUIRES_HUMAN_REVIEW' as const,
      autoSendForbidden: true as const,
      commercialStateMutated: false as const,
    });
  }
}
