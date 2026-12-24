import type { Character } from '../api/types';

/** The world where the player has the most characters (ties: alphabetical); '' without any. */
export function homeWorld(characters: Character[]): string {
  const counts = new Map<string, number>();
  for (const c of characters) counts.set(c.server_name, (counts.get(c.server_name) ?? 0) + 1);
  return [...counts].sort(([a, x], [b, y]) => y - x || a.localeCompare(b))[0]?.[0] ?? '';
}
