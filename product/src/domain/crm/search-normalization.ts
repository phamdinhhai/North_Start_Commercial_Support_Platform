/**
 * Deterministic Vietnamese & contact-point search normalization (GR02-B-02).
 * Independent of OS/PostgreSQL locale (works identically on Alpine musl and Debian ICU).
 */
export function normalizeVietnameseSearchText(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/gu, '')
    .replace(/[đĐ]/gu, 'd')
    .toLowerCase()
    .replace(/\s+/gu, ' ')
    .trim();
}

export function extractSearchDigits(input: string): string {
  return input.replace(/[^0-9]/gu, '');
}

/** Expands Vietnamese local/international phone prefix variants (09xx <-> 849xx). */
export function phoneDigitVariants(input: string): readonly string[] {
  const digits = extractSearchDigits(input);
  if (digits.length < 3) return [];
  const variants = new Set<string>([digits]);
  if (digits.startsWith('0') && digits.length >= 4) {
    variants.add(`84${digits.slice(1)}`);
  } else if (digits.startsWith('84') && digits.length >= 5) {
    variants.add(`0${digits.slice(2)}`);
  }
  return [...variants];
}
