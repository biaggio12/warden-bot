import { MessageFlags, type ButtonInteraction } from 'discord.js';
import type { AlertPresence } from './alertPresence.js';
import type { ApiClient } from './api.js';
import { bossDeadConfirmation, bossPresence, type BossButton } from './bossMessages.js';
import { monsterNameOfAlert, togglePresence } from './messages.js';

/** The buttons of the boss alerts: [OMW], [On site] and [Dead]. */
export class BossButtons {
  constructor(
    private readonly api: ApiClient,
    private readonly presence: AlertPresence,
  ) {}

  async handle(interaction: ButtonInteraction, { action, spawnId }: BossButton): Promise<void> {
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
