export interface Monster {
  id: number;
  name: string;
  category: string;
  charm_points: number;
  /** Animated creature GIF on TibiaWiki. */
  image_url: string | null;
}

export interface Character {
  id: string;
  name: string;
  server_name: string;
}

export interface WardenSpawn {
  id: string;
  monster: { id: number; name: string; image_url?: string | null };
  server_name: string;
  city: string | null;
  location_description: string;
  additional_info: string | null;
  /** The reporter's characters on that world and Discord username; never their e-mail. */
  reported_by?: { characters: string[]; discord_name: string | null };
  /** Only the reporter may mark it as gone. */
  is_yours?: boolean;
  status: 'ACTIVE' | 'KILLED' | 'EXPIRED';
  created_at: string;
  expires_at: string;
  /** In the active list: the viewer's characters on that world, still needing the monster or not. */
  your_characters?: { missing: string[]; done: string[] };
  /** In the active list: how many players clicked [OMW] on its Discord alerts. */
  on_my_way?: number;
}

/** A boss of the Bosstiary's Nemesis class. */
export interface Boss {
  id: number;
  name: string;
  /** The places it is known to appear at. */
  spots: string[];
  image_url: string | null;
}

export interface BossSpawn {
  id: string;
  boss: Boss;
  server_name: string;
  /** As reported, else the boss's known spot(s). */
  location: string | null;
  additional_info: string | null;
  reported_by: { characters: string[]; discord_name: string | null };
  status: 'ACTIVE' | 'KILLED' | 'EXPIRED';
  created_at: string;
  expires_at: string;
}

/** Wardens and Nemesis bosses have separate Discord channels. */
export type AlertKind = 'warden' | 'boss';
/** What a Discord channel can be chosen for: alerts, or the screenshots of the bosses' loot. */
export type ChannelKind = AlertKind | 'loot';

export interface Me {
  id: number;
  /** null for accounts created through Discord without a verified e-mail */
  email: string | null;
  display_name: string;
  discord_linked: boolean;
  discord_username: string | null;
  /** Admins (ADMIN_DISCORD_IDS on the server) also get the Players tab. */
  is_admin?: boolean;
  /** Granted by an admin: the Players tab without the admin-only actions. */
  is_moderator?: boolean;
}

/** One registered account in the admin's Players list. */
export interface Player {
  id: number;
  email: string | null;
  discord_username: string | null;
  discord_linked: boolean;
  /** Admin accounts (and your own) cannot be blocked, unlinked or deleted. */
  is_admin: boolean;
  /** Moderators use the whole Players tab; only admins change their accounts. */
  is_moderator: boolean;
  /** Cannot log in, report or be pinged. */
  blocked: boolean;
  created_at: string;
  characters: Character[];
  /** Wardens. */
  reports: number;
  /** Nemesis bosses. */
  boss_reports: number;
  /** Reports that ended without anyone confirming them (the rules of the points). */
  unconfirmed_reports: number;
  /** Many ended reports, at least half never confirmed: maybe made-up Wardens. */
  reports_flagged: boolean;
  last_report_at: string | null;
  bestiary_marks: number;
}

/** How one player has reported Wardens (admins only). Reports past their time count as expired. */
export interface PlayerReports {
  total: number;
  last_7_days: number;
  last_30_days: number;
  first_report_at: string | null;
  last_report_at: string | null;
  by_status: { active: number; killed: number; expired: number };
  /** Ended without anyone confirming them. */
  unconfirmed: number;
  flagged: boolean;
  worlds: { server_name: string; reports: number }[];
  /** The 10 most reported. */
  monsters: { name: string; image_url: string | null; reports: number }[];
  /** The 20 newest. */
  recent: {
    id: string;
    monster: string;
    image_url: string | null;
    server_name: string;
    location: string;
    city: string | null;
    status: 'ACTIVE' | 'KILLED' | 'EXPIRED';
    created_at: string;
  }[];
}

/** One entry of the admin history in the Players tab. */
export interface AdminActionEntry {
  id: number;
  admin: string;
  player: string;
  action:
    | 'block'
    | 'unblock'
    | 'unlink_discord'
    | 'delete'
    | 'add_character'
    | 'delete_character'
    | 'reset_password'
    | 'delete_report'
    | 'grant_moderator'
    | 'revoke_moderator'
    | 'set_boss_role'
    | 'set_boss_view_roles'
    | 'take_boss_role'
    | 'return_boss_role'
    | 'excuse_loot'
    | 'set_alert_channel'
    | 'reset_alert_channel'
    | 'bot_maintenance'
    | 'bot_back_online';
  details: string | null;
  /** Why the admin did it, when they said. */
  reason: string | null;
  created_at: string;
}

