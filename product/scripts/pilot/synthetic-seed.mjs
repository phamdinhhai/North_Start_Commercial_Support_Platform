import assert from 'node:assert/strict';
import { validateManifest } from './safety.mjs';

/** Deterministic HTTP fixture: all business mutations use approved pilot commands. */
export function buildPlan(workspace, recipientUserId = 'recipient') {
  assert.match(workspace, /^synthetic-[a-f0-9]{32}$/);
  assert.match(recipientUserId, /^[a-zA-Z0-9:_-]{1,128}$/);
  const prefix = `acceptance-${workspace}`;
  return [
    { key: 'handoff-open', displayName: 'Synthetic acceptance — open handoff', externalRecordId: `${prefix}-open`, utterance: 'Customer requests a pricing callback.', handoff: { context: 'Customer asked for a pricing callback.', proposedAction: 'Call customer about pricing', responsibleParty: 'internal', origin: 'explicit-request', recipientUserId } },
    { key: 'external-awaiting', displayName: 'Synthetic acceptance — external expectation', externalRecordId: `${prefix}-external`, utterance: 'Customer is waiting for a document from an external party.', handoff: { context: 'A document is expected from an external party.', proposedAction: 'Wait for external document', responsibleParty: 'external', origin: 'explicit-commitment', recipientUserId }, markExternalUnobserved: true, accept: true },
    { key: 'accepted-work', displayName: 'Synthetic acceptance — accepted work', externalRecordId: `${prefix}-accepted`, utterance: 'Customer accepted a follow-up conversation.', handoff: { context: 'Sales follow-up is requested.', proposedAction: 'Schedule follow-up conversation', responsibleParty: 'internal', origin: 'explicit-request', recipientUserId }, accept: true },
  ];
}

async function token(manifest, account) {
  const origin = `http://127.0.0.1:${manifest.appPort}`, issuer = `http://127.0.0.1:${manifest.idpPort}`;
  const { createHash } = await import('node:crypto');
  const verifier = Buffer.from(`${manifest.id}:${account}`).toString('base64url');
  const params = new URLSearchParams({ client_id: 'qa-browser', redirect_uri: `${origin}/v1/auth/callback`, response_type: 'code', scope: 'openid', state: `${manifest.id}-${account}`, nonce: `${manifest.id}-${account}`, code_challenge_method: 'S256', code_challenge: createHash('sha256').update(verifier).digest('base64url') });
  const authorize = await fetch(`${issuer}/authorize?${params}`); const html = await authorize.text();
  const transaction = html.match(/name="transaction" value="([^"]+)"/)?.[1]; assert.ok(transaction);
  const chosen = await fetch(`${issuer}/choose`, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ transaction, account }) });
  const location = chosen.headers.get('location'); assert.ok(location);
  const code = new URL(location).searchParams.get('code'); assert.ok(code);
  const response = await fetch(`${issuer}/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'authorization_code', client_id: 'qa-browser', redirect_uri: `${origin}/v1/auth/callback`, code, code_verifier: verifier }) });
  const body = await response.json(); assert.ok(response.ok && body.access_token, JSON.stringify(body));
  return { bearer: `Bearer ${body.access_token}`, subject: account };
}
async function command(manifest, bearer, path, body) {
  const response = await fetch(`http://127.0.0.1:${manifest.appPort}/v1/${path}`, { method: 'POST', headers: { authorization: bearer, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const result = await response.json().catch(() => ({})); if (!response.ok) throw new Error(`${path} refused (${response.status}): ${JSON.stringify(result)}`); return result;
}
export async function seed(manifest) {
  const ownerIdentity = await token(manifest, 'owner'), recipientIdentity = await token(manifest, 'recipient'), adminIdentity = await token(manifest, 'admin');
  const owner = ownerIdentity.bearer, recipient = recipientIdentity.bearer, created = [];
  const membershipsResponse = await fetch(`http://127.0.0.1:${manifest.appPort}/v1/workspace/memberships?status=active`, { headers: { authorization: adminIdentity.bearer } });
  assert.ok(membershipsResponse.ok, `active membership listing failed (${membershipsResponse.status})`);
  const memberships = await membershipsResponse.json();
  assert.ok(Array.isArray(memberships) && memberships.length <= 64, 'bounded active membership listing required');
  const recipientMembership = memberships.find((member) => member?.status === 'active' && member?.identity?.subject === recipientIdentity.subject);
  assert.ok(recipientMembership && typeof recipientMembership.userId === 'string', 'active recipient membership not found');
  const recipientUserId = recipientMembership.userId;
  for (const item of buildPlan(manifest.workspace, recipientUserId)) {
    const intake = await command(manifest, owner, 'pilot/scenarios', { displayName: item.displayName, utterance: item.utterance, speaker: 'customer', connection: 'synthetic-seed-v1', externalRecordId: item.externalRecordId, isSynthetic: true, occurredAt: 'unknown' });
    const handoff = await command(manifest, owner, `pilot/leads/${intake.leadId}/handoff`, { ...item.handoff, recipientUserId });
    const state = { key: item.key, leadId: intake.leadId, workId: handoff.workItemId };
    if (item.accept) state.owner = (await command(manifest, recipient, `pilot/leads/${intake.leadId}/accept`, { workId: handoff.workItemId, reason: 'Synthetic recipient acceptance' })).owner;
    if (item.markExternalUnobserved) await command(manifest, recipient, `pilot/leads/${intake.leadId}/unobserved`, { workId: handoff.workItemId });
    created.push(state);
  }
  return { syntheticOnly: true, created, genuinelyCreated: ['lead', 'source envelope', 'intake evidence', 'handoff', 'work item', 'accepted work', 'awaiting-external'], unavailable: ['manager exception: no public mutation command exists', 'observed action evidence: no approved synthetic action-observation command exists'] };
}
if (process.argv[1]?.endsWith('synthetic-seed.mjs')) seed(validateManifest(process.argv[2] || '')).then(r => console.log(JSON.stringify(r, null, 2))).catch(e => { console.error(e.message); process.exitCode = 1; });
