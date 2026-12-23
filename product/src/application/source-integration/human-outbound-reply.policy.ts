import { createHash } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import {
  HumanOutboundReplyError,
  type OutboundCapabilitiesView,
  type SendHumanReplyInput,
} from '../../ports/human-outbound-reply';

export const UUID_RE = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu;
export const SAFE_ID_RE = /^[A-Za-z0-9:_./+=-]{1,256}$/u;
export const IDEMPOTENCY_KEY_RE = /^[A-Za-z0-9._:-]{8,128}$/u;
export const MAX_MESSAGE_LENGTH = 4000;
const ALLOWED_ROLES = new Set(['admin', 'manager', 'sales'] as const);

export interface HumanOutboundRuntimePolicy {
  readonly runtimeEnabled: boolean;
  readonly allowedWorkspaces: ReadonlySet<string>;
  readonly allowedConversations: ReadonlySet<string>;
}

export interface ValidatedHumanReplyInput {
  readonly connectionId: string;
  readonly conversationId: string;
  readonly idempotencyKey: string;
  readonly messageText: string;
  readonly replyToMessageId: string | null;
}

function parseCsvSet(raw: string | undefined): ReadonlySet<string> {
  if (!raw || !raw.trim()) return new Set();
  return new Set(
    raw
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean),
  );
}

/**
 * Human outbound runtime policy (AI-boundary-only governance):
 * - Human operators (admin/manager/sales with I-09 RBAC) are enabled by default unless explicitly
 *   disabled via emergency deployment kill-switch `NORTH_START_PANCAKE_HUMAN_SEND_ENABLED=false`.
 * - AI/automated/bot actors remain unconditionally forbidden (I-03).
 */
export function resolveHumanOutboundRuntimePolicy(env: NodeJS.ProcessEnv = process.env): HumanOutboundRuntimePolicy {
  const rawFlag = env.NORTH_START_PANCAKE_HUMAN_SEND_ENABLED?.trim().toLowerCase();
  return Object.freeze({
    runtimeEnabled: rawFlag !== 'false' && rawFlag !== '0',
    allowedWorkspaces: parseCsvSet(env.NORTH_START_PANCAKE_HUMAN_SEND_WORKSPACES),
    allowedConversations: parseCsvSet(env.NORTH_START_PANCAKE_HUMAN_SEND_CONVERSATIONS),
  });
}

export function isAllowedOutboundRole(role: string): role is 'admin' | 'manager' | 'sales' {
  return ALLOWED_ROLES.has(role as 'admin' | 'manager' | 'sales');
}

export function isNonHumanActorId(userId: string): boolean {
  const normalized = userId.trim().toLowerCase();
  return (
    normalized.startsWith('ai:') ||
    normalized.startsWith('agent:') ||
    normalized.startsWith('system:') ||
    normalized.startsWith('automation:') ||
    normalized.startsWith('sync-worker:') ||
    normalized.startsWith('bot:') ||
    normalized.startsWith('workflow:') ||
    normalized.startsWith('cron:')
  );
}

export function computeOutboundPayloadSha256(parts: readonly (string | null)[]): string {
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex');
}

export function validateHumanReplyInput(actor: AuthContext, input: SendHumanReplyInput): ValidatedHumanReplyInput {
  if (input.origin !== undefined && input.origin !== 'human_operator') {
    throw new HumanOutboundReplyError('AI_ORIGIN_FORBIDDEN', 403, 'I-03: AI or automated outbound sending is strictly forbidden');
  }
  if (isNonHumanActorId(actor.userId)) {
    throw new HumanOutboundReplyError('AI_ORIGIN_FORBIDDEN', 403, 'I-03: Non-human service actors cannot send outbound messages');
  }

  const connectionId = typeof input.connectionId === 'string' ? input.connectionId.trim() : '';
  const conversationId = typeof input.conversationId === 'string' ? input.conversationId.trim() : '';
  const idempotencyKey = typeof input.idempotencyKey === 'string' ? input.idempotencyKey.trim() : '';
  const messageText = typeof input.messageText === 'string' ? input.messageText.trim() : '';
  const replyToMessageId =
    typeof input.replyToMessageId === 'string' && input.replyToMessageId.trim().length > 0
      ? input.replyToMessageId.trim()
      : null;

  if (
    !UUID_RE.test(connectionId) ||
    !SAFE_ID_RE.test(conversationId) ||
    !IDEMPOTENCY_KEY_RE.test(idempotencyKey) ||
    messageText.length === 0 ||
    messageText.length > MAX_MESSAGE_LENGTH ||
    messageText.includes('\0') ||
    (replyToMessageId !== null && !SAFE_ID_RE.test(replyToMessageId))
  ) {
    throw new HumanOutboundReplyError('INPUT_INVALID', 400, 'Invalid outbound reply input');
  }

  return { connectionId, conversationId, idempotencyKey, messageText, replyToMessageId };
}

