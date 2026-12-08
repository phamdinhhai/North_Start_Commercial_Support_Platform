import { canonicalizePayload, idempotencyKey, EnvelopeIdempotencyConflictError } from '../../domain/envelope/envelope';
import {
  CommercialStateTransitionError,
  evaluateGovernedCommercialTransition,
  toLegacyLeadStatus,
  type CommercialStateWireValue,
  type CommercialTransitionActorRole,
  type GovernedLeadTransitionRecord,
} from '../../domain/lead/commercial-state-adr011';
import type { Lead, LeadId } from '../../domain/lead/lead';
import type { ManualIngestPort } from '../../ports/manual-ingest.port';
import type { AuditDraft, AuditHistoryEntry, PilotLoopState, ScenarioInput } from '../../ports/pilot-loop.types';
import { PilotDomainError } from '../../ports/pilot-loop.types';
import type { PilotLoopStore } from '../../ports/pilot-loop.store';

export interface PilotTransitionInput {
  readonly to: CommercialStateWireValue;
  readonly actor: string;
  readonly reason: string;
  readonly actorRole?: CommercialTransitionActorRole;
  readonly isAssignedOwnerOrRecipient?: boolean;
  readonly currentStateVersion?: number;
  readonly expectedStateVersion?: number;
  readonly evidenceRefs?: readonly string[];
  readonly lostReasonCode?: string | null;
  readonly unknownReason?: string | null;
  readonly outcomeAssertionRef?: string | null;
  readonly supersedesTransitionId?: string | null;
  readonly correctionReason?: string | null;
}

export interface PilotTransitionResult {
  readonly lead: Lead;
  readonly record: GovernedLeadTransitionRecord;
}

function mapAdr011Error(err: CommercialStateTransitionError): PilotDomainError {
  switch (err.code) {
    case 'AI_MUTATION_FORBIDDEN':
      return new PilotDomainError('AI_MUTATION_FORBIDDEN', 403, err.message);
    case 'UNAUTHORIZED_ACTOR':
      return new PilotDomainError('UNAUTHORIZED_ACTOR', 403, err.message);
    case 'STALE_VERSION_CONFLICT':
      return new PilotDomainError('STALE_VERSION', 409, err.message, { adr011Code: err.code });
    case 'INVALID_STATE_TRANSITION':
    case 'NO_OP_TRANSITION_REJECTED':
      return new PilotDomainError('CE1_BOUNDARY', 422, err.message, { adr011Code: err.code });
    case 'EVIDENCE_REQUIRED':
      return new PilotDomainError('EVIDENCE_REQUIRED', 422, err.message);
    case 'REASON_REQUIRED':
      return new PilotDomainError('REASON_REQUIRED', 422, err.message);
    case 'LOST_REASON_REQUIRED':
      return new PilotDomainError('LOST_REASON_REQUIRED', 422, err.message);
    case 'UNKNOWN_REASON_REQUIRED':
      return new PilotDomainError('UNKNOWN_REASON_REQUIRED', 422, err.message);
    case 'CORRECTION_REQUIRES_SUPERSESSION':
      return new PilotDomainError('CORRECTION_REQUIRES_SUPERSESSION', 422, err.message);
  }
}

/** Shared application-boundary services for pilot commands. */
export class PilotCommandContext {
  constructor(
    readonly store: PilotLoopStore,
    readonly adapter: ManualIngestPort,
  ) {}

  /** Evaluates a governed ADR-011 CE-1 commercial state transition and returns the updated Lead + record. */
  transitionGoverned(lead: Lead, input: PilotTransitionInput): PilotTransitionResult {
    const currentStateVersion = input.currentStateVersion ?? 1;
    const expectedStateVersion = input.expectedStateVersion ?? currentStateVersion;
    try {
      const record = evaluateGovernedCommercialTransition({
        leadId: lead.id,
        workspaceId: lead.workspaceId,
        currentState: lead.status,
        currentStateVersion,
        expectedStateVersion,
        toState: input.to,
        actorUserId: input.actor,
        actorRole: input.actorRole ?? 'sales',
        isAssignedOwnerOrRecipient: input.isAssignedOwnerOrRecipient ?? true,
        reason: input.reason,
        ...(input.evidenceRefs !== undefined ? { evidenceRefs: input.evidenceRefs } : {}),
        ...(input.lostReasonCode !== undefined ? { lostReasonCode: input.lostReasonCode } : {}),
        ...(input.unknownReason !== undefined ? { unknownReason: input.unknownReason } : {}),
        ...(input.outcomeAssertionRef !== undefined ? { outcomeAssertionRef: input.outcomeAssertionRef } : {}),
        ...(input.supersedesTransitionId !== undefined ? { supersedesTransitionId: input.supersedesTransitionId } : {}),
        ...(input.correctionReason !== undefined ? { correctionReason: input.correctionReason } : {}),
      });
      return { lead: { ...lead, status: toLegacyLeadStatus(record.toState) }, record };
    } catch (err) {
      if (err instanceof CommercialStateTransitionError) {
        throw mapAdr011Error(err);
      }
      throw err;
    }
  }

  transition(lead: Lead, input: PilotTransitionInput): Lead {
    return this.transitionGoverned(lead, input).lead;
  }

