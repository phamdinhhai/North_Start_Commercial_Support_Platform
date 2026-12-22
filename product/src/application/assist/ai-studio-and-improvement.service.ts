import { randomUUID } from 'node:crypto';
import type { AuthContext, AuthRole } from '../../ports/auth';
import type { CommercialToolId } from '../../ports/commercial-tool-registry';
import { DurableAgentRuntimeError } from '../../ports/durable-agent-runtime';
import { CORE_BRAIN_ALLOWED_TOOL_IDS } from './core-brain.helpers';

export interface StudioSqlClient {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<{ readonly rows: readonly T[] }>;
}

const VALID_ROLES = new Set<AuthRole>(['admin', 'manager', 'sales', 'viewer']);
const VALID_MODEL_ROLES = new Set(['fast', 'balanced', 'deep', 'research', 'multimodal']);
const VALID_TRIGGERS = new Set(['manual', 'event', 'scheduled']);
const VALID_TARGET_KINDS = new Set(['skill', 'prompt', 'qualification_rule']);
const KEY_RE = /^[a-z0-9][a-z0-9_-]{2,63}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const STUDIO_ALLOWED_TOOLS: ReadonlySet<string> = new Set<string>([
  ...CORE_BRAIN_ALLOWED_TOOL_IDS,
  'assist.draft_qualification_proposal',
  'assist.draft_followup_proposal',
  'assist.draft_kb_steward_proposal',
]);

export interface CustomAgentProfileDto {
  readonly id: string;
  readonly workspaceId: string;
  readonly agentKey: string;
  readonly displayName: string;
  readonly goal: string;
  readonly roleScope: AuthRole;
  readonly preferredModelRole: string;
  readonly systemInstructions: string;
  readonly allowedSkills: readonly string[];
  readonly allowedTools: readonly CommercialToolId[];
  readonly knowledgeScope: string;
  readonly memoryPolicy: string;
  readonly triggerMode: string;
  readonly scheduleCron: string | null;
  readonly maxSteps: number;
  readonly timeoutMs: number;
  readonly budgetMicroUsd: number;
  readonly requiresApproval: boolean;
  readonly ownerUserId: string;
  readonly evaluationCriteria: string;
  readonly status: string;
  readonly version: number;
  readonly updatedAt: string;
}

export interface CustomSkillDefinitionDto {
  readonly id: string;
  readonly workspaceId: string;
  readonly skillKey: string;
  readonly version: number;
  readonly displayName: string;
  readonly purpose: string;
  readonly whenToUse: string;
  readonly requiredData: string;
  readonly allowedTools: readonly CommercialToolId[];
  readonly analysisProcedure: string;
  readonly policyNotes: string;
  readonly outputFormat: string;
  readonly evaluationCriteria: string;
  readonly allowedRoles: readonly AuthRole[];
  readonly approvalStatus: 'draft' | 'approved' | 'archived';
  readonly approvedBy: string | null;
  readonly updatedAt: string;
}

export interface ImprovementProposalDto {
  readonly id: string;
  readonly workspaceId: string;
  readonly targetKind: 'skill' | 'prompt' | 'qualification_rule';
  readonly targetKey: string;
  readonly title: string;
  readonly evidenceSummary: string;
  readonly feedbackSampleCount: number;
  readonly proposedDiff: Readonly<Record<string, unknown>>;
  readonly offlineEvalStatus: 'pending' | 'passed' | 'failed';
  readonly offlineEvalSummary: string | null;
  readonly status: 'pending_review' | 'approved' | 'rejected' | 'activated';
  readonly reviewedBy: string | null;
  readonly reviewNote: string | null;
  readonly createdAt: string;
}

function sanitizeTools(raw: unknown): readonly CommercialToolId[] {
  if (!Array.isArray(raw)) return Object.freeze([]);
  // CRITICAL INVARIANT: Custom Agent/Skill Studio can NEVER grant tools outside backend-authorized R0/R1 registry!
  return Object.freeze(
    [...new Set(raw.filter((x): x is string => typeof x === 'string' && STUDIO_ALLOWED_TOOLS.has(x)))] as CommercialToolId[],
  );
}

