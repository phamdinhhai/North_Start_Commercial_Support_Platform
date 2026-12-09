export function parseWorkspaceAllowlist(raw: string | undefined): readonly string[] {
  if (!raw?.trim()) return [];
  const entries = raw.split(',').map((entry) => entry.trim());
  if (entries.some((entry) => !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(entry))) return [];
  return Object.freeze([...new Set(entries)]);
}
