import { randomUUID } from 'node:crypto';
import type {
  CrmBranch,
  CrmCockpitLayoutPreset,
  CrmConfigImpactPreview,
  CrmCustomFieldDefinition,
  CrmDealStageHistoryEntry,
  CrmOperatingMode,
  CrmPipelineDefinition,
  CrmSlaRottingDefaults,
  CrmSmartView,
  CrmSmartViewDisplayPrefs,
  CrmSmartViewEntityKind,
  CrmSmartViewFilters,
  CrmSmartViewScope,
  CrmWorkspaceConfigVersionRecord,
} from '../../domain/crm/crm.types';
import type {
  AppendConfigVersionStoreInput,
  CreateSmartViewStoreInput,
  CrmOperationsStore,
  RecordDistributionProposalIntentInput,
  UpsertBranchStoreInput,
} from '../../ports/crm-operations';
import { NativeCrmError, type NativeCrmStore } from '../../ports/native-crm';
import type { TransactionRunner } from '../postgres/migrator';
import {
  resolvePilotStoreMode,
  type PostgresService,
  type SqlExecutor,
} from '../postgres/postgres.service';
import { InMemoryCrmOperationsStore } from './in-memory-crm-operations.store';
import { appendCrmAudit } from './pg-native-crm-customers';
import { listPipelineDealStageHistoryQuery } from './pg-native-crm-deals';
import { toIso } from './pg-native-crm.mappers';

interface ConfigVersionRow {
  id: string;
  workspace_id: string;
  version: number;
  starter_kit_key: string;
  display_name: string;
  operating_mode: CrmOperatingMode;
  custom_fields: CrmCustomFieldDefinition[];
  pipelines: CrmPipelineDefinition[];
  layout_preset: CrmCockpitLayoutPreset;
  branches_enabled: boolean;
  sla_rotting_defaults: CrmSlaRottingDefaults;
  change_summary: string | null;
  impact_preview: CrmConfigImpactPreview | Record<string, unknown>;
  published_by: string;
  published_at: Date | string;
}

interface BranchRow {
  id: string;
  workspace_id: string;
  code: string;
  name: string;
  timezone: string;
  active: boolean;
  created_by: string;
  created_at: Date | string;
  updated_at: Date | string;
}

interface SmartViewRow {
  id: string;
  workspace_id: string;
  owner_user_id: string | null;
  scope: CrmSmartViewScope;
  entity_kind: CrmSmartViewEntityKind;
  name: string;
  filters: CrmSmartViewFilters;
  display_prefs: CrmSmartViewDisplayPrefs;
  is_pinned: boolean;
  created_by: string;
  created_at: Date | string;
  updated_at: Date | string;
}

function mapConfigVersion(row: ConfigVersionRow): CrmWorkspaceConfigVersionRecord {
  return Object.freeze({
    id: row.id,
    workspaceId: row.workspace_id,
    version: Number(row.version),
    starterKitKey: row.starter_kit_key,
    displayName: row.display_name,
    operatingMode: row.operating_mode,
    customFields: Array.isArray(row.custom_fields) ? row.custom_fields : [],
    pipelines: Array.isArray(row.pipelines) ? row.pipelines : [],
    layoutPreset: row.layout_preset,
    branchesEnabled: Boolean(row.branches_enabled),
    slaRottingDefaults: row.sla_rotting_defaults ?? {},
    changeSummary: row.change_summary,
    impactPreview: row.impact_preview ?? {},
    publishedBy: row.published_by,
    publishedAt: toIso(row.published_at),
  });
}

function mapBranch(row: BranchRow): CrmBranch {
  return Object.freeze({
    id: row.id,
    workspaceId: row.workspace_id,
    code: row.code,
    name: row.name,
    timezone: row.timezone,
    active: Boolean(row.active),
    createdBy: row.created_by,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  });
}

function mapSmartView(row: SmartViewRow): CrmSmartView {
  return Object.freeze({
    id: row.id,
    workspaceId: row.workspace_id,
    ownerUserId: row.owner_user_id,
    scope: row.scope,
    entityKind: row.entity_kind,
    name: row.name,
    filters: row.filters ?? {},
    displayPrefs: row.display_prefs ?? {},
    isPinned: Boolean(row.is_pinned),
    createdBy: row.created_by,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  });
}

/**
 * Durable PostgreSQL CrmOperationsStore (Migration 052).
 * Enforces append-only config versions (I-05), workspace-scoped branches,
 * personal vs shared Smart View RBAC, and pipeline history queries for 4-perspective reports.
 */
export class PgCrmOperationsStore implements CrmOperationsStore {
  constructor(private readonly db: TransactionRunner & SqlExecutor) {}