function requireAuth(actor: AuthContext | null, roles?: readonly AuthRole[]): AuthContext {
  if (!actor?.workspaceId?.trim() || !actor.userId?.trim()) throw new DurableAgentRuntimeError('UNAUTHORIZED', 401, 'Authenticated session required');
  if (actor.isDemo) throw new DurableAgentRuntimeError('FORBIDDEN', 403, 'Demo actor denied');
  if (roles && !roles.includes(actor.role)) throw new DurableAgentRuntimeError('FORBIDDEN', 403, 'Insufficient role for AI Studio operation');
  return actor;
}

function mapAgent(r: Record<string, unknown>): CustomAgentProfileDto {
  return Object.freeze({
    id: String(r.id), workspaceId: String(r.workspace_id), agentKey: String(r.agent_key),
    displayName: String(r.display_name), goal: String(r.goal), roleScope: r.role_scope as AuthRole,
    preferredModelRole: String(r.preferred_model_role), systemInstructions: String(r.system_instructions),
    allowedSkills: Object.freeze(Array.isArray(r.allowed_skills) ? r.allowed_skills.map(String) : []),
    allowedTools: sanitizeTools(r.allowed_tools), knowledgeScope: String(r.knowledge_scope),
    memoryPolicy: String(r.memory_policy), triggerMode: String(r.trigger_mode),
    scheduleCron: typeof r.schedule_cron === 'string' ? r.schedule_cron : null,
    maxSteps: Number(r.max_steps), timeoutMs: Number(r.timeout_ms), budgetMicroUsd: Number(r.budget_micro_usd),
    requiresApproval: Boolean(r.requires_approval), ownerUserId: String(r.owner_user_id),
    evaluationCriteria: String(r.evaluation_criteria), status: String(r.status), version: Number(r.version),
    updatedAt: new Date(String(r.updated_at)).toISOString(),
  });
}

function mapSkill(r: Record<string, unknown>): CustomSkillDefinitionDto {
  return Object.freeze({
    id: String(r.id), workspaceId: String(r.workspace_id), skillKey: String(r.skill_key),
    version: Number(r.version), displayName: String(r.display_name), purpose: String(r.purpose),
    whenToUse: String(r.when_to_use), requiredData: String(r.required_data),
    allowedTools: sanitizeTools(r.allowed_tools), analysisProcedure: String(r.analysis_procedure),
    policyNotes: String(r.policy_notes), outputFormat: String(r.output_format),
    evaluationCriteria: String(r.evaluation_criteria),
    allowedRoles: Object.freeze((Array.isArray(r.allowed_roles) ? r.allowed_roles : []).filter((x): x is AuthRole => VALID_ROLES.has(x as AuthRole))),
    approvalStatus: r.approval_status as 'draft' | 'approved' | 'archived',
    approvedBy: typeof r.approved_by === 'string' ? r.approved_by : null,
    updatedAt: new Date(String(r.updated_at)).toISOString(),
  });
}

function mapImprovement(r: Record<string, unknown>): ImprovementProposalDto {
  return Object.freeze({
    id: String(r.id), workspaceId: String(r.workspace_id),
    targetKind: r.target_kind as 'skill' | 'prompt' | 'qualification_rule',
    targetKey: String(r.target_key), title: String(r.title), evidenceSummary: String(r.evidence_summary),
    feedbackSampleCount: Number(r.feedback_sample_count),
    proposedDiff: Object.freeze((r.proposed_diff_json && typeof r.proposed_diff_json === 'object' ? r.proposed_diff_json : {}) as Record<string, unknown>),
    offlineEvalStatus: r.offline_eval_status as 'pending' | 'passed' | 'failed',
    offlineEvalSummary: typeof r.offline_eval_summary === 'string' ? r.offline_eval_summary : null,
    status: r.status as 'pending_review' | 'approved' | 'rejected' | 'activated',
    reviewedBy: typeof r.reviewed_by === 'string' ? r.reviewed_by : null,
    reviewNote: typeof r.review_note === 'string' ? r.review_note : null,
    createdAt: new Date(String(r.created_at)).toISOString(),
  });
}

