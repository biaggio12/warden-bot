import { ChannelType, Collection, DiscordAPIError } from 'discord.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AlertChannels } from '../src/alertChannels.js';
import { AlertPresence } from '../src/alertPresence.js';
import { reporterIdOfAlert } from '../src/messages.js';
import { PlayerNames } from '../src/playerNames.js';
import { ApiError, type ApiClient, type Boss } from '../src/api.js';
import { BossButtons } from '../src/bossButtons.js';
import { parseBossAlert, parseBossButton, rolesOfBoss } from '../src/bossMessages.js';
import { BossMentions } from '../src/bossMentions.js';
import { BossNotifier, type BossNotifierOptions } from '../src/bossNotifier.js';
import { parseEvent, type BossSpawned } from '../src/events.js';
import { InteractionHandler, commands } from '../src/interactions.js';
import { parsePostedAlert } from '../src/messages.js';
import { CachedList, MonsterCatalog } from '../src/monsterCatalog.js';

const BOT_ID = 'bot-user';
const FALLBACK = '1528881722345652366';
const ROLE = '1528881722345652365';
const ID = 'c7a6e1d2-9f3b-4b1a-8e2a-1c2d3e4f5a6b';

const boss = (overrides: Partial<BossSpawned> = {}): BossSpawned => ({
  spawn_id: ID,
  boss: { name: 'Ferumbras', image_url: null },
  server_name: 'Monza',
  location: 'Ferumbras Citadel, Kharos',
  additional_info: null,
  reported_by_discord_user_id: '7',
  reported_by_characters: ['Sir Tester'],
  reported_by_name: null,
  discord_guild_id: null,
  role_tagged: false,
  created_at: '2026-12-24T12:00:00Z',
  expires_at: '2026-12-24T12:30:00Z',
  ...overrides,
});

/** A Discord message that applies its own edits, shaped like what discord.js exposes. */
function liveMessage(id: string, payload: any) {
  const message: any = { id, author: { id: BOT_ID }, payload };
  const apply = (change: any) => {
    if (change.content !== undefined) message.content = change.content;
    if (change.embeds) {
      const json = change.embeds[0].toJSON();
      message.embeds = [{ title: json.title, fields: json.fields, toJSON: () => json }];
    }
    if (change.components) {
      message.components = change.components.map((row: any) => {
        const json = row.toJSON();
        return { type: json.type, components: json.components.map((c: any) => ({ type: c.type, customId: c.custom_id })) };
      });
    }
    return message;
  };
  apply(payload);
  message.edit = vi.fn(async (change: any) => apply(change));
  message.delete = vi.fn(async () => undefined);
  message.fetch = vi.fn(async () => message);
  message.reply = vi.fn(async () => ({ delete: vi.fn(async () => undefined) }));
  return message;
}

function setup(options: Partial<BossNotifierOptions> = {}, channelName = 'nemesis-monza') {
  const sent: any[] = [];
  const channel = {
    id: 'chan-1',
    name: channelName,
    type: ChannelType.GuildText,
    guild: {
      id: 'guild-1',
      name: 'Guild',
      members: { fetch: vi.fn(async (id: string) => ({ id })) },
      roles: { cache: new Collection([
        [ROLE, { id: ROLE, name: 'ferumbras' }],
        [FALLBACK, { id: FALLBACK, name: 'Bosses' }],
        ['3', { id: '3', name: 'Gaz’haragoth' }],
      ]) },
    },
    send: vi.fn(async (payload: unknown) => {
      const message = liveMessage(`msg-${sent.length + 1}`, payload);
      sent.push(message);
      return message;
    }),
    messages: { fetch: vi.fn(async () => new Collection(sent.map((m) => [m.id, m]))) },
  };
  const client = {
    user: { id: BOT_ID },
    guilds: { cache: new Collection([['guild-1', { channels: { cache: new Collection([[channel.id, channel]]) } }]]) },
  };
  const presence = new AlertPresence();
  const create = () =>
    new BossNotifier(client as never, {
      channels: new AlertChannels(async () => [], 'nemesis-'),
      fallbackRoleIds: [],
      deleteExpired: true,
      presence,
      ...options,
    });
  return { notifier: create(), create, channel, sent, presence };
}

const killed = { spawn_id: ID, server_name: 'Monza', killed_by_discord_user_id: '8', killed_by_name: null };

/** Discord's own "no", unlike a failed connection. */
const refusal = (code: number) => new DiscordAPIError({ code, message: 'no' }, code, 403, 'POST', 'url', { files: [], body: undefined });

