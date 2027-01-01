import { ChannelType, DiscordAPIError, RESTJSONErrorCodes, type BaseMessageOptions, type Client, type Message, type TextChannel } from 'discord.js';
import { AlertChannels } from './alertChannels.js';
import { AlertPresence } from './alertPresence.js';
import { buildSummaryMessage, type DailySummaryData } from './dailySummary.js';
import type { ApiClient } from './api.js';
import type { WardenDeleted, WardenExpired, WardenKilled, WardenSpawned } from './events.js';
import {
  alertHeadline,
  buildDmNote,
  bestiaryUrlOf,
  buildSpawnMessage,
  chunkMentions,
  extraPingHeadline,
  finishedButtonRows,
  finishedEmbed,
  isExtraPing,
  isFinishedAlert,
  killNotice,
  killedAlert,
  killerOf,
  mentionChunks,
  monsterNameOfAlert,
  parsePostedAlert,
  presenceOf,
} from './messages.js';
import type { MonsterCatalog } from './monsterCatalog.js';
import type { PlayerNames } from './playerNames.js';
import { SpawnRegistry, type CloseReason, type SentMessage } from './spawnRegistry.js';

const DM_CONCURRENCY = 5;
/** Discord looks up at most this many members by id in one request. */
const MEMBER_LOOKUP_LIMIT = 100;
/** The alert waits for the member lookup, so a slow answer is given up on soon. */
const MEMBER_LOOKUP_TIMEOUT_MS = 3_000;
/** How far back the startup sweep looks in each alert channel. */
const SWEEP_MESSAGE_LIMIT = 100;

export interface NotifierOptions {
  /** Alerts go to text channels named `<prefix><world>`, unless an admin chose another one. */
  channelPrefix: string;
  /** The channels admins chose on the website (shared with the /warden command). */
  channels?: AlertChannels;
  /** Targeted DMs to players who still need the monster. */
  directMessages: boolean;
  /** On expiry delete the alert; otherwise keep it with its buttons disabled. */
  deleteExpired: boolean;
  /** How long the mentions stay in the alert before it is edited down to the headline. */
  pingCleanupMs: number;
  /** Web app address, for the alert's link to the bestiary page. */
  frontendUrl?: string;
  /** Roles pinged with every alert; a server without the role leaves it out. */
  pingRoleIds?: string[];
  /** The presence lists the buttons keep (shared with the interaction handler). */
  presence?: AlertPresence;
  /** Names of the players shown in the alerts. */
  names?: PlayerNames;
}

/**
 * Turns backend events into Discord messages. With no Discord client (dry-run mode)
 * it only logs what it would send.
 */
export class Notifier {
  readonly registry: SpawnRegistry;
  private readonly bestiaryUrl: string | undefined;
  private readonly presence: AlertPresence;
  private readonly channels: AlertChannels;
  /** Pings that did not fit into the alert, by report; they go when the alert is over. */
  private readonly extraPings = new Map<string, Message[]>();
  private readonly timers = new Set<NodeJS.Timeout>();
  /** Reports whose alerts are still being posted; a kill or expiry of one waits for it. */
  private readonly announcing = new Map<string, Promise<void>>();

  constructor(
    private readonly client: Client | null,
    private readonly api: ApiClient,
    private readonly catalog: MonsterCatalog,
    private readonly options: NotifierOptions,
  ) {
    this.bestiaryUrl = options.frontendUrl ? bestiaryUrlOf(options.frontendUrl) : undefined;
    this.presence = options.presence ?? new AlertPresence();
    this.channels = options.channels ?? new AlertChannels(async () => [], options.channelPrefix);
    this.registry = new SpawnRegistry((spawn, messages, reason) => this.expireMessages(spawn, messages, reason));
  }

  async onSpawned(spawn: WardenSpawned): Promise<void> {
    if (this.registry.get(spawn.spawn_id)) {
      return; // redelivered message, already announced
    }
    this.catalog.remember(spawn.monster);
    this.registry.register(spawn);

    // Events are handled several at a time: a kill or expiry of this report that comes in
    // meanwhile must find all of its alerts, so it waits until they are posted.
    const announced = this.announce(spawn).finally(() => this.announcing.delete(spawn.spawn_id));
    this.announcing.set(spawn.spawn_id, announced);
    await announced;
  }

