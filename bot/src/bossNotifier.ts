import { ChannelType, DiscordAPIError, escapeMarkdown, type Client, type Message, type TextChannel } from 'discord.js';
import type { AlertChannels } from './alertChannels.js';
import { AlertPresence } from './alertPresence.js';
import { bossKillNotice, bossPresence, buildBossMessage, expiredBossAlert, killedBossAlert, parseBossAlert, rolesOfBoss } from './bossMessages.js';
import { askForLootRow } from './lootMessages.js';
import type { BossDeleted, BossExpired, BossKilled, BossSpawned } from './events.js';
import { chunkMentions, killerOf, monsterNameOfAlert, presenceOf, reporterIdOfAlert } from './messages.js';
import { ignoreUnknownMessage } from './notifier.js';
import type { PlayerNames } from './playerNames.js';

/** How far back an alert is looked for in its channel. */
const HISTORY_LIMIT = 100;
/** Pauses before another try when Discord cannot be reached; each try may itself take 10 s to fail. */
const RETRY_DELAYS_MS = [2_000, 5_000, 10_000, 20_000];

export interface BossNotifierOptions {
  channels: AlertChannels;
  /** Pinged on servers that have no role named after the boss; may be empty. */
  fallbackRoleIds: string[];
  /** When the alert's time is over delete it, otherwise keep it without buttons. */
  deleteExpired: boolean;
  /** The [OMW] lists (shared with the button handler). */
  presence: AlertPresence;
  /** Names of the players shown in the alerts. */
  names?: PlayerNames;
}

/**
 * Alerts about Nemesis bosses. Simpler than the Wardens' Notifier: the
 * boss's role is pinged, unless the report was made by tagging it, and the alert's own embed holds everything
 * needed after a restart.
 */
export class BossNotifier {
  private readonly timers = new Set<NodeJS.Timeout>();
  /** Alerts per report. The promise lets a kill that comes in meanwhile wait for the posting. */
  private readonly alerts = new Map<string, Promise<Message[]>>();
  /** Reports already announced as dead, so a redelivered event pings nobody twice. */
  private readonly killed = new Set<string>();

  constructor(
    private readonly client: Client | null,
    private readonly options: BossNotifierOptions,
  ) {}

  async onSpawned(spawn: BossSpawned): Promise<void> {
    if (this.alerts.has(spawn.spawn_id)) {
      return; // redelivered message, already announced
    }
    if (!this.client) {
      console.info(`[dry-run] Boss ${spawn.boss.name} @ ${spawn.server_name} (${spawn.location ?? 'no location'})`);
      return;
    }
    const posting = this.announce(spawn);
    this.alerts.set(spawn.spawn_id, posting);
    await posting;
  }

  private async announce(reported: BossSpawned): Promise<Message[]> {
    const spawn = (await this.options.names?.nameReporter(reported)) ?? reported;
    const channels = await this.channelsFor(spawn);
    if (channels.length === 0) {
      console.warn(`[boss] No Nemesis channel for ${spawn.server_name} for this report`);
    }
    const posted: Message[] = [];
    for (const channel of channels) {
      const ping = spawn.role_tagged ? null : this.pingFor(spawn, channel);
      if (ping?.roleIds.length === 0) {
        console.warn(`[boss] ${channel.guild.name} has no role for "${spawn.boss.name}": the alert pings nobody there`);
      }
      try {
        // The nonce makes Discord answer a repeated send with the message it already has, in
        // case only the answer to the first one was lost (25 characters at most).
        const nonce = spawn.spawn_id.replaceAll('-', '').slice(-25);
        const alert = await this.retrying(spawn, () =>
          channel.send({ ...buildBossMessage(spawn), content: ping?.content, allowedMentions: { parse: [], roles: ping?.roleIds ?? [] }, nonce, enforceNonce: true }),
        );
        posted.push(alert);
        this.scheduleEnd(alert, new Date(spawn.expires_at), spawn.spawn_id);
      } catch (error) {
        console.error(`[boss] Could not post in #${channel.name} (${channel.guild.name}):`, error);
      }
    }
    console.info(`[boss] ${spawn.boss.name} @ ${spawn.server_name}: posted in ${posted.length} channel(s)`);
    return posted;
  }