describe('BossNotifier', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-24T12:00:00Z'));
  });
  afterEach(() => vi.useRealTimers());

  it("pings the boss's own role, else the fallback the server has, else nobody", async () => {
    const other = { name: 'Dracola', image_url: null };
    const contentOf = async (options: Partial<BossNotifierOptions>, spawn: BossSpawned) => {
      const { notifier, sent } = setup(options);
      await notifier.onSpawned(spawn);
      return sent[0].payload.content;
    };
    const fallbackRoleIds = [FALLBACK, '999999999999999999'];

    expect(await contentOf({ fallbackRoleIds }, boss())).toBe(`<@&${ROLE}>`);
    expect(await contentOf({}, boss({ boss: { name: "Gaz'haragoth", image_url: null } }))).toBe('<@&3>');
    expect(await contentOf({ fallbackRoleIds }, boss({ boss: other }))).toBe(`**Dracola** <@&${FALLBACK}>`);
    expect(await contentOf({}, boss({ boss: other }))).toBe('**Dracola**');
  });

  it('posts once and leaves the role mention in place', async () => {
    const { notifier, sent } = setup();
    await notifier.onSpawned(boss());
    await notifier.onSpawned(boss()); // redelivered
    await vi.advanceTimersByTimeAsync(60_000);

    expect(sent).toHaveLength(1);
    expect(sent[0].content).toBe(`<@&${ROLE}>`);
    expect(sent[0].payload.allowedMentions).toEqual({ parse: [], roles: [ROLE] });
    expect(sent[0].edit).not.toHaveBeenCalled();
  });

  it("posts the embed alone when the player tagged the role", async () => {
    const { notifier, sent } = setup();
    await notifier.onSpawned(boss({ role_tagged: true }));

    expect(sent[0].payload.content).toBeUndefined();
    expect(sent[0].embeds[0].title).toBe('👹 Ferumbras');
    expect(sent[0].payload.allowedMentions).toEqual({ parse: [], roles: [] });
  });

  it('stays out of the Warden channels and of servers the reporter is not on', async () => {
    const wardens = setup({}, 'wardens-monza');
    await wardens.notifier.onSpawned(boss());
    expect(wardens.sent).toHaveLength(0);

    const stranger = setup();
    stranger.channel.guild.members.fetch.mockRejectedValue(refusal(10007));
    await stranger.notifier.onSpawned(boss());
    expect(stranger.sent).toHaveLength(0);

    const otherServer = setup();
    await otherServer.notifier.onSpawned(boss({ discord_guild_id: 'guild-2' }));
    expect(otherServer.sent).toHaveLength(0);
  });

  it('marks the alert dead once, pings the players on the way and deletes it at its end', async () => {
    const { notifier, sent, presence } = setup();
    await notifier.onSpawned(boss());
    const [alert] = sent;
    await presence.change({ spawnId: ID, messageId: alert.id }, alert.embeds[0].toJSON(), () => ({ onMyWay: ['8', '42'], onSite: [] }), (next) => alert.edit({ embeds: [next] }));

    await notifier.onKilled(killed);
    await notifier.onKilled(killed);

    expect(alert.embeds[0].title).toBe('💀 Ferumbras');
    expect(alert.components.flatMap((row: any) => row.components.map((c: any) => c.customId))).toEqual([`lask|${ID}|7`]);
    expect(alert.reply).toHaveBeenCalledTimes(1);
    expect(alert.reply.mock.calls[0][0].allowedMentions).toEqual({ parse: [], users: ['42'], repliedUser: false });
    expect(alert.delete).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(30 * 60_000);
    expect(alert.delete).toHaveBeenCalled();
  });

  it('finds the alert, with its list, after a restart', async () => {
    const ctx = setup();
    await ctx.notifier.onSpawned(boss());
    const [alert] = ctx.sent;
    await ctx.presence.change({ spawnId: ID, messageId: alert.id }, alert.embeds[0].toJSON(), () => ({ onMyWay: ['42'], onSite: [] }), (next) => alert.edit({ embeds: [next] }));
    ctx.notifier.dispose();

    const restarted = setup({ presence: new AlertPresence() });
    restarted.sent.push(alert);
    await restarted.notifier.sweepChannels();
    await restarted.notifier.onKilled(killed);

    expect(alert.embeds[0].title).toBe('💀 Ferumbras');
    expect(alert.reply.mock.calls[0][0].content).toContain('<@42>');
    await vi.advanceTimersByTimeAsync(30 * 60_000);
    expect(alert.delete).toHaveBeenCalled();
  });

  it('shows the reporter and the killer by name, and still knows who may ask for the loot', async () => {
    const names = new PlayerNames({ getPlayerNames: async () => ({ '7': 'Site', '8': 'Killer' }) }, null);
    const { notifier, sent } = setup({ names });
    await notifier.onSpawned(boss({ reported_by_discord_user_id: '7', reported_by_name: null, reported_by_characters: [] }));
    const reporter = () => sent[0].embeds[0].toJSON().fields.find((f: { name: string }) => f.name === 'Reported by').value;
    expect(reporter()).toBe('Site');

    await notifier.onKilled({ ...killed, killed_by_discord_user_id: '8', killed_by_name: null });

    expect(reporter()).toBe('Site');
    expect(sent[0].embeds[0].toJSON().description).toContain('reported by **Killer**');
    expect(reporterIdOfAlert(sent[0])).toBe('7');
  });

  it('tells the players the store knows after a restart, not only those the alert names', async () => {
    const load = vi.fn(async () => ({ onMyWay: ['42', '43'], onSite: [] }));
    const { notifier, sent } = setup({ presence: new AlertPresence({ load, save: vi.fn() }) });
    await notifier.onSpawned(boss());
    await notifier.onKilled(killed);

    expect(load).toHaveBeenCalledWith(ID, sent[0].id);
    expect(sent[0].reply.mock.calls[0][0].content).toContain('<@43>');
  });

  describe('when Discord cannot be reached', () => {
    const timeout = new Error('Connect Timeout Error');

    it('sends the alert again until it goes through, as the same message', async () => {
      const { notifier, channel, sent } = setup();
      channel.guild.members.fetch.mockRejectedValueOnce(timeout);
      channel.send.mockRejectedValueOnce(timeout).mockRejectedValueOnce(timeout);
      const done = notifier.onSpawned(boss());
      await vi.advanceTimersByTimeAsync(60_000);
      await done;

      expect(sent).toHaveLength(1);
      const nonces = channel.send.mock.calls.map(([payload]) => (payload as { nonce: string }).nonce);
      expect(nonces).toHaveLength(3);
      expect(new Set(nonces).size).toBe(1);
      expect(nonces[0]!.length).toBeLessThanOrEqual(25);
    });

    it('gives up after a while, or when the boss died meanwhile', async () => {
      const first = setup();
      first.channel.send.mockRejectedValue(timeout);
      const done = first.notifier.onSpawned(boss());
      await vi.advanceTimersByTimeAsync(60_000);
      await done;
      expect(first.channel.send).toHaveBeenCalledTimes(5);

      const second = setup();
      second.channel.send.mockRejectedValue(timeout);
      const posting = second.notifier.onSpawned(boss());
      const kill = second.notifier.onKilled(killed);
      await vi.advanceTimersByTimeAsync(60_000);
      await Promise.all([posting, kill]);
      expect(second.channel.send).toHaveBeenCalledTimes(1);
    });

    it("takes Discord's refusal as final", async () => {
      const { notifier, channel } = setup();
      channel.send.mockRejectedValue(refusal(50013));
      await notifier.onSpawned(boss());
      expect(channel.send).toHaveBeenCalledTimes(1);

      const stranger = setup();
      stranger.channel.guild.members.fetch.mockRejectedValue(refusal(10007));
      await stranger.notifier.onSpawned(boss());
      expect(stranger.channel.send).not.toHaveBeenCalled();
    });
  });

  it('keeps an expired alert without buttons when alerts are not deleted', async () => {
    const { notifier, sent } = setup({ deleteExpired: false });
    await notifier.onSpawned(boss());
    await notifier.onExpired({ spawn_id: ID, server_name: 'Monza' });

    expect(sent[0].delete).not.toHaveBeenCalled();
    expect(sent[0].embeds[0].title).toBe('⌛ Ferumbras');
    expect(sent[0].components).toEqual([]);
  });

  it('is deleted with its report, also after a restart', async () => {
    const { notifier, sent } = setup();
    await notifier.onSpawned(boss());
    await notifier.onDeleted({ spawn_id: 'another', server_name: 'Monza' });
    expect(sent[0].delete).not.toHaveBeenCalled();
    await notifier.onDeleted({ spawn_id: ID, server_name: 'Monza' });
    expect(sent[0].delete).toHaveBeenCalledTimes(1);

    await notifier.onDeleted({ spawn_id: ID, server_name: 'Monza' }); // no longer remembered: found in the channel
    expect(sent[0].delete).toHaveBeenCalledTimes(2);
  });

  it("is not taken for a Warden's alert", async () => {
    const { notifier, sent } = setup();
    await notifier.onSpawned(boss());

    expect(parsePostedAlert(sent[0])).toBeNull();
    expect(parseBossAlert(sent[0])).toEqual({ spawnId: ID, expiresAt: new Date('2026-12-24T12:30:00Z') });
    expect(parseBossButton(`omw|${ID}`)).toBeNull();
  });
});

