import { randomUUID } from 'node:crypto';
import type {
  CrmCustomer,
  CrmCustomerDetail,
  CrmCustomerLeadLinkRecord,
  CrmDeal,
  CrmDealStageHistoryEntry,
  CrmDuplicateCandidate,
  CrmLeadExtension,
  CrmProductCatalogItem,
  CrmWorkspaceProfile,
} from '../../domain/crm/crm.types';
import { EDUCATION_STARTER_COURSES } from '../../domain/crm/education-profile';
import {
  NativeCrmError,
  type CreateCustomerStoreInput,
  type CreateDealStoreInput,
  type CrmLeadExtensionRecord,
  type CrmProductPriceRevision,
  type DuplicateCandidateQuery,
  type LinkCustomerLeadStoreInput,
  type ListDealsStoreQuery,
  type MoveDealStageStoreInput,
  type NativeCrmStore,
  type SaveWorkspaceProfileStoreInput,
  type UnlinkCustomerLeadStoreInput,
  type UpsertCatalogItemStoreInput,
  type UpsertLeadExtensionStoreInput,
} from '../../ports/native-crm';
import type { TransactionRunner } from '../postgres/migrator';
import { resolvePilotStoreMode, type PostgresService, type SqlExecutor } from '../postgres/postgres.service';
import { InMemoryNativeCrmStore } from './in-memory-native-crm.store';
import {
  appendCrmAudit,
  createCustomerTx,
  getCustomerDetailQuery,
  listCustomersQuery,
  queryDuplicateCandidates,
} from './pg-native-crm-customers';
import {
  createDealTx,
  getDealQuery,
  listDealStageHistoryQuery,
  listDealsQuery,
  listPipelineDealStageHistoryQuery,
  moveDealStageTx,
} from './pg-native-crm-deals';
import {
  getActiveLinkedCustomerQuery,
  linkCustomerLeadTx,
  unlinkCustomerLeadTx,
} from './pg-native-crm-links';
import {
  mapLeadExtension,
  mapLeadExtensionRecord,
  mapProductCatalog,
  mapWorkspaceProfile,
  type CrmLeadExtensionRow,
  type CrmProductCatalogRow,
  type CrmWorkspaceProfileRow,
} from './pg-native-crm.mappers';

/**
 * Durable PostgreSQL NativeCrmStore (Migration 045).
 * Parameterized SQL ($1, $2, ...), atomic audit_record writes (I-05), separate tables (I-01/I-02).
 */
export class PgNativeCrmStore implements NativeCrmStore {
  readonly supportsScopedCustomerList = true;
  readonly supportsScopedDealList = true;
  constructor(private readonly db: TransactionRunner & SqlExecutor) {}

  async getWorkspaceProfile(workspaceId: string): Promise<CrmWorkspaceProfile | null> {
    const res = await this.db.query<CrmWorkspaceProfileRow>(
      'SELECT * FROM crm_workspace_profile WHERE workspace_id = $1',
      [workspaceId],
    );
    return res.rows[0] ? mapWorkspaceProfile(res.rows[0]) : null;
  }

