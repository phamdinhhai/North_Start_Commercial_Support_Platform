import { resolveSiteContext } from './platform-registry.mjs';
import { matchesEnrollment } from './permission-policy.mjs';

async function activeOrder(enrollment) {
  if (!enrollment?.fixture || enrollment.scope.provider !== 'pancake-pos' || !enrollment.token ||
      Date.parse(enrollment.expiresAt) <= Date.now()) throw Error('ENROLLMENT_REQUIRED');
  const [tab] = await chrome.tabs.query({active:true,currentWindow:true});
  const context = resolveSiteContext(tab?.url, {}, true);
  if (!tab?.id || !matchesEnrollment(context, enrollment)) throw Error('TARGET_SCOPE_MISMATCH');
  return {tabId:tab.id, origin:context.origin, shopId:context.native.accountId, orderId:context.native.orderId.slice('fixture-'.length)};
}

export async function previewPosOrder(state) {
  return {...state, posPreview:await activeOrder(state.enrollment)};
}

export async function readConfirmedPosOrder(state, save, readAck) {
  if (['blocked','unauthorized','expired','disconnected'].includes(state.delivery)) throw Error('ENROLLMENT_REQUIRED');
  const {enrollment} = state;
  const context = await activeOrder(enrollment);
  if (!state.posPreview || !Object.keys(context).every(key => context[key] === state.posPreview[key])) {
    throw Error('TARGET_SCOPE_MISMATCH');
  }
  if (!await chrome.permissions.contains({origins:[enrollment.origin+'/*']})) throw Error('BACKEND_PERMISSION_REQUIRED');
  if (!Number.isSafeInteger(state.nextSequence) || state.nextSequence < 1) throw Error('SEQUENCE_EXHAUSTED');
  const pending = state.pending ?? {enrollmentId:enrollment.enrollmentId,captureId:'fixture-'+crypto.randomUUID(),
    sequence:state.nextSequence,shopId:context.shopId,orderId:context.orderId};
  if (pending.enrollmentId !== enrollment.enrollmentId || pending.shopId !== context.shopId || pending.orderId !== context.orderId) {
    throw Error('TARGET_SCOPE_MISMATCH');
  }
  const reserved = {...state,pending,delivery:'pending'};
  await save(reserved);
  try {
    const response = await fetch(enrollment.origin + '/v1/hybrid/pancake-pos/order-context', {
      method:'POST', redirect:'error', credentials:'omit', cache:'no-store', signal:AbortSignal.timeout(10000),
      headers:{authorization:'Bearer '+enrollment.token,'content-type':'application/json'}, body:JSON.stringify(pending),
    });
    if ([401,403].includes(response.status)) return {...reserved, pending:null, posPreview:null, posOrder:null, delivery:'unauthorized',
      enrollment:{...enrollment,token:null}};
    if (response.status === 409) return {...reserved, delivery:'blocked'};
    const ack = response.ok ? await readAck(response) : null;
    if (!ack || ack.enrollmentId !== pending.enrollmentId || ack.captureId !== pending.captureId || ack.sequence !== pending.sequence ||
        ack.workspaceId !== enrollment.scope.workspaceId || ack.connectionId !== enrollment.scope.connectionId ||
        ack.shopId !== pending.shopId || ack.orderId !== pending.orderId || (ack.nativeStatus !== null && !Number.isSafeInteger(ack.nativeStatus)) ||
        !['stored','duplicate'].includes(ack.disposition) || !Number.isSafeInteger(ack.checkpoint) || ack.checkpoint < pending.sequence ||
        (ack.disposition === 'stored' && ack.checkpoint !== pending.sequence) ||
        typeof ack.receiptId !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u.test(ack.receiptId) ||
        ack.completeness !== 'UNKNOWN') return {...reserved,delivery:'retry-required'};
    return {...reserved,pending:null,posPreview:null,nextSequence:ack.checkpoint+1,delivery:'ready',
      posOrder:{shopId:ack.shopId,orderId:ack.orderId,nativeStatus:ack.nativeStatus,receiptId:ack.receiptId,
        disposition:ack.disposition,completeness:'UNKNOWN'}};
  } catch {
    return {...reserved,delivery:'retry-required'};
  }
}
