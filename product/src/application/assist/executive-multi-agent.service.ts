import { createHash } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import type { CommercialToolId, CommercialToolRegistry } from '../../ports/commercial-tool-registry';
import {
  DurableAgentRuntimeError,
  type AgentStepRecord,
  type DurableAgentRuntimeStore,
} from '../../ports/durable-agent-runtime';
import {
  ModelProviderError,
  type ModelGenerationMode,
  type ModelIntelligenceMode,
  type ModelStructuredOutputContract,
} from '../../ports/model-provider';
import type { AiModelGatewayService } from './ai-model-gateway.service';
import { sanitizeText } from './durable-agent-runtime.helpers';

export interface SpecialistFindingBlock {
  readonly specialistId: 'data_quality' | 'marketing' | 'customer_inbox' | 'sales_service' | 'operations_revenue';
  readonly displayName: string;
  readonly toolsInvoked: readonly CommercialToolId[];
  readonly status: 'ok' | 'partial' | 'unavailable';
  readonly summary: string;
  readonly evidence: Readonly<Record<string, unknown>>;
}

export interface ExecutiveActionItem {
  readonly priority: 'high' | 'medium' | 'low';
  readonly ownerRole: 'marketing_manager' | 'sales_manager' | 'cskh_lead' | 'operations_manager' | 'admin';
  readonly action: string;
  readonly targetKpi: string;
  readonly requiresHumanApproval: true;
}

export interface ExecutiveChartSpec {
  readonly chartType: 'bar';
  readonly title: string;
  readonly separatedByCurrency: true;
  readonly series: ReadonlyArray<{
    readonly label: string;
    readonly currency: string;
    readonly value: number;
    readonly secondaryValue?: number;
  }>;
}

export interface ExecutiveRootCauseResult {
  readonly runId: string;
  readonly agentId: 'AG-10_EXECUTIVE_MASTER';
  readonly intelligenceMode: ModelIntelligenceMode;
  readonly generationMode: ModelGenerationMode;
  readonly question: string;
  readonly generatedAt: string;
  readonly executiveSummary: string;
  readonly rootCauseHypotheses: readonly string[];
  readonly missingEvidenceDisclosures: readonly string[];
  readonly specialists: readonly SpecialistFindingBlock[];
  readonly actionPlan: readonly ExecutiveActionItem[];
  readonly chartSpec: ExecutiveChartSpec;
  readonly proposalId: string | null;
  readonly review: 'REQUIRES_HUMAN_REVIEW';
  readonly autoSendForbidden: true;
  readonly commercialStateMutated: false;
}

interface ExecutiveLlmSynthesis {
  readonly executiveSummary: string;
  readonly rootCauseHypotheses: readonly string[];
}

const EXEC_SYNTH_CONTRACT: ModelStructuredOutputContract<ExecutiveLlmSynthesis> = Object.freeze({
  schemaId: 'north_start_executive_root_cause',
  schemaVersion: '1',
  parse(raw: unknown): ExecutiveLlmSynthesis {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new ModelProviderError('SCHEMA_VALIDATION_FAILED', 502, 'Executive synthesis must be an object');
    }
    const obj = raw as Record<string, unknown>;
    const executiveSummary = typeof obj.executiveSummary === 'string' ? obj.executiveSummary.trim().slice(0, 2000) : '';
    if (!executiveSummary) throw new ModelProviderError('SCHEMA_VALIDATION_FAILED', 502, 'executiveSummary required');
    const rootCauseHypotheses = Array.isArray(obj.rootCauseHypotheses)
      ? obj.rootCauseHypotheses.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).slice(0, 6).map((x) => x.trim().slice(0, 260))
      : [];
    return Object.freeze({ executiveSummary, rootCauseHypotheses: Object.freeze(rootCauseHypotheses) });
  },
});

/**
 * Section III.04 & Section VI — Enterprise Multi-Agent Cross-Domain Orchestrator (`AG-10_EXECUTIVE_MASTER`).
 * Fans out in parallel across 5 specialist streams (Data Quality, Marketing, Customer/Inbox, Sales/Service,
 * Operations/Revenue), reconciles cross-domain evidence honestly without fabricating missing data,
 * builds structured KPI chart specs + draft action plans, and optionally invokes the governed LLM gateway.
 */
