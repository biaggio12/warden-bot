import {
  ChannelType,
  MessageFlags,
  PermissionFlagsBits,
  SnowflakeUtil,
  type Attachment,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type Client,
  type MessageComponentInteraction,
  type ModalSubmitInteraction,
  type TextChannel,
} from 'discord.js';
import type { AlertChannels } from './alertChannels.js';
import { ApiError, type ApiClient } from './api.js';
import type { BossRoleChanged, LootReminder } from './events.js';
import {
  UPLOAD_FIELD,
  addScreenshotRow,
  bossRoleMessage,
  lateLootMessage,
  lootChannelHeadline,
  lootPanel,
  lootReportMenu,
  lootReminderMessage,
  screenshotCaption,
  screenshotForm,
  takesScreenshotOf,
  type LootId,
  type LootReport,
} from './lootMessages.js';
import { chunkMentions, mentionChunks, reporterIdOfAlert } from './messages.js';
import { ignoreUnknownMessage } from './notifier.js';
import { UserError } from './reportCommand.js';

/** What Discord lets a bot upload to a server without boosts. */
const MAX_FILE_BYTES = 10 * 1024 * 1024;

/**
 * Makes Discord answer a repeated send with the message it already has: discord.js sends
 * again when only the answer to the first one was late or lost.
 */
const once = (nonce = SnowflakeUtil.generate().toString()) => ({ nonce, enforceNonce: true });

const NOT_PINGED = '⚠️ The bot could not post in the loot channel, so nobody was pinged. **Remind** messages the players in private.';

/**
 * Loot screenshots of the bosses: the reporter asks, everyone who was on site is pinged in
 * the loot channel, and the bot posts their pictures there. Only a reminder is a private
 * message. The backend keeps who still owes one; the pictures stay on Discord. Admins may
 * remind the players for the reporter.
 */
export class LootDesk {
  constructor(
    private readonly client: Client,
    private readonly api: ApiClient,
    private readonly channels: AlertChannels,
  ) {}

