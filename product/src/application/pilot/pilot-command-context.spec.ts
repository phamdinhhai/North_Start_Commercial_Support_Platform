import { describe, expect, it } from 'vitest';
import { createLead } from '../../domain/lead/lead';
import { AuditStore } from '../../infra/audit/audit-store';
import { InMemoryPilotStore } from '../../infra/pilot/in-memory-pilot.store';
import { ManualAdapter } from '../../adapters/manual/manual-adapter';
import { PilotCommandContext } from './pilot-command-context';
import { PilotLoopService } from './pilot-loop.service';
import type { ScenarioInput } from '../../ports/pilot-loop.types';

const baseScenario: ScenarioInput = {
  workspaceId: 'ws-adr011',
  displayName: 'Hoc vien A',
  utterance: 'Tu van giup minh khoa hoc IELTS toi thu 5.',
  speaker: 'customer',
  connection: 'manual-paste',
  externalRecordId: 'msg-adr011-001',
  isSynthetic: true,
  ownerUserId: 'marketing-a',
};

function makeContext() {
  const audit = new AuditStore();
  const store = new InMemoryPilotStore(audit);
  const adapter = new ManualAdapter();
  return {
    audit,
    store,
    ctx: new PilotCommandContext(store, adapter),
    svc: new PilotLoopService(store, adapter),
  };
}