  async saveWorkspaceProfile(input: SaveWorkspaceProfileStoreInput): Promise<CrmWorkspaceProfile> {
    return this.db.withTransaction(async (tx) => {
      const existing = await tx.query<CrmWorkspaceProfileRow>(
        'SELECT * FROM crm_workspace_profile WHERE workspace_id = $1 FOR UPDATE',
        [input.workspaceId],
      );
      const existingRow = existing.rows[0];
      const starterKitKey = input.starterKitKey ?? existingRow?.starter_kit_key ?? input.profileKey;
      const configVersion = input.configVersion ?? existingRow?.config_version ?? 1;
      const layoutPreset = input.layoutPreset ?? existingRow?.layout_preset ?? 'standard_cockpit';
      const branchesEnabled = input.branchesEnabled ?? existingRow?.branches_enabled ?? false;
      const slaRottingDefaults = input.slaRottingDefaults ?? existingRow?.sla_rotting_defaults ?? {};
      const saved = await tx.query<CrmWorkspaceProfileRow>(
        `INSERT INTO crm_workspace_profile (
           workspace_id, profile_key, display_name, operating_mode, custom_fields, pipelines, updated_by,
           starter_kit_key, config_version, layout_preset, branches_enabled, sla_rotting_defaults
         ) VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7, $8, $9, $10, $11, $12::jsonb)
         ON CONFLICT (workspace_id) DO UPDATE SET
           profile_key = EXCLUDED.profile_key,
           display_name = EXCLUDED.display_name,
           operating_mode = EXCLUDED.operating_mode,
           custom_fields = EXCLUDED.custom_fields,
           pipelines = EXCLUDED.pipelines,
           updated_by = EXCLUDED.updated_by,
           starter_kit_key = EXCLUDED.starter_kit_key,
           config_version = EXCLUDED.config_version,
           layout_preset = EXCLUDED.layout_preset,
           branches_enabled = EXCLUDED.branches_enabled,
           sla_rotting_defaults = EXCLUDED.sla_rotting_defaults,
           updated_at = transaction_timestamp()
         RETURNING *`,
        [
          input.workspaceId,
          input.profileKey,
          input.displayName,
          input.operatingMode,
          JSON.stringify(input.customFields),
          JSON.stringify(input.pipelines),
          input.actorId,
          starterKitKey,
          configVersion,
          layoutPreset,
          branchesEnabled,
          JSON.stringify(slaRottingDefaults),
        ],
      );
      const profile = mapWorkspaceProfile(saved.rows[0]);
      await appendCrmAudit(tx, {
        entityType: 'crm-workspace-profile',
        entityId: input.workspaceId,
        workspaceId: input.workspaceId,
        actorId: input.actorId,
        eventType: existingRow ? 'crm.profile.updated' : 'crm.profile.created',
        previousValue: existingRow
          ? {
              operatingMode: existingRow.operating_mode,
              displayName: existingRow.display_name,
              configVersion: existingRow.config_version ?? 1,
            }
          : undefined,
        newValue: {
          profileKey: profile.profileKey,
          starterKitKey: profile.starterKitKey,
          configVersion: profile.configVersion,
          layoutPreset: profile.layoutPreset,
          branchesEnabled: profile.branchesEnabled,
          operatingMode: profile.operatingMode,
          displayName: profile.displayName,
          customFieldCount: profile.customFields.length,
          pipelineCount: profile.pipelines.length,
        },
        reason: input.changeSummary ?? null,
      });
      return profile;
    });
  }

  async listCatalog(workspaceId: string): Promise<readonly CrmProductCatalogItem[]> {
    const res = await this.db.query<CrmProductCatalogRow>(
      'SELECT * FROM crm_product_catalog WHERE workspace_id = $1 ORDER BY active DESC, code ASC',
      [workspaceId],
    );
    return res.rows.map(mapProductCatalog);
  }

  async getCatalogItem(workspaceId: string, productId: string): Promise<CrmProductCatalogItem | null> {
    const res = await this.db.query<CrmProductCatalogRow>(
      'SELECT * FROM crm_product_catalog WHERE workspace_id = $1 AND id = $2::uuid',
      [workspaceId, productId],
    );
    return res.rows[0] ? mapProductCatalog(res.rows[0]) : null;
  }

