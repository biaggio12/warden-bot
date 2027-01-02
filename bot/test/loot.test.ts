import { ChannelType, Collection, MessageFlags } from 'discord.js';
import { describe, expect, it, vi } from 'vitest';
import { AlertChannels } from '../src/alertChannels.js';
import { ApiError, type ApiClient } from '../src/api.js';
import { parseEvent } from '../src/events.js';
import { InteractionHandler } from '../src/interactions.js';
import { LootDesk } from '../src/loot.js';
import { lootPanel, lootReminderMessage, lootReportMenu, parseLootId, type LootPlayer, type LootReport } from '../src/lootMessages.js';
import { MonsterCatalog } from '../src/monsterCatalog.js';

const ID = '0197a000-0000-7000-8000-000000000001';
const [REPORTER, ANNA, BOB] = ['100000000000000007', '100000000000000008', '100000000000000009'] as const;

const ANSWERS = [`lshot|${ID}`];
const player = (id: string, over: Partial<LootPlayer> = {}): LootPlayer => ({ discord_user_id: id, name: 'P', status: 'WAITING', dm_failed: false, reminded: false, message_url: null, ...over });
const report = (players: LootPlayer[] | null = null, over: Partial<LootReport> = {}): LootReport => ({
  spawn_id: ID,
  boss: 'Dracola',
  server_name: 'Monza',
  reported_by_discord_user_id: REPORTER,
  killed_at: '2026-12-24T12:00:00Z',
  active: false,
  loot: players && { guild_id: 'g1', open: true, expires_at: '2026-12-26T12:00:00Z', players },
  ...over,
});

function setup({ channelName = 'loot-monza', allowed = true } = {}) {
  const channel: any = {
    id: 'c1',
    name: channelName,
    type: ChannelType.GuildText,
    guild: { id: 'g1', name: 'Guild' },
    permissionsFor: () => ({ has: () => allowed }),
    isTextBased: () => true,
    messages: { delete: vi.fn(async () => undefined) },
    posted: { id: 'm9', url: 'http://posted', delete: vi.fn(async () => undefined) },
  };
  channel.send = vi.fn(async () => channel.posted);
  const client = {
    user: { id: 'bot' },
    users: { send: vi.fn(async (_id: string, _message: any) => undefined) },
    guilds: { cache: new Collection([['g1', { name: 'Guild', channels: { cache: new Collection([['c1', channel]]) } }]]) },
    channels: { cache: new Collection([['c1', channel]]) },
  };
  const asked = report([player(ANNA), player(BOB)]);
  const api = {
    getLoot: vi.fn(async () => report()),
    getLootReports: vi.fn(async () => [report()]),
    askForLoot: vi.fn(async () => ({ ...asked, notify: [ANNA, BOB] })),
    changeLootPlayers: vi.fn(async () => ({ ...asked, notify: [BOB] })),
    remindAboutLoot: vi.fn(async () => ({ ...asked, notify: [ANNA] as string[] })),
    markLootUnreachable: vi.fn(async () => report([player(ANNA), player(BOB, { dm_failed: true })])),
    getEndedLoot: vi.fn(async (): Promise<LootReport[]> => []),
    saveLootScreenshot: vi.fn(async (): Promise<{ previous: { channel_id: string; message_id: string } | null }> => ({ previous: null })),
  };
  const asApi = api as unknown as ApiClient;
  const desk = new LootDesk(client as never, asApi, new AlertChannels(async () => [], 'loot-'));
  const handler = new InteractionHandler(asApi, new MonsterCatalog(asApi), 'http://web', 'wardens-', undefined, undefined, null, null, desk);
  return { channel, client, api, handler, desk };
}

