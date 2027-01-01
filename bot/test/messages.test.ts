import { ButtonStyle, ComponentType } from 'discord.js';
import { describe, expect, it } from 'vitest';
import {
  tibiopediaImageUrl,
  bestiaryUrlOf,
  buildSpawnMessage,
  finishedButtonRows,
  isFinishedAlert,
  killButtonId,
  killSelectId,
  mentionChunks,
  chunkMentions,
  presenceButtonId,
  presenceListOf,
  presenceOf,
  togglePresence,
  parseKillCustomId,
  parsePostedAlert,
  withPresence,
  unixSeconds,
  killedAlert,
  finishedEmbed,
  reporterIdOfAlert,
} from '../src/messages.js';
import { postedAlert, spawnFixture } from './fixtures.js';

function render(options: Parameters<typeof buildSpawnMessage>[1] = {}, overrides: Parameters<typeof spawnFixture>[0] = {}) {
  const message = buildSpawnMessage(spawnFixture({ location_description: 'Lair *-2*', ...overrides }), options);
  const embed = (message.embeds![0] as { toJSON(): any }).toJSON();
  const row = (message.components![0] as { toJSON(): any } | undefined)?.toJSON();
  return { embed, button: row?.components[0], components: message.components! };
}

describe('buildSpawnMessage', () => {
  it.each([
    [{ reported_by_discord_user_id: '42', reported_by_characters: ['Sir Tester', 'Lady_Tester'] }, '<@42> (Sir Tester, Lady\\_Tester)'],
    [{ reported_by_discord_user_id: '42', reported_by_name: 'Luk_asz', reported_by_characters: ['Sir Tester'] }, 'Luk\\_asz (Sir Tester)'],
    [{ reported_by_characters: [], reported_by_name: 'lukasz' }, 'lukasz'],
    [{ reported_by_characters: ['Sir Tester'] }, 'Sir Tester'],
    [{ reported_by_characters: [] }, 'a player'],
  ])('shows who reported it (%o)', (overrides, expected) => {
    const { embed } = render({}, overrides);
    expect(embed.fields.find((f: { name: string }) => f.name === 'Reported by')).toEqual({ name: 'Reported by', value: expected, inline: true });
  });

  it('contains monster, location, relative countdown and an active [Killed] button', () => {
    const { embed, button } = render();
    const fields = JSON.stringify(embed.fields);

    expect(embed.title).toContain('Dragon Warden');
    expect(embed.fields.map((f: { name: string }) => f.name)).toEqual(['Class', 'Disappears', 'Reported by', 'Location']);
    expect(fields).toContain('Venore — Lair \\\\*-2\\\\*'); // city + markdown-escaped location
    expect(fields).not.toContain('Additional info');
    const unix = unixSeconds('2026-10-29T12:07:00Z');
    expect(embed.fields.find((f: { name: string }) => f.name === 'Disappears').value).toBe(`<t:${unix}:R> (<t:${unix}:t>)`);
    expect(button).toMatchObject({ type: ComponentType.Button, label: 'Hit / Completed ✅', style: ButtonStyle.Success });
    expect(button.disabled).toBeFalsy();
    expect(parseKillCustomId(button.custom_id)).toEqual({
      kind: 'button',
      spawnId: 'c7a6e1d2-9f3b-4b1a-8e2a-1c2d3e4f5a6b',
      monsterId: 142,
      serverName: 'Monza',
    });
  });

  it('an expired alert shows only the clock time, never "x minutes ago"', () => {
    const { embed } = render({ expired: true });
    expect(embed.fields.find((f: { name: string }) => f.name === 'Expired').value).toBe(`<t:${unixSeconds('2026-10-29T12:07:00Z')}:t>`);
    expect(embed.fields.some((f: { name: string }) => f.name === 'Disappears')).toBe(false);
  });

  it('finishedEmbed turns a leftover "Disappears" countdown into a fixed "Expired" time', () => {
    const unix = 1_800_000_000;
    const embed = finishedEmbed({ fields: [{ name: 'Disappears', value: `<t:${unix}:R> (<t:${unix}:t>)`, inline: true }] }).toJSON();
    expect(embed.fields).toEqual([{ name: 'Expired', value: `<t:${unix}:t>`, inline: true }]);
  });

  it('shows the creature GIF from Tibiopedia as thumbnail', () => {
    expect(render({}, { monster: { id: 1, name: 'Nibblemaw', category: 'Vermins' } }).embed.thumbnail)
      .toEqual({ url: 'https://tibiopedia.pl/images/static/monsters/nibblemaw.gif' });
  });

  it.each([
    ['Dragon Lord', 'dragon_lord'],
    ['Soul-Broken Harbinger', 'soul-broken_harbinger'],
    ["Mooh'Tah Warrior", 'moohtah_warrior'],
    ["Druid's Apparition", 'druids_apparition'],
    ['Fish (Creature)', 'fish'],
    ['Nomad (Basic)', 'nomad'],
    ['Horse (Brown)', 'horse_brown'],
  ])('maps %s to its Tibiopedia file name', (name, slug) => {
    expect(tibiopediaImageUrl(name)).toBe(`https://tibiopedia.pl/images/static/monsters/${slug}.gif`);
  });

  it('shows additional info when present', () => {
    const { embed } = render({}, { city: null, additional_info: 'Dwie osoby\nczekają' });

    expect(embed.fields).toContainEqual({ name: 'Location', value: 'Lair \\*-2\\*' });
    expect(embed.fields).toContainEqual({ name: 'Additional info', value: 'Dwie osoby\nczekają' });
  });

  it('removes every button once expired', () => {
    const { embed, components } = render({ expired: true, onMyWay: true });

    expect(components).toEqual([]);
    expect(embed.footer.text).toBe('This report has expired');
  });
});