export class ExecutiveMultiAgentService {
  constructor(
    private readonly deps: {
      readonly tools: CommercialToolRegistry;
      readonly store: DurableAgentRuntimeStore;
      readonly gateway?: Pick<AiModelGatewayService, 'executeStructured' | 'isEmergencyDisabled'> & { readonly isEmergencyDisabledAsync?: (workspaceId: string) => Promise<boolean> };
      readonly automation?: { readonly isKillSwitchActive?: (workspaceId: string) => Promise<boolean> };
      readonly isAgentPaused?: (workspaceId: string, agentId: 'AG-10_EXECUTIVE_MASTER') => Promise<boolean>;
      readonly syntheticWorkspace?: boolean;
      readonly clock?: () => Date;
    },
  ) {}

  private clock(): Date {
    return this.deps.clock ? this.deps.clock() : new Date();
  }

  private async safeTool(actor: AuthContext, toolId: CommercialToolId, input: Record<string, unknown>) {
    try {
      const res = await this.deps.tools.executeTool<Record<string, unknown>>(actor, toolId, input);
      return { ok: true as const, data: res.data };
    } catch (err) {
      return { ok: false as const, errorCode: err instanceof Error ? err.message.slice(0, 80) : 'TOOL_UNAVAILABLE', data: {} as Record<string, unknown> };
    }
  }

