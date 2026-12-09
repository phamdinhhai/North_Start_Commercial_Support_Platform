/**
 * Pure display-name resolution helpers for authorized workspace members & assignees.
 * Preserves ADR-006 internal UUID authority in API payloads while preventing raw 36-char UUIDs
 * from leaking into daily operational UI copy (never invents or exposes extra PII).
 */

export interface AuthorizedAssigneeEntry {
  readonly userId: string;
  readonly role?: string | null;
  readonly baseRole?: string | null;
  readonly displayName?: string | null;
  readonly name?: string | null;
  readonly subject?: string | null;
  readonly identity?: {
    readonly subject?: string | null;
    readonly issuer?: string | null;
  } | null;
}

export interface SessionIdentityHint {
  readonly userId?: string | null;
  readonly displayName?: string | null;
  readonly role?: string | null;
}

export interface ResolveAssigneeOptions {
  readonly emptyLabel?: string;
  readonly includeRole?: boolean;
  readonly currentUserId?: string | null;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuidLike(value: string | null | undefined): boolean {
  return typeof value === 'string' && UUID_PATTERN.test(value.trim());
}

export function shortUserTag(id: string): string {
  const clean = id.trim().replace(/[^a-zA-Z0-9]/g, '');
  return (clean.slice(0, 6) || 'user').toLowerCase();
}

export function formatRoleLabelVi(role?: string | null): string {
  switch ((role ?? '').toLowerCase()) {
    case 'admin':
      return 'Admin';
    case 'manager':
      return 'Manager';
    case 'sales':
      return 'Sales';
    case 'viewer':
      return 'Viewer';
    default:
      return 'Nhân sự';
  }
}

export function buildAssigneeDirectory(
  entries: readonly AuthorizedAssigneeEntry[] = [],
  currentSession?: SessionIdentityHint | null,
): ReadonlyMap<string, AuthorizedAssigneeEntry> {
  const map = new Map<string, AuthorizedAssigneeEntry>();
  for (const entry of entries) {
    if (!entry?.userId) continue;
    map.set(entry.userId, entry);
  }
  if (currentSession?.userId) {
    const existing = map.get(currentSession.userId);
    map.set(currentSession.userId, {
      userId: currentSession.userId,
      role: existing?.role ?? existing?.baseRole ?? currentSession.role ?? undefined,
      baseRole: existing?.baseRole ?? currentSession.role ?? undefined,
      displayName: existing?.displayName ?? currentSession.displayName ?? undefined,
      name: existing?.name,
      subject: existing?.subject,
      identity: existing?.identity,
    });
  }
  return map;
}

function toLookupMap(
  directory?: ReadonlyMap<string, AuthorizedAssigneeEntry> | readonly AuthorizedAssigneeEntry[] | null,
): ReadonlyMap<string, AuthorizedAssigneeEntry> | undefined {
  if (!directory) return undefined;
  if (directory instanceof Map) return directory;
  return buildAssigneeDirectory(directory as readonly AuthorizedAssigneeEntry[]);
}

function pickHumanName(entry?: AuthorizedAssigneeEntry | null): string | undefined {
  const candidates = [entry?.displayName, entry?.name];
  for (const candidate of candidates) {
    const trimmed = typeof candidate === 'string' ? candidate.trim() : '';
    if (trimmed && !isUuidLike(trimmed)) return trimmed;
  }
  const subject = (entry?.identity?.subject ?? entry?.subject ?? '').trim();
  if (subject && !isUuidLike(subject)) return subject;
  return undefined;
}

export function resolveAssigneeDisplayName(
  userId: string | null | undefined,
  directory?: ReadonlyMap<string, AuthorizedAssigneeEntry> | readonly AuthorizedAssigneeEntry[] | null,
  options?: ResolveAssigneeOptions,
): string {
  const trimmedId = typeof userId === 'string' ? userId.trim() : '';
  if (!trimmedId) return options?.emptyLabel ?? 'Chưa phân công';

  const lookup = toLookupMap(directory);
  const entry = lookup?.get(trimmedId);
  const rawRole = entry?.role ?? entry?.baseRole ?? null;
  const roleText = rawRole ? formatRoleLabelVi(rawRole) : undefined;
  const humanName = pickHumanName(entry);

  let label: string;
  if (humanName) {
    label = options?.includeRole && roleText ? `${humanName} · ${roleText}` : humanName;
  } else if (!isUuidLike(trimmedId)) {
    label = options?.includeRole && roleText ? `${trimmedId} · ${roleText}` : trimmedId;
  } else {
    const prefix = roleText ?? 'Nhân sự';
    label = `${prefix} #${shortUserTag(trimmedId)}`;
  }

  if (options?.currentUserId && trimmedId === options.currentUserId) {
    return `${label} (Bạn)`;
  }
  return label;
}

export function formatWorkspaceMemberLabel(
  member: AuthorizedAssigneeEntry,
  matchedInvitationDisplayName?: string | null,
): string {
  const inviteName = typeof matchedInvitationDisplayName === 'string' ? matchedInvitationDisplayName.trim() : '';
  if (inviteName && !isUuidLike(inviteName)) return inviteName;

  const humanName = pickHumanName(member);
  if (humanName) return humanName;

  const idSource = (member.identity?.subject ?? member.subject ?? member.userId ?? '').trim();
  if (idSource && !isUuidLike(idSource)) return idSource;

  const prefix = formatRoleLabelVi(member.baseRole ?? member.role);
  return `${prefix} #${shortUserTag(idSource || member.userId || 'member')}`;
}

export function isEducationProfile(
  profile?: {
    readonly templateKey?: string | null;
    readonly starterKitKey?: string | null;
    readonly vertical?: string | null;
  } | null,
): boolean {
  const combined = `${profile?.templateKey ?? ''} ${profile?.starterKitKey ?? ''} ${profile?.vertical ?? ''}`.toLowerCase();
  return combined.includes('education') || combined.includes('edu_');
}

export function resolvePipelineHeading(
  profile?: {
    readonly templateKey?: string | null;
    readonly starterKitKey?: string | null;
    readonly vertical?: string | null;
  } | null,
  activePipelineName?: string | null,
): string {
  if (isEducationProfile(profile)) return 'Pipeline Tuyển sinh & Cơ hội';
  const trimmed = typeof activePipelineName === 'string' ? activePipelineName.trim() : '';
  if (trimmed && trimmed.toLowerCase() !== 'standard sales pipeline') return trimmed;
  return 'Pipeline & Cơ hội kinh doanh';
}