  /** The channel alerts, then the DMs. */
  private async announce(reported: WardenSpawned): Promise<void> {
    const spawn = (await this.options.names?.nameReporter(reported)) ?? reported;
    const recipients = await this.recipientsOf(spawn);
    const mentionIds = recipients.map((r) => r.discord_user_id);

    if (!this.client) {
      console.info(
        `[dry-run] ${spawn.monster.name} @ ${spawn.server_name} (${[spawn.city, spawn.location_description].filter(Boolean).join(' — ')}) until ${spawn.expires_at};`,
        `ping -> ${mentionIds.join(', ') || 'nobody'};`,
        this.options.directMessages ? 'DMs enabled' : 'DMs disabled',
      );
      return;
    }

    const channels = await this.channelsFor(spawn);
    if (channels.length === 0) {
      console.warn(`[notify] No alert channel for ${spawn.server_name} (#${this.channelName(spawn.server_name)} or one chosen on the website) for this report`);
    }
    const pinged = new Set<string>();
    for (const channel of channels) {
      const present = await this.membersAmong(channel, mentionIds);
      present.forEach((id) => pinged.add(id));
      await this.postAlert(channel, spawn, present);
    }

    await runLimited(this.options.directMessages ? recipients : [], DM_CONCURRENCY, async (recipient) => {
      const note = buildDmNote(recipient.characters);
      try {
        const user = await this.client!.users.fetch(recipient.discord_user_id);
        const message = await user.send(buildSpawnMessage(spawn, { note, bestiaryUrl: this.bestiaryUrl }));
        this.registry.addMessage(spawn.spawn_id, { channelId: message.channelId, messageId: message.id, note });
      } catch (error) {
        // Usually the player has DMs from server members disabled.
        console.warn(`[notify] DM to ${recipient.discord_user_id} failed:`, (error as Error).message);
      }
    });

    console.info(
      `[notify] ${spawn.monster.name} @ ${spawn.server_name}: ${channels.length} channel(s), ${pinged.size} player(s) pinged` +
        (this.options.directMessages ? ' and messaged' : ''),
    );
  }

  /**
   * Where a report is announced. A /warden goes to the server it was used in only. A web
   * report goes to the servers the reporter is a member of; only when the reporter has no
   * linked Discord account (nothing to tell servers apart by) does it go to every server.
   */
  private async channelsFor(spawn: WardenSpawned): Promise<TextChannel[]> {
    const channels = await this.alertChannels(spawn.server_name);
    if (spawn.discord_guild_id) {
      return channels.filter((channel) => channel.guild.id === spawn.discord_guild_id);
    }
    const reporter = spawn.reported_by_discord_user_id;
    if (!reporter) {
      return channels;
    }
    const memberships = await Promise.all(
      channels.map((channel) =>
        channel.guild.members
          .fetch(reporter)
          .then(() => true)
          .catch(() => false),
      ),
    );
    return channels.filter((_, i) => memberships[i]);
  }

  /**
   * Those of the players who are on the channel's server: a mention of anyone else pings
   * nobody and takes up room. Players whose lookup failed stay in, so nobody misses a ping.
   */
  private async membersAmong(channel: TextChannel, userIds: string[]): Promise<string[]> {
    const lookups: Promise<string[]>[] = [];
    for (let i = 0; i < userIds.length; i += MEMBER_LOOKUP_LIMIT) {
      const ids = userIds.slice(i, i + MEMBER_LOOKUP_LIMIT);
      lookups.push(
        channel.guild.members
          .fetch({ user: ids, time: MEMBER_LOOKUP_TIMEOUT_MS })
          .then((members) => ids.filter((id) => members.has(id)))
          .catch((error: Error) => {
            console.warn(`[notify] Could not check who is on ${channel.guild.name}, pinging all ${ids.length}:`, error.message);
            return ids;
          }),
      );
    }
    return (await Promise.all(lookups)).flat();
  }

