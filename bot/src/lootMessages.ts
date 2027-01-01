import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  FileUploadBuilder,
  InteractionContextType,
  LabelBuilder,
  ModalBuilder,
  SlashCommandBuilder,
  StringSelectMenuBuilder,
  TimestampStyles,
  UserSelectMenuBuilder,
  escapeMarkdown,
  time,
  type BaseMessageOptions,
} from 'discord.js';
import type { BossRoleChanged } from './events.js';
import { withReporterId } from './messages.js';

export interface LootPlayer {
  discord_user_id: string;
  name: string | null;
  /** NO_LOOT / ABSENT: what they answered; EXCUSED: let off by an admin. */
  status: 'WAITING' | 'SENT' | 'NO_LOOT' | 'ABSENT' | 'EXCUSED';
  /** The bot could not send them the private reminder. */
  dm_failed: boolean;
  reminded: boolean;
  message_url: string | null;
}

/** A boss report and, once its reporter asked for them, the loot screenshots. */
export interface LootReport {
  spawn_id: string;
  boss: string;
  server_name: string;
  reported_by_discord_user_id: string | null;
  /** When it was killed, else (nobody said so) reported. */
  killed_at: string;
  active: boolean;
  /** An admin may take the boss role of that world over a missing screenshot. */
  role_at_stake?: boolean;
  loot: { guild_id: string; open: boolean; expires_at: string; players: LootPlayer[] } | null;
}

/** Prefixes of the custom ids; none may match a button of the alerts. */
const ACTIONS = {
  lask: 'ask',
  lremind: 'remind',
  lshot: 'add',
  lnone: 'noLoot',
  laway: 'absent',
  lform: 'submit',
  lplus: 'addPlayers',
  lminus: 'removePlayers',
  lopen: 'open',
} as const;
const SEPARATOR = '|';

export type LootId = { action: (typeof ACTIONS)[keyof typeof ACTIONS]; spawnId: string };

export function parseLootId(customId: string): LootId | null {
  const [prefix = '', spawnId] = customId.split(SEPARATOR);
  return spawnId && Object.hasOwn(ACTIONS, prefix) ? { action: ACTIONS[prefix as keyof typeof ACTIONS], spawnId } : null;
}

const id = (prefix: keyof typeof ACTIONS, spawnId: string) => prefix + SEPARATOR + spawnId;

export const lootCommand = new SlashCommandBuilder()
  .setName('loot')
  .setDescription('Loot screenshots of the bosses you reported: ask for them and see who is missing')
  .setContexts(InteractionContextType.Guild);

const askButton = (spawnId: string, reporterId?: string | null) => new ButtonBuilder().setCustomId(withReporterId(id('lask', spawnId), reporterId)).setLabel('Ask for loot').setEmoji('📸').setStyle(ButtonStyle.Primary);
const addButton = (spawnId: string) => new ButtonBuilder().setCustomId(id('lshot', spawnId)).setLabel('Add screenshot').setEmoji('📸').setStyle(ButtonStyle.Primary);

/** Under the alert of a dead boss; `reporterId` is who may click it (see reporterIdOfAlert). */
export function askForLootRow(spawnId: string, reporterId?: string | null): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(askButton(spawnId, reporterId));
}

/** The same place once the reporter asked. */
export function addScreenshotRow(spawnId: string): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    addButton(spawnId),
    new ButtonBuilder().setCustomId(id('lnone', spawnId)).setLabel('No loot').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(id('laway', spawnId)).setLabel("I wasn't there").setStyle(ButtonStyle.Secondary),
  );
}

/** Whether the player may still add one: in time, or late while theirs is missing. */
export function takesScreenshotOf(report: LootReport, playerId: string): boolean {
  return !!report.loot && (report.loot.open || report.loot.players.some((p) => p.discord_user_id === playerId && p.status === 'WAITING'));
}

/** Tells a player that their boss role is gone, with a button per screenshot that brings it back, or that it is back. */
export function bossRoleMessage(change: BossRoleChanged, guildName: string): BaseMessageOptions {
  const where = `the boss channels on **${escapeMarkdown(guildName)}**`;
  if (!change.taken) return { content: `✅ You have access to ${where} again.` };
  // Discord allows 5 rows of 5 buttons.
  const buttons = change.owed.slice(0, 25).map((o) =>
    new ButtonBuilder()
      .setCustomId(id('lshot', o.spawn_id))
      .setLabel(`${o.boss}, ${o.killed_at.slice(0, 10)}`)
      .setEmoji('📸')
      .setStyle(ButtonStyle.Primary),
  );
  const rows: ActionRowBuilder<ButtonBuilder>[] = [];
  for (let i = 0; i < buttons.length; i += 5) {
    rows.push(new ActionRowBuilder<ButtonBuilder>().addComponents(buttons.slice(i, i + 5)));
  }
  return {
    content:
      `🚫 An admin took your access to ${where}, because your loot screenshot is missing. ` +
      `You get it back by itself once you add ${change.owed.length > 1 ? `all ${change.owed.length} missing ones` : 'it'}. Had no loot, or were not there? Tell an admin.`,
    components: rows,
  };
}

