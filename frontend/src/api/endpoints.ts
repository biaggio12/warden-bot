import { api } from './client';
import type { BossRoleSettings, MissingLootState, AdminActionEntry, AdminDuel, DeadClickPair, DuelPair, MyReports, DuelReport, HistoryPage, AlertChannelSettings, AlertKind, AuthResponse, Boss, BossSpawn, BossStats, ChannelKind, Character, DiscordConfig, DiscordGuild, Me, Monster, Player, PlayerReports, Stats, StatsPeriod, StatsRange, WardenSpawn } from './types';

const periodQuery = (period: StatsPeriod, range?: StatsRange) =>
  period === 'custom' && range ? `period=custom&from=${range.from}&to=${range.to}` : `period=${period}`;

interface HistoryFilter {
  serverName?: string;
  monsterId?: number;
  reporterId?: number;
  from?: string;
  until?: string;
  before?: string;
}

function historyQuery(filter: HistoryFilter, creatureParam: 'monster_id' | 'boss_id'): string {
  const query = new URLSearchParams();
  if (filter.serverName) query.set('server_name', filter.serverName);
  if (filter.monsterId) query.set(creatureParam, String(filter.monsterId));
  if (filter.reporterId) query.set('reporter_id', String(filter.reporterId));
  if (filter.from) query.set('from', filter.from);
  if (filter.until) query.set('until', filter.until);
  if (filter.before) query.set('before', filter.before);
  const qs = query.toString();
  return qs ? `?${qs}` : '';
}