describe('custom ids', () => {
  it('fit within the 100 character Discord limit', () => {
    const id = killButtonId({ spawnId: 'c7a6e1d2-9f3b-4b1a-8e2a-1c2d3e4f5a6b', monsterId: 2_147_483_647, serverName: 'Quintebra-Extra-Long' });
    expect(id.length).toBeLessThanOrEqual(100);
  });

  it('ignore foreign ids', () => {
    expect(parseKillCustomId('something-else')).toBeNull();
    expect(parseKillCustomId('wk|abc|nope|Monza')).toBeNull();
  });
});

describe('mentionChunks', () => {
  it('puts the headline and mentions in one message when they fit', () => {
    expect(mentionChunks('**Hydra**', ['1', '2'])).toEqual(['**Hydra** <@1> <@2>']);
    expect(mentionChunks('**Hydra**', [])).toEqual(['**Hydra**']);
    expect(mentionChunks('**Hydra**', ['1'], undefined, ['77'])).toEqual(['**Hydra** <@&77> <@1>']);
  });

  it('starts a new message when the limit would be exceeded', () => {
    expect(mentionChunks('**Hydra**', ['111', '222', '333'], 20)).toEqual(['**Hydra** <@111>', '<@222> <@333>']);
  });
});

describe('chunkMentions', () => {
  it('allows only the mentions in that chunk, out of those meant to be pinged', () => {
    expect(chunkMentions('💀 dead, reported by <@7>: <@42> <@43>', ['42', '43', '44'])).toEqual({ users: ['42', '43'], roles: [] });
    expect(chunkMentions('**Hydra** <@&77> <@1>', ['1'], ['77', '78'])).toEqual({ users: ['1'], roles: ['77'] });
  });
});

describe('reading back a posted alert', () => {
  it('finds the spawn id and expiry of an active alert', () => {
    const alert = parsePostedAlert(postedAlert(spawnFixture()) as never);

    expect(alert).toEqual({ spawnId: 'c7a6e1d2-9f3b-4b1a-8e2a-1c2d3e4f5a6b', expiresAt: new Date('2026-10-29T12:07:00Z') });
  });

  it('also reads an alert already marked as expired', () => {
    const message = postedAlert(spawnFixture(), { expired: true });

    expect(parsePostedAlert(message as never)?.expiresAt).toEqual(new Date('2026-10-29T12:07:00Z'));
    expect(parsePostedAlert(message as never)?.spawnId).toBeNull();
    expect(isFinishedAlert(message as never)).toBe(true);
    expect(isFinishedAlert(postedAlert(spawnFixture()) as never)).toBe(false);
  });

  it('ignores messages that are not alerts', () => {
    expect(parsePostedAlert({ embeds: [], components: [] } as never)).toBeNull();
  });

  it('keeps only [My bestiary] once the report is over', () => {
    const labels = (rows: { toJSON(): any }[]) => rows.map((row) => row.toJSON().components.map((c: { label: string }) => c.label));
    const finished = finishedButtonRows(postedAlert(spawnFixture(), { onMyWay: true, bestiaryUrl: 'https://warden.example/#bestiary' }) as never);
    const expired = buildSpawnMessage(spawnFixture(), { onMyWay: true, expired: true, bestiaryUrl: 'https://warden.example/#bestiary' }).components as { toJSON(): any }[];

    expect(labels(finished)).toEqual([['My bestiary']]);
    expect(labels(expired)).toEqual([['My bestiary']]);
    expect(finishedButtonRows(postedAlert(spawnFixture(), { onMyWay: true }) as never)).toEqual([]);
  });
});