describe('boss events', () => {
  it('parses them', () => {
    expect(parseEvent(JSON.stringify({ event: 'boss.spawned', data: boss() })).data).toEqual(boss());
    expect(parseEvent(JSON.stringify({ event: 'boss.killed', data: killed })).data).toEqual(killed);
    const gone = { spawn_id: ID, server_name: 'Monza' };
    expect(parseEvent(JSON.stringify({ event: 'boss.deleted', data: gone }))).toMatchObject({ event: 'boss.deleted', data: gone });
    expect(() => parseEvent(JSON.stringify({ event: 'boss.spawned', data: { ...boss(), boss: null } }))).toThrow('Missing "boss"');
  });
});

describe('the buttons of a boss alert', () => {
  function handler() {
    const api = { killBoss: vi.fn().mockResolvedValue(undefined) };
    const client = api as unknown as ApiClient;
    const bosses = new BossButtons(client, new AlertPresence());
    return { api, handler: new InteractionHandler(client, new MonsterCatalog(client), 'http://web', 'wardens-', undefined, undefined, null, bosses) };
  }
  const interaction = (overrides: Record<string, unknown>) => ({
    isAutocomplete: () => false,
    isChatInputCommand: () => false,
    isButton: () => false,
    isStringSelectMenu: () => false,
    isRepliable: () => true,
    deferred: true,
    user: { id: '7' },
    guildId: 'guild-1',
    deferReply: vi.fn(),
    deferUpdate: vi.fn(),
    editReply: vi.fn(async (_: unknown) => undefined),
    reply: vi.fn(async (_: unknown) => undefined),
    ...overrides,
  });
  it('are all there is: bosses are reported on the website or by tagging the role', () => {
    expect(commands.map((c) => c.name)).not.toContain('nemesis');
  });

  it('[Dead] asks first, then closes the report', async () => {
    const { api, handler: h } = handler();
    const ask = interaction({ isButton: () => true, customId: `bdead|${ID}`, message: { embeds: [{ title: '👹 Ferumbras' }] } });
    await h.handle(ask as never);
    expect((ask.reply.mock.calls[0]![0] as { content: string }).content).toContain('Mark **Ferumbras** as dead');
    expect(api.killBoss).not.toHaveBeenCalled();

    await h.handle(interaction({ isButton: () => true, customId: `bdead!|${ID}` }) as never);
    expect(api.killBoss).toHaveBeenCalledWith('7', ID);
  });

  it('[On site] moves the player from the way to the place', async () => {
    const { handler: h } = handler();
    const fields = [{ name: 'On my way (1)', value: '<@7>' }];
    const i = interaction({ isButton: () => true, customId: `bhere|${ID}`, message: { id: 'm2', embeds: [{ toJSON: () => ({ fields }) }] } });
    await h.handle(i as never);

    const { embeds } = i.editReply.mock.calls[0]![0] as { embeds: { toJSON(): unknown }[] };
    expect(embeds[0]!.toJSON()).toEqual({ fields: [{ name: 'On site (1)', value: '<@7>' }] });
  });

  it('[OMW] puts the player on the list', async () => {
    const { handler: h } = handler();
    const i = interaction({ isButton: () => true, customId: `bomw|${ID}`, message: { id: 'm', embeds: [{ toJSON: () => ({ fields: [] }) }] } });
    await h.handle(i as never);

    const { embeds } = i.editReply.mock.calls[0]![0] as { embeds: { toJSON(): unknown }[] };
    expect(embeds[0]!.toJSON()).toEqual({ fields: [{ name: 'On my way (1)', value: '<@7>' }] });
  });
});

