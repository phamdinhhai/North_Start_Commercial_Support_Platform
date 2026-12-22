import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { NestFactory } from '@nestjs/core';
import { assertSyncWorkerAllowed } from '../infra/runtime/runtime-capability-profile';
import { validateProductionBootGuardrails } from '../application/runtime/production-boot-guardrails';
import { AppModule } from '../app.module';
import { installContentDigester } from '../ports/content-digester-runtime';
import { configuredContentDigester } from '../infra/crypto/configured-content-digester';
import { RECURRING_SYNC_WORKER_SERVICE } from '../ports/integration-sync-schedule';
import type {
  RecurringSyncWorkerService,
  WorkerTickSummary,
} from '../application/integration/recurring-sync-worker.service';
import { WorkflowAutomationService } from '../application/automation/workflow-automation.service';
import { DurableAgentRuntimeService } from '../application/assist/durable-agent-runtime.service';
import { MarketingIntelligenceAgentService } from '../application/assist/marketing-intelligence-agent.service';
import { PostgresService, resolvePilotStoreMode } from '../infra/postgres/postgres.service';
import { PgWorkforceGovernanceStore } from '../infra/assist/pg-workforce-governance.store';
import { PgAutomationDeadLetterStore } from '../infra/automation/pg-automation-dead-letter.store';

const DEFAULT_POLL_MS = 30_000;
const MIN_POLL_MS = 1_000;
const DEFAULT_BATCH_LIMIT = 10;

interface WorkerHeartbeatState {
  readonly pid: number;
  readonly workerId: string;
  readonly startedAt: string;
  readonly lastTickAt: string | null;
  readonly lastSummary: WorkerTickSummary | null;
  readonly pollMs: number;
  readonly status: 'running' | 'stopped';
}

function parsePollMs(raw: string | undefined): number {
  const parsed = Number.parseInt(raw ?? '', 10);
  if (!Number.isSafeInteger(parsed) || parsed < MIN_POLL_MS) return DEFAULT_POLL_MS;
  return parsed;
}

function parseAutomationWorkspaces(raw: string | undefined): readonly string[] {
  if (!raw) return [];
  return Array.from(
    new Set(
      raw
        .split(',')
        .map((item) => item.trim())
        .filter((item) => item.length > 0),
    ),
  );
}

function resolveHeartbeatPath(): string {
  const override = process.env.SYNC_WORKER_STATE_PATH?.trim();
  if (override) return resolve(override);
  return resolve(process.cwd(), '.runtime-local', 'worker-state.json');
}

function writeHeartbeat(filePath: string, state: WorkerHeartbeatState): void {
  mkdirSync(dirname(filePath), { recursive: true, mode: 0o700 });
  const tempPath = `${filePath}.${process.pid}.tmp`;
  writeFileSync(tempPath, JSON.stringify(state, null, 2) + '\n', { mode: 0o600, encoding: 'utf8' });
  renameSync(tempPath, filePath);
}

/**
 * Standalone managed recurring sync worker entrypoint (§8.2–8.3).
 * Boots Nest application context without HTTP listener, executes periodic ticks
 * via RecurringSyncWorkerService, writes secret-free heartbeat JSON, and exits
 * cleanly on SIGINT/SIGTERM (or after one tick when `--once` is supplied).
 */
