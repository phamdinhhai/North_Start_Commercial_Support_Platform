/**
 * Bounded Internal Workflow Automation Ports (NCB-WF-01).
 *
 * Architecture rule: ports may import ONLY `domain/*` and sibling `ports/*` (no @nestjs, no pg).
 */

import type {
  WorkflowEvaluationRunRecord,
  WorkflowFindingDraft,
  WorkflowRuleConfig,
  WorkflowRulePatch,
  WorkflowWorkspaceRulesView,
} from '../domain/automation/workflow-automation';

export type WorkflowAutomationErrorCode =
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'INPUT_INVALID'
  | 'DURABLE_STORAGE_REQUIRED'
  | 'AUTOMATION_UNAVAILABLE';

export class WorkflowAutomationError extends Error {
  constructor(
    readonly code: WorkflowAutomationErrorCode,
    readonly status: number,
    message?: string,
  ) {
    super(message ?? code);
    this.name = 'WorkflowAutomationError';
  }
}

export interface SaveWorkspaceRulesInput {
  readonly workspaceId: string;
  readonly actorId: string;
  readonly killSwitchActive?: boolean;
  readonly rules?: readonly WorkflowRulePatch[];
  readonly updatedAtIso: string;
}

export interface PersistAutomationRunInput {
  readonly workspaceId: string;
  readonly triggeredBy: string;
  readonly dryRun: boolean;
  readonly killSwitchActive: boolean;
  readonly evaluatedRules: number;
  readonly startedAtIso: string;
  readonly completedAtIso: string;
  readonly findings: readonly WorkflowFindingDraft[];
}

export interface WorkflowAutomationStore {
  getWorkspaceRules(workspaceId: string): Promise<WorkflowWorkspaceRulesView>;
  saveWorkspaceRules(input: SaveWorkspaceRulesInput): Promise<WorkflowWorkspaceRulesView>;
  /**
   * Server-authoritative discovery of workspaces with active automation rules
   * (killSwitchActive = false and at least 1 enabled bounded rule).
   */
  listWorkspacesWithActiveRules(): Promise<readonly string[]>;
  /**
   * Evaluates the enabled bounded rules against live workspace records (read-only).
   * Never mutates commercial entities or dispatches external messages (I-03).
   */
  collectFindings(
    workspaceId: string,
    enabledRules: readonly WorkflowRuleConfig[],
    asOfIso: string,
  ): Promise<readonly WorkflowFindingDraft[]>;
  /** Persists append-only run and findings atomically with an audit record (I-05). */
  recordRun(input: PersistAutomationRunInput): Promise<WorkflowEvaluationRunRecord>;
  listRuns(workspaceId: string, limit: number): Promise<readonly WorkflowEvaluationRunRecord[]>;
}

export const WORKFLOW_AUTOMATION_STORE = Symbol('WORKFLOW_AUTOMATION_STORE');