  /** Evaluates a state-scoped governed ADR-011 transition, automatically wiring version and case evidence refs. */
  transitionState(
    state: PilotLoopState,
    input: Omit<PilotTransitionInput, 'currentStateVersion' | 'isAssignedOwnerOrRecipient'> & {
      readonly isAssignedOwnerOrRecipient?: boolean;
    },
  ): Lead {
    return this.transition(state.lead, {
      ...input,
      isAssignedOwnerOrRecipient: input.isAssignedOwnerOrRecipient ?? true,
      currentStateVersion: state.version ?? 1,
      expectedStateVersion: input.expectedStateVersion ?? state.version ?? 1,
      evidenceRefs: input.evidenceRefs ?? this.caseEvidenceRefs(state),
    });
  }

  /** Collects existing case-scoped evidence references from state (source envelope, handoff, work items). */
  caseEvidenceRefs(state: PilotLoopState, extra?: readonly string[]): readonly string[] {
    const refs = new Set<string>();
    if (extra) {
      for (const r of extra) {
        const trimmed = r.trim();
        if (trimmed) refs.add(trimmed);
      }
    }
    if (state.sourceEnvelopeId) refs.add(state.sourceEnvelopeId);
    if (state.handoff) {
      for (const r of state.handoff.evidenceRefs) {
        if (r.envelopeId) refs.add(r.envelopeId);
      }
    }
    for (const w of state.workItems) {
      if (w.evidenceRef) refs.add(w.evidenceRef);
      if (w.id) refs.add(w.id);
    }
    return [...refs];
  }

  async evidence(state: PilotLoopState, pointer: string, action: string, requireRelation = true) {
    const record = await this.store.loadEvidence(pointer);
    if (!record) throw new PilotDomainError('EVIDENCE_NOT_FOUND', 422, `evidence pointer "${pointer}" does not resolve to stored raw evidence — ${action} needs a real envelope reference (I-12)`);
    if (record.workspaceId !== state.lead.workspaceId) {
      throw new PilotDomainError('EVIDENCE_OUT_OF_SCOPE', 403, `evidence ${pointer} belongs to another workspace — it cannot evidence this case (I-09)`);
    }
    if (typeof record.isSynthetic !== 'boolean' || typeof state.envelope?.isSynthetic !== 'boolean' || record.isSynthetic !== state.envelope.isSynthetic) throw new PilotDomainError('EVIDENCE_OUT_OF_SCOPE',403,'evidence classification must be established and match the lead');
    const related = pointer === state.sourceEnvelopeId || state.handoff?.evidenceRefs.some((r) => r.envelopeId === pointer) === true || state.workItems.some((w) => w.evidenceRef === pointer);
    if (requireRelation && !related) {
      throw new PilotDomainError('EVIDENCE_NOT_RELATED', 422, `evidence ${pointer} exists in this workspace but is not referenced by this lead, its handoff or its work items — it cannot evidence ${action}`);
    }
    return record;
  }

  async require(leadId: LeadId): Promise<PilotLoopState> {
    const state = await this.store.load(leadId);
    if (!state) throw new PilotDomainError('LEAD_NOT_FOUND', 404, 'lead not found in pilot loop');
    return state;
  }

  async persist(state: PilotLoopState, audits: readonly AuditDraft[], options?: { readonly checkSourceCapturedAt?: boolean }): Promise<PilotLoopState> {
    const saved = await this.store.save(state, audits, options);
    if (saved.version !== undefined) Object.assign(state, { version: saved.version });
    return saved;
  }

  assertIngestMatch(state: PilotLoopState, input: ScenarioInput): void {
    const env = state.envelope;
    if (!env) throw new Error('pilot ingest command has no persisted envelope');
    const incomingPayload = ({ utterance: input.utterance, speaker: input.speaker,
      ...(input.occurredAt === 'unknown' ? { occurredAt: 'unknown' } : {}) });
    const conflicts = [
      ...(canonicalizePayload(env.rawPayload) !== canonicalizePayload(incomingPayload) ? ['rawPayloadHash'] : []),
      ...(env.isSynthetic !== (input.isSynthetic ?? true) ? ['isSynthetic'] : []),
      ...(env.externalEventType !== 'message' ? ['externalEventType'] : []),
      ...(input.occurredAt !== undefined && input.occurredAt !== 'unknown' && env.sourceCapturedAt !== input.occurredAt &&
        (!Number.isFinite(Date.parse(env.sourceCapturedAt)) || !Number.isFinite(Date.parse(input.occurredAt)) ||
          Date.parse(env.sourceCapturedAt) !== Date.parse(input.occurredAt)) ? ['sourceCapturedAt'] : []),
    ];
    if (conflicts.length) {
      throw new PilotDomainError('IDEMPOTENCY_CONFLICT', 409,
        `idempotency key already exists with different immutable fields: ${conflicts.join(',')}`,
        { key: idempotencyKey(env), conflicts,
          existing: { rawPayloadHash: env.rawPayloadHash, externalEventType: env.externalEventType, sourceCapturedAt: env.sourceCapturedAt },
          incoming: {  externalEventType: 'message', sourceCapturedAt: input.occurredAt ?? env.sourceCapturedAt } });
    }
  }

  static isIdempotencyConflict(error: unknown): error is EnvelopeIdempotencyConflictError {
    return error instanceof EnvelopeIdempotencyConflictError;
  }
}

export type PilotContext = PilotCommandContext;
export type { AuditHistoryEntry };