  /**
   * Players with a linked Discord account and a character on that world missing the
   * monster (the reporter excluded). A failure only costs the pings, not the alert.
   */
  private async recipientsOf(spawn: WardenSpawned) {
    try {
      return (await this.api.getRecipients(spawn.spawn_id)).filter((r) => r.discord_user_id !== spawn.reported_by_discord_user_id);
    } catch (error) {
      console.warn(`[notify] Could not load players to ping for ${spawn.spawn_id}:`, (error as Error).message);
      return [];
    }
  }

  /**
   * Sends the alert with the mentions in its content (that is what pings people), then
   * after pingCleanupMs edits the content down to the headline. Mentions that do not fit
   * into one message go into new messages replying to the alert (an edit would not ping
   * anyone). Those are edited down as well, not deleted: a deleted message takes the
   * notification with it. They are removed when the alert is over.
   * Configured roles are pinged too, on the servers that have them.
   */
  private async postAlert(channel: TextChannel, spawn: WardenSpawned, mentionIds: string[]): Promise<void> {
    const headline = alertHeadline(spawn);
    const extraHeadline = extraPingHeadline(spawn);
    const roleIds = (this.options.pingRoleIds ?? []).filter((id) => channel.guild.roles.cache.has(id));
    const [first, ...overflow] = mentionChunks(headline, mentionIds, undefined, roleIds, extraHeadline);
    const allowedMentions = (content: string) => ({ parse: [], ...chunkMentions(content, mentionIds, roleIds) });

    let alert: Message;
    try {
      alert = await channel.send({ ...buildSpawnMessage(spawn, { onMyWay: true, bestiaryUrl: this.bestiaryUrl }), content: first, allowedMentions: allowedMentions(first!) });
      this.registry.addMessage(spawn.spawn_id, { channelId: channel.id, messageId: alert.id });
    } catch (error) {
      console.error(`[notify] Could not post in #${channel.name} (${channel.guild.name}):`, error);
      return;
    }

    const extra: Message[] = [];
    for (const content of overflow) {
      try {
        const message = await channel.send({ content, allowedMentions: allowedMentions(content), reply: { messageReference: alert.id, failIfNotExists: false } });
        extra.push(message);
        this.extraPings.set(spawn.spawn_id, [...(this.extraPings.get(spawn.spawn_id) ?? []), message]);
      } catch (error) {
        console.warn(`[notify] Could not send extra pings in #${channel.name}:`, (error as Error).message);
      }
    }

    if (mentionIds.length > 0 || roleIds.length > 0) {
      this.schedule(this.options.pingCleanupMs, async () => {
        await ignoreUnknownMessage(alert.edit({ content: headline }), 'strip pings from');
        await Promise.all(extra.map((message) => ignoreUnknownMessage(message.edit({ content: extraHeadline }), 'strip pings from')));
      });
    }
  }

  async onExpired(event: WardenExpired): Promise<void> {
    await this.announcing.get(event.spawn_id)?.catch(() => undefined);
    const handled = await this.registry.expire(event.spawn_id);
    if (!handled) {
      console.info(`[notify] Spawn ${event.spawn_id} expired (not tracked or already handled)`);
    }
  }

  private async deleteExtraPings(spawnId: string): Promise<void> {
    const messages = this.extraPings.get(spawnId) ?? [];
    this.extraPings.delete(spawnId);
    await Promise.all(messages.map((message) => ignoreUnknownMessage(message.delete(), 'delete extra ping')));
  }

  /**
   * A player reported the Warden dead. The alert is not removed yet: it is marked dead
   * with who reported it, its buttons are disabled, and the players on its OMW
   * list get a ping. It comes down when its original time runs out, as usual. Alerts
   * the registry does not know (posted before a restart) are looked up in the history.
   */
  async onKilled(killed: WardenKilled): Promise<void> {
    const event = (await this.options.names?.nameKiller(killed)) ?? killed;
    if (!this.client?.user) {
      console.info(`[dry-run] Spawn ${event.spawn_id} @ ${event.server_name} reported killed`);
      return;
    }
    await this.announcing.get(event.spawn_id)?.catch(() => undefined);
    const tracked = this.registry.get(event.spawn_id) !== null;
    if (tracked && !this.registry.markKilled(event.spawn_id)) {
      return; // already over, or a redelivered event
    }
    const alerts = tracked ? await this.trackedAlerts(event.spawn_id) : await this.alertsInHistory(event);
    for (const alert of alerts) {
      await this.announceKill(alert, event);
    }
    console.info(`[notify] Spawn ${event.spawn_id} reported killed: ${alerts.length} alert(s) updated`);
  }

