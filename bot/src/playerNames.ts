import type { Client } from 'discord.js';
import type { ApiClient } from './api.js';

/** Long enough for a rush of clicks on one alert, short enough for a changed name to show up. */
const REMEMBER_MS = 10 * 60_000;

/**
 * What players are called in the alerts: their name on the website, else (no account
 * there, or one that has no name) their Discord name. Plain text instead of a mention.
 */
export class PlayerNames {
  private readonly known = new Map<string, { name: string; until: number }>();

  constructor(
    private readonly api: Pick<ApiClient, 'getPlayerNames'>,
    private readonly client: Pick<Client, 'users'> | null,
    private readonly now: () => number = Date.now,
  ) {}

  /** Discord user id => name. Never fails: a player nobody could name is left out. */
  async of(ids: string[]): Promise<Record<string, string>> {
    for (const [id, { until }] of this.known) {
      if (until <= this.now()) this.known.delete(id);
    }
    const names: Record<string, string> = {};
    const unknown: string[] = [];
    for (const id of new Set(ids)) {
      const known = this.known.get(id);
      if (known) names[id] = known.name;
      else unknown.push(id);
    }
    if (unknown.length === 0) return names;

    const site = await this.api.getPlayerNames(unknown).catch((error: Error) => {
      console.warn('[names] Could not load the names from the website, using those on Discord:', error.message);
      return null;
    });
    await Promise.all(
      unknown.map(async (id) => {
        const name = site?.[id] || (await this.client?.users.fetch(id).catch(() => null))?.displayName;
        if (!name) return;
        names[id] = name;
        // Not remembered while the website does not answer, so its names are back as soon as it is.
        if (site) this.known.set(id, { name, until: this.now() + REMEMBER_MS });
      }),
    );
    return names;
  }

  /** The event with its reporter named, for accounts the backend has no name for. */
  async nameReporter<T extends { reported_by_discord_user_id: string | null; reported_by_name: string | null }>(event: T): Promise<T> {
    const id = event.reported_by_discord_user_id;
    return event.reported_by_name || !id ? event : { ...event, reported_by_name: (await this.of([id]))[id] ?? null };
  }

  /** The same for whoever marked it dead. */
  async nameKiller<T extends { killed_by_discord_user_id: string | null; killed_by_name: string | null }>(event: T): Promise<T> {
    const id = event.killed_by_discord_user_id;
    return event.killed_by_name || !id ? event : { ...event, killed_by_name: (await this.of([id]))[id] ?? null };
  }
}
