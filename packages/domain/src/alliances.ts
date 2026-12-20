import type { WorldEvent } from './models.js';

function pairKey(a: string, b: string): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

/** Event metadata that ends an alliance between the event's two empires. */
export const ALLIANCE_DISSOLVED = { dissolved: true } as const;

/**
 * Alliances in force in a year, as sorted `a|b` keys. An ALLIANCE event
 * (actor + target) joins two empires; one with `metadata.dissolved` ends it.
 */
export function alliancesAt(
  events: readonly WorldEvent[],
  year: number,
): Set<string> {
  const pairs = new Set<string>();
  const ordered = events
    .filter((event) => event.type === 'ALLIANCE' && event.year <= year)
    .sort((a, b) => a.year - b.year || a.sequence - b.sequence);
  for (const event of ordered) {
    if (!event.actorEmpireId || !event.targetEmpireId) continue;
    const key = pairKey(event.actorEmpireId, event.targetEmpireId);
    if (event.metadata.dissolved === true) pairs.delete(key);
    else pairs.add(key);
  }
  return pairs;
}

export function areAllied(
  pairs: ReadonlySet<string>,
  a: string,
  b: string,
): boolean {
  return pairs.has(pairKey(a, b));
}

export function alliesOf(
  pairs: ReadonlySet<string>,
  empireId: string,
): string[] {
  const allies: string[] = [];
  for (const key of pairs) {
    const [a, b] = key.split('|') as [string, string];
    if (a === empireId) allies.push(b);
    else if (b === empireId) allies.push(a);
  }
  return allies;
}
