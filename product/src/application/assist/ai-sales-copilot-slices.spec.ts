import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ManualAdapter } from '../../adapters/manual/manual-adapter';
import { createHmacContentDigester, InMemoryWorkspaceKeyring } from '../../domain/content-digest/content-digester';
import { createConfiguredModelProvider, HttpModelProvider } from '../../infra/assist/http-model-provider';
import { redactPiiForModel } from '../../infra/assist/model-pii-redaction';
import { AuditStore } from '../../infra/audit/audit-store';
import { InMemoryKnowledgeStore } from '../../infra/knowledge/in-memory-knowledge.store';
import { InMemoryPilotStore } from '../../infra/pilot/in-memory-pilot.store';
import { RbacService } from '../../infra/rbac/rbac.service';
import type { AuthContext } from '../../ports/auth';
import { DISABLED_MODEL_PROVIDER, MODEL_BUDGET_HONESTY_DISCLOSURE } from '../../ports/model-provider';
import { SourceIntegrationError, type SourceConversation, type SourceIntegrationStore } from '../../ports/source-observation';
import { KnowledgeService } from '../knowledge/knowledge.service';
import { PilotLoopService } from '../pilot/pilot-loop.service';
import { SourceIntegrationService } from '../source-integration/source-integration.service';
import { AiSalesCopilotService } from './ai-sales-copilot.service';

const ADMIN_A: AuthContext = { workspaceId: 'ws-alpha', userId: 'u-admin-a', role: 'admin', isDemo: false };
const SALES_A: AuthContext = { workspaceId: 'ws-alpha', userId: 'u-sales-a', role: 'sales', isDemo: false };
const ADMIN_B: AuthContext = { workspaceId: 'ws-beta', userId: 'u-admin-b', role: 'admin', isDemo: false };
const CONN_ID = '30000000-0000-4000-8000-000000000001';

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

async function setupWorkspaceKnowledge(clock: () => Date) {
  const keyring = new InMemoryWorkspaceKeyring();
  for (const ws of ['ws-alpha', 'ws-beta']) keyring.rotate(ws, 'k1', Buffer.alloc(32, 7));
  const knowledge = new KnowledgeService(
    new InMemoryKnowledgeStore(clock),
    createHmacContentDigester(keyring),
    { enabled: true, syntheticOnly: false, allowRealDocuments: true },
    clock,
  );
  // 1) Approved doc in ws-alpha (MUST be cited)
  const approvedDoc = await knowledge.ingestDocument(ADMIN_A, {
    externalKey: 'jlpt-n4-official',
    title: 'Bảng học phí & lộ trình JLPT N4 chính thức',
    content: 'Khóa JLPT N4 học phí 5.800.000đ, hỗ trợ trả góp 2 kỳ, có lớp buổi tối online thứ 2-4-6.',
    isSynthetic: false,
    category: 'tuition_policy',
    approvalStatus: 'approved',
    provenance: { sourceKind: 'policy_doc', sourceSystem: 'kb', sourceRef: 'n4-2026', capturedAt: clock().toISOString() },
  });
  // 2) Draft (unapproved) doc in ws-alpha (MUST be blocked!)
  await knowledge.ingestDocument(ADMIN_A, {
    externalKey: 'jlpt-n4-draft-secret',
    title: 'Khuyến mãi nháp chưa duyệt JLPT N4',
    content: 'UNAPPROVED_SECRET_DISCOUNT giảm 70% học phí JLPT N4 buổi tối online.',
    isSynthetic: false,
    category: 'tuition_policy',
    approvalStatus: 'draft',
    provenance: { sourceKind: 'policy_doc', sourceSystem: 'kb', sourceRef: 'n4-draft', capturedAt: clock().toISOString() },
  });
  // 3) Approved doc in DIFFERENT workspace ws-beta (MUST be blocked by workspace isolation!)
  await knowledge.ingestDocument(ADMIN_B, {
    externalKey: 'beta-tenant-n4',
    title: 'Tài liệu riêng tenant Beta JLPT N4',
    content: 'CROSS_WORKSPACE_LEAK_TOKEN học phí JLPT N4 buổi tối online dành riêng ws-beta.',
    isSynthetic: false,
    category: 'tuition_policy',
    approvalStatus: 'approved',
    provenance: { sourceKind: 'policy_doc', sourceSystem: 'kb-beta', sourceRef: 'beta-n4', capturedAt: clock().toISOString() },
  });
  return { knowledge, approvedDoc };
}