describe('rolesOfBoss', () => {
  const found = (boss: string, ...names: string[]) => rolesOfBoss(names.map((name) => ({ name })), boss).map((role) => role.name);

  it('finds the roles with the whole name of the boss in theirs', () => {
    expect(found('Robby the Reckless', 'Bank-Carlin Robby The Reckless', 'Bank-Carlin')).toEqual(['Bank-Carlin Robby The Reckless']);
    expect(found("Gaz'haragoth", '[Boss] Gaz’haragoth!')).toEqual(['[Boss] Gaz’haragoth!']);
    expect(found('Tyrn', 'Tyrna', 'Styrn', 'Tyrnów')).toEqual([]);
  });

  it('prefers the role named exactly after it', () => {
    expect(found('Dracola', 'Dracola hunters', 'dracola')).toEqual(['dracola']);
  });
});

describe('tagging a boss in a Nemesis channel', () => {
  const BOSSES: Boss[] = [
    { id: 24, name: 'Dracola', spots: ["Ashfalor's throneroom"] },
    { id: 25, name: 'Tyrn', spots: ['Drefia Wyrm Lair', 'Vandura Wyrm Cave'] },
  ];
  function mentions(active: { boss: { id: number } }[] = []) {
    const api = {
      getWorlds: vi.fn().mockResolvedValue(['Monza']),
      getActiveBosses: vi.fn().mockResolvedValue(active),
      reportBoss: vi.fn().mockResolvedValue(undefined),
    };
    const client = api as unknown as ApiClient;
    const handler = new BossMentions(client, new MonsterCatalog(client), new CachedList(async () => BOSSES, 'bosses'), new AlertChannels(async () => [], 'nemesis-'), 'http://web');
    return { api, handler };
  }
  const message = (role: string, { channel = 'nemesis-monza', bot = false } = {}, choose: (options: any) => Promise<unknown> = async () => undefined) => {
    const reply = { delete: vi.fn(async () => undefined), awaitMessageComponent: vi.fn(choose) };
    return {
      author: { id: '7', displayName: 'Lukasz', bot },
      webhookId: null,
      guildId: 'guild-1',
      inGuild: () => true,
      channel: { id: 'c', name: channel },
      mentions: { roles: new Collection([['r', { id: 'r', name: role }]]) },
      reply: vi.fn(async (_: unknown) => reply),
      prompt: reply,
    };
  };
  const reporter = { id: '7', name: 'Lukasz' };
  const report = { boss_id: 24, server_name: 'Monza', location_description: null, additional_info: null, discord_guild_id: 'guild-1', role_tagged: true };

  it('reports it', async () => {
    const { api, handler } = mentions();
    await handler.handle(message('dracola') as never);
    await handler.handle(message('Throneroom - Dracola') as never);
    await handler.handle(message('Dracola & Tyrn') as never); // which one?

    expect(api.reportBoss.mock.calls).toEqual([[reporter, report], [reporter, report]]);
  });

  it('ignores other channels, other roles, bots and bosses already reported', async () => {
    const { api, handler } = mentions([{ boss: { id: 24 } }]);
    await handler.handle(message('Tyrn', { channel: 'general' }) as never);
    await handler.handle(message('Tyrn', { channel: 'wardens-monza' }) as never);
    await handler.handle(message('Tyrn', { bot: true }) as never);
    await handler.handle(message('Boss') as never);
    await handler.handle(message('Dracola') as never);

    expect(api.reportBoss).not.toHaveBeenCalled();
  });

  it('lets only the author choose the place, and removes the question', async () => {
    const { api, handler } = mentions();
    const stranger = { user: { id: '8' }, reply: vi.fn(async () => undefined) };
    const m = message('Tyrn', {}, async ({ filter }) => {
      expect(filter(stranger)).toBe(false);
      expect(filter({ user: { id: '7' } })).toBe(true);
      return { values: ['1'], deferUpdate: vi.fn() };
    });
    await handler.handle(m as never);

    expect(stranger.reply).toHaveBeenCalled();
    expect(api.reportBoss).toHaveBeenCalledWith(reporter, { ...report, boss_id: 25, location_description: 'Vandura Wyrm Cave' });
    expect(m.prompt.delete).toHaveBeenCalled();
  });

  it('still reports when nobody answers', async () => {
    const { api, handler } = mentions();
    await handler.handle(message('Tyrn', {}, async () => Promise.reject(new Error('time'))) as never);

    expect(api.reportBoss).toHaveBeenCalledWith(reporter, { ...report, boss_id: 25 });
  });

  it('tells the player why a report was refused', async () => {
    const { api, handler } = mentions();
    api.reportBoss.mockRejectedValue(new ApiError(429, { detail: 'You can send at most 5 boss reports in 5 minutes.', code: 'report_limit' }));
    const m = message('Dracola');
    await handler.handle(m as never);

    expect((m.reply.mock.calls[0]![0] as { content: string }).content).toContain('at most 5 boss reports');
  });
});