describe('presence buttons and lists', () => {
  const embed = () => (buildSpawnMessage(spawnFixture()).embeds![0] as { toJSON(): any }).toJSON();

  it('adds [OMW] and [No Need] next to [Killed] only when requested', () => {
    const withButtons = (buildSpawnMessage(spawnFixture(), { onMyWay: true }).components![0] as { toJSON(): any }).toJSON();
    const without = (buildSpawnMessage(spawnFixture()).components![0] as { toJSON(): any }).toJSON();

    expect(withButtons.components.map((c: { label: string }) => c.label)).toEqual(['Hit / Completed ✅', 'OMW', 'No Need', 'Dead']);
    expect(without.components).toHaveLength(1);
  });

  it('round-trips both lists through the embed and drops empty fields', () => {
    const listed = withPresence(embed(), { onMyWay: ['111', '222'], onSite: ['333'] }).toJSON();
    expect(listed.fields).toContainEqual({ name: 'On my way (2)', value: '<@111>, <@222>' });
    expect(listed.fields).toContainEqual({ name: 'No need (1)', value: '<@333>' });
    expect(presenceOf(listed)).toEqual({ onMyWay: ['111', '222'], onSite: ['333'] });

    const emptied = withPresence(listed, { onMyWay: [], onSite: [] }).toJSON();
    expect(emptied.fields).toHaveLength(embed().fields.length);
  });

  it('shows players by name, and a mention only for one nobody could name', () => {
    const listed = withPresence(embed(), { onMyWay: ['111', '222', '333'], onSite: [] }, { '111': 'An_na', '333': '<@999>' }).toJSON();

    expect(listed.fields).toContainEqual({ name: 'On my way (3)', value: 'An\\_na, <@222>, <\u200b@999>' });
    expect(presenceOf(listed).onMyWay).toEqual(['222']);
  });

  it.each(['42', null])('tells the reporter (%s) from the [Dead] button, whatever the alert calls them', (id) => {
    const alert = postedAlert(spawnFixture({ reported_by_discord_user_id: id, reported_by_name: 'Lukasz' }), { onMyWay: true });

    expect(reporterIdOfAlert(alert as never)).toBe(id);
  });

  it('keeps a player on at most one list', () => {
    const start = { onMyWay: ['111'], onSite: [] };

    const arrived = togglePresence(start, 'onSite', '111');
    expect(arrived).toEqual({ onMyWay: [], onSite: ['111'] });
    expect(togglePresence(arrived, 'onMyWay', '111')).toEqual({ onMyWay: ['111'], onSite: [] });
    expect(togglePresence(arrived, 'onSite', '111')).toEqual({ onMyWay: [], onSite: [] });
  });

  it('names the first 10 players on a list and counts the rest as +N', () => {
    const ids = Array.from({ length: 15 }, (_, i) => String(100000000000000000n + BigInt(i)));

    const field = withPresence(embed(), { onMyWay: ids, onSite: [] }).toJSON().fields!.find((f) => f.name.startsWith('On my way'))!;

    expect(field.name).toBe('On my way (15)');
    expect(field.value).toBe(ids.slice(0, 10).map((id) => `<@${id}>`).join(', ') + ' +5');
  });

  it('shows exactly 10 players without a +N', () => {
    const ids = Array.from({ length: 10 }, (_, i) => String(100000000000000000n + BigInt(i)));

    const field = withPresence(embed(), { onMyWay: [], onSite: ids }).toJSON().fields!.find((f) => f.name.startsWith('No need'))!;

    expect(field.name).toBe('No need (10)');
    expect(field.value).not.toContain('+');
  });

  it('carries the alert message id through the character select', () => {
    const id = killSelectId({ spawnId: 's1', monsterId: 142, serverName: 'Monza', alertMessageId: '1234567890123456789' });

    expect(parseKillCustomId(id)).toEqual({ kind: 'select', spawnId: 's1', monsterId: 142, serverName: 'Monza', alertMessageId: '1234567890123456789' });
    expect(presenceListOf(presenceButtonId('onMyWay', 's1'))).toBe('onMyWay');
    expect(presenceListOf(presenceButtonId('onSite', 's1'))).toBe('onSite');
    expect(presenceListOf(killButtonId({ spawnId: 's1', monsterId: 1, serverName: 'Monza' }))).toBeNull();
    expect(parseKillCustomId(presenceButtonId('onSite', 's1'))).toBeNull();
  });
});

