import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { expect } from 'vitest';
import { META_J02_FIXTURE_EMAIL } from '../src/ports/meta-lead-ads-fixture';

export type JourneyActor = { userId: string; sessionCookie: string; csrfToken: string };

export async function verifyJ02Downstream(options: {
  app: NestFastifyApplication;
  origin: string;
  leadId: string;
  leadVersion: number;
  originalEnvelopeId: string;
  admittedEnvelopeId: string;
  contactPayload: { formId: string; nativeLeadId: string; receiptId: string; leadId: string };
  operator: JourneyActor;
  recipient: JourneyActor;
  manager: JourneyActor;
  bystander: JourneyActor;
}) {
  const { app, origin, leadId, operator, recipient, manager, bystander, contactPayload } = options;
  const lead = '/v1/pilot/leads/' + leadId;
  const post = (actor: JourneyActor, url: string, payload: object) => app.inject({
    method: 'POST', url, headers: { cookie: actor.sessionCookie, origin, 'x-csrf-token': actor.csrfToken }, payload,
  });
  const get = (actor: JourneyActor, url: string) => app.inject({
    method: 'GET', url, headers: { cookie: actor.sessionCookie },
  });
  const verifyStatus = (result: Awaited<ReturnType<typeof post>>, status: number, stage: string) => {
    const body = result.json();
    expect(result.statusCode, stage + ' (' + String(body.code ?? result.statusCode) + ')').toBe(status);
    return body;
  };

  const proposal = () => post(manager, '/v1/distribution/proposals', { leadId, workflow: 'j02', idempotencyKey: 'j02-distribution-' + leadId });
  // Pilot intake assigns an owner and the Distribution policy refuses initial routing
  // of owned Leads. Preserve both rules and continue through the lawful human path.
  expect(verifyStatus(await proposal(), 409, 'Distribution for existing owned Lead')).toMatchObject({ code: 'EXISTING_OWNER_PRESENT' });
  const contactPath = '/v1/pilot/meta-observation-admissions/contact';
  expect(verifyStatus(await post(bystander, contactPath, contactPayload), 403, 'Unrelated Sales protected read')).toMatchObject({ code: 'LEAD_ACCESS_DENIED' });
  expect(verifyStatus(await post(recipient, contactPath, contactPayload), 403, 'Pre-handoff Sales protected read')).toMatchObject({ code: 'LEAD_ACCESS_DENIED' });

  const context = 'Qualified request: Grade 6 English evening class.';
  const handoffPayload = {
    expectedVersion: options.leadVersion, idempotencyKey: 'j02-handoff-' + leadId,
    context, proposedAction: 'Verify preferred class time', recipientUserId: recipient.userId,
    responsibleParty: 'internal', origin: 'explicit-request', reason: 'Human review of admitted and qualified observation',
    evidenceRef: options.admittedEnvelopeId,
  };
  expect(verifyStatus(await post(manager, lead + '/commands/handoff', handoffPayload), 403, 'Non-owner Manager handoff')).toMatchObject({ code: 'NOT_OWNER' });
  const handoff = verifyStatus(await post(operator, lead + '/commands/handoff', handoffPayload), 201, 'Human handoff');
  expect(handoff).toMatchObject({ leadStatus: 'New', recipient: recipient.userId, version: options.leadVersion + 1 });
  expect(verifyStatus(await post(operator, lead + '/commands/handoff', handoffPayload), 201, 'Handoff replay')).toEqual(handoff);
  const offered = verifyStatus(await get(manager, lead), 200, 'Manager handoff readback');
  expect(offered).toMatchObject({
    sourceEnvelopeId: options.originalEnvelopeId,
    lead: { id: leadId, owner: operator.userId, handoffRecipient: recipient.userId },
    handoff: { context, evidenceRefs: [expect.objectContaining({ envelopeId: options.admittedEnvelopeId })] },
    workItems: [expect.objectContaining({ id: handoff.workItemId, actor: recipient.userId, status: 'proposed' })],
  });

  const acceptPayload = {
    expectedVersion: handoff.version, idempotencyKey: 'j02-accept-' + leadId, workId: handoff.workItemId,
    reason: 'Named Sales recipient accepts responsibility',
  };
  expect(verifyStatus(await post(operator, lead + '/commands/accept', acceptPayload), 403, 'Owner cannot accept for recipient')).toMatchObject({ code: 'NOT_ASSIGNED_RECIPIENT' });
  const accepted = verifyStatus(await post(recipient, lead + '/commands/accept', acceptPayload), 201, 'RecipientAcceptance');
  expect(accepted).toMatchObject({ workItemId: handoff.workItemId, owner: recipient.userId, leadStatus: 'Accepted', version: handoff.version + 1 });
  expect(verifyStatus(await post(recipient, lead + '/commands/accept', acceptPayload), 201, 'RecipientAcceptance replay')).toEqual(accepted);
  const protectedContact = verifyStatus(await post(recipient, contactPath, contactPayload), 201, 'Protected Sales contact');
  expect(protectedContact).toMatchObject({ kind: 'email', value: META_J02_FIXTURE_EMAIL, provenance: { receiptId: contactPayload.receiptId } });
  const salesView = verifyStatus(await get(recipient, lead), 200, 'Protected Sales context');
  expect(salesView).toMatchObject({ currentContext: context, lead: { id: leadId, owner: recipient.userId } });

  const contacting = verifyStatus(await post(recipient, lead + '/commands/advance', {
    expectedVersion: accepted.version, idempotencyKey: 'j02-contacting-' + leadId, to: 'Contacting', reason: 'Begin human follow-up',
  }), 201, 'Contacting transition');
  const attemptPayload = {
    expectedVersion: contacting.version, idempotencyKey: 'j02-attempt-' + leadId, occurredAt: 'unknown',
    channel: 'email', claimedResult: 'no-answer', evidenceRef: options.admittedEnvelopeId,
    followUpImplication: 'Verify a suitable class time in the next contact', reason: 'Record a synthetic human contact claim',
  };
  expect(verifyStatus(await post(operator, lead + '/contact-attempts', attemptPayload), 403, 'Prior owner cannot record contact')).toMatchObject({ code: 'NOT_OWNER' });
  const attempt = verifyStatus(await post(recipient, lead + '/contact-attempts', attemptPayload), 201, 'ContactAttempt');
  expect(verifyStatus(await post(recipient, lead + '/contact-attempts', attemptPayload), 201, 'ContactAttempt replay')).toEqual(attempt);
  const followup = verifyStatus(await post(recipient, lead + '/commands/advance', {
    expectedVersion: attempt.version, idempotencyKey: 'j02-followup-' + leadId, to: 'Follow-up', reason: 'Contact attempt calls for follow-up',
  }), 201, 'Follow-up transition');
  const work = verifyStatus(await post(recipient, lead + '/next-actions', {
    expectedVersion: followup.version, idempotencyKey: 'j02-work-' + leadId, action: 'Confirm preferred English class time',
    dueAt: '2000-01-01T00:00:00.000Z', reason: 'Follow-up from the recorded email contact claim',
  }), 201, 'Follow-up WorkItem');

  const reviewed = verifyStatus(await get(manager, lead + '/timeline'), 200, 'Manager review chronology');
  expect(reviewed).toMatchObject({ version: work.version, isSynthetic: true, outcomes: [] });
  expect(reviewed.history.map((event: { eventType: string }) => event.eventType)).toEqual(expect.arrayContaining(['handoff_created', 'lead_transition', 'contact_attempt_recorded', 'work_created']));
  expect(reviewed.workItems).toEqual(expect.arrayContaining([expect.objectContaining({ id: work.workItemId, actor: recipient.userId, status: 'open' })]));
  const contactHistory = verifyStatus(await get(manager, lead + '/contact-attempts'), 200, 'Manager contact evidence readback');
  expect(contactHistory).toMatchObject({
    items: [expect.objectContaining({ id: attempt.attemptId, leadId, actor: recipient.userId, evidenceRef: options.admittedEnvelopeId, assertionStatus: 'claimed' })],
    truth: { revenueAttribution: { status: 'unknown' } },
  });
  const exceptionUrl = '/v1/pilot/manager-exceptions?classification=synthetic';
  expect(verifyStatus(await get(manager, exceptionUrl), 200, 'Manager exception projection').items).toEqual(
    expect.arrayContaining([expect.objectContaining({ leadId, observations: expect.arrayContaining(['overdue_open_work']) })]),
  );
  verifyStatus(await get(recipient, exceptionUrl), 403, 'Sales cannot open Manager projection');
}
