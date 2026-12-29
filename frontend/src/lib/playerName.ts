import type { HistoryEntry } from '../api/types';

/** A player by their characters on that world, else by their Discord name. */
export function playerName(by: HistoryEntry['reported_by'], unknown = 'a deleted account'): string {
  if (by.characters.length) return by.discord_name ? `${by.characters.join(', ')} (${by.discord_name})` : by.characters.join(', ');
  return by.discord_name ?? unknown;
}
