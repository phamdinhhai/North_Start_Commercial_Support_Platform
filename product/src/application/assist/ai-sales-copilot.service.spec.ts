import { describe, expect, it, vi } from 'vitest';
import { ManualAdapter } from '../../adapters/manual/manual-adapter';
import { createHmacContentDigester, InMemoryWorkspaceKeyring } from '../../domain/content-digest/content-digester';
import { AuditStore } from '../../infra/audit/audit-store';
import { InMemoryKnowledgeStore } from '../../infra/knowledge/in-memory-knowledge.store';
import { InMemoryPilotStore } from '../../infra/pilot/in-memory-pilot.store';
import { RbacService } from '../../infra/rbac/rbac.service';
import type { AuthContext } from '../../ports/auth';
import {
  DISABLED_MODEL_PROVIDER,
  ModelProviderError,
  assertModelRequestContext,
} from '../../ports/model-provider';
import {
  SourceIntegrationError,
  type SourceConversation,
  type SourceIntegrationStore,
} from '../../ports/source-observation';
import { KnowledgeService } from '../knowledge/knowledge.service';
import { PilotLoopService } from '../pilot/pilot-loop.service';
import { SourceIntegrationService } from '../source-integration/source-integration.service';
import { AiSalesCopilotService } from './ai-sales-copilot.service';

const admin: AuthContext = { workspaceId: 'ws-edu', userId: 'admin-1', role: 'admin', isDemo: false };
const salesA: AuthContext = { workspaceId: 'ws-edu', userId: 'sales-a', role: 'sales', isDemo: false };
const salesB: AuthContext = { workspaceId: 'ws-edu', userId: 'sales-b', role: 'sales', isDemo: false };
const viewer: AuthContext = { workspaceId: 'ws-edu', userId: 'viewer-1', role: 'viewer', isDemo: false };
const foreignAdmin: AuthContext = { workspaceId: 'ws-other', userId: 'admin-2', role: 'admin', isDemo: false };

const CONN_ID = '00000000-0000-4000-8000-000000000010';
const BASE64_CONV_ID = 'cGFuY2FrZTovL2NvbnY+MS8y=foo:bar.baz_1-2';

async function setupKnowledge(options: { syntheticOnly?: boolean; allowRealDocuments?: boolean; enabled?: boolean } = {}) {
  const clock = () => new Date('2026-12-08T05:00:00.000Z');
  const keyring = new InMemoryWorkspaceKeyring();
  for (const ws of ['ws-edu', 'ws-other']) keyring.rotate(ws, 'k1', Buffer.alloc(32, 9));
  const knowledge = new KnowledgeService(
    new InMemoryKnowledgeStore(clock),
    createHmacContentDigester(keyring),
    {
      enabled: options.enabled ?? true,
      syntheticOnly: options.syntheticOnly ?? false,
      allowRealDocuments: options.allowRealDocuments ?? true,
    },
    clock,
  );
  return { knowledge, clock };
}