/** The admins' daily message; null when nobody is late. */
export function lateLootMessage(reports: LootReport[], websiteUrl: string, guildNameOf: (guildId: string) => string): BaseMessageOptions | null {
  const lines = reports.flatMap((r) => {
    const missing = (r.loot?.players ?? []).filter((p) => p.status === 'WAITING');
    return missing.length > 0 ? [`**${escapeMarkdown(r.boss)}** · ${escapeMarkdown(guildNameOf(r.loot!.guild_id))}: ${missing.map((p) => (p.name ? escapeMarkdown(p.name) : `<@${p.discord_user_id}>`)).join(', ')}`] : [];
  });
  if (lines.length === 0) return null;
  const shown: string[] = [];
  let length = 0;
  for (const line of lines) {
    const cut = line.length > 1000 ? `${line.slice(0, 999)}…` : line;
    length += cut.length + 1;
    if (length > LIST_LIMIT) break;
    shown.push(cut);
  }
  if (shown.length < lines.length) shown.push(`…and ${lines.length - shown.length} more`);
  return {
    embeds: [new EmbedBuilder().setTitle('📸 Loot screenshots that never came').setColor(0x7c3aed).setDescription(shown.join('\n')).setFooter({ text: 'Excuse them or take the boss role: Players tab, Missing loot screenshots' })],
    components: [new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('Players').setURL(websiteUrl))],
    allowedMentions: { parse: [] },
  };
}

export const UPLOAD_FIELD = 'shots';
export const MAX_SCREENSHOTS = 5;

export function screenshotForm(spawnId: string): ModalBuilder {
  return new ModalBuilder()
    .setCustomId(id('lform', spawnId))
    .setTitle('Your loot')
    .addLabelComponents(
      new LabelBuilder()
        .setLabel('Screenshots')
        .setDescription(`Up to ${MAX_SCREENSHOTS} pictures, 10 MB each. They replace any you added before.`)
        .setFileUploadComponent(new FileUploadBuilder().setCustomId(UPLOAD_FIELD).setMinValues(1).setMaxValues(MAX_SCREENSHOTS).setRequired(true)),
    );
}

const titleOf = (report: LootReport) => `**${escapeMarkdown(report.boss)}** · ${escapeMarkdown(report.server_name)}`;

/** The private reminder to a player. Private messages name the Discord server, not the world: each server plays one. It says where the picture goes: that channel is public. */
export function lootReminderMessage(report: LootReport, channel: { id: string; guild: { name: string } }): BaseMessageOptions {
  const until = report.loot ? ` You can add it until ${time(new Date(report.loot.expires_at), TimestampStyles.ShortDateTime)}.` : '';
  const stake = report.role_at_stake ? '\n⚠️ If you do not answer by then, an admin may take your access to the boss channels.' : '';
  return {
    content:
      `⏰ Reminder: a screenshot of your loot is still missing: **${escapeMarkdown(report.boss)}**, ${time(new Date(report.killed_at), TimestampStyles.ShortDateTime)}.\n` +
      `${report.reported_by_discord_user_id ? `<@${report.reported_by_discord_user_id}>, who reported the boss,` : 'The player who reported the boss'} is asking. It will be posted in <#${channel.id}> on **${escapeMarkdown(channel.guild.name)}**.${until}${stake}`,
    components: [addScreenshotRow(report.spawn_id)],
  };
}

/** The headline in the loot channel, before the pings; also for those nobody listed. */
export function lootChannelHeadline(report: LootReport, reminder = false): string {
  return `${reminder ? '⏰ Reminder, loot still wanted' : '📸 Loot wanted'}: ${titleOf(report)}, ${time(new Date(report.killed_at), TimestampStyles.ShortDateTime)}. Were you there? Add your screenshot.`;
}

/** The text above a player's pictures. */
export function screenshotCaption(report: LootReport, player: { id: string; name: string }): string {
  return `${titleOf(report)} · ${time(new Date(report.killed_at), TimestampStyles.ShortDateTime)}\nLoot of **${escapeMarkdown(player.name)}** (<@${player.id}>)`;
}

/** "2/5": how many of the players who owe one have sent theirs. */
export function progressOf(report: LootReport): string {
  const players = (report.loot?.players ?? []).filter((p) => p.status === 'WAITING' || p.status === 'SENT');
  return `${players.filter((p) => p.status === 'SENT').length}/${players.length}`;
}