  /** /loot */
  async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const reports = await this.api.getLootReports(interaction.user.id);
    if (reports.length === 0) {
      await interaction.editReply('You have not reported a Nemesis boss in the last 48 hours.');
      return;
    }
    await interaction.editReply(reports.length === 1 ? lootPanel(reports[0]!, interaction.user.id) : lootReportMenu(reports, interaction.user.id));
  }

  async handle(interaction: MessageComponentInteraction | ModalSubmitInteraction, { action, spawnId }: LootId): Promise<void> {
    if (interaction.isModalSubmit()) {
      if (action === 'submit') await this.submit(interaction, spawnId);
      return;
    }
    if (interaction.isButton()) {
      if (action === 'ask') {
        await this.ask(interaction, spawnId);
      } else if (action === 'add') {
        // A form has to be the first answer, so whether it is still open is checked when it comes back.
        await interaction.showModal(screenshotForm(spawnId));
      } else if (action === 'noLoot' || action === 'absent') {
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        const report = await this.api.declineLoot(spawnId, interaction.user.id, action === 'noLoot' ? 'NO_LOOT' : 'ABSENT');
        await interaction.editReply(`👍 Noted for ${report.boss}: ${action === 'noLoot' ? 'no loot' : 'you were not there'}. You can still add a screenshot if that changes.`);
      } else if (action === 'remind') {
        await interaction.deferUpdate();
        await interaction.editReply(lootPanel(await this.remindMissing(spawnId, interaction.user.id), interaction.user.id));
      }
      return;
    }
    if (interaction.isStringSelectMenu() && action === 'open') {
      await interaction.deferUpdate();
      await interaction.editReply(lootPanel(await this.api.getLoot(interaction.values[0]!), interaction.user.id));
    } else if (interaction.isStringSelectMenu() && action === 'removePlayers') {
      await interaction.deferUpdate();
      await interaction.editReply(lootPanel(await this.api.changeLootPlayers(spawnId, interaction.user.id, { remove: interaction.values }), interaction.user.id));
    } else if (interaction.isUserSelectMenu() && action === 'addPlayers') {
      await interaction.deferUpdate();
      const channel = await this.channelOf(await this.api.getLoot(spawnId));
      const players = [...interaction.users.values()].filter((user) => !user.bot);
      if (players.length === 0) return;
      const report = await this.api.changeLootPlayers(spawnId, interaction.user.id, { add: Object.fromEntries(players.map((user) => [user.id, user.displayName])) });
      const pinged = report.notify.length === 0 || (await this.ping(report, report.notify, channel));
      await interaction.editReply({ ...lootPanel(report, interaction.user.id), content: pinged ? '' : NOT_PINGED });
    }
  }

  /** [Ask for loot], under the dead boss's alert or in the reporter's private panel. */
  private async ask(interaction: ButtonInteraction, spawnId: string): Promise<void> {
    const onAlert = !interaction.message.flags.has(MessageFlags.Ephemeral);
    if (onAlert) {
      const reporter = reporterIdOfAlert(interaction.message);
      if (reporter !== undefined && reporter !== interaction.user.id) {
        await interaction.reply({ content: '⚠️ Only the player who reported this boss can ask for the loot.', flags: MessageFlags.Ephemeral });
        return;
      }
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    } else {
      await interaction.deferUpdate();
    }

    const before = await this.api.getLoot(spawnId);
    // Checked before anyone is asked for something there is no place for.
    const channel = await this.channelOf(before, interaction.guildId);
    let report: LootReport;
    let pinged = true;
    try {
      const asked = await this.api.askForLoot(spawnId, interaction.user.id, channel.guild.id);
      report = asked;
      // Also when nobody clicked [On site]: whoever was there finds the button in the channel.
      pinged = await this.ping(asked, asked.notify, channel);
    } catch (error) {
      if (!(error instanceof ApiError && error.problem?.code === 'already_asked')) throw error;
      report = await this.api.getLoot(spawnId);
    }
    await interaction.editReply({ ...lootPanel(report, interaction.user.id), content: pinged ? '' : NOT_PINGED });
    if (onAlert) {
      await ignoreUnknownMessage(interaction.message.edit({ components: [addScreenshotRow(spawnId)] }), 'offer the loot form on');
    }
  }

  /** Pings the players in the loot channel, with the button for their screenshots. False when that failed. */
  private async ping(report: LootReport, players: string[], channel: TextChannel, reminder = false): Promise<boolean> {
    const chunks = mentionChunks(lootChannelHeadline(report, reminder), players);
    try {
      for (const [i, content] of chunks.entries()) {
        await channel.send({
          content,
          allowedMentions: { parse: [], users: chunkMentions(content, players).users },
          components: i === chunks.length - 1 ? [addScreenshotRow(report.spawn_id)] : [],
          ...once(),
        });
      }
    } catch (error) {
      console.warn(`[loot] Could not post in #${channel.name}:`, (error as Error).message);
      return false;
    }
    console.info(`[loot] ${report.boss} @ ${report.server_name}: pinged ${players.length} player(s) in #${channel.name}`);
    return true;
  }

  /** [Remind] on the website, or the automatic one. A refusal (closed meanwhile, no channel) stays one, so it is not tried again. */
  async onReminder({ spawn_id, requested_by_discord_user_id }: LootReminder): Promise<void> {
    try {
      await this.remindMissing(spawn_id, requested_by_discord_user_id);
    } catch (error) {
      if (!(error instanceof UserError || (error instanceof ApiError && error.status < 500))) throw error;
      console.warn(`[loot] Could not remind about ${spawn_id} from the website:`, error.message);
    }
  }

  /** Tells the player. Whether it arrives changes nothing, so it is not tried again. */
  async onRoleChanged(change: BossRoleChanged): Promise<void> {
    try {
      await this.client.users.send(change.discord_user_id, { ...bossRoleMessage(change, this.guildName(change.guild_id)), ...once() });
    } catch (error) {
      console.info(`[loot] Could not tell ${change.discord_user_id} about their boss role:`, (error as Error).message);
    }
  }

  /** The admins' daily message about requests that ended incomplete; none when there are none. */
  async reportLate(adminIds: string[], since: Date, until: Date, websiteUrl: string): Promise<void> {
    const message = lateLootMessage(await this.api.getEndedLoot(since, until), websiteUrl, (id) => this.guildName(id));
    if (!message) return;
    for (const admin of adminIds) {
      try {
        await this.client.users.send(admin, { ...message, ...once() });
      } catch (error) {
        console.warn(`[loot] Could not message admin ${admin}:`, (error as Error).message);
      }
    }
  }

  private guildName(id: string): string {
    return this.client.guilds.cache.get(id)?.name ?? 'Discord';
  }

  private async remindMissing(spawnId: string, requestedBy: string | null): Promise<LootReport> {
    // Checked before anyone counts as reminded.
    const channel = await this.channelOf(await this.api.getLoot(spawnId));
    const report = await this.api.remindAboutLoot(spawnId, requestedBy);
    return this.remind(report, report.notify, channel);
  }

  /**
   * Reminds the players in private, one after another. Those who cannot be reached are
   * pinged in the loot channel once more.
   */
  private async remind(report: LootReport, players: string[], channel: TextChannel): Promise<LootReport> {
    const unreachable: string[] = [];
    for (const player of players) {
      try {
        await this.client.users.send(player, { ...lootReminderMessage(report, channel), ...once() });
      } catch (error) {
        console.info(`[loot] Could not message ${player}:`, (error as Error).message);
        unreachable.push(player);
      }
    }
    console.info(`[loot] ${report.boss} @ ${report.server_name}: reminded ${players.length - unreachable.length} of ${players.length} player(s) by DM`);
    if (unreachable.length === 0) return report;
    await this.ping(report, unreachable, channel, true);
    return this.api.markLootUnreachable(report.spawn_id, unreachable);
  }

  /** The form came back: posts the pictures, then ticks the player off. */
  private async submit(interaction: ModalSubmitInteraction, spawnId: string): Promise<void> {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const files = [...interaction.fields.getUploadedFiles(UPLOAD_FIELD, true).values()];
    checkFiles(files);
    const report = await this.api.getLoot(spawnId);
    if (!takesScreenshotOf(report, interaction.user.id)) {
      throw new UserError('The time for these screenshots is over.');
    }
    const channel = await this.channelOf(report);
    const player = { id: interaction.user.id, name: interaction.user.displayName };
    // Uploaded again: the links to files from a form stop working after a while.
    const posted = await channel.send({
      content: screenshotCaption(report, player),
      files: files.map((file) => ({ attachment: file.url, name: file.name })),
      allowedMentions: { parse: [] },
      // Like @silent: only the request itself should notify anyone.
      flags: MessageFlags.SuppressNotifications,
      ...once(interaction.id),
    });
    let previous: { channel_id: string; message_id: string } | null;
    try {
      ({ previous } = await this.api.saveLootScreenshot(spawnId, player, { channelId: channel.id, id: posted.id }));
    } catch (error) {
      await ignoreUnknownMessage(posted.delete(), 'take back');
      throw error;
    }
    if (previous) await this.deleteMessage(previous);
    await interaction.editReply(`✅ Thanks! Your loot is here: ${posted.url}`);
  }

  private async deleteMessage({ channel_id, message_id }: { channel_id: string; message_id: string }): Promise<void> {
    const channel = this.client.channels.cache.get(channel_id);
    if (channel?.isTextBased() && 'messages' in channel) {
      await ignoreUnknownMessage(channel.messages.delete(message_id), 'replace');
    }
  }

  /** The loot channel of the report's world on the server it was asked on, usable by the bot. */
  private async channelOf(report: LootReport, askedOn: string | null = null): Promise<TextChannel> {
    const guildId = report.loot?.guild_id ?? askedOn;
    const guild = guildId ? this.client.guilds.cache.get(guildId) : undefined;
    if (!guild) {
      throw new UserError(guildId ? 'The bot is no longer on that Discord server.' : 'Use /loot on a Discord server.');
    }
    const text = [...guild.channels.cache.values()].filter((c): c is TextChannel => c.type === ChannelType.GuildText);
    const [channel] = await this.channels.select(text, report.server_name);
    if (!channel) {
      throw new UserError(
        `This server has no loot channel for ${report.server_name}. An admin can choose one on the website (Players tab) or create #${this.channels.prefix}${report.server_name.toLowerCase()}.`,
      );
    }
    const needed = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.AttachFiles];
    if (!channel.permissionsFor(this.client.user!)?.has(needed)) {
      throw new UserError(`The bot may not post pictures in <#${channel.id}>. It needs View Channel, Send Messages and Attach Files there.`);
    }
    return channel;
  }
}

function checkFiles(files: Pick<Attachment, 'contentType' | 'size' | 'name'>[]): void {
  for (const file of files) {
    if (!file.contentType?.startsWith('image/')) {
      throw new UserError(`${file.name} is not a picture.`);
    }
    if (file.size > MAX_FILE_BYTES) {
      throw new UserError(`${file.name} is too big, 10 MB at most.`);
    }
  }
}
