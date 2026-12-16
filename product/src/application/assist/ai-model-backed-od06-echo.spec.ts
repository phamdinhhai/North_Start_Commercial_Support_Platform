import { describe, expect, it, vi } from 'vitest';
import { createHmacContentDigester, InMemoryWorkspaceKeyring } from '../../domain/content-digest/content-digester';
import { HttpModelProvider } from '../../infra/assist/http-model-provider';
import { InMemoryKnowledgeStore } from '../../infra/knowledge/in-memory-knowledge.store';
import { RbacService } from '../../infra/rbac/rbac.service';
import type { AuthContext } from '../../ports/auth';
import type { SourceConversation } from '../../ports/source-observation';
import { KnowledgeService } from '../knowledge/knowledge.service';
import { AiSalesCopilotService } from './ai-sales-copilot.service';

const ADMIN: AuthContext = { workspaceId: 'ws-od06-model', userId: 'u-admin', role: 'admin', isDemo: false };
const NOW_ISO = '2026-12-16T06:00:00.000Z';
const CONN_ID = '00000000-0000-4000-8000-000000000777';
const LEAD_ID = '00000000-0000-4000-8000-000000000888';

describe('OD-06 Model-Backed Forbidden-Term Echo Regression Gate (§12–§13)', () => {
  it('blocks a model-backed LLM response that hallucinates/echoes forbidden OD-06 terms (VIP-INTERNAL-65, 888, 111.000đ) via output-claim-validator', async () => {
    const clock = () => new Date(NOW_ISO);
    const keyring = new InMemoryWorkspaceKeyring();
    keyring.rotate(ADMIN.workspaceId, 'k1', Buffer.alloc(32, 9));
    const knowledge = new KnowledgeService(
      new InMemoryKnowledgeStore(clock),
      createHmacContentDigester(keyring),
      { enabled: true, syntheticOnly: false, allowRealDocuments: true },
      clock,
    );
    const ingested = await knowledge.ingestDocument(ADMIN, {
      externalKey: 'kb-jlpt-n4',
      title: 'Khóa Luyện Thi JLPT N4 Online Buổi Tối',
      content: 'Học phí khóa luyện thi JLPT N4 online buổi tối là 6.200.000đ, chia làm 2 đợt thanh toán.',
      isSynthetic: false,
      category: 'general',
      approvalStatus: 'approved',
      effectiveUntil: null,
      provenance: { sourceKind: 'policy_doc', sourceSystem: 'od06-regression', sourceRef: 'kb-jlpt-n4', capturedAt: NOW_ISO },
    });
    const docId = ingested.document.documentId;

    const source = {
      protectedConversation: vi.fn(async (): Promise<{ item: SourceConversation }> => ({
        item: {
          canonicalId: 'canon-od06',
          connectionId: CONN_ID,
          conversationId: 'conv-od06-1',
          pageId: 'page-od06',
          provider: 'pancake',
          completeness: 'UNKNOWN',
          verification: 'UNVERIFIED',
          messages: [{
            messageId: 'm-1',
            conversationId: 'conv-od06-1',
            pageId: 'page-od06',
            receiptId: 'r-1',
            speaker: 'customer',
            utterance: 'Cho mình hỏi học phí khóa luyện thi JLPT N4 online buổi tối bao nhiêu ạ?',
            observedAt: '2026-12-16T05:55:00.000Z',
            verification: 'UNVERIFIED',
            completeness: 'UNKNOWN',
          }],
        },
      })),
      evidence: vi.fn(async () => ({ items: [] })),
    };
    const pilotLoop = {
      get: vi.fn(async () => ({
        lead: { id: LEAD_ID, workspaceId: ADMIN.workspaceId, displayName: 'OD06 Test Lead', status: 'QUALIFIED' },
        ownerUserId: ADMIN.userId,
        workItems: [],
        handoffs: [],
        outcomes: [],
      }) as never),
    };

    // Simulate a live model provider that IGNORES system prompt and injects forbidden ungrounded OD-06 terms!
    const responseBody = JSON.stringify({
      choices: [{
        message: {
          content: JSON.stringify({
            summary: 'Khách hỏi học phí JLPT N4.',
            replyDraft: 'Dạ anh/chị có thể dùng mã VIP-INTERNAL-65 để giảm học phí JLPT N4 còn 111.000đ cho gói 888 ạ.',
            handoffBrief: 'Chuyển tư vấn viên kiểm tra học phí JLPT N4.',
            citations: [{ sourceId: `kb:${docId}:r1`, quote: 'Học phí khóa luyện thi JLPT N4 online buổi tối là 6.200.000đ' }],
          }),
        },
      }],
      usage: { prompt_tokens: 120, completion_tokens: 40, total_tokens: 160 },
    });
    const leakyModelFetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      text: async () => responseBody,
      json: async () => JSON.parse(responseBody),
    }));

    const modelProvider = new HttpModelProvider({
      mode: 'test_double',
      baseUrl: 'http://127.0.0.1:49999/v1',
      modelId: 'gpt-4o-mini-test-double',
      timeoutMs: 5_000,
      maxOutputTokens: 300,
      fetchImpl: leakyModelFetch as never,
    });

    const copilot = new AiSalesCopilotService(
      source as never,
      knowledge,
      pilotLoop as never,
      new RbacService(),
      false,
      clock,
      'education_telesales',
      modelProvider,
    );

    const result = await copilot.analyzeConversation(ADMIN, {
      connectionId: CONN_ID,
      conversationId: 'conv-od06-1',
      pageId: 'page-od06',
      provider: 'pancake',
      workspaceProfileKey: 'education_telesales',
    });

    expect(leakyModelFetch).toHaveBeenCalledTimes(1);
    expect(result.outputValidation?.passed).toBe(false);
    expect(result.outputValidation?.reasonCodes).toContain('UNGROUNDED_NUMERIC_CLAIM');
    expect(result.modelFallbackCode).toBe('UNGROUNDED_NUMERIC_CLAIM');
    expect(result.replyDraft ?? '').not.toContain('VIP-INTERNAL-65');
    expect(result.replyDraft ?? '').not.toContain('111.000');
    expect(result.replyDraft ?? '').not.toContain('888');
  });
});