  /**
   * An admin deleted the report: its alerts (channel and DMs) are deleted at once, whatever
   * their state. Alerts the registry does not know (posted before a restart) are looked up
   * in the channel history.
   */
  async onDeleted(event: WardenDeleted): Promise<void> {
    if (!this.client?.user) {
      console.info(`[dry-run] Spawn ${event.spawn_id} @ ${event.server_name} deleted`);
      return;
    }
    await this.announcing.get(event.spawn_id)?.catch(() => undefined);
    await this.deleteExtraPings(event.spawn_id);
    let deleted = 0;
    const tracked = this.registry.discard(event.spawn_id);
    if (tracked) {
      await runLimited(tracked, DM_CONCURRENCY, async ({ channelId, messageId }) => {
        await this.presence.close(messageId);
        const channel = await this.client!.channels.fetch(channelId).catch(() => null);
        if (!channel?.isSendable()) return;
        await ignoreUnknownMessage(channel.messages.delete(messageId), 'delete');
        deleted++;
      });
    } else {
      const botId = this.client.user.id;
      for (const channel of await this.alertChannels(event.server_name)) {
        const messages = await channel.messages.fetch({ limit: SWEEP_MESSAGE_LIMIT }).catch(() => null);
        for (const message of messages?.values() ?? []) {
          if (message.author.id === botId && parsePostedAlert(message)?.spawnId === event.spawn_id) {
            await this.presence.close(message.id);
            await ignoreUnknownMessage(message.delete(), 'delete');
            deleted++;
          }
        }
      }
    }
    console.info(`[notify] Spawn ${event.spawn_id} deleted by an admin: ${deleted} alert(s) deleted`);
  }

  /** Channel alerts only: DMs (they carry a note) have no presence lists to tell. */
  private async trackedAlerts(spawnId: string): Promise<Message[]> {
    const alerts: Message[] = [];
    for (const { channelId, messageId, note } of this.registry.messagesOf(spawnId)) {
      if (note) continue;
      const channel = await this.client!.channels.fetch(channelId).catch(() => null);
      const message = channel?.isTextBased() ? await channel.messages.fetch(messageId).catch(() => null) : null;
      if (message) alerts.push(message);
    }
    return alerts;
  }

  private async alertsInHistory(event: WardenKilled): Promise<Message[]> {
    const botId = this.client!.user!.id;
    const alerts: Message[] = [];
    for (const channel of await this.alertChannels(event.server_name)) {
      const messages = await channel.messages.fetch({ limit: SWEEP_MESSAGE_LIMIT }).catch(() => null);
      for (const message of messages?.values() ?? []) {
        // Disabled buttons: already expired or already marked dead.
        if (message.author.id === botId && parsePostedAlert(message)?.spawnId === event.spawn_id && !isFinishedAlert(message)) {
          alerts.push(message);
        }
      }
    }
    return alerts;
  }