  /**
   * Runs a Discord request again while Discord cannot be reached. Its own refusals (no
   * permission, not a member) are final, and so is the end of the report.
   */
  private async retrying<T>(spawn: BossSpawned, request: () => Promise<T>): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await request();
      } catch (error) {
        const delay = RETRY_DELAYS_MS[attempt];
        if (error instanceof DiscordAPIError || delay === undefined) throw error;
        console.warn(`[boss] Discord did not answer about ${spawn.boss.name}, trying again in ${delay / 1000} s:`, (error as Error).message);
        await new Promise((resolve) => setTimeout(resolve, delay));
        if (this.killed.has(spawn.spawn_id) || Date.now() >= Date.parse(spawn.expires_at)) throw error;
      }
    }
  }

  /**
   * The line above the embed. The server's role for the boss (see rolesOfBoss) says it all; without one it is the boss's name and the fallback roles.
   * It stays as it is: a role mention names the boss, unlike a list of players.
   */
  private pingFor(spawn: BossSpawned, channel: TextChannel): { content: string; roleIds: string[] } {
    const roles = channel.guild.roles.cache;
    const mention = (ids: string[]) => ids.map((id) => `<@&${id}>`);
    const named = rolesOfBoss([...roles.values()], spawn.boss.name).map((role) => role.id);
    if (named.length > 0) {
      return { content: mention(named).join(' '), roleIds: named };
    }
    const fallback = this.options.fallbackRoleIds.filter((id) => roles.has(id));
    return { content: [`**${escapeMarkdown(spawn.boss.name)}**`, ...mention(fallback)].join(' '), roleIds: fallback };
  }

  /** The chosen server only, else every server the reporter is on (all of them when unknown). */
  private async channelsFor(spawn: BossSpawned): Promise<TextChannel[]> {
    const channels = await this.bossChannels(spawn.server_name);
    if (spawn.discord_guild_id) {
      return channels.filter((channel) => channel.guild.id === spawn.discord_guild_id);
    }
    const reporter = spawn.reported_by_discord_user_id;
    if (!reporter) {
      return channels;
    }
    const member = await Promise.all(
      channels.map((channel) =>
        this.retrying(spawn, () => channel.guild.members.fetch(reporter)).then(
          () => true,
          // Still unreachable: try the channel anyway rather than lose the alert.
          (error: unknown) => !(error instanceof DiscordAPIError),
        ),
      ),
    );
    return channels.filter((_, i) => member[i]);
  }

  /** Marks the alerts dead and pings the players on the way. They come down at their original end. */
  async onKilled(event: BossKilled): Promise<void> {
    if (!this.client?.user) {
      console.info(`[dry-run] Boss report ${event.spawn_id} @ ${event.server_name} reported killed`);
      return;
    }
    if (this.killed.has(event.spawn_id)) {
      return;
    }
    this.killed.add(event.spawn_id);
    const named = (await this.options.names?.nameKiller(event)) ?? event;
    for (const alert of await this.alertsOf(event)) {
      await this.markKilled(alert, named);
    }
  }

  private async markKilled(posted: Message, event: BossKilled): Promise<void> {
    // The lists as the buttons last left them, with no edit of theirs still on the way.
    const known = await this.options.presence.close(posted.id, event.spawn_id);
    const alert = await posted.fetch().catch(() => null);
    const embed = alert?.embeds[0]?.toJSON();
    if (!alert || !embed) return;

    const presence = known ?? presenceOf(embed);
    const killer = killerOf(event);
    const end = parseBossAlert(alert)?.expiresAt;
    try {
      // Lists nobody could load stay as the alert shows them.
      const final = known ? bossPresence(await this.options.presence.render(embed, known)).toJSON() : embed;
      await alert.edit({ embeds: [killedBossAlert(final, killer, new Date(), this.options.deleteExpired)], components: [askForLootRow(event.spawn_id, reporterIdOfAlert(alert))] });
    } catch (error) {
      console.warn(`[boss] Could not mark alert ${alert.id} as killed:`, (error as Error).message);
      return;
    }

    const waiting = presence.onMyWay.filter((id) => id !== event.killed_by_discord_user_id);
    if (waiting.length === 0) return;
    for (const content of bossKillNotice(monsterNameOfAlert(alert) ?? 'The boss', killer, waiting)) {
      try {
        const notice = await alert.reply({ content, allowedMentions: { parse: [], users: chunkMentions(content, waiting).users, repliedUser: false } });
        if (this.options.deleteExpired && end) {
          this.schedule(end.getTime() - Date.now(), () => ignoreUnknownMessage(notice.delete(), 'delete kill notice'));
        }
      } catch (error) {
        console.warn('[boss] Could not ping the players on the way:', (error as Error).message);
      }
    }
  }

  async onExpired(event: BossExpired): Promise<void> {
    if (!this.client?.user) {
      return;
    }
    for (const alert of await this.alertsOf(event)) {
      await this.retire(alert);
    }
    this.forget(event.spawn_id);
  }

  /** Staff deleted the report: its alerts go too, whatever their state. */
  async onDeleted(event: BossDeleted): Promise<void> {
    if (!this.client?.user) {
      console.info(`[dry-run] Boss report ${event.spawn_id} @ ${event.server_name} deleted`);
      return;
    }
    const alerts = await this.alertsOf(event);
    this.forget(event.spawn_id);
    for (const alert of alerts) {
      await this.options.presence.close(alert.id);
      await ignoreUnknownMessage(alert.delete(), 'delete');
    }
    console.info(`[boss] Report ${event.spawn_id} deleted by staff: removed ${alerts.length} alert(s)`);
  }

  /** The report's alerts: remembered, else (posted before a restart) looked up in the channels. */
  private async alertsOf(event: { spawn_id: string; server_name: string }): Promise<Message[]> {
    const known = this.alerts.get(event.spawn_id);
    if (known) {
      return known;
    }
    const found: Message[] = [];
    for (const channel of await this.bossChannels(event.server_name)) {
      found.push(...(await this.ownAlerts(channel)).filter((message) => parseBossAlert(message)?.spawnId === event.spawn_id));
    }
    return found;
  }

  /** On startup: takes down the alerts that ended while the bot was off, schedules the others. */
  async sweepChannels(): Promise<void> {
    if (!this.client?.user) {
      return;
    }
    for (const channel of await this.bossChannels()) {
      for (const message of await this.ownAlerts(channel)) {
        const alert = parseBossAlert(message)!;
        if (alert.spawnId && this.alerts.has(alert.spawnId)) continue;
        this.scheduleEnd(message, alert.expiresAt, alert.spawnId);
      }
    }
  }

  dispose(): void {
    for (const timer of this.timers) {
      clearTimeout(timer);
    }
    this.timers.clear();
  }

  private async ownAlerts(channel: TextChannel): Promise<Message[]> {
    try {
      const messages = await channel.messages.fetch({ limit: HISTORY_LIMIT });
      return [...messages.values()].filter((message) => message.author.id === this.client!.user!.id && parseBossAlert(message) !== null);
    } catch (error) {
      console.warn(`[boss] Cannot read #${channel.name} (missing Read Message History?):`, (error as Error).message);
      return [];
    }
  }

  private scheduleEnd(alert: Message, end: Date, spawnId: string | null): void {
    this.schedule(end.getTime() - Date.now(), async () => {
      await this.retire(alert);
      if (spawnId) this.forget(spawnId);
    });
  }

  private async retire(posted: Message): Promise<void> {
    await this.options.presence.close(posted.id);
    if (this.options.deleteExpired) {
      await ignoreUnknownMessage(posted.delete(), 'delete');
      return;
    }
    // Read again: it may have been marked dead since it was posted, and then it stays as it is.
    const alert = await posted.fetch().catch(() => null);
    const embed = alert?.embeds[0]?.toJSON();
    if (alert && embed && parseBossAlert(alert)?.spawnId) {
      await ignoreUnknownMessage(alert.edit({ embeds: [expiredBossAlert(embed)], components: [] }), 'finish');
    }
  }

  private forget(spawnId: string): void {
    this.alerts.delete(spawnId);
    this.killed.delete(spawnId);
  }

  private schedule(delayMs: number, task: () => Promise<void>): void {
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      void task();
    }, Math.max(0, delayMs));
    timer.unref();
    this.timers.add(timer);
  }

  private async bossChannels(serverName?: string): Promise<TextChannel[]> {
    const text = this.client!.guilds.cache
      .flatMap((guild) => guild.channels.cache.filter((c): c is TextChannel => c.type === ChannelType.GuildText))
      .toJSON();
    return this.options.channels.select(text, serverName);
  }
}