const interaction = (over: Record<string, unknown>) => {
  const i: any = {
    isAutocomplete: () => false,
    isChatInputCommand: () => false,
    isButton: () => false,
    isStringSelectMenu: () => false,
    isUserSelectMenu: () => false,
    isModalSubmit: () => false,
    isMessageComponent: () => true,
    isRepliable: () => true,
    id: '200000000000000001',
    deferred: true,
    guildId: 'g1',
    user: { id: REPORTER, displayName: 'Rep_orter' },
    reply: vi.fn(async () => undefined),
    deferReply: vi.fn(async () => undefined),
    deferUpdate: vi.fn(async () => undefined),
    editReply: vi.fn(async (_: any) => undefined),
    showModal: vi.fn(async (_: any) => undefined),
    ...over,
  };
  return i;
};
const alert = (ephemeral = false) => ({
  flags: { has: (flag: number) => ephemeral && flag === MessageFlags.Ephemeral },
  components: [],
  embeds: [{ toJSON: () => ({ fields: [{ name: 'Reported by', value: `<@${REPORTER}> (Sir)` }] }) }],
  edit: vi.fn(async (_: any) => undefined),
});
const button = (prefix: string, over: Record<string, unknown> = {}) => interaction({ isButton: () => true, customId: `${prefix}|${ID}`, message: alert(), ...over });
const lastReply = (i: any) => i.editReply.mock.calls.at(-1)[0];
const describePanel = (message: any) => message.embeds[0].toJSON().description as string;
const idsOf = (message: any): string[] => message.components.flatMap((row: any) => row.toJSON().components.map((c: any) => c.custom_id));

describe('asking for loot', () => {
  it('pings everyone on site in the loot channel, without private messages', async () => {
    const { handler, client, channel, api } = setup();
    const i = button('lask');
    await handler.handle(i);

    expect(api.askForLoot).toHaveBeenCalledWith(ID, REPORTER, 'g1');
    expect(client.users.send).not.toHaveBeenCalled();
    expect(channel.send).toHaveBeenCalledTimes(1);
    const ping = channel.send.mock.calls[0][0];
    expect(ping.content).toContain(`<@${ANNA}> <@${BOB}>`);
    expect(ping.allowedMentions).toEqual({ parse: [], users: [ANNA, BOB] });
    expect(idsOf(ping)).toEqual(ANSWERS);
    expect(ping.flags).toBeUndefined();
    expect(ping).toMatchObject({ nonce: expect.stringMatching(/^\d{1,25}$/), enforceNonce: true });
    expect(describePanel(lastReply(i))).toContain('**0/2** sent');
    expect(idsOf(i.message.edit.mock.calls[0][0])).toEqual(ANSWERS);
  });

  it('tells the reporter when the channel could not be posted in', async () => {
    const { handler, channel } = setup();
    channel.send.mockRejectedValue(new Error('Missing Access'));
    const i = button('lask');
    await handler.handle(i);

    expect(lastReply(i).content).toContain('nobody was pinged');
    expect(idsOf(lastReply(i))).toContain(`lremind|${ID}`);
  });

  it('pings players in the loot channel when the reminder cannot be delivered', async () => {
    const { handler, client, channel, api } = setup();
    api.getLoot.mockResolvedValue(report([player(ANNA), player(BOB)]));
    api.remindAboutLoot.mockResolvedValue({ ...report([player(ANNA), player(BOB)]), notify: [ANNA, BOB] });
    client.users.send.mockImplementation(async (id) => {
      if (id === BOB) throw new Error('Cannot send messages to this user');
    });
    const i = button('lremind');
    await handler.handle(i);

    expect(api.markLootUnreachable).toHaveBeenCalledWith(ID, [BOB]);
    expect(channel.send.mock.calls[0][0].content).toContain(`<@${BOB}>`);
    expect(channel.send.mock.calls[0][0].allowedMentions).toEqual({ parse: [], users: [BOB] });
    expect(describePanel(lastReply(i))).toContain('reminder DM not delivered');
  });

  it('is only for the reporter', async () => {
    const { handler, api } = setup();
    const i = button('lask', { user: { id: ANNA, displayName: 'Anna' } });
    await handler.handle(i);

    expect(i.reply.mock.calls[0][0].content).toContain('Only the player who reported');
    expect(api.askForLoot).not.toHaveBeenCalled();
  });

  it.each([
    [{ channelName: 'general' }, 'no loot channel for Monza'],
    [{ allowed: false }, 'may not post pictures'],
  ])('asks nobody without a usable channel %#', async (options, message) => {
    const { handler, api } = setup(options);
    const i = button('lask');
    await handler.handle(i);

    expect(lastReply(i).content).toContain(message);
    expect(api.askForLoot).not.toHaveBeenCalled();
  });

  it('shows the list when it was already asked', async () => {
    const { handler, client, api } = setup();
    api.askForLoot.mockRejectedValue(new ApiError(409, { code: 'already_asked' }));
    api.getLoot.mockResolvedValue(report([player(ANNA, { status: 'SENT', message_url: 'http://x' }), player(BOB)]));
    const i = button('lask', { message: alert(true) });
    await handler.handle(i);

    expect(describePanel(lastReply(i))).toContain('**1/2** sent');
    expect(client.users.send).not.toHaveBeenCalled();
    expect(i.message.edit).not.toHaveBeenCalled();
  });
});