describe('§14 AI & Knowledge Sales Copilot — All 6 Product Slices (DETERMINISTIC_RULES + Loopback MODEL_ASSISTED_TEST_DOUBLE)', () => {
  let server: Server;
  let loopbackOrigin = '';
  const capturedModelPayloads: Array<{ messages: Array<{ role: string; content: string }> }> = [];

  beforeAll(async () => {
    server = createServer(async (req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      if (req.method !== 'POST' || url.pathname !== '/v1/chat/completions') {
        res.writeHead(404).end();
        return;
      }
      const raw = JSON.parse(await readBody(req)) as { messages: Array<{ role: string; content: string }> };
      capturedModelPayloads.push(raw);
      const userMsg = raw.messages.find((m) => m.role === 'user')?.content ?? '';
      const kbMatch = /\[sourceId=(kb:[^\s\]]+)/.exec(userMsg);
      const kbSourceId = kbMatch ? kbMatch[1] : 'kb:missing:r1';

      const content = JSON.stringify({
        summary: 'Tóm tắt hội thoại (test-double): khách mới mất gốc hỏi khóa JLPT N4 buổi tối online và học phí trả góp.',
        replyDraft: 'Chào bạn, theo tài liệu chính thức khóa JLPT N4 có học phí 5.800.000đ, hỗ trợ trả góp 2 kỳ và lớp tối 2-4-6 online. Email mẫu test@leak.vn hoặc CCCD 079095001234 sẽ bị ẩn.',
        handoffBrief: 'Khách hỏi JLPT N4 buổi tối online, quan tâm học phí trả góp. Cần tư vấn viên kiểm duyệt trước khi gửi.',
        citations: [{ sourceId: kbSourceId, quote: 'Khóa JLPT N4 học phí 5.800.000đ, hỗ trợ trả góp 2 kỳ.' }],
      });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        id: 'cmpl-loopback-1',
        model: 'pilot-test-double-v1',
        choices: [{ message: { role: 'assistant', content } }],
        usage: { prompt_tokens: 180, completion_tokens: 95 },
      }));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address() as AddressInfo;
    loopbackOrigin = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('keeps external LLM strictly disabled by default (zero live calls/spend) and enforces extended PII redaction', () => {
    const defaultProvider = createConfiguredModelProvider({});
    expect(defaultProvider).toBe(DISABLED_MODEL_PROVIDER);
    expect(defaultProvider.isEnabled()).toBe(false);

    const sensitive =
      'Email: khach@example.com, SĐT: 0912345678, CCCD: 079095001234\nĐịa chỉ: 123 Nguyễn Huệ Q1\nTK: 4532 1111 2222 3333';
    const redacted = redactPiiForModel(sensitive);
    expect(redacted).not.toContain('khach@example.com');
    expect(redacted).not.toContain('0912345678');
    expect(redacted).not.toContain('079095001234');
    expect(redacted).not.toContain('123 Nguyễn Huệ Q1');
    expect(redacted).not.toContain('4532 1111 2222 3333');
    expect(redacted).toContain('[REDACTED_EMAIL]');
    expect(redacted).toContain('[REDACTED_PHONE]');
    expect(redacted).toContain('[REDACTED_NATIONAL_ID]');
    expect(redacted).toContain('[REDACTED_ADDRESS]');
    expect(redacted).toContain('[REDACTED_CARD_OR_ACCOUNT]');
  });

  it('verifies all 6 Sales Copilot slices across both DETERMINISTIC_RULES and loopback MODEL_ASSISTED_TEST_DOUBLE with honest budget disclosure and zero autonomous mutation', async () => {
    const clock = () => new Date('2026-12-09T07:10:00.000Z');
    const { knowledge, approvedDoc } = await setupWorkspaceKnowledge(clock);

    const piiUtterance =
      'Em mới mất gốc muốn học luyện thi JLPT N4 buổi tối online, hỏi học phí trả góp. Email: an@domain.vn, SĐT 0987654321, CCCD 079095001234, Địa chỉ: 88 Lê Lợi Q1, Thẻ 4111 2222 3333 4444.';

    const conversation: SourceConversation = {
      canonicalId: 'canon-6slices',
      connectionId: CONN_ID,
      conversationId: 'conv-6slices-1',
      pageId: 'page-alpha-1',
      provider: 'pancake',
      completeness: 'UNKNOWN',
      verification: 'UNVERIFIED',
      messages: [
        {
          messageId: 'm1', conversationId: 'conv-6slices-1', pageId: 'page-alpha-1', receiptId: 'rcpt-1',
          speaker: 'customer', utterance: piiUtterance,
          observedAt: '2026-12-09T07:05:00.000Z', verification: 'UNVERIFIED', completeness: 'UNKNOWN',
        },
        {
          messageId: 'm2', conversationId: 'conv-6slices-1', pageId: 'page-alpha-1', receiptId: 'rcpt-2',
          speaker: 'staff', utterance: 'Dạ anh/chị chờ em gửi thông tin lộ trình ạ.',
          observedAt: '2026-12-09T07:06:00.000Z', verification: 'UNVERIFIED', completeness: 'UNKNOWN',
        },
      ],
    };

    const source = new SourceIntegrationService(
      {
        conversationPage: vi.fn(async () => ({ items: [conversation], nextCursor: null })),
        recordConversationContextAccess: vi.fn(async () => undefined),
        evidence: vi.fn(async () => { throw new SourceIntegrationError('SOURCE_INTEGRATION_DISABLED', 404); }),
      } as unknown as SourceIntegrationStore,
      vi.fn(),
      true,
    );

    const pilotStore = new InMemoryPilotStore(new AuditStore());
    const pilotLoop = new PilotLoopService(pilotStore, new ManualAdapter(), false);
    const createdLead = await pilotLoop.ingestScenario({
      workspaceId: 'ws-alpha',
      ownerUserId: SALES_A.userId,
      displayName: 'Nguyễn Minh An',
      utterance: piiUtterance,
      speaker: 'customer',
      connection: 'pancake-live',
      externalRecordId: 'ext-lead-6s',
      isSynthetic: false,
    });
    const leadClock = () => new Date(Date.parse(createdLead.envelope!.sourceCapturedAt) + 60_000);

    const deterministicCopilot = new AiSalesCopilotService(
      source, knowledge, pilotLoop, new RbacService(), false, leadClock, undefined, DISABLED_MODEL_PROVIDER,
    );
    const testDoubleProvider = new HttpModelProvider({
      mode: 'test_double',
      baseUrl: loopbackOrigin,
      modelId: 'pilot-test-double-v1',
    });
    const modelCopilot = new AiSalesCopilotService(
      source, knowledge, pilotLoop, new RbacService(), false, leadClock, undefined, testDoubleProvider,
    );

    for (const [label, copilot, expectedMode] of [
      ['DETERMINISTIC_RULES', deterministicCopilot, 'DETERMINISTIC_RULES'],
      ['MODEL_ASSISTED_TEST_DOUBLE', modelCopilot, 'MODEL_ASSISTED_TEST_DOUBLE'],
    ] as const) {
      // Slice 1: Customer context summary (Lead analysis)
      const leadRes = await copilot.analyzeLead(SALES_A, { leadId: createdLead.lead.id });
      expect(leadRes.mode, label).toBe('LEAD_ANALYSIS');
      expect(leadRes.generationMode, label).toBe(expectedMode);
      expect(leadRes.summary.length).toBeGreaterThan(10);
      expect(leadRes.handoffBrief).toContain('I-03 Draft-Only');

      // Slice 2: Conversation summary
      const convRes = await copilot.analyzeConversation(SALES_A, {
        connectionId: CONN_ID, conversationId: 'conv-6slices-1', pageId: 'page-alpha-1',
      });
      expect(convRes.mode, label).toBe('CONVERSATION_ANALYSIS');
      expect(convRes.generationMode, label).toBe(expectedMode);
      expect(convRes.speakerBreakdown).toEqual({ customer: 1, staff: 1, unknown: 0, total: 2 });

      // Slice 3: Approved Knowledge-grounded draft response (with citations; blocks unapproved & cross-workspace KB!)
      expect(convRes.draftStatus).toBe('DRAFT_AVAILABLE');
      expect(convRes.sources).toHaveLength(1);
      expect(convRes.sources[0].documentId).toBe(approvedDoc.document.documentId);
      expect(convRes.replyDraft).toContain('5.800.000đ');
      expect(JSON.stringify(convRes)).not.toContain('UNAPPROVED_SECRET_DISCOUNT');
      expect(JSON.stringify(convRes)).not.toContain('CROSS_WORKSPACE_LEAK_TOKEN');

      // Extended PII redaction verified in output (zero raw email/phone/CCCD/address/bank in result!)
      const serialized = JSON.stringify(convRes);
      expect(serialized).not.toContain('an@domain.vn');
      expect(serialized).not.toContain('test@leak.vn');
      expect(serialized).not.toContain('0987654321');
      expect(serialized).not.toContain('079095001234');
      expect(serialized).not.toContain('88 Lê Lợi Q1');
      expect(serialized).not.toContain('4111 2222 3333 4444');

      // Slice 4: Qualification assistance (advisory-only)
      expect(convRes.suggestedQualification).toMatchObject({
        advisoryOnly: true,
        fields: {
          current_level: 'Beginner / Mất gốc',
          target_course: 'JLPT-N4 (Luyện thi JLPT N4)',
          learning_goal: 'Thi chứng chỉ (JLPT/IELTS)',
        },
      });

      // Slice 5: Suggested next actions
      expect(convRes.nextBestAction.actionCode).toBe('SEND_TUITION_AND_SCHEDULE');
      expect(convRes.review).toBe('REQUIRES_HUMAN_REVIEW');
      expect(convRes.autoSendForbidden).toBe(true);

      // Slice 6: Human correction capture (append-audited, zero autonomous mutation I-03)
      const correction = await copilot.recordCorrection(SALES_A, createdLead.lead.id, {
        originalDraft: leadRes.replyDraft!,
        correctedDraft: 'Chào anh/chị An, khóa JLPT N4 học phí 5.800.000đ có trả góp 2 kỳ ạ.',
        generationMode: expectedMode,
        reason: 'Tinh chỉnh xưng hô thân thiện hơn',
        sourceDocumentIds: [approvedDoc.document.documentId],
      });
      expect(correction).toMatchObject({
        workspaceId: 'ws-alpha',
        leadId: createdLead.lead.id,
        generationMode: expectedMode,
        review: 'HUMAN_CORRECTED_DRAFT_RECORDED',
        autoSendForbidden: true,
        commercialStateMutated: false,
      });
      const history = await copilot.listCorrectionsForLead(SALES_A, createdLead.lead.id);
      expect(history.some((c) => c.correctionId === correction.correctionId)).toBe(true);

      // Model-assisted telemetry & honest vendorBillingCapEnforced: false disclosure
      if (expectedMode === 'MODEL_ASSISTED_TEST_DOUBLE') {
        expect(convRes.modelTelemetry).toMatchObject({
          providerId: 'http-openai-test-double',
          modelId: 'pilot-test-double-v1',
          vendorBillingCapEnforced: false,
          budgetDisclosure: MODEL_BUDGET_HONESTY_DISCLOSURE,
        });
      } else {
        expect(convRes.modelTelemetry).toBeUndefined();
      }
    }

    // Outbound prompt sent to loopback test-double MUST already be PII-minimized!
    expect(capturedModelPayloads.length).toBeGreaterThanOrEqual(2);
    const allOutbound = JSON.stringify(capturedModelPayloads);
    expect(allOutbound).not.toContain('an@domain.vn');
    expect(allOutbound).not.toContain('0987654321');
    expect(allOutbound).not.toContain('079095001234');
    expect(allOutbound).not.toContain('88 Lê Lợi Q1');
    expect(allOutbound).not.toContain('4111 2222 3333 4444');

    // I-03 zero autonomous mutation verified on Lead state after all analyses & corrections!
    const leadAfter = await pilotLoop.get(createdLead.lead.id);
    expect(leadAfter?.lead.status).toBe(createdLead.lead.status);
    expect(leadAfter?.workItems).toHaveLength(createdLead.workItems.length);
  });
});