describe('alerts posted before the switch to English', () => {
  it('are still read back (expiry and "W drodze" list)', () => {
    const message = postedAlert(spawnFixture());
    const fields = message.embeds[0]!.fields.map((f) => (f.name === 'Disappears' ? { ...f, name: 'Znika' } : f));
    const legacy = { ...message, embeds: [{ fields: [...fields, { name: 'W drodze (1)', value: '<@111>' }] }] };

    expect(parsePostedAlert(legacy as never)?.expiresAt).toEqual(new Date('2026-10-29T12:07:00Z'));
    expect(presenceOf(legacy.embeds[0]).onMyWay).toEqual(['111']);
  });
});

describe('bestiary link', () => {
  const url = bestiaryUrlOf('https://warden.example/');

  it('adds a link to the web app bestiary after the other buttons', () => {
    const row = (buildSpawnMessage(spawnFixture(), { onMyWay: true, bestiaryUrl: url }).components![0] as { toJSON(): any }).toJSON();
    expect(row.components.at(-1)).toMatchObject({ style: ButtonStyle.Link, url: 'https://warden.example/#bestiary', label: 'My bestiary' });
  });

  it('explains the buttons in the footer of a live channel alert', () => {
    const footer = (message: ReturnType<typeof buildSpawnMessage>) => (message.embeds![0] as { toJSON(): any }).toJSON().footer?.text;
    expect(footer(buildSpawnMessage(spawnFixture(), { onMyWay: true }))).toContain('No Need');
    expect(footer(buildSpawnMessage(spawnFixture(), { note: 'dm' }))).toBeUndefined();
    expect(footer(buildSpawnMessage(spawnFixture(), { onMyWay: true, expired: true }))).toBe('This report has expired');
  });

  it('puts [My characters] in a second row, on channel alerts only', () => {
    const rows = buildSpawnMessage(spawnFixture(), { onMyWay: true, bestiaryUrl: url }).components!.map((r) => (r as { toJSON(): any }).toJSON());
    expect(rows).toHaveLength(2);
    expect(rows[1].components).toMatchObject([{ label: 'My characters', custom_id: 'chk|142|Monza' }]);
    expect(buildSpawnMessage(spawnFixture(), { note: 'dm' }).components).toHaveLength(1);
  });

  it('keeps the link usable when the alert expires', () => {
    const alert = postedAlert(spawnFixture(), { onMyWay: true, bestiaryUrl: url });
    const rows = finishedButtonRows(alert as never).map((row) => row.toJSON());

    expect(rows).toHaveLength(1);
    expect(rows[0]!.components).toMatchObject([{ style: ButtonStyle.Link, url }]);
    expect(isFinishedAlert({ ...alert, components: rows.map((r) => ({ type: r.type, components: r.components.map((c: any) => ({ ...c, toJSON: () => c })) })) } as never)).toBe(true);
  });
});

describe('killedAlert', () => {
  const live = () => buildSpawnMessage(spawnFixture()).embeds![0] as { toJSON(): any };
  const at = new Date('2026-11-07T21:03:00Z');
  const expiresAt = new Date('2026-11-07T21:30:00Z');
  const fieldsOf = (embed: { toJSON(): any }) => embed.toJSON().fields.map((f: { name: string; value: string }) => [f.name, f.value]);

  it('swaps the "Disappears" countdown for the fixed kill time', () => {
    const fields = fieldsOf(killedAlert(live().toJSON(), '<@7>', at));
    expect(fields.map(([name]: string[]) => name)).toEqual(['Class', 'Killed', 'Reported by', 'Location']);
    expect(Object.fromEntries(fields).Killed).toBe(`<t:${at.getTime() / 1000}:t>`);
  });

  it('says who reported it, without a time that keeps ageing', () => {
    expect(killedAlert(live().toJSON(), '<@7>', at).toJSON().description).toBe('**Killed**, reported by <@7>. No need to come.');
  });

  it('also says when it is removed, and the bot can still read that time back after a restart', () => {
    const embed = killedAlert(live().toJSON(), '<@7>', at, expiresAt);
    expect(Object.fromEntries(fieldsOf(embed)).Removed).toBe(`<t:${expiresAt.getTime() / 1000}:R>`);
    const parsed = parsePostedAlert({ embeds: [embed.toJSON()], components: [] } as any);
    expect(parsed?.expiresAt).toEqual(expiresAt);
  });
});
