/**
 * Client for the Symfony API. The bot authenticates with BOT_API_TOKEN; calls made
 * on behalf of a player add X-Discord-User-Id so the backend applies that player's
 * permissions (e.g. the character ownership voter).
 */
import type { ChannelAssignment } from './alertChannels.js';
import type { DailySummaryData } from './dailySummary.js';
import type { Duel, DuelList, PointsPeriod, PointsSummary } from './duels.js';
import type { LootReport } from './lootMessages.js';
import type { Presence } from './messages.js';

export interface CharacterRef {
  id: string;
  name: string;
  server_name?: string;
}

export interface Recipient {
  discord_user_id: string;
  characters: CharacterRef[];
}

export interface Monster {
  id: number;
  name: string;
  category: string;
}

export interface Boss {
  id: number;
  name: string;
  /** The places it is known to appear at. */
  spots: string[];
}

export interface BossReport {
  boss_id: number;
  server_name: string;
  location_description: string | null;
  additional_info: string | null;
  discord_guild_id: string | null;
  /** Reported by tagging the boss's role, so the alert does not ping it again. */
  role_tagged: boolean;
}

export interface SpawnReport {
  monster_id: number;
  server_name: string;
  city: string;
  location_description: string;
  additional_info: string | null;
  ttl_minutes: number;
  /** The server /warden was used in; the alert is posted there only. */
  discord_guild_id: string | null;
}

export interface ReportedSpawn {
  id: string;
  monster: { id: number; name: string };
  server_name: string;
  city: string | null;
  location_description: string;
  expires_at: string;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly problem: { detail?: string; code?: string; violations?: { property_path: string; title: string }[] } | null,
  ) {
    super(problem?.detail ?? `API responded with HTTP ${status}`);
  }

  get isDiscordNotLinked(): boolean {
    return this.status === 401 && this.problem?.code === 'discord_not_linked';
  }
}

export class ApiClient {
  constructor(
    private readonly baseUrl: string,
    private readonly botToken: string,
    private readonly timeoutMs = 10_000,
  ) {}

  async getRecipients(spawnId: string): Promise<Recipient[]> {
    const body = await this.request<{ recipients: Recipient[] }>('GET', `/internal/warden-spawns/${encodeURIComponent(spawnId)}/recipients`);
    return body.recipients;
  }

  /** Names on the website by Discord user id; players without an account (or a name) are left out. */
  async getPlayerNames(discordUserIds: string[]): Promise<Record<string, string>> {
    const query = new URLSearchParams({ discord_user_ids: discordUserIds.join(',') });
    const { players } = await this.request<{ players: { discord_user_id: string; name: string }[] }>('GET', `/internal/player-names?${query}`);
    return Object.fromEntries(players.map((player) => [player.discord_user_id, player.name]));
  }

  /** The full [OMW] / [No Need] lists of one alert (empty for one nobody clicked). */
  async getPresence(spawnId: string, messageId: string): Promise<Presence> {
    const body = await this.request<{ on_my_way: string[]; on_site: string[] }>('GET', this.presencePath(spawnId, messageId));
    return { onMyWay: body.on_my_way, onSite: body.on_site };
  }

  async savePresence(spawnId: string, messageId: string, presence: Presence): Promise<void> {
    await this.request('PUT', this.presencePath(spawnId, messageId), { on_my_way: presence.onMyWay, on_site: presence.onSite });
  }

  /** The full [OMW] / [On site] lists of one boss alert. */
  async getBossPresence(spawnId: string, messageId: string): Promise<Presence> {
    const body = await this.request<{ on_my_way: string[]; on_site: string[] }>('GET', this.presencePath(spawnId, messageId, 'boss-spawns'));
    return { onMyWay: body.on_my_way, onSite: body.on_site };
  }

  /** `names`: Discord names of the players, for the history on the website. */
  async saveBossPresence(spawnId: string, messageId: string, presence: Presence, names: Record<string, string>): Promise<void> {
    await this.request('PUT', this.presencePath(spawnId, messageId, 'boss-spawns'), { on_my_way: presence.onMyWay, on_site: presence.onSite, names });
  }

  private presencePath(spawnId: string, messageId: string, reports: 'warden-spawns' | 'boss-spawns' = 'warden-spawns'): string {
    return `/internal/${reports}/${encodeURIComponent(spawnId)}/presence/${encodeURIComponent(messageId)}`;
  }

  /** The channels admins chose on the website per server and world. */
  async getAlertChannels(): Promise<ChannelAssignment[]> {
    return (await this.request<{ alert_channels: ChannelAssignment[] }>('GET', '/internal/alert-channels')).alert_channels;
  }