export const endpoints = {
  login: (email: string, password: string) => api<AuthResponse>('POST', '/auth/login', { email, password }),
  register: (email: string, password: string) => api<AuthResponse>('POST', '/auth/register', { email, password }),
  me: () => api<Me>('GET', '/me'),
  discordConfig: () => api<DiscordConfig>('GET', '/auth/discord'),
  /** Logged out: logs in (token returned). Logged in: links Discord to the account (no token). */
  discordAuth: (code: string) => api<AuthResponse | { user: Me }>('POST', '/auth/discord', { code }),
  /** Admins and moderators only (403 for everyone else). */
  players: () => api<{ users: Player[] }>('GET', '/admin/users').then((r) => r.users),
  /** Admin actions on another player's account; each answers with the updated row. */
  admin: {
    /** `reason`: why, kept in the admin history (optional). */
    block: (id: number, reason?: string) => api<Player>('POST', `/admin/users/${id}/block`, { reason }),
    unblock: (id: number, reason?: string) => api<Player>('POST', `/admin/users/${id}/unblock`, { reason }),
    unlinkDiscord: (id: number) => api<Player>('POST', `/admin/users/${id}/unlink-discord`),
    deleteUser: (id: number, reason?: string) => api<void>('DELETE', `/admin/users/${id}`, { reason }),
    addCharacter: (id: number, name: string, serverName: string) =>
      api<Player>('POST', `/admin/users/${id}/characters`, { name, server_name: serverName }),
    deleteCharacter: (id: number, characterId: string) => api<Player>('DELETE', `/admin/users/${id}/characters/${characterId}`),
    /** A new temporary password, returned once. */
    resetPassword: (id: number) => api<{ password: string; user: Player }>('POST', `/admin/users/${id}/reset-password`),
    /** `from` / `until`: ISO date-times; the stats count only the reports in between (last 7 / 30 days excepted). */
    reports: (id: number, window: { from?: string; until?: string } = {}) => {
      const query = new URLSearchParams(window).toString();
      return api<PlayerReports>('GET', `/admin/users/${id}/reports${query ? `?${query}` : ''}`);
    },
    /** The same for the player's Nemesis reports. */
    bossReports: (id: number, window: { from?: string; until?: string } = {}) =>
      api<PlayerReports>('GET', `/admin/users/${id}/reports?${new URLSearchParams({ ...window, kind: 'boss' })}`),
    grantModerator: (id: number) => api<Player>('POST', `/admin/users/${id}/moderator`),
    revokeModerator: (id: number) => api<Player>('DELETE', `/admin/users/${id}/moderator`),
    /** Answers with the reporter's updated row (null when their account is gone). */
    deleteReport: (spawnId: string, reason?: string) => api<{ user: Player | null }>('DELETE', `/admin/reports/${spawnId}`, { reason }),
    deleteBossReport: (spawnId: string, reason?: string) => api<{ user: Player | null }>('DELETE', `/admin/reports/${spawnId}?kind=boss`, { reason }),
    /** Staff only: loot screenshots still missing 24 hours after they were asked for. */
    missingLoot: () => api<MissingLootState>('GET', '/admin/missing-loot'),
    excuseLoot: (spawnId: string, playerId: string) => api<MissingLootState>('POST', `/admin/missing-loot/${spawnId}/players/${playerId}/excuse`),
    takeBossRole: (spawnId: string, playerId: string) => api<MissingLootState>('POST', `/admin/missing-loot/${spawnId}/players/${playerId}/take-role`),
    giveBossRoleBack: (guildId: string, serverName: string, playerId: string) =>
      api<MissingLootState>('POST', `/admin/missing-loot/taken-roles/${guildId}/${encodeURIComponent(serverName)}/${playerId}/give-back`),
    /** Staff only: the role that opens the boss channels, per server and world. */
    bossRoles: () => api<BossRoleSettings>('GET', '/admin/boss-roles'),
    /** `roleId` null: none. */
    setBossRole: (guildId: string, serverName: string, roleId: string | null) =>
      api<BossRoleSettings>('PUT', '/admin/boss-roles', { guild_id: guildId, server_name: serverName, role_id: roleId }),
    /** Every role of the server whose members see the bosses on the website. */
    setBossViewRoles: (guildId: string, roleIds: string[]) =>
      api<BossRoleSettings>('PUT', '/admin/boss-roles/view', { guild_id: guildId, role_ids: roleIds }),
    actions: () => api<{ actions: AdminActionEntry[] }>('GET', '/admin/actions').then((r) => r.actions),
    /** `from` / `until`: ISO date-times; `userId`: only that player's duels. */
    duels: (filter: { from?: string; until?: string; userId?: number } = {}) => {
      const query = new URLSearchParams();
      if (filter.from) query.set('from', filter.from);
      if (filter.until) query.set('until', filter.until);
      if (filter.userId) query.set('user_id', String(filter.userId));
      const qs = query.toString();
      return api<{ from: string; until: string; duels: AdminDuel[]; truncated: boolean; pairs: DuelPair[] }>('GET', `/admin/duels${qs ? `?${qs}` : ''}`);
    },
    /** Flagged Dead-click and duel pairs of the last `days` days, for the summary at the top of the Players tab. */
    flags: () => api<{ days: number; dead_click_pairs: number; duel_pairs: number }>('GET', '/admin/flags'),
    /** Who closes whose reports with [Dead]; `from` / `until`: ISO date-times, `userId`: pairs with that player. */
    deadClicks: (filter: { from?: string; until?: string; userId?: number } = {}) => {
      const query = new URLSearchParams();
      if (filter.from) query.set('from', filter.from);
      if (filter.until) query.set('until', filter.until);
      if (filter.userId) query.set('user_id', String(filter.userId));
      const qs = query.toString();
      return api<{ from: string; until: string; pairs: DeadClickPair[] }>('GET', `/admin/dead-clicks${qs ? `?${qs}` : ''}`);
    },
    duelDetails: (id: string) => api<{ duel: AdminDuel; reports: DuelReport[] }>('GET', `/admin/duels/${id}`),
    /** Staff only. `refresh` reads the channels from Discord again. */
    alertChannels: (refresh = false, kind: ChannelKind = 'warden') =>
      api<AlertChannelSettings>('GET', `/admin/alert-channels?kind=${kind}${refresh ? '&refresh=1' : ''}`),
    setAlertChannel: (guildId: string, serverName: string, channelId: string, kind: ChannelKind = 'warden') =>
      api<AlertChannelSettings>('PUT', `/admin/alert-channels?kind=${kind}`, { guild_id: guildId, server_name: serverName, channel_id: channelId }),
    /** Staff only: the bot posts "down for a moment" in every alert channel. */
    botMaintenance: (minutes: number | null, message: string | null) =>
      api<{ back_at: string | null }>('POST', '/admin/bot-maintenance', { minutes, message }),
    /** Staff only: the bot posts "back" in every alert channel. */
    botBackOnline: (message: string | null) => api<unknown>('POST', '/admin/bot-back-online', { message }),
    /** Back to the channel named <prefix><world>. */
    resetAlertChannel: (guildId: string, serverName: string, kind: ChannelKind = 'warden') =>
      api<AlertChannelSettings>('DELETE', `/admin/alert-channels/${guildId}/${encodeURIComponent(serverName)}?kind=${kind}`),
  },
  changePassword: (currentPassword: string, newPassword: string) =>
    api<void>('PUT', '/me/password', { current_password: currentPassword, new_password: newPassword }),
  discordLinkCode: () => api<{ code: string; expires_at: string }>('POST', '/me/discord-link-code'),

  worlds: () => api<{ worlds: string[] }>('GET', '/worlds').then((r) => r.worlds),
  cities: () => api<{ cities: string[] }>('GET', '/cities').then((r) => r.cities),
  monsters: () => api<{ monsters: Monster[] }>('GET', '/monsters').then((r) => r.monsters),

  characters: () => api<{ characters: Character[] }>('GET', '/characters').then((r) => r.characters),
  createCharacter: (name: string, serverName: string) =>
    api<Character>('POST', '/characters', { name, server_name: serverName }),
  deleteCharacter: (id: string) => api<void>('DELETE', `/characters/${id}`),

  killedMonsters: (characterId: string, signal?: AbortSignal) =>
    api<{ monster_ids: number[] }>('GET', `/characters/${characterId}/killed-monsters`, undefined, signal).then((r) => r.monster_ids),
  updateKilledMonsters: (characterId: string, add: number[], remove: number[]) =>
    api<{ monster_ids: number[] }>('PUT', `/characters/${characterId}/killed-monsters`, { add, remove }).then((r) => r.monster_ids),

  bosses: () => api<{ bosses: Boss[] }>('GET', '/bosses').then((r) => r.bosses),
  activeBosses: (serverName: string) =>
    api<{ boss_spawns: BossSpawn[] }>('GET', `/boss-spawns?server_name=${encodeURIComponent(serverName)}`).then((r) => r.boss_spawns),
  reportBoss: (payload: {
    boss_id: number;
    server_name: string;
    /** null: the boss's usual spot(s). */
    location_description: string | null;
    additional_info: string | null;
    /** Only this Discord server gets the alert; null = every server the player is in. */
    discord_guild_id: string | null;
  }) => api<BossSpawn>('POST', '/boss-spawns', payload),
  /** Any player may say a boss is dead; it closes the report for everyone. */
  killBoss: (id: string) => api<BossSpawn>('POST', `/boss-spawns/${id}/kill`),

  /** The bot messages those whose loot screenshots are missing, each once; only for the boss's reporter and staff. */
  remindAboutLoot: (id: string) => api<{ players: number }>('POST', `/boss-spawns/${id}/loot/remind`),
  /** Past boss reports, filtered like `history`; `monsterId` is the boss. */
  bossHistory: (filter: HistoryFilter) =>
    api<{ boss_spawns: HistoryPage['warden_spawns']; next_before: string | null }>('GET', `/boss-spawns/history${historyQuery(filter, 'boss_id')}`).then(
      (r): HistoryPage => ({ warden_spawns: r.boss_spawns, next_before: r.next_before }),
    ),
  bossReporters: () => api<{ reporters: { id: number; name: string }[] }>('GET', '/boss-spawns/reporters').then((r) => r.reporters),
  bossStats: (period: StatsPeriod, range?: StatsRange) => api<BossStats>('GET', `/boss-spawns/stats?${periodQuery(period, range)}`),

  activeSpawns: (serverName?: string) =>
    api<{ warden_spawns: WardenSpawn[] }>('GET', `/warden-spawns${serverName ? `?server_name=${encodeURIComponent(serverName)}` : ''}`).then(
      (r) => r.warden_spawns,
    ),
  /** The Warden was killed before its time ran out: closes the report and takes the Discord alert down. */
  /** `reporterId`: one player's reports; `from` / `until`: ISO date-times. */
  history: (filter: HistoryFilter) => api<HistoryPage>('GET', `/warden-spawns/history${historyQuery(filter, 'monster_id')}`),
  /** Everyone who has reported a Warden, by name, for the History filter. */
  reporters: () => api<{ reporters: { id: number; name: string }[] }>('GET', '/warden-spawns/reporters').then((r) => r.reporters),
  killSpawn: (id: string) => api<WardenSpawn>('POST', `/warden-spawns/${id}/kill`),
  /** Empty when the player has no linked Discord or the server cannot list them. */
  discordGuilds: (serverName: string, kind: AlertKind = 'warden') =>
    api<{ enabled: boolean; guilds: DiscordGuild[] }>('GET', `/discord-guilds?server_name=${encodeURIComponent(serverName)}&kind=${kind}`).then((r) => r.guilds),
  /** A custom period needs a range: from/to are UTC days (YYYY-MM-DD), both inclusive. */
  stats: (period: StatsPeriod, range?: StatsRange) => api<Stats>('GET', `/stats?${periodQuery(period, range)}`),
  /** My reports in the period, each with its points and why. */
  myReports: (period: StatsPeriod, range?: StatsRange) => api<MyReports>('GET', `/me/reports?${periodQuery(period, range)}`),
  reportSpawn: (payload: {
    monster_id: number;
    server_name: string;
    city: string;
    location_description: string;
    additional_info: string | null;
    ttl_minutes: number;
    /** Only this Discord server gets the alert; null = every server the player is in. */
    discord_guild_id: string | null;
  }) =>
    api<WardenSpawn>('POST', '/warden-spawns', payload),
};