  async runExecutiveRootCauseAnalysis(
    actor: AuthContext | null,
    input?: { readonly question?: string; readonly intelligenceMode?: ModelIntelligenceMode; readonly emitProposal?: boolean },
  ): Promise<ExecutiveRootCauseResult> {
    if (!actor?.workspaceId?.trim() || !actor.userId?.trim()) {
      throw new DurableAgentRuntimeError('UNAUTHORIZED', 401, 'Authenticated session required');
    }
    if (actor.isDemo || (actor.role !== 'admin' && actor.role !== 'manager')) {
      throw new DurableAgentRuntimeError('FORBIDDEN', 403, 'Executive multi-agent analysis requires admin or manager role');
    }
    const dbPaused = typeof this.deps.gateway?.isEmergencyDisabledAsync === 'function'
      ? await this.deps.gateway.isEmergencyDisabledAsync(actor.workspaceId)
      : false;
    if (this.deps.gateway?.isEmergencyDisabled(actor.workspaceId) || dbPaused) {
      throw new DurableAgentRuntimeError('KILL_SWITCH_ACTIVE', 409, 'Workspace AI emergency pause is active');
    }
    if (this.deps.automation?.isKillSwitchActive && (await this.deps.automation.isKillSwitchActive(actor.workspaceId))) {
      throw new DurableAgentRuntimeError('KILL_SWITCH_ACTIVE', 409, 'Workspace automation kill-switch is active; AI execution paused');
    }
    if (await this.deps.isAgentPaused?.(actor.workspaceId, 'AG-10_EXECUTIVE_MASTER')) {
      throw new DurableAgentRuntimeError('INVALID_STATE_TRANSITION', 409, 'AGENT_PAUSED: AG-10_EXECUTIVE_MASTER is paused');
    }

    const question = typeof input?.question === 'string' && input.question.trim().length >= 4
      ? input.question.trim().slice(0, 600)
      : 'Phân tích toàn bộ hoạt động Marketing, Khách hàng, Sales, CSKH và Vận hành trong 30 ngày gần nhất; xác định nguyên nhân gốc và đề xuất kế hoạch hành động kèm KPI.';
    const rawMode = input?.intelligenceMode;
    const intelligenceMode: ModelIntelligenceMode =
      rawMode === 'fast' || rawMode === 'balanced' || rawMode === 'deep' || rawMode === 'research' ? rawMode : 'deep';

    const run = await this.deps.store.createRun({
      workspaceId: actor.workspaceId,
      agentId: 'AG-10_EXECUTIVE_MASTER',
      agentVersion: '1.0',
      triggerKind: 'manual',
      generationMode: 'DETERMINISTIC_RULES',
      actorUserId: actor.userId,
      actorRole: actor.role,
      inputSummary: { question, intelligenceMode },
      budgetTokensMax: 3_000,
      timeoutMs: 60_000,
    });

    const steps: AgentStepRecord[] = [];
    const recordStep = async (toolId: string, status: 'completed' | 'failed', provenance: Record<string, unknown>, startedMs: number) => {
      const s = await this.deps.store.appendStep({
        workspaceId: actor.workspaceId,
        runId: run.id,
        stepIndex: steps.length + 1,
        stepKind: 'tool_call',
        toolId,
        status,
        provenanceJson: provenance,
        durationMs: Math.max(0, this.clock().getTime() - startedMs),
      });
      steps.push(s);
    };

    try {
      const tFanout = this.clock().getTime();
      // Parallel 5-Specialist Fan-Out (Section VI Master Agent architecture)
      const [dqRes, adsRes, cmpRes, inboxRes, queueRes, svcRes, opsRes, revRes, orgRes] = await Promise.all([
        this.safeTool(actor, 'ops.read_data_quality', {}),
        this.safeTool(actor, 'ads.read_campaign_summary', {}),
        this.safeTool(actor, 'analytics.compare_periods', {}),
        this.safeTool(actor, 'inbox.read_conversation_summary', { limit: 12 }),
        this.safeTool(actor, 'ops.read_work_queue', { limit: 15 }),
        this.safeTool(actor, 'service.read_cases_and_retention', { limit: 15 }),
        this.safeTool(actor, 'ops.read_manager_exceptions', {}),
        this.safeTool(actor, 'revenue.read_intelligence', { window: '30d' }),
        this.safeTool(actor, 'org.read_team_structure', {}),
      ]);

      const missingEvidenceDisclosures: string[] = [];
      const dqStatus = String((dqRes.data.snapshot as { overall?: { status?: string } } | undefined)?.overall?.status ?? 'UNKNOWN');
      const dqWarnings = ((dqRes.data.snapshot as { overall?: { warnings?: string[] } } | undefined)?.overall?.warnings ?? []) as string[];
      if (dqStatus !== 'SOURCE_RECONCILED') {
        missingEvidenceDisclosures.push(`Chất lượng dữ liệu kết nối hiện ở trạng thái ${dqStatus}${dqWarnings.length > 0 ? ` (${dqWarnings.slice(0, 2).join('; ')})` : ''}; không thể kết luận nhân quả tuyệt đối cho các nguồn chưa đồng bộ đủ.`);
      }

      const buckets = ((adsRes.data.buckets ?? []) as Array<{ provider: string; currency: string; spend: number; impressions: number; clicks: number; leads?: number | null }>);
      const totalConversations = Number(inboxRes.data.totalConversations ?? 0);
      const inboxItems = ((inboxRes.data.items ?? []) as Array<{ linkedLeadId?: string | null }>);
      const unlinkedInboxCount = inboxItems.filter((i) => !i.linkedLeadId).length;
      const leadsCount = Number(queueRes.data.totalReturned ?? 0);
      const openCases = Number(svcRes.data.openCases ?? 0);
      const openOpsActions = Number(((opsRes.data.openActions as { items?: unknown[] } | undefined)?.items ?? []).length);
      const activeMembers = Number(orgRes.data.totalActiveMembers ?? 0);

      if (leadsCount === 0) {
        missingEvidenceDisclosures.push('Không gian làm việc hiện ghi nhận 0 Lead trong hàng đợi được phân quyền — cần kiểm tra quy trình chuyển đổi từ Hội thoại (Qualification Candidate) sang Lead trước khi tính tỷ lệ chốt Sales.');
      }
      if (buckets.length === 0) {
        missingEvidenceDisclosures.push('Chưa có bản ghi chi tiêu quảng cáo trong kỳ đối chiếu.');
      }

      const specialists: readonly SpecialistFindingBlock[] = Object.freeze([
        {
          specialistId: 'data_quality',
          displayName: 'Data Quality Specialist',
          toolsInvoked: ['ops.read_data_quality'],
          status: dqRes.ok ? (dqStatus === 'SOURCE_RECONCILED' ? 'ok' : 'partial') : 'unavailable',
          summary: `Trạng thái dữ liệu kết nối: ${dqStatus}. Cảnh báo: ${dqWarnings.length}.`,
          evidence: { status: dqStatus, warnings: dqWarnings.slice(0, 4) },
        },
        {
          specialistId: 'marketing',
          displayName: 'Marketing Ads Specialist',
          toolsInvoked: ['ads.read_campaign_summary', 'analytics.compare_periods'],
          status: adsRes.ok ? 'ok' : 'unavailable',
          summary: buckets.length > 0
            ? `Ghi nhận ${buckets.length} nhóm tiền tệ/nền tảng quảng cáo (${buckets.slice(0, 4).map((b) => `${b.provider}: ${b.spend.toLocaleString('en-US')} ${b.currency}`).join('; ')}).`
            : 'Chưa có dữ liệu chi tiêu quảng cáo trong kỳ.',
          evidence: { buckets: buckets.slice(0, 8), comparisons: (cmpRes.data.comparisons ?? []) },
        },
        {
          specialistId: 'customer_inbox',
          displayName: 'Customer & Inbox Specialist',
          toolsInvoked: ['inbox.read_conversation_summary'],
          status: inboxRes.ok ? 'ok' : 'unavailable',
          summary: `Tổng ${totalConversations} hội thoại trong hộp thư; ${unlinkedInboxCount}/${inboxItems.length} hội thoại mẫu gần nhất chưa gắn Lead.`,
          evidence: { totalConversations, sampleSize: inboxItems.length, unlinkedInboxCount },
        },
        {
          specialistId: 'sales_service',
          displayName: 'Sales & CSKH Specialist',
          toolsInvoked: ['ops.read_work_queue', 'service.read_cases_and_retention'],
          status: queueRes.ok || svcRes.ok ? 'ok' : 'unavailable',
          summary: `Hàng đợi Sales có ${leadsCount} Lead khả dụng; CSKH có ${openCases} phiếu dịch vụ đang mở.`,
          evidence: { leadsCount, openCases, totalServiceCases: Number(svcRes.data.totalCases ?? 0) },
        },
        {
          specialistId: 'operations_revenue',
          displayName: 'Operations, Org & Revenue Specialist',
          toolsInvoked: ['ops.read_manager_exceptions', 'revenue.read_intelligence', 'org.read_team_structure'],
          status: opsRes.ok || revRes.ok ? 'ok' : 'unavailable',
          summary: `Vận hành có ${openOpsActions} ngoại lệ SLA/tự động hóa đang mở; cơ cấu nhân sự hoạt động: ${activeMembers} thành viên.`,
          evidence: { openOpsActions, activeMembers, revenueAvailable: Boolean(revRes.data.available) },
        },
      ]);

      await recordStep('ag10.parallel_5_specialist_fanout', 'completed', {
        specialistsExecuted: specialists.length, dqStatus, bucketsCount: buckets.length, totalConversations, leadsCount, openCases, openOpsActions,
      }, tFanout);

      const hypotheses: string[] = [];
      if (unlinkedInboxCount > 0 && leadsCount === 0) {
        hypotheses.push(`Điểm nghẽn chuyển đổi Hội thoại → Lead: có ${totalConversations} hội thoại (${unlinkedInboxCount}/${inboxItems.length} mẫu gần nhất chưa gắn Lead) trong khi hàng đợi Lead bằng 0.`);
      }
      if (openOpsActions > 0) {
        hypotheses.push(`Tồn đọng vận hành & SLA: ${openOpsActions} hành động ngoại lệ tự động hóa đang mở cần phân công xử lý.`);
      }
      if (openCases > 0) {
        hypotheses.push(`Rủi ro trải nghiệm & giữ chân: ${openCases} phiếu CSKH chưa đóng cần ưu tiên giải quyết.`);
      }
      if (hypotheses.length === 0) {
        hypotheses.push('Chưa phát hiện điểm nghẽn nghiêm trọng vượt ngưỡng trong tập dữ liệu đã xác minh; tiếp tục theo dõi định kỳ theo từng loại tiền tệ.');
      }

      const actionPlan: ExecutiveActionItem[] = [
        {
          priority: unlinkedInboxCount > 0 ? 'high' : 'medium',
          ownerRole: 'sales_manager',
          action: unlinkedInboxCount > 0
            ? `Rà soát và thẩm định thủ công ${unlinkedInboxCount} hội thoại chưa gắn Lead sang Lead đủ điều kiện.`
            : 'Duy trì nhịp phân bổ và theo dõi hàng đợi Lead hằng ngày.',
          targetKpi: 'Tỷ lệ hội thoại có nhu cầu được gắn Lead ≥ 80%',
          requiresHumanApproval: true,
        },
        {
          priority: buckets.length > 0 ? 'high' : 'low',
          ownerRole: 'marketing_manager',
          action: 'Đối soát chi tiêu quảng cáo từng nền tảng theo nguyên tệ (tách VND và USD) và rà soát chiến dịch có lượt nhấp nhưng chưa phát sinh hội thoại chất lượng.',
          targetKpi: 'Giảm lãng phí ngân sách quảng cáo không tạo hội thoại ≥ 15%',
          requiresHumanApproval: true,
        },
        {
          priority: openOpsActions > 0 || openCases > 0 ? 'high' : 'medium',
          ownerRole: openCases > 0 ? 'cskh_lead' : 'operations_manager',
          action: `Xử lý dứt điểm ${openOpsActions} ngoại lệ SLA và ${openCases} phiếu CSKH đang mở trước kỳ chốt tuần.`,
          targetKpi: 'Tỷ lệ phản hồi đúng hạn SLA ≥ 95%, tồn đọng CSKH quá hạn = 0',
          requiresHumanApproval: true,
        },
      ];

      const numericChartBuckets = buckets.filter((b) => typeof b.spend === 'number' && Number.isFinite(b.spend));
      if (buckets.length > numericChartBuckets.length) {
        missingEvidenceDisclosures.push('Một số nhóm chi tiêu quảng cáo có giá trị UNKNOWN (I-08) nên không được đưa vào biểu đồ số.');
      }
      const chartSpec: ExecutiveChartSpec = Object.freeze({
        chartType: 'bar' as const,
        title: 'Chi tiêu quảng cáo theo nền tảng & nguyên tệ (không cộng gộp)',
        separatedByCurrency: true as const,
        series: Object.freeze(numericChartBuckets.slice(0, 8).map((b) => Object.freeze({
          label: `${b.provider} (${b.currency})`,
          currency: b.currency,
          value: Number((b.spend as number).toFixed(2)),
          secondaryValue: typeof b.clicks === 'number' && Number.isFinite(b.clicks) ? b.clicks : 0,
        }))),
      });

      let generationMode: ModelGenerationMode = 'DETERMINISTIC_RULES';
      let executiveSummary = `Phân tích liên phòng ban (5 chuyên gia song song): ${specialists.map((s) => `${s.displayName}: ${s.summary}`).join(' ')}`;
      let finalHypotheses: readonly string[] = Object.freeze(hypotheses);

      if (this.deps.gateway) {
        const sourceId = `exec:fanout:${run.id}`;
        const llmRes = await this.deps.gateway.executeStructured({
          actor,
          taskClass: 'complex_reasoning',
          dataClassification: this.deps.syntheticWorkspace ? 'synthetic' : 'real',
          request: {
            context: {
              auth: actor, workspaceId: actor.workspaceId, correlationId: `exec:${run.id}`,
              purpose: 'copilot_analysis', timeoutMs: 60_000, maxOutputTokens: 2_500,
              requireEvidenceCitations: true, draftOnly: true,
            },
            systemPrompt: [
              'You are North Start Executive Master Intelligence Agent (I-03 draft-only).',
              `Return ONLY valid JSON: {"executiveSummary":"concise Vietnamese executive synthesis","rootCauseHypotheses":["..."],"citations":[{"sourceId":"${sourceId}","quote":"..."}]}.`,
              'Use ONLY exact numbers from evidence. Never sum VND and USD. Explicitly disclose any missing/partial data.',
            ].join('\n'),
            userPrompt: JSON.stringify({ question, specialists: specialists.map((s) => ({ id: s.specialistId, summary: s.summary, evidence: s.evidence })), missingEvidenceDisclosures }),
            evidence: [{ sourceId, sourceKind: 'handoff_context', excerpt: JSON.stringify(specialists.map((s) => ({ id: s.specialistId, summary: s.summary }))).slice(0, 1800) }],
            outputContract: EXEC_SYNTH_CONTRACT,
          },
        }).catch(() => ({ ok: false as const, result: undefined }));
        if (llmRes.ok && llmRes.result) {
          generationMode = llmRes.result.generationMode;
          executiveSummary = llmRes.result.output.executiveSummary;
          if (llmRes.result.output.rootCauseHypotheses.length > 0) {
            finalHypotheses = llmRes.result.output.rootCauseHypotheses;
          }
        }
      }

      let proposalId: string | null = null;
      if (input?.emitProposal !== false) {
        const dateBucket = this.clock().toISOString().slice(0, 10);
        const qHash = createHash('sha256').update(question.trim().toLowerCase()).digest('hex').slice(0, 12);
        const upserted = await this.deps.store.upsertProposal({
          workspaceId: actor.workspaceId,
          runId: run.id,
          agentId: 'AG-10_EXECUTIVE_MASTER',
          templateId: 'AG-10',
          proposalKind: 'executive_action_plan',
          targetEntityType: 'workspace',
          targetEntityId: actor.workspaceId,
          title: sanitizeText(`Kế hoạch hành động điều hành liên phòng ban (${dateBucket})`, 240, 'Kế hoạch hành động điều hành liên phòng ban'),
          rationale: sanitizeText(executiveSummary, 900, 'Tổng hợp phân tích đa Agent liên phòng ban chờ phê duyệt.'),
          payloadJson: { question, actionPlan, missingEvidenceDisclosures, generationMode },
          idempotencyKey: `ag10:exec-plan:${dateBucket}:${qHash}`,
          createdBy: actor.userId,
        });
        proposalId = upserted.proposal.id;
      }

      await this.deps.store.completeRun({
        workspaceId: actor.workspaceId,
        runId: run.id,
        status: 'completed',
        outputJson: { executiveSummary, rootCauseHypotheses: finalHypotheses, missingEvidenceDisclosures, proposalId, generationMode, autoSendForbidden: true, commercialStateMutated: false },
        toolsInvoked: ['ops.read_data_quality', 'ads.read_campaign_summary', 'analytics.compare_periods', 'inbox.read_conversation_summary', 'ops.read_work_queue', 'service.read_cases_and_retention', 'ops.read_manager_exceptions', 'revenue.read_intelligence', 'org.read_team_structure'],
        stepCount: steps.length,
      });

      return Object.freeze({
        runId: run.id,
        agentId: 'AG-10_EXECUTIVE_MASTER' as const,
        intelligenceMode,
        generationMode,
        question,
        generatedAt: this.clock().toISOString(),
        executiveSummary,
        rootCauseHypotheses: finalHypotheses,
        missingEvidenceDisclosures: Object.freeze(missingEvidenceDisclosures),
        specialists,
        actionPlan: Object.freeze(actionPlan),
        chartSpec,
        proposalId,
        review: 'REQUIRES_HUMAN_REVIEW' as const,
        autoSendForbidden: true as const,
        commercialStateMutated: false as const,
      });
    } catch (error) {
      await this.deps.store.completeRun({
        workspaceId: actor.workspaceId, runId: run.id, status: 'failed', outputJson: null,
        toolsInvoked: [], stepCount: steps.length, errorCode: error instanceof DurableAgentRuntimeError ? error.code : 'EXECUTIVE_AGENT_FAILED',
      }).catch(() => undefined);
      throw error;
    }
  }
}
