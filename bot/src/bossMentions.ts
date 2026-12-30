import { ActionRowBuilder, ComponentType, MessageFlags, StringSelectMenuBuilder, escapeMarkdown, type Message } from 'discord.js';
import type { AlertChannels } from './alertChannels.js';
import { ApiError, type ApiClient, type Boss } from './api.js';
import { rolesOfBoss } from './bossMessages.js';
import type { CachedList, MonsterCatalog } from './monsterCatalog.js';
import { ignoreUnknownMessage } from './notifier.js';

/** How long the bot's answer about a problem stays in the channel. */
const HINT_MS = 30_000;
const SPOT_MENU = 'bspot';
const NOT_SURE = 'unknown';
/** How long the bot waits for the place; a boss does not wait much longer. */
const SPOT_TIMEOUT_MS = 2 * 60_000;

/** The places a boss can be at, to choose from. */
function spotMenu(boss: Boss): StringSelectMenuBuilder {
  return new StringSelectMenuBuilder()
    .setCustomId(SPOT_MENU)
    .setPlaceholder('Choose the place')
    .addOptions([...boss.spots.map((spot, i) => ({ label: spot, value: String(i) })), { label: 'Not sure', value: NOT_SURE }]);
}

/** The place behind a value of spotMenu; null for "Not sure". */
function pickedSpot(boss: Boss, value: string): string | null {
  return value === NOT_SURE ? null : boss.spots[Number(value)]!;
}

/**
 * A player who mentions a boss's role (@Dracola) in a Nemesis channel reports that boss.
 * Discord says which roles a message mentions without the privileged Message Content
 * intent; the rest of its text stays unknown to the bot.
 */
export class BossMentions {
  constructor(
    private readonly api: ApiClient,
    private readonly catalog: MonsterCatalog,
    private readonly bosses: CachedList<Boss>,
    private readonly channels: AlertChannels,
    private readonly frontendUrl: string,
  ) {}

  async handle(message: Message): Promise<void> {
    if (message.author.bot || message.webhookId || !message.inGuild() || message.mentions.roles.size === 0 || !('name' in message.channel)) {
      return;
    }
    const { id, name } = message.channel;
    const world = await this.channels.worldOf({ id, name, guild: { id: message.guildId } }, await this.catalog.worlds.get());
    if (!world) {
      return;
    }
    const bosses = await this.bosses.get();
    // A role that names several bosses does not say which of them is there.
    const tagged = message.mentions.roles.map((role) => bosses.filter((b) => rolesOfBoss([role], b.name).length > 0)).filter((found) => found.length === 1);
    for (const boss of new Set(tagged.flat())) {
      try {
        await this.report(message, boss, world);
      } catch (error) {
        await this.explain(message, error);
        return;
      }
    }
  }

  private async report(message: Message<true>, boss: Boss, world: string): Promise<void> {
    // Talking about a boss that is already reported is not another report.
    const active = async () => (await this.api.getActiveBosses(message.author.id, world)).some((spawn) => spawn.boss.id === boss.id);
    if (await active()) {
      return;
    }
    let location: string | null = null;
    if (boss.spots.length > 1) {
      location = await this.askSpot(message, boss);
      if (await active()) {
        return; // someone else reported it meanwhile
      }
    }
    await this.api.reportBoss(message.author.id, {
      boss_id: boss.id,
      server_name: world,
      location_description: location,
      additional_info: null,
      discord_guild_id: message.guildId,
      role_tagged: true,
    });
  }

  /** Asks the author where the boss is; null when they are not sure or do not answer. */
  private async askSpot(message: Message<true>, boss: Boss): Promise<string | null> {
    const prompt = await message.reply({
      content: `Where is **${escapeMarkdown(boss.name)}**? The alert goes out when you choose.`,
      components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(spotMenu(boss))],
    });
    try {
      const choice = await prompt.awaitMessageComponent({
        componentType: ComponentType.StringSelect,
        time: SPOT_TIMEOUT_MS,
        filter: (i) => {
          if (i.user.id === message.author.id) return true;
          void i.reply({ content: 'Only the player who tagged the boss chooses the place.', flags: MessageFlags.Ephemeral }).catch(() => undefined);
          return false;
        },
      });
      await choice.deferUpdate();
      return pickedSpot(boss, choice.values[0]!);
    } catch {
      return null; // the boss is there anyway: the alert lists every place
    } finally {
      await ignoreUnknownMessage(prompt.delete(), 'delete the place question');
    }
  }

  private async explain(message: Message, error: unknown): Promise<void> {
    let content = `⚠️ The boss could not be reported. Try the website: ${this.frontendUrl}`;
    if (error instanceof ApiError && error.isDiscordNotLinked) {
      content = `⚠️ To report a boss by tagging it, link your Discord account first: ${this.frontendUrl}`;
    } else if (error instanceof ApiError && error.status < 500 && error.problem?.detail) {
      content = `⚠️ ${error.problem.detail}`;
    } else {
      console.error('[boss] Reporting from a mention failed:', error);
    }
    const hint = await message.reply({ content, flags: MessageFlags.SuppressEmbeds }).catch(() => null);
    if (hint) {
      setTimeout(() => void ignoreUnknownMessage(hint.delete(), 'delete hint'), HINT_MS).unref();
    }
  }
}
