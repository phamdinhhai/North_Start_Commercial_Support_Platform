import { randomUUID } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import { WorkflowAutomationError } from '../../ports/workflow-automation';
import {
  validateAutomationDraft,
  type AutomationDraftStoreLike,
  type SavedAutomationDraftRecord,
} from '../../ports/automation-draft-store';
import { PostgresService } from '../postgres/postgres.service';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

function mapDraftRow(r: Record<string, unknown>): SavedAutomationDraftRecord {
  const spec = (r.spec_json && typeof r.spec_json === 'object' ? r.spec_json : {}) as Record<string, unknown>;
  const status = String(r.status);
  const activationState = status === 'active' ? 'ACTIVATED' : status === 'paused' ? 'PAUSED' : 'DRAFT_INACTIVE';
  return Object.freeze({
    draftId: String(r.id),
    workspaceId: String(r.workspace_id),
    version: Number(r.version),
    activated: status === 'active',
    activationState,
    activatedBy: typeof r.activated_by === 'string' ? r.activated_by : null,
    activatedAt: typeof spec.activatedAt === 'string' ? spec.activatedAt : null,
    activationReceiptId: typeof spec.activationReceiptId === 'string' ? spec.activationReceiptId : null,
    requiresExplicitActivation: true as const,
    matchedRuleKey: String(spec.matchedRuleKey ?? 'UNASSIGNED_LEAD_ALERT') as SavedAutomationDraftRecord['matchedRuleKey'],
    displayName: String(r.name),
    thresholdMinutes: Number(spec.thresholdMinutes ?? 15),
    severity: String(spec.severity ?? 'warning') as SavedAutomationDraftRecord['severity'],
    prompt: String(r.prompt_text),
    triggerSummary: String(spec.triggerSummary ?? ''),
    createdBy: String(r.created_by),
    createdAt: new Date(String(r.created_at)).toISOString(),
  });
}

/**
 * W08-05 Durable PostgreSQL Natural-Language Automation Draft Store (migration 094).
 * Replaces process-memory `Map` so drafts and activation states survive full restart.
 */
export class PgAutomationDraftStore implements AutomationDraftStoreLike {
  constructor(private readonly db: PostgresService) {}

  async save(actor: AuthContext, body: unknown, nowIso: string): Promise<SavedAutomationDraftRecord> {
    const parsed = validateAutomationDraft(actor, body);
    if (parsed.permissionErrors.length > 0) {
      throw new WorkflowAutomationError('FORBIDDEN', 403, parsed.permissionErrors[0]);
    }
    if (parsed.schemaErrors.length > 0 || !parsed.matchedRuleKey || parsed.thresholdMinutes === null || !parsed.severity) {
      throw new WorkflowAutomationError('INPUT_INVALID', 400, parsed.schemaErrors[0] ?? 'Invalid draft payload');
    }
    const prev = await this.db.query<{ max_ver: number | null }>(
      `SELECT MAX(version)::int AS max_ver FROM workflow_automation_draft
        WHERE workspace_id = $1 AND spec_json->>'matchedRuleKey' = $2`,
      [actor.workspaceId, parsed.matchedRuleKey],
    );
    const nextVersion = (prev.rows[0]?.max_ver ?? 0) + 1;
    const id = randomUUID();
    const specJson = {
      matchedRuleKey: parsed.matchedRuleKey,
      thresholdMinutes: parsed.thresholdMinutes,
      severity: parsed.severity,
      triggerSummary: parsed.triggerSummary,
      activatedAt: null,
      activationReceiptId: null,
    };
    const inserted = await this.db.query<Record<string, unknown>>(
      `INSERT INTO workflow_automation_draft (
         id, workspace_id, version, status, prompt_text, name, spec_json, validation_json, created_by, created_at, updated_at
       ) VALUES ($1::uuid, $2, $3, 'draft', $4, $5, $6::jsonb, $7::jsonb, $8, $9::timestamptz, $9::timestamptz)
       RETURNING *`,
      [
        id, actor.workspaceId, nextVersion, parsed.prompt, parsed.displayName,
        JSON.stringify(specJson), JSON.stringify({ schemaErrors: [], permissionErrors: [] }),
        actor.userId, nowIso,
      ],
    );
    return mapDraftRow(inserted.rows[0]!);
  }

  async list(workspaceId: string): Promise<readonly SavedAutomationDraftRecord[]> {
    const res = await this.db.query<Record<string, unknown>>(
      `SELECT * FROM workflow_automation_draft WHERE workspace_id = $1 ORDER BY updated_at DESC, id DESC LIMIT 100`,
      [workspaceId],
    );
    return Object.freeze(res.rows.map(mapDraftRow));
  }

  async find(workspaceId: string, draftId: string): Promise<SavedAutomationDraftRecord | null> {
    if (!UUID_RE.test(draftId)) return null;
    const res = await this.db.query<Record<string, unknown>>(
      `SELECT * FROM workflow_automation_draft WHERE workspace_id = $1 AND id = $2::uuid LIMIT 1`,
      [workspaceId, draftId],
    );
    return res.rows[0] ? mapDraftRow(res.rows[0]) : null;
  }

  async updateActivation(
    workspaceId: string,
    draftId: string,
    patch: { readonly activated: boolean; readonly activationState: 'ACTIVATED' | 'PAUSED'; readonly actorId: string; readonly atIso: string; readonly receiptId: string },
  ): Promise<SavedAutomationDraftRecord | null> {
    if (!UUID_RE.test(draftId)) return null;
    const nextStatus = patch.activated ? 'active' : 'paused';
    const res = await this.db.query<Record<string, unknown>>(
      `UPDATE workflow_automation_draft
          SET status = $3,
              activated_by = $4,
              spec_json = spec_json || jsonb_build_object('activatedAt', $5::text, 'activationReceiptId', $6::text),
              updated_at = $5::timestamptz
        WHERE workspace_id = $1 AND id = $2::uuid
       RETURNING *`,
      [workspaceId, draftId, nextStatus, patch.actorId, patch.atIso, patch.receiptId],
    );
    return res.rows[0] ? mapDraftRow(res.rows[0]) : null;
  }
}