describe('the reporter’s list', () => {
  it('/loot opens the only report, or lets them choose', async () => {
    const { handler, api } = setup();
    const command = () => interaction({ isChatInputCommand: () => true, isMessageComponent: () => false, commandName: 'loot' });
    const one = command();
    await handler.handle(one);
    expect(idsOf(lastReply(one))).toEqual([`lask|${ID}`]);

    api.getLootReports.mockResolvedValue([report(), report([], { spawn_id: 'other' })]);
    const two = command();
    await handler.handle(two);
    expect(idsOf(lastReply(two))).toEqual(['lopen|menu']);

    api.getLootReports.mockResolvedValue([]);
    const none = command();
    await handler.handle(none);
    expect(lastReply(none)).toContain('have not reported');
  });

  it('reminds, adds and removes players', async () => {
    const { handler, client, channel, api } = setup();
    api.getLoot.mockResolvedValue(report([player(ANNA)]));
    await handler.handle(button('lremind'));
    const dm = client.users.send.mock.calls[0]![1];
    expect(dm.content).toContain('Reminder');
    expect(dm.content).not.toContain('Monza');
    expect(dm.content).toContain('It will be posted in <#c1> on **Guild**.');
    expect(idsOf(dm)).toEqual(ANSWERS);
    expect(channel.send).not.toHaveBeenCalled();

    const users = new Collection<string, unknown>([
      [BOB, { id: BOB, displayName: 'Bob', bot: false }],
      ['5', { id: '5', displayName: 'Bot', bot: true }],
    ]);
    await handler.handle(interaction({ isUserSelectMenu: () => true, customId: `lplus|${ID}`, users }));
    expect(api.changeLootPlayers).toHaveBeenLastCalledWith(ID, REPORTER, { add: { [BOB]: 'Bob' } });
    expect(channel.send.mock.calls[0][0].allowedMentions).toEqual({ parse: [], users: [BOB] });

    await handler.handle(interaction({ isStringSelectMenu: () => true, customId: `lminus|${ID}`, values: [BOB] }));
    expect(api.changeLootPlayers).toHaveBeenLastCalledWith(ID, REPORTER, { remove: [BOB] });
    expect(client.users.send).toHaveBeenCalledTimes(1);
    expect(channel.send).toHaveBeenCalledTimes(1);
  });

  it('stays within Discord’s limits with a full list', () => {
    const many = Array.from({ length: 50 }, (_, i) =>
      player(String(100000000000000000n + BigInt(i)), i % 2 ? { status: 'SENT', message_url: `https://discord.com/channels/${'1'.repeat(19)}/${'2'.repeat(19)}/${'3'.repeat(19)}` } : { dm_failed: true, reminded: true, name: null }),
    );
    const panel = lootPanel(report(many), REPORTER);
    expect(describePanel(panel).length).toBeLessThanOrEqual(4096);
    expect(describePanel(panel)).toMatch(/…and \d+ more$/);
    expect(idsOf(panel)).toEqual([`lremind|${ID}`, `lplus|${ID}`, `lminus|${ID}`]);
    expect(() => lootReportMenu(Array.from({ length: 25 }, (_, i) => report([], { spawn_id: String(i) })), ANNA).components!.map((c: any) => c.toJSON())).not.toThrow();
  });

  it('lets an admin remind for another player, and nothing more', async () => {
    const { handler, client, api } = setup();
    api.getLootReports.mockResolvedValue([report([player(ANNA)])]);
    const admin = { id: BOB, displayName: 'Admin' };
    const list = interaction({ isChatInputCommand: () => true, isMessageComponent: () => false, commandName: 'loot', user: admin });
    await handler.handle(list);
    expect(idsOf(lastReply(list))).toEqual([`lremind|${ID}`]);
    expect(describePanel(lastReply(list))).toContain(`Reported by <@${REPORTER}>`);

    api.getLoot.mockResolvedValue(report([player(ANNA)]));
    const remind = button('lremind', { user: admin });
    await handler.handle(remind);
    expect(api.remindAboutLoot).toHaveBeenCalledWith(ID, BOB);
    expect(client.users.send).toHaveBeenCalledTimes(1);
    expect(idsOf(lastReply(remind))).toEqual([`lremind|${ID}`]);
  });

  it('reminds from the website, and gives up only when refused', async () => {
    const { desk, client, api } = setup();
    const event = { spawn_id: ID, server_name: 'Monza', requested_by_discord_user_id: REPORTER };
    api.getLoot.mockResolvedValue(report([player(ANNA)]));
    await desk.onReminder(event);
    expect(api.remindAboutLoot).toHaveBeenCalledWith(ID, REPORTER);
    expect(client.users.send.mock.calls.map(([id]) => id)).toEqual([ANNA]);

    await desk.onReminder({ ...event, requested_by_discord_user_id: null });
    expect(api.remindAboutLoot).toHaveBeenLastCalledWith(ID, null);
    api.remindAboutLoot.mockRejectedValueOnce(new ApiError(409, { detail: 'over' }));
    await expect(desk.onReminder(event)).resolves.toBeUndefined();
    api.remindAboutLoot.mockRejectedValueOnce(new ApiError(503, null));
    await expect(desk.onReminder(event)).rejects.toThrow('HTTP 503'); // delivered again by the queue
    expect(parseEvent(JSON.stringify({ event: 'boss.loot_reminder', data: event })).data).toEqual(event);
  });

  it('does not name a reporter without Discord', () => {
    const message = (reporter: string | null) => lootReminderMessage(report([], { reported_by_discord_user_id: reporter }), { id: 'c1', guild: { name: 'Guild' } }).content;
    expect(message(REPORTER)).toContain(`\n<@${REPORTER}>, who reported the boss, is asking.`);
    expect(message(null)).toContain('\nThe player who reported the boss is asking.');
  });

  it('has no controls once it is closed', () => {
    const closed = report([player(ANNA)]);
    closed.loot!.open = false;
    expect(lootPanel(closed, REPORTER).components).toEqual([]);
  });
});