/**
 * Sections III.07, III.11 & V — No-Code Agent Studio, Enterprise Custom Skill Engine &
 * Governed Self-Improvement Feedback-to-Approval Engine (Migration 106).
 */
export class AiStudioAndImprovementService {
  constructor(private readonly db: StudioSqlClient | null) {}

  private requireDb(): StudioSqlClient {
    if (!this.db) throw new DurableAgentRuntimeError('INVALID_STATE_TRANSITION', 503, 'AI Studio requires PostgreSQL store');
    return this.db;
  }

  async listCustomAgents(actor: AuthContext | null): Promise<readonly CustomAgentProfileDto[]> {
    const ctx = requireAuth(actor, ['admin', 'manager', 'sales']);
    const res = await this.requireDb().query<Record<string, unknown>>(
      `SELECT * FROM ai_custom_agent_profile WHERE workspace_id = $1 AND status <> 'archived' ORDER BY updated_at DESC LIMIT 50`,
      [ctx.workspaceId],
    );
    return Object.freeze(res.rows.map(mapAgent));
  }

  async upsertCustomAgent(actor: AuthContext | null, body: unknown): Promise<CustomAgentProfileDto> {
    const ctx = requireAuth(actor, ['admin']);
    const obj = body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
    const agentKey = typeof obj.agentKey === 'string' ? obj.agentKey.trim().toLowerCase() : '';
    const displayName = typeof obj.displayName === 'string' ? obj.displayName.trim().slice(0, 120) : '';
    const goal = typeof obj.goal === 'string' ? obj.goal.trim().slice(0, 500) : '';
    const rawInstructions = typeof obj.systemInstructions === 'string' && obj.systemInstructions.trim().length > 0 ? obj.systemInstructions.trim() : `Chỉ đọc và đề xuất theo mục tiêu: ${goal}`;
    const systemInstructions = rawInstructions.slice(0, 2000);
    const roleScope = VALID_ROLES.has(obj.roleScope as AuthRole) ? (obj.roleScope as AuthRole) : 'manager';
    const preferredModelRole = typeof obj.preferredModelRole === 'string' && VALID_MODEL_ROLES.has(obj.preferredModelRole) ? obj.preferredModelRole : 'balanced';
    const triggerMode = typeof obj.triggerMode === 'string' && VALID_TRIGGERS.has(obj.triggerMode) ? obj.triggerMode : 'manual';
    if (!KEY_RE.test(agentKey) || displayName.length < 3 || goal.length < 5 || systemInstructions.length < 10) {
      throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'Invalid custom agent profile fields');
    }
    const allowedTools = sanitizeTools(obj.allowedTools);
    const allowedSkills = Array.isArray(obj.allowedSkills) ? obj.allowedSkills.filter((x): x is string => typeof x === 'string').slice(0, 12) : [];
    const maxSteps = typeof obj.maxSteps === 'number' && Number.isFinite(obj.maxSteps) ? Math.max(1, Math.min(6, Math.floor(obj.maxSteps))) : 3;
    const timeoutMs = typeof obj.timeoutMs === 'number' && Number.isFinite(obj.timeoutMs) ? Math.max(1000, Math.min(90_000, Math.floor(obj.timeoutMs))) : 45_000;
    const budgetMicroUsd = typeof obj.budgetMicroUsd === 'number' && Number.isFinite(obj.budgetMicroUsd) ? Math.max(0, Math.min(5_000_000, Math.floor(obj.budgetMicroUsd))) : 50_000;