/** Room for the headline within Discord's 4096 characters. */
const LIST_LIMIT = 3800;

/** The private view of one report: its reporter runs it, an admin (`viewerId` is someone else) may only remind. */
export function lootPanel(report: LootReport, viewerId: string): BaseMessageOptions {
  const isOwn = report.reported_by_discord_user_id === viewerId;
  const embed = new EmbedBuilder().setTitle(`📸 Loot: ${report.boss}, ${report.server_name}`).setColor(0x7c3aed);
  const { loot } = report;
  if (!loot) {
    embed.setDescription(
      report.active
        ? 'The boss is still alive. Mark it as dead first, then ask for the loot.'
        : 'You have not asked for screenshots yet. The bot will ping everyone who clicked **On site** in the loot channel.',
    );
    return { content: '', embeds: [embed], components: report.active ? [] : [askForLootRow(report.spawn_id)] };
  }

  const of = (status: LootPlayer['status']) => loot.players.filter((p) => p.status === status);
  const missing = of('WAITING');
  const lines = [
    ...missing.map((p) => `⏳ <@${p.discord_user_id}>${p.dm_failed ? ' (reminder DM not delivered)' : p.reminded ? ' (reminded by DM)' : ''}`),
    ...of('SENT').map((p) => `✅ <@${p.discord_user_id}>${p.message_url ? ` ([screenshot](${p.message_url}))` : ''}`),
    ...of('NO_LOOT').map((p) => `➖ <@${p.discord_user_id}> (no loot)`),
    ...of('ABSENT').map((p) => `➖ <@${p.discord_user_id}> (says they were not there)`),
    ...of('EXCUSED').map((p) => `➖ <@${p.discord_user_id}> (excused by an admin)`),
  ];
  const shown: string[] = [];
  let length = 0;
  for (const line of lines) {
    length += line.length + 1;
    if (length > LIST_LIMIT) break;
    shown.push(line);
  }
  if (shown.length < lines.length) shown.push(`…and ${lines.length - shown.length} more`);
  const end = time(new Date(loot.expires_at), TimestampStyles.RelativeTime);
  embed.setDescription(
    [`**${progressOf(report)}** sent · ${loot.open ? `closes ${end}` : `closed ${end}`}`, ...(isOwn ? [] : [`Reported by ${report.reported_by_discord_user_id ? `<@${report.reported_by_discord_user_id}>` : 'a deleted account'}`]), ...(shown.length ? shown : [isOwn ? 'Nobody clicked **On site**. Add the players below.' : 'Nobody clicked **On site**.'])].join('\n'),
  );
  if (!loot.open) return { content: '', embeds: [embed], components: [] };

  const toRemind = missing.filter((p) => !p.reminded).length;
  const removable = missing.slice(0, 25);
  const components: ActionRowBuilder<ButtonBuilder | UserSelectMenuBuilder | StringSelectMenuBuilder>[] = [
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(id('lremind', report.spawn_id))
        .setLabel(toRemind ? `Remind (${toRemind})` : 'Remind')
        .setEmoji('⏰')
        .setStyle(ButtonStyle.Primary)
        .setDisabled(toRemind === 0),
    ),
  ];
  if (!isOwn) return { content: '', embeds: [embed], components: components as ActionRowBuilder<ButtonBuilder>[] };
  components.push(
    new ActionRowBuilder<UserSelectMenuBuilder>().addComponents(
      new UserSelectMenuBuilder().setCustomId(id('lplus', report.spawn_id)).setPlaceholder('Add players who were there').setMinValues(1).setMaxValues(10),
    ),
  );
  if (removable.length > 0) {
    components.push(
      new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId(id('lminus', report.spawn_id))
          .setPlaceholder('Remove players')
          .setMinValues(1)
          .setMaxValues(removable.length)
          .addOptions(removable.map((p) => ({ label: p.name || `Player ${p.discord_user_id}`, value: p.discord_user_id }))),
      ),
    );
  }
  return { content: '', embeds: [embed], components: components as ActionRowBuilder<ButtonBuilder>[] };
}

/** /loot with several reports: which one? */
export function lootReportMenu(reports: LootReport[], viewerId: string): BaseMessageOptions {
  return {
    content: 'Which boss?',
    components: [
      new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId(id('lopen', 'menu'))
          .setPlaceholder('Choose a report')
          .addOptions(
            reports.map((r) => ({
              label: `${r.boss}, ${r.server_name}`,
              description: `${r.loot ? `${progressOf(r)} sent` : 'Not asked yet'} · ${r.killed_at.slice(0, 16).replace('T', ' ')} UTC${r.reported_by_discord_user_id === viewerId ? '' : " · another player's report"}`,
              value: r.spawn_id,
            })),
          ),
      ),
    ],
  };
}