async function main(): Promise<void> {
  assertSyncWorkerAllowed(process.env);
  validateProductionBootGuardrails(process.env);
  const once = process.argv.includes('--once');
  const pollMs = parsePollMs(process.env.SYNC_WORKER_POLL_MS);
  const workerId = (process.env.SYNC_WORKER_ID?.trim() || `sync-worker-${process.pid}`).slice(0, 96);
  const statePath = resolveHeartbeatPath();
  const startedAt = new Date().toISOString();

  // ADR-009 / §3.2: install configured content digester before Nest context bootstrap.
  installContentDigester(configuredContentDigester(process.env));

  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn'],
  });
  const worker = app.get<RecurringSyncWorkerService>(RECURRING_SYNC_WORKER_SERVICE);
  const automationEnabled = process.env.WORKFLOW_AUTOMATION_WORKER_ENABLED === 'true';
  const automationWorkspaces = automationEnabled
    ? parseAutomationWorkspaces(process.env.WORKFLOW_AUTOMATION_WORKER_WORKSPACES)
    : [];
  const workflowAutomation = automationEnabled
    ? app.get(WorkflowAutomationService, { strict: false })
    : null;
  const workforceScheduleEnabled =
    process.env.WORKFORCE_SCHEDULE_WORKER_ENABLED === 'true' && resolvePilotStoreMode() === 'postgres';
  const db = (workforceScheduleEnabled || automationEnabled) && resolvePilotStoreMode() === 'postgres'
    ? app.get(PostgresService, { strict: false })
    : null;
  const agentRuntime = workforceScheduleEnabled ? app.get(DurableAgentRuntimeService, { strict: false }) : null;
  const marketingAgent = workforceScheduleEnabled ? app.get(MarketingIntelligenceAgentService, { strict: false }) : null;
  const workforceGov = workforceScheduleEnabled && db ? new PgWorkforceGovernanceStore(db) : null;
  const deadLetters = db ? new PgAutomationDeadLetterStore(db) : null;

  let stopping = false;
  let timer: NodeJS.Timeout | null = null;
  let inFlight: Promise<void> | null = null;
  let lastTickAt: string | null = null;
  let lastSummary: WorkerTickSummary | null = null;

  const publish = (status: 'running' | 'stopped'): void => {
    writeHeartbeat(statePath, {
      pid: process.pid,
      workerId,
      startedAt,
      lastTickAt,
      lastSummary,
      pollMs,
      status,
    });
  };

  const executeTick = async (): Promise<void> => {
    try {
      const summary = await worker.runTick(workerId, DEFAULT_BATCH_LIMIT);
      lastTickAt = summary.tickedAt;
      lastSummary = summary;
      publish('running');
      console.log(
        `[sync-worker] tick workerId=${workerId} recovered=${summary.recoveredLeases} claimed=${summary.claimedSchedules} completed=${summary.completed} failed=${summary.failed} pausedForReauth=${summary.pausedForReauth} skipped=${summary.skipped}${summary.adaptiveJobsDrained !== undefined ? ` adaptiveDrained=${summary.adaptiveJobsDrained}` : ''}`,
      );
    } catch (error) {
      const message = error instanceof Error ? error.name : 'UnknownError';
      console.error(`[sync-worker] tick failed (${message})`);
      publish('running');
    }

    if (workflowAutomation) {
      try {
        const autoSummary = await workflowAutomation.runScheduledEvaluationTick(
          automationWorkspaces.length > 0 ? automationWorkspaces : undefined,
          {
            workerActorId: `system:workflow-automation:${workerId}`,
            idempotencyWindowMs: pollMs,
          },
        );
        console.log(
          `[sync-worker] workflow-automation discovery=${autoSummary.discoveryMode} total=${autoSummary.totalWorkspaces} evaluated=${autoSummary.evaluated} skippedKillSwitch=${autoSummary.skippedKillSwitch} skippedIdempotent=${autoSummary.skippedIdempotent} failed=${autoSummary.failed}`,
        );
      } catch (error) {
        const message = error instanceof Error ? error.name : 'UnknownError';
        console.error(`[sync-worker] workflow-automation tick failed (${message})`);
      }
    }

    if (workforceGov && db && agentRuntime) {
      try {
        const now = new Date();
        const dueRes = await db.query<{ workspace_id: string; agent_id: string; schedule_cron: string; owner_user_id: string; owner_role: 'admin' | 'manager' }>(
          `SELECT s.workspace_id, s.agent_id, s.schedule_cron, s.owner_user_id::text, m.base_role AS owner_role
             FROM agent_schedule_state s
             JOIN memberships m
               ON m.workspace_id = s.workspace_id
              AND m.user_id = s.owner_user_id
              AND m.status = 'active'
              AND m.base_role IN ('admin', 'manager')
            WHERE s.paused = FALSE AND s.schedule_cron IS NOT NULL AND length(trim(s.schedule_cron)) > 0
            ORDER BY s.updated_at ASC
            LIMIT 20`,
        );
        const matchesCronField = (expr: string, value: number): boolean => {
          if (expr === '*') return true;
          return expr.split(',').some((part) => {
            const p = part.trim();
            if (p.startsWith('*/')) {
              const step = Number.parseInt(p.slice(2), 10);
              return Number.isInteger(step) && step > 0 && value % step === 0;
            }
            if (p.includes('-')) {
              const [lo, hi] = p.split('-').map((x) => Number.parseInt(x, 10));
              return Number.isInteger(lo) && Number.isInteger(hi) && value >= lo && value <= hi;
            }
            return Number.parseInt(p, 10) === value;
          });
        };
        const isCronDueNow = (cron: string): boolean => {
          const parts = cron.trim().split(/\s+/);
          if (parts.length !== 5) return false;
          return (
            matchesCronField(parts[0]!, now.getUTCMinutes()) &&
            matchesCronField(parts[1]!, now.getUTCHours()) &&
            matchesCronField(parts[2]!, now.getUTCDate()) &&
            matchesCronField(parts[3]!, now.getUTCMonth() + 1) &&
            matchesCronField(parts[4]!, now.getUTCDay())
          );
        };
        let triggered = 0;
        let skippedIdempotent = 0;
        let blocked = 0;
        const minuteBucket = now.toISOString().slice(0, 16);
        for (const row of dueRes.rows) {
          if (!isCronDueNow(row.schedule_cron)) continue;
          const idempotencyKey = `sched:${row.workspace_id}:${row.agent_id}:${minuteBucket}`;
          const alreadyRan = await db.query<{ hit: number }>(
            `SELECT 1 AS hit FROM agent_run
              WHERE workspace_id = $1 AND agent_id = $2
                AND (idempotency_key = $3 OR input_summary->>'idempotencyKey' = $3 OR input_summary->>'triggerKey' = $3)
              LIMIT 1`,
            [row.workspace_id, row.agent_id, idempotencyKey],
          ).then((r) => r.rows.length > 0).catch(() => false);
          if (alreadyRan) {
            skippedIdempotent += 1;
            continue;
          }
          const policy = await workforceGov.enforceAgentExecutionPolicy(row.workspace_id, row.agent_id).catch(() => ({ allowed: false }));
          if (!policy.allowed) {
            blocked += 1;
            continue;
          }
          const actor = { workspaceId: row.workspace_id, userId: row.owner_user_id, role: row.owner_role, isDemo: false };
          const execPromise =
            row.agent_id === 'AG-05_MARKETING_INTELLIGENCE' && marketingAgent
              ? marketingAgent.runMarketingIntelligence(actor, { triggerKey: idempotencyKey, idempotencyKey })
              : agentRuntime.runAgent(actor, row.agent_id, { idempotencyKey, triggerKind: 'scheduled_preview' });
          await execPromise
            .then(() => { triggered += 1; })
            .catch(async (err) => {
              blocked += 1;
              const errMsg = err instanceof Error ? err.message : String(err);
              await deadLetters?.recordFailure({
                workspaceId: row.workspace_id,
                ruleKey: `workforce:${row.agent_id}`,
                payloadJson: { agentId: row.agent_id, idempotencyKey, scheduleCron: row.schedule_cron, ownerUserId: row.owner_user_id, ownerRole: row.owner_role },
                errorCode: 'SCHEDULED_AGENT_RUN_FAILED',
                errorMessage: errMsg,
              }).catch(() => undefined);
            });
        }
        console.log(`[sync-worker] workforce-schedules active=${dueRes.rows.length} triggered=${triggered} skippedIdempotent=${skippedIdempotent} blocked=${blocked}`);
      } catch (error) {
        const message = error instanceof Error ? error.name : 'UnknownError';
        console.error(`[sync-worker] workforce-schedules tick failed (${message})`);
      }
    }

    if (deadLetters && (workflowAutomation || (workforceGov && agentRuntime && db))) {
      try {
        const dueDlq = await deadLetters.listDueRetries(10);
        let replayed = 0;
        let failedDlq = 0;
        for (const item of dueDlq) {
          if (item.ruleKey.startsWith('workforce:')) {
            if (!agentRuntime || !workforceGov || !db) continue;
            const p = (item.payloadJson ?? {}) as Record<string, unknown>;
            const agentId = typeof p.agentId === 'string' ? p.agentId : item.ruleKey.slice('workforce:'.length);
            const ownerUserId = typeof p.ownerUserId === 'string' ? p.ownerUserId : '';
            if (!ownerUserId) continue;
            try {
              // P1-3: Re-verify active membership & current role from DB (never trust cached payloadJson role)
              const memberRes = await db.query<{ base_role: 'admin' | 'manager' }>(
                `SELECT m.base_role FROM memberships m JOIN platform_user u ON u.id = m.user_id
                  WHERE m.workspace_id = $1 AND m.user_id::text = $2
                    AND m.status = 'active' AND u.status = 'active'
                    AND m.base_role IN ('admin', 'manager')
                  LIMIT 1`,
                [item.workspaceId, ownerUserId],
              );
              const liveRole = memberRes.rows[0]?.base_role;
              if (!liveRole) continue;
              const policy = await workforceGov.enforceAgentExecutionPolicy(item.workspaceId, agentId);
              if (!policy.allowed) continue;
              const dlqActor = { workspaceId: item.workspaceId, userId: ownerUserId, role: liveRole, isDemo: false };
              const replayKey = `dlq:${item.id}`;
              if (agentId === 'AG-05_MARKETING_INTELLIGENCE' && marketingAgent) {
                await marketingAgent.runMarketingIntelligence(dlqActor, { triggerKey: replayKey, idempotencyKey: replayKey });
              } else {
                await agentRuntime.runAgent(dlqActor, agentId, { idempotencyKey: replayKey, triggerKind: 'scheduled_preview' });
              }
              await deadLetters.markReplayed(item.workspaceId, item.id);
              replayed += 1;
            } catch (err) {
              failedDlq += 1;
              await deadLetters.recordReplayFailure(item.workspaceId, item.id, err instanceof Error ? err.message : String(err)).catch(() => undefined);
            }
            continue;
          }
          if (!workflowAutomation) continue;
          try {
            await workflowAutomation.runScheduledEvaluationTick([item.workspaceId], {
              workerActorId: `system:dlq-retry:${workerId}`,
              idempotencyWindowMs: 1_000,
            });
            await deadLetters.markReplayed(item.workspaceId, item.id);
            replayed += 1;
          } catch (err) {
            failedDlq += 1;
            await deadLetters.recordReplayFailure(item.workspaceId, item.id, err instanceof Error ? err.message : String(err)).catch(() => undefined);
          }
        }
        if (dueDlq.length > 0) {
          console.log(`[sync-worker] automation-dlq-drain due=${dueDlq.length} replayed=${replayed} failed=${failedDlq}`);
        }
      } catch (error) {
        const message = error instanceof Error ? error.name : 'UnknownError';
        console.error(`[sync-worker] automation-dlq-drain failed (${message})`);
      }
    }
  };

  const shutdown = async (signal: string): Promise<void> => {
    if (stopping) return;
    stopping = true;
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    console.log(`[sync-worker] shutting down on ${signal}...`);
    if (inFlight) await inFlight.catch(() => undefined);
    publish('stopped');
    await app.close();
  };

  process.once('SIGINT', () => {
    void shutdown('SIGINT').finally(() => process.exit(0));
  });
  process.once('SIGTERM', () => {
    void shutdown('SIGTERM').finally(() => process.exit(0));
  });

  publish('running');

  if (once) {
    await executeTick();
    publish('stopped');
    await app.close();
    return;
  }

  const loop = (): void => {
    if (stopping) return;
    inFlight = executeTick().finally(() => {
      inFlight = null;
      if (!stopping) {
        timer = setTimeout(loop, pollMs);
      }
    });
  };

  loop();
}

main().catch((err: unknown) => {
  console.error(`[sync-worker] fatal: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
});
