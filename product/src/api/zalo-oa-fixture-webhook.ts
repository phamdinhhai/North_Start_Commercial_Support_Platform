import { createHash, timingSafeEqual } from 'node:crypto';
import { IntegrationError, type IntegrationScope } from '../ports/integration';
import { isObject } from '../application/integration/config';

const reject = () => new IntegrationError('WEBHOOK_REJECTED', 400);

const messageKinds = new Map([
  ['user_send_text', 'INBOUND_MESSAGE'], ['user_send_image', 'INBOUND_MESSAGE'],
  ['user_send_audio', 'INBOUND_MESSAGE'], ['user_send_video', 'INBOUND_MESSAGE'],
  ['user_send_file', 'INBOUND_MESSAGE'], ['user_send_sticker', 'INBOUND_MESSAGE'],
  ['oa_send_text', 'MESSAGE_ECHO'], ['oa_send_image', 'MESSAGE_ECHO'],
  ['user_received_message', 'DELIVERY_OBSERVATION'], ['user_seen_message', 'READ_OBSERVATION'],
] as const);
type EventName = Parameters<typeof messageKinds.get>[0];

const attachmentTypes = new Set(['image', 'audio', 'video', 'file', 'sticker']);

export function readZaloFixtureWebhook(raw: Buffer, signature: unknown, env: NodeJS.ProcessEnv) {
  const appId = env.ZALO_OA_FIXTURE_APP_ID;
  const secret = env.ZALO_OA_WEBHOOK_FIXTURE_SECRET;
  if (!appId || !/^fixture-[\w-]{1,100}$/u.test(appId) || !secret ||
      Buffer.byteLength(secret) < 32 || Buffer.byteLength(secret) > 4096) throw new IntegrationError('AIL_CONFIGURATION', 503);
  let value: unknown;
  try { value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw)); } catch { throw reject(); }
  if (!isObject(value) || value.app_id !== appId || typeof value.timestamp !== 'string' || !/^\d{13}$/u.test(value.timestamp)) throw reject();
  const timestamp = Number(value.timestamp);
  if (Math.abs(Date.now() - timestamp) > 300_000) throw new IntegrationError('STALE_WEBHOOK', 401);
  // Pinned field-vn/zalo SignatureVerifier uses the OA Secret Key and unmodified provider bytes.
  const expected = createHash('sha256').update(appId).update(raw).update(value.timestamp).update(secret).digest('hex');
  if (typeof signature !== 'string' || !/^mac=[a-f0-9]{64}$/u.test(signature) ||
      !timingSafeEqual(Buffer.from(signature.slice(4)), Buffer.from(expected))) throw new IntegrationError('INVALID_SIGNATURE', 401);
  const payload = value;

  return (scope: IntegrationScope) => {
    const target = scope.target;
    const eventName = payload.event_name as EventName;
    const kind = messageKinds.get(eventName);
    const message = payload.message;
    if (!kind || !isObject(message) || typeof message.msg_id !== 'string' ||
        !/^fixture-[\w-]{1,120}$/u.test(message.msg_id) || !isObject(payload.sender) || !isObject(payload.recipient)) throw reject();
    const recipient = target?.profileRef?.slice('fixture-'.length);
    const inbound = kind === 'INBOUND_MESSAGE';
    const oa = inbound ? payload.recipient.id : payload.sender.id;
    const user = inbound ? payload.sender.id : payload.recipient.id;
    if (oa !== scope.accountId || !recipient || user !== recipient ||
        (payload.oa_id !== undefined && payload.oa_id !== oa) || (payload.oaId !== undefined && payload.oaId !== oa)) {
      throw new IntegrationError('TARGET_SCOPE_MISMATCH', 403);
    }
    const attachments = message.attachments ?? [];
    if (!Array.isArray(attachments) || attachments.length > 12 ||
        attachments.some(item => !isObject(item) || typeof item.type !== 'string')) throw reject();
    return {
      kind, messageId: message.msg_id, eventAt: new Date(timestamp).toISOString(),
      attachmentTypes: Array.from(new Set(attachments.map(item => attachmentTypes.has(item.type) ? item.type as string : 'UNKNOWN'))).sort(),
    };
  };
}