  async appendConfigVersionSnapshot(
    input: AppendConfigVersionStoreInput,
  ): Promise<CrmWorkspaceConfigVersionRecord> {
    return this.db.withTransaction(async (tx) => {
      const res = await tx.query<ConfigVersionRow>(
        `INSERT INTO crm_workspace_config_version (
           id, workspace_id, version, starter_kit_key, display_name, operating_mode,
           custom_fields, pipelines, layout_preset, branches_enabled, sla_rotting_defaults,
           change_summary, impact_preview, published_by
         ) VALUES (
           $1::uuid, $2, $3, $4, $5, $6,
           $7::jsonb, $8::jsonb, $9, $10, $11::jsonb,
           $12, $13::jsonb, $14
         )
         RETURNING *`,
        [
          randomUUID(),
          input.workspaceId,
          input.version,
          input.starterKitKey,
          input.displayName,
          input.operatingMode,
          JSON.stringify(input.customFields),
          JSON.stringify(input.pipelines),
          input.layoutPreset,
          input.branchesEnabled,
          JSON.stringify(input.slaRottingDefaults),
          input.changeSummary,
          JSON.stringify(input.impactPreview),
          input.publishedBy,
        ],
      );
      const record = mapConfigVersion(res.rows[0]);
      await appendCrmAudit(tx, {
        entityType: 'crm-workspace-config-version',
        entityId: record.id,
        workspaceId: input.workspaceId,
        actorId: input.publishedBy,
        eventType: 'crm.profile.version_published',
        newValue: {
          version: record.version,
          starterKitKey: record.starterKitKey,
          layoutPreset: record.layoutPreset,
          branchesEnabled: record.branchesEnabled,
          pipelineCount: record.pipelines.length,
          customFieldCount: record.customFields.length,
        },
        reason: input.changeSummary,
      });
      return record;
    });
  }

  async listConfigVersions(workspaceId: string): Promise<readonly CrmWorkspaceConfigVersionRecord[]> {
    const res = await this.db.query<ConfigVersionRow>(
      `SELECT * FROM crm_workspace_config_version
        WHERE workspace_id = $1
        ORDER BY version DESC, published_at DESC`,
      [workspaceId],
    );
    return res.rows.map(mapConfigVersion);
  }

  async listBranches(workspaceId: string): Promise<readonly CrmBranch[]> {
    const res = await this.db.query<BranchRow>(
      `SELECT * FROM crm_branch
        WHERE workspace_id = $1
        ORDER BY active DESC, code ASC`,
      [workspaceId],
    );
    return res.rows.map(mapBranch);
  }

  async getBranch(workspaceId: string, branchId: string): Promise<CrmBranch | null> {
    const res = await this.db.query<BranchRow>(
      'SELECT * FROM crm_branch WHERE workspace_id = $1 AND id = $2::uuid',
      [workspaceId, branchId],
    );
    return res.rows[0] ? mapBranch(res.rows[0]) : null;
  }

  async upsertBranch(input: UpsertBranchStoreInput): Promise<CrmBranch> {
    return this.db.withTransaction(async (tx) => {
      const existing = await tx.query<BranchRow>(
        'SELECT * FROM crm_branch WHERE workspace_id = $1 AND code = $2 FOR UPDATE',
        [input.workspaceId, input.code],
      );
      const saved = await tx.query<BranchRow>(
        `INSERT INTO crm_branch (id, workspace_id, code, name, timezone, active, created_by)
         VALUES ($1::uuid, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (workspace_id, code) DO UPDATE SET
           name = EXCLUDED.name,
           timezone = EXCLUDED.timezone,
           active = EXCLUDED.active,
           updated_at = transaction_timestamp()
         RETURNING *`,
        [randomUUID(), input.workspaceId, input.code, input.name, input.timezone, input.active, input.actorId],
      );
      const branch = mapBranch(saved.rows[0]);
      await appendCrmAudit(tx, {
        entityType: 'crm-branch',
        entityId: branch.id,
        workspaceId: input.workspaceId,
        actorId: input.actorId,
        eventType: existing.rows[0] ? 'crm.branch.updated' : 'crm.branch.created',
        previousValue: existing.rows[0]
          ? { code: existing.rows[0].code, name: existing.rows[0].name, active: existing.rows[0].active }
          : undefined,
        newValue: {
          code: branch.code,
          name: branch.name,
          timezone: branch.timezone,
          active: branch.active,
        },
      });
      return branch;
    });
  }

  async listSmartViews(
    workspaceId: string,
    userId: string,
    entityKind?: CrmSmartViewEntityKind,
  ): Promise<readonly CrmSmartView[]> {
    const res = await this.db.query<SmartViewRow>(
      `SELECT * FROM crm_smart_view
        WHERE workspace_id = $1
          AND (scope = 'workspace' OR (scope = 'personal' AND owner_user_id = $2))
          AND ($3::text IS NULL OR entity_kind = $3)
        ORDER BY is_pinned DESC, scope ASC, updated_at DESC, id ASC`,
      [workspaceId, userId, entityKind ?? null],
    );
    return res.rows.map(mapSmartView);
  }