export function evaluateOutboundCapabilities(params: {
  readonly actorCanSend: boolean;
  readonly killSwitchActive: boolean;
  readonly providerExecutionEnabled: boolean;
  readonly runtimeEnabled: boolean;
  readonly workspaceAllowed: boolean;
  readonly connectionIdProvided: boolean;
  readonly connectionWriteEnabled: boolean | null;
  readonly conversationAllowlistCount: number;
  readonly conversationAllowed: boolean | null;
}): OutboundCapabilitiesView {
  const effectiveRuntime = params.runtimeEnabled && params.providerExecutionEnabled;
  const base = {
    runtimeEnabled: effectiveRuntime,
    workspaceAllowed: params.workspaceAllowed,
    connectionWriteEnabled: params.connectionWriteEnabled,
    conversationAllowlistCount: params.conversationAllowlistCount,
    conversationAllowed: params.conversationAllowed,
    actorCanSend: params.actorCanSend,
    aiAutoSendForbidden: true as const,
    provider: 'pancake' as const,
  };

  if (!params.actorCanSend) {
    return Object.freeze({
      ...base,
      enabled: false,
      reasonCode: 'ACTOR_ROLE_READ_ONLY',
      reasonVi: 'Vai trò hiện tại chỉ có quyền xem hội thoại, không có quyền gửi tin cho khách.',
    });
  }
  if (params.killSwitchActive) {
    return Object.freeze({
      ...base,
      enabled: false,
      reasonCode: 'KILL_SWITCH_ACTIVE',
      reasonVi: 'Công tắc dừng khẩn cấp (Kill-Switch) đang bật; tạm khóa gửi tin ra ngoài.',
    });
  }
  if (!effectiveRuntime) {
    return Object.freeze({
      ...base,
      enabled: false,
      reasonCode: 'RUNTIME_GATE_DISABLED',
      reasonVi: 'Chế độ chuẩn bị · Chờ Owner bật gửi tin trực tiếp ra Pancake (fail-closed).',
    });
  }
  if (!params.workspaceAllowed) {
    return Object.freeze({
      ...base,
      enabled: false,
      reasonCode: 'WORKSPACE_NOT_ALLOWLISTED',
      reasonVi: 'Không gian làm việc chưa nằm trong danh sách được phép gửi tin Pancake.',
    });
  }
  if (params.conversationAllowlistCount > 0 && params.conversationAllowed !== true) {
    return Object.freeze({
      ...base,
      enabled: false,
      reasonCode: 'CONVERSATION_NOT_ALLOWLISTED',
      reasonVi: 'Hội thoại này chưa nằm trong danh sách hội thoại thử nghiệm được Owner cấp phép.',
    });
  }
  if (params.connectionIdProvided && params.connectionWriteEnabled !== true) {
    return Object.freeze({
      ...base,
      enabled: false,
      reasonCode: 'CONNECTION_WRITE_DISABLED',
      reasonVi: 'Trang Pancake này đang ở chế độ chỉ đọc; quản trị viên cần bật quyền gửi cho kết nối.',
    });
  }

  return Object.freeze({
    ...base,
    enabled: true,
    reasonCode: 'READY',
    reasonVi: 'Sẵn sàng gửi tin nhắn thủ công qua Pancake (chỉ người dùng thao tác; AI không tự gửi).',
  });
}