  async upsertCatalogItem(input: UpsertCatalogItemStoreInput): Promise<CrmProductCatalogItem> {
    return this.db.withTransaction(async (tx) => {
      const existing = await tx.query<CrmProductCatalogRow>(
        'SELECT * FROM crm_product_catalog WHERE workspace_id = $1 AND code = $2 FOR UPDATE',
        [input.workspaceId, input.code],
      );
      const saved = await tx.query<CrmProductCatalogRow>(
        `INSERT INTO crm_product_catalog (
           id, workspace_id, code, name, category, price_minor, currency, duration_label, active, created_by
         ) VALUES ($1::uuid, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         ON CONFLICT (workspace_id, code) DO UPDATE SET
           name = EXCLUDED.name,
           category = EXCLUDED.category,
           price_minor = EXCLUDED.price_minor,
           currency = EXCLUDED.currency,
           duration_label = EXCLUDED.duration_label,
           active = EXCLUDED.active,
           updated_at = transaction_timestamp()
         RETURNING *`,
        [
          randomUUID(), input.workspaceId, input.code, input.name, input.category,
          input.priceMinor, input.currency, input.durationLabel, input.active, input.actorId,
        ],
      );
      const item = mapProductCatalog(saved.rows[0]);
      // Serialize price revision history under locked product row (handles concurrent same-code first inserts).
      await tx.query('SELECT id FROM crm_product_catalog WHERE workspace_id = $1 AND id = $2::uuid FOR UPDATE', [input.workspaceId, item.id]);
      const latestRev = await tx.query<{ price_minor: string | number; currency: string; max_rev: number; total_rows: number }>(
        `SELECT latest.price_minor, latest.currency, agg.max_rev, agg.total_rows
           FROM (
             SELECT COALESCE(MAX(revision_no), 0)::int AS max_rev, COUNT(*)::int AS total_rows
               FROM crm_product_price_revision
              WHERE workspace_id = $1 AND product_id = $2::uuid
           ) agg
           LEFT JOIN LATERAL (
             SELECT price_minor, currency
               FROM crm_product_price_revision
              WHERE workspace_id = $1 AND product_id = $2::uuid
              ORDER BY (revision_no IS NULL) ASC, revision_no DESC NULLS LAST, effective_from DESC, id DESC
              LIMIT 1
           ) latest ON true`,
        [input.workspaceId, item.id],
      );
      const revState = latestRev.rows[0];
      const hasPrior = Number(revState?.total_rows ?? 0) > 0;
      const priceChanged = !hasPrior || Number(revState?.price_minor) !== item.priceMinor || revState?.currency !== item.currency;
      if (priceChanged) {
        const nextRevNo = Math.max(Number(revState?.max_rev ?? 0), Number(revState?.total_rows ?? 0)) + 1;
        await tx.query(
          `INSERT INTO crm_product_price_revision (id, workspace_id, product_id, price_minor, currency, revision_no, created_by)
           VALUES ($1::uuid, $2, $3::uuid, $4, $5, $6, $7)`,
          [randomUUID(), input.workspaceId, item.id, item.priceMinor, item.currency, nextRevNo, input.actorId],
        );
      }
      await appendCrmAudit(tx, {
        entityType: 'crm-product-catalog',
        entityId: item.id,
        workspaceId: input.workspaceId,
        actorId: input.actorId,
        eventType: existing.rows[0] ? 'crm.catalog.updated' : 'crm.catalog.created',
        previousValue: existing.rows[0]
          ? { code: existing.rows[0].code, priceMinor: Number(existing.rows[0].price_minor), active: existing.rows[0].active }
          : undefined,
        newValue: { code: item.code, name: item.name, priceMinor: item.priceMinor, currency: item.currency, active: item.active },
      });
      return item;
    });
  }

  async listCatalogPriceHistory(workspaceId: string, productId: string): Promise<readonly CrmProductPriceRevision[]> {
    const res = await this.db.query<any>(
      `SELECT id, product_id, price_minor, currency, revision_no, effective_from, created_by, created_at
         FROM crm_product_price_revision
        WHERE workspace_id = $1 AND product_id = $2::uuid
        ORDER BY (revision_no IS NULL) DESC, revision_no ASC NULLS FIRST, effective_from ASC, id ASC`,
      [workspaceId, productId],
    );
    return res.rows.map((row) => ({
      id: row.id,
      productId: row.product_id,
      priceMinor: Number(row.price_minor),
      currency: row.currency,
      revisionNo: row.revision_no === null || row.revision_no === undefined ? null : Number(row.revision_no),
      effectiveFrom: new Date(row.effective_from).toISOString(),
      createdBy: row.created_by,
      createdAt: new Date(row.created_at).toISOString(),
    }));
  }

  async seedEducationCatalog(workspaceId: string, actorId: string): Promise<readonly CrmProductCatalogItem[]> {
    return this.db.withTransaction(async (tx) => {
      const seeded: CrmProductCatalogItem[] = [];
      for (const course of EDUCATION_STARTER_COURSES) {
        const saved = await tx.query<CrmProductCatalogRow>(
          `INSERT INTO crm_product_catalog (
             id, workspace_id, code, name, category, price_minor, currency, duration_label, active, created_by
           ) VALUES ($1::uuid, $2, $3, $4, $5, $6, $7, $8, $9, $10)
           ON CONFLICT (workspace_id, code) DO UPDATE SET
             updated_at = crm_product_catalog.updated_at
           RETURNING *`,
          [
            randomUUID(), workspaceId, course.code, course.name, course.category,
            course.priceMinor, course.currency, course.durationLabel, course.active, actorId,
          ],
        );
        const item = mapProductCatalog(saved.rows[0]);
        await tx.query('SELECT id FROM crm_product_catalog WHERE workspace_id = $1 AND id = $2::uuid FOR UPDATE', [workspaceId, item.id]);
        const existingRev = await tx.query<{ cnt: number }>(
          'SELECT COUNT(*)::int AS cnt FROM crm_product_price_revision WHERE workspace_id = $1 AND product_id = $2::uuid',
          [workspaceId, item.id],
        );
        if (Number(existingRev.rows[0]?.cnt ?? 0) === 0) {
          await tx.query(
            `INSERT INTO crm_product_price_revision (id, workspace_id, product_id, price_minor, currency, revision_no, created_by)
             VALUES ($1::uuid, $2, $3::uuid, $4, $5, 1, $6)`,
            [randomUUID(), workspaceId, item.id, item.priceMinor, item.currency, actorId],
          );
        }
        seeded.push(item);
      }
      await appendCrmAudit(tx, {
        entityType: 'crm-product-catalog',
        entityId: workspaceId,
        workspaceId,
        actorId,
        eventType: 'crm.catalog.education_seeded',
        newValue: { codes: seeded.map((item) => item.code) },
      });
      return seeded;
    });
  }

