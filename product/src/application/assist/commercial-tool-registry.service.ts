import type { AuthContext, AuthRole } from '../../ports/auth';
import type { EnterpriseCapability, EffectivePermissionEvaluation } from '../../domain/governance/enterprise-permission-bundles';
import {
  CommercialToolError,
  type CommercialToolDescriptor,
  type CommercialToolExecutionResult,
  type CommercialToolId,
  type CommercialToolProvenance,
  type CommercialToolRegistry,
} from '../../ports/commercial-tool-registry';

export type CommercialToolEffectivePermissionEvaluator = (
  actor: AuthContext,
) => Promise<Pick<EffectivePermissionEvaluation, 'effectiveCapabilities' | 'deniedCapabilities'>>;

const DEFAULT_TOOL_CAPABILITY: Readonly<Record<CommercialToolId, EnterpriseCapability>> = Object.freeze({
  'crm.read_lead_context': 'crm:lead_read_assigned',
  'crm.read_customer_360': 'crm:lead_read_assigned',
  'crm.search_customers': 'crm:lead_read_assigned',
  'kb.search_approved': 'ai:copilot_use',
  'ops.read_manager_exceptions': 'inbox:manage_sla',
  'ops.read_data_quality': 'ai:copilot_use',
  'ops.read_work_queue': 'crm:lead_read_assigned',
  'ads.read_campaign_summary': 'ads:read',
  'inbox.read_conversation_summary': 'inbox:read_assigned',
  'revenue.read_intelligence': 'revenue:read',
  'service.read_cases_and_retention': 'crm:lead_read_assigned',
  'analytics.compare_periods': 'ads:read',
  'org.read_team_structure': 'ai:copilot_use',
  'report.build_structured_summary': 'ai:copilot_use',
  'assist.draft_qualification_proposal': 'ai:copilot_use',
  'assist.draft_followup_proposal': 'ai:copilot_use',
  'assist.draft_kb_steward_proposal': 'ai:copilot_use',
});

const CONTROL_CHAR_RE = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FORBIDDEN_INPUT_KEYS = new Set(['workspaceId', 'workspace_id', 'tenantId', 'actorUserId', 'role']);

export interface RegisteredCommercialTool<TData = unknown> {
  readonly descriptor: CommercialToolDescriptor;
  readonly allowedInputKeys: ReadonlySet<string>;
  readonly execute: (
    actor: AuthContext,
    input: Record<string, unknown>,
  ) => Promise<{ readonly data: TData; readonly provenance: CommercialToolProvenance }>;
}

function hasValidIdentity(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= 256 && !CONTROL_CHAR_RE.test(value);
}

export function assertToolUuid(value: unknown, field: string): string {
  if (typeof value !== 'string' || !UUID_RE.test(value)) {
    throw new CommercialToolError('INPUT_INVALID', 400, `${field} must be a valid UUID`);
  }
  return value;
}

export function createCommercialToolDescriptor(input: {
  readonly toolId: CommercialToolId;
  readonly version: string;
  readonly effectClass: 'R0_READ' | 'R1_PROPOSAL';
  readonly allowedRoles: readonly AuthRole[];
  readonly requiredCapability?: EnterpriseCapability;
  readonly description: string;
  readonly inputSchema?: Readonly<Record<string, unknown>>;
  readonly maxOutputBytes?: number;
  readonly timeoutMs?: number;
}): CommercialToolDescriptor {
  return Object.freeze({
    toolId: input.toolId,
    version: input.version,
    effectClass: input.effectClass,
    allowedRoles: Object.freeze([...input.allowedRoles]),
    requiredCapability: input.requiredCapability ?? DEFAULT_TOOL_CAPABILITY[input.toolId],
    description: input.description,
    ...(input.inputSchema ? { inputSchema: Object.freeze({ ...input.inputSchema }) } : {}),
    maxOutputBytes: input.maxOutputBytes ?? 32_768,
    timeoutMs: input.timeoutMs ?? 5_000,
    draftOnly: true as const,
    requiresHumanReviewForEffect: true as const,
  });
}

/**
 * AIP-04 Governed Commercial Tool / Skill Registry.
 *
 * Enforces execution-time authentication, role allowlist, non-demo policy, workspace isolation
 * (forbids caller-supplied workspace overrides), strict input key allowlists, execution timeouts,
 * output byte ceilings, and I-03 draft-only provenance on every tool call.
 */
export class CommercialToolRegistryService implements CommercialToolRegistry {
  private readonly tools = new Map<CommercialToolId, RegisteredCommercialTool>();

  constructor(
    registeredTools: readonly RegisteredCommercialTool[],
    private readonly clock: () => Date = () => new Date(),
    private readonly permissionEvaluator?: CommercialToolEffectivePermissionEvaluator,
  ) {
    for (const tool of registeredTools) {
      this.tools.set(tool.descriptor.toolId, tool);
    }
  }

  private authenticate(actor: AuthContext | null | undefined): AuthContext {
    if (!actor || !hasValidIdentity(actor.workspaceId) || !hasValidIdentity(actor.userId)) {
      throw new CommercialToolError('UNAUTHORIZED', 401, 'Authenticated context required');
    }
    if (actor.isDemo) {
      throw new CommercialToolError('FORBIDDEN', 403, 'Demo sessions are denied commercial tool execution');
    }
    return actor;
  }

