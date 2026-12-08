import { describe, expect, it } from 'vitest';
import {
  maskEmail,
  maskPhone,
  normalizeContactPoint,
  normalizeEmail,
  normalizePhone,
} from './contact-normalization';
import {
  createDefaultEducationProfile,
  EDUCATION_DEFAULT_PIPELINE_ID,
  EDUCATION_DEFAULT_STAGE_KEY,
  EDUCATION_PROFILE_KEY,
  EDUCATION_STARTER_COURSES,
  findPipelineStage,
  resolvePipeline,
} from './education-profile';

describe('CRM Domain — Education/Training Business Profile & Contact Normalization', () => {
  it('provides deterministic education_training default profile with 5 custom fields and 6 ordered stages', () => {
    const profile = createDefaultEducationProfile('ws-edu-01');
    expect(profile.workspaceId).toBe('ws-edu-01');
    expect(profile.profileKey).toBe(EDUCATION_PROFILE_KEY);
    expect(profile.displayName).toBe('Giáo dục & Đào tạo (Tuyển sinh / Khóa học)');
    expect(profile.operatingMode).toBe('native_crm');
    expect(profile.isDefault).toBe(true);

    expect(profile.customFields.map((f) => f.key)).toEqual([
      'current_level',
      'target_course',
      'learning_goal',
      'preferred_schedule',
      'expected_start_date',
    ]);
    const currentLevel = profile.customFields.find((f) => f.key === 'current_level');
    expect(currentLevel?.type).toBe('select');
    expect(currentLevel?.options).toEqual([
      'Chưa biết',
      'Beginner / Mất gốc',
      'N5 / A1',
      'N4 / A2',
      'N3 / B1',
      'N2 / B2',
      'N1 / C1',
    ]);

    const learningGoal = profile.customFields.find((f) => f.key === 'learning_goal');
    expect(learningGoal?.type).toBe('select');
    expect(learningGoal?.options).toEqual([
      'Giao tiếp / Kaiwa',
      'Thi chứng chỉ (JLPT/IELTS)',
      'Du học / Làm việc',
      'Doanh nghiệp đào tạo',
      'Khác',
    ]);

    const pipeline = resolvePipeline(profile);
    expect(pipeline?.id).toBe(EDUCATION_DEFAULT_PIPELINE_ID);
    expect(pipeline?.stages.map((s) => s.key)).toEqual([
      'inquiry_received',
      'level_assessment',
      'course_counseling',
      'awaiting_enrollment',
      'enrolled_won',
      'deferred_lost',
    ]);
    expect(pipeline?.stages.map((s) => s.canonicalStateHint)).toEqual([
      'New',
      'Contacting',
      'Follow-up',
      'Follow-up',
      'Won',
      'Lost',
    ]);
    expect(findPipelineStage(profile, EDUCATION_DEFAULT_PIPELINE_ID, EDUCATION_DEFAULT_STAGE_KEY)?.label).toBe(
      '1. Tiếp nhận nhu cầu',
    );
  });

  it('defines 4 starter Education courses with VND tuition fees', () => {
    expect(EDUCATION_STARTER_COURSES.map((c) => c.code)).toEqual([
      'KAIWA-SO-CAP',
      'JLPT-N4',
      'JLPT-N3',
      'KAIWA-1-1',
    ]);
    for (const course of EDUCATION_STARTER_COURSES) {
      expect(course.currency).toBe('VND');
      expect(course.priceMinor).toBeGreaterThan(0);
      expect(course.active).toBe(true);
    }
  });

  it('normalizes and masks Vietnamese & international phone numbers and emails cleanly', () => {
    expect(normalizePhone('0912 345 678')).toBe('+84912345678');
    expect(normalizePhone('+84 912-345-678')).toBe('+84912345678');
    expect(normalizePhone('84912345678')).toBe('+84912345678');
    expect(normalizePhone('invalid-phone')).toBeNull();
    expect(normalizePhone('123')).toBeNull();
    expect(maskPhone('+84912345678')).toBe('+8491***678');

    expect(normalizeEmail('  HocVien@Example.COM ')).toBe('hocvien@example.com');
    expect(normalizeEmail('not-an-email')).toBeNull();
    expect(maskEmail('hocvien@example.com')).toBe('ho***@example.com');

    const zalo = normalizeContactPoint('zalo', '  ZaloUser123  ');
    expect(zalo).toEqual({ normalizedValue: 'zalouser123', maskedValue: 'Za***23' });
  });
});
