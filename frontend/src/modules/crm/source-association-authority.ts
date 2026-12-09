export interface SourceAssociationLeadOption {
  leadId: string;
  id?: string;
  displayName?: string;
  ownerUserId?: string | null;
}

export interface SourceAssociationAuthority {
  canMutate: boolean;
  reasonCode:
    | 'AUTHORIZED'
    | 'NOT_ADMIN'
    | 'CURRENT_LEAD_OWNER_UNKNOWN'
    | 'CURRENT_LEAD_NOT_OWNER'
    | 'TARGET_NOT_SELECTED'
    | 'TARGET_OWNER_UNKNOWN'
    | 'TARGET_NOT_OWNER';
  message: string;
}

export interface SourceAssociationCommandError {
  status?: number;
  message?: string;
  body?: { code?: string; message?: string };
}

function normalizedId(value?: string | null): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

export function optionLeadId(item: SourceAssociationLeadOption): string {
  return item.leadId ?? item.id ?? '';
}

export function evaluateCurrentLeadSourceAuthority(input: {
  role?: string;
  actorUserId?: string | null;
  currentLeadOwnerUserId?: string | null;
}): SourceAssociationAuthority {
  if (input.role !== 'admin') {
    return {
      canMutate: false,
      reasonCode: 'NOT_ADMIN',
      message: 'Chỉ Admin đồng thời là chủ sở hữu Lead mới được ghi lệnh liên kết nguồn. Backend luôn kiểm tra lại quyền.',
    };
  }
  const actor = normalizedId(input.actorUserId);
  const currentOwner = normalizedId(input.currentLeadOwnerUserId);
  if (!actor || !currentOwner) {
    return {
      canMutate: false,
      reasonCode: 'CURRENT_LEAD_OWNER_UNKNOWN',
      message: 'Chưa xác định được chủ sở hữu hiện tại của Lead này (UNKNOWN) nên lệnh liên kết bị khóa để fail-closed. Backend luôn kiểm tra lại quyền.',
    };
  }
  if (currentOwner !== actor) {
    return {
      canMutate: false,
      reasonCode: 'CURRENT_LEAD_NOT_OWNER',
      message: `Lead hiện tại đang do ${currentOwner} phụ trách. Chỉ Admin là chủ sở hữu hiện tại của Lead mới được sửa liên kết nguồn; quyền Admin không vượt qua quyền sở hữu Lead.`,
    };
  }
  return {
    canMutate: true,
    reasonCode: 'AUTHORIZED',
    message: 'Bạn là Admin và chủ sở hữu hiện tại của Lead này. Backend vẫn kiểm tra lại quyền sở hữu khi ghi lệnh.',
  };
}

export function evaluateTargetLinkAuthority(input: {
  role?: string;
  actorUserId?: string | null;
  currentLeadOwnerUserId?: string | null;
  targetLead?: SourceAssociationLeadOption | null;
}): SourceAssociationAuthority {
  const currentAuthority = evaluateCurrentLeadSourceAuthority({
    role: input.role,
    actorUserId: input.actorUserId,
    currentLeadOwnerUserId: input.currentLeadOwnerUserId,
  });
  if (!currentAuthority.canMutate) return currentAuthority;
  if (!input.targetLead) {
    return {
      canMutate: false,
      reasonCode: 'TARGET_NOT_SELECTED',
      message: 'Chọn Lead đích bạn đang sở hữu để bật thao tác Link. Quyền Admin không thể Link vào Lead thuộc người phụ trách khác.',
    };
  }
  const actor = normalizedId(input.actorUserId)!;
  const targetOwner = normalizedId(input.targetLead.ownerUserId);
  if (!targetOwner) {
    return {
      canMutate: false,
      reasonCode: 'TARGET_OWNER_UNKNOWN',
      message: 'Không xác định được chủ sở hữu Lead đích (UNKNOWN) nên nút Link bị khóa để fail-closed. Backend luôn kiểm tra lại quyền.',
    };
  }
  if (targetOwner !== actor) {
    return {
      canMutate: false,
      reasonCode: 'TARGET_NOT_OWNER',
      message: `Không thể Link tới Lead đích vì Lead đích đang thuộc chủ sở hữu ${targetOwner}. Chỉ Admin là chủ sở hữu của cả Lead nguồn và Lead đích mới được phép Link.`,
    };
  }
  return {
    canMutate: true,
    reasonCode: 'AUTHORIZED',
    message: 'Bạn là chủ sở hữu của cả Lead nguồn và Lead đích. Backend vẫn xác thực lại quyền sở hữu và phiên bản khi gửi lệnh Link.',
  };
}

export function formatSourceAssociationOptionLabel(
  item: SourceAssociationLeadOption,
  actorUserId?: string | null,
): string {
  const name = item.displayName ?? optionLeadId(item);
  const owner = normalizedId(item.ownerUserId);
  const actor = normalizedId(actorUserId);
  if (!owner) return `${name} (chủ sở hữu: UNKNOWN — không thể Link)`;
  if (actor && owner === actor) return `${name} (bạn sở hữu)`;
  return `${name} (chủ sở hữu: ${owner} — chỉ đọc)`;
}

export function formatSourceAssociationCommandError(error: SourceAssociationCommandError): string {
  const code = error?.body?.code;
  if (error?.status === 403 && code === 'NOT_OWNER') {
    return 'Backend từ chối (403 NOT_OWNER): chỉ chủ sở hữu hiện tại của các Lead liên quan mới được phép Link/Unlink/Reject. Quyền Admin không ghi đè quyền sở hữu Lead.';
  }
  if (error?.status === 403) {
    return `Backend từ chối (403${code ? ` ${code}` : ''}): bạn không có quyền ghi lệnh liên kết nguồn trên Lead này.`;
  }
  return error?.message ?? 'Lệnh liên kết nguồn bị từ chối.';
}