export interface AuthResponse {
  token: string;
  expires_at: string;
  user: Me;
}

/** 'all' is no longer offered in the UI (a custom range replaced it) but is kept for the API and the bot. */
export type StatsPeriod = '7d' | '30d' | 'all' | 'custom';

/** A custom Stats window: UTC days (YYYY-MM-DD), both inclusive. */
export interface StatsRange {
  from: string;
  to: string;
}

export interface CountRow {
  label: string;
  count: number;
}

export interface Stats {
  period: StatsPeriod;
  /** The window of a custom period (UTC days, inclusive); null otherwise. */
  from?: string | null;
  to?: string | null;
  totals: { reports: number; reporters: number; monsters: number; active_now: number };
  reports_per_day: { date: string; count: number }[];
  top_monsters: CountRow[];
  /** Fewest reports, all time; monsters never reported are listed by name. `unclaimed`: in nobody's bestiary. */
  rarest_monsters: { rows: (CountRow & { unclaimed: boolean })[]; never_reported: string[] };
  top_cities: CountRow[];
  leaderboard: { rank: number; player: string; reports: number; is_you: boolean }[];
  /** One point per report another player confirmed ([OMW] or a kill) that is not a duplicate. */
  points_leaderboard: { rank: number; player: string; points: number; is_you: boolean }[];
  /** Characters with the most monsters marked in the bestiary, all time. */
  bestiary_leaderboard: { rank: number; character: string; server_name: string; killed: number; total: number; is_you: boolean }[];
  you: {
    reports: number;
    rank: number | null;
    reporters: number;
    reports_all_time: number;
    points: number;
    points_rank: number | null;
    characters: { name: string; server_name: string; killed: number; total: number }[];
  };
}

/** The Nemesis side of the Stats tab; boss reports earn no points. */
export interface BossStats {
  period: StatsPeriod;
  /** The window of a custom period (UTC days, inclusive); null otherwise. */
  from?: string | null;
  to?: string | null;
  totals: { reports: number; killed: number; active_now: number };
  reports_per_day: Stats['reports_per_day'];
  top_bosses: CountRow[];
  top_worlds: CountRow[];
  leaderboard: Stats['leaderboard'];
  you: { reports: number; rank: number | null; reporters: number };
}

export interface DiscordConfig {
  enabled: boolean;
  authorize_url: string | null;
}

/** A Discord server a web report can be sent to (the player is in it and it has the world's alert channel). */
export interface DiscordGuild {
  id: string;
  name: string;
}

/** A text channel of a Discord server the bot is in. */
export interface DiscordChannel {
  id: string;
  name: string;
  category: string | null;
}

export interface AlertChannelAssignment {
  guild_id: string;
  server_name: string;
  channel_id: string;
}

/** The admin's alert channel settings: the bot's servers, the worlds and the choices made. */
export interface AlertChannelSettings {
  /** False while the backend has no bot token (it cannot list the servers). */
  enabled: boolean;
  prefix: string;
  worlds: string[];
  servers: { id: string; name: string; channels: DiscordChannel[] }[];
  assignments: AlertChannelAssignment[];
}

/** One past report in the History tab. */
export interface HistoryEntry {
  id: string;
  monster: { id: number; name: string; image_url?: string | null };
  server_name: string;
  city: string | null;
  location_description: string;
  reported_by: { characters: string[]; discord_name: string | null };
  status: 'ACTIVE' | 'KILLED' | 'EXPIRED';
  /** Players who clicked [On my way] or [No Need] on its alerts. */
  responded: number;
  /** Bosses only: who clicked [On site] / [OMW] on the alerts. */
  on_site?: HistoryEntry['reported_by'][];
  on_my_way?: HistoryEntry['reported_by'][];
  /** Boss reports whose reporter asked for loot screenshots on Discord; only the reporter and admins get it. */
  loot?: LootList & { is_yours: boolean };
  created_at: string;
  expires_at: string;
}

export interface HistoryPage {
  warden_spawns: HistoryEntry[];
  /** Pass as `before` for the next page; null on the last one. */
  next_before: string | null;
}

