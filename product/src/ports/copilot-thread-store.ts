import type { AuthContext } from './auth';


export interface CopilotThreadRecord extends Omit<CopilotThreadSummary, 'turnCount'> {
  readonly ownerRole: AuthContext['role'];
  readonly archived: boolean;
  readonly turns: readonly CopilotThreadTurn[];
}

export interface CopilotThreadStore {
  readonly durable: boolean;
  begin(actor: AuthContext): Promise<string | null>;
  load(actor: AuthContext, threadId: string): Promise<CopilotThreadRecord | undefined>;
  list(actor: AuthContext): Promise<readonly CopilotThreadRecord[]>;
  append(actor: AuthContext, grantId: string, thread: CopilotThreadRecord, turn: CopilotThreadTurn): Promise<boolean>;
  archive(actor: AuthContext, threadId: string, archived: boolean): Promise<boolean>;
  delete(actor: AuthContext, threadId: string): Promise<boolean>;
}
export interface UniversalCopilotCitation {
  readonly sourceId: string;
  readonly title: string;
  readonly excerpt: string;
  readonly href: string;
}

export interface UniversalCopilotActionSuggestion {
  readonly label: string;
  readonly route: string;
  readonly actionType: 'navigate' | 'run_agent' | 'review_proposals';
  readonly agentId?: string;
}

export type UniversalCopilotIntent =
  | 'daily_priorities'
  | 'lead_followup'
  | 'lead_summary'
  | 'manager_exceptions'
  | 'customer_summary'
  | 'knowledge_policy'
  | 'ads_marketing_summary'
  | 'abstained_emergency_pause'
  | 'abstained_policy_violation'
  | 'abstained_insufficient_evidence';

export interface CopilotThreadTurn {
  readonly turnId: string;
  readonly adsDateRange?: { readonly from: string; readonly to: string };
  readonly resolvedEntityRef?: { readonly entityType: 'customer' | 'lead'; readonly entityId: string };
  readonly turnNumber: number;
  readonly question: string;
  readonly answer: string;
  readonly intent: UniversalCopilotIntent;
  readonly sufficiencyStatus: string;
  readonly skillsUsed: readonly string[];
  readonly traceId: string | null;
  readonly routeProvider: string;
  readonly suggestedActions: readonly UniversalCopilotActionSuggestion[];
  readonly citations: readonly UniversalCopilotCitation[];
  readonly artifact?: Readonly<Record<string, unknown>>;
  readonly createdAt: string;
}

export interface CopilotThreadSummary {
  readonly threadId: string;
  readonly workspaceId: string;
  readonly userId: string;
  readonly title: string;
  readonly route: string;
  readonly entityType: string | null;
  readonly entityId: string | null;
  readonly turnCount: number;
  readonly archived: boolean;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface CopilotThreadDetail extends CopilotThreadSummary {
  readonly turns: readonly CopilotThreadTurn[];
}