  /** The same for the Nemesis bosses' channels. */
  async getBossChannels(): Promise<ChannelAssignment[]> {
    return (await this.request<{ boss_channels?: ChannelAssignment[] }>('GET', '/internal/alert-channels')).boss_channels ?? [];
  }

  /** The same for the channels that get the loot screenshots. */
  async getLootChannels(): Promise<ChannelAssignment[]> {
    return (await this.request<{ loot_channels?: ChannelAssignment[] }>('GET', '/internal/alert-channels')).loot_channels ?? [];
  }

  /** The player's latest boss reports, with the loot they asked for or still can ask for. */
  async getLootReports(discordUserId: string): Promise<LootReport[]> {
    return (await this.request<{ reports: LootReport[] }>('GET', `/internal/boss-loot?${new URLSearchParams({ discord_user_id: discordUserId })}`)).reports;
  }

  async getLoot(spawnId: string): Promise<LootReport> {
    return this.request('GET', this.lootPath(spawnId));
  }

  /** The reporter asks for loot screenshots; `notify` are the players to message. */
  async askForLoot(spawnId: string, reporterId: string, guildId: string): Promise<LootReport & { notify: string[] }> {
    return this.request('POST', this.lootPath(spawnId, 'ask'), { discord_user_id: reporterId, guild_id: guildId });
  }

  /** `add`: Discord user id => name. Only players new to the list are in `notify`. */
  async changeLootPlayers(spawnId: string, reporterId: string, change: { add?: Record<string, string>; remove?: string[] }): Promise<LootReport & { notify: string[] }> {
    return this.request('POST', this.lootPath(spawnId, 'players'), { discord_user_id: reporterId, ...change });
  }

  /** `requestedBy` null: the automatic reminder. */
  async remindAboutLoot(spawnId: string, requestedBy: string | null): Promise<LootReport & { notify: string[] }> {
    return requestedBy === null
      ? this.request('POST', this.lootPath(spawnId, 'auto-remind'))
      : this.request('POST', this.lootPath(spawnId, 'remind'), { discord_user_id: requestedBy });
  }

  /** The player has no screenshot to add. */
  async declineLoot(spawnId: string, playerId: string, answer: 'NO_LOOT' | 'ABSENT'): Promise<LootReport> {
    return this.request('POST', this.lootPath(spawnId, 'decline'), { discord_user_id: playerId, answer });
  }

  /** The requests that ended in this time with a screenshot still missing. */
  async getEndedLoot(since: Date, until: Date): Promise<LootReport[]> {
    const query = new URLSearchParams({ since: since.toISOString(), until: until.toISOString() });
    return (await this.request<{ reports: LootReport[] }>('GET', `/internal/boss-loot/ended?${query}`)).reports;
  }

  async markLootUnreachable(spawnId: string, players: string[]): Promise<LootReport> {
    return this.request('POST', this.lootPath(spawnId, 'unreachable'), { players });
  }

  /** Records posted screenshots; `previous` is the player's earlier message, now replaced. */
  async saveLootScreenshot(
    spawnId: string,
    player: { id: string; name: string },
    message: { channelId: string; id: string },
  ): Promise<{ previous: { channel_id: string; message_id: string } | null }> {
    return this.request('POST', this.lootPath(spawnId, 'screenshots'), {
      discord_user_id: player.id,
      name: player.name,
      channel_id: message.channelId,
      message_id: message.id,
    });
  }

  private lootPath(spawnId: string, action?: string): string {
    return `/internal/boss-loot/${encodeURIComponent(spawnId)}${action ? `/${action}` : ''}`;
  }

  async getBosses(): Promise<Boss[]> {
    return (await this.request<{ bosses: Boss[] }>('GET', '/bosses')).bosses;
  }

  /** Reports a Nemesis boss for a player, who needs no account; the backend then publishes boss.spawned. */
  async reportBoss(reporter: { id: string; name: string }, report: BossReport): Promise<void> {
    await this.request('POST', '/internal/boss-spawns', { ...report, discord_user_id: reporter.id, discord_name: reporter.name });
  }

  async getActiveBosses(serverName: string): Promise<{ boss: { id: number } }[]> {
    const query = new URLSearchParams({ server_name: serverName });
    return (await this.request<{ boss_spawns: { boss: { id: number } }[] }>('GET', `/internal/boss-spawns?${query}`)).boss_spawns;
  }

  async killBoss(discordUserId: string, spawnId: string): Promise<void> {
    await this.request('POST', `/boss-spawns/${encodeURIComponent(spawnId)}/kill`, undefined, discordUserId);
  }

  /** What happened on each world between `since` and `until`. */
  async getSummary(since: Date, until: Date): Promise<DailySummaryData> {
    return this.request('GET', `/internal/daily-summary?${new URLSearchParams({ since: since.toISOString(), until: until.toISOString() })}`);
  }

