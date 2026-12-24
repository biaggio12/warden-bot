import {
  ActionRowBuilder,
  ComponentType,
  MessageFlags,
  SlashCommandBuilder,
  StringSelectMenuBuilder,
  escapeMarkdown,
  type AutocompleteInteraction,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type StringSelectMenuInteraction,
} from 'discord.js';
import type { AlertChannels } from './alertChannels.js';
import type { AlertPresence } from './alertPresence.js';
import type { ApiClient, Boss } from './api.js';
import { bossDeadConfirmation, bossPresence, type BossButton } from './bossMessages.js';
import { monsterNameOfAlert, togglePresence } from './messages.js';
import { CachedList, rankMatches, type MonsterCatalog } from './monsterCatalog.js';
import { UserError, resolveReportWorld } from './reportCommand.js';

const SPOT_MENU = 'bspot';
const NOT_SURE = 'unknown';
/** How long /nemesis waits for the place; a boss does not wait much longer. */
export const SPOT_TIMEOUT_MS = 2 * 60_000;

/** The places a boss can be at, to choose from. */
export function spotMenu(boss: Boss): StringSelectMenuBuilder {
  return new StringSelectMenuBuilder()
    .setCustomId(SPOT_MENU)
    .setPlaceholder('Choose the place')
    .addOptions([...boss.spots.map((spot, i) => ({ label: spot, value: String(i) })), { label: 'Not sure', value: NOT_SURE }]);
}

/** The place behind a value of spotMenu; null for "Not sure". */
export function pickedSpot(boss: Boss, value: string): string | null {
  return value === NOT_SURE ? null : boss.spots[Number(value)]!;
}

export const bossCommand = new SlashCommandBuilder()
  .setName('nemesis')
  .setDescription('Report a Nemesis boss - pings the boss role in #nemesis-<world>')
  .addStringOption((o) => o.setName('boss').setDescription('Which boss appeared').setRequired(true).setAutocomplete(true))
  .addStringOption((o) => o.setName('location').setDescription('Only if it is not at its usual spot (optional)').setMaxLength(255))
  .addStringOption((o) => o.setName('info').setDescription('Additional info (optional)').setMaxLength(500));

/** /nemesis and the buttons of the boss alerts. */
export class BossCommand {
  readonly bosses: CachedList<Boss>;

  constructor(
    private readonly api: ApiClient,
    private readonly catalog: MonsterCatalog,
    private readonly channels: AlertChannels,
    private readonly presence: AlertPresence,
  ) {
    this.bosses = new CachedList(() => api.getBosses(), 'bosses');
  }

  async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    // An autocomplete value (the boss's id) or a typed-in name.
    const input = interaction.options.getString('boss', true).trim();
    const boss = (await this.bosses.get()).find((b) => String(b.id) === input || b.name.toLowerCase() === input.toLowerCase());
    if (!boss) {
      throw new UserError(`Unknown boss "${input}". Pick one from the suggestions.`);
    }
    const world = await resolveReportWorld(interaction, this.api, this.catalog, this.channels);
    const location = interaction.options.getString('location') ?? (await this.askSpot(interaction, boss));
    if (location === undefined) {
      return;
    }
    await this.api.reportBoss(interaction.user.id, {
      boss_id: boss.id,
      server_name: world,
      location_description: location,
      additional_info: interaction.options.getString('info'),
      discord_guild_id: interaction.guildId,
      role_pinged: false,
    });
    await interaction.editReply({
      components: [],
      content: `✅ Reported **${escapeMarkdown(boss.name)}** on **${world}**. The alert will appear in ${await this.channels.describe(interaction.guildId, world)}.`,
    });
  }

  /**
   * A boss with several spots: asks which one in the private reply. null = its only spot or
   * "not sure" (the backend fills it in); undefined = no answer in time, nothing is reported.
   */
  private async askSpot(interaction: ChatInputCommandInteraction, boss: Boss): Promise<string | null | undefined> {
    if (boss.spots.length < 2) {
      return null;
    }
    const reply = await interaction.editReply({
      content: `Where is **${escapeMarkdown(boss.name)}**?`,
      components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(spotMenu(boss))],
    });
    let choice: StringSelectMenuInteraction;
    try {
      choice = await reply.awaitMessageComponent({ componentType: ComponentType.StringSelect, time: SPOT_TIMEOUT_MS });
    } catch {
      await interaction.editReply({ content: '⌛ No place chosen, so nothing was reported. Use /nemesis again.', components: [] });
      return undefined;
    }
    await choice.deferUpdate();
    return pickedSpot(boss, choice.values[0]!);
  }

  async autocomplete(interaction: AutocompleteInteraction): Promise<void> {
    const focused = interaction.options.getFocused(true);
    const found = rankMatches(await this.bosses.get(), focused.value, (b) => b.name);
    await interaction.respond(found.map((b) => ({ name: b.name, value: String(b.id) })));
  }

  async handleButton(interaction: ButtonInteraction, { action, spawnId }: BossButton): Promise<void> {
    if (action === 'dead') {
      await interaction.reply({ ...bossDeadConfirmation(spawnId, monsterNameOfAlert(interaction.message) ?? 'this boss'), flags: MessageFlags.Ephemeral });
      return;
    }
    await interaction.deferUpdate();
    if (action === 'confirm') {
      await this.api.killBoss(interaction.user.id, spawnId);
      await interaction.editReply({ content: '💀 Marked as dead. Players on the way have been told.', components: [] });
      return;
    }
    const embed = interaction.message.embeds[0];
    if (!embed) return;
    await this.presence.change(
      { spawnId, messageId: interaction.message.id },
      embed.toJSON(),
      (presence) => togglePresence(presence, action === 'omw' ? 'onMyWay' : 'onSite', interaction.user.id),
      (next) => interaction.editReply({ embeds: [bossPresence(next)] }),
    );
  }
}
