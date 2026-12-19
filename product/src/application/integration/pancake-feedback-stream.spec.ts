import { describe, expect, it, vi } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import type { CrossRouteReconcilerPort } from '../../ports/adaptive-runtime-ports';
import { ingestPancakeCustomerFeedbacksStream } from './pancake-feedback-stream';

const actor: AuthContext = { workspaceId: 'ws-pk-fb', userId: 'u-admin', role: 'admin', isDemo: false };

describe('Pancake customer feedbacks stream & privacy enforcement (§6)', () => {
  it('ingests customer feedbacks with null-preserving ratings, PII redaction, <=31d window enforcement, and zero message/Lead inflation', async () => {
    const ingested: any[] = [];
    const reconciler = {
      ingest: vi.fn(async (_actor, input) => { ingested.push(input); return { status: 'created' }; }),
    } as unknown as CrossRouteReconcilerPort;

    // Reject window > 1 month per openapi.yaml:1249
    await expect(
      ingestPancakeCustomerFeedbacksStream({
        actor, reconciler, routeId: 'r-fb', pageId: 'pg-fb',
        sinceSec: 1_700_000_000, untilSec: 1_700_000_000 + 40 * 86_400,
        feedbackRows: [],
      }),
    ).rejects.toThrow('PANCAKE_FEEDBACK_WINDOW_EXCEEDS_ONE_MONTH');

    const res = await ingestPancakeCustomerFeedbacksStream({
      actor, reconciler, routeId: 'r-fb', pageId: 'pg-fb',
      sinceSec: 1_765_000_000, untilSec: 1_766_000_000,
      feedbackRows: [
        { id: 'fb-1', conversation_id: 'c-1', user_id: 'staff-1', rating: 5, comment: 'Tu van rat tot, goi 0912345678', inserted_at: '2026-12-18T10:00:00Z' },
        { id: 'fb-2', conversation_id: 'c-2', user_id: 'staff-2', rating: null, comment: 'Chua danh gia', inserted_at: '2026-12-18T11:00:00Z' },
        { comment: 'missing id -> quarantined' },
      ],
      allowContactPii: false,
    });

    expect(res.acquiredCount).toBe(3);
    expect(res.persistedCount).toBe(2);
    expect(res.quarantinedCount).toBe(1);
    expect(res.canonicalMessagesInflated).toBe(0);
    expect(res.leadsCreated).toBe(0);
    expect(ingested[0].fields.rating).toBe(5);
    expect(ingested[0].fields.commentExcerpt).not.toContain('0912345678');
    expect(ingested[1].fields.rating).toBeNull();
    expect(ingested[0].fields.aiTrainingAuthorized).toBe(false);
  });
});
