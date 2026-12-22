import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AuthContext } from '../../ports/auth';
import { PostgresService } from '../postgres/postgres.service';
import { Migrator, loadMigrations } from '../postgres/migrator';
import { PgDurableMemoryStore } from './pg-durable-memory.store';
import { PgModelBudgetLedger } from './pg-model-budget-ledger';
import { PgDurableAgentRuntimeStore } from './pg-durable-agent-runtime.store';
import { AiStudioAndImprovementService } from '../../application/assist/ai-studio-and-improvement.service';
import { ProactivePredictiveIntelligenceService } from '../../application/assist/proactive-predictive-intelligence.service';

const testDbUrl = process.env.TEST_DATABASE_URL?.trim();
const suite = testDbUrl ? describe : describe.skip;

const WORKSPACE_ID = 'ws-ultimate-106-pg';
const ADMIN: AuthContext = Object.freeze({
  workspaceId: WORKSPACE_ID,
  userId: '10101010-1010-4010-8010-101010101010',
  role: 'admin',
  isDemo: false,
});
const MANAGER: AuthContext = Object.freeze({
  workspaceId: WORKSPACE_ID,
  userId: '20202020-2020-4020-8020-202020202020',
  role: 'manager',
  isDemo: false,
});

suite('Ultimate AI Complete — PG16 Migration 106, 6-Tier Memory, Cost Accounting & Studio Integration', () => {
  it('verifies Migration 106 up->down->up reversibility, 6 memory tiers, per-user/purpose budget breakdown, and Studio lifecycle', async () => {
    const db = new PostgresService({ connectionString: testDbUrl! });
    const migrationsDir = join(process.cwd(), 'migrations');
    try {
      await new Migrator(db, loadMigrations(migrationsDir)).up();

      // Verify Migration 106 reversibility (down -> up)
      const downSql = readFileSync(join(migrationsDir, '106_ultimate_ai_studio_6tier_memory_and_improvement.down.sql'), 'utf8');
      const upSql = readFileSync(join(migrationsDir, '106_ultimate_ai_studio_6tier_memory_and_improvement.up.sql'), 'utf8');
      await db.query(downSql);
      await db.query(upSql);
      await db.query(`INSERT INTO workspace (id, name) VALUES ($1, 'Ultimate AI 106 Test') ON CONFLICT DO NOTHING`, [WORKSPACE_ID]);

      // 1. Verify all 6 Cognitive Memory tiers persist cleanly in PostgreSQL 16
      const memory = new PgDurableMemoryStore(db);
      const tiers = ['working', 'conversational', 'episodic', 'semantic', 'procedural', 'user_org'] as const;
      for (const tier of tiers) {
        const saved = await memory.upsert(ADMIN, {
          tier,
          scopeKind: 'workspace',
          scopeId: WORKSPACE_ID,
          memoryKey: `k_${tier}`,
          factKind: 'verified_fact',
          content: `Nội dung tầng ${tier}`,
        });
        expect(saved.entry.tier).toBe(tier);
      }
      const allMem = await memory.list(ADMIN, {});
      expect(allMem.length).toBe(6);

      // 2. Verify Per-User & Per-Purpose (Agent) Cost Accounting in PgModelBudgetLedger
      const ledger = new PgModelBudgetLedger(db);
      const nowIso = '2026-12-22T12:00:00.000Z';
      await ledger.reserve({
        workspaceId: WORKSPACE_ID, actorUserId: ADMIN.userId, correlationId: 'c-1',
        providerId: 'openrouter', modelId: 'nvidia/nemotron-3.5-super-vl:free', purpose: 'copilot_analysis',
        reservedMicroUsd: 1000, dailyCapMicroUsd: 5_000_000, maxConcurrentInFlight: 4, leaseTtlMs: 60_000, nowIso,
      });
      await ledger.settle({ workspaceId: WORKSPACE_ID, correlationId: 'c-1', observedMicroUsd: 400, promptTokens: 500, completionTokens: 150, settledAtIso: nowIso });
      await ledger.reserve({
        workspaceId: WORKSPACE_ID, actorUserId: MANAGER.userId, correlationId: 'c-2',
        providerId: 'openrouter', modelId: 'nvidia/nemotron-3.5-super-vl:free', purpose: 'reply_draft',
        reservedMicroUsd: 1000, dailyCapMicroUsd: 5_000_000, maxConcurrentInFlight: 4, leaseTtlMs: 60_000, nowIso,
      });
      await ledger.settle({ workspaceId: WORKSPACE_ID, correlationId: 'c-2', observedMicroUsd: 600, promptTokens: 700, completionTokens: 200, settledAtIso: nowIso });

      const summary = await ledger.getWorkspaceSummary(WORKSPACE_ID, nowIso);
      expect(summary.settledMicroUsd).toBe(1000);
      expect(summary.byUser?.length).toBe(2);
      expect(summary.byPurpose?.map((p) => p.key).sort()).toEqual(['copilot_analysis', 'reply_draft']);

      // 3. Verify No-Code Agent Studio, Custom Skill draft->approve & Governed Self-Improvement in PG16
      const sqlAdapter = { query: <T = Record<string, unknown>>(sql: string, params?: unknown[]) => db.query(sql, params) as unknown as Promise<{ readonly rows: readonly T[] }> };
      const studio = new AiStudioAndImprovementService(sqlAdapter);

      const agent = await studio.upsertCustomAgent(ADMIN, {
        agentKey: 'exec_rev_watch',
        displayName: 'Executive Revenue Watch',
        goal: 'Track verified revenue vs ads spend',
        roleScope: 'manager',
        preferredModelRole: 'deep',
        allowedTools: ['ads.read_campaign_summary', 'revenue.read_intelligence', 'illegal.mutator'],
      });
      expect(agent.allowedTools).toEqual(['ads.read_campaign_summary', 'revenue.read_intelligence']);
      expect((await studio.listCustomAgents(MANAGER)).length).toBe(1);

      const skill = await studio.createCustomSkill(MANAGER, {
        skillKey: 'jlpt_retention_check',
        displayName: 'JLPT Retention Check',
        purpose: 'Review inactive JLPT students',
        allowedTools: ['service.read_cases_and_retention'],
      });
      expect(skill.approvalStatus).toBe('draft');
      // Self-approval / non-admin approval blocked
      await expect(studio.approveCustomSkill(MANAGER, skill.id)).rejects.toMatchObject({ status: 403 });
      const approvedSkill = await studio.approveCustomSkill(ADMIN, skill.id);
      expect(approvedSkill.approvalStatus).toBe('approved');

      const safeImp = await studio.createImprovementProposal(MANAGER, {
        targetKind: 'skill',
        targetKey: 'jlpt_retention_check',
        title: 'Add 7-day SLA check',
        hypothesis: 'Improves CSKH response coverage',
        evidenceSummary: 'Observed 12 human corrections on urgent service tickets',
        proposedDiff: { addCheck: 'urgent_cases_first' },
      });
      expect(safeImp.offlineEvalStatus).toBe('passed');
      // Illegal direct pending_review -> activated transition blocked
      await expect(studio.reviewImprovementProposal(ADMIN, safeImp.id, { decision: 'activated' })).rejects.toMatchObject({ status: 409 });
      const reviewedImp = await studio.reviewImprovementProposal(ADMIN, safeImp.id, { decision: 'approved', reviewNote: 'Verified safe' });
      expect(reviewedImp.status).toBe('approved');
      // Legal approved -> activated by admin
      const activatedImp = await studio.reviewImprovementProposal(ADMIN, safeImp.id, { decision: 'activated' });
      expect(activatedImp.status).toBe('activated');
      // Illegal activated -> rejected transition blocked
      await expect(studio.reviewImprovementProposal(ADMIN, safeImp.id, { decision: 'rejected' })).rejects.toMatchObject({ status: 409 });

      // Verify feedback analytics queries real PG16 audit_record (copilot-correction) without silent catch
      const analytics = await studio.getFeedbackAnalytics(ADMIN);
      expect(typeof analytics.totalProposals).toBe('number');
      expect(analytics.humanCorrectionsCount).toBe(0);

      // 4. Verify Proactive Statistical Intelligence executes real PG16 SQL against crm_service_case, crm_order & conversation_head_projection (no silent catch!)
      const proactive = new ProactivePredictiveIntelligenceService(sqlAdapter, new PgDurableAgentRuntimeStore(db));
      const snap = await proactive.evaluateWorkspaceSignals(ADMIN, { emitProposals: false });
      expect(snap.predictiveModels.every((m) => m.status === 'INSUFFICIENT_HISTORICAL_DATA')).toBe(true);
      expect(snap.autoSendForbidden).toBe(true);

      // 5. Verify memberships.base_role query compiles cleanly against real PG16 schema
      const teamRes = await db.query(
        `SELECT base_role AS role, COUNT(*) FILTER (WHERE status = 'active')::text AS active_count FROM memberships WHERE workspace_id = $1 GROUP BY base_role`,
        [WORKSPACE_ID],
      );
      expect(Array.isArray(teamRes.rows)).toBe(true);
    } finally {
      await db.onModuleDestroy();
    }
  });
});