  async upsertLeadExtension(input: UpsertLeadExtensionStoreInput): Promise<CrmLeadExtension> {
    return this.db.withTransaction(async (tx) => {
      const saved = await tx.query<CrmLeadExtensionRow>(
        `INSERT INTO crm_lead_extension (
           workspace_id, lead_id, intake_mode, source_channel, conversation_id, connection_id,
           phone_normalized, phone_masked, email_normalized, email_masked,
           custom_field_values, is_synthetic, created_by, branch_id
         ) VALUES ($1, $2::uuid, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, $12, $13, $14::uuid)
         ON CONFLICT (workspace_id, lead_id) DO UPDATE SET
           intake_mode = EXCLUDED.intake_mode,
           source_channel = EXCLUDED.source_channel,
           conversation_id = COALESCE(EXCLUDED.conversation_id, crm_lead_extension.conversation_id),
           connection_id = COALESCE(EXCLUDED.connection_id, crm_lead_extension.connection_id),
           phone_normalized = COALESCE(EXCLUDED.phone_normalized, crm_lead_extension.phone_normalized),
           phone_masked = COALESCE(EXCLUDED.phone_masked, crm_lead_extension.phone_masked),
           email_normalized = COALESCE(EXCLUDED.email_normalized, crm_lead_extension.email_normalized),
           email_masked = COALESCE(EXCLUDED.email_masked, crm_lead_extension.email_masked),
           custom_field_values = crm_lead_extension.custom_field_values || EXCLUDED.custom_field_values,
           branch_id = COALESCE(EXCLUDED.branch_id, crm_lead_extension.branch_id),
           updated_at = transaction_timestamp()
         RETURNING *`,
        [
          input.workspaceId, input.leadId, input.intakeMode, input.sourceChannel,
          input.conversationId, input.connectionId, input.phoneNormalized, input.phoneMasked,
          input.emailNormalized, input.emailMasked, JSON.stringify(input.customFieldValues),
          input.isSynthetic, input.actorId, input.branchId ?? null,
        ],
      );
      const ext = mapLeadExtension(saved.rows[0]);
      await appendCrmAudit(tx, {
        entityType: 'crm-lead-extension',
        entityId: input.leadId,
        workspaceId: input.workspaceId,
        actorId: input.actorId,
        eventType: 'crm.lead_extension.upserted',
        newValue: {
          leadId: ext.leadId,
          intakeMode: ext.intakeMode,
          sourceChannel: ext.sourceChannel,
          phoneMasked: ext.phoneMasked,
          emailMasked: ext.emailMasked,
          isSynthetic: ext.isSynthetic,
        },
      });
      return ext;
    });
  }

  async getLeadExtensionRecord(workspaceId: string, leadId: string): Promise<CrmLeadExtensionRecord | null> {
    const res = await this.db.query<CrmLeadExtensionRow>(
      'SELECT * FROM crm_lead_extension WHERE workspace_id = $1 AND lead_id = $2::uuid',
      [workspaceId, leadId],
    );
    return res.rows[0] ? mapLeadExtensionRecord(res.rows[0]) : null;
  }