describe('AiSalesCopilotService 4-Tier (J05, I-03 draft-only)', () => {
  it('extracts Education needs/objections, recommends next best action, and grounds reply ONLY on approved real KB in real workspaces', async () => {
    const { knowledge, clock } = await setupKnowledge({ syntheticOnly: false, allowRealDocuments: true });

    // Real approved doc (MUST be cited)
    const approvedReal = await knowledge.ingestDocument(admin, {
      externalKey: 'tuition-jlpt-n4',
      title: 'Chính sách học phí & lịch học JLPT N4',
      content: 'Khóa luyện thi JLPT N4 học phí 5.800.000đ, có hỗ trợ trả góp 2 đợt, lịch học buổi tối thứ 2-4-6 hoặc online.',
      isSynthetic: false,
      category: 'tuition_policy',
      approvalStatus: 'approved',
      provenance: {
        sourceKind: 'policy_doc',
        sourceSystem: 'edu-kb',
        sourceRef: 'tuition-n4-2026',
        capturedAt: clock().toISOString(),
      },
    });
    // Real DRAFT doc (MUST NOT be cited)
    await knowledge.ingestDocument(admin, {
      externalKey: 'draft-promo',
      title: 'Khuyến mãi nháp chưa duyệt',
      content: 'Học phí JLPT N4 giảm 50% nội bộ chưa phát hành.',
      isSynthetic: false,
      category: 'tuition_policy',
      approvalStatus: 'draft',
      provenance: {
        sourceKind: 'policy_doc',
        sourceSystem: 'edu-kb',
        sourceRef: 'draft-n4',
        capturedAt: clock().toISOString(),
      },
    });
    // Synthetic fixture doc (MUST NOT be cited in real workspace!)
    await knowledge.ingestDocument(admin, {
      externalKey: 'synthetic-tuition',
      title: 'Synthetic Tuition Fixture',
      content: 'Học phí JLPT N4 synthetic test fixture buổi tối trả góp.',
      isSynthetic: true,
      approvalStatus: 'approved',
      provenance: {
        sourceKind: 'synthetic_fixture',
        sourceSystem: 'test',
        sourceRef: 'syn-1',
        capturedAt: clock().toISOString(),
      },
    });

    const conversation: SourceConversation = {
      canonicalId: 'canon-1',
      connectionId: CONN_ID,
      conversationId: BASE64_CONV_ID,
      pageId: 'page_edu:1',
      provider: 'pancake',
      completeness: 'UNKNOWN',
      verification: 'UNVERIFIED',
      messages: [
        {
          messageId: 'm1',
          conversationId: BASE64_CONV_ID,
          pageId: 'page_edu:1',
          receiptId: 'rcpt-1',
          speaker: 'customer',
          utterance: 'Em mới mất gốc muốn học luyện thi JLPT N4 để thi chứng chỉ, lịch buổi tối online có không ạ?',
          observedAt: '2026-12-08T04:50:00.000Z',
          verification: 'UNVERIFIED',
          completeness: 'UNKNOWN',
        },
        {
          messageId: 'm2',
          conversationId: BASE64_CONV_ID,
          pageId: 'page_edu:1',
          receiptId: 'rcpt-2',
          speaker: 'customer',
          utterance: 'Học phí JLPT N4 có trả góp không ạ? SĐT em 0912345678.',
          observedAt: '2026-12-08T04:55:00.000Z',
          verification: 'UNVERIFIED',
          completeness: 'UNKNOWN',
        },
      ],
    };

    const source = new SourceIntegrationService(
      {
        conversationPage: vi.fn(async () => ({ items: [conversation], nextCursor: null })),
        recordConversationContextAccess: vi.fn(async () => undefined),
        evidence: vi.fn(async () => []),
      } as unknown as SourceIntegrationStore,
      vi.fn(),
      true,
    );
    const pilotLoop = new PilotLoopService(new InMemoryPilotStore(new AuditStore()), new ManualAdapter(), false);
    const service = new AiSalesCopilotService(source, knowledge, pilotLoop, new RbacService(), false, clock);

    const result = await service.analyzeConversation(salesA, {
      connectionId: CONN_ID,
      conversationId: BASE64_CONV_ID,
      pageId: 'page_edu:1',
    });

    expect(result.mode).toBe('CONVERSATION_ANALYSIS');
    expect(result.generationMode).toBe('DETERMINISTIC_RULES');
    expect(result.review).toBe('REQUIRES_HUMAN_REVIEW');
    expect(result.autoSendForbidden).toBe(true);
    expect(result.completeness).toBe('UNKNOWN');

    // Tier 1 Perception
    const byField = Object.fromEntries(result.extractedNeeds.map((n) => [n.field, n]));
    expect(byField.courseInterest).toMatchObject({ value: 'JLPT-N4 (Luyện thi JLPT N4)', evidenceTier: 'Confirmed' });
    expect(byField.levelSignal).toMatchObject({ value: 'Beginner / Mất gốc', evidenceTier: 'Confirmed' });
    expect(byField.schedulePreference.value).toContain('Buổi tối');
    expect(byField.goalSignal).toMatchObject({ value: 'Thi chứng chỉ (JLPT/IELTS)', evidenceTier: 'Confirmed' });
    expect(byField.phoneMentioned).toMatchObject({ value: '0912***678', evidenceTier: 'Confirmed', receiptId: 'rcpt-2' });
    expect(JSON.stringify(result)).not.toContain('0912345678');

    expect(result.objections.map((o) => o.kind)).toEqual(expect.arrayContaining(['tuition', 'distance_or_online']));

    // Tier 2 Recommendation
    expect(result.suggestedQualification).toMatchObject({
      advisoryOnly: true,
      fields: {
        current_level: 'Beginner / Mất gốc',
        target_course: 'JLPT-N4 (Luyện thi JLPT N4)',
        learning_goal: 'Thi chứng chỉ (JLPT/IELTS)',
      },
    });
    expect(result.nextBestAction.actionCode).toBe('SEND_TUITION_AND_SCHEDULE');

    // Tier 3 Grounded Reply Draft (ONLY real approved doc cited!)
    expect(result.draftStatus).toBe('DRAFT_AVAILABLE');
    expect(result.sources).toHaveLength(1);
    expect(result.sources[0].documentId).toBe(approvedReal.document.documentId);
    expect(result.replyDraft).toContain('5.800.000đ');
    expect(result.replyDraft).not.toContain('giảm 50%');
    expect(result.replyDraft).not.toContain('Synthetic');
    expect(result.handoffBrief).toContain('I-03 Draft-Only');
  });

  it('enforces synthetic KB isolation in synthetic workspaces and handles SLA escalation / deposit / level test / insufficient context', async () => {
    const { knowledge, clock } = await setupKnowledge({ syntheticOnly: false, allowRealDocuments: true });

    await knowledge.ingestDocument(admin, {
      externalKey: 'real-doc',
      title: 'Real Tuition Doc',
      content: 'Real học phí kaiwa 4.500.000đ.',
      isSynthetic: false,
      approvalStatus: 'approved',
      provenance: { sourceKind: 'faq', sourceSystem: 'edu', sourceRef: 'r1', capturedAt: clock().toISOString() },
    });

    const staleConv: SourceConversation = {
      canonicalId: 'c-stale',
      connectionId: CONN_ID,
      conversationId: 'conv-stale',
      pageId: 'page-1',
      provider: 'zalo-oa' as never,
      completeness: 'UNKNOWN',
      verification: 'UNVERIFIED',
      messages: [
        {
          messageId: 'm1',
          conversationId: 'conv-stale',
          pageId: 'page-1',
          receiptId: 'r-stale',
          speaker: 'customer',
          utterance: 'Cho em hỏi khóa Kaiwa học phí bao nhiêu ạ?',
          observedAt: '2026-12-08T04:00:00.000Z', // 60 min before clock() -> SLA breach!
          verification: 'UNVERIFIED',
          completeness: 'UNKNOWN',
        },
      ],
    };

    const source = new SourceIntegrationService(
      {
        conversationPage: vi.fn(async () => ({ items: [staleConv], nextCursor: null })),
        recordConversationContextAccess: vi.fn(async () => undefined),
        evidence: vi.fn(async () => []),
      } as unknown as SourceIntegrationStore,
      vi.fn(),
      true,
    );
    const pilotLoop = new PilotLoopService(new InMemoryPilotStore(new AuditStore()), new ManualAdapter(), true);
    const syntheticCopilot = new AiSalesCopilotService(source, knowledge, pilotLoop, new RbacService(), true, clock);

    const res = await syntheticCopilot.analyzeConversation(salesA, {
      connectionId: CONN_ID,
      conversationId: 'conv-stale',
      pageId: 'page-1',
      provider: 'zalo-oa',
    });

    expect(res.nextBestAction.actionCode).toBe('ESCALATE_UNANSWERED_SLA');
    // Real KB doc MUST NOT be returned in a synthetic workspace!
    expect(res.draftStatus).toBe('NO_SUPPORTED_KNOWLEDGE');
    expect(res.replyDraft).toBeNull();
    expect(res.sources).toEqual([]);
  });

  it('analyzes Lead with strict I-09 Lead-scoped RBAC and zero mutations (I-03)', async () => {
    const { knowledge, clock } = await setupKnowledge({ syntheticOnly: false, allowRealDocuments: true });
    await knowledge.ingestDocument(admin, {
      externalKey: 'kaiwa-guide',
      title: 'Hướng dẫn đặt cọc khóa Kaiwa',
      content: 'Học viên đặt cọc giữ chỗ khóa Kaiwa 1.000.000đ qua tài khoản chính thức của trung tâm.',
      isSynthetic: false,
      category: 'sales_playbook',
      approvalStatus: 'approved',
      provenance: { sourceKind: 'playbook', sourceSystem: 'edu', sourceRef: 'p1', capturedAt: clock().toISOString() },
    });

    const pilotStore = new InMemoryPilotStore(new AuditStore());
    const pilotLoop = new PilotLoopService(pilotStore, new ManualAdapter(), false);
    const created = await pilotLoop.ingestScenario({
      workspaceId: 'ws-edu',
      ownerUserId: salesA.userId,
      displayName: 'Nguyễn Minh Quân',
      utterance: 'Em muốn đặt cọc giữ chỗ lớp Kaiwa sơ cấp luôn ạ.',
      speaker: 'customer',
      connection: 'pancake-live',
      externalRecordId: 'ext-lead-1',
      isSynthetic: false,
    });

    const source = new SourceIntegrationService(
      {
        evidence: vi.fn(async () => {
          throw new SourceIntegrationError('SOURCE_INTEGRATION_DISABLED', 404);
        }),
      } as unknown as SourceIntegrationStore,
      vi.fn(),
      false,
    );
    const leadClock = () => new Date(Date.parse(created.envelope!.sourceCapturedAt) + 60_000);
    const service = new AiSalesCopilotService(source, knowledge, pilotLoop, new RbacService(), false, leadClock);

    // Deny viewer, unauth, unrelated sales, and foreign workspace
    await expect(service.analyzeLead(null, { leadId: created.lead.id })).rejects.toMatchObject({ status: 401 });
    await expect(service.analyzeLead(viewer, { leadId: created.lead.id })).rejects.toMatchObject({ status: 403 });
    await expect(service.analyzeLead(salesB, { leadId: created.lead.id })).rejects.toMatchObject({
      code: 'LEAD_ACCESS_DENIED',
      status: 403,
    });
    await expect(service.analyzeLead(foreignAdmin, { leadId: created.lead.id })).rejects.toMatchObject({
      code: 'LEAD_NOT_FOUND',
      status: 404,
    });

    // Owner salesA succeeds
    const result = await service.analyzeLead(salesA, { leadId: created.lead.id });
    expect(result.mode).toBe('LEAD_ANALYSIS');
    expect(result.generationMode).toBe('DETERMINISTIC_RULES');
    expect(result.nextBestAction.actionCode).toBe('FOLLOW_UP_DEPOSIT');
    expect(result.draftStatus).toBe('DRAFT_AVAILABLE');
    expect(result.replyDraft).toContain('đặt cọc giữ chỗ');
    expect(result.autoSendForbidden).toBe(true);

    // Verify I-03 zero mutations on Lead state
    const after = await pilotLoop.get(created.lead.id);
    expect(after?.lead.status).toBe(created.lead.status);
    expect(after?.workItems).toHaveLength(created.workItems.length);
  });

  it('uses industry-neutral phrasing by default and for B2B/generic profiles while supporting education profiles explicitly (W8-F2)', async () => {
    const { knowledge, clock } = await setupKnowledge({ syntheticOnly: false, allowRealDocuments: true });
    await knowledge.ingestDocument(admin, {
      externalKey: 'b2b-pricing',
      title: 'Bảng báo giá gói Enterprise SaaS',
      content: 'Gói Enterprise SaaS báo giá từ 25.000.000đ/tháng, triển khai trong 2 tuần kèm hỗ trợ SLA 24/7.',
      isSynthetic: false,
      category: 'general',
      approvalStatus: 'approved',
      provenance: { sourceKind: 'policy_doc', sourceSystem: 'b2b-kb', sourceRef: 'saas-2026', capturedAt: clock().toISOString() },
    });

    const b2bConv: SourceConversation = {
      canonicalId: 'canon-b2b',
      connectionId: CONN_ID,
      conversationId: 'conv-b2b-1',
      pageId: 'page-b2b',
      provider: 'pancake',
      completeness: 'UNKNOWN',
      verification: 'UNVERIFIED',
      messages: [
        {
          messageId: 'm-b2b-1',
          conversationId: 'conv-b2b-1',
          pageId: 'page-b2b',
          receiptId: 'rcpt-b2b-1',
          speaker: 'customer',
          utterance: 'Bên mình cần báo giá gói Enterprise SaaS và thời gian triển khai cho 50 nhân sự.',
          observedAt: '2026-12-08T04:55:00.000Z',
          verification: 'UNVERIFIED',
          completeness: 'UNKNOWN',
        },
      ],
    };

    const source = new SourceIntegrationService(
      {
        conversationPage: vi.fn(async () => ({ items: [b2bConv], nextCursor: null })),
        recordConversationContextAccess: vi.fn(async () => undefined),
        evidence: vi.fn(async () => []),
      } as unknown as SourceIntegrationStore,
      vi.fn(),
      true,
    );
    const pilotLoop = new PilotLoopService(new InMemoryPilotStore(new AuditStore()), new ManualAdapter(), false);
    const service = new AiSalesCopilotService(source, knowledge, pilotLoop, new RbacService(), false, clock);

    const defaultRes = await service.analyzeConversation(salesA, {
      connectionId: CONN_ID,
      conversationId: 'conv-b2b-1',
      pageId: 'page-b2b',
    });
    expect(defaultRes.replyDraft).toContain('tài liệu chính thức của chúng tôi');
    expect(defaultRes.replyDraft).not.toContain('trung tâm');

    const b2bRes = await service.analyzeConversation(salesA, {
      connectionId: CONN_ID,
      conversationId: 'conv-b2b-1',
      pageId: 'page-b2b',
      workspaceProfileKey: 'b2b_consultative_sales',
    });

    expect(b2bRes.draftStatus).toBe('DRAFT_AVAILABLE');
    expect(b2bRes.replyDraft).toContain('tài liệu chính thức của chúng tôi');
    expect(b2bRes.replyDraft).not.toContain('trung tâm');
    expect(b2bRes.replyDraft).not.toContain('lịch học');
    expect(b2bRes.nextBestAction.label).not.toContain('học phí');
    expect(b2bRes.nextBestAction.label).not.toContain('lịch khai giảng');
    expect(b2bRes.nextBestAction.label).toContain('báo giá');

    const eduRes = await service.analyzeConversation(salesA, {
      connectionId: CONN_ID,
      conversationId: 'conv-b2b-1',
      pageId: 'page-b2b',
      workspaceProfileKey: 'education_telesales_sashi',
    });
    expect(eduRes.replyDraft).toContain('tài liệu chính thức của trung tâm');
    expect(eduRes.nextBestAction.label).toContain('học phí');
  });

  it('enforces governed ModelProvider port boundaries with fail-closed zero-cost default (W8-F2)', async () => {
    expect(DISABLED_MODEL_PROVIDER.isEnabled()).toBe(false);

    expect(() =>
      assertModelRequestContext({
        auth: { workspaceId: 'ws-edu', userId: 'demo-1', role: 'admin', isDemo: true },
        workspaceId: 'ws-edu',
        correlationId: 'corr-1',
        purpose: 'reply_draft',
        timeoutMs: 5_000,
        requireEvidenceCitations: true,
        draftOnly: true,
      }),
    ).toThrow(ModelProviderError);

    expect(() =>
      assertModelRequestContext({
        auth: admin,
        workspaceId: 'ws-other',
        correlationId: 'corr-2',
        purpose: 'reply_draft',
        timeoutMs: 5_000,
        requireEvidenceCitations: true,
        draftOnly: true,
      }),
    ).toThrow(ModelProviderError);

    await expect(
      DISABLED_MODEL_PROVIDER.generateStructured({
        context: {
          auth: salesA,
          workspaceId: salesA.workspaceId,
          correlationId: 'corr-3',
          purpose: 'copilot_analysis',
          timeoutMs: 5_000,
          maxOutputTokens: 512,
          maxCostMicroUsd: 10_000,
          requireEvidenceCitations: true,
          draftOnly: true,
        },
        systemPrompt: 'Draft only',
        userPrompt: 'Summarize',
        evidence: [],
        outputContract: {
          schemaId: 'copilot.v1',
          schemaVersion: '1',
          parse: (raw) => raw as { summary: string },
        },
      }),
    ).rejects.toMatchObject({ code: 'MODEL_DISABLED', status: 503 });
  });
});
