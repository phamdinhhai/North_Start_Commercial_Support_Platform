import { describe, expect, it } from 'vitest';
import {
  BOUNDED_WORKFLOW_RULE_CATALOG,
  WORKFLOW_RULE_KEYS,
  buildDefaultWorkspaceRules,
  buildFindingDedupKey,
  deduplicateFindings,
  getRuleDefinition,
  isWorkflowRuleKey,
  isWorkflowSeverity,
  sanitizeFindingText,
} from './workflow-automation';

describe('workflow-automation domain (NCB-WF-01)', () => {
  it('exposes strictly 5 bounded internal rules with safe defaults', () => {
    expect(WORKFLOW_RULE_KEYS).toHaveLength(5);
    expect(BOUNDED_WORKFLOW_RULE_CATALOG).toHaveLength(5);

    const defaults = buildDefaultWorkspaceRules('ws-edu');
    expect(defaults).toHaveLength(5);
    expect(defaults.map((r) => r.ruleKey)).toEqual([...WORKFLOW_RULE_KEYS]);
    for (const rule of defaults) {
      expect(rule.workspaceId).toBe('ws-edu');
      expect(rule.isCustomized).toBe(false);
      expect(rule.id).toBeNull();
      expect(rule.thresholdMinutes).toBeGreaterThanOrEqual(1);
      expect(isWorkflowSeverity(rule.severity)).toBe(true);
    }
  });

  it('merges workspace rule overrides without losing the other bounded rules', () => {
    const overrides = new Map([
      [
        'UNASSIGNED_LEAD_ALERT' as const,
        {
          id: 'rule-1',
          displayName: 'Cảnh báo Lead chưa phân công',
          enabled: false,
          thresholdMinutes: 15,
          severity: 'critical' as const,
          updatedBy: 'manager-1',
          updatedAt: '2026-12-08T00:00:00.000Z',
        },
      ],
    ]);
    const rules = buildDefaultWorkspaceRules('ws-edu', overrides);
    expect(rules).toHaveLength(5);
    const customized = rules.find((r) => r.ruleKey === 'UNASSIGNED_LEAD_ALERT');
    expect(customized).toMatchObject({
      id: 'rule-1',
      enabled: false,
      thresholdMinutes: 15,
      severity: 'critical',
      isCustomized: true,
      updatedBy: 'manager-1',
    });
    expect(rules.filter((r) => !r.isCustomized)).toHaveLength(4);
  });

  it('rejects arbitrary/unknown rule keys and severities (NCB-REJ-03)', () => {
    expect(isWorkflowRuleKey('UNASSIGNED_LEAD_ALERT')).toBe(true);
    expect(isWorkflowRuleKey('CUSTOM_SCRIPT_RULE')).toBe(false);
    expect(isWorkflowRuleKey('')).toBe(false);
    expect(isWorkflowSeverity('warning')).toBe(true);
    expect(isWorkflowSeverity('urgent')).toBe(false);
    expect(() => getRuleDefinition('ARBITRARY' as never)).toThrow();
  });

  it('deduplicates findings by dedupKey and strips control characters', () => {
    const dedupKey = buildFindingDedupKey('OVERDUE_WORKITEM_ESCALATION', 'work_item', 'w-1');
    expect(dedupKey).toBe('OVERDUE_WORKITEM_ESCALATION:work_item:w-1');
    expect(sanitizeFindingText('  Hello\x00\x07  world  ')).toBe('Hello world');

    const deduped = deduplicateFindings([
      {
        ruleKey: 'OVERDUE_WORKITEM_ESCALATION',
        targetEntityType: 'work_item',
        targetEntityId: 'w-1',
        dedupKey,
        severity: 'critical',
        summary: 'First\n\tfinding',
        recommendedAction: 'Check\x00now',
      },
      {
        ruleKey: 'OVERDUE_WORKITEM_ESCALATION',
        targetEntityType: 'work_item',
        targetEntityId: 'w-1',
        dedupKey,
        severity: 'critical',
        summary: 'Duplicate finding',
        recommendedAction: 'Ignored',
      },
    ]);
    expect(deduped).toHaveLength(1);
    expect(deduped[0].summary).toBe('First finding');
    expect(deduped[0].recommendedAction).toBe('Check now');
  });
});