  listAuthorizedTools(actor: AuthContext | null): readonly CommercialToolDescriptor[] {
    const auth = this.authenticate(actor);
    const visible: CommercialToolDescriptor[] = [];
    for (const tool of this.tools.values()) {
      if (tool.descriptor.allowedRoles.includes(auth.role)) {
        visible.push(tool.descriptor);
      }
    }
    return Object.freeze(visible.sort((a, b) => a.toolId.localeCompare(b.toolId)));
  }

  /** Wave 2: Pre-filters tools against dynamic EnterprisePermissionsAndWorkhubService denials before LLM discovery. */
  async listAuthorizedToolsAsync(actor: AuthContext | null): Promise<readonly CommercialToolDescriptor[]> {
    const roleScoped = this.listAuthorizedTools(actor);
    if (!actor || !this.permissionEvaluator || roleScoped.length === 0) return roleScoped;
    const effective = await this.permissionEvaluator(actor);
    return Object.freeze(
      roleScoped.filter((desc) => {
        const cap = desc.requiredCapability ?? DEFAULT_TOOL_CAPABILITY[desc.toolId];
        if (!cap) return true;
        return !effective.deniedCapabilities.includes(cap) && effective.effectiveCapabilities.includes(cap);
      }),
    );
  }

  async executeTool<TData = unknown>(
    actor: AuthContext | null,
    toolId: CommercialToolId,
    rawInput: unknown,
  ): Promise<CommercialToolExecutionResult<TData>> {
    const auth = this.authenticate(actor);
    const tool = this.tools.get(toolId);
    if (!tool) {
      throw new CommercialToolError('TOOL_NOT_FOUND', 404, `Unknown commercial tool: ${toolId}`);
    }
    if (!tool.descriptor.allowedRoles.includes(auth.role)) {
      throw new CommercialToolError('FORBIDDEN', 403, `Role ${auth.role} is not authorized for ${toolId}`);
    }
    const reqCap = tool.descriptor.requiredCapability ?? DEFAULT_TOOL_CAPABILITY[toolId];
    if (this.permissionEvaluator && reqCap) {
      const effective = await this.permissionEvaluator(auth);
      if (effective.deniedCapabilities.includes(reqCap) || !effective.effectiveCapabilities.includes(reqCap)) {
        throw new CommercialToolError(
          'FORBIDDEN',
          403,
          `Effective permission bundle denies capability ${reqCap} for tool ${toolId}`,
        );
      }
    }

    const inputObj = this.validateInput(rawInput, tool.allowedInputKeys);
    const outcome = await this.runWithTimeout(
      () => tool.execute(auth, inputObj),
      tool.descriptor.timeoutMs,
    );

    const serializedBytes = Buffer.byteLength(JSON.stringify(outcome.data ?? null), 'utf8');
    if (serializedBytes > tool.descriptor.maxOutputBytes) {
      throw new CommercialToolError(
        'OUTPUT_EXCEEDS_LIMIT',
        502,
        `Tool ${toolId} output exceeded ${tool.descriptor.maxOutputBytes} byte limit`,
      );
    }

    return Object.freeze({
      toolId: tool.descriptor.toolId,
      version: tool.descriptor.version,
      effectClass: tool.descriptor.effectClass,
      workspaceId: auth.workspaceId,
      actorUserId: auth.userId,
      executedAt: this.clock().toISOString(),
      provenance: Object.freeze({ ...outcome.provenance }),
      data: outcome.data as TData,
      draftOnly: true as const,
      autoSendForbidden: true as const,
      commercialStateMutated: false as const,
    });
  }

  private validateInput(raw: unknown, allowedKeys: ReadonlySet<string>): Record<string, unknown> {
    if (raw === undefined || raw === null) return {};
    if (typeof raw !== 'object' || Array.isArray(raw)) {
      throw new CommercialToolError('INPUT_INVALID', 400, 'Tool input must be a JSON object');
    }
    const obj = raw as Record<string, unknown>;
    const inspectNested = (val: unknown, depth: number): void => {
      if (depth > 4) throw new CommercialToolError('INPUT_INVALID', 400, 'Tool parameter nesting depth exceeded');
      if (typeof val === 'string') {
        if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(val)) {
          throw new CommercialToolError('INPUT_INVALID', 400, 'Disallowed control characters in tool parameter');
        }
        return;
      }
      if (Array.isArray(val)) {
        for (const item of val) inspectNested(item, depth + 1);
        return;
      }
      if (val && typeof val === 'object') {
        for (const k of Object.keys(val as Record<string, unknown>)) {
          if (FORBIDDEN_INPUT_KEYS.has(k) || k === '__proto__' || k === 'constructor' || k === 'prototype') {
            throw new CommercialToolError('INPUT_INVALID', 400, `Disallowed nested tool parameter: ${k}`);
          }
          inspectNested((val as Record<string, unknown>)[k], depth + 1);
        }
      }
    };
    for (const key of Object.keys(obj)) {
      if (FORBIDDEN_INPUT_KEYS.has(key) || !allowedKeys.has(key)) {
        throw new CommercialToolError('INPUT_INVALID', 400, `Disallowed or unknown tool parameter: ${key}`);
      }
      inspectNested(obj[key], 1);
    }
    return obj;
  }

  private async runWithTimeout<T>(fn: () => Promise<T>, timeoutMs: number): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        fn(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new CommercialToolError('EXECUTION_TIMEOUT', 504, `Tool timed out after ${timeoutMs}ms`)),
            timeoutMs,
          );
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
}
