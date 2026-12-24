import { BankId, BankPads, PadSample, ProjectBanks } from '../types/sp404';

/**
 * Small, allocation-light text normalisation for the pad filter.
 * Accents are removed so "Repercussion" also matches "répercussion".
 */
export function normalizePadSearch(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

/** Build the searchable text for one pad: name, original filename and A01/A1. */
export function padSearchText(
  sample: PadSample | null | undefined,
  bank: BankId,
  padNumber: number
): string {
  const shortLabel = `${bank}${padNumber}`;
  const paddedLabel = `${bank}${String(padNumber).padStart(2, '0')}`;
  const parts = [
    shortLabel,
    paddedLabel,
    sample?.name || '',
    sample?.originalFileName || '',
  ];
  return normalizePadSearch(parts.join(' '));
}

/** Every whitespace-separated token must match (AND search). */
export function padMatchesQuery(
  sample: PadSample | null | undefined,
  bank: BankId,
  padNumber: number,
  query: string
): boolean {
  const normalized = normalizePadSearch(query);
  if (!normalized) return true;
  // Empty pads have no searchable audio identity; keep them out of results
  // even when the query looks like a bank/pad label.
  if (!sample) return false;
  const haystack = padSearchText(sample, bank, padNumber);
  return normalized.split(/\s+/).every((token) => haystack.includes(token));
}

/** Count matches across the banks/pad count of the active device profile. */
export function countPadMatches(
  banks: ProjectBanks,
  availableBanks: BankId[],
  padCount: number,
  query: string
): number {
  if (!normalizePadSearch(query)) return 0;
  let count = 0;
  for (const bank of availableBanks) {
    const pads: BankPads = banks[bank] || {};
    for (let pad = 1; pad <= padCount; pad++) {
      if (padMatchesQuery(pads[pad], bank, pad, query)) count++;
    }
  }
  return count;
}
