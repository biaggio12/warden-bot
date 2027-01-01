import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
  EmbedBuilder,
  TimestampStyles,
  escapeMarkdown,
  time,
  type APIEmbed,
  type BaseMessageOptions,
  type Message,
} from 'discord.js';
import type { BossSpawned } from './events.js';
import { mentionChunks, reporterOf, tibiopediaImageUrl, withReporterId } from './messages.js';

/** Prefixes of the boss alert's buttons; none may match a Warden alert's button. */
const OMW = 'bomw';
const ON_SITE = 'bhere';
const DEAD = 'bdead';
const DEAD_CONFIRM = 'bdead!';
const SEPARATOR = '|';
/** Not one of the Warden alerts' field names, so neither sweep takes the other's alerts. */
const ENDS_FIELD = 'Alert ends';
const REMOVED_FIELD = 'Alert removed';

export type BossButton = { action: 'omw' | 'onSite' | 'dead' | 'confirm'; spawnId: string };

export function parseBossButton(customId: string): BossButton | null {
  const [prefix, spawnId] = customId.split(SEPARATOR);
  const action = prefix === OMW ? 'omw' : prefix === ON_SITE ? 'onSite' : prefix === DEAD ? 'dead' : prefix === DEAD_CONFIRM ? 'confirm' : null;
  return action && spawnId ? { action, spawnId } : null;
}

const button = (prefix: string, spawnId: string) => new ButtonBuilder().setCustomId(prefix + SEPARATOR + spawnId);

/** The alert posted in #nemesis-<world>. */
export function buildBossMessage(spawn: BossSpawned): BaseMessageOptions {
  const embed = new EmbedBuilder()
    .setTitle(`👹 ${spawn.boss.name}`)
    .setColor(0x7c3aed)
    .setThumbnail(tibiopediaImageUrl(spawn.boss.name))
    .addFields(
      { name: 'World', value: escapeMarkdown(spawn.server_name), inline: true },
      { name: ENDS_FIELD, value: time(new Date(spawn.expires_at), TimestampStyles.RelativeTime), inline: true },
      { name: 'Reported by', value: reporterOf(spawn), inline: true },
    )
    .setFooter({ text: '🏃 OMW: you are on your way · 📍 On site: you are there · ☠️ Dead: the boss is dead' })
    .setTimestamp(new Date(spawn.created_at));
  if (spawn.location) {
    embed.addFields({ name: 'Location', value: escapeMarkdown(spawn.location).slice(0, 1024) });
  }
  if (spawn.additional_info) {
    embed.addFields({ name: 'Additional info', value: escapeMarkdown(spawn.additional_info).slice(0, 1024) });
  }

  return {
    embeds: [embed],
    components: [
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        button(OMW, spawn.spawn_id).setLabel('OMW').setEmoji('🏃').setStyle(ButtonStyle.Primary),
        button(ON_SITE, spawn.spawn_id).setLabel('On site').setEmoji('📍').setStyle(ButtonStyle.Success),
        button(DEAD, withReporterId(spawn.spawn_id, spawn.reported_by_discord_user_id)).setLabel('Dead').setEmoji('☠️').setStyle(ButtonStyle.Danger),
      ),
    ],
  };
}

/**
 * Reads back a boss alert from the channel history: when it comes down, and its report
 * (null once it is marked dead, which removes the buttons). null for other messages.
 */
export function parseBossAlert(message: Pick<Message, 'embeds' | 'components'>): { spawnId: string | null; expiresAt: Date } | null {
  const field = message.embeds[0]?.fields.find((f) => f.name === ENDS_FIELD || f.name === REMOVED_FIELD);
  const unix = field?.value.match(/<t:(\d+):[a-zA-Z]>/)?.[1];
  if (!unix) return null;
  const spawnId = message.components
    .flatMap((row) => (row.type === ComponentType.ActionRow ? row.components : []))
    .map((c) => ('customId' in c && c.customId ? parseBossButton(c.customId) : null))
    .find((parsed) => parsed !== null)?.spawnId;
  return { spawnId: spawnId ?? null, expiresAt: new Date(Number(unix) * 1000) };
}

/** The second list means [On site] here; the Wardens' alerts call theirs "No need". */
export function bossPresence(embed: EmbedBuilder): EmbedBuilder {
  const fields = embed.data.fields ?? [];
  return EmbedBuilder.from(embed).setFields(fields.map((f) => ({ ...f, name: f.name.replace(/^No need/, 'On site') })));
}

/** The alert once the boss is dead; it stays, without buttons, until its original end. */
export function killedBossAlert(embed: APIEmbed, killer: string, at: Date, removed: boolean): EmbedBuilder {
  const fields = (embed.fields ?? []).flatMap((field) => {
    if (field.name !== ENDS_FIELD) return [field];
    const killed = { name: 'Killed', value: time(at, TimestampStyles.ShortTime), inline: true };
    return removed ? [killed, { ...field, name: REMOVED_FIELD }] : [killed];
  });
  return EmbedBuilder.from({ ...embed, fields })
    .setTitle((embed.title ?? '').replace(/^\S+\s+/, '💀 '))
    .setColor(0xb91c1c)
    .setDescription(`**Killed**, reported by ${killer}. No need to come.`)
    .setFooter({ text: 'The boss was killed' });
}

/** An alert whose time ran out, for DISCORD_DELETE_EXPIRED=false. */
export function expiredBossAlert(embed: APIEmbed): EmbedBuilder {
  const fields = (embed.fields ?? []).filter((field) => field.name !== ENDS_FIELD);
  return EmbedBuilder.from({ ...embed, fields })
    .setTitle((embed.title ?? '').replace(/^\S+\s+/, '⌛ '))
    .setColor(0x6b7280)
    .setFooter({ text: 'This report has expired' });
}

/** The ping to the players on the way: edits do not notify, a new message does. */
export function bossKillNotice(bossName: string, killer: string, userIds: string[]): string[] {
  return mentionChunks(`💀 **${escapeMarkdown(bossName)}** is dead, reported by ${killer}. No need to come:`, userIds);
}

/** The private "are you sure" after [Dead]: closing a report affects everyone. */
export function bossDeadConfirmation(spawnId: string, bossName: string): BaseMessageOptions {
  return {
    content: `Mark **${escapeMarkdown(bossName)}** as dead for everyone? Players on the way will be told.`,
    components: [new ActionRowBuilder<ButtonBuilder>().addComponents(button(DEAD_CONFIRM, spawnId).setLabel("Yes, it's dead").setStyle(ButtonStyle.Danger))],
  };
}

/**
 * The roles that stand for a boss: named exactly after it, else those with its whole name
 * in theirs ("Bank-Carlin Robby The Reckless").
 */
export function rolesOfBoss<T extends { name: string }>(roles: T[], bossName: string): T[] {
  const boss = roleKey(bossName);
  const exact = roles.filter((role) => roleKey(role.name) === boss);
  if (exact.length > 0) return exact;
  const words = new RegExp(`(?<![\\p{L}\\p{N}])${boss.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'u');
  return roles.filter((role) => words.test(roleKey(role.name)));
}

/** Role and boss names are compared like this: case and apostrophe style do not matter. */
function roleKey(name: string): string {
  return name.trim().toLowerCase().replace(/[’‘`]/g, "'");
}