describe('a player’s screenshot', () => {
  const file = (over = {}) => ({ url: 'http://cdn/a.png', name: 'a.png', size: 1000, contentType: 'image/png', ...over });
  const form = (over = {}) =>
    interaction({
      isModalSubmit: () => true,
      isMessageComponent: () => false,
      customId: `lform|${ID}`,
      user: { id: ANNA, displayName: 'An_na' },
      fields: { getUploadedFiles: () => new Collection([['f', file(over)]]) },
    });

  it('opens the form at once', async () => {
    const { handler } = setup();
    const i = button('lshot');
    await handler.handle(i);

    const modal = i.showModal.mock.calls[0][0].toJSON();
    expect(modal.custom_id).toBe(`lform|${ID}`);
    expect(modal.components[0].component).toMatchObject({ min_values: 1, max_values: 1 }); // a boss gives one screenshot
    expect(i.deferReply).not.toHaveBeenCalled();
  });

  it('is posted, recorded, and replaces the earlier one', async () => {
    const { handler, channel, api } = setup();
    api.getLoot.mockResolvedValue(report([player(ANNA)]));
    api.saveLootScreenshot.mockResolvedValue({ previous: { channel_id: 'c1', message_id: 'old' } });
    const i = form();
    await handler.handle(i);

    const sent = channel.send.mock.calls[0][0];
    expect(sent.content).toContain('Loot of **An\\_na**');
    expect(sent.files).toEqual([{ attachment: 'http://cdn/a.png', name: 'a.png' }]);
    expect(sent.allowedMentions).toEqual({ parse: [] });
    expect(sent.flags).toBe(MessageFlags.SuppressNotifications);
    expect(sent).toMatchObject({ nonce: '200000000000000001', enforceNonce: true }); // a repeated upload is not posted twice
    expect(api.saveLootScreenshot).toHaveBeenCalledWith(ID, { id: ANNA, name: 'An_na' }, { channelId: 'c1', id: 'm9' });
    expect(channel.messages.delete).toHaveBeenCalledWith('old');
    expect(lastReply(i)).toContain('http://posted');
  });

  it('is taken back when it cannot be recorded', async () => {
    const { handler, channel, api } = setup();
    api.getLoot.mockResolvedValue(report([player(ANNA)]));
    api.saveLootScreenshot.mockRejectedValue(new ApiError(409, { detail: 'The list is full.' }));
    const i = form();
    await handler.handle(i);

    expect(channel.posted.delete).toHaveBeenCalled();
    expect(lastReply(i).content).toBe('⚠️ The list is full.');
  });

  it.each([
    [{ contentType: 'application/zip' }, 'is not a picture'],
    [{ size: 21 * 1024 * 1024 }, 'is too big'],
  ])('refuses other files %#', async (over, message) => {
    const { handler, channel } = setup();
    const i = form(over);
    await handler.handle(i);

    expect(lastReply(i).content).toContain(message);
    expect(channel.send).not.toHaveBeenCalled();
  });

  it('is taken late from a player who still owes one', async () => {
    const { handler, channel, api } = setup();
    const late = report([player(ANNA)]);
    late.loot!.open = false;
    api.getLoot.mockResolvedValue(late);
    await handler.handle(form());
    expect(channel.send).toHaveBeenCalledTimes(1);
  });

  it.each(['lnone', 'laway'])('is asked for anyway by the removed button %s under an older message', async (prefix) => {
    const { handler } = setup();
    const i = button(prefix, { user: { id: ANNA, displayName: 'Anna' } });
    await handler.handle(i);
    const reply = i.reply.mock.calls[0][0];
    expect(reply.content).toContain('always needed');
    expect(reply.flags).toBe(MessageFlags.Ephemeral);
    expect(idsOf(reply)).toEqual(ANSWERS);
  });

  it('is refused when the time is over', async () => {
    const { handler, channel } = setup();
    const i = form();
    await handler.handle(i);

    expect(lastReply(i).content).toContain('is over');
    expect(channel.send).not.toHaveBeenCalled();
  });
});