  private async announceKill(alert: Message, event: WardenKilled): Promise<void> {
    const embed = alert.embeds[0];
    if (!embed) return;
    const killer = killerOf(event);
    // The lists as the buttons last left them, with no edit of theirs still on the way.
    const known = await this.presence.close(alert.id, event.spawn_id);
    const presence = known ?? presenceOf(embed.toJSON());

    // Read before the edit: the killed alert no longer has the countdown to read it from.
    const expiresAt = parsePostedAlert(alert)?.expiresAt;
    try {
      // Lists nobody could load stay as the alert shows them.
      const final = known ? (await this.presence.render(embed.toJSON(), known)).toJSON() : embed.toJSON();
      const removedAt = this.options.deleteExpired ? (expiresAt ?? null) : null;
      await alert.edit({ embeds: [killedAlert(final, killer, new Date(), removedAt)], components: finishedButtonRows(alert) });
    } catch (error) {
      console.warn(`[notify] Could not mark alert ${alert.id} as killed:`, (error as Error).message);
      return;
    }

    // Players who clicked [No Need] are not waiting for it.
    const waiting = presence.onMyWay.filter((id) => id !== event.killed_by_discord_user_id);
    if (waiting.length === 0) return;

    const notices: Message[] = [];
    for (const content of killNotice(monsterNameOfAlert(alert), killer, waiting)) {
      try {
        notices.push(await alert.reply({ content, allowedMentions: { parse: [], users: chunkMentions(content, waiting).users, repliedUser: false } }));
      } catch (error) {
        console.warn(`[notify] Could not ping the players on the way:`, (error as Error).message);
      }
    }

    // The notices go together with the alert.
    if (this.options.deleteExpired && expiresAt) {
      this.schedule(Math.max(0, expiresAt.getTime() - Date.now()), async () => {
        await Promise.all(notices.map((notice) => ignoreUnknownMessage(notice.delete(), 'delete kill notice')));
      });
    }
  }

  /**
   * Alerts posted before a restart are not in the in-memory registry. On startup,
   * scan the alert channels for our own alerts: retire the expired ones now and
   * schedule the rest for their expiry time.
   */
  async sweepChannels(): Promise<void> {
    if (!this.client?.user) {
      return;
    }
    const botId = this.client.user.id;
    let retired = 0;
    let scheduled = 0;

    for (const channel of await this.alertChannels()) {
      let messages;
      try {
        messages = await channel.messages.fetch({ limit: SWEEP_MESSAGE_LIMIT });
      } catch (error) {
        console.warn(`[sweep] Cannot read #${channel.name} (missing Read Message History?):`, (error as Error).message);
        continue;
      }

      const tracked = new Set([...this.extraPings.values()].flat().map((message) => message.id));
      for (const message of messages.values()) {
        // Extra pings from before the restart: their players were notified long ago.
        if (message.author.id === botId && isExtraPing(message) && !tracked.has(message.id)) {
          await ignoreUnknownMessage(message.delete(), 'delete extra ping');
          continue;
        }
        const alert = message.author.id === botId ? parsePostedAlert(message) : null;
        if (!alert || (alert.spawnId && this.registry.get(alert.spawnId)) || (!this.options.deleteExpired && isFinishedAlert(message))) {
          continue;
        }
        const delay = alert.expiresAt.getTime() - Date.now();
        if (delay <= 0) {
          await this.retire(message);
          retired++;
        } else {
          this.schedule(delay, () => this.retire(message));
          scheduled++;
        }
      }
    }

    console.info(`[sweep] ${this.options.deleteExpired ? 'Deleted' : 'Finished'} ${retired} expired alert(s), scheduled ${scheduled} active one(s)`);
  }

  /** A summary (daily, weekly or monthly), in each world's alert channels; worlds without reports get none. */
  async postSummary(summary: DailySummaryData, heading = 'the last 24 hours'): Promise<void> {
    const since = new Date(summary.since);
    const until = new Date(summary.until);
    if (!this.client?.user) {
      console.info(`[dry-run] Summary of ${heading}: ${summary.worlds.map((w) => `${w.server_name} ${w.reports} report(s)`).join(', ') || 'no reports'}`);
      return;
    }
    const historyUrl = this.options.frontendUrl ? `${this.options.frontendUrl.replace(/\/+$/, '')}/#history` : undefined;
    let posted = 0;
    for (const world of summary.worlds) {
      for (const channel of await this.alertChannels(world.server_name)) {
        try {
          await channel.send(buildSummaryMessage(world, since, until, historyUrl, heading));
          posted++;
        } catch (error) {
          console.warn(`[summary] Could not post in #${channel.name} (${channel.guild.name}):`, (error as Error).message);
        }
      }
    }
    console.info(`[summary] Summary of ${heading} for ${summary.worlds.length} world(s) posted in ${posted} channel(s)`);
  }

