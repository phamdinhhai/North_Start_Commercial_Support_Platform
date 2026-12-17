import { describe, expect, it } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import { LeadFormIntakeService } from './lead-form-intake.service';

const admin: AuthContext = { workspaceId: 'ws-forms', userId: 'u-admin', role: 'admin', isDemo: false };

describe('LeadFormIntakeService (§4.6 / §5.5 / §21.C)', () => {
  it('maps versioned Meta Lead Ads and TikTok Instant Form schemas, deduplicates webhook+backfill replays, preserves raw answers, and never conflates platform submissions with CRM revenue', () => {
    const svc = new LeadFormIntakeService(() => new Date('2026-12-18T00:00:00.000Z'));

    svc.registerFormSchema(admin, {
      provider: 'meta-lead-ads',
      accountId: 'page_1001',
      formId: 'form_ielts_q4',
      revision: 'v2',
      formName: 'Đăng ký tư vấn IELTS Q4',
      questions: [
        { key: 'q_name', label: 'Họ tên', canonicalField: 'full_name' },
        { key: 'q_phone', label: 'Số điện thoại', canonicalField: 'phone' },
        { key: 'q_goal', label: 'Mục tiêu điểm', canonicalField: 'product_interest' },
      ],
    });

    // 1. Meta webhook submission with exact adId + campaignId -> exact_evidence
    const metaFirst = svc.ingestSubmission(admin, {
      provider: 'meta-lead-ads',
      accountId: 'page_1001',
      formId: 'form_ielts_q4',
      formRevision: 'v2',
      submissionId: 'leadgen_9001',
      submittedAt: '2026-12-17T10:00:00.000Z',
      deliveryMode: 'webhook',
      answers: { q_name: 'Phạm Lan Anh', q_phone: '0901234567', q_goal: 'IELTS 7.0', custom_time: 'Tối 2-4-6' },
      adId: 'ad_555',
      adsetId: 'adset_44',
      campaignId: 'cmp_12',
    });
    expect(metaFirst.disposition).toBe('stored');
    expect(metaFirst.record.attributionTier).toBe('exact_evidence');
    expect(metaFirst.record.mappedFields).toEqual({
      full_name: 'Phạm Lan Anh',
      phone: '0901234567',
      product_interest: 'IELTS 7.0',
    });
    expect(metaFirst.record.rawAnswersPreserved.custom_time).toBe('Tối 2-4-6');
    expect(metaFirst.record.platformConversionVsCrmRevenue).toBe('PLATFORM_SUBMISSION_ONLY_CRM_REVENUE_UNKNOWN');
    expect(metaFirst.record.autoCustomerMerged).toBe(false);

    // 2. Polling backfill delivers the exact same submission -> duplicate, same Lead ID, tracks both delivery modes!
    const metaBackfill = svc.ingestSubmission(admin, {
      provider: 'meta-lead-ads',
      accountId: 'page_1001',
      formId: 'form_ielts_q4',
      formRevision: 'v2',
      submissionId: 'leadgen_9001',
      submittedAt: '2026-12-17T10:00:00.000Z',
      deliveryMode: 'polling_backfill',
      answers: { q_name: 'Phạm Lan Anh', q_phone: '0901234567', q_goal: 'IELTS 7.0' },
      adId: 'ad_555',
      campaignId: 'cmp_12',
    });
    expect(metaBackfill.disposition).toBe('duplicate');
    expect(metaBackfill.record.leadId).toBe(metaFirst.record.leadId);
    expect(metaBackfill.record.deliveryModesObserved).toEqual(['webhook', 'polling_backfill']);

    // 3. TikTok Instant Form submission with SAME phone number but distinct submissionId & missing ad/campaign -> separate Lead (I-06) + explicit UNKNOWN attribution (I-08)!
    const tikSub = svc.ingestSubmission(admin, {
      provider: 'tiktok-instant-forms',
      accountId: 'adv_7001',
      formId: 'tt_form_1',
      submissionId: 'tt_sub_88',
      submittedAt: '2026-12-17T11:30:00.000Z',
      deliveryMode: 'polling_backfill',
      answers: { full_name: 'Phạm Lan Anh', phone_number: '0901234567' },
    });
    expect(tikSub.disposition).toBe('stored');
    expect(tikSub.record.leadId).not.toBe(metaFirst.record.leadId);
    expect(tikSub.record.attributionTier).toBe('unknown');
    expect(svc.listByWorkspace(admin)).toHaveLength(2);
  });
});
