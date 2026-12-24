import { Mk2Project } from './mk2Storage';

/**
 * A slot is a valid LIVE load/overwrite target only when the latest catalog
 * row is an integer slot in 1..16, occupied, has a verified usable sample
 * count > 0, and was not marked unreadable/unchecked/suspect.
 */
export function isValidMk2Target(projects: Mk2Project[], index: number): boolean {
  if (!Number.isInteger(index) || index < 1 || index > 16) return false;
  const row = projects.find((p) => p.index === index);
  return (
    !!row &&
    row.occupied === true &&
    typeof row.samples === 'number' &&
    Number.isFinite(row.samples) &&
    row.samples > 0 &&
    !row.unreadable &&
    !row.unchecked &&
    !row.suspect
  );
}

/**
 * Effective picker selection: the user's click when that row is still valid,
 * else the current MK2 project when it is valid, else null. Never clamps an
 * unknown/stale index (including 0) to slot 1.
 */
export function resolveMk2PickerSelection(
  projects: Mk2Project[],
  current: number,
  selected: number | null
): number | null {
  if (selected != null && isValidMk2Target(projects, selected)) return selected;
  if (isValidMk2Target(projects, current)) return current;
  return null;
}

export type Mk2SlotStatus = 'unreadable' | 'unchecked' | 'suspect' | 'occupied' | 'empty';

/**
 * Display priority for a catalog row: unreadable/unchecked/suspect must win
 * over `occupied`, because error rows are emitted with occupied=false and
 * must never be labelled "Empty" in LIVE, Storage or Backup.
 */
export function mk2SlotStatus(project: Mk2Project | undefined): Mk2SlotStatus {
  if (!project) return 'empty';
  if (project.unreadable) return 'unreadable';
  if (project.unchecked) return 'unchecked';
  if (project.suspect) return 'suspect';
  if (project.occupied) return 'occupied';
  return 'empty';
}