describe('GR02-F03: PilotCommandContext ADR-011 governed transition wiring', () => {
  it('normalizes canonical FollowUp to legacy Follow-up wire status and accepts both on input', () => {
    const { ctx } = makeContext();
    const contacting = createLead({ workspaceId: 'ws-1', displayName: 'Lead 1', status: 'Contacting' });

    const { lead: followUpLead, record } = ctx.transitionGoverned(contacting, {
      to: 'FollowUp',
      actor: 'sales-1',
      actorRole: 'sales',
      reason: 'Scheduled follow-up call',
      currentStateVersion: 2,
      expectedStateVersion: 2,
      evidenceRefs: ['ev-call-1'],
    });

    expect(record.fromState).toBe('Contacting');
    expect(record.toState).toBe('FollowUp');
    expect(record.stateVersion).toBe(3);
    expect(followUpLead.status).toBe('Follow-up');

    const backToContacting = ctx.transition(followUpLead, {
      to: 'Contacting',
      actor: 'sales-1',
      actorRole: 'sales',
      reason: 'Re-engaged live consultation',
      currentStateVersion: 3,
      expectedStateVersion: 3,
      evidenceRefs: ['ev-call-2'],
    });
    expect(backToContacting.status).toBe('Contacting');
  });

  it('enforces ADR-011 RBAC guards: blocks AI (I-03), viewer, unassigned sales, and sales terminal correction', () => {
    const { ctx } = makeContext();
    const lead = createLead({ workspaceId: 'ws-1', displayName: 'Lead 2', status: 'New' });

    expect(() =>
      ctx.transition(lead, { to: 'Accepted', actor: 'ai-agent', actorRole: 'ai', reason: 'auto accept' }),
    ).toThrowError(expect.objectContaining({ code: 'AI_MUTATION_FORBIDDEN', status: 403 }));

    expect(() =>
      ctx.transition(lead, { to: 'Accepted', actor: 'viewer-1', actorRole: 'viewer', reason: 'view only' }),
    ).toThrowError(expect.objectContaining({ code: 'UNAUTHORIZED_ACTOR', status: 403 }));

    expect(() =>
      ctx.transition(lead, {
        to: 'Accepted',
        actor: 'sales-unassigned',
        actorRole: 'sales',
        isAssignedOwnerOrRecipient: false,
        reason: 'hijack',
      }),
    ).toThrowError(expect.objectContaining({ code: 'UNAUTHORIZED_ACTOR', status: 403 }));

    const wonLead = createLead({ workspaceId: 'ws-1', displayName: 'Lead Won', status: 'Won' });
    expect(() =>
      ctx.transition(wonLead, {
        to: 'Lost',
        actor: 'sales-1',
        actorRole: 'sales',
        reason: 'refund',
        lostReasonCode: 'REFUNDED',
        supersedesTransitionId: 'tr-1',
        correctionReason: 'refunded',
        evidenceRefs: ['ev-refund'],
      }),
    ).toThrowError(expect.objectContaining({ code: 'UNAUTHORIZED_ACTOR', status: 403 }));
  });

  it('enforces optimistic version concurrency (STALE_VERSION 409) and evidence/reason guards (422)', () => {
    const { ctx } = makeContext();
    const accepted = createLead({ workspaceId: 'ws-1', displayName: 'Lead 3', status: 'Accepted' });

    expect(() =>
      ctx.transition(accepted, {
        to: 'Contacting',
        actor: 'sales-1',
        actorRole: 'sales',
        reason: 'called',
        currentStateVersion: 3,
        expectedStateVersion: 2,
        evidenceRefs: ['ev-1'],
      }),
    ).toThrowError(expect.objectContaining({ code: 'STALE_VERSION', status: 409 }));

    expect(() =>
      ctx.transition(accepted, {
        to: 'Contacting',
        actor: 'sales-1',
        actorRole: 'sales',
        reason: 'called without evidence',
        evidenceRefs: [],
      }),
    ).toThrowError(expect.objectContaining({ code: 'EVIDENCE_REQUIRED', status: 422 }));

    const followUp = createLead({ workspaceId: 'ws-1', displayName: 'Lead 4', status: 'Follow-up' });
    expect(() =>
      ctx.transition(followUp, {
        to: 'Won',
        actor: 'sales-1',
        actorRole: 'sales',
        reason: 'enrolled',
        evidenceRefs: ['ev-1'],
        outcomeAssertionRef: null,
      }),
    ).toThrowError(expect.objectContaining({ code: 'EVIDENCE_REQUIRED', status: 422 }));

    expect(() =>
      ctx.transition(followUp, {
        to: 'Lost',
        actor: 'sales-1',
        actorRole: 'sales',
        reason: 'declined',
        lostReasonCode: null,
      }),
    ).toThrowError(expect.objectContaining({ code: 'LOST_REASON_REQUIRED', status: 422 }));

    expect(() =>
      ctx.transition(followUp, {
        to: 'Unknown',
        actor: 'sales-1',
        actorRole: 'sales',
        reason: 'unclear',
        unknownReason: null,
      }),
    ).toThrowError(expect.objectContaining({ code: 'UNKNOWN_REASON_REQUIRED', status: 422 }));

    const wonLead = createLead({ workspaceId: 'ws-1', displayName: 'Lead 5', status: 'Won' });
    expect(() =>
      ctx.transition(wonLead, {
        to: 'Lost',
        actor: 'manager-1',
        actorRole: 'manager',
        reason: 'refund',
        lostReasonCode: 'REFUNDED',
        evidenceRefs: ['ev-refund'],
      }),
    ).toThrowError(expect.objectContaining({ code: 'CORRECTION_REQUIRES_SUPERSESSION', status: 422 }));
  });

  it('rejects forbidden jumps and self no-ops with CE1_BOUNDARY (422)', () => {
    const { ctx } = makeContext();
    const fresh = createLead({ workspaceId: 'ws-1', displayName: 'Lead 6', status: 'New' });
    expect(() =>
      ctx.transition(fresh, { to: 'Contacting', actor: 'sales-1', reason: 'skip accept', evidenceRefs: ['ev-1'] }),
    ).toThrowError(expect.objectContaining({ code: 'CE1_BOUNDARY', status: 422 }));

    const accepted = createLead({ workspaceId: 'ws-1', displayName: 'Lead 7', status: 'Accepted' });
    expect(() =>
      ctx.transition(accepted, { to: 'Accepted', actor: 'sales-1', reason: 'no-op' }),
    ).toThrowError(expect.objectContaining({ code: 'CE1_BOUNDARY', status: 422 }));
  });

  it('wires PilotLoopService runtime command path with FollowUp normalization, version/evidence/RBAC guards', async () => {
    const { svc } = makeContext();
    const created = await svc.ingestScenario(baseScenario);
    const handed = await svc.handoffToSales(created.lead.id, {
      context: 'IELTS inquiry',
      proposedAction: 'Call student',
      responsibleParty: 'internal',
      origin: 'explicit-request',
      actor: 'marketing-a',
      recipientUserId: 'sales-b',
    });
    const workId = handed.workItems[0].id;

    // Stale expectedStateVersion on salesAccept fails closed with 409 STALE_VERSION
    await expect(
      svc.salesAccept(created.lead.id, { workId, actor: 'sales-b', actorRole: 'sales', expectedStateVersion: 99, reason: 'accept' }),
    ).rejects.toMatchObject({ code: 'STALE_VERSION', status: 409 });

    const accepted = await svc.salesAccept(created.lead.id, {
      workId,
      actor: 'sales-b',
      actorRole: 'sales',
      expectedStateVersion: handed.version,
      reason: 'Sales accepted handoff',
    });
    expect(accepted.lead.status).toBe('Accepted');

    // Explicit empty evidenceRefs fails closed on Accepted -> Contacting (ADR-011)
    await expect(
      svc.advance(created.lead.id, {
        to: 'Contacting',
        actor: 'sales-b',
        actorRole: 'sales',
        reason: 'no evidence',
        evidenceRefs: [],
      }),
    ).rejects.toMatchObject({ code: 'EVIDENCE_REQUIRED', status: 422 });

    // AI role is forbidden at runtime command path (I-03)
    await expect(
      svc.advance(created.lead.id, { to: 'Contacting', actor: 'sales-b', actorRole: 'ai', reason: 'ai try' }),
    ).rejects.toMatchObject({ code: 'AI_MUTATION_FORBIDDEN', status: 403 });

    const contacting = await svc.advance(created.lead.id, {
      to: 'Contacting',
      actor: 'sales-b',
      actorRole: 'sales',
      expectedStateVersion: accepted.version,
      reason: 'Called student',
    });
    expect(contacting.lead.status).toBe('Contacting');

    // Canonical FollowUp wire value normalizes to legacy storage 'Follow-up'
    const followUp = await svc.advance(created.lead.id, {
      to: 'FollowUp',
      actor: 'sales-b',
      actorRole: 'sales',
      expectedStateVersion: contacting.version,
      reason: 'Sent tuition quote',
    });
    expect(followUp.lead.status).toBe('Follow-up');

    // Consultative FollowUp -> Contacting -> Won works under ADR-011
    const reContacting = await svc.advance(created.lead.id, {
      to: 'Contacting',
      actor: 'sales-b',
      actorRole: 'sales',
      expectedStateVersion: followUp.version,
      reason: 'Follow-up live session',
    });
    expect(reContacting.lead.status).toBe('Contacting');

    const won = await svc.recordOutcome(created.lead.id, {
      value: 'Won',
      actor: 'sales-b',
      actorRole: 'sales',
      expectedStateVersion: reContacting.version,
      reason: 'Enrolled directly in session',
    });
    expect(won.lead.status).toBe('Won');

    // Explicit sales role cannot execute terminal correction (ADR-011); manager role succeeds
    await expect(
      svc.correctOutcomeRecord(created.lead.id, {
        outcomeId: won.outcomes[0].id,
        newValue: 'Lost',
        actor: 'sales-b',
        actorRole: 'sales',
        reason: 'refund',
      }),
    ).rejects.toMatchObject({ code: 'UNAUTHORIZED_ACTOR', status: 403 });

    const corrected = await svc.correctOutcomeRecord(created.lead.id, {
      outcomeId: won.outcomes[0].id,
      newValue: 'Lost',
      actor: 'sales-b',
      actorRole: 'manager',
      expectedStateVersion: won.version,
      reason: 'Student refunded before start',
      lostReasonCode: 'REFUNDED',
    });
    expect(corrected.lead.status).toBe('Lost');
    expect(corrected.outcomes).toHaveLength(2);
  });
});