  async getMonsters(): Promise<Monster[]> {
    return (await this.request<{ monsters: Monster[] }>('GET', '/monsters')).monsters;
  }

  /** The player's characters, optionally only those on one world. */
  async getCharacters(discordUserId: string, serverName?: string): Promise<CharacterRef[]> {
    const query = serverName ? `?${new URLSearchParams({ server_name: serverName })}` : '';
    const body = await this.request<{ characters: CharacterRef[] }>('GET', `/characters${query}`, undefined, discordUserId);
    return body.characters;
  }

  async getWorlds(): Promise<string[]> {
    return (await this.request<{ worlds: string[] }>('GET', '/worlds')).worlds;
  }

  async getCities(): Promise<string[]> {
    return (await this.request<{ cities: string[] }>('GET', '/cities')).cities;
  }

  /** Reports a Warden as the linked player; the backend then publishes the alert event. */
  async reportSpawn(discordUserId: string, report: SpawnReport): Promise<ReportedSpawn> {
    return this.request('POST', '/warden-spawns', report, discordUserId);
  }

  /** Closes the report early (the Warden is dead); the backend then publishes warden.killed. */
  async killSpawn(discordUserId: string, spawnId: string): Promise<void> {
    await this.request('POST', `/warden-spawns/${encodeURIComponent(spawnId)}/kill`, undefined, discordUserId);
  }

  /** @returns true when the kill was recorded now, false when it already existed */
  /** The monsters one of the player's characters has in its bestiary. */
  async getKilledMonsterIds(discordUserId: string, characterId: string): Promise<number[]> {
    const body = await this.request<{ monster_ids: number[] }>('GET', `/characters/${encodeURIComponent(characterId)}/killed-monsters`, undefined, discordUserId);
    return body.monster_ids;
  }

  async markKilled(discordUserId: string, characterId: string, monsterId: number): Promise<boolean> {
    const { status } = await this.requestWithStatus(
      'POST',
      `/characters/${encodeURIComponent(characterId)}/killed-monsters`,
      { monster_id: monsterId },
      discordUserId,
    );
    return status === 201;
  }

  /** The player's open duel, recent ones and their record. */
  async getDuels(discordUserId: string): Promise<DuelList> {
    return this.request('GET', '/duels', undefined, discordUserId);
  }

  async createDuel(
    discordUserId: string,
    challenge: { opponent_discord_user_id: string; minutes: number; stake: number; discord_channel_id: string | null },
  ): Promise<Duel> {
    return this.request('POST', '/duels', challenge, discordUserId);
  }

  async acceptDuel(discordUserId: string, duelId: string): Promise<Duel> {
    return this.request('POST', `/duels/${encodeURIComponent(duelId)}/accept`, undefined, discordUserId);
  }

  /** The opponent declines, or the challenger takes the challenge back. */
  async declineDuel(discordUserId: string, duelId: string): Promise<Duel> {
    return this.request('POST', `/duels/${encodeURIComponent(duelId)}/decline`, undefined, discordUserId);
  }

  /** The message showing the challenge, so the result can update it. */
  async attachDuelMessage(duelId: string, channelId: string, messageId: string): Promise<void> {
    await this.request('PUT', `/internal/duels/${encodeURIComponent(duelId)}/message`, { channel_id: channelId, message_id: messageId });
  }

  async getPoints(discordUserId: string, period: PointsPeriod): Promise<PointsSummary> {
    return this.request('GET', `/points?${new URLSearchParams({ period })}`, undefined, discordUserId);
  }

  async linkDiscord(code: string, discordUserId: string): Promise<{ display_name: string }> {
    return this.request('POST', '/internal/discord-links', { code, discord_user_id: discordUserId });
  }

  private async request<T>(method: string, path: string, body?: unknown, actingDiscordUserId?: string): Promise<T> {
    return (await this.requestWithStatus<T>(method, path, body, actingDiscordUserId)).data;
  }

  private async requestWithStatus<T>(
    method: string,
    path: string,
    body?: unknown,
    actingDiscordUserId?: string,
  ): Promise<{ status: number; data: T }> {
    const headers: Record<string, string> = {
      Accept: 'application/json',
      Authorization: `Bearer ${this.botToken}`,
    };
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    if (actingDiscordUserId !== undefined) {
      headers['X-Discord-User-Id'] = actingDiscordUserId;
    }

    const response = await fetch(`${this.baseUrl}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(this.timeoutMs),
    });

    const text = await response.text();
    const data = text === '' ? null : (JSON.parse(text) as unknown);

    if (!response.ok) {
      throw new ApiError(response.status, data as ApiError['problem']);
    }
    return { status: response.status, data: data as T };
  }
}
