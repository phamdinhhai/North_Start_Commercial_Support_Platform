export interface ClassifiedOutboundError {
  readonly kind: 'ambiguous' | 'rejected';
  readonly shouldRotateKey: boolean;
  readonly code: string;
  readonly message: string;
}

const AMBIGUOUS_CODES = new Set(['PROVIDER_AMBIGUOUS', 'SEND_IN_FLIGHT_OR_AMBIGUOUS']);
const DETERMINISTIC_REJECT_STATUSES = new Set([400, 401, 403, 404, 422]);

/**
 * Classifies an outbound send failure from `northStart.request()` (`ra-core` `HttpError` or network error).
 *
 * CRITICAL DUPLICATE-SEND PROTECTION (P0-1):
 * - `ra-core` `HttpError` stores JSON error payloads on `err.body` (`err.body?.code`) and HTTP status on `err.status`.
 * - Any `PROVIDER_AMBIGUOUS`, `SEND_IN_FLIGHT_OR_AMBIGUOUS`, HTTP >= 500, or non-HTTP network/timeout failure
 *   MUST lock the composer (`kind: 'ambiguous'`, `shouldRotateKey: false`) so the operator NEVER accidentally
 *   re-submits with a brand-new `idempotencyKey` and sends duplicate live messages!
 */
export function classifyOutboundReplyError(err: unknown): ClassifiedOutboundError {
  const errObj = err && typeof err === 'object' ? (err as Record<string, unknown>) : null;
  const body = errObj && errObj.body && typeof errObj.body === 'object' ? (errObj.body as Record<string, unknown>) : null;
  const status = typeof errObj?.status === 'number' ? errObj.status : null;
  const rawCode = typeof body?.code === 'string' ? body.code : typeof errObj?.code === 'string' ? errObj.code : '';
  const bodyMessage = typeof body?.message === 'string' && body.message.trim() ? body.message.trim() : null;
  const errMessage = err instanceof Error && err.message ? err.message : null;

  if (AMBIGUOUS_CODES.has(rawCode) || status === null || status >= 500) {
    return {
      kind: 'ambiguous',
      shouldRotateKey: false,
      code: rawCode || (status ? `HTTP_${status}` : 'NETWORK_OR_TIMEOUT'),
      message:
        'Không rõ trạng thái giao tin trên Pancake — hệ thống KHÔNG tự gửi lại để tránh gửi trùng. Hãy kiểm tra hội thoại trên Pancake trước khi soạn tin mới.',
    };
  }

  if (status === 409) {
    return {
      kind: 'ambiguous',
      shouldRotateKey: false,
      code: rawCode || 'HTTP_409',
      message: bodyMessage ?? errMessage ?? 'Yêu cầu gửi tin đang xung đột hoặc đang xử lý — vui lòng kiểm tra lại trước khi soạn tin mới.',
    };
  }

  return {
    kind: 'rejected',
    shouldRotateKey: DETERMINISTIC_REJECT_STATUSES.has(status),
    code: rawCode || `HTTP_${status}`,
    message: bodyMessage ?? errMessage ?? 'Không thể gửi tin nhắn qua Pancake.',
  };
}

export function formatOutboundDispatchStateBadge(state: string): { readonly label: string; readonly tone: 'confirmed' | 'ambiguous' | 'in_flight' | 'failed' } {
  if (state === 'CONFIRMED') return { label: 'Đã gửi', tone: 'confirmed' };
  if (state === 'AMBIGUOUS' || state === 'MANUAL_REVIEW_REQUIRED') return { label: 'Cần đối soát', tone: 'ambiguous' };
  if (state === 'PLANNED' || state === 'RESERVED' || state === 'DISPATCH_STARTED') {
    return { label: 'Đang xử lý', tone: 'in_flight' };
  }
  return { label: 'Thất bại', tone: 'failed' };
}
