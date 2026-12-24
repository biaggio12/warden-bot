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

export interface LootPlayer {
  discord_user_id: string;
  name: string | null;
  status: 'WAITING' | 'SENT';
  /** The bot could not send them a private message. */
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
  loot: { guild_id: string; open: boolean; expires_at: string; players: LootPlayer[] } | null;
}

/** Prefixes of the custom ids; none may match a button of the alerts. */
const ACTIONS = {
  lask: 'ask',
  lremind: 'remind',
  lshot: 'add',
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

const askButton = (spawnId: string) => new ButtonBuilder().setCustomId(id('lask', spawnId)).setLabel('Ask for loot').setEmoji('📸').setStyle(ButtonStyle.Primary);
const addButton = (spawnId: string) => new ButtonBuilder().setCustomId(id('lshot', spawnId)).setLabel('Add screenshot').setEmoji('📸').setStyle(ButtonStyle.Primary);

/** Under the alert of a dead boss. */
export function askForLootRow(spawnId: string): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(askButton(spawnId));
}

/** The same place once the reporter asked. */
export function addScreenshotRow(spawnId: string): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(addButton(spawnId));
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

/** The private message to a player. It says where the picture goes: that channel is public. */
export function lootRequestMessage(report: LootReport, channel: { id: string; guild: { name: string } }, reminder: boolean): BaseMessageOptions {
  const ask = reminder ? '⏰ Reminder: a screenshot of your loot is still missing' : '📸 Please add a screenshot of your loot';
  const until = report.loot ? ` You can add it until ${time(new Date(report.loot.expires_at), TimestampStyles.ShortDateTime)}.` : '';
  return {
    content:
      `${ask}: ${titleOf(report)}, ${time(new Date(report.killed_at), TimestampStyles.ShortDateTime)}.\n` +
      `${report.reported_by_discord_user_id ? `<@${report.reported_by_discord_user_id}>, who reported the boss,` : 'The player who reported the boss'} is asking. It will be posted in <#${channel.id}> on **${escapeMarkdown(channel.guild.name)}**.${until}`,
    components: [addScreenshotRow(report.spawn_id)],
  };
}

/** The headline in the loot channel, for the players with closed DMs and those nobody listed. */
export function lootChannelHeadline(report: LootReport): string {
  return `📸 Loot wanted: ${titleOf(report)}, ${time(new Date(report.killed_at), TimestampStyles.ShortDateTime)}. Were you there? Add your screenshot.`;
}

/** The text above a player's pictures. */
export function screenshotCaption(report: LootReport, player: { id: string; name: string }): string {
  return `${titleOf(report)} · ${time(new Date(report.killed_at), TimestampStyles.ShortDateTime)}\nLoot of **${escapeMarkdown(player.name)}** (<@${player.id}>)`;
}

/** "2/5": how many of the players have sent theirs. */
export function progressOf(report: LootReport): string {
  const players = report.loot?.players ?? [];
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
        : 'You have not asked for screenshots yet. The bot will message everyone who clicked **On site**.',
    );
    return { content: '', embeds: [embed], components: report.active ? [] : [askForLootRow(report.spawn_id)] };
  }

  const of = (status: LootPlayer['status']) => loot.players.filter((p) => p.status === status);
  const missing = of('WAITING');
  const lines = [
    ...missing.map((p) => `⏳ <@${p.discord_user_id}>${p.dm_failed ? ' (DMs closed, pinged in the loot channel)' : ''}${p.reminded ? ' (reminded)' : ''}`),
    ...of('SENT').map((p) => `✅ <@${p.discord_user_id}>${p.message_url ? ` ([screenshot](${p.message_url}))` : ''}`),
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