  findDuplicateCandidates(workspaceId: string, query: DuplicateCandidateQuery): Promise<readonly CrmDuplicateCandidate[]> {
    return queryDuplicateCandidates(this.db, workspaceId, query);
  }
  listCustomers(workspaceId: string, options?: { readonly search?: string; readonly limit?: number; readonly authorizedSalesUserId?: string }): Promise<readonly CrmCustomer[]> {
    return listCustomersQuery(this.db, workspaceId, options);
  }
  createCustomer(input: CreateCustomerStoreInput): Promise<CrmCustomerDetail> {
    return createCustomerTx(this.db, input);
  }
  getCustomerDetail(workspaceId: string, customerId: string): Promise<CrmCustomerDetail | null> {
    return getCustomerDetailQuery(this.db, workspaceId, customerId);
  }
  linkCustomerLead(input: LinkCustomerLeadStoreInput): Promise<CrmCustomerLeadLinkRecord> {
    return linkCustomerLeadTx(this.db, input);
  }
  unlinkCustomerLead(input: UnlinkCustomerLeadStoreInput): Promise<CrmCustomerLeadLinkRecord> {
    return unlinkCustomerLeadTx(this.db, input);
  }
  getActiveLinkedCustomerForLead(workspaceId: string, leadId: string): Promise<{ readonly customer: CrmCustomer; readonly link: CrmCustomerLeadLinkRecord } | null> {
    return getActiveLinkedCustomerQuery(this.db, workspaceId, leadId);
  }
  listDeals(workspaceId: string, query: ListDealsStoreQuery = {}): Promise<readonly CrmDeal[]> {
    return listDealsQuery(this.db, workspaceId, query);
  }
  getDeal(workspaceId: string, dealId: string): Promise<CrmDeal | null> {
    return getDealQuery(this.db, workspaceId, dealId);
  }
  createDeal(input: CreateDealStoreInput): Promise<CrmDeal> {
    return createDealTx(this.db, input);
  }
  moveDealStage(input: MoveDealStageStoreInput): Promise<{ readonly deal: CrmDeal; readonly historyEntry: CrmDealStageHistoryEntry }> {
    return moveDealStageTx(this.db, input);
  }
  listDealStageHistory(workspaceId: string, dealId: string): Promise<readonly CrmDealStageHistoryEntry[]> {
    return listDealStageHistoryQuery(this.db, workspaceId, dealId);
  }
  listAllDealStageHistoryForPipeline(
    workspaceId: string,
    pipelineId: string,
  ): Promise<readonly CrmDealStageHistoryEntry[]> {
    return listPipelineDealStageHistoryQuery(this.db, workspaceId, pipelineId);
  }

  async findCommittedCsvBatch(workspaceId: string, idempotencyKey: string): Promise<Record<string, unknown> | null> {
    const res = await this.db.query<{ readonly result_json: Record<string, unknown> }>(
      `SELECT result_json FROM crm_import_batch WHERE workspace_id = $1 AND idempotency_key = $2 LIMIT 1`,
      [workspaceId, idempotencyKey],
    );
    return res.rows[0]?.result_json ?? null;
  }

  async saveCommittedCsvBatch(input: {
    readonly workspaceId: string;
    readonly idempotencyKey: string;
    readonly fileSha256: string;
    readonly intakeKind: string;
    readonly sourceChannel: string;
    readonly actorUserId: string;
    readonly result: Record<string, unknown>;
  }): Promise<void> {
    const r = input.result;
    await this.db.query(
      `INSERT INTO crm_import_batch
         (workspace_id, idempotency_key, file_sha256, intake_kind, source_channel,
          total_rows, imported_count, skipped_count, conflict_count, failed_count,
          status, result_json, actor_user_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb, $13)
       ON CONFLICT (workspace_id, idempotency_key) DO NOTHING`,
      [
        input.workspaceId,
        input.idempotencyKey,
        input.fileSha256,
        input.intakeKind,
        input.sourceChannel,
        Number(r.totalRows ?? 0),
        Number(r.importedCount ?? 0),
        Number(r.skippedDuplicateCount ?? 0),
        Number(r.conflictCount ?? 0),
        Number(r.failedCount ?? 0),
        Number(r.failedCount ?? 0) > 0 ? 'partial_failed' : 'committed',
        JSON.stringify(input.result),
        input.actorUserId,
      ],
    );
  }
}

function requiresDurableCrmStore(env: NodeJS.ProcessEnv): { readonly required: boolean; readonly label: string } {
  const deployment = (env.DEPLOYMENT_MODE ?? env.APP_MODE ?? env.NODE_ENV ?? 'local').trim().toLowerCase();
  const durableDeployment = ['pilot', 'staging', 'stage', 'production', 'prod'].includes(deployment);
  return { required: durableDeployment, label: deployment || 'unknown' };
}

/** Fail-closed factory: PostgreSQL in durable modes; InMemory only in local/test/sandbox. */
export function createNativeCrmStore(
  db: PostgresService,
  env: NodeJS.ProcessEnv = process.env,
): NativeCrmStore {
  if (resolvePilotStoreMode(env) === 'postgres') {
    return new PgNativeCrmStore(db);
  }
  const check = requiresDurableCrmStore(env);
  if (check.required) {
    throw new NativeCrmError(
      'CRM_STORAGE_UNAVAILABLE',
      503,
      `Durable PostgreSQL CRM store is required in ${check.label} mode`,
    );
  }
  return new InMemoryNativeCrmStore();
}