  /**
   * One message in every alert channel the bot can see, whatever the world (the maintenance
   * notice). A channel that refuses it does not stop the others. Returns how many took it.
   */
  async broadcast(message: BaseMessageOptions, what: string): Promise<number> {
    if (!this.client?.user) {
      console.info(`[dry-run] ${what} in every alert channel`);
      return 0;
    }
    let posted = 0;
    for (const channel of await this.alertChannels()) {
      try {
        await channel.send(message);
        posted++;
      } catch (error) {
        console.warn(`[${what}] Could not post in #${channel.name} (${channel.guild.name}):`, (error as Error).message);
      }
    }
    return posted;
  }

  dispose(): void {
    this.registry.clear();
    this.extraPings.clear();
    for (const timer of this.timers) {
      clearTimeout(timer);
    }
    this.timers.clear();
  }

  private schedule(delayMs: number, task: () => Promise<void>): void {
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      void task();
    }, delayMs);
    timer.unref();
    this.timers.add(timer);
  }

  private async expireMessages(spawn: WardenSpawned, messages: SentMessage[], reason: CloseReason): Promise<void> {
    if (!this.client) {
      console.info(`[dry-run] ${spawn.monster.name} @ ${spawn.server_name} ${reason}`);
      return;
    }
    await this.deleteExtraPings(spawn.spawn_id);
    await runLimited(messages, DM_CONCURRENCY, async ({ channelId, messageId, note }) => {
      try {
        await this.presence.close(messageId);
        const channel = await this.client!.channels.fetch(channelId);
        if (!channel?.isSendable()) {
          return;
        }
        if (this.options.deleteExpired) {
          await channel.messages.delete(messageId);
        } else if (reason === 'expired' || note) {
          // Channel alerts (no DM note) carry the presence buttons too.
          await channel.messages.edit(messageId, buildSpawnMessage(spawn, { expired: true, note, onMyWay: !note, bestiaryUrl: this.bestiaryUrl }));
        }
        // A killed channel alert already shows its final state; kept as it is.
      } catch (error) {
        if (!isUnknownMessage(error)) {
          console.warn(`[notify] Could not retire message ${messageId}:`, (error as Error).message);
        }
      }
    });
  }

  /** Expires an alert we only know from the channel history (see sweepChannels). */
  private async retire(message: Message): Promise<void> {
    try {
      await this.presence.close(message.id);
      if (this.options.deleteExpired) {
        await message.delete();
      } else {
        const [embed, ...rest] = message.embeds;
        await message.edit({
          embeds: embed ? [finishedEmbed(embed.toJSON()), ...rest] : [],
          components: finishedButtonRows(message),
        });
      }
    } catch (error) {
      if (!isUnknownMessage(error)) {
        console.warn(`[sweep] Could not retire message ${message.id}:`, (error as Error).message);
      }
    }
  }

  private channelName(serverName: string): string {
    return `${this.options.channelPrefix}${serverName.toLowerCase()}`;
  }

  /** Alert channels for one world, or every channel that can hold alerts. */
  private async alertChannels(serverName?: string): Promise<TextChannel[]> {
    const text = this.client!.guilds.cache.flatMap((guild) =>
      guild.channels.cache.filter((c): c is TextChannel => c.type === ChannelType.GuildText),
    ).toJSON();
    return this.channels.select(text, serverName);
  }
}

/** The message is already gone (deleted by a moderator or an earlier run). */
function isUnknownMessage(error: unknown): boolean {
  return error instanceof DiscordAPIError && error.code === RESTJSONErrorCodes.UnknownMessage;
}

export async function ignoreUnknownMessage(action: Promise<unknown>, what: string): Promise<void> {
  try {
    await action;
  } catch (error) {
    if (!isUnknownMessage(error)) {
      console.warn(`[notify] Could not ${what} message:`, (error as Error).message);
    }
  }
}

async function runLimited<T>(items: T[], limit: number, task: (item: T) => Promise<void>): Promise<void> {
  const queue = [...items];
  const workers = Array.from({ length: Math.min(limit, queue.length) }, async () => {
    for (let item = queue.shift(); item !== undefined; item = queue.shift()) {
      await task(item);
    }
  });
  await Promise.all(workers);
}