  async createSmartView(input: CreateSmartViewStoreInput): Promise<CrmSmartView> {
    return this.db.withTransaction(async (tx) => {
      const ownerUserId = input.scope === 'workspace' ? null : input.ownerUserId;
      const res = await tx.query<SmartViewRow>(
        `INSERT INTO crm_smart_view (
           id, workspace_id, owner_user_id, scope, entity_kind, name,
           filters, display_prefs, is_pinned, created_by
         ) VALUES ($1::uuid, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9, $10)
         RETURNING *`,
        [
          randomUUID(),
          input.workspaceId,
          ownerUserId,
          input.scope,
          input.entityKind,
          input.name,
          JSON.stringify(input.filters),
          JSON.stringify(input.displayPrefs),
          input.isPinned,
          input.actorId,
        ],
      );
      const view = mapSmartView(res.rows[0]);
      await appendCrmAudit(tx, {
        entityType: 'crm-smart-view',
        entityId: view.id,
        workspaceId: input.workspaceId,
        actorId: input.actorId,
        eventType: 'crm.smart_view.created',
        newValue: {
          viewId: view.id,
          scope: view.scope,
          entityKind: view.entityKind,
          name: view.name,
          isPinned: view.isPinned,
        },
      });
      return view;
    });
  }

  async deleteSmartView(
    workspaceId: string,
    viewId: string,
    actorId: string,
    canManageShared: boolean,
  ): Promise<{ readonly deleted: true; readonly viewId: string }> {
    return this.db.withTransaction(async (tx) => {
      const existingRes = await tx.query<SmartViewRow>(
        'SELECT * FROM crm_smart_view WHERE workspace_id = $1 AND id = $2::uuid FOR UPDATE',
        [workspaceId, viewId],
      );
      const row = existingRes.rows[0];
      if (!row) {
        throw new NativeCrmError('SMART_VIEW_NOT_FOUND', 404, 'Smart view not found');
      }
      if (row.scope === 'workspace' && !canManageShared) {
        throw new NativeCrmError('FORBIDDEN', 403, 'Only admins or managers can delete workspace smart views');
      }
      if (row.scope === 'personal' && row.owner_user_id !== actorId) {
        throw new NativeCrmError('FORBIDDEN', 403, 'Cannot delete another user personal smart view');
      }
      await tx.query('DELETE FROM crm_smart_view WHERE workspace_id = $1 AND id = $2::uuid', [
        workspaceId,
        viewId,
      ]);
      await appendCrmAudit(tx, {
        entityType: 'crm-smart-view',
        entityId: viewId,
        workspaceId,
        actorId,
        eventType: 'crm.smart_view.deleted',
        previousValue: { scope: row.scope, entityKind: row.entity_kind, name: row.name },
        newValue: { deleted: true, viewId },
      });
      return Object.freeze({ deleted: true, viewId });
    });
  }

  listPipelineHistory(
    workspaceId: string,
    pipelineId: string,
  ): Promise<readonly CrmDealStageHistoryEntry[]> {
    return listPipelineDealStageHistoryQuery(this.db, workspaceId, pipelineId);
  }

  async recordDistributionProposalIntent(input: RecordDistributionProposalIntentInput): Promise<void> {
    await this.db.withTransaction(async (tx) => {
      await appendCrmAudit(tx, {
        entityType: 'crm-distribution-proposal',
        entityId: input.leadId,
        workspaceId: input.workspaceId,
        actorId: input.actorId,
        eventType: 'crm.bulk.distribution_proposal_requested',
        newValue: {
          leadId: input.leadId,
          targetOwnerUserId: input.targetOwnerUserId,
          responsibilityChanged: false,
        },
        reason: input.note,
      });
    });
  }
}

function requiresDurableCrmStore(env: NodeJS.ProcessEnv): { readonly required: boolean; readonly label: string } {
  const deployment = (env.DEPLOYMENT_MODE ?? env.APP_MODE ?? env.NODE_ENV ?? 'local').trim().toLowerCase();
  const durableDeployment = ['pilot', 'staging', 'stage', 'production', 'prod'].includes(deployment);
  return { required: durableDeployment, label: deployment || 'unknown' };
}

/** Fail-closed factory: PostgreSQL in durable modes; InMemory only in local/test/sandbox. */
export function createCrmOperationsStore(
  db: PostgresService,
  nativeStore: NativeCrmStore,
  env: NodeJS.ProcessEnv = process.env,
): CrmOperationsStore {
  if (resolvePilotStoreMode(env) === 'postgres') {
    return new PgCrmOperationsStore(db);
  }
  const check = requiresDurableCrmStore(env);
  if (check.required) {
    throw new NativeCrmError(
      'CRM_STORAGE_UNAVAILABLE',
      503,
      `Durable PostgreSQL CRM operations store is required in ${check.label} mode`,
    );
  }
  return new InMemoryCrmOperationsStore(nativeStore);
}