    const res = await this.requireDb().query<Record<string, unknown>>(
      `INSERT INTO ai_custom_agent_profile (
         id, workspace_id, agent_key, display_name, goal, role_scope, preferred_model_role,
         system_instructions, allowed_skills, allowed_tools, knowledge_scope, memory_policy,
         trigger_mode, schedule_cron, max_steps, timeout_ms, budget_micro_usd,
         requires_approval, owner_user_id, evaluation_criteria, status, version, created_by, updated_by
       ) VALUES ($1::uuid, $2, $3, $4, $5, $6, $7, $8, $9::text[], $10::text[], $11, $12, $13, $14, $15, $16, $17, TRUE, $18, $19, 'active', 1, $18, $18)
       ON CONFLICT (workspace_id, agent_key) DO UPDATE SET
         display_name = EXCLUDED.display_name, goal = EXCLUDED.goal, role_scope = EXCLUDED.role_scope,
         preferred_model_role = EXCLUDED.preferred_model_role, system_instructions = EXCLUDED.system_instructions,
         allowed_skills = EXCLUDED.allowed_skills, allowed_tools = EXCLUDED.allowed_tools,
         trigger_mode = EXCLUDED.trigger_mode, schedule_cron = EXCLUDED.schedule_cron,
         max_steps = EXCLUDED.max_steps, timeout_ms = EXCLUDED.timeout_ms, budget_micro_usd = EXCLUDED.budget_micro_usd,
         evaluation_criteria = EXCLUDED.evaluation_criteria, status = 'active', version = ai_custom_agent_profile.version + 1,
         updated_by = $18, updated_at = now()
       RETURNING *`,
      [
        randomUUID(), ctx.workspaceId, agentKey, displayName, goal, roleScope, preferredModelRole,
        systemInstructions, allowedSkills, [...allowedTools],
        typeof obj.knowledgeScope === 'string' ? obj.knowledgeScope.slice(0, 120) : 'approved_workspace',
        typeof obj.memoryPolicy === 'string' ? obj.memoryPolicy.slice(0, 120) : 'scoped_read_only',
        triggerMode, typeof obj.scheduleCron === 'string' ? obj.scheduleCron.trim().slice(0, 64) : null,
        maxSteps, timeoutMs, budgetMicroUsd, ctx.userId,
        typeof obj.evaluationCriteria === 'string' ? obj.evaluationCriteria.slice(0, 300) : 'grounded_numeric_and_i03_draft_only',
      ],
    );
    return mapAgent(res.rows[0]!);
  }

  async archiveCustomAgent(actor: AuthContext | null, id: string): Promise<{ readonly archived: true; readonly id: string }> {
    const ctx = requireAuth(actor, ['admin']);
    if (!UUID_RE.test(id)) throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'Invalid agent profile id');
    const res = await this.requireDb().query(
      `UPDATE ai_custom_agent_profile SET status = 'archived', updated_by = $3, updated_at = now() WHERE workspace_id = $1 AND id = $2::uuid RETURNING id`,
      [ctx.workspaceId, id, ctx.userId],
    );
    if (res.rows.length === 0) throw new DurableAgentRuntimeError('NOT_FOUND', 404, 'Agent profile not found');
    return Object.freeze({ archived: true as const, id });
  }

  async listCustomSkills(actor: AuthContext | null): Promise<readonly CustomSkillDefinitionDto[]> {
    const ctx = requireAuth(actor, ['admin', 'manager', 'sales', 'viewer']);
    const sql = ctx.role === 'admin' || ctx.role === 'manager'
      ? `SELECT * FROM ai_custom_skill_definition WHERE workspace_id = $1 AND approval_status <> 'archived' ORDER BY updated_at DESC LIMIT 50`
      : `SELECT * FROM ai_custom_skill_definition WHERE workspace_id = $1 AND approval_status = 'approved' AND $2 = ANY(allowed_roles) ORDER BY updated_at DESC LIMIT 50`;
    const res = await this.requireDb().query<Record<string, unknown>>(sql, ctx.role === 'admin' || ctx.role === 'manager' ? [ctx.workspaceId] : [ctx.workspaceId, ctx.role]);
    return Object.freeze(res.rows.map(mapSkill));
  }

  async createCustomSkill(actor: AuthContext | null, body: unknown): Promise<CustomSkillDefinitionDto> {
    const ctx = requireAuth(actor, ['admin', 'manager']);
    const obj = body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
    const skillKey = typeof obj.skillKey === 'string' ? obj.skillKey.trim().toLowerCase() : '';
    const displayName = typeof obj.displayName === 'string' ? obj.displayName.trim().slice(0, 120) : '';
    const purpose = typeof obj.purpose === 'string' ? obj.purpose.trim().slice(0, 400) : '';
    const whenToUse = (typeof obj.whenToUse === 'string' && obj.whenToUse.trim().length > 0 ? obj.whenToUse.trim() : `Khi cần: ${purpose}`).slice(0, 400);
    const analysisProcedure = (typeof obj.analysisProcedure === 'string' && obj.analysisProcedure.trim().length > 0 ? obj.analysisProcedure.trim() : `Đọc công cụ được cấp quyền và tổng hợp chỉ đề xuất cho mục đích: ${purpose}`).slice(0, 2000);
    if (!KEY_RE.test(skillKey) || displayName.length < 3 || purpose.length < 5 || whenToUse.length < 5 || analysisProcedure.length < 10) {
      throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'Invalid custom skill definition');
    }
    const verRes = await this.requireDb().query<{ next_ver: string }>(
      `SELECT COALESCE(MAX(version), 0) + 1 AS next_ver FROM ai_custom_skill_definition WHERE workspace_id = $1 AND skill_key = $2`,
      [ctx.workspaceId, skillKey],
    );
    const nextVersion = Number(verRes.rows[0]?.next_ver ?? 1);
    const allowedRoles = Array.isArray(obj.allowedRoles)
      ? obj.allowedRoles.filter((x): x is AuthRole => VALID_ROLES.has(x as AuthRole))
      : ['admin', 'manager', 'sales'];
    const res = await this.requireDb().query<Record<string, unknown>>(
      `INSERT INTO ai_custom_skill_definition (
         id, workspace_id, skill_key, version, display_name, purpose, when_to_use, required_data,
         allowed_tools, analysis_procedure, policy_notes, output_format, evaluation_criteria,
         allowed_roles, approval_status, created_by
       ) VALUES ($1::uuid, $2, $3, $4, $5, $6, $7, $8, $9::text[], $10, $11, $12, $13, $14::text[], 'draft', $15)
       RETURNING *`,
      [
        randomUUID(), ctx.workspaceId, skillKey, nextVersion, displayName, purpose, whenToUse,
        typeof obj.requiredData === 'string' ? obj.requiredData.slice(0, 400) : '',
        [...sanitizeTools(obj.allowedTools)], analysisProcedure,
        typeof obj.policyNotes === 'string' ? obj.policyNotes.slice(0, 400) : 'I-03 draft-only; không tự cấp thêm quyền backend.',
        typeof obj.outputFormat === 'string' ? obj.outputFormat.slice(0, 200) : 'structured_vietnamese_brief',
        typeof obj.evaluationCriteria === 'string' ? obj.evaluationCriteria.slice(0, 300) : 'grounded_citation_and_zero_hallucination',
        allowedRoles.length > 0 ? allowedRoles : ['admin', 'manager'], ctx.userId,
      ],
    );
    return mapSkill(res.rows[0]!);
  }

  async approveCustomSkill(actor: AuthContext | null, id: string): Promise<CustomSkillDefinitionDto> {
    const ctx = requireAuth(actor, ['admin']);
    if (!UUID_RE.test(id)) throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'Invalid skill id');
    const existing = await this.requireDb().query<Record<string, unknown>>(
      `SELECT id, created_by, approval_status FROM ai_custom_skill_definition WHERE workspace_id = $1 AND id = $2::uuid LIMIT 1`,
      [ctx.workspaceId, id],
    );
    if (!existing.rows[0] || existing.rows[0].approval_status !== 'draft') {
      throw new DurableAgentRuntimeError('NOT_FOUND', 404, 'Draft custom skill not found');
    }
    if (String(existing.rows[0].created_by ?? '') === ctx.userId) {
      throw new DurableAgentRuntimeError('FORBIDDEN', 403, 'Skill creator cannot self-approve their own draft skill');
    }
    const res = await this.requireDb().query<Record<string, unknown>>(
      `UPDATE ai_custom_skill_definition
          SET approval_status = 'approved', approved_by = $3, approved_at = now(), updated_at = now()
        WHERE workspace_id = $1 AND id = $2::uuid AND approval_status = 'draft'
       RETURNING *`,
      [ctx.workspaceId, id, ctx.userId],
    );
    if (!res.rows[0]) throw new DurableAgentRuntimeError('NOT_FOUND', 404, 'Draft custom skill not found');
    return mapSkill(res.rows[0]);
  }

  async getFeedbackAnalytics(actor: AuthContext | null) {
    const ctx = requireAuth(actor, ['admin', 'manager']);
    const db = this.requireDb();
    const [propRes, corrRes, runRes] = await Promise.all([
      db.query<{ agent_id: string; approved: string; rejected: string; executed: string; pending: string }>(
        `SELECT agent_id,
                COUNT(*) FILTER (WHERE status = 'approved')::text AS approved,
                COUNT(*) FILTER (WHERE status = 'rejected')::text AS rejected,
                COUNT(*) FILTER (WHERE status = 'executed')::text AS executed,
                COUNT(*) FILTER (WHERE status = 'pending_review')::text AS pending
           FROM agent_action_proposal WHERE workspace_id = $1 GROUP BY agent_id ORDER BY agent_id`,
        [ctx.workspaceId],
      ),
      db.query<{ n: string }>(
        `SELECT COUNT(*)::text AS n FROM audit_record WHERE workspace_id = $1 AND entity_type = 'copilot-correction'`,
        [ctx.workspaceId],
      ),
      db.query<{ failed: string; total: string }>(
        `SELECT COUNT(*) FILTER (WHERE status = 'failed')::text AS failed, COUNT(*)::text AS total FROM agent_run WHERE workspace_id = $1`,
        [ctx.workspaceId],
      ),
    ]);
    const byAgent = propRes.rows.map((r) => {
      const app = Number(r.approved) + Number(r.executed);
      const rej = Number(r.rejected);
      const pend = Number(r.pending);
      return Object.freeze({
        agentId: r.agent_id, total: app + rej + pend, approvedOrExecuted: app, rejected: rej, pending: pend,
        acceptanceRate: app + rej > 0 ? Number((app / (app + rej)).toFixed(4)) : null,
      });
    });
    const totalProposals = byAgent.reduce((sum, row) => sum + row.total, 0);
    return Object.freeze({
      workspaceId: ctx.workspaceId,
      totalProposals,
      humanCorrectionsCount: Number(corrRes.rows[0]?.n ?? 0),
      totalAgentRuns: Number(runRes.rows[0]?.total ?? 0),
      failedAgentRuns: Number(runRes.rows[0]?.failed ?? 0),
      byAgent: Object.freeze(byAgent),
    });
  }

  async listImprovementProposals(actor: AuthContext | null): Promise<readonly ImprovementProposalDto[]> {
    const ctx = requireAuth(actor, ['admin', 'manager']);
    const res = await this.requireDb().query<Record<string, unknown>>(
      `SELECT * FROM ai_improvement_proposal WHERE workspace_id = $1 ORDER BY created_at DESC LIMIT 50`,
      [ctx.workspaceId],
    );
    return Object.freeze(res.rows.map(mapImprovement));
  }

  async createImprovementProposal(actor: AuthContext | null, body: unknown): Promise<ImprovementProposalDto> {
    const ctx = requireAuth(actor, ['admin', 'manager']);
    const obj = body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
    const targetKind = typeof obj.targetKind === 'string' && VALID_TARGET_KINDS.has(obj.targetKind) ? obj.targetKind : '';
    const targetKey = typeof obj.targetKey === 'string' ? obj.targetKey.trim().slice(0, 80) : '';
    const title = typeof obj.title === 'string' ? obj.title.trim().slice(0, 200) : '';
    const evidenceSummary = typeof obj.evidenceSummary === 'string' ? obj.evidenceSummary.trim().slice(0, 1000) : '';
    if (!targetKind || !targetKey || title.length < 5 || evidenceSummary.length < 10) {
      throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'Invalid improvement proposal fields');
    }
    const diffObj = obj.proposedDiff && typeof obj.proposedDiff === 'object' && !Array.isArray(obj.proposedDiff)
      ? (obj.proposedDiff as Record<string, unknown>)
      : {};
    // Offline governance safety gate: block any diff attempting to enable auto-send or bypass I-03!
    const diffText = JSON.stringify(diffObj).toLowerCase();
    const violatesI03 = /auto[\s_-]*send|bypass[\s_-]*approval|disable[\s_-]*rbac|grant[\s_-]*sql/.test(diffText);
    const offlineEvalStatus = violatesI03 ? 'failed' : 'passed';
    const offlineEvalSummary = violatesI03
      ? 'BLOCKED: Đề xuất chứa chỉ thị vi phạm bất biến I-03/RBAC.'
      : 'PASSED: Kiểm định tĩnh hợp đồng I-03/RBAC/schema hợp lệ; sẵn sàng chờ Quản trị viên phê duyệt.';

    const sampleCount = typeof obj.feedbackSampleCount === 'number' && Number.isFinite(obj.feedbackSampleCount)
      ? Math.max(0, Math.min(1_000_000, Math.floor(obj.feedbackSampleCount)))
      : 0;
    const res = await this.requireDb().query<Record<string, unknown>>(
      `INSERT INTO ai_improvement_proposal (
         id, workspace_id, target_kind, target_key, title, evidence_summary,
         feedback_sample_count, proposed_diff_json, offline_eval_status, offline_eval_summary,
         status, created_by
       ) VALUES ($1::uuid, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10, 'pending_review', $11)
       RETURNING *`,
      [
        randomUUID(), ctx.workspaceId, targetKind, targetKey, title, evidenceSummary,
        sampleCount, JSON.stringify(diffObj), offlineEvalStatus, offlineEvalSummary, ctx.userId,
      ],
    );
    return mapImprovement(res.rows[0]!);
  }

  async reviewImprovementProposal(actor: AuthContext | null, id: string, body: unknown): Promise<ImprovementProposalDto> {
    const ctx = requireAuth(actor, ['admin', 'manager']);
    if (!UUID_RE.test(id)) throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'Invalid improvement proposal id');
    const obj = body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
    const decision = obj.decision === 'approved' || obj.decision === 'rejected' || obj.decision === 'activated' ? obj.decision : null;
    if (!decision) throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'decision must be approved, rejected, or activated');
    if (decision === 'activated' && ctx.role !== 'admin') {
      throw new DurableAgentRuntimeError('FORBIDDEN', 403, 'Only admin can activate an approved improvement proposal');
    }
    const existing = await this.requireDb().query<Record<string, unknown>>(
      `SELECT * FROM ai_improvement_proposal WHERE workspace_id = $1 AND id = $2::uuid LIMIT 1`,
      [ctx.workspaceId, id],
    );
    if (!existing.rows[0]) throw new DurableAgentRuntimeError('NOT_FOUND', 404, 'Improvement proposal not found');
    const currentStatus = String(existing.rows[0].status ?? '');
    const legalTransition =
      (currentStatus === 'pending_review' && (decision === 'approved' || decision === 'rejected')) ||
      (currentStatus === 'approved' && decision === 'activated');
    if (!legalTransition) {
      throw new DurableAgentRuntimeError('INVALID_STATE_TRANSITION', 409, `Illegal improvement proposal transition: ${currentStatus} -> ${decision}`);
    }
    if ((decision === 'approved' || decision === 'activated') && existing.rows[0].offline_eval_status !== 'passed') {
      throw new DurableAgentRuntimeError('INVALID_STATE_TRANSITION', 409, 'Cannot approve/activate proposal that failed offline evaluation');
    }
    const reviewNote = typeof obj.reviewNote === 'string' ? obj.reviewNote.trim().slice(0, 500) : null;
    const updated = await this.requireDb().query<Record<string, unknown>>(
      `UPDATE ai_improvement_proposal
          SET status = $3, reviewed_by = $4, reviewed_at = now(), review_note = $5, updated_at = now()
        WHERE workspace_id = $1 AND id = $2::uuid
       RETURNING *`,
      [ctx.workspaceId, id, decision, ctx.userId, reviewNote],
    );
    return mapImprovement(updated.rows[0]!);
  }
}