/** The loot screenshots of a boss: who was asked, and who sent theirs. */
export interface LootList {
  open: boolean;
  expires_at: string;
  /** NO_LOOT / ABSENT: what the player answered; EXCUSED: let off by an admin. */
  players: { discord_user_id: string; name: string | null; status: 'WAITING' | 'SENT' | 'NO_LOOT' | 'ABSENT' | 'EXCUSED'; dm_failed: boolean; reminded: boolean; message_url: string | null }[];
}

/** A boss whose loot was asked for over 24 hours ago and is not complete; for admins. */
export interface MissingLoot {
  id: string;
  boss: string;
  server_name: string;
  reported_by: HistoryEntry['reported_by'];
  /** Whether a boss role is chosen for that world, so it can be taken. */
  has_role: boolean;
  loot: LootList & { asked_at: string; guild_id: string };
}

export interface MissingLootState {
  reports: MissingLoot[];
  /** `owed`: the bosses whose screenshots bring the role back. */
  taken_roles: { guild_id: string; server_name: string; discord_user_id: string; name: string | null; taken_at: string; owed: string[] }[];
  /** The last 30 days, most missed first. */
  players: { discord_user_id: string; name: string | null; bosses: number; sent: number; missed: number }[];
}

/** Which Discord role opens the boss channels of a world, per server. */
export interface BossRoleSettings {
  enabled: boolean;
  worlds: string[];
  /** `assignable`: the bot may give and take the role. */
  servers: { id: string; name: string; can_manage: boolean; roles: { id: string; name: string; assignable: boolean }[] }[];
  assignments: { guild_id: string; server_name: string; role_id: string }[];
  /** The roles whose members see the bosses on the website; any one of them is enough. */
  view_roles: { guild_id: string; role_id: string }[];
}

/** A duel as the staff see it (Players tab): real names, both scores. */
export interface AdminDuel {
  id: string;
  status: 'pending' | 'active' | 'finished' | 'declined' | 'expired';
  minutes: number;
  stake: number;
  created_at: string;
  starts_at: string | null;
  ends_at: string | null;
  challenger: { id: number; name: string; score: number | null };
  opponent: { id: number; name: string; score: number | null };
  result: 'challenger' | 'opponent' | 'draw' | null;
}

/** Two players who met in finished duels in the last 30 days. */
export interface DuelPair {
  a: { id: number; name: string };
  b: { id: number; name: string };
  duels: number;
  a_wins: number;
  b_wins: number;
  draws: number;
  /** Net stakes that went from b to a (negative: from a to b). */
  stakes_to_a: number;
  last_at: string;
  /** repeated: 3+ duels within 7 days; one_sided: one side won all of 3+ duels played for points. */
  flags: ('repeated' | 'one_sided')[];
}

export interface DuelReport {
  id: string;
  reporter: { id: number; name: string };
  monster: string;
  server_name: string;
  status: 'active' | 'killed' | 'expired';
  created_at: string;
  confirmations: { type: 'dead' | 'omw' | 'kill'; user_id: number | null; name: string | null }[];
  /** Confirmed only by the two players of the duel: nobody else saw the Warden. */
  confirmed_only_by_duel_players: boolean;
  duplicate: boolean;
  counted: boolean;
  points: number;
}

/** One player closing another's reports with [Dead] (staff only). */
export interface DeadClickPair {
  closer: { id: number; name: string };
  reporter: { id: number; name: string };
  closures: number;
  /** Closed within 2 minutes of the report. */
  quick: number;
  median_minutes: number;
  /** Of the reporter's reports closed by others, the share this player closed. */
  share: number;
  last_at: string;
  flags: ('frequent' | 'quick' | 'one_closer')[];
}

/** Why one of my reports earned points, or not (see the backend's ReportScoring::explain). */
export type ReportOutcome = 'counted' | 'waiting' | 'unconfirmed' | 'duplicate';

export interface MyReports {
  period: StatsPeriod;
  /** The window of a custom period (UTC days, inclusive); null otherwise. */
  from?: string | null;
  to?: string | null;
  /** Points from reports in the period (duel stakes not included). */
  points: number;
  outcomes: Record<ReportOutcome, number>;
  /** The newest 50. */
  reports: {
    id: string;
    monster: string;
    image_url: string | null;
    server_name: string;
    city: string | null;
    location: string;
    created_at: string;
    outcome: ReportOutcome;
    points: number;
  }[];
  /** Reports in the period. */
  total: number;
}