describe('boss roles', () => {
  const change = { guild_id: 'g1', server_name: 'Monza', discord_user_id: ANNA, taken: true, owed: Array.from({ length: 6 }, () => ({ spawn_id: ID, boss: 'Dracola', killed_at: '2026-12-24T12:00:00Z' })) };

  it('tells the player what brings the role back, and when it is back', async () => {
    const { desk, client } = setup();
    expect(parseEvent(JSON.stringify({ event: 'boss.role_changed', data: change })).data).toEqual(change);
    await desk.onRoleChanged(change);
    const [to, message] = client.users.send.mock.calls[0]!;
    expect(to).toBe(ANNA);
    expect(message.content).toContain('the boss channels on **Guild**, because');
    expect(message.content).toContain('all 6 missing ones');
    expect(message.components.map((row: any) => row.toJSON().components.length)).toEqual([5, 1]);

    await desk.onRoleChanged({ ...change, taken: false, owed: [] });
    expect(client.users.send.mock.calls[1]![1].content).toContain('again');
    client.users.send.mockRejectedValue(new Error('closed'));
    await expect(desk.onRoleChanged(change)).resolves.toBeUndefined();
  });

  it('warns in the reminder only where a role is at stake', () => {
    const text = (stake: boolean) => lootReminderMessage(report([], { role_at_stake: stake }), { id: 'c1', guild: { name: 'Guild' } }).content;
    expect(text(true)).toContain('may take your access');
    expect(text(false)).not.toContain('may take your access');
  });

  it('tells every admin once a day who is late, if anyone', async () => {
    const { desk, client, api } = setup();
    const [since, until] = [new Date(0), new Date(1)];
    await desk.reportLate([REPORTER], since, until, 'http://web');
    expect(client.users.send).not.toHaveBeenCalled();

    api.getEndedLoot.mockResolvedValue([report([player(ANNA, { name: 'An_na' }), player(BOB, { status: 'SENT' })])]);
    client.users.send.mockRejectedValueOnce(new Error('closed'));
    await desk.reportLate([REPORTER, ANNA], since, until, 'http://web');
    expect(client.users.send).toHaveBeenCalledTimes(2);
    expect(describePanel(client.users.send.mock.calls[1]![1])).toBe('**Dracola** · Guild: An\\_na');
  });

  it('leaves earlier no-loot answers out of the count', () => {
    const text = describePanel(lootPanel(report([player(ANNA, { status: 'SENT' }), player(BOB, { status: 'NO_LOOT' })]), REPORTER));
    expect(text).toContain('**1/1** sent');
    expect(text).toContain('(no loot)');
  });
});

it('tells its buttons from the others', () => {
  expect(parseLootId(`lask|${ID}`)).toEqual({ action: 'ask', spawnId: ID });
  expect(parseLootId(`bdead|${ID}`)).toBeNull();
  expect(parseLootId('toString|x')).toBeNull();
});
