import { describe, expect, it } from 'vitest';
import { resolveConversationQuestion } from './copilot-conversation-reference';

describe('explicit customer antecedents in Sales Copilot', () => {
  it.each([
    ['Học phí cho khóa đó là bao nhiêu?', 'Tôi đang tìm hiểu Lớp Sóng Xanh.', 'Học phí cho Lớp Sóng Xanh là bao nhiêu?'],
    ['What does that plan cost?', 'I am interested in Quartz Plus.', 'What does Quartz Plus cost?'],
    ['Lớp đó khai giảng khi nào?', 'Tôi đang tìm hiểu Sóng Xanh.', 'Sóng Xanh khai giảng khi nào?'],
  ])('substitutes the named entity and preserves the new question (%s)', (question, prior, expected) => {
    expect(resolveConversationQuestion(question, prior)).toBe(expected);
  });

  it.each([
    ['What does that product cost?', undefined],
    ['What does that product cost?', 'I am comparing several products.'],
    ['What does that product cost?', 'I am interested in Quartz Plus or Flint Standard.'],
    ['How much is that product compared with that plan?', 'I am interested in Quartz Plus.'],
    ['What does that package cost instead of Flint Standard?', 'I am interested in Quartz Plus.'],
  ])('allows no inherited evidence when the antecedent is missing or ambiguous (%s)', (question, prior) => {
    expect(resolveConversationQuestion(question, prior)).toBeNull();
  });

  it('keeps an explicit topic switch intact', () => {
    expect(resolveConversationQuestion('When does Flint Standard start?', 'I am interested in Quartz Plus.'))
      .toBe('When does Flint Standard start?');
  });
});
