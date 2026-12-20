import { describe, expect, it, vi } from 'vitest';
import { computeWorkspaceContactHmac, evaluateExtractedContactCandidate } from '../../domain/crm/contact-hmac';
import {
  buildPortfolioInventory,
  type RawConnectionInventoryRow,
} from '../integration/portfolio-inventory.service';
import { buildConversationMessageFromRow } from '../../infra/source-integration/pg-source-integration.helpers';
import {
  commitCsvImportBatch,
  previewCsvImportBatch,
  type CsvBatchIdempotencyStore,
} from './native-crm-csv';
import type { CrmCsvCommitResult, CrmDuplicateCandidate } from '../../domain/crm/crm.types';
import type { NativeCrmStore } from '../../ports/native-crm';

describe('Wave A Business Depth Acceptance (BG-01, BG-02, BG-03, BG-29, BG-30)', () => {
  it('BD-J03 / GR-D01: multi-route bindings never double-count conversations and partial/failed route blocks synced/qualified', () => {
    const connRows: RawConnectionInventoryRow[] = [
      {
        id: 'conn-rest', provider: 'pancake', route: 'pancake-page-api', page_id: 'pg-01', status: 'active',
        page_name: 'Sashi Center', page_platform: 'facebook', page_avatar_url: null,
        binding_display_name: 'Sashi Center', binding_connector_id: 'pancake-rest', binding_status: 'active',
        ads_account_name: null, credential_version: 1, credential_state: 'active', credential_expires_at: null,
        webhook_status: null, last_sync_state: 'COMPLETED', last_sync_at: '2026-12-20T01:00:00Z',
        schedule_enabled: false, schedule_paused: true,
        receipt_count: 500, quarantine_count: 0, conversation_count: 100, ad_record_count: null,
        canonical_conversation_count: 100, canonical_ad_record_count: null,
        has_reconciled: true, has_reconciled_conflict: false, has_qualified_route: true,
      },
      {
        id: 'conn-mcp', provider: 'pancake', route: 'pancake-remote-mcp', page_id: 'pg-01', status: 'active',
        page_name: 'Sashi Center', page_platform: 'facebook', page_avatar_url: null,
        binding_display_name: 'Sashi Center', binding_connector_id: 'pancake-mcp', binding_status: 'active',
        ads_account_name: null, credential_version: 1, credential_state: 'active', credential_expires_at: null,
        webhook_status: null, last_sync_state: 'PARTIAL', last_sync_at: '2026-12-20T01:05:00Z',
        schedule_enabled: false, schedule_paused: true,
        receipt_count: 500, quarantine_count: 0, conversation_count: 100, ad_record_count: null,
        canonical_conversation_count: 100, canonical_ad_record_count: null,
        has_reconciled: false, has_reconciled_conflict: false, has_qualified_route: false,
      },
    ];
    const portfolio = buildPortfolioInventory('ws-alpha', [], connRows, []);
    const pancake = portfolio.providers.find((p) => p.providerFamily === 'pancake')!;
    expect(pancake.resources).toHaveLength(1);
    const res = pancake.resources[0];
    // Canonical conversation count is 100 (NOT 200 double-counted across REST+MCP)
    expect(res.typedCounts.conversations).toBe(100);
    // Partial route prevents resource from falsely claiming synced/reconciled/qualified
    expect(res.stage).toBe('partial');
    expect(pancake.counts.partial).toBe(1);
    expect(pancake.counts.synced).toBe(0);
    expect(pancake.counts.qualified).toBe(0);
  });

  it('GR-D03: deleted/removed message utterance is redacted from canonical message projection', () => {
    const msg = buildConversationMessageFromRow(
      {
        message_id: 'm-del-1', page_id: 'pg-01', utterance: 'Sensitive retracted quote',
        speaker: 'customer', receipt_id: 'r-1', lifecycle: 'deletion-labelled',
        created_at: '2026-12-20T02:00:00Z',
      },
      'conv-1',
      { isRemoved: true, removedBy: 'customer' },
      { effectiveIso: '2026-12-20T02:00:00Z', occurredAt: '2026-12-20T02:00:00Z', ingestedIso: '2026-12-20T02:00:00Z', timeSource: 'source_message_time' },
    );
    expect(msg.isRemoved).toBe(true);
    expect(msg.utterance).toBeNull();
  });

  it('BD-J08 / BD-J12 / BD-J62: tenant-scoped HMAC prevents cross-tenant correlation & guards order IDs/hotlines/third-party phones', () => {
    const hAlpha = computeWorkspaceContactHmac('ws-alpha', 'phone', '+84901234567');
    const hBeta = computeWorkspaceContactHmac('ws-beta', 'phone', '+84901234567');
    expect(hAlpha).not.toBe(hBeta);
    expect(hAlpha).toHaveLength(64);

    const hotlineCheck = evaluateExtractedContactCandidate({
      kind: 'phone', rawCandidate: '0909999888', staffHotlines: ['+84909999888'],
    });
    expect(hotlineCheck.acceptedAsSelfContact).toBe(false);
    expect(hotlineCheck.rejectionReason).toBe('STAFF_HOTLINE');

    const orderCodeCheck = evaluateExtractedContactCandidate({
      kind: 'phone', rawCandidate: '0912345678', surroundingText: 'Kiểm tra mã đơn DH0912345678 giúp em',
    });
    expect(orderCodeCheck.acceptedAsSelfContact).toBe(false);
    expect(orderCodeCheck.rejectionReason).toBe('ORDER_CODE');

    const guardianCheck = evaluateExtractedContactCandidate({
      kind: 'phone', rawCandidate: '0987654321', surroundingText: 'Đây là số của mẹ bé ạ: 0987654321',
    });
    expect(guardianCheck.acceptedAsSelfContact).toBe(false);
    expect(guardianCheck.ownerRelation).toBe('guardian');
    expect(guardianCheck.rejectionReason).toBe('THIRD_PARTY_MENTION');

    const selfCheck = evaluateExtractedContactCandidate({
      kind: 'phone', rawCandidate: '0901234567', surroundingText: 'Số em là 0901234567 nhé',
    });
    expect(selfCheck.acceptedAsSelfContact).toBe(true);
    expect(selfCheck.ownerRelation).toBe('self');
  });

  it('BD-J15 & BD-J17: CSV text parser handles 1000 rows, contact_only creates 0 Leads, split phone/email conflict blocks auto-pick, replay is idempotent', async () => {
    const candidatesByContact = async (_ws: string, q: { phoneNormalized: string | null; emailNormalized: string | null }): Promise<readonly CrmDuplicateCandidate[]> => {
      const out: CrmDuplicateCandidate[] = [];
      if (q.phoneNormalized === '+84911111111') {
        out.push({ entityType: 'customer', entityId: 'cust-A', displayName: 'Customer A', matchKind: 'phone', maskedValue: '849****111', autoMerged: false });
      }
      if (q.emailNormalized === 'conflict@example.com') {
        out.push({ entityType: 'customer', entityId: 'cust-B', displayName: 'Customer B', matchKind: 'email', maskedValue: 'co***@example.com', autoMerged: false });
      }
      return out;
    };
    const fakeStore = { findDuplicateCandidates: vi.fn(candidatesByContact) } as unknown as NativeCrmStore;

    // 1000 rows: 1 conflict row (phone->A, email->B), 1 invalid row, 998 valid contact_only rows
    const lines = ['displayName,phone,email,sourceChannel,utterance,learning_goal'];
    lines.push('Conflict Row,0911111111,conflict@example.com,website_form,Test conflict,N3');
    lines.push('Bad Phone,invalid-phone,bad@example.com,event_offline,Test bad,N4');
    for (let i = 0; i < 998; i += 1) {
      const num = String(900000000 + i).padStart(9, '0');
      lines.push(`User ${i},0${num},user${i}@example.com,website_form,"Quan tâm lớp N3, ca tối",Du học`);
    }
    const csvText = lines.join('\n');

    const preview = await previewCsvImportBatch(fakeStore, 'ws-alpha', {
      csvText, sourceChannel: 'website_form', intakeKind: 'contact_only',
    });
    expect(preview.totalRows).toBe(1000);
    expect(preview.validRows + preview.invalidRows).toBe(1000);
    expect(preview.invalidRows).toBe(1);
    expect(preview.conflictCount).toBe(1);

    const committedMap = new Map<string, CrmCsvCommitResult>();
    const batchStore: CsvBatchIdempotencyStore = {
      findCommittedBatch: async (ws, key) => committedMap.get(`${ws}:${key}`) ?? null,
      saveCommittedBatch: async (inp) => { committedMap.set(`${inp.workspaceId}:${inp.idempotencyKey}`, inp.result); },
    };

    const leadIngestSpy = vi.fn();
    let createdContacts = 0;
    const commit1 = await commitCsvImportBatch(fakeStore, 'ws-alpha', {
      csvText, sourceChannel: 'website_form', intakeKind: 'contact_only',
    }, leadIngestSpy, {
      actorUserId: 'u-admin',
      batchStore,
      ingestContactOnly: async () => {
        createdContacts += 1;
        return { customerId: `cust-new-${createdContacts}` };
      },
    });
    expect(commit1.idempotentReplay).toBe(false);
    expect(commit1.createdCount).toBe(998);
    expect(commit1.conflictCount).toBe(1);
    expect(commit1.errorCount).toBe(1);
    // contact_only NEVER fabricates commercial Leads (I-01)
    expect(leadIngestSpy).not.toHaveBeenCalled();

    // Re-uploading the exact same file is an idempotent replay with 0 duplicate creations
    const commit2 = await commitCsvImportBatch(fakeStore, 'ws-alpha', {
      csvText, sourceChannel: 'website_form', intakeKind: 'contact_only',
    }, leadIngestSpy, {
      actorUserId: 'u-admin',
      batchStore,
      ingestContactOnly: async () => {
        createdContacts += 1;
        return { customerId: `cust-new-${createdContacts}` };
      },
    });
    expect(commit2.idempotentReplay).toBe(true);
    expect(createdContacts).toBe(998);
  });
});
